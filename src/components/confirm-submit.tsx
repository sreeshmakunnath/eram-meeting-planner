"use client";
import { useRef, useState } from "react";
import { useFormStatus } from "react-dom";

type Prompt = { title: string; body: React.ReactNode; confirm: string; tone: "primary" | "danger" };

/**
 * A modal confirm step inside a form: its confirm button submits the form. There is no enabled submit button,
 * and the disabled one first in the form makes Enter in a field do nothing, so the form can't be sent around
 * the question.
 */
function ConfirmDialog({ dialog, prompt }: { dialog: React.RefObject<HTMLDialogElement | null>; prompt: Prompt | null }) {
  return (
    <dialog ref={dialog} className="w-[min(32rem,calc(100vw-2rem))] rounded-lg p-0 shadow-xl backdrop:bg-slate-900/40">
      {prompt && (
        <div className="p-5 text-sm text-slate-700">
          <h2 className={`mb-2 text-base font-semibold ${prompt.tone === "danger" ? "text-red-700" : "text-navy"}`}>{prompt.title}</h2>
          <div className="space-y-2">{prompt.body}</div>
          <div className="mt-5 flex justify-end gap-2">
            <button type="button" className="btn-secondary" onClick={() => dialog.current?.close()}>
              Go back
            </button>
            <button
              type="button"
              className={`btn-${prompt.tone}`}
              onClick={(e) => {
                const form = e.currentTarget.form;
                dialog.current?.close();
                form?.requestSubmit();
              }}
            >
              {prompt.confirm}
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
}

/** Submit button that first asks the given question. */
export function ConfirmSubmitButton({ children, title, body, confirm, variant = "primary" }: { children: React.ReactNode; title: string; body: React.ReactNode; confirm: string; variant?: "primary" | "secondary" }) {
  const { pending } = useFormStatus();
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button type="submit" disabled hidden aria-hidden tabIndex={-1} />
      <button
        type="button"
        disabled={pending}
        className={`btn-${variant}`}
        onClick={(e) => {
          if (e.currentTarget.form?.reportValidity()) dialog.current?.showModal();
        }}
      >
        {pending ? "Saving…" : children}
      </button>
      <ConfirmDialog dialog={dialog} prompt={{ title, body, confirm, tone: "primary" }} />
    </>
  );
}

type Unit = { id: number; name: string };
export type ClientMoveCounts = { bids: number; openBids: number; vendorRegs: number; contacts: number; meetings: number; projects: number; tasks: number };

/**
 * Save button of the client form. People with several business units confirm the unit of a new client; moving
 * a client to another unit warns what moves with it and who loses access.
 */
export function ClientSaveButton({
  children,
  units,
  currentUnit,
  askOnNew,
  counts,
}: {
  children: React.ReactNode;
  /** Units on the form's picker, for their names. */
  units: Unit[];
  /** The client's unit today (editing); null for a new client. */
  currentUnit: Unit | null;
  /** Ask which unit a new client goes in (the person has more than one). */
  askOnNew: boolean;
  counts?: ClientMoveCounts;
}) {
  const { pending } = useFormStatus();
  const dialog = useRef<HTMLDialogElement>(null);
  const [prompt, setPrompt] = useState<Prompt | null>(null);

  const click = (e: React.MouseEvent<HTMLButtonElement>) => {
    const form = e.currentTarget.form;
    if (!form || !form.reportValidity()) return;
    const el = form.elements.namedItem("businessUnitId") as HTMLSelectElement | null;
    const unitId = el?.value ? Number(el.value) : null;
    const unit = units.find((u) => u.id === unitId);
    const name = ((form.elements.namedItem("name") as HTMLInputElement | null)?.value ?? "").trim() || "this client";
    let next: Prompt | null = null;
    if (!currentUnit && askOnNew && unit)
      next = {
        title: "Confirm the business unit",
        body: (
          <>
            <p>
              You are adding <b>{name}</b> to <b>{unit.name}</b>.
            </p>
            <p>Only people in {unit.name} will see it, its code is made from this unit, and its bids and vendor registration will be this unit&apos;s. Please confirm.</p>
          </>
        ),
        confirm: `Add to ${unit.name}`,
        tone: "primary",
      };
    else if (currentUnit && unit && unit.id !== currentUnit.id) {
      const c = counts;
      const items = c
        ? [
            [c.bids, `bid${c.bids === 1 ? "" : "s"}${c.openBids ? ` (${c.openBids} open)` : ""}`],
            [c.vendorRegs, `vendor registration${c.vendorRegs === 1 ? "" : "s"}`],
            [c.contacts, `contact${c.contacts === 1 ? "" : "s"}`],
            [c.projects, `project${c.projects === 1 ? "" : "s"}`],
            [c.meetings, `meeting${c.meetings === 1 ? "" : "s"}`],
            [c.tasks, `task${c.tasks === 1 ? "" : "s"}`],
          ].filter(([n]) => (n as number) > 0)
        : [];
      next = {
        title: `Move ${name} to ${unit.name}?`,
        body: (
          <>
            <p>
              All of this client&apos;s information is ported from <b>{currentUnit.name}</b> to <b>{unit.name}</b>
              {items.length ? ": " + items.map(([n, label]) => `${n} ${label}`).join(", ") : ""}.
            </p>
            <ul className="list-disc space-y-1 pl-5">
              <li>People in {currentUnit.name} lose access to the client, unless they are also in {unit.name}.</li>
              <li>Its bids move to {unit.name}: bid owners and bid team members who aren&apos;t in {unit.name} can no longer see them.</li>
              <li>{unit.name}&apos;s reports include it from now on; {currentUnit.name}&apos;s no longer do.</li>
              <li>The client code stays as it is.</li>
            </ul>
            <p className="font-medium">Are you sure?</p>
          </>
        ),
        confirm: `Yes, move to ${unit.name}`,
        tone: "danger",
      };
    }
    if (!next) return form.requestSubmit();
    setPrompt(next);
    dialog.current?.showModal();
  };

  return (
    <>
      <button type="submit" disabled hidden aria-hidden tabIndex={-1} />
      <button type="button" disabled={pending} className="btn-primary" onClick={click}>
        {pending ? "Saving…" : children}
      </button>
      <ConfirmDialog dialog={dialog} prompt={prompt} />
    </>
  );
}
