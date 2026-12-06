// Emails for vendor applications. Bank details and file links never go into an email; links to the vendor
// carry their private key, links to staff open the application inside the app (sign-in required).
import { countryName } from "./countries";
import { appUrl, button, esc, sendMail } from "./mail";

const vendorLink = (key: string) => appUrl(`/vendor-apply/resume?t=${encodeURIComponent(key)}`);
const row = (k: string, v: string) => `<tr><td style="padding:2px 12px 2px 0;color:#6b7280">${esc(k)}</td><td style="padding:2px 0">${esc(v)}</td></tr>`;

/** Sent when a vendor starts: the link to come back to the form. */
export function mailResumeLink(to: string, company: string, key: string) {
  return sendMail(
    to,
    "Your ERAM vendor application: link to continue",
    "Continue your vendor application",
    `<p>Thank you for starting a vendor application for <strong>${esc(company)}</strong>.</p>
     <p>Your progress is saved as you go. Use this private link to continue on any device. It stays valid for 30 days after your last change.</p>
     ${button(vendorLink(key), "Continue my application")}
     <p style="color:#6b7280;font-size:13px">Keep this email private: anyone with the link can see and change the application. If you didn't start it, ignore this email.</p>`,
  );
}

export function mailVendorAcknowledgement(to: string, company: string, reference: string, unit: string) {
  return sendMail(
    to,
    `ERAM vendor application ${reference} received`,
    "We've received your application",
    `<p>Thank you. The vendor application for <strong>${esc(company)}</strong> to ${esc(unit)} has been submitted.</p>
     <table style="font-size:14px;margin:12px 0">${row("Reference", reference)}</table>
     <p>Our team will review it and contact you at this address if anything is missing. Please quote the reference in any correspondence.</p>`,
  );
}

export function mailUnitNewApplication(to: string[], a: { id: number; reference: string; company: string; country: string; unit: string; categories: string[]; submittedAt: Date }) {
  return sendMail(
    to,
    `New vendor application ${a.reference}: ${a.company}`,
    "New vendor application",
    `<p>A vendor has applied to <strong>${esc(a.unit)}</strong>.</p>
     <table style="font-size:14px;margin:12px 0">
       ${row("Reference", a.reference)}${row("Company", a.company)}${row("Country", countryName(a.country))}
       ${row("Categories", a.categories.join(", ") || "—")}${row("Submitted", a.submittedAt.toUTCString())}
     </table>
     ${button(appUrl(`/vendor-applications/${a.id}`), "Open the application")}`,
  );
}

export function mailAssigned(to: string, a: { id: number; reference: string; company: string; by: string }) {
  return sendMail(
    to,
    `Vendor application ${a.reference} assigned to you`,
    "Vendor application to evaluate",
    `<p>${esc(a.by)} assigned you the vendor application <strong>${esc(a.reference)}</strong> from <strong>${esc(a.company)}</strong>.</p>
     ${button(appUrl(`/vendor-applications/${a.id}`), "Evaluate the application")}`,
  );
}

export function mailInfoRequested(to: string, a: { reference: string; company: string; message: string; items: string[]; key: string }) {
  return sendMail(
    to,
    `ERAM vendor application ${a.reference}: more information needed`,
    "We need a little more information",
    `<p>We're reviewing the vendor application for <strong>${esc(a.company)}</strong> (${esc(a.reference)}) and need the following before we can continue:</p>
     <div style="background:#f4f6fa;border-radius:6px;padding:12px 16px;margin:12px 0;white-space:pre-wrap">${esc(a.message)}</div>
     ${a.items.length ? `<p>Please update: ${esc(a.items.join(", "))}.</p>` : ""}
     ${button(vendorLink(a.key), "Update my application")}
     <p style="color:#6b7280;font-size:13px">The link is private to you and stays valid for 30 days.</p>`,
  );
}

export function mailApproved(to: string[], a: { reference: string; company: string; unit: string; code: string }) {
  return sendMail(
    to,
    `ERAM vendor application ${a.reference} approved`,
    "Your company is now a registered ERAM vendor",
    `<p>We're pleased to confirm that <strong>${esc(a.company)}</strong> has been approved as a vendor for ${esc(a.unit)}.</p>
     <table style="font-size:14px;margin:12px 0">${row("Application", a.reference)}${row("Vendor code", a.code)}</table>
     <p>Please quote your vendor code in quotations and invoices. Our procurement team will contact you when there is an opportunity that matches your categories.</p>`,
  );
}
