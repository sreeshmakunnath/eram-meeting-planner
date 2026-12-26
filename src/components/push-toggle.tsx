"use client";
// Profile setting: push notifications on this device (phone Home Screen app or browser).
import { useEffect, useState } from "react";
import { type PushStatus, pushStatus, turnPushOff, turnPushOn } from "./push-client";

const TEXT: Record<PushStatus, string> = {
  "off-site": "Phone notifications aren't set up on this site yet.",
  unsupported: "This browser can't show notifications from the app.",
  "ios-browser": "On iPhone or iPad, add the app to your Home Screen (Share → Add to Home Screen) and open it from there (iOS 16.4 or later).",
  denied: "Notifications are blocked for this site. Allow them in your phone's or browser's settings for this site, then come back here.",
  on: "On. You'll get a notification here for everything that appears under Notifications.",
  off: "Off. Turn on to get a notification here for everything that appears under Notifications.",
};

export function PushToggle() {
  const [status, setStatus] = useState<PushStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    pushStatus().then(setStatus, () => setStatus("unsupported"));
  }, []);

  async function toggle() {
    setBusy(true);
    setError(null);
    try {
      if (status === "on") {
        await turnPushOff();
        setStatus("off");
      } else setStatus(await turnPushOn());
    } catch (e) {
      setError((e as Error).message || "Couldn't turn notifications on. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card space-y-3 p-6">
      <h2 className="font-semibold text-navy">Notifications on this device</h2>
      <p className="text-sm text-slate-600">{status ? TEXT[status] : "Checking…"}</p>
      {error && <p className="text-sm font-medium text-red-700">{error}</p>}
      {(status === "on" || status === "off") && (
        <button type="button" onClick={toggle} disabled={busy} className={status === "on" ? "btn-secondary" : "btn-primary"}>
          {busy ? "Please wait…" : status === "on" ? "Turn off" : "Turn on"}
        </button>
      )}
      <p className="text-xs text-slate-500">Each phone or computer is set separately. Signing out turns it off on that device.</p>
    </section>
  );
}
