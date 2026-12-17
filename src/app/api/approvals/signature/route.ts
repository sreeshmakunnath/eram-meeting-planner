import { eq } from "drizzle-orm";
import { getServerSession } from "next-auth";
import { db, schema } from "@/db";
import { docApprovalsEnabled } from "@/lib/features";
import { authOptions } from "@/lib/auth";
import { readFileBytes } from "@/lib/storage";

export const dynamic = "force-dynamic";

/** The signed-in person's own signature image, for the preview on their profile. Nobody else's. */
export async function GET() {
  if (!docApprovalsEnabled()) return new Response("Not found", { status: 404 });
  const session = await getServerSession(authOptions);
  if (!session?.user?.id || (session as { inactive?: boolean }).inactive) return new Response("Unauthorized", { status: 401 });
  const [u] = await db.select({ key: schema.users.signatureKey }).from(schema.users).where(eq(schema.users.id, session.user.id));
  const bytes = u?.key ? await readFileBytes(u.key) : null;
  if (!bytes) return new Response("Not found", { status: 404 });
  return new Response(Buffer.from(bytes), { headers: { "Content-Type": "image/png", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
}
