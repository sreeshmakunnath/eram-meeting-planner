import { and, asc, eq, ilike, inArray, or, sql, type SQL } from "drizzle-orm";
import Link from "next/link";
import { Badge, Empty, labelize, PageHeader, statusTone, ViewSwitch } from "@/components/ui";
import { StageBoard, type BoardCard } from "@/components/stage-board";
import { db, schema } from "@/db";
import { countActive, FilterBar, FilterField } from "@/components/filters";
import { clientOfMyTeam, clientVisibleTo, contactVisibleTo } from "@/lib/access";
import { ACTIVITY_BUCKETS, lastActivitySql, otherUnitsSql, vendorRegisteredSql, vendorRegStartedSql } from "@/lib/client-tags";
import { LastActivity } from "@/components/last-activity";
import { riyadh, todayRiyadh } from "@/lib/meetings";
import { ClientTags } from "@/components/client-tags";
import { pageHref, pageOf, Pager } from "@/components/pager";
import { isAdmin, isSuperAdmin, requireUser } from "@/lib/auth";
import { activeUsers, BD_STAGE_LABELS, BD_STAGES, CLIENT_TYPES, importOptions, INDUSTRIES, territoryOptions, UPLOAD_KIND_LABEL, uploadTouchesClient } from "@/lib/queries";

type Search = { q?: string; type?: string; stage?: string; owner?: string; status?: string; country?: string; bu?: string; territory?: string; industry?: string; import?: string; page?: string; activity?: string; view?: string; batch?: string };

/** The board shows at most this many clients (the list pages through any number). */
const BOARD_LIMIT = 1500;

export default async function ClientsPage(props: { searchParams: Promise<Search> }) {
  const searchParams = await props.searchParams;
  const me = await requireUser();
  const { clients, users } = schema;
  const visible = clientVisibleTo(me);
  const where: SQL[] = visible ? [visible] : [];
  if (searchParams.bu) where.push(eq(clients.businessUnitId, Number(searchParams.bu) || 0));
  if (searchParams.q) {
    const q = `%${searchParams.q}%`;
    where.push(or(ilike(clients.name, q), ilike(clients.shortCode, q), ilike(clients.clientCode, q), ilike(clients.city, q))!);
  }
  if (searchParams.type && (CLIENT_TYPES as readonly string[]).includes(searchParams.type))
    where.push(eq(clients.type, searchParams.type as (typeof CLIENT_TYPES)[number]));
  if (searchParams.stage === "-") where.push(sql`${clients.bdStage} is null`);
  else if (searchParams.stage && (BD_STAGES as readonly string[]).includes(searchParams.stage))
    where.push(eq(clients.bdStage, searchParams.stage as (typeof BD_STAGES)[number]));
  if (searchParams.owner) where.push(eq(clients.accountOwnerId, Number(searchParams.owner)));
  if (searchParams.country) where.push(ilike(clients.country, searchParams.country));
  if (searchParams.industry === "-") where.push(sql`coalesce(trim(${clients.industry}), '') = ''`);
  else if (searchParams.industry) where.push(sql`lower(trim(${clients.industry})) = lower(${searchParams.industry.trim()})`);
  if (searchParams.territory === "-") where.push(sql`coalesce(trim(${clients.territory}), '') = ''`);
  else if (searchParams.territory) where.push(sql`lower(trim(${clients.territory})) = lower(${searchParams.territory.trim()})`);
  if (searchParams.batch === "-") where.push(sql`coalesce(trim(${clients.targetBatch}), '') = ''`);
  else if (searchParams.batch) where.push(sql`trim(${clients.targetBatch}) = ${searchParams.batch.trim()}`);
  // Upload: the clients a bulk upload added or changed
  const importId = Number(searchParams.import) || 0;
  if (importId) where.push(uploadTouchesClient(importId, sql`${clients.id}`));
  const status = searchParams.status ?? (importId ? "ALL" : "ACTIVE");
  if (status === "ACTIVE" || status === "INACTIVE" || status === "PENDING_REVIEW") where.push(eq(clients.status, status));
  if (status === "CURRENT") where.push(sql`${clients.status} <> 'INACTIVE'`);

  // Activity: how long since anything happened on the client (by Riyadh date)
  const bucket = ACTIVITY_BUCKETS.find((b) => b.key === searchParams.activity);
  if (bucket) {
    const today = todayRiyadh();
    const dayStart = (daysAgo: number) => riyadh(new Date(Date.parse(`${today}T00:00:00Z`) - daysAgo * 86_400_000).toISOString().slice(0, 10), "00:00");
    const la = lastActivitySql();
    if (bucket.key === "none") where.push(sql`${la} is null`);
    else {
      where.push(sql`${la} >= ${dayStart(bucket.max === Infinity ? 1e5 : bucket.max)}`);
      if (bucket.min > 0) where.push(sql`${la} < ${dayStart(bucket.min - 1)}`);
    }
  }
  const filter = where.length ? and(...where) : undefined;
  const [{ total }] = await db.select({ total: sql<number>`count(*)`.mapWith(Number) }).from(clients).where(filter);
  const pg = pageOf(searchParams.page, total);
  const board = searchParams.view === "board";
  const [rows, owners, [{ pending }], bus, territories, uploads, countries, batches] = await Promise.all([
    db
      .select({
        id: clients.id,
        name: clients.name,
        shortCode: clients.shortCode,
        clientCode: clients.clientCode,
        type: clients.type,
        country: clients.country,
        city: clients.city,
        bdStage: clients.bdStage,
        territory: clients.territory,
        status: clients.status,
        importId: clients.importId,
        changedByUpload: importId ? sql<boolean>`exists (select 1 from client_import_changes x where x.import_id = ${importId} and x.client_id = ${clients.id})` : sql<boolean>`false`,
        owner: users.fullName,
        businessUnits: sql<string>`(select b.name from business_units b where b.id = ${clients.businessUnitId})`.mapWith(String),
        contacts: sql<number>`(${db.select({ n: sql`count(*)` }).from(schema.clientContacts).where(and(eq(schema.clientContacts.clientId, clients.id), contactVisibleTo(me)))})`.mapWith(Number),
        vendorCode: vendorRegisteredSql(),
        vendorReg: vendorRegStartedSql(),
        lastActivity: lastActivitySql(),
        // Super Admins only: the same company is also a client of other units (competition)
        otherUnits: isSuperAdmin(me) ? otherUnitsSql() : sql<string | null>`null`,
      })
      .from(clients)
      .leftJoin(users, eq(clients.accountOwnerId, users.id))
      .where(filter)
      .orderBy(asc(clients.name), asc(clients.id))
      .limit(board ? BOARD_LIMIT : pg.size)
      .offset(board ? 0 : pg.from),
    activeUsers(),
    db.select({ pending: sql<number>`count(*)`.mapWith(Number) }).from(clients).where(and(eq(clients.status, "PENDING_REVIEW"), isAdmin(me) ? visible : clientOfMyTeam(me))), // managers: their team's
    db
      .select({ id: schema.businessUnits.id, name: schema.businessUnits.name })
      .from(schema.businessUnits)
      .where(isSuperAdmin(me) ? undefined : inArray(schema.businessUnits.id, me.buIds))
      .orderBy(asc(schema.businessUnits.name)),
    territoryOptions(me),
    isAdmin(me) ? importOptions(me) : Promise.resolve([]),
    // Countries of the clients this person can see, for the filter
    db
      .select({ country: clients.country, n: sql<number>`count(*)`.mapWith(Number) })
      .from(clients)
      .where(visible)
      .groupBy(clients.country)
      .orderBy(asc(clients.country)),
    // Target batches of the clients this person can see, for the filter
    db
      .selectDistinct({ b: sql<string>`trim(${clients.targetBatch})` })
      .from(clients)
      .where(and(visible, sql`coalesce(trim(${clients.targetBatch}), '') <> ''`))
      .then((r) => r.map((x) => x.b).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))),
  ]);

  const csv = new URLSearchParams(Object.entries(searchParams).filter(([k, v]) => v && k !== "page" && k !== "view") as [string, string][]).toString();
  const viewHref = (v: "list" | "board") => {
    const p = new URLSearchParams(csv);
    if (v === "board") p.set("view", "board");
    return `/clients${p.size ? `?${p}` : ""}`;
  };
  const cards: BoardCard[] = board
    ? rows.map((c) => ({
        id: c.id,
        column: c.bdStage ?? "-",
        canMove: true,
        title: c.name,
        body: (
          <>
            <Link href={`/clients/${c.id}`} className="link font-medium">
              {c.name}
            </Link>
            <div className="mt-0.5 flex flex-wrap gap-x-2 text-xs text-slate-500">
              {c.clientCode && <span className="font-mono">{c.clientCode}</span>}
              {bus.length > 1 && c.businessUnits && <span>{c.businessUnits}</span>}
              {(c.city || c.country) && <span>{[c.city, c.country].filter(Boolean).join(", ")}</span>}
            </div>
            <div className="mt-1 flex items-center justify-between gap-2 text-xs">
              <span className="truncate text-slate-600">{c.owner ?? "No owner"}</span>
              <LastActivity at={c.lastActivity} />
            </div>
          </>
        ),
      }))
    : [];

  return (
    <>
      <PageHeader
        title="Clients"
        subtitle={`${total} client${total === 1 ? "" : "s"}`}
        actions={
          <>
            <ViewSwitch list={viewHref("list")} board={viewHref("board")} active={board ? "board" : "list"} />
            <a href={`/api/clients/export?${csv}`} className="btn-secondary">
              Export CSV
            </a>
            {isAdmin(me) && (
              <>
                <Link href="/clients/import" className="btn-secondary">
                  Import Excel
                </Link>
                <Link href="/clients/contacts-import" className="btn-secondary">
                  Import contacts
                </Link>
              </>
            )}
            <Link href="/clients/new" className="btn-primary">
              Add client
            </Link>
          </>
        }
      />
      {pending > 0 && status !== "PENDING_REVIEW" && (
        <Link href="/clients?status=PENDING_REVIEW" className="mb-4 block rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 hover:bg-amber-100">
          {pending} client{pending === 1 ? "" : "s"} waiting for review →
        </Link>
      )}
<FilterBar
        keep={{ view: board ? "board" : undefined }}
        clearHref={board ? "/clients?view=board" : "/clients"}
        active={countActive(searchParams, ["q", "bu", "country", "industry", "territory", "type", "stage", "batch", "owner", "activity", "status", "import"], { status: importId ? "ALL" : "ACTIVE" })}
      >
        <FilterField label="Search" size="lg">
          <input name="q" defaultValue={searchParams.q} placeholder="Name, short code or city" className="input" />
        </FilterField>
        {bus.length > 1 && (
          <FilterField label="Business unit">
            <select name="bu" defaultValue={searchParams.bu ?? ""} className="input">
              <option value="">All</option>
              {bus.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </FilterField>
        )}
        <FilterField label="Industry">
          <select name="industry" defaultValue={searchParams.industry ?? ""} className="input">
            <option value="">All</option>
            {INDUSTRIES.map((i) => (
              <option key={i}>{i}</option>
            ))}
            {searchParams.industry && searchParams.industry !== "-" && !(INDUSTRIES as readonly string[]).includes(searchParams.industry) && <option>{searchParams.industry}</option>}
            <option value="-">Not set</option>
          </select>
        </FilterField>
        <FilterField label="Country" size="sm">
          <select name="country" defaultValue={searchParams.country ?? ""} className="input">
            <option value="">All</option>
            {countries.map((c) => (
              <option key={c.country} value={c.country}>
                {c.country} ({c.n})
              </option>
            ))}
            {searchParams.country && !countries.some((c) => c.country.toLowerCase() === searchParams.country!.toLowerCase()) && <option value={searchParams.country}>{searchParams.country}</option>}
          </select>
        </FilterField>
        {territories.length > 0 && (
          <FilterField label="Territory">
            <select name="territory" defaultValue={searchParams.territory ?? ""} className="input">
              <option value="">All</option>
              {territories.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
              <option value="-">Not set</option>
            </select>
          </FilterField>
        )}
        {(uploads.length > 0 || importId > 0) && (
          <FilterField label="Upload">
            <select name="import" defaultValue={searchParams.import ?? ""} className="input">
              <option value="">Any</option>
              {uploads.map((u) => (
                <option key={u.id} value={u.id}>
                  #{u.id} {UPLOAD_KIND_LABEL[u.kind] ?? u.kind}: {u.fileName} ({u.createdAt.toISOString().slice(0, 10)})
                </option>
              ))}
              {importId > 0 && !uploads.some((u) => u.id === importId) && <option value={importId}>#{importId}</option>}
            </select>
          </FilterField>
        )}
        <FilterField label="Type" size="sm">
          <select name="type" defaultValue={searchParams.type ?? ""} className="input">
            <option value="">All</option>
            {CLIENT_TYPES.map((t) => (
              <option key={t} value={t}>
                {labelize(t)}
              </option>
            ))}
          </select>
        </FilterField>
        <FilterField label="BD stage" size="sm">
          <select name="stage" defaultValue={searchParams.stage ?? ""} className="input">
            <option value="">Any</option>
            {BD_STAGES.map((s) => (
              <option key={s} value={s}>
                {BD_STAGE_LABELS[s]}
              </option>
            ))}
            <option value="-">Not set</option>
          </select>
        </FilterField>
        {(batches.length > 0 || searchParams.batch) && (
          <FilterField label="Target batch" size="sm">
            <select name="batch" defaultValue={searchParams.batch ?? ""} className="input">
              <option value="">Any</option>
              {batches.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
              {searchParams.batch && searchParams.batch !== "-" && !batches.includes(searchParams.batch) && <option value={searchParams.batch}>{searchParams.batch}</option>}
              <option value="-">No batch</option>
            </select>
          </FilterField>
        )}
        <FilterField label="Account owner">
          <select name="owner" defaultValue={searchParams.owner ?? ""} className="input">
            <option value="">Anyone</option>
            {owners.map((u) => (
              <option key={u.id} value={u.id}>
                {u.fullName}
              </option>
            ))}
          </select>
        </FilterField>
        <FilterField label="Last activity" size="sm">
          <select name="activity" defaultValue={searchParams.activity ?? ""} className="input">
            <option value="">Any</option>
            {ACTIVITY_BUCKETS.map((b) => (
              <option key={b.key} value={b.key}>
                {b.label}
              </option>
            ))}
          </select>
        </FilterField>
        <FilterField label="Status" size="sm">
          <select name="status" defaultValue={status} className="input">
            <option value="ACTIVE">Active</option>
            <option value="PENDING_REVIEW">Pending</option>
            <option value="CURRENT">Active &amp; pending</option>
            <option value="INACTIVE">Inactive</option>
            <option value="ALL">All</option>
          </select>
        </FilterField>
      </FilterBar>
      {board ? (
        <>
          {total > BOARD_LIMIT && (
            <p className="mb-2 text-xs text-amber-700">
              The board shows the first {BOARD_LIMIT} of {total} clients (by name). Narrow the filters, or use the list, to see the rest.
            </p>
          )}
          <StageBoard
            kind="client"
            columns={[...(cards.some((c) => c.column === "-") ? [{ key: "-", label: "Phase not set" }] : []), ...BD_STAGES.map((s) => ({ key: s, label: BD_STAGE_LABELS[s] }))]}
            cards={cards}
          />
        </>
      ) : (
      <>
      <div className="card overflow-x-auto">
        {rows.length === 0 ? (
          <Empty>No clients match these filters.</Empty>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Code</th>
                <th>Client</th>
                <th>Type</th>
                <th>Business unit</th>
                <th>Location</th>
                <th>Territory</th>
                <th>BD stage</th>
                <th>Account owner</th>
                <th>Contacts</th>
                <th>Last activity</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((c) => (
                <tr key={c.id} className="hover:bg-slate-50">
                  <td className="whitespace-nowrap font-mono text-xs text-slate-600">{c.clientCode ?? "—"}</td>
                  <td>
                    <Link href={`/clients/${c.id}`} className="link">
                      {c.name}
                    </Link>
                    {c.shortCode && <span className="ml-2 text-xs text-slate-500">{c.shortCode}</span>}
                    <ClientTags vendorCode={c.vendorCode} vendorReg={c.vendorReg} otherUnits={c.otherUnits} />
                    {importId > 0 && <span className="ml-2">{c.importId === importId ? (
                          <Badge tone="green">Added by upload</Badge>
                        ) : c.changedByUpload ? (
                          <Badge tone="amber">Changed by upload</Badge>
                        ) : (
                          <Badge tone="blue">Registrations / contacts from upload</Badge>
                        )}</span>}
                  </td>
                  <td>{labelize(c.type)}</td>
                  <td className="text-slate-600">{c.businessUnits || "—"}</td>
                  <td>{[c.city, c.country].filter(Boolean).join(", ")}</td>
                  <td>{c.territory || "—"}</td>
                  <td>{c.bdStage ? BD_STAGE_LABELS[c.bdStage] : "—"}</td>
                  <td>{c.owner ?? "—"}</td>
                  <td>{c.contacts}</td>
                  <td>
                    <LastActivity at={c.lastActivity} />
                  </td>
                  <td>
                    <Badge tone={statusTone(c.status)}>{labelize(c.status)}</Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <Pager {...pg} total={total} href={(n) => pageHref("/clients", searchParams, n)} />
      </>
      )}
    </>
  );
}
