import { eq } from "drizzle-orm";
import Link from "next/link";
import { CommentThread } from "@/components/comment-thread";
import { SidePanel } from "@/components/side-panel";
import { Badge, fmtDateTime } from "@/components/ui";
import { db, schema } from "@/db";
import { addComment } from "@/lib/actions/tasks";
import type { SessionUser } from "@/lib/auth";
import { fmtPlainDate, PRIORITY_LABEL, todayRiyadh } from "@/lib/meetings";
import { canCommentOnTask, canViewTask, CATEGORY_LABEL, OPEN_STATUSES, TASK_STATUS_LABEL, TASK_STATUS_TONE } from "@/lib/tasks";

/** A task's details and comments beside the task list (`?peek=<id>`), so the list keeps its filters. */
export async function TaskPanel({ me, id, closeHref }: { me: SessionUser; id: number; closeHref: string }) {
  if (!Number.isInteger(id) || !(await canViewTask(me, id))) return null;
  const task = await db.query.tasks.findFirst({
    where: eq(schema.tasks.id, id),
    with: {
      client: { columns: { id: true, name: true } },
      createdBy: { columns: { fullName: true } },
      assignees: { with: { user: { columns: { fullName: true } }, viaGroup: { columns: { name: true } } } },
      parent: { columns: { id: true, title: true } },
      businessUnit: { columns: { name: true } },
      subtasks: { columns: { id: true, title: true, status: true } },
      comments: { orderBy: (c, { asc }) => [asc(c.createdAt)], with: { user: { columns: { fullName: true } } } },
    },
  });
  if (!task) return null;
  const canComment = await canCommentOnTask(me, task);
  const overdue = !!task.dueDate && task.dueDate.slice(0, 10) < todayRiyadh() && OPEN_STATUSES.includes(task.status);
  const doneSubs = task.subtasks.filter((s) => s.status === "COMPLETED").length;
  const facts: [string, React.ReactNode][] = [
    ["Assigned to", task.assignees.length ? task.assignees.map((a) => a.user.fullName + (a.viaGroup ? ` (${a.viaGroup.name})` : "")).join(", ") : "—"],
    ["Client", task.client ? <Link href={`/clients/${task.client.id}?tab=tasks`} className="link">{task.client.name}</Link> : "—"],
    ["Business unit", task.businessUnit?.name ?? "—"],
    ["Due", <span key="d" className={overdue ? "font-semibold text-red-600" : ""}>{fmtPlainDate(task.dueDate)}{overdue ? " · overdue" : ""}</span>],
    ["Priority", PRIORITY_LABEL[task.priority]],
    ["Progress", `${task.percent}%${task.subtasks.length ? ` · ${doneSubs} of ${task.subtasks.length} subtasks done` : ""}`],
    ["Created", `${task.createdBy?.fullName ?? "—"}, ${fmtDateTime(task.createdAt)}`],
  ];

  return (
    <SidePanel closeHref={closeHref} fullHref={`/tasks/${id}`} title={task.title}>
      <div className="space-y-3 px-5 py-4 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={TASK_STATUS_TONE[task.status]}>{TASK_STATUS_LABEL[task.status]}</Badge>
          <span className="text-xs text-slate-500">{CATEGORY_LABEL[task.category]}</span>
          {task.parent && (
            <span className="text-xs text-slate-500">
              · subtask of{" "}
              <Link href={`/tasks/${task.parent.id}`} className="link">
                {task.parent.title}
              </Link>
            </span>
          )}
        </div>
        <dl className="grid grid-cols-[8rem_1fr] gap-x-3 gap-y-1.5">
          {facts.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-slate-500">{k}</dt>
              <dd className="text-slate-800">{v}</dd>
            </div>
          ))}
        </dl>
        {task.description && <p className="whitespace-pre-wrap rounded-md bg-slate-50 p-3 text-slate-700">{task.description}</p>}
      </div>
      <h3 className="border-y border-slate-200 bg-slate-50 px-5 py-2 text-sm font-semibold text-navy">Comments ({task.comments.length})</h3>
      <CommentThread
        comments={task.comments.map((c) => ({ id: c.id, user: c.user.fullName, body: c.body, at: c.createdAt }))}
        action={canComment ? addComment.bind(null, id) : undefined}
        hint="Watchers are notified. Type @name to tell anyone else."
      />
      {!canComment && <p className="px-5 py-3 text-xs text-slate-500">You can read this task but not comment on it.</p>}
    </SidePanel>
  );
}
