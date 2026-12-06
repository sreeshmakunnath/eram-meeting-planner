"use client";
import { useActionState, useEffect, useRef } from "react";
import type { ActionState } from "./action-form";

type Action = (state: ActionState, formData: FormData) => Promise<ActionState>;
type TurnstileApi = { render(el: HTMLElement, opts: { sitekey: string }): string; reset(id?: string): void; remove(id: string): void };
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
export function PublicForm({ action, children, className, turnstileSiteKey }: { action: Action; children: React.ReactNode; className?: string; turnstileSiteKey?: string | null }) {
  const [state, formAction] = useActionState(action, undefined);
  const box = useRef<HTMLDivElement>(null);
  const widget = useRef<string | null>(null);
  const message = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!turnstileSiteKey || !box.current) return;
    const el = box.current;
    const mount = () => {
      if (window.turnstile && !widget.current) widget.current = window.turnstile.render(el, { sitekey: turnstileSiteKey });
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
  }, [turnstileSiteKey]);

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
    </form>
  );
}
