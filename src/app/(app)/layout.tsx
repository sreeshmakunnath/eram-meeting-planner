import { Sidebar } from "@/components/nav";
import { PrintBanner } from "@/components/pdf-export";
import { PushBanner } from "@/components/push-banner";
import { UserMenu } from "@/components/user-menu";
import { requireUser } from "@/lib/auth";
import { approvalsWaitingCount } from "@/lib/approval-queries";
import { aiAssistantEnabled, docApprovalsEnabled } from "@/lib/features";
import { unreadCount } from "@/lib/notifications";
import { vendorAppTodo } from "@/lib/vendor-app-access";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const docApprovals = docApprovalsEnabled();
  const [unread, vendorApps, approvals] = await Promise.all([unreadCount(user.id), vendorAppTodo(user), docApprovals ? approvalsWaitingCount(user.id) : 0]);
  return (
    <div className="flex min-h-screen flex-col md:flex-row">
      <Sidebar role={user.role} unread={unread} vendorApps={vendorApps} approvals={approvals} docApprovals={docApprovals} aiAssistant={aiAssistantEnabled()} />
      <main className="min-w-0 flex-1 bg-[url('/bg-pattern.svg')] bg-[length:240px_240px] px-4 py-6 md:px-8 print:bg-none print:p-0">
        <div className="mx-auto max-w-screen-2xl">
          <div className="-mt-2 mb-3 flex justify-end print:hidden">
            <UserMenu name={user.name} email={user.email} role={user.role} />
          </div>
          <PrintBanner name={user.name} />
          <PushBanner unread={unread} />
          {children}
        </div>
      </main>
    </div>
  );
}
