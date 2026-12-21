import ExcelJS from "exceljs";
import { and, eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { contactVisibleTo, usersWhoCanSeeClient } from "@/lib/access";
import { audit } from "@/lib/audit";
import { isSuperAdmin, type SessionUser } from "@/lib/auth";
import { CONTACT_IMPORT_COLUMNS, type ContactField } from "@/lib/contact-import-columns";
import { isEmail } from "@/lib/form";
import { norm, text } from "@/lib/xl-read";

type Issue = { row: number; client: string; message: string };
export type ContactImportResult = {
  error?: string;
  checkOnly?: boolean;
  importId?: number;
  created?: string[];
  updated?: string[];
  skipped?: Issue[];
  warnings?: Issue[];
};

type Contact = typeof schema.clientContacts.$inferSelect;
type Data = Partial<Pick<Contact, "name" | "designation" | "email" | "phone" | "isPrimary" | "ownerId" | "shared">>;
type Plan = { row: number; label: string; clientId: number; existing: Contact | null; data: Data };

/** Excel's escaped carriage returns out; placeholders such as N/A or None count as empty. */
const clean = (s: string) => {
  const t = s.replace(/_x000d_/gi, "").trim();
  return /^(n\/?a|none|nil|null|-+)$/i.test(t) ? "" : t;
};
const yesNo = (s: string): boolean | null => {
  const t = norm(s);
  if (["yes", "y", "true", "shared", "primary", "x"].includes(t) || s.trim() === "1") return true;
  if (["no", "n", "false", "private"].includes(t) || s.trim() === "0") return false;
  return null;
};

/**
 * Imports client contacts from an Excel sheet: one row per contact, for clients in the Admin's business units
 * (any for a Super Admin). A contact matching one the Admin can see (same email, or same name when neither has
 * an email) is updated; otherwise it is added. Each contact gets an owner (default: the Admin) and is private
 * unless Shared says Yes. "Check file" runs every check without saving.
 * Not a server action: the caller has already checked that `admin` is an Admin.
 */
export async function runContactImport(admin: SessionUser, file: File | null, checkOnly: boolean): Promise<ContactImportResult> {
  if (!(file instanceof File) || file.size === 0) return { error: "Choose an .xlsx file." };
  if (file.size > 5 * 1024 * 1024) return { error: "File is larger than 5 MB." };

  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(Buffer.from(await file.arrayBuffer()) as unknown as ArrayBuffer);
  } catch {
    return { error: "Couldn't read that file. Save it as .xlsx (Excel Workbook) and try again." };
  }

  // The sheet and header row with Client and Name columns (the template has them on row 1)
  let ws: ExcelJS.Worksheet | undefined;
  let headerRow = 0;
  let col: Partial<Record<ContactField, number>> = {};
  for (const sheet of wb.worksheets) {
    for (let r = 1; r <= Math.min(sheet.rowCount, 10) && !ws; r++) {
      const found: Partial<Record<ContactField, number>> = {};
      sheet.getRow(r).eachCell((cell, c) => {
        const spec = CONTACT_IMPORT_COLUMNS.find((s) => s.aliases.includes(norm(text(cell.value))));
        if (spec && !found[spec.key]) found[spec.key] = c;
      });
      if (found.client && found.name) {
        ws = sheet;
        headerRow = r;
        col = found;
      }
    }
    if (ws) break;
  }
  if (!ws) return { error: 'No "Client" and "Name" columns found in the first 10 rows. Use the template.' };

  const c = schema.clients;
  const clients = await db
    .select({ id: c.id, name: c.name, code: c.clientCode, buId: c.businessUnitId, buName: schema.businessUnits.name, buCode: schema.businessUnits.code })
    .from(c)
    .innerJoin(schema.businessUnits, eq(schema.businessUnits.id, c.businessUnitId))
    .where(isSuperAdmin(admin) ? undefined : admin.buIds.length ? inArray(c.businessUnitId, admin.buIds) : eq(c.id, -1));
  const byCode = new Map(clients.filter((x) => x.code).map((x) => [x.code!.toLowerCase(), x]));
  const byName = new Map<string, typeof clients>();
  for (const x of clients) byName.set(x.name.toLowerCase(), [...(byName.get(x.name.toLowerCase()) ?? []), x]);
  const [users, existing] = await Promise.all([
    db.select({ id: schema.users.id, email: schema.users.email, username: schema.users.username, fullName: schema.users.fullName }).from(schema.users).where(eq(schema.users.status, "ACTIVE")),
    clients.length
      ? db
          .select()
          .from(schema.clientContacts)
          .where(
            and(
              inArray(
                schema.clientContacts.clientId,
                clients.map((x) => x.id),
              ),
              contactVisibleTo(admin), // only contacts the Admin can see are matched; never someone's private one
            ),
          )
      : Promise.resolve([] as Contact[]),
  ]);
  const audience = new Map<number, Set<number>>(); // client id -> users who can open it
  const canOpen = async (clientId: number, userId: number) => {
    if (!audience.has(clientId)) audience.set(clientId, new Set((await usersWhoCanSeeClient(clientId)).map((u) => u.id)));
    return audience.get(clientId)!.has(userId);
  };

  const skipped: Issue[] = [];
  const warnings: Issue[] = [];
  const plans: Plan[] = [];
  const seen = new Map<string, number>(); // client id + email/name -> row

  for (let r = headerRow + 1; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const values = Object.fromEntries(CONTACT_IMPORT_COLUMNS.map((s) => [s.key, col[s.key] ? clean(text(row.getCell(col[s.key]!).value)) : ""])) as Record<ContactField, string>;
    if (!Object.values(values).some(Boolean)) continue; // blank row
    const label = values.client || "—";
    if (!values.client) {
      skipped.push({ row: r, client: label, message: "Client is empty." });
      continue;
    }
    let client = byCode.get(values.client.toLowerCase());
    if (!client) {
      let named = byName.get(values.client.toLowerCase()) ?? [];
      if (named.length > 1 && values.businessUnit) {
        const bu = values.businessUnit.toLowerCase();
        named = named.filter((x) => x.buName.toLowerCase() === bu || x.buCode.toLowerCase() === bu);
      }
      if (named.length > 1) {
        skipped.push({ row: r, client: label, message: "This name is a client of more than one of your business units. Fill in Business unit, or use the client code." });
        continue;
      }
      client = named[0];
    }
    if (!client) {
      skipped.push({ row: r, client: label, message: isSuperAdmin(admin) ? "No client with that code or name." : "No client with that code or name in your business units." });
      continue;
    }
    const problems: string[] = [];
    if (!values.name) problems.push("Name is empty");
    const tooLong = CONTACT_IMPORT_COLUMNS.filter((s) => s.max && values[s.key].length > s.max).map((s) => `${s.header.replace(" *", "")} (max ${s.max})`);
    if (tooLong.length) problems.push(`Too long: ${tooLong.join(", ")}`);
    const email = values.email ? values.email.toLowerCase() : null;
    if (email && !isEmail(email)) problems.push(`"${values.email}" isn't a valid email`);
    const primary = values.primary ? yesNo(values.primary) : null;
    if (values.primary && primary === null) problems.push(`Primary "${values.primary}" isn't Yes or No`);
    const shared = values.shared ? yesNo(values.shared) : null;
    if (values.shared && shared === null) problems.push(`Shared "${values.shared}" isn't Yes or No`);
    if (problems.length) {
      skipped.push({ row: r, client: client.name, message: `${problems.join("; ")}.` });
      continue;
    }
    const key = `${client.id}|${email ?? `name:${values.name.toLowerCase()}`}`;
    if (seen.has(key)) {
      skipped.push({ row: r, client: client.name, message: `${values.name} is already on row ${seen.get(key)}; only that row was used.` });
      continue;
    }
    seen.set(key, r);

    let ownerId: number | undefined;
    if (values.owner) {
      const o = values.owner.toLowerCase();
      const u = users.find((x) => x.email.toLowerCase() === o || x.username.toLowerCase() === o || x.fullName.toLowerCase() === o);
      if (!u) warnings.push({ row: r, client: client.name, message: `Owner "${values.owner}" isn't an active user, so you were made the owner.` });
      else if (!(await canOpen(client.id, u.id))) warnings.push({ row: r, client: client.name, message: `${u.fullName} can't open this client, so you were made the owner.` });
      else ownerId = u.id;
    }

    const match =
      existing.find((x) => x.clientId === client.id && !x.deletedAt && (email ? x.email?.toLowerCase() === email : !x.email && x.name.toLowerCase() === values.name.toLowerCase())) ?? null;
    const data: Data = {};
    const set = <K extends keyof Data>(k: K, v: Data[K] | undefined) => {
      if (v !== undefined && (!match || (match[k] ?? null) !== (v ?? null))) data[k] = v;
    };
    set("name", values.name);
    set("designation", values.designation || undefined);
    set("email", email ?? undefined);
    set("phone", values.phone || undefined);
    if (primary !== null) set("isPrimary", primary);
    if (shared !== null) set("shared", shared);
    else if (!match) data.shared = false;
    if (ownerId) set("ownerId", ownerId);
    else if (!match) data.ownerId = admin.id;
    const name = `${client.name}: ${values.name}`;
    if (match && !Object.keys(data).length) {
      warnings.push({ row: r, client: client.name, message: `${values.name} already has these values; nothing to change.` });
      continue;
    }
    plans.push({ row: r, label: name, clientId: client.id, existing: match, data });
  }

  // A client without a primary contact gets its first new one as primary; a row marked Primary replaces the current one.
  for (const p of plans.filter((x) => !x.existing && x.data.isPrimary === undefined)) {
    const hasPrimary = existing.some((x) => x.clientId === p.clientId && x.isPrimary) || plans.some((x) => x.clientId === p.clientId && x.data.isPrimary);
    if (!hasPrimary) p.data.isPrimary = true;
  }

  const toCreate = plans.filter((p) => !p.existing);
  const toUpdate = plans.filter((p) => p.existing);
  const result: ContactImportResult = {
    checkOnly,
    created: toCreate.map((p) => p.label),
    updated: toUpdate.map((p) => p.label),
    skipped: skipped.sort((a, b) => a.row - b.row),
    warnings: warnings.sort((a, b) => a.row - b.row),
  };
  if (checkOnly) return result;

  // All or nothing, recorded as an upload: new contacts carry its id and overwritten values are kept, so it can
  // be traced and undone (scripts/undo-client-import.mts).
  const importId = await db.transaction(async (tx) => {
    const [imp] = await tx
      .insert(schema.clientImports)
      .values({ kind: "CONTACTS", fileName: file.name.slice(0, 255), createdById: admin.id, created: toCreate.length, updated: toUpdate.length, contactsAdded: toCreate.length, skipped: skipped.length })
      .returning({ id: schema.clientImports.id });
    const change = async (contact: Contact, data: Data) => {
      const keys = Object.keys(data) as (keyof Data)[];
      await tx.insert(schema.importChanges).values({
        importId: imp.id,
        entity: "contact",
        recordId: contact.id,
        before: Object.fromEntries(keys.map((k) => [k, contact[k] ?? null])),
        after: Object.fromEntries(keys.map((k) => [k, data[k] ?? null])),
      });
      await tx.update(schema.clientContacts).set(data).where(eq(schema.clientContacts.id, contact.id));
    };
    // A new primary replaces the client's current one
    for (const clientId of new Set(plans.filter((p) => p.data.isPrimary).map((p) => p.clientId)))
      for (const old of existing.filter((x) => x.clientId === clientId && x.isPrimary && !plans.some((p) => p.existing?.id === x.id)))
        await change(old, { isPrimary: false });
    for (const p of toUpdate) await change(p.existing!, p.data);
    for (const p of toCreate)
      await tx.insert(schema.clientContacts).values({ ...p.data, name: p.data.name!, clientId: p.clientId, importId: imp.id });
    return imp.id;
  });
  result.importId = importId;
  await audit(admin.id, "CONTACTS_IMPORTED", "client", null, { importId, file: file.name, created: toCreate.length, updated: toUpdate.length, skipped: skipped.length });
  return result;
}
