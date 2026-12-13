import Link from "next/link";
import { and, asc, eq, inArray, isNull, or } from "drizzle-orm";
import { db, schema } from "@/db";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { Badge, Empty, PageHeader, Tabs } from "@/components/ui";
import {
  addDefaultCategories,
  deleteDocRequirement,
  deleteFieldValidator,
  saveDocRequirement,
  saveFieldValidator,
  saveVendorCategory,
  saveVendorPortalUnits,
} from "@/lib/actions/vendor-applications";
import { isSuperAdmin, requireAdmin } from "@/lib/auth";
import { COUNTRIES, countryName } from "@/lib/countries";
import { managedUnits } from "@/lib/vendor-app-access";
import { REQUIREMENT_LABEL } from "@/lib/vendor-app-labels";

export const dynamic = "force-dynamic";

type Search = { tab?: string; bu?: string; edit?: string };

export default async function VendorSettingsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const me = await requireAdmin();
  const sp = await searchParams;
  const units = await managedUnits(me);
  const tab = sp.tab === "documents" || sp.tab === "checks" || sp.tab === "portal" ? sp.tab : "categories";
  const href = (t: string, extra: Record<string, string> = {}) => `/vendor-applications/settings?${new URLSearchParams({ tab: t, ...(sp.bu ? { bu: sp.bu } : {}), ...extra })}`;

  return (
    <div>
      <PageHeader
        title="Vendor application settings"
        subtitle="What vendors are asked for. Changes apply to new and open applications; submitted files stay as they are."
        actions={
          <Link href="/vendor-applications" className="btn-secondary">
            Back to applications
          </Link>
        }
      />
      <Tabs
        items={[
          { href: href("portal"), label: "Business units on the portal" },
          { href: href("categories"), label: "Supply categories" },
          { href: href("documents"), label: "Documents" },
          { href: href("checks"), label: "Country checks" },
        ]}
        active={href(tab)}
      />
      {tab === "portal" && <Portal units={units} />}
      {tab === "categories" && <Categories units={units} buParam={sp.bu} edit={Number(sp.edit) || null} />}
      {tab === "documents" && <Documents me={me} units={units} edit={Number(sp.edit) || null} />}
      {tab === "checks" && <Checks superAdmin={isSuperAdmin(me)} edit={Number(sp.edit) || null} />}
    </div>
  );
}

type Unit = { id: number; name: string; code: string };

/** Which units vendors can apply to on the public portal. */
async function Portal({ units }: { units: Unit[] }) {
  if (!units.length) return <Empty>You don't manage any business unit.</Empty>;
  const bu = schema.businessUnits;
  const rows = await db
    .select({ id: bu.id, on: bu.acceptsVendorApps })
    .from(bu)
    .where(inArray(bu.id, units.map((u) => u.id)));
  const on = new Set(rows.filter((r) => r.on).map((r) => r.id));
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <ActionForm action={saveVendorPortalUnits} className="card p-5">
        <h2 className="font-semibold text-navy">Accepting vendor applications</h2>
        <p className="mt-1 text-sm text-slate-600">Ticked units are listed on the vendor registration page. Untick a unit to stop new applications to it.</p>
        <ul className="mt-4 divide-y divide-slate-100 rounded-md border border-slate-200">
          {units.map((u) => (
            <li key={u.id}>
              <input type="hidden" name="allUnitIds" value={u.id} />
              <label className="flex cursor-pointer items-center gap-3 px-4 py-2.5 hover:bg-slate-50">
                <input type="checkbox" name="unitIds" value={u.id} defaultChecked={on.has(u.id)} />
                <span className="flex-1 text-sm font-medium text-slate-800">{u.name}</span>
                {on.has(u.id) ? <Badge tone="green">Open</Badge> : <Badge tone="gray">Closed</Badge>}
              </label>
            </li>
          ))}
        </ul>
        <div className="mt-4 flex justify-end">
          <SubmitButton>Save</SubmitButton>
        </div>
      </ActionForm>
      <aside className="card h-fit p-5 text-sm text-slate-600">
        <h3 className="mb-2 font-semibold text-navy">What closing a unit does</h3>
        <ul className="list-disc space-y-1.5 ps-5">
          <li>The unit disappears from the list on the vendor registration page.</li>
          <li>Applications already started or submitted carry on as normal, and you can still review and approve them.</li>
          <li>If no unit is open, the page says applications are closed for now.</li>
          <li>A new business unit starts closed.</li>
        </ul>
        <Link href="/vendor-apply" target="_blank" className="link mt-3 inline-block">
          Open the registration page
        </Link>
      </aside>
    </div>
  );
}

async function Categories({ units, buParam, edit }: { units: Unit[]; buParam?: string; edit: number | null }) {
  if (!units.length) return <Empty>You don't manage any business unit.</Empty>;
  const bu = units.find((u) => u.id === Number(buParam)) ?? units[0];
  const c = schema.vendorCategories;
  const cats = await db.select().from(c).where(eq(c.businessUnitId, bu.id)).orderBy(asc(c.sortOrder), asc(c.name));
  const editing = cats.find((x) => x.id === edit);
  return (
    <div className="grid gap-4 lg:grid-cols-[14rem_minmax(0,1fr)_22rem]">
      <nav className="card h-fit p-2">
        {units.map((u) => (
          <Link key={u.id} href={`/vendor-applications/settings?tab=categories&bu=${u.id}`} className={`block rounded-md px-3 py-2 text-sm ${u.id === bu.id ? "bg-brand-50 font-semibold text-navy" : "hover:bg-slate-50"}`}>
            {u.name}
          </Link>
        ))}
      </nav>
      <div className="card overflow-x-auto">
        {cats.length ? (
          <table className="table">
            <thead>
              <tr>
                <th>Order</th>
                <th>Category</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {cats.map((x) => (
                <tr key={x.id}>
                  <td className="w-16 tabular-nums">{x.sortOrder}</td>
                  <td>{x.name}</td>
                  <td>
                    <Badge tone={x.active ? "green" : "gray"}>{x.active ? "Offered" : "Hidden"}</Badge>
                  </td>
                  <td className="text-right">
                    <Link href={`/vendor-applications/settings?tab=categories&bu=${bu.id}&edit=${x.id}`} className="link text-sm">
                      Edit
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <Empty>
            No categories yet.
            <form action={addDefaultCategories.bind(null, bu.id)} className="mt-3">
              <button className="btn-secondary">Add the standard list</button>
            </form>
          </Empty>
        )}
      </div>
      <div className="card h-fit p-5">
        <h2 className="mb-3 font-semibold text-navy">{editing ? "Edit category" : `New category in ${bu.name}`}</h2>
        <ActionForm key={editing?.id ?? "new"} action={saveVendorCategory} className="space-y-3">
          {editing ? <input type="hidden" name="id" value={editing.id} /> : <input type="hidden" name="businessUnitId" value={bu.id} />}
          <label className="block">
            <span className="label">Name</span>
            <input name="name" className="input" defaultValue={editing?.name ?? ""} required maxLength={100} />
          </label>
          <label className="block">
            <span className="label">Order</span>
            <input name="sortOrder" type="number" className="input" defaultValue={editing?.sortOrder ?? cats.length + 1} />
          </label>
          {editing && (
            <label className="block">
              <span className="label">Status</span>
              <select name="active" className="input" defaultValue={editing.active ? "on" : "off"}>
                <option value="on">Offered to vendors</option>
                <option value="off">Hidden (kept on past applications)</option>
              </select>
            </label>
          )}
          <div className="flex items-center gap-3">
            <SubmitButton>{editing ? "Save" : "Add category"}</SubmitButton>
            {editing && (
              <Link href={`/vendor-applications/settings?tab=categories&bu=${bu.id}`} className="text-sm text-slate-500 hover:underline">
                Cancel
              </Link>
            )}
          </div>
        </ActionForm>
      </div>
    </div>
  );
}

async function Documents({ me, units, edit }: { me: Awaited<ReturnType<typeof requireAdmin>>; units: Unit[]; edit: number | null }) {
  const r = schema.vendorDocRequirements;
  const superAdmin = isSuperAdmin(me);
  const unitIds = units.map((u) => u.id);
  const rows = await db
    .select({ rule: r, unit: schema.businessUnits.name, category: schema.vendorCategories.name })
    .from(r)
    .leftJoin(schema.businessUnits, eq(schema.businessUnits.id, r.businessUnitId))
    .leftJoin(schema.vendorCategories, eq(schema.vendorCategories.id, r.categoryId))
    .where(superAdmin ? undefined : or(isNull(r.businessUnitId), inArray(r.businessUnitId, unitIds.length ? unitIds : [0])))
    .orderBy(asc(r.sortOrder), asc(r.docTypeCode), asc(r.country));
  const cats = unitIds.length
    ? await db
        .select({ id: schema.vendorCategories.id, name: schema.vendorCategories.name, unit: schema.businessUnits.name })
        .from(schema.vendorCategories)
        .innerJoin(schema.businessUnits, eq(schema.businessUnits.id, schema.vendorCategories.businessUnitId))
        .where(and(inArray(schema.vendorCategories.businessUnitId, unitIds), eq(schema.vendorCategories.active, true)))
        .orderBy(asc(schema.businessUnits.name), asc(schema.vendorCategories.sortOrder))
    : [];
  const editing = rows.find((x) => x.rule.id === edit)?.rule;
  const canEdit = (buId: number | null) => (buId == null ? superAdmin : unitIds.includes(buId));
  const codes = [...new Set(rows.map((x) => x.rule.docTypeCode))].sort();

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_24rem]">
      <div className="min-w-0">
        <p className="mb-3 text-sm text-slate-600">
          For each document, the most specific matching rule decides: a category rule, then a country rule, then a business-unit rule, then the rule for everyone. An inactive rule
          hides that document where it applies.
        </p>
        <div className="card overflow-x-auto">
          <table className="table">
            <thead>
              <tr>
                <th>Document</th>
                <th>Applies to</th>
                <th>Requirement</th>
                <th>Expiry</th>
                <th />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map(({ rule, unit, category }) => (
                <tr key={rule.id} className={rule.active ? "" : "text-slate-400"}>
                  <td>
                    <div className="font-medium">{rule.label}</div>
                    <div className="font-mono text-xs text-slate-500">{rule.docTypeCode}</div>
                  </td>
                  <td className="text-sm">
                    {[unit ?? "All units", rule.country ? countryName(rule.country) : "All countries", category ? `category: ${category}` : null].filter(Boolean).join(" · ")}
                  </td>
                  <td>{rule.active ? REQUIREMENT_LABEL[rule.requirement] : <Badge>Not asked</Badge>}</td>
                  <td>{rule.hasExpiry ? "Yes" : "—"}</td>
                  <td className="whitespace-nowrap text-right">
                    {canEdit(rule.businessUnitId) && (
                      <Link href={`/vendor-applications/settings?tab=documents&edit=${rule.id}`} className="link text-sm">
                        Edit
                      </Link>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <div className="card h-fit p-5">
        <h2 className="mb-3 font-semibold text-navy">{editing ? "Edit rule" : "New rule"}</h2>
        <ActionForm key={editing?.id ?? "new"} action={saveDocRequirement} className="space-y-3">
          {editing && <input type="hidden" name="id" value={editing.id} />}
          {!editing && (
            <>
              <label className="block">
                <span className="label">Business unit</span>
                <select name="businessUnitId" className="input" defaultValue="">
                  {superAdmin && <option value="">All business units</option>}
                  {units.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="label">Country</span>
                <select name="country" className="input" defaultValue="">
                  <option value="">All countries</option>
                  {COUNTRIES.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="label">Category (optional)</span>
                <select name="categoryId" className="input" defaultValue="">
                  <option value="">Any category</option>
                  {cats.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.unit}: {c.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="label">Document code</span>
                <input name="docTypeCode" className="input font-mono uppercase" list="doc-codes" required maxLength={40} placeholder="e.g. TRADE_LICENCE" />
                <datalist id="doc-codes">
                  {codes.map((c) => (
                    <option key={c} value={c} />
                  ))}
                </datalist>
                <span className="mt-1 block text-xs text-slate-500">Use an existing code to change that document in this scope, or a new one to add a document.</span>
              </label>
            </>
          )}
          {editing && (
            <p className="text-sm text-slate-600">
              <span className="font-mono">{editing.docTypeCode}</span> · {editing.businessUnitId ? units.find((u) => u.id === editing.businessUnitId)?.name : "All units"} ·{" "}
              {editing.country ? countryName(editing.country) : "All countries"}
            </p>
          )}
          <label className="block">
            <span className="label">Name shown to vendors</span>
            <input name="label" className="input" defaultValue={editing?.label ?? ""} required maxLength={150} />
          </label>
          <label className="block">
            <span className="label">Requirement</span>
            <select name="requirement" className="input" defaultValue={editing?.requirement ?? "REQUIRED"}>
              {Object.entries(REQUIREMENT_LABEL).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="label">Help text</span>
            <input name="helpText" className="input" defaultValue={editing?.helpText ?? ""} maxLength={300} />
          </label>
          <div className="flex flex-wrap gap-4 text-sm">
            <label className="flex items-center gap-2">
              <input type="checkbox" name="hasExpiry" defaultChecked={editing?.hasExpiry} /> Has an expiry date
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" name="multiple" defaultChecked={editing?.multiple} /> Several files allowed
            </label>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="label">Order</span>
              <input name="sortOrder" type="number" className="input" defaultValue={editing?.sortOrder ?? 50} />
            </label>
            <label className="block">
              <span className="label">Status</span>
              <select name="active" className="input" defaultValue={editing && !editing.active ? "off" : "on"}>
                <option value="on">Asked</option>
                <option value="off">Not asked here</option>
              </select>
            </label>
          </div>
          <div className="flex items-center gap-3">
            <SubmitButton>{editing ? "Save" : "Add rule"}</SubmitButton>
            {editing && (
              <Link href="/vendor-applications/settings?tab=documents" className="text-sm text-slate-500 hover:underline">
                Cancel
              </Link>
            )}
          </div>
        </ActionForm>
        {editing && (
          <form action={deleteDocRequirement.bind(null, editing.id)} className="mt-4 border-t border-slate-100 pt-3">
            <button className="text-sm text-red-700 hover:underline">Delete this rule</button>
          </form>
        )}
      </div>
    </div>
  );
}

async function Checks({ superAdmin, edit }: { superAdmin: boolean; edit: number | null }) {
  const v = schema.vendorFieldValidators;
  const rows = await db.select().from(v).orderBy(asc(v.country), asc(v.field));
  const editing = rows.find((x) => x.id === edit);
  const fieldLabel = (f: string) => (f === "tax_id" ? "Tax ID" : "Registration number");
  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_24rem]">
      <div className="min-w-0">
        <p className="mb-3 text-sm text-slate-600">
          Format checks for one country, tested on the number in capitals without spaces or punctuation. A blocking check stops the vendor; otherwise reviewers see a warning.
        </p>
        <div className="card overflow-x-auto">
          {rows.length ? (
            <table className="table">
              <thead>
                <tr>
                  <th>Country</th>
                  <th>Field</th>
                  <th>Pattern</th>
                  <th>Effect</th>
                  <th />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((x) => (
                  <tr key={x.id} className={x.active ? "" : "text-slate-400"}>
                    <td>{countryName(x.country)}</td>
                    <td>{fieldLabel(x.field)}</td>
                    <td>
                      <code className="text-xs">{x.pattern}</code>
                      <div className="text-xs text-slate-500">{x.message}</div>
                    </td>
                    <td>{!x.active ? "Off" : x.blocking ? <Badge tone="red">Blocks</Badge> : <Badge tone="amber">Warns</Badge>}</td>
                    <td className="text-right">
                      {superAdmin && (
                        <Link href={`/vendor-applications/settings?tab=checks&edit=${x.id}`} className="link text-sm">
                          Edit
                        </Link>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <Empty>No country checks.</Empty>
          )}
        </div>
      </div>
      {superAdmin ? (
        <div className="card h-fit p-5">
          <h2 className="mb-3 font-semibold text-navy">{editing ? "Edit check" : "New check"}</h2>
          <ActionForm key={editing?.id ?? "new"} action={saveFieldValidator} className="space-y-3">
            {editing && <input type="hidden" name="id" value={editing.id} />}
            <label className="block">
              <span className="label">Country</span>
              <select name="country" className="input" defaultValue={editing?.country ?? ""} required>
                <option value="">Choose…</option>
                {COUNTRIES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="label">Field</span>
              <select name="field" className="input" defaultValue={editing?.field ?? "registration_number"}>
                <option value="registration_number">Registration number</option>
                <option value="tax_id">Tax ID</option>
              </select>
            </label>
            <label className="block">
              <span className="label">Pattern (regular expression)</span>
              <input name="pattern" className="input font-mono" defaultValue={editing?.pattern ?? ""} required maxLength={200} placeholder="^[0-9]{10}$" />
            </label>
            <label className="block">
              <span className="label">Message when it doesn't match</span>
              <input name="message" className="input" defaultValue={editing?.message ?? ""} required maxLength={200} />
            </label>
            <div className="flex flex-wrap gap-4 text-sm">
              <label className="flex items-center gap-2">
                <input type="checkbox" name="blocking" defaultChecked={editing?.blocking} /> Block the vendor
              </label>
              <label className="flex items-center gap-2">
                <input type="hidden" name="active" value="off" />
                <input type="checkbox" name="active" value="on" defaultChecked={editing ? editing.active : true} /> Active
              </label>
            </div>
            <SubmitButton>{editing ? "Save" : "Add check"}</SubmitButton>
          </ActionForm>
          {editing && (
            <form action={deleteFieldValidator.bind(null, editing.id)} className="mt-4 border-t border-slate-100 pt-3">
              <button className="text-sm text-red-700 hover:underline">Delete this check</button>
            </form>
          )}
        </div>
      ) : (
        <div className="card h-fit p-5 text-sm text-slate-600">Country checks apply to every business unit, so only the Super Admin changes them.</div>
      )}
    </div>
  );
}
