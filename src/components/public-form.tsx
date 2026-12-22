"use client";
import { useActionState, useEffect, useRef, useState } from "react";
import type { ActionState } from "./action-form";

type Action = (state: ActionState, formData: FormData) => Promise<ActionState>;
type TurnstileOptions = {
  sitekey: string;
  action?: string;
  callback?: () => void;
  "error-callback"?: (code: string) => void;
  "expired-callback"?: () => void;
};
type TurnstileApi = { render(el: HTMLElement, opts: TurnstileOptions): string; reset(id?: string): void; remove(id: string): void };
declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

/**
 * Like ActionForm, for the public vendor pages: shows the action's message and, with `turnstileSiteKey`, a
 * Cloudflare Turnstile check whose answer goes with the form (as cf-turnstile-response). The check is reset
 * after every answer from the server, because each one is valid only once.
 */
export function PublicForm({
  action,
  children,
  className,
  turnstileSiteKey,
  turnstileAction,
}: {
  action: Action;
  children: React.ReactNode;
  className?: string;
  turnstileSiteKey?: string | null;
  /** Names the form to Cloudflare; the server only accepts a token made for this action. */
  turnstileAction?: string;
}) {
  const [state, formAction] = useActionState(action, undefined);
  const box = useRef<HTMLDivElement>(null);
  const widget = useRef<string | null>(null);
  const message = useRef<HTMLDivElement>(null);
  const [checkError, setCheckError] = useState<string | null>(null);

  useEffect(() => {
    if (!turnstileSiteKey || !box.current) return;
    const el = box.current;
    const mount = () => {
      if (window.turnstile && !widget.current)
        widget.current = window.turnstile.render(el, {
          sitekey: turnstileSiteKey,
          action: turnstileAction,
          callback: () => setCheckError(null),
          // Shown on the page: e.g. 110200 means this website's address isn't on the Turnstile widget's domain list
          "error-callback": (code) => {
            console.warn("Turnstile error", code);
            setCheckError(code);
          },
          "expired-callback": () => widget.current && window.turnstile?.reset(widget.current),
        });
    };
    if (window.turnstile) mount();
    else {
      let s = document.querySelector<HTMLScriptElement>("script[data-turnstile]");
      if (!s) {
        s = document.createElement("script");
        s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
        s.async = true;
        s.dataset.turnstile = "1";
        document.head.appendChild(s);
      }
      s.addEventListener("load", mount);
    }
    return () => {
      if (widget.current && window.turnstile) window.turnstile.remove(widget.current);
      widget.current = null;
    };
  }, [turnstileSiteKey, turnstileAction]);

  useEffect(() => {
    if (state && widget.current && window.turnstile) window.turnstile.reset(widget.current);
    // On a long step the message is at the top of the form: bring it into view so it isn't missed.
    if (state?.error) message.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [state]);

  return (
    <form action={formAction} className={className}>
      {state?.error && (
        <div ref={message} role="alert" className="mb-5 flex gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          <span aria-hidden className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-red-600 text-xs font-bold text-white">!</span>
          <span>{state.error}</span>
        </div>
      )}
      {state?.ok && <div className="mb-4 rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{state.ok}</div>}
      {children}
      {turnstileSiteKey && <div ref={box} className="mt-4" />}
      {checkError && (
        <p className="mt-2 text-sm text-red-700">
          The security check couldn&apos;t run in this browser (Cloudflare error {checkError}). Reload the page; if it keeps happening, please tell us this code.
        </p>
      )}
    </form>
  );
}
