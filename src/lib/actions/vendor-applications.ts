"use server";
// Staff side of vendor applications: assignment, evaluation, request for information, decision, settings.
// Only actions are exported (every export of a "use server" file is callable from a browser); the rules live
// in vendor-app-access.ts.
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import type { ActionState } from "@/components/action-form";
import { db, schema } from "@/db";
import { audit } from "@/lib/audit";
import { isSuperAdmin, requireUser, type SessionUser } from "@/lib/auth";
import { isCountry } from "@/lib/countries";
import { FormError, int, str, toFormError } from "@/lib/form";
import { notify } from "@/lib/notifications";
import { decryptSecret } from "@/lib/secrets";
import { assignableUsers, canDecide, canEvaluate, canManageUnit, canSeeVendorApp, unitAdmins } from "@/lib/vendor-app-access";
import { activeVendorInUnit } from "@/lib/vendor-app-duplicates";
import { CHECK_LABEL, DOC_REVIEW_LABEL, VA_SECTIONS, sectionLabel } from "@/lib/vendor-app-labels";
import { mailApproved, mailAssigned, mailInfoRequested } from "@/lib/vendor-app-mail";
import { newToken, tokenExpiry, vendorKey } from "@/lib/vendor-app-public";
import { resolveDocs } from "@/lib/vendor-app-requirements";
import type { VendorAppPayload } from "@/lib/vendor-app-validate";

const a = schema.vendorApplications;
const docs = schema.vendorAppDocuments;
const ENTITY = "vendor_app";
type App = typeof a.$inferSelect;

async function load(me: SessionUser, id: number) {
  const [app] = await db.select().from(a).where(eq(a.id, id));
  if (!app || !canSeeVendorApp(me, app)) throw new FormError("You don't have access to this application.");
  return app;
}

/** The form carries the version it was opened at; a change by someone else in between stops the action. */
function sameVersion(app: App, fd: FormData) {
  const v = int(fd, "version");
  if (v != null && v !== app.version) throw new FormError("Someone else changed this application just now. Reload the page and try again.");
}

/** Status change guarded by the version read, so two people can't both decide. */
async function transition(app: App, values: Partial<App>) {
  const done = await db
    .update(a)
    .set({ ...values, version: sql`${a.version} + 1` })
    .where(and(eq(a.id, app.id), eq(a.version, app.version)))
    .returning({ id: a.id });
  if (!done.length) throw new FormError("Someone else changed this application just now. Reload the page and try again.");
}

const refresh = (id: number) => {
  revalidatePath(`/vendor-applications/${id}`);
  revalidatePath("/vendor-applications");
};

// ---------------------------------------------------------------------------------------------------------
// Assignment and evaluation
// ---------------------------------------------------------------------------------------------------------

export async function assignVendorApp(appId: number, _: ActionState, fd: FormData): Promise<ActionState> {
  const me = await requireUser();
  try {
    const app = await load(me, appId);
    if (!canManageUnit(me, app.businessUnitId)) throw new FormError("Only an Admin of this business unit can assign it.");
    if (!["SUBMITTED", "UNDER_REVIEW", "INFO_REQUESTED"].includes(app.status)) throw new FormError("This application is closed.");
    sameVersion(app, fd);
    const userId = int(fd, "assigneeId");
    const person = (await assignableUsers(app.businessUnitId)).find((u) => u.id === userId);
    if (!person) throw new FormError("Choose an active member of this business unit.");
    if (person.id === app.assignedToId) return { ok: `Already assigned to ${person.name}.` };

    const now = new Date();
    await transition(app, { assignedToId: person.id, ...(app.status === "SUBMITTED" ? { status: "UNDER_REVIEW" as const, statusChangedAt: now } : {}) });
    await db
      .update(schema.vendorAppAssignments)
      .set({ endedAt: now })
      .where(and(eq(schema.vendorAppAssignments.applicationId, app.id), isNull(schema.vendorAppAssignments.endedAt)));
    await db.insert(schema.vendorAppAssignments).values({ applicationId: app.id, assignedToId: person.id, assignedById: me.id });
    await audit(me.id, app.assignedToId ? "VENDOR_APP_REASSIGNED" : "VENDOR_APP_ASSIGNED", ENTITY, app.id, {
      to: person.name,
      ...(app.status === "SUBMITTED" ? { from: "SUBMITTED", status: "UNDER_REVIEW" } : {}),
    });
    await notify([person.id], { kind: "VENDOR_APP_ASSIGNED", title: `Vendor application ${app.reference} assigned to you`, body: app.legalName, href: `/vendor-applications/${app.id}`, actorId: me.id });
    if (person.id !== me.id) {
      const [u] = await db.select({ email: schema.users.email }).from(schema.users).where(eq(schema.users.id, person.id));
      after(() => mailAssigned(u.email, { id: app.id, reference: app.reference ?? "", company: app.legalName, by: me.name }));
    }
    refresh(app.id);
    return { ok: `Assigned to ${person.name}.` };
  } catch (e) {
    return toFormError(e);
  }
}

export async function saveVendorCheck(appId: number, section: string, _: ActionState, fd: FormData): Promise<ActionState> {
  const me = await requireUser();
  try {
    const app = await load(me, appId);
    if (!canEvaluate(me, app)) throw new FormError("This application can't be evaluated now.");
    if (!VA_SECTIONS.some((s) => s.key === section)) throw new FormError("Unknown section.");
    const result = str(fd, "result") as keyof typeof CHECK_LABEL | null;
    if (!result || !(result in CHECK_LABEL)) throw new FormError("Choose Pass, Fail or Needs info.");
    const note = str(fd, "note")?.slice(0, 2000) ?? null;
    if (result !== "PASS" && !note) throw new FormError("Add a note saying what's wrong or missing.");
    const c = schema.vendorAppChecks;
    await db
      .insert(c)
      .values({ applicationId: app.id, section, result, note, checkedById: me.id })
      .onConflictDoUpdate({ target: [c.applicationId, c.section], set: { result, note, checkedById: me.id, checkedAt: new Date() } });
    await audit(me.id, "VENDOR_APP_CHECKED", ENTITY, app.id, { section: sectionLabel(section), result: CHECK_LABEL[result], note });
    refresh(app.id);
    return { ok: "Saved." };
  } catch (e) {
    return toFormError(e);
  }
}

export async function reviewVendorDoc(appId: number, docId: number, _: ActionState, fd: FormData): Promise<ActionState> {
  const me = await requireUser();
  try {
    const app = await load(me, appId);
    if (!canEvaluate(me, app)) throw new FormError("This application can't be evaluated now.");
    const [doc] = await db.select().from(docs).where(and(eq(docs.id, docId), eq(docs.applicationId, app.id)));
    if (!doc) throw new FormError("Document not found.");
    const status = str(fd, "status") as keyof typeof DOC_REVIEW_LABEL | null;
    if (!status || !(status in DOC_REVIEW_LABEL)) throw new FormError("Choose a result.");
    const note = str(fd, "note")?.slice(0, 1000) ?? null;
    if ((status === "NEEDS_REPLACEMENT" || status === "REJECTED") && !note) throw new FormError("Add a note saying what's wrong.");
    await db.update(docs).set({ reviewStatus: status, reviewerNote: note, reviewedById: me.id, reviewedAt: new Date() }).where(eq(docs.id, doc.id));
    await audit(me.id, "VENDOR_APP_DOC_REVIEWED", ENTITY, app.id, { document: doc.label, file: doc.originalName, result: DOC_REVIEW_LABEL[status], note });
    refresh(app.id);
    return { ok: "Saved." };
  } catch (e) {
    return toFormError(e);
  }
}

export async function addVendorComment(appId: number, _: ActionState, fd: FormData): Promise<ActionState> {
  const me = await requireUser();
  try {
    const app = await load(me, appId);
    const body = str(fd, "body");
    if (!body) throw new FormError("Write a comment first.");
    await db.insert(schema.vendorAppComments).values({ applicationId: app.id, authorId: me.id, body: body.slice(0, 4000) });
    refresh(app.id);
    return { ok: "Comment added." };
  } catch (e) {
    return toFormError(e);
  }
}

/** The evaluator's (or an Admin's) recommendation; the decision itself stays with the unit's Admins. */
export async function recommendVendorApp(appId: number, _: ActionState, fd: FormData): Promise<ActionState> {
  const me = await requireUser();
  try {
    const app = await load(me, appId);
    if (!canEvaluate(me, app)) throw new FormError("This application can't be evaluated now.");
    const rec = str(fd, "recommendation");
    if (rec !== "APPROVE" && rec !== "REJECT" && rec !== "REQUEST_INFO") throw new FormError("Choose a recommendation.");
    const note = str(fd, "note")?.slice(0, 4000) ?? null;
    if (!note) throw new FormError("Add a short summary for the decision.");
    await db.update(a).set({ recommendation: rec, recommendationNote: note, recommendedById: me.id, recommendedAt: new Date() }).where(eq(a.id, app.id));
    await audit(me.id, "VENDOR_APP_RECOMMENDED", ENTITY, app.id, { recommendation: rec, note });
    if (!canManageUnit(me, app.businessUnitId)) {
      await notify(
        (await unitAdmins(app.businessUnitId)).map((u) => u.id),
        { kind: "VENDOR_APP_RESUBMITTED", title: `Recommendation on vendor application ${app.reference}`, body: `${me.name}: ${rec === "APPROVE" ? "approve" : rec === "REJECT" ? "reject" : "request more information"}.`, href: `/vendor-applications/${app.id}`, actorId: me.id },
      );
    }
    refresh(app.id);
    return { ok: "Recommendation saved." };
  } catch (e) {
    return toFormError(e);
  }
}

/** Shows the full bank account to someone who decides on the application; every look is logged. */
export async function revealVendorBank(appId: number, _: ActionState, __: FormData): Promise<ActionState> {
  const me = await requireUser();
  try {
    const app = await load(me, appId);
    if (!canManageUnit(me, app.businessUnitId)) throw new FormError("Only an Admin of this business unit can see the full account number.");
    if (!app.bankAccountEnc) throw new FormError("No account number saved.");
    let value: string;
    try {
      value = decryptSecret(app.bankAccountEnc);
    } catch {
      throw new FormError("The account number can't be read on this server (CREDENTIALS_KEY).");
    }
    await audit(me.id, "VENDOR_APP_BANK_VIEWED", ENTITY, app.id);
    return { ok: `Account: ${value.replace(/(.{4})/g, "$1 ").trim()}` };
  } catch (e) {
    return toFormError(e);
  }
}

// ---------------------------------------------------------------------------------------------------------
// Request information, approve, reject
// ---------------------------------------------------------------------------------------------------------

export async function requestVendorInfo(appId: number, _: ActionState, fd: FormData): Promise<ActionState> {
  const me = await requireUser();
  try {
    const app = await load(me, appId);
    if (!canDecide(me, app)) throw new FormError("Only an Admin of this business unit can ask the vendor for more information.");
    sameVersion(app, fd);
    const sections = fd.getAll("sections").map(String).filter((s) => VA_SECTIONS.some((x) => x.key === s && x.key !== "documents"));
    const docTypes = [...new Set(fd.getAll("docTypes").map(String))].filter((d) => /^[A-Z0-9_]{2,40}$/.test(d));
    const message = str(fd, "message")?.slice(0, 3000);
    if (!sections.length && !docTypes.length) throw new FormError("Tick what the vendor should update.");
    if (!message) throw new FormError("Write the message to the vendor.");

    const { token, hash } = newToken();
    const now = new Date();
    await transition(app, {
      status: "INFO_REQUESTED",
      statusChangedAt: now,
      infoRequest: { sections, docTypes, message, requestedAt: now.toISOString(), requestedById: me.id },
      draftTokenHash: hash,
      tokenExpiresAt: tokenExpiry(),
    });
    const items = [...sections.map(sectionLabel), ...(await docLabels(app, docTypes))];
    await audit(me.id, "VENDOR_APP_INFO_REQUESTED", ENTITY, app.id, { from: app.status, to: "INFO_REQUESTED", items, message });
    after(() => mailInfoRequested(app.primaryEmail, { reference: app.reference ?? "", company: app.legalName, message, items, key: vendorKey(app.id, token) }));
    refresh(app.id);
    return { ok: "Sent to the vendor." };
  } catch (e) {
    return toFormError(e);
  }
}

async function appCategoryIds(appId: number) {
  return (await db.select({ id: schema.vendorAppCategories.categoryId }).from(schema.vendorAppCategories).where(eq(schema.vendorAppCategories.applicationId, appId))).map((r) => r.id);
}

async function docLabels(app: App, codes: string[]) {
  if (!codes.length) return [];
  const all = await resolveDocs(app.businessUnitId, app.country, await appCategoryIds(app.id), app.taxRegistered);
  return codes.map((c) => all.find((d) => d.docTypeCode === c)?.label ?? c);
}

export async function approveVendorApp(appId: number, _: ActionState, fd: FormData): Promise<ActionState> {
  const me = await requireUser();
  try {
    const app = await load(me, appId);
    if (!canDecide(me, app)) throw new FormError("Only an Admin of this business unit can approve it.");
    sameVersion(app, fd);
    const note = str(fd, "note")?.slice(0, 2000) ?? null;

    // One vendor record per company and business unit.
    const existing = await activeVendorInUnit(app);
    if (existing)
      throw new FormError(
        `This company is already vendor ${existing.code} in this business unit (${existing.reference ? `application ${existing.reference}` : "added directly"}). Reject this application as a duplicate, or deactivate that vendor first if it should be replaced.`,
      );

    // Every required document must be reviewed as OK, unless the Admin records why not.
    const needed = (await resolveDocs(app.businessUnitId, app.country, await appCategoryIds(app.id), app.taxRegistered)).filter((d) => d.required);
    const current = await db.select().from(docs).where(and(eq(docs.applicationId, app.id), isNull(docs.supersededById)));
    const notOk = needed.filter((d) => !current.some((f) => f.docTypeCode === d.docTypeCode && f.reviewStatus === "OK")).map((d) => d.label);
    const override = str(fd, "override")?.slice(0, 1000) ?? null;
    if (notOk.length && !override) throw new FormError(`These required documents aren't marked OK yet: ${notOk.join(", ")}. Review them, or give a reason to approve anyway.`);

    const [bu] = await db.select().from(schema.businessUnits).where(eq(schema.businessUnits.id, app.businessUnitId));
    const seq = await db.execute<{ n: string }>(sql`select nextval('vendor_code_seq') as n`);
    const code = `V-${bu.code}-${String(seq.rows[0].n).padStart(5, "0")}`;
    const now = new Date();
    const p = (app.payload ?? {}) as VendorAppPayload;
    await transition(app, { status: "APPROVED", statusChangedAt: now, decidedAt: now, decidedById: me.id, decisionNote: note, draftTokenHash: null, tokenExpiresAt: null });
    await db.insert(schema.vendors).values({
      code,
      applicationId: app.id,
      businessUnitId: app.businessUnitId,
      legalName: app.legalName,
      country: app.country,
      registrationNumber: app.registrationNumber,
      taxId: app.taxId,
      contactName: p.contacts?.primary.name ?? null,
      contactEmail: app.primaryEmail,
      contactPhone: p.contacts?.primary.phone ?? null,
      approvedAt: now,
      approvedById: me.id,
    });
    await db
      .update(schema.vendorAppAssignments)
      .set({ endedAt: now })
      .where(and(eq(schema.vendorAppAssignments.applicationId, app.id), isNull(schema.vendorAppAssignments.endedAt)));
    await audit(me.id, "VENDOR_APP_APPROVED", ENTITY, app.id, { from: app.status, to: "APPROVED", vendorCode: code, note, override: notOk.length ? { documents: notOk, reason: override } : undefined });
    const to = [app.primaryEmail, ...(p.contacts?.finance?.email ? [p.contacts.finance.email] : [])];
    after(() => mailApproved(to, { reference: app.reference ?? "", company: app.legalName, unit: bu.name, code }));
    refresh(app.id);
    revalidatePath("/vendors");
    return { ok: `Approved. Vendor code ${code}.` };
  } catch (e) {
    return toFormError(e);
  }
}

/** Rejection is internal: the vendor isn't emailed (their status page says the review is complete). */
export async function rejectVendorApp(appId: number, _: ActionState, fd: FormData): Promise<ActionState> {
  const me = await requireUser();
  try {
    const app = await load(me, appId);
    if (!canDecide(me, app)) throw new FormError("Only an Admin of this business unit can reject it.");
    sameVersion(app, fd);
    const reason = str(fd, "reason")?.slice(0, 2000);
    if (!reason) throw new FormError("Give the reason for rejecting.");
    const now = new Date();
    await transition(app, { status: "REJECTED", statusChangedAt: now, decidedAt: now, decidedById: me.id, decisionNote: reason, draftTokenHash: null, tokenExpiresAt: null });
    await db
      .update(schema.vendorAppAssignments)
      .set({ endedAt: now })
      .where(and(eq(schema.vendorAppAssignments.applicationId, app.id), isNull(schema.vendorAppAssignments.endedAt)));
    await audit(me.id, "VENDOR_APP_REJECTED", ENTITY, app.id, { from: app.status, to: "REJECTED", reason });
    refresh(app.id);
    return { ok: "Rejected." };
  } catch (e) {
    return toFormError(e);
  }
}

// ---------------------------------------------------------------------------------------------------------
// Vendors
// ---------------------------------------------------------------------------------------------------------

export async function setVendorStatus(vendorId: number, _: ActionState, fd: FormData): Promise<ActionState> {
  const me = await requireUser();
  try {
    const [v] = await db.select().from(schema.vendors).where(eq(schema.vendors.id, vendorId));
    if (!v || !canManageUnit(me, v.businessUnitId)) throw new FormError("Only an Admin of this business unit can change the vendor.");
    const status = str(fd, "status");
    if (status !== "ACTIVE" && status !== "INACTIVE") throw new FormError("Choose a status.");
    await db.update(schema.vendors).set({ status }).where(eq(schema.vendors.id, v.id));
    await audit(me.id, "VENDOR_STATUS_CHANGED", "vendor", v.id, { code: v.code, status });
    revalidatePath(`/vendors/${v.id}`);
    revalidatePath("/vendors");
    return { ok: status === "ACTIVE" ? "Vendor is active." : "Vendor is inactive." };
  } catch (e) {
    return toFormError(e);
  }
}

// ---------------------------------------------------------------------------------------------------------
// Settings: categories, document requirements, country checks
// ---------------------------------------------------------------------------------------------------------

const settingsPath = "/vendor-applications/settings";

export async function saveVendorCategory(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await requireUser();
  try {
    const id = int(fd, "id");
    const c = schema.vendorCategories;
    const name = str(fd, "name")?.slice(0, 100);
    if (!name) throw new FormError("Name the category.");
    const sortOrder = int(fd, "sortOrder") ?? 0;
    const active = str(fd, "active") !== "off";
    if (id) {
      const [cat] = await db.select().from(c).where(eq(c.id, id));
      if (!cat || !canManageUnit(me, cat.businessUnitId)) throw new FormError("You can't change this category.");
      await db.update(c).set({ name, sortOrder, active }).where(eq(c.id, id));
      await audit(me.id, "VENDOR_CATEGORY_UPDATED", "vendor_category", id, { name, active });
    } else {
      const buId = int(fd, "businessUnitId");
      if (!buId || !canManageUnit(me, buId)) throw new FormError("Choose one of your business units.");
      const [row] = await db.insert(c).values({ businessUnitId: buId, name, sortOrder }).returning({ id: c.id });
      await audit(me.id, "VENDOR_CATEGORY_ADDED", "vendor_category", row.id, { name });
    }
    revalidatePath(settingsPath);
    return { ok: "Saved." };
  } catch (e) {
    const err = toFormError(e);
    return err.error?.includes("already in use") ? { error: "That category already exists in this business unit." } : err;
  }
}

/** Which of my units are listed on the public vendor portal. Applications already started carry on either way. */
export async function saveVendorPortalUnits(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await requireUser();
  try {
    const bu = schema.businessUnits;
    const shown = fd.getAll("unitIds").map(Number);
    const ids = fd.getAll("allUnitIds").map(Number).filter((id) => Number.isInteger(id) && canManageUnit(me, id));
    if (!ids.length) throw new FormError("You don't manage any business unit.");
    const before = await db.select({ id: bu.id, on: bu.acceptsVendorApps }).from(bu).where(inArray(bu.id, ids));
    for (const u of before) {
      const on = shown.includes(u.id);
      if (on === u.on) continue;
      await db.update(bu).set({ acceptsVendorApps: on }).where(eq(bu.id, u.id));
      await audit(me.id, on ? "VENDOR_PORTAL_OPENED" : "VENDOR_PORTAL_CLOSED", "business_unit", u.id, {});
    }
    revalidatePath(settingsPath);
    revalidatePath("/vendor-apply");
    return { ok: "Saved." };
  } catch (e) {
    return toFormError(e);
  }
}

/**
 * A document rule. Business-unit Admins manage rules of their own units; rules for every unit (no unit) are the
 * Super Admin's. A category belongs to one unit, so a category rule takes that unit.
 */
export async function saveDocRequirement(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await requireUser();
  try {
    const r = schema.vendorDocRequirements;
    const id = int(fd, "id");
    const existing = id ? (await db.select().from(r).where(eq(r.id, id)))[0] : null;
    if (id && !existing) throw new FormError("Rule not found.");
    const canTouch = (buId: number | null) => (buId == null ? isSuperAdmin(me) : canManageUnit(me, buId));
    if (existing && !canTouch(existing.businessUnitId)) throw new FormError("Only the Super Admin changes rules for every business unit.");

    let buId = existing ? existing.businessUnitId : int(fd, "businessUnitId");
    const categoryId = existing ? existing.categoryId : int(fd, "categoryId");
    if (categoryId) {
      const [cat] = await db.select().from(schema.vendorCategories).where(eq(schema.vendorCategories.id, categoryId));
      if (!cat) throw new FormError("Category not found.");
      buId = cat.businessUnitId;
    }
    if (!existing && !canTouch(buId ?? null)) throw new FormError(buId ? "Choose one of your business units." : "Only the Super Admin adds rules for every business unit.");
    const country = existing ? existing.country : str(fd, "country")?.toUpperCase() || null;
    if (country && !isCountry(country)) throw new FormError("Choose a valid country.");
    const docTypeCode = (existing?.docTypeCode ?? str(fd, "docTypeCode") ?? "").toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_|_$/g, "");
    if (!/^[A-Z0-9_]{2,40}$/.test(docTypeCode)) throw new FormError("Give the document a code, e.g. TRADE_LICENCE.");
    const label = str(fd, "label")?.slice(0, 150);
    if (!label) throw new FormError("Give the document a name.");
    const requirement = str(fd, "requirement");
    if (requirement !== "REQUIRED" && requirement !== "OPTIONAL" && requirement !== "IF_TAX_REGISTERED") throw new FormError("Choose whether it's required.");
    const values = {
      label,
      requirement: requirement as "REQUIRED" | "OPTIONAL" | "IF_TAX_REGISTERED",
      hasExpiry: str(fd, "hasExpiry") === "on",
      multiple: str(fd, "multiple") === "on",
      helpText: str(fd, "helpText")?.slice(0, 300) ?? null,
      active: str(fd, "active") !== "off",
      sortOrder: int(fd, "sortOrder") ?? 50,
    };
    if (existing) {
      await db.update(r).set(values).where(eq(r.id, existing.id));
      await audit(me.id, "VENDOR_DOC_RULE_UPDATED", "vendor_doc_rule", existing.id, { docTypeCode, ...values });
    } else {
      const [row] = await db.insert(r).values({ ...values, businessUnitId: buId ?? null, country, categoryId: categoryId ?? null, docTypeCode }).returning({ id: r.id });
      await audit(me.id, "VENDOR_DOC_RULE_ADDED", "vendor_doc_rule", row.id, { docTypeCode, businessUnitId: buId, country, categoryId, ...values });
    }
    revalidatePath(settingsPath);
    return { ok: "Saved." };
  } catch (e) {
    const err = toFormError(e);
    return err.error?.includes("already in use") ? { error: "There's already a rule for this document with the same unit, country and category. Edit that one instead." } : err;
  }
}

export async function deleteDocRequirement(id: number): Promise<void> {
  const me = await requireUser();
  const r = schema.vendorDocRequirements;
  const [row] = await db.select().from(r).where(eq(r.id, id));
  if (!row || !(row.businessUnitId == null ? isSuperAdmin(me) : canManageUnit(me, row.businessUnitId))) return;
  await db.delete(r).where(eq(r.id, id));
  await audit(me.id, "VENDOR_DOC_RULE_DELETED", "vendor_doc_rule", id, { docTypeCode: row.docTypeCode, country: row.country, businessUnitId: row.businessUnitId });
  revalidatePath(settingsPath);
}

/** Country format checks apply to every unit, so they're the Super Admin's. */
export async function saveFieldValidator(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await requireUser();
  try {
    if (!isSuperAdmin(me)) throw new FormError("Only the Super Admin manages country checks.");
    const v = schema.vendorFieldValidators;
    const id = int(fd, "id");
    const country = str(fd, "country")?.toUpperCase();
    if (!isCountry(country)) throw new FormError("Choose a country.");
    const field = str(fd, "field");
    if (field !== "registration_number" && field !== "tax_id") throw new FormError("Choose the field.");
    const pattern = str(fd, "pattern")?.slice(0, 200);
    if (!pattern) throw new FormError("Enter the pattern.");
    try {
      new RegExp(pattern);
    } catch {
      throw new FormError("That pattern isn't a valid regular expression.");
    }
    const message = str(fd, "message")?.slice(0, 200);
    if (!message) throw new FormError("Enter the message shown when it doesn't match.");
    const values = { country, field, pattern, message, blocking: str(fd, "blocking") === "on", active: fd.getAll("active").includes("on") };
    if (id) await db.update(v).set(values).where(eq(v.id, id));
    else await db.insert(v).values(values);
    await audit(me.id, id ? "VENDOR_CHECK_UPDATED" : "VENDOR_CHECK_ADDED", "vendor_field_validator", id ?? null, values);
    revalidatePath(settingsPath);
    return { ok: "Saved." };
  } catch (e) {
    const err = toFormError(e);
    return err.error?.includes("already in use") ? { error: "That country already has a check for this field. Edit it instead." } : err;
  }
}

export async function deleteFieldValidator(id: number): Promise<void> {
  const me = await requireUser();
  if (!isSuperAdmin(me)) return;
  await db.delete(schema.vendorFieldValidators).where(eq(schema.vendorFieldValidators.id, id));
  await audit(me.id, "VENDOR_CHECK_DELETED", "vendor_field_validator", id);
  revalidatePath(settingsPath);
}

/** Copies the starting category list into a unit that has none yet (units added after the module was set up). */
export async function addDefaultCategories(buId: number): Promise<void> {
  const me = await requireUser();
  if (!canManageUnit(me, buId)) return;
  const c = schema.vendorCategories;
  const [has] = await db.select({ id: c.id }).from(c).where(eq(c.businessUnitId, buId)).limit(1);
  if (has) return;
  const names = [
    "Manpower supply",
    "Construction and civil works",
    "Mechanical and electrical",
    "IT and telecom",
    "Facility management",
    "Logistics and transport",
    "Equipment rental",
    "Consultancy and professional services",
    "Materials and supplies",
    "Other",
  ];
  await db.insert(c).values(names.map((name, i) => ({ businessUnitId: buId, name, sortOrder: i + 1 })));
  await audit(me.id, "VENDOR_CATEGORIES_DEFAULTED", "vendor_category", null, { businessUnitId: buId });
  revalidatePath(settingsPath);
}
