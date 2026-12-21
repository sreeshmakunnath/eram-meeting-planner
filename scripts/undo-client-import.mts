// Undo one bulk upload of clients (see client_imports). Dry run unless --apply is given.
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

const [imp] = await rows<{ id: number; file_name: string; created_at: Date; by: string | null; created: number; updated: number; contacts_added: number }>(sql`
  select i.*, u.full_name as by from client_imports i left join users u on u.id = i.created_by_id where i.id = ${importId}`);
if (!imp) {
  console.error(`No upload #${importId} on ${host}.`);
  process.exit(1);
}
console.log(`${apply ? "APPLYING" : "Dry run"} on ${host}`);
console.log(`Upload #${imp.id}: ${imp.file_name}, ${new Date(imp.created_at).toISOString()} by ${imp.by ?? "?"} (created ${imp.created}, updated ${imp.updated}, contacts ${imp.contacts_added})\n`);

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
const snake = (k: string) => k.replace(/[A-Z]/g, (m) => `_${m.toLowerCase()}`);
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
