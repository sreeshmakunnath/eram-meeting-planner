"use server";
import { and, eq, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { ActionState } from "@/components/action-form";
import { db, schema } from "@/db";
import { audit } from "@/lib/audit";
import { requireAdmin } from "@/lib/auth";
import { isCountry } from "@/lib/countries";
import { FormError, int, str, toFormError } from "@/lib/form";
import { canManageUnit } from "@/lib/vendor-app-access";
import { sameCompanyVendor } from "@/lib/vendor-app-duplicates";
import { email, text } from "@/lib/vendor-app-validate";

/**
 * An Admin adds a vendor or partner straight to the Vendors list, without an application (e.g. moving existing
 * vendors over). Only the essentials: no documents, bank details or categories. Same one-per-company-and-unit
 * rule as approving an application.
 */
export async function addVendorDirect(_: ActionState, fd: FormData): Promise<ActionState> {
  let id: number;
  try {
    const me = await requireAdmin();
    const buId = int(fd, "businessUnitId");
    if (!buId) throw new FormError("Choose the business unit.");
    if (!canManageUnit(me, buId)) throw new FormError("You can only add vendors to business units you are an Admin of.");
    const [bu] = await db.select().from(schema.businessUnits).where(and(eq(schema.businessUnits.id, buId), eq(schema.businessUnits.active, true)));
    if (!bu) throw new FormError("Choose an active business unit.");
    const country = str(fd, "country");
    if (!isCountry(country)) throw new FormError("Choose the country.");
    const legalName = text(fd, "legalName", "Company name", 200, true)!;
    const registrationNumber = text(fd, "registrationNumber", "Registration no.", 40, false);
    const taxId = text(fd, "taxId", "Tax ID", 40, false);
    const contactName = text(fd, "contactName", "Contact name", 100, false);
    const contactEmail = email(fd, "contactEmail", "Contact email", true)!;
    const contactPhone = text(fd, "contactPhone", "Contact phone", 30, false);

    const existing = await sameCompanyVendor({ businessUnitId: buId, country, registrationNumber, taxId, legalName });
    if (existing) throw new FormError(`This company is already vendor ${existing.code} (${existing.legalName}) in ${bu.name}.`);

    const seq = await db.execute<{ n: string }>(sql`select nextval('vendor_code_seq') as n`);
    const code = `V-${bu.code}-${String(seq.rows[0].n).padStart(5, "0")}`;
    const [v] = await db
      .insert(schema.vendors)
      .values({ code, businessUnitId: buId, legalName, country, registrationNumber, taxId, contactName, contactEmail, contactPhone, approvedAt: new Date(), approvedById: me.id })
      .returning({ id: schema.vendors.id });
    id = v.id;
    await audit(me.id, "VENDOR_ADDED_DIRECT", "vendor", id, { code, legalName, unit: bu.name });
    revalidatePath("/vendors");
  } catch (e) {
    return toFormError(e);
  }
  redirect(`/vendors/${id}?msg=added`);
}
