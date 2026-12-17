import { issueSignedToken } from "@vercel/blob";
import { handleUpload, handleUploadPresigned, type HandleUploadBody, type HandleUploadPresignedBody } from "@vercel/blob/client";
import { getServerSession } from "next-auth";
import { MAX_PDF_BYTES } from "@/lib/approval-labels";
import { docApprovalsEnabled } from "@/lib/features";
import { authOptions } from "@/lib/auth";
import { blobMode, newKey, putFile } from "@/lib/storage";

export const dynamic = "force-dynamic";

/** Where a person's uploads go. The create/replace actions accept only keys under the uploader's own folder. */
const folder = (userId: number) => `approvals/u${userId}`;

/**
 * PDF uploads for document approvals. With Vercel Blob the browser uploads straight to the store (this route
 * only hands out a short-lived token), which avoids the ~4.5 MB request limit on Vercel. Without Blob (local
 * development) the file is posted here and saved to disk. Either way the server checks the file itself when
 * the draft is saved, so nothing here is trusted beyond who uploaded it.
 */
export async function POST(req: Request) {
  if (!docApprovalsEnabled()) return new Response("Not found", { status: 404 });
  const session = await getServerSession(authOptions);
  if (!session?.user?.id || (session as { inactive?: boolean }).inactive) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const userId = session.user.id;

  const pathOk = (pathname: string) => new RegExp(`^${folder(userId)}/[a-f0-9]{32}\\.pdf$`).test(pathname);
  const limits = { allowedContentTypes: ["application/pdf"], maximumSizeInBytes: MAX_PDF_BYTES };
  const mode = blobMode();
  try {
    if (mode === "token") {
      // Store with a read-write token: the browser gets a client token for this one path.
      const body = (await req.json()) as HandleUploadBody;
      const res = await handleUpload({
        body,
        request: req,
        onBeforeGenerateToken: async (pathname) => {
          if (!pathOk(pathname)) throw new Error("Bad upload path");
          return { ...limits, addRandomSuffix: false, allowOverwrite: false };
        },
      });
      return Response.json(res);
    }
    if (mode === "oidc") {
      // Store reached with the deployment's identity: the browser gets a presigned URL for this one path.
      const body = (await req.json()) as HandleUploadPresignedBody;
      const res = await handleUploadPresigned({
        body,
        request: req,
        getSignedToken: async (pathname) => {
          if (!pathOk(pathname)) throw new Error("Bad upload path");
          const token = await issueSignedToken({ pathname, operations: ["put"], validUntil: Date.now() + 10 * 60_000, ...limits });
          return { token, urlOptions: { ...limits, addRandomSuffix: false, allowOverwrite: false } };
        },
      });
      return Response.json(res);
    }
  } catch (e) {
    console.error("approval upload permission failed", e);
    return Response.json({ error: (e as Error).message === "Bad upload path" ? "Bad upload path" : "The upload couldn't be started. Please try again." }, { status: 400 });
  }

  if (process.env.NODE_ENV === "production") return Response.json({ error: "File storage isn't set up." }, { status: 500 });
  const form = await req.formData();
  const file = form.get("file");
  if (!(file instanceof File)) return Response.json({ error: "No file." }, { status: 400 });
  if (file.size > MAX_PDF_BYTES) return Response.json({ error: "That file is larger than 25 MB." }, { status: 400 });
  const key = newKey(folder(userId), "pdf");
  await putFile(key, new Uint8Array(await file.arrayBuffer()), "application/pdf");
  return Response.json({ key });
}
