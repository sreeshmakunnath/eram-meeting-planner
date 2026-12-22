"use server";
// The vendor's side of an application (public, no sign-in). Every action finds the application from the
// private cookie and checks what may change in its current state. Only actions are exported: every export of a
// "use server" file can be called from any browser.
import { and, count, eq, inArray, isNull, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { after } from "next/server";
import type { ActionState } from "@/components/action-form";
import { db, schema } from "@/db";
import { audit } from "@/lib/audit";
import { isCountry, isCurrency } from "@/lib/countries";
import { FormError, int, ints, str, toFormError } from "@/lib/form";
import { notify } from "@/lib/notifications";
import { encryptSecret, fingerprintSecret } from "@/lib/secrets";
import { deleteFile, readFileBytes, sha256 } from "@/lib/storage";
import { unitAdmins } from "@/lib/vendor-app-access";
import { CERTIFICATIONS, DECLARATIONS, DECLARATIONS_VERSION, EMPLOYEE_BANDS, LEGAL_FORMS, MAX_DOCS_PER_APPLICATION, MAX_UPLOAD_BYTES, UPLOAD_TYPES, sectionLabel, type VaSection } from "@/lib/vendor-app-labels";
import { mailResumeLink, mailUnitNewApplication, mailVendorAcknowledgement } from "@/lib/vendor-app-mail";
import {
  clientIp,
  currentVendorApp,
  editableSections,
  newToken,
  purgeExpiredDrafts,
  recentStarts,
  setVendorCookie,
  tokenExpiry,
  uploadFolder,
  VENDOR_COOKIE,
  vendorKey,
  turnstileProblem,
} from "@/lib/vendor-app-public";
import { countryValidators, resolveDocs, unitCategories } from "@/lib/vendor-app-requirements";
import {
  bicOk,
  checkGenericId,
  cleanFileName,
  compact,
  dateField,
  email,
  ibanProblem,
  isExpired,
  localAccountOk,
  looksLikeIban,
  normId,
  phone,
  sniffType,
  text,
  validatorResult,
  website,
  type Address,
  type Person,
  type VendorAppPayload,
} from "@/lib/vendor-app-validate";

const a = schema.vendorApplications;
const docs = schema.vendorAppDocuments;
type App = typeof a.$inferSelect;
const ENTITY = "vendor_app";

/** The vendor's application, if this section may be changed now. */
async function editable(section: VaSection) {
  const app = await currentVendorApp();
  if (!app) throw new FormError("Your session has expired. Open the link from your email to continue.");
  if (!editableSections(app).includes(section)) throw new FormError(app.status === "DRAFT" || app.status === "INFO_REQUESTED" ? "This part can't be changed now." : "This application has been submitted and can't be changed.");
  return app;
}

/** Saves a step: extends the link's validity and records how far the vendor got. */
async function saveStep(app: App, step: number, values: Partial<App>) {
  await db
    .update(a)
    .set({ ...values, stepsDone: Math.max(app.stepsDone, step), tokenExpiresAt: tokenExpiry() })
    .where(eq(a.id, app.id));
}

/** Where to go after saving a step: the next step in a draft, the review page when fixing requested items. */
const nextHref = (app: App, step: number) => `/vendor-apply/form?step=${app.status === "INFO_REQUESTED" ? 6 : step + 1}`;

const payloadOf = (app: App) => (app.payload ?? {}) as VendorAppPayload;

async function checkCountryRules(country: string, field: "registration_number" | "tax_id", value: string | null) {
  for (const v of await countryValidators(country)) {
    if (v.field !== field || !v.blocking) continue;
    const problem = validatorResult(v, value);
    if (problem) throw new FormError(problem);
  }
}

function address(fd: FormData, p: string, label: string): Address {
  const country = str(fd, `${p}Country`);
  if (!isCountry(country)) throw new FormError(`${label}: choose the country.`);
  return {
    line1: text(fd, `${p}Line1`, `${label}: address line 1`, 200, true)!,
    line2: text(fd, `${p}Line2`, `${label}: address line 2`, 200, false),
    city: text(fd, `${p}City`, `${label}: city`, 100, true)!,
    region: text(fd, `${p}Region`, `${label}: state, province or region`, 100, false),
    postalCode: text(fd, `${p}PostalCode`, `${label}: postal code`, 20, false),
    country,
  };
}

function person(fd: FormData, p: string, label: string, required: boolean): Person | null {
  const name = text(fd, `${p}Name`, `${label}: name`, 100, required);
  const mail = email(fd, `${p}Email`, `${label}: email`, required);
  const tel = phone(fd, `${p}Phone`, `${label}: phone`, required);
  if (!name && !mail && !tel) return null;
  if (!name) throw new FormError(`${label}: add the name, or clear the other fields.`);
  if (!mail && !tel) throw new FormError(`${label}: add an email or a phone number.`);
  return { name, email: mail, phone: tel };
}

// ---------------------------------------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------------------------------------

/** First page: business unit, company, country and email. Creates the draft and emails the private link. */
export async function startVendorApplication(_: ActionState, fd: FormData): Promise<ActionState> {
  try {
    // A hidden field people don't see; bots tend to fill every field.
    if (str(fd, "faxNumber")) throw new FormError("Please try again.");
    const ip = await clientIp();
    const botCheck = await turnstileProblem(str(fd, "cf-turnstile-response"), ip, "vendor_start");
    if (botCheck) throw new FormError(botCheck);

    const buId = int(fd, "businessUnitId");
    const [bu] = buId ? await db.select().from(schema.businessUnits).where(and(eq(schema.businessUnits.id, buId), eq(schema.businessUnits.active, true), eq(schema.businessUnits.acceptsVendorApps, true))) : [];
    if (!bu) throw new FormError("Choose the ERAM business unit you're applying to.");
    const legalName = text(fd, "legalName", "Legal company name", 200, true)!;
    const country = str(fd, "country");
    if (!isCountry(country)) throw new FormError("Choose the country of registration.");
    const mail = email(fd, "email", "Email", true)!;
    if (str(fd, "privacy") !== "on") throw new FormError("Please confirm you've read the privacy notice.");

    const recent = await recentStarts(ip, mail);
    if (recent.byIp >= 10 || recent.byEmail >= 3) throw new FormError("Too many applications were started from here in the last hour. Please try again later, or use the link in the email you already received.");

    const { token, hash } = newToken();
    const [row] = await db
      .insert(a)
      .values({
        businessUnitId: bu.id,
        legalName,
        country,
        primaryEmail: mail,
        draftTokenHash: hash,
        tokenExpiresAt: tokenExpiry(),
        createdIp: ip,
        payload: {},
      })
      .returning({ id: a.id });
    await setVendorCookie(row.id, token);
    await audit(null, "VENDOR_APP_STARTED", ENTITY, row.id, { actor: "vendor", unit: bu.name });
    after(async () => {
      await mailResumeLink(mail, legalName, vendorKey(row.id, token));
      await purgeExpiredDrafts();
    });
  } catch (e) {
    return toFormError(e);
  }
  redirect("/vendor-apply/form?step=1");
}

/** Forgets the application on this browser (the emailed link still works). */
export async function leaveVendorApplication() {
  (await cookies()).delete(VENDOR_COOKIE);
  redirect("/vendor-apply");
}

// ---------------------------------------------------------------------------------------------------------
// Steps 1-4
// ---------------------------------------------------------------------------------------------------------

export async function saveCompany(_: ActionState, fd: FormData): Promise<ActionState> {
  let app: App;
  try {
    app = await editable("company");
    const country = str(fd, "country");
    if (!isCountry(country)) throw new FormError("Choose the country of registration.");
    const legalForm = str(fd, "legalForm");
    if (!LEGAL_FORMS.some((f) => f.value === legalForm)) throw new FormError("Choose the legal form.");
    const regNo = checkGenericId(text(fd, "registrationNumber", "Company registration number", 30, true)!, "Company registration number");
    await checkCountryRules(country, "registration_number", normId(regNo));
    const year = int(fd, "yearEstablished");
    if (year != null && (year < 1800 || year > new Date().getFullYear())) throw new FormError("Year established doesn't look right.");
    const band = str(fd, "employeesBand");
    if (band && !EMPLOYEE_BANDS.includes(band)) throw new FormError("Choose the number of employees from the list.");
    const registered = address(fd, "addr", "Registered address");
    const operating = str(fd, "operatingDifferent") === "on" ? address(fd, "op", "Operating address") : null;

    await saveStep(app, 1, {
      legalName: text(fd, "legalName", "Legal company name", 200, true)!,
      legalNameLocal: text(fd, "legalNameLocal", "Name in local language", 200, false),
      tradingName: text(fd, "tradingName", "Trading name", 200, false),
      country,
      legalForm,
      registrationNumber: regNo,
      registrationNumberNorm: normId(regNo),
      registrationIssued: dateField(fd, "registrationIssued", "Registration issue date", { past: true }),
      registrationExpiry: dateField(fd, "registrationExpiry", "Registration expiry date", { future: true }),
      yearEstablished: year,
      employeesBand: band,
      website: website(fd, "website"),
      payload: { ...payloadOf(app), address: registered, operatingAddress: operating },
    });
  } catch (e) {
    return toFormError(e);
  }
  redirect(nextHref(app, 1));
}

export async function saveContacts(_: ActionState, fd: FormData): Promise<ActionState> {
  let app: App;
  try {
    app = await editable("contacts");
    const primary = person(fd, "primary", "Primary contact", true)!;
    const title = text(fd, "primaryTitle", "Primary contact: job title", 100, true);
    const finance = person(fd, "finance", "Finance contact", false);
    const additional = person(fd, "additional", "Additional contact", false);
    await saveStep(app, 2, {
      primaryEmail: primary.email!,
      payload: { ...payloadOf(app), contacts: { primary: { ...primary, title }, finance, additional } },
    });
  } catch (e) {
    return toFormError(e);
  }
  redirect(nextHref(app, 2));
}

export async function saveCategories(_: ActionState, fd: FormData): Promise<ActionState> {
  let app: App;
  try {
    app = await editable("categories");
    const offered = await unitCategories(app.businessUnitId);
    const picked = ints(fd, "categoryIds").filter((id) => offered.some((c) => c.id === id));
    if (!picked.length) throw new FormError("Choose at least one supply category.");
    const regions = [...new Set(fd.getAll("regionsServed").map(String))].filter(isCountry);
    if (!regions.length) throw new FormError("Choose at least one country you serve.");
    const certs = fd.getAll("certifications").map(String).filter((c) => CERTIFICATIONS.includes(c));
    await db.transaction(async (tx) => {
      await tx.delete(schema.vendorAppCategories).where(eq(schema.vendorAppCategories.applicationId, app.id));
      await tx.insert(schema.vendorAppCategories).values(picked.map((categoryId) => ({ applicationId: app.id, categoryId })));
    });
    await saveStep(app, 3, {
      payload: {
        ...payloadOf(app),
        regionsServed: regions.slice(0, 250),
        services: text(fd, "services", "Description of services", 1500, false),
        certifications: certs,
        certificationsOther: text(fd, "certificationsOther", "Other certifications", 300, false),
      },
    });
  } catch (e) {
    return toFormError(e);
  }
  redirect(nextHref(app, 3));
}

export async function saveTaxBank(_: ActionState, fd: FormData): Promise<ActionState> {
  let app: App;
  try {
    app = await editable("tax_bank");
    const taxAnswer = str(fd, "taxRegistered");
    if (taxAnswer !== "yes" && taxAnswer !== "no") throw new FormError("Say whether the company is registered for VAT, GST or sales tax.");
    const taxRegistered = taxAnswer === "yes";
    let taxId: string | null = null;
    if (taxRegistered) {
      taxId = checkGenericId(text(fd, "taxId", "Tax identification number", 30, true)!, "Tax identification number");
      await checkCountryRules(app.country, "tax_id", normId(taxId));
    }

    const bankCountry = str(fd, "bankCountry");
    if (!isCountry(bankCountry)) throw new FormError("Choose the bank's country.");
    const currency = str(fd, "currency")?.toUpperCase() ?? null;
    if (!isCurrency(currency)) throw new FormError("Choose the account currency.");

    // The account number: a new value replaces the stored one; left empty, the stored one stays.
    const accountRaw = str(fd, "bankAccount");
    let account: { enc: string; last4: string; iban: boolean; fp: string } | null = null;
    if (accountRaw) {
      const value = compact(accountRaw).replace(/-/g, "");
      const iban = looksLikeIban(value);
      if (iban) {
        const problem = ibanProblem(value);
        if (problem) throw new FormError(problem);
      } else if (!localAccountOk(value)) throw new FormError("Account number: use 4 to 34 letters or digits, or a valid IBAN.");
      let enc: string;
      let fp: string;
      try {
        enc = encryptSecret(value);
        // An IBAN identifies the account on its own; a local number only together with the bank's country.
        fp = fingerprintSecret("vendor-bank", iban ? value : `${bankCountry}:${value}`);
      } catch (e) {
        console.error("bank account encryption unavailable", e);
        throw new FormError("Bank details can't be saved right now. Please try again later.");
      }
      account = { enc, last4: value.slice(-4), iban, fp };
    } else if (!app.bankAccountEnc) throw new FormError("Account number or IBAN is required.");
    const isIban = account ? account.iban : !!app.bankAccountIsIban;

    const swiftRaw = str(fd, "bankSwift");
    const swift = swiftRaw ? compact(swiftRaw) : null;
    if (swift && !bicOk(swift)) throw new FormError("SWIFT/BIC code has 8 or 11 letters and digits, e.g. ABCDGB2L.");
    if (!swift && (!isIban || bankCountry !== app.country)) throw new FormError("SWIFT/BIC code is required when the bank is in another country or there's no IBAN.");

    await saveStep(app, 4, {
      taxRegistered,
      taxId,
      taxIdNorm: normId(taxId),
      taxCertExpiry: taxRegistered ? dateField(fd, "taxCertExpiry", "Tax certificate expiry date", { future: true }) : null,
      bankName: text(fd, "bankName", "Bank name", 150, true),
      bankCountry,
      accountHolder: text(fd, "accountHolder", "Account holder name", 200, true),
      ...(account ? { bankAccountEnc: account.enc, bankAccountLast4: account.last4, bankAccountIsIban: account.iban, bankAccountFp: account.fp } : {}),
      bankSwift: swift,
      bankLocalCode: text(fd, "bankLocalCode", "Bank or branch code", 30, false),
      currency,
      paymentTerms: text(fd, "paymentTerms", "Preferred payment terms", 100, false),
    });
  } catch (e) {
    return toFormError(e);
  }
  redirect(nextHref(app, 4));
}

// ---------------------------------------------------------------------------------------------------------
// Step 5: documents
// ---------------------------------------------------------------------------------------------------------

async function appCategoryIds(appId: number) {
  const rows = await db.select({ id: schema.vendorAppCategories.categoryId }).from(schema.vendorAppCategories).where(eq(schema.vendorAppCategories.applicationId, appId));
  return rows.map((r) => r.id);
}

/** Document types this application asks for (from the configuration). */
async function docsFor(app: App) {
  return resolveDocs(app.businessUnitId, app.country, await appCategoryIds(app.id), app.taxRegistered);
}

/** May the vendor upload this document type now? After "request more information", only the requested ones. */
function docTypeOpen(app: App, docType: string) {
  if (app.status === "DRAFT") return true;
  const req = app.infoRequest;
  return !!req && (req.sections.includes("documents") || req.docTypes.includes(docType));
}

/** Attaches an uploaded file (already in storage) to the application, after checking the file itself. */
export async function attachVendorDocument(_: ActionState, fd: FormData): Promise<ActionState> {
  try {
    const app = await editable("documents");
    const docType = str(fd, "docType") ?? "";
    const spec = (await docsFor(app)).find((d) => d.docTypeCode === docType);
    if (!spec || !docTypeOpen(app, docType)) throw new FormError("This document can't be added now.");

    const key = str(fd, "fileKey");
    const m = key?.match(new RegExp(`^${uploadFolder(app.id)}/[a-f0-9]{32}\\.(pdf|jpg|png)$`));
    if (!key || !m) throw new FormError("Choose the file first.");
    const [used] = await db.select({ id: docs.id }).from(docs).where(eq(docs.storageKey, key));
    if (used) throw new FormError("That file is already attached.");
    const bytes = await readFileBytes(key);
    if (!bytes) throw new FormError("The upload didn't arrive. Please choose the file again.");
    if (bytes.length > MAX_UPLOAD_BYTES || sniffType(bytes) !== m[1]) {
      await deleteFile(key);
      throw new FormError(bytes.length > MAX_UPLOAD_BYTES ? "That file is larger than 10 MB." : "Upload a PDF, JPG or PNG file.");
    }
    const [{ n }] = await db.select({ n: count() }).from(docs).where(eq(docs.applicationId, app.id));
    if (n >= MAX_DOCS_PER_APPLICATION) throw new FormError("This application has reached the maximum number of files.");

    const issuedOn = dateField(fd, "issuedOn", "Issue date", { past: true });
    const expiresOn = spec.hasExpiry ? dateField(fd, "expiresOn", "Expiry date", { required: true, future: true }) : null;

    const replaced = spec.multiple
      ? []
      : await db
          .select()
          .from(docs)
          .where(and(eq(docs.applicationId, app.id), eq(docs.docTypeCode, docType), isNull(docs.supersededById)));
    const [row] = await db
      .insert(docs)
      .values({
        applicationId: app.id,
        requirementId: spec.requirementId,
        docTypeCode: docType,
        label: spec.label,
        storageKey: key,
        originalName: cleanFileName(str(fd, "fileName")),
        mimeType: UPLOAD_TYPES[m[1]].mime,
        sizeBytes: bytes.length,
        sha256: sha256(bytes),
        issuedOn,
        expiresOn,
      })
      .returning({ id: docs.id });
    for (const old of replaced) {
      if (app.status === "DRAFT") {
        // Nobody at ERAM has seen a draft's files: just drop the old one.
        await db.delete(docs).where(eq(docs.id, old.id));
        await deleteFile(old.storageKey);
      } else await db.update(docs).set({ supersededById: row.id }).where(eq(docs.id, old.id));
    }
    await db.update(a).set({ tokenExpiresAt: tokenExpiry() }).where(eq(a.id, app.id));
    if (app.status !== "DRAFT") await audit(null, "VENDOR_APP_DOC_ADDED", ENTITY, app.id, { actor: "vendor", document: spec.label });
    revalidatePath("/vendor-apply/form");
    return { ok: `${spec.label} added.` };
  } catch (e) {
    return toFormError(e);
  }
}

/** Removes a file the vendor added in the current round (all of a draft's; only the new ones after an info request). */
export async function removeVendorDocument(docId: number): Promise<void> {
  const app = await editable("documents").catch(() => null);
  if (!app) return;
  const [doc] = await db.select().from(docs).where(and(eq(docs.id, docId), eq(docs.applicationId, app.id)));
  if (!doc) return;
  const since = app.infoRequest ? new Date(app.infoRequest.requestedAt) : null;
  if (app.status !== "DRAFT" && (!since || doc.createdAt <= since)) return;
  await db.delete(docs).where(eq(docs.id, doc.id)); // files it replaced become current again (FK set null)
  await deleteFile(doc.storageKey);
  if (app.status !== "DRAFT") await audit(null, "VENDOR_APP_DOC_REMOVED", ENTITY, app.id, { actor: "vendor", document: doc.label });
  redirect("/vendor-apply/form?step=5");
}

/** "Continue" on the documents step: every required document must be there. */
export async function finishDocuments(_: ActionState, __: FormData): Promise<ActionState> {
  let app: App;
  try {
    app = await editable("documents");
    const missing = await missingDocuments(app);
    if (missing.length) throw new FormError(`Still needed: ${missing.join(", ")}.`);
    await saveStep(app, 5, {});
  } catch (e) {
    return toFormError(e);
  }
  redirect(nextHref(app, 5));
}

/** Required documents not uploaded (or expired) for this application. */
async function missingDocuments(app: App) {
  const needed = (await docsFor(app)).filter((d) => d.required);
  const have = await db
    .select({ type: docs.docTypeCode, expiresOn: docs.expiresOn })
    .from(docs)
    .where(and(eq(docs.applicationId, app.id), isNull(docs.supersededById)));
  return needed.filter((d) => !have.some((h) => h.type === d.docTypeCode && !isExpired(h.expiresOn))).map((d) => d.label);
}

// ---------------------------------------------------------------------------------------------------------
// Step 6: submit
// ---------------------------------------------------------------------------------------------------------

export async function submitVendorApplication(_: ActionState, fd: FormData): Promise<ActionState> {
  try {
    const app = await currentVendorApp();
    if (!app) throw new FormError("Your session has expired. Open the link from your email to continue.");
    if (app.status !== "DRAFT" && app.status !== "INFO_REQUESTED") throw new FormError("This application has already been submitted.");
    const ip = await clientIp();
    const botCheck = await turnstileProblem(str(fd, "cf-turnstile-response"), ip, "vendor_submit");
    if (botCheck) throw new FormError(botCheck);

    // Everything again, in case something changed or expired since it was saved.
    if (app.stepsDone < 5) throw new FormError("Please complete every step before submitting.");
    const cats = await appCategoryIds(app.id);
    const active = await unitCategories(app.businessUnitId);
    if (!cats.some((c) => active.some((x) => x.id === c))) throw new FormError("Choose at least one supply category (step 3).");
    if (isExpired(app.registrationExpiry)) throw new FormError("The company registration has expired (step 1).");
    if (app.taxRegistered && isExpired(app.taxCertExpiry)) throw new FormError("The tax certificate has expired (step 4).");
    const missing = await missingDocuments(app);
    if (missing.length) throw new FormError(`Still needed (step 5): ${missing.join(", ")}.`);

    const [bu] = await db.select().from(schema.businessUnits).where(eq(schema.businessUnits.id, app.businessUnitId));
    const admins = await unitAdmins(app.businessUnitId);
    const now = new Date();

    if (app.status === "DRAFT") {
      if (!DECLARATIONS.every((d) => str(fd, `decl_${d.key}`) === "on")) throw new FormError("Please accept all three declarations.");
      const seq = await db.execute<{ n: string }>(sql`select nextval('vendor_app_ref_seq') as n`);
      const reference = `VA-${now.getFullYear()}-${String(seq.rows[0].n).padStart(5, "0")}`;
      const done = await db
        .update(a)
        .set({
          status: "SUBMITTED",
          reference,
          submittedAt: now,
          statusChangedAt: now,
          declarations: { version: DECLARATIONS_VERSION, acceptedAt: now.toISOString(), ip },
          version: sql`${a.version} + 1`,
        })
        .where(and(eq(a.id, app.id), eq(a.status, "DRAFT")))
        .returning({ id: a.id });
      if (!done.length) throw new FormError("This application has already been submitted.");
      await audit(null, "VENDOR_APP_SUBMITTED", ENTITY, app.id, { actor: "vendor", from: "DRAFT", to: "SUBMITTED", reference });
      await notify(
        admins.map((u) => u.id),
        { kind: "VENDOR_APP_SUBMITTED", title: `New vendor application ${reference}`, body: `${app.legalName} applied to ${bu.name}.`, href: `/vendor-applications/${app.id}` },
      );
      const catNames = await db.select({ name: schema.vendorCategories.name }).from(schema.vendorCategories).where(inArray(schema.vendorCategories.id, cats.length ? cats : [0]));
      after(async () => {
        await mailUnitNewApplication(
          admins.map((u) => u.email),
          { id: app.id, reference, company: app.legalName, country: app.country, unit: bu.name, categories: catNames.map((c) => c.name), submittedAt: now },
        );
        await mailVendorAcknowledgement(app.primaryEmail, app.legalName, reference, bu.name);
      });
    } else {
      // Back from "more information needed": to the evaluator if there is one, else to the unit's queue.
      const to = app.assignedToId ? "UNDER_REVIEW" : "SUBMITTED";
      const asked = app.infoRequest;
      const done = await db
        .update(a)
        .set({ status: to, statusChangedAt: now, infoRequest: null, version: sql`${a.version} + 1` })
        .where(and(eq(a.id, app.id), eq(a.status, "INFO_REQUESTED")))
        .returning({ id: a.id });
      if (!done.length) throw new FormError("This application has already been sent back.");
      await audit(null, "VENDOR_APP_RESUBMITTED", ENTITY, app.id, {
        actor: "vendor",
        from: "INFO_REQUESTED",
        to,
        updated: asked ? [...asked.sections.map(sectionLabel), ...asked.docTypes] : [],
      });
      await notify([...admins.map((u) => u.id), ...(app.assignedToId ? [app.assignedToId] : [])], {
        kind: "VENDOR_APP_RESUBMITTED",
        title: `Vendor application ${app.reference} updated`,
        body: `${app.legalName} sent the requested information.`,
        href: `/vendor-applications/${app.id}`,
      });
    }
  } catch (e) {
    return toFormError(e);
  }
  redirect("/vendor-apply/done");
}
