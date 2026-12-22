import { sql } from "drizzle-orm";
import type { VendorRegStatus } from "./vendor-reg";

// Subqueries for the outer "clients" row. They name "clients"."id" / "clients"."name" explicitly: drizzle leaves
// columns unqualified in a one-table query, and an unqualified "id" inside a subquery would bind to the
// subquery's own table. Use them only in queries whose FROM is the clients table (not aliased).
const outerId = sql.raw(`"clients"."id"`);
const outerName = sql.raw(`"clients"."name"`);

/**
 * Vendor code of the client's completed vendor registration (latest first): null when none is completed, ""
 * when completed without a code. A client belongs to one unit, so this is that unit's registration.
 */
export const vendorRegisteredSql = () =>
  sql<
    string | null
  >`(select coalesce(vr.vendor_code, '') from vendor_registrations vr where vr.client_id = ${outerId} and vr.status = 'COMPLETED' order by vr.completed_at desc nulls last limit 1)`;

/**
 * The client's vendor registration that has been started but isn't completed (latest update first): its
 * status and registration status in words; null when none has moved past Not started.
 */
export const vendorRegStartedSql = () =>
  sql<{
    status: VendorRegStatus;
    detail: string | null;
  } | null>`(select json_build_object('status', vr.status, 'detail', vr.registration_status) from vendor_registrations vr where vr.client_id = ${outerId} and vr.status not in ('NOT_STARTED', 'COMPLETED') order by vr.updated_at desc limit 1)`;

/**
 * For Super Admins only: codes of the other business units that have a client of the same name (the same
 * company pursued by competing units), e.g. "NAM, SIN"; null when none.
 */
export const otherUnitsSql = () =>
  sql<
    string | null
  >`(select string_agg(distinct ob.code, ', ') from clients oc join business_units ob on ob.id = oc.business_unit_id where lower(oc.name) = lower(${outerName}) and oc.id <> ${outerId})`;

/** Bulk-upload bookkeeping: not work on the client. */
const NOT_ACTIVITY = ["CLIENTS_IMPORTED", "VENDOR_REGS_IMPORTED", "CONTACTS_IMPORTED", "CLIENT_IMPORT_UNDONE"];

/**
 * When anything last happened on the client: a change logged on it (details, stage, contacts, vendor
 * registration work, handovers), or a meeting, task, bid, daily-log entry or vendor registration about it.
 * Confidential bids don't count (they'd show that something is going on). Uploads themselves don't count (a registration's "Last updated" from the old system does). Null = nothing yet.
 */
export const lastActivitySql = () =>
  sql<Date | null>`greatest(
    (select max(a.created_at) from audit_logs a where a.entity = 'client' and a.entity_id = ${outerId} and a.action not in (${sql.join(
      NOT_ACTIVITY.map((x) => sql`${x}`),
      sql`, `,
    )})),
    (select max(m.updated_at) from meetings m where m.client_id = ${outerId}),
    (select max(t.updated_at) from tasks t where t.client_id = ${outerId}),
    (select max(b.updated_at) from bids b where b.client_id = ${outerId} and not b.confidential),
    (select max(l.created_at) from daily_logs l where l.client_id = ${outerId}),
    (select max(v.updated_at) from vendor_registrations v where v.client_id = ${outerId} and (v.import_id is null or v.updated_at <> v.created_at))
  )`.mapWith((v) => (v ? new Date(v) : null));

/** Activity age buckets, for the overview and the Clients filter. `days` = whole days since, by Riyadh date. */
export const ACTIVITY_BUCKETS = [
  { key: "7", label: "Last 7 days", min: 0, max: 7 },
  { key: "30", label: "8–30 days", min: 8, max: 30 },
  { key: "90", label: "31–90 days", min: 31, max: 90 },
  { key: "old", label: "Over 90 days", min: 91, max: Infinity },
  { key: "none", label: "No activity yet", min: -1, max: -1 },
] as const;
export type ActivityBucket = (typeof ACTIVITY_BUCKETS)[number]["key"];
