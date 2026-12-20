import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { approvalsWaitingCount } from "@/lib/approval-queries";
import { docApprovalsEnabled } from "@/lib/features";
import { unreadCount } from "@/lib/notifications";
import { vendorAppTodo } from "@/lib/vendor-app-access";

export const dynamic = "force-dynamic";

/** Counts for the sidebar badges, which it polls: unread notifications, vendor applications waiting, documents waiting for the person's approval. */
export async function GET() {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id || (session as { inactive?: boolean }).inactive) return Response.json({ count: 0 }, { status: 401 });
  const [count, vendorApps, approvals] = await Promise.all([unreadCount(session.user.id), vendorAppTodo(session.user), docApprovalsEnabled() ? approvalsWaitingCount(session.user.id) : 0]);
  return Response.json({ count, vendorApps, approvals }, { headers: { "Cache-Control": "no-store" } });
}
