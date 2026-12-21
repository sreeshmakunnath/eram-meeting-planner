"use server";
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import { runContactImport, type ContactImportResult } from "@/lib/contact-import";

/** Client contacts import from the upload form. Admins only. */
export async function importContacts(_: ContactImportResult | undefined, fd: FormData): Promise<ContactImportResult> {
  const admin = await requireAdmin();
  const file = fd.get("file");
  const result = await runContactImport(admin, file instanceof File ? file : null, fd.get("intent") !== "import");
  if (!result.error && !result.checkOnly) revalidatePath("/clients");
  return result;
}
