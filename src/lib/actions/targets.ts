"use server";
// Target groups (Super Admin only): a year's target for a group of business units, split between them by share.
import { and, eq, inArray, ne } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import type { ActionState } from "@/components/action-form";
import { db, schema } from "@/db";
import { audit } from "@/lib/audit";
import { requireSuperAdmin } from "@/lib/auth";
import { FormError, req, str, toFormError } from "@/lib/form";
import { yearOptions } from "@/lib/targets";

const money = (raw: string | null, label: string) => {
  const n = Number((raw ?? "").replace(/[$,\s]/g, ""));
  if (!raw || !Number.isFinite(n) || n < 0) throw new FormError(`${label}: enter an amount in USD (numbers only).`);
  if (n > 999_999_999_999) throw new FormError(`${label} is too large.`);
  return Math.round(n * 100) / 100;
};

/** Add (groupId null) or change a target group: name, total, and the units with their shares (adding up to 100%). */
export async function saveTargetGroup(groupId: number | null, year: number, _: ActionState, fd: FormData): Promise<ActionState> {
  try {
    const me = await requireSuperAdmin();
    if (!yearOptions().includes(year)) throw new FormError("Pick a year from the list.");
    const name = req(fd, "name", "Group name").slice(0, 100);
    const targetUsd = money(str(fd, "target"), "Annual target");
    const notes = str(fd, "notes")?.slice(0, 1000) ?? null;

    // One share box per unit, named share_<unit id>; empty or 0 means the unit isn't in the group.
    const shares: { buId: number; pct: number }[] = [];
    for (const [k, v] of fd.entries()) {
      const m = /^share_(\d+)$/.exec(k);
      if (!m || typeof v !== "string" || !v.trim()) continue;
      const pct = Number(v);
      if (!Number.isFinite(pct) || pct < 0 || pct > 100) throw new FormError("Each share must be between 0 and 100%.");
      if (pct > 0) shares.push({ buId: Number(m[1]), pct: Math.round(pct * 100) / 100 });
    }
    if (!shares.length) throw new FormError("Give at least one business unit a share.");
    const total = shares.reduce((a, s) => a + s.pct, 0);
    if (Math.abs(total - 100) > 0.01) throw new FormError(`The shares add up to ${Math.round(total * 100) / 100}%. They must add up to 100%.`);

    const bu = schema.businessUnits;
    const ids = shares.map((s) => s.buId);
    const units = await db.select({ id: bu.id, name: bu.name, active: bu.active }).from(bu).where(inArray(bu.id, ids));
    if (units.length !== ids.length) throw new FormError("One of the business units no longer exists. Reload the page.");

    // A unit can be in only one group a year: say which group already has it.
    const gu = schema.targetGroupUnits;
    const g = schema.targetGroups;
    const taken = await db
      .select({ unit: bu.name, group: g.name })
      .from(gu)
      .innerJoin(g, eq(g.id, gu.groupId))
      .innerJoin(bu, eq(bu.id, gu.businessUnitId))
      .where(and(eq(gu.year, year), inArray(gu.businessUnitId, ids), groupId ? ne(gu.groupId, groupId) : undefined));
    if (taken.length) throw new FormError(taken.map((t) => `${t.unit} is already in ${t.group}`).join("; ") + ` for ${year}. A unit can be in one group a year.`);

    let before: { name: string; targetUsd: number } | undefined;
    const id = await db.transaction(async (tx) => {
      let gid = groupId;
      if (gid) {
        [before] = await tx.select({ name: g.name, targetUsd: g.targetUsd }).from(g).where(and(eq(g.id, gid), eq(g.year, year)));
        if (!before) throw new FormError("That group no longer exists. Reload the page.");
        await tx.update(g).set({ name, targetUsd, notes, updatedById: me.id, updatedAt: new Date() }).where(eq(g.id, gid));
        await tx.delete(gu).where(eq(gu.groupId, gid));
      } else {
        [{ id: gid }] = await tx.insert(g).values({ year, name, targetUsd, notes, createdById: me.id, updatedById: me.id }).returning({ id: g.id });
      }
      await tx.insert(gu).values(shares.map((s) => ({ groupId: gid!, businessUnitId: s.buId, year, sharePct: s.pct })));
      return gid!;
    });

    await audit(me.id, groupId ? "TARGET_GROUP_UPDATED" : "TARGET_GROUP_CREATED", "target_group", id, {
      year,
      name,
      targetUsd,
      ...(before && before.targetUsd !== targetUsd ? { previousTargetUsd: before.targetUsd } : {}),
      shares: shares.map((s) => `${units.find((u) => u.id === s.buId)?.name}: ${s.pct}%`),
    });
    revalidatePath("/targets");
    return { ok: `Saved ${name}.` };
  } catch (e) {
    const r = toFormError(e);
    return r.error === "That name is already in use." ? { error: `There's already a group with that name for ${year}.` } : r;
  }
}

export async function deleteTargetGroup(groupId: number) {
  const me = await requireSuperAdmin();
  const g = schema.targetGroups;
  const [row] = await db.delete(g).where(eq(g.id, groupId)).returning();
  if (row) await audit(me.id, "TARGET_GROUP_DELETED", "target_group", groupId, { year: row.year, name: row.name, targetUsd: row.targetUsd });
  revalidatePath("/targets");
}

/**
 * Copies last year's groups into this year: same names, units and shares, and last year's totals as a starting
 * point. Groups whose name already exists this year, and units already in a group this year, are skipped.
 */
export async function copyLastYear(year: number) {
  const me = await requireSuperAdmin();
  if (!yearOptions().includes(year)) return;
  const g = schema.targetGroups;
  const gu = schema.targetGroupUnits;
  const bu = schema.businessUnits;
  const old = await db.select().from(g).where(eq(g.year, year - 1));
  const oldUnits = await db
    .select({ groupId: gu.groupId, buId: gu.businessUnitId, pct: gu.sharePct })
    .from(gu)
    .innerJoin(bu, eq(bu.id, gu.businessUnitId))
    .where(and(eq(gu.year, year - 1), eq(bu.active, true)));
  const names = new Set((await db.select({ name: g.name }).from(g).where(eq(g.year, year))).map((r) => r.name));
  const used = new Set((await db.select({ id: gu.businessUnitId }).from(gu).where(eq(gu.year, year))).map((r) => r.id));
  let copied = 0;
  for (const o of old) {
    if (names.has(o.name)) continue;
    const units = oldUnits.filter((u) => u.groupId === o.id && !used.has(u.buId));
    // Shares no longer add up to 100% once a unit is skipped, so such a group isn't copied.
    if (!units.length || Math.abs(units.reduce((a, u) => a + u.pct, 0) - 100) > 0.01) continue;
    await db.transaction(async (tx) => {
      const [{ id }] = await tx.insert(g).values({ year, name: o.name, targetUsd: o.targetUsd, notes: o.notes, createdById: me.id, updatedById: me.id }).returning({ id: g.id });
      await tx.insert(gu).values(units.map((u) => ({ groupId: id, businessUnitId: u.buId, year, sharePct: u.pct })));
    });
    units.forEach((u) => used.add(u.buId));
    copied++;
  }
  await audit(me.id, "TARGET_GROUPS_COPIED", "target_group", null, { from: year - 1, to: year, groups: copied });
  revalidatePath("/targets");
}
