"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { addBidContact, bidContactOptions } from "@/lib/actions/bids";

type Opt = { id: number; name: string };
export type PartnerOpt = { id: number; name: string; code: string; buId: number; active: boolean };

/**
 * The bid's client contact and partner. Contacts follow the chosen client (loaded when it changes), with "Add
 * contact" to create one for that client without leaving the bid. Partners are the vendors of the bid's unit.
 * Not tied to the client picker's lock: bid team members may change them.
 */
export function ContactPartnerFields({
  clientId,
  unitId,
  initialClientId,
  initialContacts,
  defaultContactId,
  partners,
  defaultPartnerId,
  canAddVendor,
}: {
  clientId: number | null;
  unitId: number | null;
  /** The client the initial contacts belong to. */
  initialClientId?: number | null;
  initialContacts?: Opt[];
  defaultContactId?: number | null;
  partners: PartnerOpt[];
  defaultPartnerId?: number | null;
  /** Admins: link to add a vendor that isn't listed. */
  canAddVendor?: boolean;
}) {
  const [contacts, setContacts] = useState<Opt[]>(clientId && clientId === initialClientId ? (initialContacts ?? []) : []);
  const [loadedFor, setLoadedFor] = useState<number | null>(clientId && clientId === initialClientId && initialContacts ? clientId : null);
  const [contactId, setContactId] = useState<string>(defaultContactId ? String(defaultContactId) : "");
  const [loading, startLoading] = useTransition();
  useEffect(() => {
    if (!clientId || clientId === loadedFor) return;
    startLoading(async () => {
      const list = await bidContactOptions(clientId);
      setContacts(list);
      setLoadedFor(clientId);
    });
  }, [clientId, loadedFor]);
  // A contact the person can't see (private to someone else) stays on the bid: kept as an unnamed choice
  const hidden = !!defaultContactId && clientId === initialClientId && loadedFor === clientId && !contacts.some((c) => c.id === defaultContactId);
  const shownContacts = loadedFor === clientId ? contacts : [];
  const contact = contactId && (shownContacts.some((c) => String(c.id) === contactId) || (hidden && contactId === String(defaultContactId))) ? contactId : "";

  const unitPartners = unitId ? partners.filter((p) => p.buId === unitId && (p.active || p.id === defaultPartnerId)) : [];
  const [partnerId, setPartnerId] = useState<string>(defaultPartnerId ? String(defaultPartnerId) : "");
  const partner = unitPartners.some((p) => String(p.id) === partnerId) ? partnerId : "";

  return (
    <>
      <div className="block">
        <label className="block">
          <span className="label">Client contact</span>
          <select name="contactId" className="input" value={contact} onChange={(e) => setContactId(e.target.value)} disabled={!clientId}>
            <option value="">{!clientId ? "Pick a client first" : loading ? "Loading contacts…" : shownContacts.length || hidden ? "—" : "No contacts yet"}</option>
            {hidden && <option value={defaultContactId!}>A contact not shared with you</option>}
            {shownContacts.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        {clientId && (
          <AddContact
            clientId={clientId}
            onAdded={(c) => {
              setContacts((list) => [...list.filter((x) => x.id !== c.id), c].sort((a, b) => a.name.localeCompare(b.name)));
              setLoadedFor(clientId);
              setContactId(String(c.id));
            }}
          />
        )}
      </div>
      <label className="block">
        <span className="label">Partner</span>
        <select name="partnerVendorId" className="input" value={partner} onChange={(e) => setPartnerId(e.target.value)} disabled={!unitId}>
          <option value="">{!unitId ? "Pick the client first" : unitPartners.length ? "—" : "No vendors in this unit yet"}</option>
          {unitPartners.map((p) => (
            <option key={p.id} value={p.id}>
              {`${p.name} (${p.code})${p.active ? "" : " — inactive"}`}
            </option>
          ))}
        </select>
        <span className="mt-1 block text-xs text-slate-500">
          A vendor registered for the bid&apos;s business unit, working on the bid with us.
          {canAddVendor && (
            <>
              {" "}
              Not listed?{" "}
              <a href={`/vendors/new${unitId ? `?bu=${unitId}` : ""}`} target="_blank" rel="noopener" className="link">
                Add a vendor
              </a>{" "}
              and reload.
            </>
          )}
        </span>
      </label>
    </>
  );
}

/**
 * A small panel to add a contact to the client. It isn't a form of its own (forms can't be nested): its fields have
 * no names, so the bid form doesn't send them, and "Add" calls the server directly.
 */
function AddContact({ clientId, onAdded }: { clientId: number; onAdded: (c: Opt) => void }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, startSaving] = useTransition();
  const box = useRef<HTMLDivElement>(null);
  const val = (k: string) => box.current?.querySelector<HTMLInputElement>(`[data-f="${k}"]`)?.value ?? "";
  if (!open)
    return (
      <button type="button" onClick={() => setOpen(true)} className="mt-1 text-xs font-medium text-brand hover:underline">
        + Add contact
      </button>
    );
  const save = () =>
    startSaving(async () => {
      setError(null);
      const shared = box.current?.querySelector<HTMLInputElement>('[data-f="shared"]')?.checked ?? false;
      const r = await addBidContact(clientId, { name: val("name"), designation: val("designation"), email: val("email"), phone: val("phone"), shared });
      if ("error" in r) return setError(r.error);
      onAdded(r.contact);
      setOpen(false);
    });
  return (
    <div
      ref={box}
      className="mt-2 space-y-2 rounded-md border border-slate-200 bg-slate-50 p-3"
      onKeyDown={(e) => {
        // Enter adds the contact instead of submitting the bid form
        if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT") {
          e.preventDefault();
          save();
        }
      }}
    >
      {error && <div className="rounded border border-red-200 bg-red-50 px-2 py-1 text-xs text-red-800">{error}</div>}
      <input data-f="name" className="input" placeholder="Name *" maxLength={100} autoFocus />
      <input data-f="designation" className="input" placeholder="Designation" maxLength={100} />
      <div className="grid gap-2 sm:grid-cols-2">
        <input data-f="email" type="email" className="input" placeholder="Email" maxLength={150} />
        <input data-f="phone" type="tel" className="input" placeholder="Phone" maxLength={30} />
      </div>
      <label className="flex items-start gap-2 text-xs text-slate-600">
        <input data-f="shared" type="checkbox" className="mt-0.5" />
        Share with everyone who can see the client (otherwise only you and Super Admins see it, as on the client page)
      </label>
      <div className="flex gap-2">
        <button type="button" onClick={save} disabled={saving} className="btn-primary">
          {saving ? "Adding…" : "Add contact"}
        </button>
        <button type="button" onClick={() => setOpen(false)} className="btn-secondary">
          Cancel
        </button>
      </div>
    </div>
  );
}
