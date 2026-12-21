// Undo one bulk upload (see client_imports): clients, vendor registrations or contacts. Dry run unless --apply.
//
//   npx tsx --env-file=.env scripts/undo-client-import.mts <upload id> [--apply]
//
// Runs against DATABASE_URL. What it does, all in one transaction:
//   - deletes the clients the upload created, unless real work hangs off them since (meetings, bids, handovers,
//     tasks, daily log entries, vendor registrations, projects, or contacts someone else added); those are kept
//     and listed, to be set Inactive or merged by hand;
//   - deletes the contacts it added to existing clients, unless a meeting or bid uses them;
//   - puts the fields it changed on existing clients back, unless someone changed that field again since (the
//     current value no longer matches what the upload wrote); those are listed and left alone.
// A vendor registration upload: deletes the registrations it created (unless documents were added since) and
// puts back the fields it changed (unless edited again since). A contacts upload: deletes the contacts it
// created (unless a meeting or bid uses them) and puts back the fields it changed (same rule).
// Undo a registration or contacts upload before the client upload it builds on.
// An "CLIENT_IMPORT_UNDONE" entry goes in the audit trail.
import { sql } from "drizzle-orm";
import { db } from "../src/db/index.ts";

const args = process.argv.slice(2);
const importId = Number(args.find((a) => /^\d+$/.test(a)));
const apply = args.includes("--apply");
if (!importId) {
  console.error("Usage: npx tsx --env-file=.env scripts/undo-client-import.mts <upload id> [--apply]");
  process.exit(1);
}
const host = (process.env.DATABASE_URL ?? "").match(/@([^/:]+)/)?.[1] ?? "?";
const rows = async <T,>(q: ReturnType<typeof sql>) => (await db.execute(q)).rows as T[];

const [imp] = await rows<{ id: number; kind: string; file_name: string; created_at: Date; by: string | null; created: number; updated: number; contacts_added: number }>(sql`
  select i.*, u.full_name as by from client_imports i left join users u on u.id = i.created_by_id where i.id = ${importId}`);
if (!imp) {
  console.error(`No upload #${importId} on ${host}.`);
  process.exit(1);
}
console.log(`${apply ? "APPLYING" : "Dry run"} on ${host}`);
console.log(`Upload #${imp.id} (${imp.kind}): ${imp.file_name}, ${new Date(imp.created_at).toISOString()} by ${imp.by ?? "?"} (created ${imp.created}, updated ${imp.updated}, contacts ${imp.contacts_added})\n`);

const snake = (k: string) => k.replace(/[A-Z]/g, (m) => `_${m.toLowerCase()}`);
// Same value, also for timestamps written as different ISO strings
const same = (a: unknown, b: unknown) => {
  if (JSON.stringify(a ?? null) === JSON.stringify(b ?? null)) return true;
  return typeof a === "string" && typeof b === "string" && /^\d{4}-\d{2}-\d{2}T/.test(a) && Date.parse(a) === Date.parse(b);
};

if (imp.kind === "VENDOR_REGS" || imp.kind === "CONTACTS") {
  const reg = imp.kind === "VENDOR_REGS";
  const table = reg ? "vendor_registrations" : "client_contacts";
  const made = await rows<{ id: number; label: string; blockers: string | null }>(
    reg
      ? sql`select v.id, c.name || ': ' || v.title as label,
          nullif((select count(*) from vendor_reg_documents d where d.registration_id = v.id), 0) || ' documents' as blockers
        from vendor_registrations v join clients c on c.id = v.client_id where v.import_id = ${importId} order by c.name`
      : sql`select k.id, c.name || ': ' || k.name as label,
          case when exists (select 1 from meeting_contacts mc where mc.contact_id = k.id) or exists (select 1 from bids b where b.contact_id = k.id) then 'used by a meeting or bid' end as blockers
        from client_contacts k join clients c on c.id = k.client_id where k.import_id = ${importId} order by c.name, k.name`,
  );
  const del = made.filter((m) => !m.blockers);
  const changes = await rows<{ record_id: number; before: Record<string, unknown>; after: Record<string, unknown>; now: Record<string, unknown> | null }>(sql`
    select x.record_id, x.before, x.after, (select to_jsonb(t) from ${sql.identifier(table)} t where t.id = x.record_id) as now
    from import_changes x where x.import_id = ${importId} and x.entity = ${reg ? "vendor_reg" : "contact"} order by x.id`);
  const restores = changes
    .filter((ch) => ch.now)
    .map((ch) => {
      const set: Record<string, unknown> = {};
      const left: string[] = [];
      for (const [k, v] of Object.entries(ch.after)) {
        if (k === "updatedAt") continue; // follows the other fields
        if (same(ch.now![snake(k)], v)) set[snake(k)] = ch.before[k] ?? null;
        else left.push(k);
      }
      return { id: ch.record_id, label: `#${ch.record_id}`, set, left };
    });
  console.log(`${reg ? "Registrations" : "Contacts"} created by the upload: ${made.length}`);
  for (const m of made) console.log(`  ${m.blockers ? "KEEP  " : "delete"}  #${m.id} ${m.label}${m.blockers ? ` (has ${m.blockers})` : ""}`);
  console.log(`\n${reg ? "Registrations" : "Contacts"} changed by the upload: ${restores.length}`);
  for (const r of restores)
    console.log(`  ${r.label}: restore ${Object.entries(r.set).map(([k, v]) => `${k} → ${JSON.stringify(v)}`).join(", ") || "nothing"}${r.left.length ? ` | left (changed since): ${r.left.join(", ")}` : ""}`);
  if (!apply) {
    console.log("\nNothing changed. Run again with --apply to do this.");
    process.exit(0);
  }
  await db.transaction(async (tx) => {
    for (const r of restores) {
      const cols = Object.entries(r.set);
      if (cols.length) await tx.execute(sql`update ${sql.identifier(table)} set ${sql.join(cols.map(([k, v]) => sql`${sql.identifier(k)} = ${v}`), sql`, `)} where id = ${r.id}`);
    }
    if (del.length) await tx.execute(sql`delete from ${sql.identifier(table)} where id in (${sql.join(del.map((m) => sql`${m.id}`), sql`, `)})`);
    await tx.execute(sql`insert into audit_logs (user_id, action, entity, entity_id, details) values (null, 'CLIENT_IMPORT_UNDONE', 'client', null, ${JSON.stringify({
      importId,
      kind: imp.kind,
      file: imp.file_name,
      deleted: del.map((m) => m.label),
      kept: made.filter((m) => m.blockers).map((m) => m.label),
      restored: restores.filter((r) => Object.keys(r.set).length).map((r) => r.id),
    })}::jsonb)`);
  });
  console.log(`\nDone: ${del.length} deleted, ${restores.filter((r) => Object.keys(r.set).length).length} restored.`);
  process.exit(0);
}

// Clients it created, with whatever hangs off them now
const created = await rows<{ id: number; name: string; blockers: string | null }>(sql`
  select c.id, c.name, concat_ws(', ',
      nullif((select count(*) from meetings m where m.client_id = c.id), 0) || ' meetings',
      nullif((select count(*) from bids b where b.client_id = c.id or b.end_client_id = c.id), 0) || ' bids',
      nullif((select count(*) from bid_handovers h where h.from_client_id = c.id or h.to_client_id = c.id), 0) || ' handovers',
      nullif((select count(*) from tasks t where t.client_id = c.id), 0) || ' tasks',
      nullif((select count(*) from daily_logs l where l.client_id = c.id), 0) || ' log entries',
      nullif((select count(*) from vendor_registrations v where v.client_id = c.id), 0) || ' vendor registrations',
      nullif((select count(*) from client_projects p where p.client_id = c.id), 0) || ' projects',
      nullif((select count(*) from client_contacts k where k.client_id = c.id and k.import_id is distinct from ${importId}), 0) || ' contacts added since'
    ) as blockers
  from clients c where c.import_id = ${importId} order by c.name`);
const delClients = created.filter((c) => !c.blockers);
const keepClients = created.filter((c) => c.blockers);

// Contacts it added to clients that already existed
const contacts = await rows<{ id: number; name: string; client: string; used: boolean }>(sql`
  select k.id, k.name, c.name as client,
    exists (select 1 from meeting_contacts mc where mc.contact_id = k.id) or exists (select 1 from bids b where b.contact_id = k.id) as used
  from client_contacts k join clients c on c.id = k.client_id
  where k.import_id = ${importId} and c.import_id is distinct from ${importId} order by c.name, k.name`);
const delContacts = contacts.filter((k) => !k.used);

// Fields it changed: put back only where the value is still what the upload wrote
const changes = await rows<{ client_id: number; name: string; before: Record<string, unknown>; after: Record<string, unknown>; now: Record<string, unknown> }>(sql`
  select x.client_id, c.name, x.before, x.after, to_jsonb(c) as now
  from client_import_changes x join clients c on c.id = x.client_id where x.import_id = ${importId} order by c.name`);
const restores: { clientId: number; name: string; set: Record<string, unknown>; left: string[] }[] = [];
for (const ch of changes) {
  const set: Record<string, unknown> = {};
  const left: string[] = [];
  for (const [k, v] of Object.entries(ch.after)) {
    if (JSON.stringify(ch.now[snake(k)] ?? null) === JSON.stringify(v ?? null)) set[snake(k)] = ch.before[k] ?? null;
    else left.push(k);
  }
  restores.push({ clientId: ch.client_id, name: ch.name, set, left });
}

console.log(`Clients created by the upload: ${created.length}`);
for (const c of delClients) console.log(`  delete  #${c.id} ${c.name}`);
for (const c of keepClients) console.log(`  KEEP    #${c.id} ${c.name} (has ${c.blockers})`);
console.log(`\nContacts added to existing clients: ${contacts.length}`);
for (const k of contacts) console.log(`  ${k.used ? "KEEP  " : "delete"}  ${k.name} at ${k.client}${k.used ? " (used by a meeting or bid)" : ""}`);
console.log(`\nExisting clients changed by the upload: ${restores.length}`);
for (const r of restores)
  console.log(
    `  #${r.clientId} ${r.name}: restore ${Object.entries(r.set).map(([k, v]) => `${k} → ${JSON.stringify(v)}`).join(", ") || "nothing"}${r.left.length ? ` | left (changed since): ${r.left.join(", ")}` : ""}`,
  );

if (!apply) {
  console.log("\nNothing changed. Run again with --apply to do this.");
  process.exit(0);
}

await db.transaction(async (tx) => {
  for (const r of restores) {
    const cols = Object.entries(r.set);
    if (!cols.length) continue;
    await tx.execute(sql`update clients set ${sql.join(cols.map(([k, v]) => sql`${sql.identifier(k)} = ${v}`), sql`, `)}, updated_at = now() where id = ${r.clientId}`);
  }
  if (delContacts.length) await tx.execute(sql`delete from client_contacts where id in (${sql.join(delContacts.map((k) => sql`${k.id}`), sql`, `)})`);
  if (delClients.length) await tx.execute(sql`delete from clients where id in (${sql.join(delClients.map((c) => sql`${c.id}`), sql`, `)})`);
  await tx.execute(sql`insert into audit_logs (user_id, action, entity, entity_id, details) values (null, 'CLIENT_IMPORT_UNDONE', 'client', null, ${JSON.stringify({
    importId,
    file: imp.file_name,
    clientsDeleted: delClients.map((c) => c.name),
    clientsKept: keepClients.map((c) => c.name),
    contactsDeleted: delContacts.length,
    clientsRestored: restores.filter((r) => Object.keys(r.set).length).map((r) => r.name),
  })}::jsonb)`);
});
console.log(`\nDone: ${delClients.length} clients and ${delContacts.length} contacts deleted, ${restores.filter((r) => Object.keys(r.set).length).length} clients restored.`);
process.exit(0);
