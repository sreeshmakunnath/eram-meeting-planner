// Browser side of push notifications, shared by the Profile setting and the banner.
import { removePushSubscription, savePushSubscription } from "@/lib/actions/push";

const KEY = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || "";

export type PushStatus =
  | "off-site" // the site has no push keys
  | "unsupported" // this browser can't do push
  | "ios-browser" // iPhone/iPad Safari tab: only the Home Screen app can
  | "denied" // the person blocked notifications for this site
  | "on"
  | "off";

const isIos = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const standalone = () => window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;

export async function pushStatus(): Promise<PushStatus> {
  if (!KEY) return "off-site";
  const capable = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  if (isIos() && !standalone()) return "ios-browser";
  if (!capable) return "unsupported";
  if (Notification.permission === "denied") return "denied";
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = reg ? await reg.pushManager.getSubscription() : null;
  return sub && Notification.permission === "granted" ? "on" : "off";
}

function keyBytes(base64: string) {
  const b = (base64 + "=".repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(b);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/** Call straight from a tap: iPhone only shows the permission question in direct response to one. */
export async function turnPushOn(): Promise<PushStatus> {
  const permission = await Notification.requestPermission();
  if (permission === "denied") return "denied";
  if (permission !== "granted") return "off";
  const reg = (await navigator.serviceWorker.getRegistration()) ?? (await navigator.serviceWorker.register("/sw.js"));
  await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(KEY) });
  const res = await savePushSubscription(sub.toJSON());
  if (res.error) {
    await sub.unsubscribe().catch(() => {});
    throw new Error(res.error);
  }
  return "on";
}

/** Turns this device off (also used on sign-out). Never throws. */
export async function turnPushOff(): Promise<void> {
  try {
    const reg = "serviceWorker" in navigator ? await navigator.serviceWorker.getRegistration() : undefined;
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    if (!sub) return;
    const endpoint = sub.endpoint;
    await sub.unsubscribe().catch(() => {});
    await removePushSubscription(endpoint);
    if ("clearAppBadge" in navigator) await (navigator as { clearAppBadge: () => Promise<void> }).clearAppBadge().catch(() => {});
  } catch {}
}
