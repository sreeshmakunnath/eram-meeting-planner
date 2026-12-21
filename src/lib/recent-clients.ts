// "Recent clients" on My dashboard: the clients a person opened lately, or has a task about (assigned to them or
// set by them), most recent first. Only clients they can still see, and not inactive ones.
import { and, desc, eq, exists, ne, or, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { clientVisibleTo } from "./access";
import type { SessionUser } from "./auth";

export type RecentClient = {
  id: number;
  name: string;
  code: string | null;
  at: Date;
  viewedAt: Date | null;
  task: { id: number; title: string; status: string; dueDate: string | null; mine: boolean } | null;
};

export async function recentClients(me: SessionUser, limit = 10): Promise<RecentClient[]> {
  const c = schema.clients;
  const t = schema.tasks;
  const visible = and(ne(c.status, "INACTIVE"), clientVisibleTo(me));
  const assignedToMe = exists(
    db
      .select({ one: sql`1` })
      .from(schema.taskAssignees)
      .where(and(eq(schema.taskAssignees.taskId, t.id), eq(schema.taskAssignees.userId, me.id))),
  );
  const [views, tasks] = await Promise.all([
    db
      .select({ id: c.id, name: c.name, code: c.clientCode, at: schema.clientViews.viewedAt })
      .from(schema.clientViews)
      .innerJoin(c, eq(schema.clientViews.clientId, c.id))
      .where(and(eq(schema.clientViews.userId, me.id), visible))
      .orderBy(desc(schema.clientViews.viewedAt))
      .limit(limit * 2),
    db
      .select({ id: c.id, name: c.name, code: c.clientCode, taskId: t.id, title: t.title, status: t.status, dueDate: t.dueDate, at: t.updatedAt, mine: assignedToMe })
      .from(t)
      .innerJoin(c, eq(t.clientId, c.id))
      .where(and(or(assignedToMe, eq(t.createdById, me.id)), visible))
      .orderBy(desc(t.updatedAt))
      .limit(limit * 3),
  ]);

  const byClient = new Map<number, RecentClient>();
  for (const v of views) byClient.set(v.id, { id: v.id, name: v.name, code: v.code, at: v.at, viewedAt: v.at, task: null });
  for (const k of tasks) {
    const r = byClient.get(k.id) ?? { id: k.id, name: k.name, code: k.code, at: k.at, viewedAt: null, task: null };
    if (!r.task) r.task = { id: k.taskId, title: k.title, status: k.status, dueDate: k.dueDate, mine: !!k.mine }; // latest task first
    if (k.at > r.at) r.at = k.at;
    byClient.set(k.id, r);
  }
  return [...byClient.values()].sort((a, b) => b.at.getTime() - a.at.getTime()).slice(0, limit);
}
