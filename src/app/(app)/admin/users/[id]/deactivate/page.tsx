import Link from "next/link";
import { eq } from "drizzle-orm";
import { notFound, redirect } from "next/navigation";
import { PageHeader } from "@/components/ui";
import { db, schema } from "@/db";
import { deactivateWithHandover } from "@/lib/actions/users";
import { canManageUser } from "@/lib/access";
import { isSuperAdmin, requireAdmin } from "@/lib/auth";
import { HANDOVER_LABEL, HANDOVER_TYPES, handoverItems } from "@/lib/handover";
import { activeUsers } from "@/lib/queries";
import { HandoverForm, type HandoverGroup } from "./handover-form";

export const dynamic = "force-dynamic";

/** Deactivate a user: first choose who takes over their open work, then deactivate in one step. */
export default async function DeactivatePage(props: { params: Promise<{ id: string }> }) {
  const me = await requireAdmin();
  const id = Number((await props.params).id);
  const [user] = Number.isInteger(id) ? await db.select().from(schema.users).where(eq(schema.users.id, id)) : [];
  if (!user) notFound();
  if (!(await canManageUser(me, id))) redirect("/admin/users?msg=denied");
  if (user.status !== "ACTIVE") redirect(`/admin/users/${id}`);
  if (id === me.id) redirect(`/admin/users/${id}?msg=self`);

  const [plan, people] = await Promise.all([handoverItems(me, id), activeUsers()]);
  const groups: HandoverGroup[] = HANDOVER_TYPES.map((type) => ({
    type,
    ...HANDOVER_LABEL[type],
    items: plan[type].items.map(({ id: itemId, label, sub, href, unitId }) => ({ id: itemId, label, sub: sub ?? null, href: href ?? null, unitId: unitId ?? null })),
    hidden: plan[type].hidden.length,
    unitBased: type === "bids" || type === "bidTeams" || type === "clients" || type === "vendorApps",
  })).filter((g) => g.items.length || g.hidden);
  const candidates = people.filter((p) => p.id !== id).map((p) => ({ id: p.id, name: p.fullName, buIds: (p.buIds ?? []).map(Number) }));

  return (
    <div>
      <PageHeader
        title={`Deactivate ${user.fullName}`}
        subtitle="Choose who takes over their open work. Everything below moves and the account is deactivated in one step."
        actions={
          <Link href={`/admin/users/${id}`} className="btn-secondary">
            Cancel
          </Link>
        }
      />
      <HandoverForm
        action={deactivateWithHandover.bind(null, id)}
        name={user.fullName}
        groups={groups}
        candidates={candidates}
        docsHiddenNote={!isSuperAdmin(me)}
      />
    </div>
  );
}
