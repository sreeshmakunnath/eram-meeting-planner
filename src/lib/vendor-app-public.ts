// The vendor's side has no account: a random token (emailed as a link, then kept in an httpOnly cookie) opens
// one application. Only the token's SHA-256 is stored. Also: bot check (Cloudflare Turnstile), rate limits and
// clean-up of abandoned drafts.
import { createHash, randomBytes } from "node:crypto";
import { and, count, eq, gt, inArray, lt, or } from "drizzle-orm";
import { cookies, headers } from "next/headers";
import { db, schema } from "@/db";
import { DRAFT_DAYS, VA_SECTIONS, type VaSection } from "./vendor-app-labels";
import { deleteFile, deleteFolder, incomingFolder, storagePrefix } from "./storage";

const a = schema.vendorApplications;
export const VENDOR_COOKIE = "eram_vendor_app";

/** Where an application's uploads go; the upload route and the attach action accept only keys inside it. */
/** The incoming folder an application's uploads wait in until attached. Before the move to S3 this was also where files stayed. */
export const vendorUploadScope = (appId: number) => `vendor-apps/a${appId}`;

export const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");

/** A fresh 256-bit token and its hash. */
export function newToken() {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: hashToken(token) };
}
export const tokenExpiry = () => new Date(Date.now() + DRAFT_DAYS * 86400_000);

/** "<id>.<token>": what the link and the cookie carry. */
export const vendorKey = (id: number, token: string) => `${id}.${token}`;

/** Sets the cookie (Server Functions and Route Handlers only). */
export async function setVendorCookie(id: number, token: string) {
  (await cookies()).set(VENDOR_COOKIE, vendorKey(id, token), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: DRAFT_DAYS * 86400,
  });
}

/** The application behind a key, if the token matches and hasn't expired. */
export async function appForKey(key: string | null | undefined) {
  const m = key?.match(/^(\d{1,9})\.([A-Za-z0-9_-]{20,100})$/);
  if (!m) return null;
  const [row] = await db
    .select()
    .from(a)
    .where(and(eq(a.id, Number(m[1])), eq(a.draftTokenHash, hashToken(m[2])), gt(a.tokenExpiresAt, new Date())));
  return row ?? null;
}

/** The application of the vendor using this browser, or null. */
export async function currentVendorApp() {
  return appForKey((await cookies()).get(VENDOR_COOKIE)?.value);
}

/** Sections the vendor may change now: all of them in a draft, the requested ones after "request more information". */
export function editableSections(app: Pick<typeof a.$inferSelect, "status" | "infoRequest">): VaSection[] {
  if (app.status === "DRAFT") return VA_SECTIONS.map((s) => s.key);
  if (app.status === "INFO_REQUESTED" && app.infoRequest) {
    const s = new Set(app.infoRequest.sections as VaSection[]);
    if (app.infoRequest.docTypes.length) s.add("documents");
    return [...s];
  }
  return [];
}

/** The caller's IP: Cloudflare's header first (the site sits behind Cloudflare), then the proxy chain. */
export async function clientIp() {
  const h = await headers();
  return (h.get("cf-connecting-ip") || h.get("x-forwarded-for")?.split(",")[0] || h.get("x-real-ip") || "").trim().slice(0, 64) || null;
}

export const turnstileSiteKey = () => process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || null;

/** Address vendors can write to with questions (shown on the public pages); hidden when not set. */
export const vendorHelpEmail = () => process.env.VENDOR_HELP_EMAIL?.trim() || null;

/**
 * Cloudflare Turnstile check: null when it passed, otherwise the message to show. Without a secret the check is
 * skipped in development and fails in production, so the public form is never left unprotected by mistake.
 * Failures are logged with Cloudflare's error codes and hostname (in the server logs), to tell a wrong key or an
 * unlisted domain from a person who submitted too early.
 *
 * Also checked: the token was made for this form (`action`), and, when TURNSTILE_HOSTNAMES is set (comma-separated,
 * e.g. "planner.eramworkforce.com,eram-meeting-planner.vercel.app"), on one of those sites.
 */
export async function turnstileProblem(token: string | null, ip: string | null, action: string): Promise<string | null> {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) {
    if (process.env.NODE_ENV !== "production") return null;
    console.error("Turnstile: TURNSTILE_SECRET_KEY is not set");
    return "The security check isn't set up on this site yet. Please try again later.";
  }
  if (!token) return "The security check under the form hasn't finished yet. Wait until it shows a tick, then try again.";
  if (token.length > 2048) return "The security check failed. It has been renewed: please try again.";
  try {
    const body = new URLSearchParams({ secret, response: token });
    if (ip) body.set("remoteip", ip);
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body, cache: "no-store", signal: AbortSignal.timeout(10_000) });
    // Cloudflare answers a bad secret with HTTP 400 and error codes, so read the body before judging the status
    const data = (await res.json().catch(() => {
      throw new Error(`siteverify HTTP ${res.status}, unreadable reply`);
    })) as { success?: boolean; "error-codes"?: string[]; hostname?: string; action?: string; metadata?: { result_with_testing_key?: boolean } };
    // Cloudflare's test keys (local development) carry no action or real hostname
    if (data.success && data.metadata?.result_with_testing_key) return null;
    if (data.success) {
      const hosts = (process.env.TURNSTILE_HOSTNAMES ?? "").split(",").map((h) => h.trim().toLowerCase()).filter(Boolean);
      // A token made for another form, or (when the list is set) on another website, isn't accepted
      if (data.action !== action || (hosts.length && !hosts.includes((data.hostname ?? "").toLowerCase()))) {
        console.error("Turnstile token for the wrong form or site", { expected: action, action: data.action, hostname: data.hostname });
        return "The security check failed. It has been renewed: please try again.";
      }
      return null;
    }
    const codes = data["error-codes"] ?? [];
    console.error("Turnstile rejected", { codes, hostname: data.hostname });
    if (codes.includes("invalid-input-secret")) return "The security check isn't set up correctly on this site. Please try again later.";
    if (codes.includes("timeout-or-duplicate")) return "The security check expired. It has been renewed: please try again.";
    return "The security check failed. It has been renewed: please try again.";
  } catch (e) {
    console.error("Turnstile check failed", e);
    return "The security check couldn't be verified just now. Please try again.";
  }
}

/** New applications started in the last hour from this IP / for this email. */
export async function recentStarts(ip: string | null, email: string) {
  const since = new Date(Date.now() - 3600_000);
  const [byIp] = ip ? await db.select({ n: count() }).from(a).where(and(eq(a.createdIp, ip), gt(a.createdAt, since))) : [{ n: 0 }];
  const [byEmail] = await db.select({ n: count() }).from(a).where(and(eq(a.primaryEmail, email), gt(a.createdAt, since)));
  return { byIp: byIp?.n ?? 0, byEmail: byEmail?.n ?? 0 };
}

/**
 * Drafts nobody has touched for DRAFT_DAYS are deleted with their files. Runs now and then from the public
 * form (there is no scheduled job), a few at a time.
 */
export async function purgeExpiredDrafts() {
  try {
    const old = await db
      .select({ id: a.id })
      .from(a)
      .where(and(eq(a.status, "DRAFT"), or(lt(a.tokenExpiresAt, new Date()), lt(a.updatedAt, new Date(Date.now() - DRAFT_DAYS * 86400_000)))))
      .limit(20);
    if (!old.length) return;
    const ids = old.map((o) => o.id);
    const files = await db.select({ appId: schema.vendorAppDocuments.applicationId, key: schema.vendorAppDocuments.storageKey }).from(schema.vendorAppDocuments).where(inArray(schema.vendorAppDocuments.applicationId, ids));
    const gone = await db.delete(a).where(and(inArray(a.id, ids), eq(a.status, "DRAFT"))).returning({ id: a.id });
    for (const g of gone) {
      for (const f of files) if (f.appId === g.id) await deleteFile(f.key);
      await deleteFolder(`${storagePrefix()}/${incomingFolder(vendorUploadScope(g.id))}`);
      await deleteFolder(`vendor-apps/${g.id}`); // files uploaded before the move to S3
    }
  } catch (e) {
    console.error("draft clean-up failed", e);
  }
}
