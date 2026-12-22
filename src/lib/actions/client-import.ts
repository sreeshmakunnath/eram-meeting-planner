"use server";
import ExcelJS from "exceljs";
import { eq, isNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db, schema } from "@/db";
import { audit } from "@/lib/audit";
import { allowedBuIds, clientVisibleTo } from "@/lib/access";
import { isSuperAdmin, requireAdmin } from "@/lib/auth";
import { CLIENT_IMPORT_COLUMNS, type ClientField } from "@/lib/client-import-columns";
import { cleanClientName, looksLike } from "@/lib/client-names";
import { isEmail } from "@/lib/form";
import { BD_STAGES, CLIENT_STATUSES, CLIENT_TYPES, parseBdStage } from "@/lib/queries";
import { norm, text } from "@/lib/xl-read";
import { normalizeIndustry } from "@/lib/industries";
import { normalizeCountry } from "@/lib/countries";

type Issue = { row: number; client: string; message: string };
export type ClientImportResult = {
  error?: string;
  checkOnly?: boolean;
  importId?: number; // the upload's number, once saved
  created?: string[];
  updated?: string[];
  contactsAdded?: number;
  skipped?: Issue[]; // clients not imported, and why
  warnings?: Issue[]; // imported, with something left out
  similar?: { row: number; client: string; existing: string }[]; // held back as possible duplicates
};

type ClientType = (typeof CLIENT_TYPES)[number];
type BdStage = (typeof BD_STAGES)[number];
type ClientStatus = (typeof CLIENT_STATUSES)[number];
type Contact = { name: string; designation: string | null; email: string | null; phone: string | null };
type Plan = {
  row: number;
  name: string;
  existingId: number | null;
  fields: Partial<{
    shortCode: string;
    type: ClientType;
    industry: string;
    country: string;
    city: string;
    website: string;
    bdStage: BdStage;
    targetBatch: string;
    territory: string;
    accountOwnerId: number;
    status: ClientStatus;
    notes: string;
  }>;
  buIds: number[];
  contacts: Contact[];
  hasPrimary: boolean;
};

const lookup = <T extends string>(values: readonly T[], labels: Record<string, string> = {}) => {
  const map = new Map<string, T>();
  for (const v of values) {
    map.set(norm(v), v);
    if (labels[v]) map.set(norm(labels[v]), v);
  }
  return (s: string) => map.get(norm(s));
};
const parseType = lookup(CLIENT_TYPES);
const parseStatus = lookup(CLIENT_STATUSES);

/** Imports clients (and their contacts) from an Excel sheet. "Check file" runs every check without saving. */
export async function importClients(_: ClientImportResult | undefined, fd: FormData): Promise<ClientImportResult> {
  const admin = await requireAdmin();
  const checkOnly = fd.get("intent") !== "import";
  const allowSimilar = fd.get("allowSimilar") === "on";
  const file = fd.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: "Choose an .xlsx file." };
  if (file.size > 5 * 1024 * 1024) return { error: "File is larger than 5 MB." };

  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(Buffer.from(await file.arrayBuffer()) as unknown as ArrayBuffer);
  } catch {
    return { error: "Couldn't read that file. Save it as .xlsx (Excel Workbook) and try again." };
  }

  // Find the sheet and header row with a Client column (the template has it on row 1).
  let ws: ExcelJS.Worksheet | undefined;
  let headerRow = 0;
  let col: Partial<Record<ClientField, number>> = {};
  for (const sheet of wb.worksheets) {
    for (let r = 1; r <= Math.min(sheet.rowCount, 10) && !ws; r++) {
      const found: Partial<Record<ClientField, number>> = {};
      sheet.getRow(r).eachCell((cell, c) => {
        const h = norm(text(cell.value));
        const spec = CLIENT_IMPORT_COLUMNS.find((s) => s.aliases.includes(h));
        if (spec && !found[spec.key]) found[spec.key] = c;
      });
      if (found.client) {
        ws = sheet;
        headerRow = r;
        col = found;
      }
    }
    if (ws) break;
  }
  if (!ws) return { error: 'No "Client" column found in the first 10 rows. Use the template, or name the column "Client".' };

  const [existing, users, allBus, visible, [me]] = await Promise.all([
    db.select({ id: schema.clients.id, name: schema.clients.name, shortCode: schema.clients.shortCode, buId: schema.clients.businessUnitId }).from(schema.clients),
    db.select({ id: schema.users.id, email: schema.users.email, username: schema.users.username, fullName: schema.users.fullName }).from(schema.users).where(eq(schema.users.status, "ACTIVE")),
    db.select({ id: schema.businessUnits.id, name: schema.businessUnits.name }).from(schema.businessUnits).where(eq(schema.businessUnits.active, true)),
    isSuperAdmin(admin) ? null : db.select({ id: schema.clients.id }).from(schema.clients).where(clientVisibleTo(admin)),
    db.select({ primaryBu: schema.users.businessUnitId }).from(schema.users).where(eq(schema.users.id, admin.id)),
  ]);
  // BU Admins: only their own business units, and only clients they can see.
  const allowed = allowedBuIds(admin, allBus.map((b) => b.id));
  const bus = allBus.filter((b) => allowed.includes(b.id));
  const visibleIds = visible && new Set(visible.map((v) => v.id));
  const existingContacts = existing.length
    ? await db
        .select({ clientId: schema.clientContacts.clientId, name: schema.clientContacts.name, email: schema.clientContacts.email, isPrimary: schema.clientContacts.isPrimary })
        .from(schema.clientContacts)
        .where(isNull(schema.clientContacts.deletedAt))
    : [];

  const skipped: Issue[] = [];
  const warnings: Issue[] = [];
  const similar: { row: number; client: string; existing: string }[] = [];
  const plans = new Map<string, Plan>(); // by lower-case client name
  const rejected = new Set<string>();

  for (let r = headerRow + 1; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const get = (k: ClientField) => (col[k] ? text(row.getCell(col[k]!).value).trim() : "");
    const values = Object.fromEntries(CLIENT_IMPORT_COLUMNS.map((c) => [c.key, get(c.key)])) as Record<ClientField, string>;
    if (!Object.values(values).some(Boolean)) continue; // blank row

    const name = cleanClientName(values.client);
    if (!name) {
      skipped.push({ row: r, client: "—", message: "Client name is empty." });
      continue;
    }
    // The row's business unit picks the client record: the same company can be a client of several units.
    // Without a unit on the row: the one client of that name in my units, else my primary unit.
    const named = values.businessUnits.split(/[;,/\n]/).map((x) => x.trim()).filter(Boolean);
    const namedUnit = named.length ? bus.find((x) => norm(x.name) === norm(named[0])) : undefined;
    const mineByName = existing.filter((e) => e.name.toLowerCase() === name.toLowerCase() && allowed.includes(e.buId));
    const unitId = namedUnit?.id ?? (mineByName.length === 1 ? mineByName[0].buId : me.primaryBu);
    const key = `${unitId}|${name.toLowerCase()}`;
    if (rejected.has(key)) continue;
    if (!plans.has(key)) {
      if (named.length > 1) warnings.push({ row: r, client: name, message: `A client belongs to one business unit; only "${named[0]}" was used.` });
      if (named.length && !namedUnit)
        warnings.push({ row: r, client: name, message: `Business unit "${named[0]}" isn't ${isSuperAdmin(admin) ? "in the master list" : "one of your business units"}, so ${mineByName.length === 1 ? "the existing client's unit" : "your primary unit"} was used.` });
    }

    const tooLong = CLIENT_IMPORT_COLUMNS.filter((c) => c.max && values[c.key].length > c.max).map((c) => `${c.header.replace(" *", "")} (max ${c.max})`);
    if (tooLong.length) {
      skipped.push({ row: r, client: name, message: `Too long: ${tooLong.join(", ")}.` });
      continue;
    }

    let plan = plans.get(key);
    if (!plan) {
      const match = existing.find((e) => e.name.toLowerCase() === name.toLowerCase() && e.buId === unitId);
      if (match && visibleIds && !visibleIds.has(match.id)) {
        skipped.push({ row: r, client: name, message: "You can't see this client, so it wasn't changed." });
        rejected.add(key);
        continue;
      }
      if (!match) {
        // Near-matches only within the unit; other units' clients are theirs
        const near = existing.find((e) => e.buId === unitId && looksLike(e, name)) ?? [...plans.values()].find((p) => !p.existingId && p.buIds[0] === unitId && looksLike(p, name));
        if (near && !allowSimilar) {
          similar.push({ row: r, client: name, existing: near.name });
          rejected.add(key);
          continue;
        }
      }
      plan = { row: r, name, existingId: match?.id ?? null, fields: {}, buIds: [unitId], contacts: [], hasPrimary: !!match && existingContacts.some((c) => c.clientId === match.id && c.isPrimary) };
    }

    // Client fields: the first non-empty value in the file wins.
    const problems: string[] = [];
    const f = plan.fields;
    const setText = (k: "shortCode" | "industry" | "country" | "city" | "targetBatch" | "territory" | "notes", v: string) => {
      if (v && f[k] === undefined) f[k] = v;
    };
    setText("shortCode", values.shortCode);
    if (values.industry && f.industry === undefined) {
      const i = normalizeIndustry(values.industry);
      f.industry = i ?? values.industry;
      if (!i) warnings.push({ row: r, client: name, message: `Industry "${values.industry}" isn't one of the listed industries; it was saved as written.` });
    }
    if (values.country && f.country === undefined) {
      const c = normalizeCountry(values.country);
      f.country = c ?? values.country;
      if (!c) warnings.push({ row: r, client: name, message: `Country "${values.country}" isn't on the country list; it was saved as written.` });
    }
    setText("city", values.city);
    setText("targetBatch", values.targetBatch);
    setText("territory", values.territory.replace(/\s+/g, " ").trim());
    setText("notes", values.notes);
    if (values.type && !f.type) {
      const t = parseType(values.type);
      if (t) f.type = t;
      else problems.push(`Type "${values.type}" isn't Client, Prospect, Partner or Vendor`);
    }
    if (values.bdStage && !f.bdStage) {
      const s = parseBdStage(values.bdStage);
      if (s) f.bdStage = s;
      else problems.push(`BD stage "${values.bdStage}" isn't Not started, Phase 1 – Intro & PreQualification, Phase 2 – Qualified pipeline, Phase 3 – Tendering / RFQ, Phase 4 – Awarded or Lost / On hold`);
    }
    if (values.status && !f.status) {
      const s = parseStatus(values.status);
      if (s) f.status = s;
      else problems.push(`Status "${values.status}" isn't Active, Inactive or Pending review`);
    }
    if (values.website && !f.website) {
      const w = /^https?:\/\//i.test(values.website) ? values.website : `https://${values.website}`;
      if (/^https?:\/\/\S+\.\S+$/i.test(w) && w.length <= 200) f.website = w;
      else problems.push(`Website "${values.website}" doesn't look like a web address`);
    }
    if (problems.length) {
      skipped.push({ row: r, client: name, message: `${problems.join("; ")}.` });
      rejected.add(key);
      plans.delete(key);
      continue;
    }

    if (values.owner && !f.accountOwnerId) {
      const o = values.owner.toLowerCase();
      const u = users.find((x) => x.email.toLowerCase() === o || x.username.toLowerCase() === o || x.fullName.toLowerCase() === o);
      if (u) f.accountOwnerId = u.id;
      else warnings.push({ row: r, client: name, message: `Account owner "${values.owner}" isn't an active user, so it was left empty.` });
    }

    // Contact on this row (skip ones the client already has, matched by email or else by name).
    if (values.contactName) {
      const email = values.email ? values.email.toLowerCase() : null;
      if (email && !isEmail(email)) {
        warnings.push({ row: r, client: name, message: `Contact "${values.contactName}" skipped: "${values.email}" isn't a valid email.` });
      } else {
        const known = [...existingContacts.filter((c) => c.clientId === plan.existingId), ...plan.contacts];
        const dup = known.some((c) => (email ? c.email?.toLowerCase() === email : !c.email && c.name.toLowerCase() === values.contactName.toLowerCase()));
        if (!dup) plan.contacts.push({ name: values.contactName, designation: values.designation || null, email, phone: values.phone || null });
      }
    } else if (values.email || values.phone || values.designation) {
      warnings.push({ row: r, client: name, message: "Contact details without a contact name were skipped." });
    }
    plans.set(key, plan);
  }

  // The account owner sees all of a client's bids, so they must be an active member of the client's unit
  const members = await db
    .select({ userId: schema.userBusinessUnits.userId, buId: schema.userBusinessUnits.businessUnitId })
    .from(schema.userBusinessUnits)
    .innerJoin(schema.users, eq(schema.users.id, schema.userBusinessUnits.userId))
    .where(eq(schema.users.status, "ACTIVE"));
  for (const p of plans.values()) {
    const owner = p.fields.accountOwnerId;
    if (!owner) continue;
    const unit = p.existingId ? existing.find((e) => e.id === p.existingId)?.buId : (p.buIds[0] ?? me.primaryBu);
    if (!members.some((m) => m.userId === owner && m.buId === unit)) {
      delete p.fields.accountOwnerId;
      warnings.push({ row: p.row, client: p.name, message: "The account owner isn't a member of the client's business unit, so it was left unchanged." });
    }
  }

  // New clients need a country.
  for (const [key, p] of plans) {
    if (!p.existingId && !p.fields.country) {
      skipped.push({ row: p.row, client: p.name, message: "Country is required for a new client." });
      plans.delete(key);
    }
  }

  const toCreate = [...plans.values()].filter((p) => !p.existingId);
  const toUpdate = [...plans.values()].filter((p) => p.existingId);
  const contactsAdded = [...plans.values()].reduce((n, p) => n + p.contacts.length, 0);
  const result: ClientImportResult = {
    checkOnly,
    created: toCreate.map((p) => p.name),
    updated: toUpdate.map((p) => p.name),
    contactsAdded,
    skipped: skipped.sort((a, b) => a.row - b.row),
    warnings,
    similar,
  };
  if (checkOnly) return result;

  // All or nothing. The upload is recorded: what it adds is tagged with its id, and the values it overwrites are
  // kept, so it can be traced (client page, Upload filter) and undone.
  const importId = await db.transaction(async (tx) => {
    const [imp] = await tx
      .insert(schema.clientImports)
      .values({ fileName: file.name.slice(0, 255), createdById: admin.id, created: toCreate.length, updated: toUpdate.length, contactsAdded, skipped: skipped.length })
      .returning({ id: schema.clientImports.id });
    for (const p of plans.values()) {
      let id = p.existingId;
      if (id) {
        const keys = Object.keys(p.fields) as (keyof Plan["fields"])[];
        if (keys.length) {
          const [old] = await tx.select().from(schema.clients).where(eq(schema.clients.id, id));
          const before: Record<string, unknown> = {};
          const after: Record<string, unknown> = {};
          for (const k of keys)
            if (old[k] !== p.fields[k]) {
              before[k] = old[k];
              after[k] = p.fields[k];
            }
          if (Object.keys(after).length) {
            await tx.update(schema.clients).set(p.fields).where(eq(schema.clients.id, id));
            await tx.insert(schema.clientImportChanges).values({ importId: imp.id, clientId: id, before, after });
          }
        }
      } else {
        // A new client without a business unit gets the importing Admin's primary unit, so it doesn't vanish from view.
        const businessUnitId = p.buIds[0] ?? me.primaryBu;
        const [c] = await tx
          .insert(schema.clients)
          .values({ type: "PROSPECT", status: "ACTIVE", ...p.fields, name: p.name, country: p.fields.country!, businessUnitId, createdById: admin.id, importId: imp.id })
          .returning({ id: schema.clients.id });
        id = c.id;
      }
      if (p.contacts.length)
        await tx
          .insert(schema.clientContacts)
          .values(p.contacts.map((c, i) => ({ ...c, clientId: id!, isPrimary: !p.hasPrimary && i === 0, ownerId: admin.id, importId: imp.id })));
    }
    return imp.id;
  });
  result.importId = importId;
  await audit(admin.id, "CLIENTS_IMPORTED", "client", null, {
    importId,
    file: file.name,
    created: toCreate.length,
    updated: toUpdate.length,
    contactsAdded,
    skipped: skipped.length,
    heldAsSimilar: similar.length,
  });
  revalidatePath("/clients");
  return result;
}
