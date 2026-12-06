import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { unreadCount } from "@/lib/notifications";
import { vendorAppTodo } from "@/lib/vendor-app-access";

export const dynamic = "force-dynamic";

/** Counts for the sidebar badges (unread notifications, vendor applications waiting), which it polls. */
export async function GET() {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id || (session as { inactive?: boolean }).inactive) return Response.json({ count: 0 }, { status: 401 });
  const [count, vendorApps] = await Promise.all([unreadCount(session.user.id), vendorAppTodo(session.user)]);
  return Response.json({ count, vendorApps }, { headers: { "Cache-Control": "no-store" } });
}
