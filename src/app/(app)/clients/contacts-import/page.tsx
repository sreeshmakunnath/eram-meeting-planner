import Link from "next/link";
import { PageHeader } from "@/components/ui";
import { importContacts } from "@/lib/actions/contact-import";
import { requireAdmin } from "@/lib/auth";
import { ContactImportForm } from "./import-form";

export default async function ContactImportPage() {
  await requireAdmin();
  return (
    <>
      <PageHeader
        title="Import client contacts"
        subtitle="Add or update contacts of existing clients from an Excel sheet."
        actions={
          <Link href="/clients" className="btn-secondary">
            Back to clients
          </Link>
        }
      />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
        <div className="card space-y-3 p-5 text-sm text-slate-600">
          <ol className="list-decimal space-y-1.5 pl-5">
            <li>
              <a href="/api/clients/contacts-import-template" className="link">
                Download the template
              </a>{" "}
              and fill one row per contact.
            </li>
            <li>
              Upload it and click <b>Check file</b>. Nothing is saved; you see what would be added, updated or skipped, and why.
            </li>
            <li>
              Fix anything reported, then click <b>Import</b>.
            </li>
          </ol>
          <p>
            <b>Client</b> (code or exact name) and <b>Name</b> are required, and the client must already exist:{" "}
            <Link href="/clients/import" className="link">
              import clients
            </Link>{" "}
            first. A contact with the same email at the client is updated, not added twice.
          </p>
          <p>
            <b>Who sees a contact:</b> each contact belongs to its <b>Owner</b> (empty = you). A private contact is seen only by its owner and Super Admins; put <b>Yes</b> under{" "}
            <b>Shared</b> to show it to everyone who can see the client.
          </p>
        </div>
        <ContactImportForm action={importContacts} />
      </div>
    </>
  );
}
