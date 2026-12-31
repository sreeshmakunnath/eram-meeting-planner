import { eq, inArray } from "drizzle-orm";
import Link from "next/link";
import { ActionForm, SubmitButton, type ActionState } from "@/components/action-form";
import { CheckboxList } from "@/components/checkbox-list";
import { Field } from "@/components/ui";
import { db, schema } from "@/db";
import type { User } from "@/db/schema";
import { aboveIds, allowedBuIds, teamIds } from "@/lib/access";
import { isSuperAdmin, type SessionUser } from "@/lib/auth";
import { activeBranches, activeBusinessUnits, activeGroups, activeUsers } from "@/lib/queries";

export async function UserForm({
  me,
  action,
  user,
  groupIds = [],
  buIds = [],
  managerIds = [],
  reportIds = [],
}: {
  me: SessionUser;
  action: (s: ActionState, fd: FormData) => Promise<ActionState>;
  user?: User;
  groupIds?: number[];
  buIds?: number[];
  managerIds?: number[];
  /** Active people who report directly to this user (edit form only). */
  reportIds?: number[];
}) {
  const [branches, allBus, allUsers, groups] = await Promise.all([activeBranches(), activeBusinessUnits(), activeUsers(), activeGroups()]);
  // BU Admins grant only their own units; the user's other units are listed and kept on save.
  const allowed = allowedBuIds(me, allBus.map((b) => b.id));
  const bus = allBus.filter((b) => allowed.includes(b.id));
  const outside = buIds.filter((id) => !allowed.includes(id));
  const otherBus = outside.length ? await db.select().from(schema.businessUnits).where(inArray(schema.businessUnits.id, outside)) : [];
  // Keep the user's current primary unit selectable even if it's inactive or outside the Admin's units, so the form can still be saved.
  const current = user?.businessUnitId && !bus.some((b) => b.id === user.businessUnitId)
    ? await db.select().from(schema.businessUnits).where(eq(schema.businessUnits.id, user.businessUnitId))
    : [];
  const buOptions = [...bus, ...current.map((b) => ({ ...b, name: b.active ? b.name : `${b.name} (inactive)` }))];
  // Reporting managers: people who share one of the user's units (for a new user, one of the Admin's), plus the
  // current managers; never the user or anyone under them. Managers see the user's bids, so only a Super Admin
  // may pick someone from another unit.
  const [below, above] = user ? await Promise.all([teamIds(user.id), aboveIds(user.id)]) : [[], []];
  const sameUnits = user && buIds.length ? buIds : me.buIds;
  const managers = (isSuperAdmin(me) ? allUsers : allUsers.filter((u) => u.buIds.map(Number).some((b) => sameUnits.includes(b)) || managerIds.includes(u.id))).filter(
    (u) => u.id !== user?.id && !below.includes(u.id),
  );
  // Direct reports: anyone not above the user. A BU Admin sees people who share one of the user's
  // units and belong only to the Admin's units (the ones they manage), plus the current reports.
  const mine = (u: (typeof allUsers)[number]) => u.buIds.length > 0 && u.buIds.map(Number).every((b) => me.buIds.includes(b));
  const reports = (isSuperAdmin(me) ? allUsers : allUsers.filter((u) => (mine(u) && u.buIds.map(Number).some((b) => sameUnits.includes(b))) || reportIds.includes(u.id))).filter(
    (u) => u.id !== user?.id && !above.includes(u.id),
  );
  const noManagerText = user && !managers.length && below.length ? `Everyone else already reports to ${user.fullName}, directly or further down, so no one can be their manager without making a loop.` : "No one to pick yet.";
  return (
    <ActionForm action={action} className="card p-6">
      {user && <input type="hidden" name="id" value={user.id} />}
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Full name *">
          <input name="fullName" className="input" defaultValue={user?.fullName} maxLength={100} required />
        </Field>
        <Field label="Username *" hint="Lowercase, no spaces. Can be used to sign in.">
          <input name="username" className="input" defaultValue={user?.username} maxLength={50} required />
        </Field>
        <Field label="Email ID *" hint="Used for sign-in and notifications.">
          <input name="email" type="email" className="input" defaultValue={user?.email} maxLength={150} required />
        </Field>
        <Field label="Employee ID">
          <input name="employeeId" className="input" defaultValue={user?.employeeId ?? ""} maxLength={20} />
        </Field>
        <Field label="Role *">
          <select name="role" className="input" defaultValue={user?.role ?? "USER"}>
            <option value="USER">User</option>
            <option value="ADMIN">Admin (manages their business units)</option>
            {isSuperAdmin(me) && <option value="SUPER_ADMIN">Super Admin (parent company, sees everything)</option>}
          </select>
        </Field>
        <Field label="Branch *">
          <select name="branchId" className="input" defaultValue={user?.branchId ?? ""} required>
            <option value="">Select branch</option>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Primary business unit *" hint="Home unit; new clients they add default to it.">
          <select name="businessUnitId" className="input" defaultValue={user?.businessUnitId ?? (bus.length === 1 ? bus[0].id : "")} required>
            <option value="">Select business unit</option>
            {buOptions.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Designation">
          <input name="designation" className="input" defaultValue={user?.designation ?? ""} maxLength={100} />
        </Field>
        <Field label="Mobile number" hint="e.g. +966 5X XXX XXXX">
          <input name="mobile" className="input" defaultValue={user?.mobile ?? ""} maxLength={20} />
        </Field>
        <div className="md:col-span-2">
          <div className="grid gap-4 md:grid-cols-2">
            <Field label={user ? "New password" : "Password"}>
              <input name="password" type="password" className="input" autoComplete="new-password" maxLength={100} />
            </Field>
            <Field label={user ? "Confirm new password" : "Confirm password"}>
              <input name="confirmPassword" type="password" className="input" autoComplete="new-password" maxLength={100} />
            </Field>
          </div>
          <p className="mt-1 text-xs text-slate-500">
            {user
              ? "Leave both blank to keep the current password."
              : "Optional. Leave both blank to email the user a link to set their own. 8+ characters with an upper-case letter, a number and a symbol."}
          </p>
        </div>
        <div>
          <span className="label">Reporting managers</span>
          <CheckboxList name="managerIds" options={managers.map((u) => ({ id: u.id, label: u.fullName }))} selected={managerIds} empty={noManagerText} />
          <p className="mt-1 text-xs text-slate-500">One or more. Managers see this person&apos;s tasks, meetings and bids (and those of anyone under them).{!isSuperAdmin(me) && " Only people in this user's business units can be picked."}</p>
        </div>
        <div>
          <span className="label">Direct reports</span>
          <input type="hidden" name="reportsField" value="1" />
          <CheckboxList name="reportIds" options={reports.map((u) => ({ id: u.id, label: u.fullName }))} selected={reportIds} empty="No one to pick yet." />
          <p className="mt-1 text-xs text-slate-500">
            {user
              ? `People who report to ${user.fullName}. Untick to remove; their other managers stay. People ${user.fullName} reports to (directly or higher up) can't be picked.`
              : "Optional. People who will report to this user; their other managers stay."}
            {!isSuperAdmin(me) && " Only people you manage can be changed."}
          </p>
        </div>
        <div>
          <span className="label">Business unit access</span>
          <CheckboxList name="businessUnitIds" options={bus.map((b) => ({ id: b.id, label: b.name }))} selected={buIds} empty="No business units yet." />
          <p className="mt-1 text-xs text-slate-500">
            They see the clients and meetings of these units. The primary unit is always included.
            {otherBus.length > 0 && <> Also has {otherBus.map((b) => b.name).join(", ")} (kept as is).</>}
          </p>
        </div>
        <div>
          <span className="label">Groups</span>
          <CheckboxList
            name="groupIds"
            options={groups.map((g) => ({ id: g.id, label: g.name }))}
            selected={groupIds}
            empty="No groups yet. Create groups under Groups."
          />
        </div>
      </div>
      <div className="mt-6 flex items-center justify-end gap-2">
        <Link href="/admin/users" className="btn-secondary">
          Cancel
        </Link>
        <SubmitButton>{user ? "Save changes" : "Create user"}</SubmitButton>
      </div>
    </ActionForm>
  );
}
