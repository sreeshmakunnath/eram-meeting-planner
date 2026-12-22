import { putFile, readLocalUploadToken, usesS3 } from "@/lib/storage";

export const dynamic = "force-dynamic";

/**
 * Local development only, when no bucket is configured: stands in for the bucket's presigned PUT. The token
 * (made by presignUpload) names the one key, type and size allowed, and expires after 10 minutes.
 */
export async function PUT(req: Request) {
  if (process.env.NODE_ENV === "production" || usesS3()) return new Response("Not found", { status: 404 });
  const t = readLocalUploadToken(new URL(req.url).searchParams.get("t"));
  if (!t) return new Response("Upload permission expired or invalid", { status: 403 });
  if (req.headers.get("content-type") !== t.contentType) return new Response("Wrong content type", { status: 400 });
  const bytes = new Uint8Array(await req.arrayBuffer());
  if (bytes.length !== t.size) return new Response("Wrong size", { status: 400 });
  await putFile(t.key, bytes, t.contentType);
  return new Response(null, { status: 200 });
}
