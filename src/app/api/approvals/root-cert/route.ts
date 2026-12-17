import { getServerSession } from "next-auth";
import { docApprovalsEnabled } from "@/lib/features";
import { authOptions } from "@/lib/auth";
import { sealRootCertDer } from "@/lib/seal";

export const dynamic = "force-dynamic";

/** Eram's root certificate, for PCs to trust so Acrobat Reader and Edge show the seal as valid. */
export async function GET() {
  if (!docApprovalsEnabled()) return new Response("Not found", { status: 404 });
  const session = await getServerSession(authOptions);
  if (!session?.user?.id || (session as { inactive?: boolean }).inactive) return new Response("Unauthorized", { status: 401 });
  let der: Buffer | null = null;
  try {
    der = sealRootCertDer();
  } catch {
    der = null;
  }
  if (!der) return new Response("No root certificate is set up.", { status: 404 });
  return new Response(new Uint8Array(der), {
    headers: {
      "Content-Type": "application/pkix-cert",
      "Content-Disposition": 'attachment; filename="eram-root-ca.cer"',
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
