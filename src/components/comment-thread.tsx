import { ActionForm, SubmitButton, type ActionState } from "@/components/action-form";
import { Empty, fmtDateTime } from "@/components/ui";

/** Comments, oldest first, with the box to add one when the person may. Used on task and bid pages and side panels. */
export function CommentThread({ comments, action, hint }: { comments: { id: number; user: string; body: string; at: Date }[]; action?: (s: ActionState, fd: FormData) => Promise<ActionState>; hint?: string }) {
  return (
    <>
      {comments.length ? (
        <ul className="divide-y divide-slate-100">
          {comments.map((c) => (
            <li key={c.id} className="px-5 py-3 text-sm">
              <div className="mb-1 flex justify-between text-xs text-slate-500">
                <b className="text-slate-700">{c.user}</b>
                {fmtDateTime(c.at)}
              </div>
              <div className="whitespace-pre-wrap">{c.body}</div>
            </li>
          ))}
        </ul>
      ) : (
        <Empty>No comments yet.</Empty>
      )}
      {action && (
        <ActionForm action={action} className="border-t border-slate-100 p-4">
          <textarea name="body" className="input mb-2" rows={3} placeholder="Write a comment. Type @username or @Firstname to notify someone." required maxLength={5000} />
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs text-slate-500">{hint}</span>
            <SubmitButton>Comment</SubmitButton>
          </div>
        </ActionForm>
      )}
    </>
  );
}
