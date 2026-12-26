// Phone and desktop push notifications (Web Push). Every in-app notification is also sent to each device where
// the person turned push on. Like sendMail, sending never fails the action that caused it.
import { and, count, eq, inArray, isNull } from "drizzle-orm";
import webpush from "web-push";
import { db, schema } from "@/db";

export type PushMessage = { title: string; body?: string | null; href?: string | null; tag?: string };

const publicKey = () => process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || "";

/** Push needs the site's key pair; without it the app works as before and the settings say it isn't set up. */
export const pushEnabled = () => !!(publicKey() && process.env.VAPID_PRIVATE_KEY);

let configured = false;
function configure() {
  if (configured) return;
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || "mailto:noreply@eramworkforce.com", publicKey(), process.env.VAPID_PRIVATE_KEY!);
  configured = true;
}

/** Sends one message to every device of these (active) users. Devices the push service says are gone are removed. */
export async function sendPush(userIds: number[], msg: PushMessage) {
  if (!pushEnabled() || !userIds.length) return;
  try {
    configure();
    const p = schema.pushSubscriptions;
    const subs = await db
      .select({ id: p.id, userId: p.userId, endpoint: p.endpoint, p256dh: p.p256dh, auth: p.auth })
      .from(p)
      .innerJoin(schema.users, eq(schema.users.id, p.userId))
      .where(and(inArray(p.userId, userIds), eq(schema.users.status, "ACTIVE")));
    if (!subs.length) return;

    // The unread count goes along for the badge on the Home Screen icon.
    const n = schema.notifications;
    const unread = new Map(
      (
        await db
          .select({ userId: n.userId, c: count() })
          .from(n)
          .where(and(inArray(n.userId, [...new Set(subs.map((s) => s.userId))]), isNull(n.readAt)))
          .groupBy(n.userId)
      ).map((r) => [r.userId, r.c]),
    );

    const gone: number[] = [];
    const sent: number[] = [];
    await Promise.all(
      subs.map(async (s) => {
        const payload = JSON.stringify({
          title: msg.title.slice(0, 120),
          body: msg.body?.slice(0, 300) ?? "",
          href: msg.href && msg.href.startsWith("/") ? msg.href : "/notifications",
          tag: msg.tag,
          unread: unread.get(s.userId) ?? 0,
        });
        try {
          await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 24 * 3600, timeout: 10_000, urgency: "normal" });
          sent.push(s.id);
        } catch (e) {
          const status = (e as { statusCode?: number }).statusCode;
          if (status === 404 || status === 410) gone.push(s.id);
          else console.error("push failed", status ?? "", (e as Error).message);
        }
      }),
    );
    const p2 = schema.pushSubscriptions;
    if (gone.length) await db.delete(p2).where(inArray(p2.id, gone));
    if (sent.length) await db.update(p2).set({ lastSuccessAt: new Date() }).where(inArray(p2.id, sent));
  } catch (e) {
    console.error("push failed", e);
  }
}
