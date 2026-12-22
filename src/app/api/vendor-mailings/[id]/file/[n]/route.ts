import { and, eq } from "drizzle-orm";
import { getServerSession } from "next-auth";
import { db, schema } from "@/db";
import { authOptions, type SessionUser } from "@/lib/auth";
import { fileResponse } from "@/lib/storage";
import { mailingScope } from "@/lib/vendor-mailing";

export const dynamic = "force-dynamic";

/** An attachment of a sent vendor email (the n-th, from 0), for those who can see that email. Always downloads. */
export async function GET(_: Request, ctx: RouteContext<"/api/vendor-mailings/[id]/file/[n]">) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id || (session as { inactive?: boolean }).inactive) return new Response("Unauthorized", { status: 401 });
  const me = session.user as SessionUser;
  const { id, n } = await ctx.params;
  const m = schema.vendorMailings;
  const [row] = Number.isInteger(Number(id)) ? await db.select({ attachments: m.attachments }).from(m).where(and(eq(m.id, Number(id)), mailingScope(me))) : [];
  const file = row?.attachments[Number(n)];
  if (!file) return new Response("Not found", { status: 404 });
  return fileResponse(file.key, { fileName: file.name || "attachment", mimeType: file.mime, inline: false });
}
