"use server";
import { and, eq } from "drizzle-orm";
import { headers } from "next/headers";
import { db, schema } from "@/db";
import { requireUser } from "@/lib/auth";

type DeviceSubscription = { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };

/** Turns push on for this device: saves (or takes over) its subscription for the signed-in user. */
export async function savePushSubscription(sub: DeviceSubscription): Promise<{ ok?: true; error?: string }> {
  const me = await requireUser();
  const endpoint = typeof sub?.endpoint === "string" ? sub.endpoint : "";
  const p256dh = typeof sub?.keys?.p256dh === "string" ? sub.keys.p256dh : "";
  const auth = typeof sub?.keys?.auth === "string" ? sub.keys.auth : "";
  let https = false;
  try {
    https = new URL(endpoint).protocol === "https:";
  } catch {}
  // Keys are base64url: p256dh is a 65-byte public key (~87 chars), auth 16 bytes (~22 chars).
  const b64 = /^[A-Za-z0-9_-]+={0,2}$/;
  if (!https || endpoint.length > 2000 || !b64.test(p256dh) || p256dh.length < 80 || p256dh.length > 200 || !b64.test(auth) || auth.length < 16 || auth.length > 100)
    return { error: "This device sent an invalid push subscription." };
  const userAgent = ((await headers()).get("user-agent") ?? "").slice(0, 300) || null;
  const p = schema.pushSubscriptions;
  // One device = one endpoint. If someone else signed in on this device before, it moves to the current user.
  await db
    .insert(p)
    .values({ userId: me.id, endpoint, p256dh, auth, userAgent })
    .onConflictDoUpdate({ target: p.endpoint, set: { userId: me.id, p256dh, auth, userAgent, createdAt: new Date(), lastSuccessAt: null } });
  return { ok: true };
}

/** Turns push off for this device. Only removes the signed-in user's own subscription. */
export async function removePushSubscription(endpoint: string): Promise<{ ok: true }> {
  const me = await requireUser();
  if (typeof endpoint === "string" && endpoint)
    await db.delete(schema.pushSubscriptions).where(and(eq(schema.pushSubscriptions.endpoint, endpoint), eq(schema.pushSubscriptions.userId, me.id)));
  return { ok: true };
}
