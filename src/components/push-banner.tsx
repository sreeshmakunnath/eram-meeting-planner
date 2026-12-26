"use client";
// One-time offer to turn on push notifications on this device, and the unread number on the Home Screen icon.
import { useEffect, useState } from "react";
import { pushStatus, turnPushOn } from "./push-client";

const SNOOZE_KEY = "push-banner-snoozed-until";
const SNOOZE_DAYS = 30;

export function PushBanner({ unread }: { unread: number }) {
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Keep the icon badge in step with what's unread (for example after reading notifications in the app).
  useEffect(() => {
    const nav = navigator as { setAppBadge?: (n: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
    if (!nav.setAppBadge) return;
    (unread > 0 ? nav.setAppBadge(unread) : nav.clearAppBadge?.())?.catch(() => {});
  }, [unread]);

  useEffect(() => {
    if (Number(localStorage.getItem(SNOOZE_KEY) ?? 0) > Date.now()) return;
    pushStatus().then((s) => setShow(s === "off"), () => {});
  }, []);

  if (!show) return null;

  function later() {
    localStorage.setItem(SNOOZE_KEY, String(Date.now() + SNOOZE_DAYS * 86400_000));
    setShow(false);
  }

  async function turnOn() {
    setBusy(true);
    setError(null);
    try {
      const s = await turnPushOn();
      if (s === "on" || s === "denied") setShow(false);
      if (s === "denied") later();
    } catch (e) {
      setError((e as Error).message || "Couldn't turn notifications on. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mb-4 flex flex-wrap items-center gap-3 rounded-md border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-900 print:hidden">
      <span className="flex-1">Get notifications on this device for meetings, tasks, approvals and everything else under Notifications?</span>
      {error && <span className="w-full text-xs font-medium text-red-700 sm:order-last">{error}</span>}
      <button type="button" onClick={turnOn} disabled={busy} className="btn-primary">
        {busy ? "Please wait…" : "Turn on"}
      </button>
      <button type="button" onClick={later} disabled={busy} className="btn-secondary">
        Not now
      </button>
    </div>
  );
}
