import { Sidebar } from "@/components/nav";
import { PrintBanner } from "@/components/pdf-export";
import { requireUser } from "@/lib/auth";
import { unreadCount } from "@/lib/notifications";
import { vendorAppTodo } from "@/lib/vendor-app-access";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const [unread, vendorApps] = await Promise.all([unreadCount(user.id), vendorAppTodo(user)]);
  return (
    <div className="flex min-h-screen flex-col md:flex-row">
      <Sidebar name={user.name} role={user.role} unread={unread} vendorApps={vendorApps} />
      <main className="min-w-0 flex-1 bg-[url('/bg-pattern.svg')] bg-[length:240px_240px] px-4 py-6 md:px-8 print:bg-none print:p-0">
        <div className="mx-auto max-w-screen-2xl">
          <PrintBanner name={user.name} />
          {children}
        </div>
      </main>
    </div>
  );
}
