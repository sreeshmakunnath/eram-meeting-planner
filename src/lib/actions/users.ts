"use server";
import { and, eq, inArray, ne, notInArray } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { ActionState } from "@/components/action-form";
import { db, schema } from "@/db";
import { audit } from "@/lib/audit";
import { notifyApprovalTurn } from "@/lib/approvals";
import { countText, HANDOVER_LABEL, HANDOVER_TYPES, handoverHref, handoverItems, moveItems, splitEligible, type HandoverItem, type HandoverPlan, type HandoverType } from "@/lib/handover";
import { aboveIds, canManageUser, mergeBuIds, teamIds, userBuIds } from "@/lib/access";
import { isSuperAdmin, requireAdmin, type SessionUser } from "@/lib/auth";
import { FormError, int, ints, isEmail, req, str, toFormError } from "@/lib/form";
import { appUrl, button, esc, sendMail } from "@/lib/mail";
import { notify } from "@/lib/notifications";
import { hashPassword, passwordProblem } from "@/lib/password";
import { sendResetEmail, sendWelcomeEmail } from "@/lib/auth-emails";

function readUser(fd: FormData, actor: SessionUser) {
  const username = req(fd, "username", "Username").toLowerCase();
  if (!/^[a-z0-9._-]{3,50}$/.test(username))
    throw new FormError("Username: 3–50 characters, lowercase letters, numbers, dot, dash or underscore, no spaces.");
  const email = req(fd, "email", "Email ID").toLowerCase();
  if (!isEmail(email)) throw new FormError("Enter a valid email ID.");
  const picked = str(fd, "role");
  // Only a Super Admin can create another Super Admin.
  const role = picked === "SUPER_ADMIN" && isSuperAdmin(actor) ? ("SUPER_ADMIN" as const) : picked === "ADMIN" ? ("ADMIN" as const) : ("USER" as const);
  const branchId = int(fd, "branchId");
  if (!branchId) throw new FormError("Branch is required.");
  const businessUnitId = int(fd, "businessUnitId");
  if (!businessUnitId) throw new FormError("Primary business unit is required.");
  const mobile = str(fd, "mobile");
  if (mobile && !/^\+?[0-9 ]{7,20}$/.test(mobile)) throw new FormError("Mobile number should be digits, e.g. +966 5X XXX XXXX.");
  return {
    fullName: req(fd, "fullName", "Full name"),
    username,
    email,
    employeeId: str(fd, "employeeId"),
    role,
    branchId,
    businessUnitId,
    designation: str(fd, "designation"),
    mobile,
  };
}

/**
 * The business units the user can access: the ticked ones plus the primary unit. BU Admins can only grant or
 * remove their own units; the user's other units are kept.
 */
async function readBusinessUnits(fd: FormData, actor: SessionUser, primary: number, userId: number | null) {
  const existing = userId ? await userBuIds(userId) : [];
  const keepsPrimary = !isSuperAdmin(actor) && !actor.buIds.includes(primary) && existing.includes(primary);
  if (!isSuperAdmin(actor) && !actor.buIds.includes(primary) && !keepsPrimary) throw new FormError("Primary business unit must be one of your business units.");
  const { error, ids } = mergeBuIds(actor, [...new Set([...ints(fd, "businessUnitIds"), ...(keepsPrimary ? [] : [primary])])], existing, "user");
  if (error) throw new FormError(error);
  return [...new Set([...ids, primary])];
}

async function setBusinessUnits(userId: number, ids: number[]) {
  await db.delete(schema.userBusinessUnits).where(eq(schema.userBusinessUnits.userId, userId));
  await db.insert(schema.userBusinessUnits).values(ids.map((businessUnitId) => ({ userId, businessUnitId })));
}

/**
 * Replaces the user's reporting managers. Nobody can manage themselves or someone above them (no loops).
 * Managers see the user's bids, so a BU Admin may only add managers who share one of the user's units
 * (managers already on the list, e.g. set by a Super Admin, may stay).
 */
async function setManagers(actor: SessionUser, userId: number | null, managerIds: number[], buIds: number[]) {
  const ids = [...new Set(managerIds)];
  if (userId) {
    if (ids.includes(userId)) throw new FormError("A user can't be their own reporting manager.");
    const below = await teamIds(userId);
    if (ids.some((m) => below.includes(m))) throw new FormError("A manager can't be someone who reports to this user.");
  }
  if (!isSuperAdmin(actor) && ids.length) {
    const kept = userId ? (await db.select().from(schema.userManagers).where(eq(schema.userManagers.userId, userId))).map((r) => r.managerId) : [];
    const added = ids.filter((m) => !kept.includes(m));
    if (added.length) {
      const ok = buIds.length
        ? (
            await db
              .selectDistinct({ id: schema.userBusinessUnits.userId })
              .from(schema.userBusinessUnits)
              .where(and(inArray(schema.userBusinessUnits.userId, added), inArray(schema.userBusinessUnits.businessUnitId, buIds)))
          ).map((r) => r.id)
        : [];
      if (added.some((m) => !ok.includes(m))) throw new FormError("Reporting managers must belong to one of this user's business units. A Super Admin can set others.");
    }
  }
  return async (id: number) => {
    const before = (await db.select().from(schema.userManagers).where(eq(schema.userManagers.userId, id))).map((r) => r.managerId);
    await db.delete(schema.userManagers).where(eq(schema.userManagers.userId, id));
    if (ids.length) await db.insert(schema.userManagers).values(ids.map((managerId) => ({ userId: id, managerId })));
    return [...before].sort().join() !== [...ids].sort().join();
  };
}

/**
 * Replaces the user's direct reports (active people only; inactive ones are left as they are), from the user's
 * own page. The same rules as picking managers from the other side: no one who is (or will be, with the managers
 * picked in this save) above the user, and a BU Admin only changes people they manage, adding only people who
 * share one of the user's units. Checked before anything is saved; returns the write.
 */
async function setReports(actor: SessionUser, userId: number, reportIds: number[], managerIds: number[], buIds: number[]) {
  const um = schema.userManagers;
  const want = [...new Set(reportIds)].filter((r) => r !== userId);
  const current = (
    await db
      .select({ id: um.userId })
      .from(um)
      .innerJoin(schema.users, eq(schema.users.id, um.userId))
      .where(and(eq(um.managerId, userId), eq(schema.users.status, "ACTIVE")))
  ).map((r) => r.id);
  const added = want.filter((r) => !current.includes(r));
  const removed = current.filter((r) => !want.includes(r));
  if (!added.length && !removed.length) return async (_id?: number) => [] as number[];
  if (added.some((r) => managerIds.includes(r))) throw new FormError("Someone can't be both this user's manager and their direct report.");
  const above = new Set(managerIds);
  for (const m of managerIds) for (const a of await aboveIds(m)) above.add(a);
  if (added.some((r) => above.has(r))) throw new FormError("A direct report can't be someone this user reports to, directly or higher up.");
  if (added.length) {
    const active = await db.select({ id: schema.users.id }).from(schema.users).where(and(inArray(schema.users.id, added), eq(schema.users.status, "ACTIVE")));
    if (active.length < added.length) throw new FormError("Direct reports must be active users.");
  }
  if (!isSuperAdmin(actor)) {
    for (const r of [...added, ...removed])
      if (!(await canManageUser(actor, r))) throw new FormError("You can only change direct reports who belong only to your business units. A Super Admin can change the others.");
    if (added.length) {
      const ok = buIds.length
        ? (
            await db
              .selectDistinct({ id: schema.userBusinessUnits.userId })
              .from(schema.userBusinessUnits)
              .where(and(inArray(schema.userBusinessUnits.userId, added), inArray(schema.userBusinessUnits.businessUnitId, buIds)))
          ).map((r) => r.id)
        : [];
      if (added.some((r) => !ok.includes(r))) throw new FormError("Direct reports must share one of this user's business units. A Super Admin can set others.");
    }
  }
  // For a new user the id is only known once saved: pass it here (checks above ran with userId 0).
  return async (id = userId) => {
    if (removed.length) await db.delete(um).where(and(eq(um.managerId, id), inArray(um.userId, removed)));
    if (added.length) await db.insert(um).values(added.map((r) => ({ userId: r, managerId: id }))).onConflictDoNothing();
    // On each report's own record too, since their managers changed.
    for (const r of added) await audit(actor.id, "USER_UPDATED", "user", r, { changed: ["managers"], managerAdded: id, from: "manager's page" });
    for (const r of removed) await audit(actor.id, "USER_UPDATED", "user", r, { changed: ["managers"], managerRemoved: id, from: "manager's page" });
    return [...added, ...removed];
  };
}

/** Optional password typed by the Admin. Returns null when left blank. */
function readPassword(fd: FormData) {
  const password = (fd.get("password") as string | null) ?? "";
  const confirm = (fd.get("confirmPassword") as string | null) ?? "";
  if (!password && !confirm) return null;
  if (password !== confirm) throw new FormError("The two passwords don't match.");
  const problem = passwordProblem(password);
  if (problem) throw new FormError(problem);
  return password;
}

/** Welcome email for a user whose password the Admin set: no link, and never the password itself. */
async function sendAccountReadyEmail(user: { email: string; fullName: string; username: string }) {
  await sendMail(
    user.email,
    "Welcome to ERAM Business Plus",
    "Your account is ready",
    `<p>Hello ${esc(user.fullName)},</p><p>An account has been created for you on ERAM Business Plus. Your username is <b>${esc(user.username)}</b>.</p><p>Your administrator will give you your password. Please change it under <b>My profile</b> after you sign in.</p>${button(appUrl("/login"), "Sign in")}`,
  );
}

/** Adds the user to newly selected groups and emails them about each new group. */
async function syncMemberships(userId: number, email: string, fullName: string, groupIds: number[], actorId: number) {
  const current = await db.select().from(schema.groupMembers).where(eq(schema.groupMembers.userId, userId));
  const currentIds = current.map((m) => m.groupId);
  const toAdd = groupIds.filter((g) => !currentIds.includes(g));
  const toRemove = currentIds.filter((g) => !groupIds.includes(g));
  if (toRemove.length)
    await db.delete(schema.groupMembers).where(and(eq(schema.groupMembers.userId, userId), inArray(schema.groupMembers.groupId, toRemove)));
  if (toAdd.length) {
    await db.insert(schema.groupMembers).values(toAdd.map((groupId) => ({ groupId, userId })));
    const added = await db.select({ id: schema.groups.id, name: schema.groups.name }).from(schema.groups).where(inArray(schema.groups.id, toAdd));
    for (const g of added)
      await notify([userId], { kind: "GROUP_ADDED", title: `You were added to ${g.name}`, body: "Meetings and tasks for this group include you.", href: `/groups/${g.id}`, actorId });
    await sendMail(
      email,
      `You've been added to ${added.map((g) => g.name).join(", ")}`,
      "Added to a group",
      `<p>Hello ${esc(fullName)},</p><p>You are now a member of: <b>${added.map((g) => esc(g.name)).join(", ")}</b>. Meetings and tasks assigned to these groups will include you.</p>`,
    );
  }
  return { added: toAdd, removed: toRemove };
}

/** Tells every active Super Admin (other than whoever did it) that a new account was made. */
async function notifyUserCreated(user: { id: number; fullName: string; username: string; role: string }, buIds: number[], by: SessionUser) {
  const supers = await db
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(and(eq(schema.users.role, "SUPER_ADMIN"), eq(schema.users.status, "ACTIVE")));
  if (!supers.length) return;
  const units = buIds.length
    ? (await db.select({ name: schema.businessUnits.name }).from(schema.businessUnits).where(inArray(schema.businessUnits.id, buIds))).map((u) => u.name)
    : [];
  const role = user.role === "SUPER_ADMIN" ? "Super Admin" : user.role === "ADMIN" ? "Admin" : "User";
  await notify(
    supers.map((s) => s.id),
    {
      kind: "USER_CREATED",
      title: `New user: ${user.fullName}`,
      body: `${by.name} created ${user.fullName} (${user.username}) as ${role}${units.length ? ` in ${units.join(", ")}` : ""}.`,
      href: `/admin/users/${user.id}`,
      actorId: by.id,
    },
  );
}

export async function createUser(_: ActionState, fd: FormData): Promise<ActionState> {
  let id: number;
  let passwordSet = false;
  try {
    const admin = await requireAdmin();
    const data = readUser(fd, admin);
    const buIds = await readBusinessUnits(fd, admin, data.businessUnitId, null);
    const saveManagers = await setManagers(admin, null, ints(fd, "managerIds"), buIds);
    const saveReports = await setReports(admin, 0, ints(fd, "reportIds"), ints(fd, "managerIds"), buIds);
    const password = readPassword(fd);
    passwordSet = !!password;
    const [user] = await db
      .insert(schema.users)
      .values({ ...data, passwordHash: password ? await hashPassword(password) : null, createdById: admin.id, updatedById: admin.id })
      .returning();
    id = user.id;
    await setBusinessUnits(user.id, buIds);
    await saveManagers(user.id);
    await saveReports(user.id);
    await syncMemberships(user.id, user.email, user.fullName, ints(fd, "groupIds"), admin.id);
    if (password) await sendAccountReadyEmail(user);
    else await sendWelcomeEmail(user);
    await audit(admin.id, "USER_CREATED", "user", user.id, { username: user.username, role: user.role, businessUnits: buIds, passwordSetByAdmin: !!password });
    await notifyUserCreated(user, buIds, admin);
  } catch (e) {
    return toFormError(e);
  }
  revalidatePath("/admin/users");
  redirect(`/admin/users/${id}?msg=${passwordSet ? "created_pw" : "created"}`);
}

export async function updateUser(_: ActionState, fd: FormData): Promise<ActionState> {
  try {
    const admin = await requireAdmin();
    const id = int(fd, "id");
    if (!id) throw new FormError("Missing user.");
    if (!(await canManageUser(admin, id))) throw new FormError("You can only manage users who belong only to your business units. A Super Admin manages the others.");
    const data = readUser(fd, admin);
    const password = readPassword(fd);
    const [before] = await db.select().from(schema.users).where(eq(schema.users.id, id));
    if (!before) throw new FormError("User not found.");
    if (id === admin.id && data.role !== admin.role) throw new FormError("You can't change your own role.");
    const buBefore = await userBuIds(id);
    const buIds = await readBusinessUnits(fd, admin, data.businessUnitId, id);
    const saveManagers = await setManagers(admin, id, ints(fd, "managerIds"), buIds);
    // Only the edit form has the direct-reports list; its marker tells an empty list from a missing one.
    const saveReports = fd.has("reportsField") ? await setReports(admin, id, ints(fd, "reportIds"), ints(fd, "managerIds"), buIds) : async () => [] as number[];
    await db.update(schema.users).set({ ...data, updatedById: admin.id }).where(eq(schema.users.id, id));
    await setBusinessUnits(id, buIds);
    const released = await releaseOutsideUnits(admin.id, id, buIds);
    const managersChanged = await saveManagers(id);
    const reportsChanged = await saveReports();
    if (password) {
      // A new password also clears any lockout so the user can sign in with it right away.
      await db.update(schema.users).set({ passwordHash: await hashPassword(password), failedLogins: 0, lockedUntil: null }).where(eq(schema.users.id, id));
      await audit(admin.id, "PASSWORD_SET_BY_ADMIN", "user", id);
    }
    const groups = await syncMemberships(id, data.email, data.fullName, ints(fd, "groupIds"), admin.id);
    const changed = Object.keys(data).filter((k) => String(before[k as keyof typeof before] ?? "") !== String(data[k as keyof typeof data] ?? ""));
    if ([...buBefore].sort().join() !== [...buIds].sort().join()) changed.push("businessUnits");
    if (managersChanged) changed.push("managers");
    if (reportsChanged.length) changed.push("directReports");
    await audit(admin.id, "USER_UPDATED", "user", id, { changed, groupsAdded: groups.added, groupsRemoved: groups.removed });
    revalidatePath("/admin/users");
    revalidatePath(`/admin/users/${id}`);
    const note = released.length ? ` They're no longer account owner of ${released.join(", ")} (outside their business units).` : "";
    return { ok: (password ? "User saved and password changed." : "User saved.") + note };
  } catch (e) {
    return toFormError(e);
  }
}

export async function setUserStatus(id: number, status: "ACTIVE" | "INACTIVE") {
  const admin = await requireAdmin();
  if (!(await canManageUser(admin, id))) redirect("/admin/users?msg=denied");
  // Deactivating always goes through the handover page, so nothing the user holds is forgotten.
  if (status === "INACTIVE") redirect(`/admin/users/${id}/deactivate`);
  await db.update(schema.users).set({ status, updatedById: admin.id }).where(eq(schema.users.id, id));
  await audit(admin.id, "USER_ACTIVATED", "user", id);
  revalidatePath("/admin/users");
  redirect(`/admin/users/${id}?msg=activated`);
}

/**
 * Hands a leaving user's work to others and deactivates them, in one transaction. One person can take
 * everything ("toUserId"), with a different person or "keep" per type ("to_<type>"). Open bids must move; the
 * rest may stay. Only what this Admin may edit is moved; the rest, and what was left or couldn't go to the
 * chosen person, is reported to the Admins of those units and the Super Admins.
 */
export async function deactivateWithHandover(id: number, _: ActionState, fd: FormData): Promise<ActionState> {
  let summary = "";
  try {
    const admin = await requireAdmin();
    if (!(await canManageUser(admin, id))) throw new FormError("You can't manage this user.");
    if (id === admin.id) throw new FormError("You can't deactivate yourself.");
    const [target] = await db.select().from(schema.users).where(eq(schema.users.id, id));
    if (!target) throw new FormError("User not found.");
    if (target.status !== "ACTIVE") throw new FormError("This user is already inactive.");
    if (target.role === "SUPER_ADMIN") {
      const others = await db
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(and(eq(schema.users.role, "SUPER_ADMIN"), eq(schema.users.status, "ACTIVE"), ne(schema.users.id, id)));
      if (!others.length) throw new FormError("This is the only active Super Admin. Make someone else a Super Admin first.");
    }

    // Who takes each type: the per-type pick, else the person for everything; "keep" leaves it.
    const all = int(fd, "toUserId");
    const pick = (type: HandoverType) => {
      const v = str(fd, `to_${type}`);
      if (v === "keep") return null;
      const n = v ? Number(v) : all;
      return n && Number.isInteger(n) ? n : null;
    };
    const wanted = [...new Set(HANDOVER_TYPES.map(pick).filter((n): n is number => n != null))];
    if (wanted.includes(id)) throw new FormError("Pick someone other than the person leaving.");
    const active = wanted.length ? (await db.select({ id: schema.users.id, name: schema.users.fullName }).from(schema.users).where(and(inArray(schema.users.id, wanted), eq(schema.users.status, "ACTIVE")))) : [];
    if (active.length < wanted.length) throw new FormError("Everyone you pick must be an active user.");
    const nameOf = new Map(active.map((u) => [u.id, u.name]));

    const plan = await handoverItems(admin, id);
    const moves: { type: HandoverType; to: number; items: HandoverItem[] }[] = [];
    const left: { type: HandoverType; items: HandoverItem[]; why: "kept" | "ineligible" }[] = [];
    for (const type of HANDOVER_TYPES) {
      const items = plan[type].items;
      if (!items.length) continue;
      const to = pick(type);
      if (type === "bids") {
        if (!to) throw new FormError(`Pick who takes the ${countText("bids", items.length)}: open bids always need an owner.`);
        const { no } = await splitEligible(admin, type, items, to);
        if (no.length)
          throw new FormError(
            `${nameOf.get(to)} isn't an active member of the business unit of: ${no.slice(0, 5).map((x) => x.label).join(", ")}${no.length > 5 ? ` and ${no.length - 5} more` : ""}. Pick someone else for open bids, or move those bids one by one from each bid.`,
          );
        moves.push({ type, to, items });
        continue;
      }
      if (!to) {
        left.push({ type, items, why: "kept" });
        continue;
      }
      const { ok, no } = await splitEligible(admin, type, items, to);
      if (ok.length) moves.push({ type, to, items: ok });
      if (no.length) left.push({ type, items: no, why: "ineligible" });
    }

    await db.transaction(async (tx) => {
      for (const m of moves) await moveItems(tx, admin, m.type, m.items, id, m.to);
      await tx.update(schema.users).set({ status: "INACTIVE", updatedById: admin.id }).where(eq(schema.users.id, id));
      await tx.delete(schema.bidTeam).where(eq(schema.bidTeam.userId, id));
      await tx.delete(schema.pushSubscriptions).where(eq(schema.pushSubscriptions.userId, id)); // their devices stop getting pushes
    });

    // After the commit: the record of what moved, and word to the people who received it.
    for (const m of moves) {
      await audit(admin.id, "USER_HANDOVER", "user", id, { type: m.type, count: m.items.length, to: m.to, toName: nameOf.get(m.to), ids: m.items.map((x) => x.id).slice(0, 200) });
      if (m.type === "bids") for (const x of m.items) await audit(admin.id, "BID_UPDATED", "bid", x.id, { title: x.label, changed: ["ownerId"], owner: { from: id, to: m.to }, reason: "Owner deactivated" });
      if (m.type === "clients") for (const x of m.items) await audit(admin.id, "CLIENT_UPDATED", "client", x.id, { name: x.label, changed: ["accountOwnerId"], reason: "Account owner deactivated" });
      await notify([m.to], {
        kind: "HANDOVER",
        title: `${countText(m.type, m.items.length)} handed to you`,
        body: `${admin.name} handed ${target.fullName}'s ${m.items.length === 1 ? HANDOVER_LABEL[m.type].one : HANDOVER_LABEL[m.type].many} to you${m.items.length === 1 ? `: ${m.items[0].label}` : ""}.`,
        href: handoverHref(m.type, m.items, m.to),
        actorId: admin.id,
      });
      if (m.type === "approvals") for (const x of m.items) if (x.pending) await notifyApprovalTurn({ id: x.docId!, title: x.docTitle ?? x.label, ownerName: x.ownerName ?? "" }, m.to, admin.id);
    }
    await audit(admin.id, "USER_DEACTIVATED", "user", id, { handover: Object.fromEntries(moves.map((m) => [m.type, m.items.length])) });
    await tellUnitsLeftOver(admin, id, target.fullName, plan, left);

    const moved = moves.map((m) => countText(m.type, m.items.length) + (wanted.length > 1 ? ` to ${nameOf.get(m.to)}` : ""));
    const leftText = left.map((l) => `${countText(l.type, l.items.length)}${l.why === "ineligible" ? " (the chosen person can't take them)" : ""}`);
    const hiddenN = HANDOVER_TYPES.reduce((a, t) => a + plan[t].hidden.length, 0);
    summary = [
      `${target.fullName} is deactivated.`,
      moved.length ? `Moved${wanted.length === 1 ? ` to ${nameOf.get(wanted[0])}` : ""}: ${moved.join(", ")}.` : "Nothing needed moving.",
      leftText.length ? `Left with them: ${leftText.join(", ")}.` : "",
      hiddenN ? `${hiddenN} other item${hiddenN === 1 ? "" : "s"} you can't manage: their units' Admins and the Super Admins have been told.` : "",
    ]
      .filter(Boolean)
      .join(" ");
  } catch (e) {
    return toFormError(e);
  }
  revalidatePath("/admin/users");
  revalidatePath(`/admin/users/${id}`);
  redirect(`/admin/users/${id}?msg=handover&s=${encodeURIComponent(summary.slice(0, 900))}`);
}

export async function unlockUser(id: number) {
  const admin = await requireAdmin();
  if (!(await canManageUser(admin, id))) redirect("/admin/users?msg=denied");
  await db.update(schema.users).set({ failedLogins: 0, lockedUntil: null }).where(eq(schema.users.id, id));
  await audit(admin.id, "USER_UNLOCKED", "user", id);
  redirect(`/admin/users/${id}?msg=unlocked`);
}

export async function sendPasswordLink(id: number) {
  const admin = await requireAdmin();
  if (!(await canManageUser(admin, id))) redirect("/admin/users?msg=denied");
  const [user] = await db.select().from(schema.users).where(eq(schema.users.id, id));
  if (user) {
    if (user.passwordHash) await sendResetEmail(user);
    else await sendWelcomeEmail(user);
    await audit(admin.id, user.passwordHash ? "PASSWORD_RESET_SENT" : "WELCOME_RESENT", "user", id);
  }
  redirect(`/admin/users/${id}?msg=linksent`);
}

/**
 * After a deactivation: tell the Admins of each unit what the user still holds there (items the deactivating
 * Admin couldn't move, or left as is), and the Super Admins the whole count. Confidential bids are counted for
 * Super Admins only; documents and people (no unit) only for Super Admins.
 */
async function tellUnitsLeftOver(actor: SessionUser, userId: number, name: string, plan: HandoverPlan, left: { type: HandoverType; items: HandoverItem[] }[]) {
  const rows: { type: HandoverType; unitId: number | null; confidential: boolean }[] = [];
  for (const t of HANDOVER_TYPES) for (const h of plan[t].hidden) rows.push({ type: t, unitId: h.unitId, confidential: !!h.confidential });
  for (const l of left) for (const x of l.items) rows.push({ type: l.type, unitId: x.unitId ?? null, confidential: false });
  if (!rows.length) return;
  const text = (r: typeof rows) =>
    HANDOVER_TYPES.map((t) => [t, r.filter((x) => x.type === t).length] as const)
      .filter(([, n]) => n)
      .map(([t, n]) => countText(t, n))
      .join(", ");
  const href = `/admin/users/${userId}`;
  for (const bu of [...new Set(rows.map((r) => r.unitId).filter((u): u is number => u != null))]) {
    const mine = rows.filter((r) => r.unitId === bu && !r.confidential && r.type !== "approvals" && r.type !== "reports" && r.type !== "groups");
    if (!mine.length) continue;
    const admins = await db
      .select({ id: schema.users.id })
      .from(schema.users)
      .innerJoin(schema.userBusinessUnits, eq(schema.userBusinessUnits.userId, schema.users.id))
      .where(and(eq(schema.users.role, "ADMIN"), eq(schema.users.status, "ACTIVE"), eq(schema.userBusinessUnits.businessUnitId, bu), ne(schema.users.id, actor.id)));
    await notify(admins.map((a) => a.id), { kind: "BIDS_TO_TRANSFER", title: `${name} was deactivated`, body: `Still with them in your unit: ${text(mine)}. Reassign from each item.`, href, actorId: actor.id });
  }
  const supers = (await db.select({ id: schema.users.id }).from(schema.users).where(and(eq(schema.users.role, "SUPER_ADMIN"), eq(schema.users.status, "ACTIVE"), ne(schema.users.id, actor.id)))).map((u) => u.id);
  await notify(supers, { kind: "BIDS_TO_TRANSFER", title: `${name} was deactivated`, body: `Still with them: ${text(rows)}.`, href, actorId: actor.id });
}

/**
 * After a user's units change: they stop being account owner of clients outside their units (an account owner
 * must belong to the client's unit) and leave the bid teams of bids outside them. Returns the clients released.
 */
async function releaseOutsideUnits(actorId: number, userId: number, buIds: number[]) {
  const c = schema.clients;
  const outside = buIds.length ? notInArray(c.businessUnitId, buIds) : undefined;
  const cleared = await db
    .update(c)
    .set({ accountOwnerId: null })
    .where(and(eq(c.accountOwnerId, userId), outside))
    .returning({ id: c.id, name: c.name });
  for (const cl of cleared) await audit(actorId, "CLIENT_UPDATED", "client", cl.id, { name: cl.name, changed: ["accountOwnerId"], reason: "Account owner left the client's business unit" });
  const outsideBids = db
    .select({ id: schema.bids.id })
    .from(schema.bids)
    .where(buIds.length ? notInArray(schema.bids.businessUnitId, buIds) : undefined);
  await db.delete(schema.bidTeam).where(and(eq(schema.bidTeam.userId, userId), inArray(schema.bidTeam.bidId, outsideBids)));
  return cleared.map((x) => x.name);
}
