import { issueSignedToken } from "@vercel/blob";
import { handleUpload, handleUploadPresigned, type HandleUploadBody, type HandleUploadPresignedBody } from "@vercel/blob/client";
import { MAX_UPLOAD_BYTES, UPLOAD_TYPES } from "@/lib/vendor-app-labels";
import { currentVendorApp, editableSections, uploadFolder } from "@/lib/vendor-app-public";
import { blobMode, newKey, putFile } from "@/lib/storage";
import { sniffType } from "@/lib/vendor-app-validate";

export const dynamic = "force-dynamic";

/**
 * Document uploads from the public vendor form, allowed only for the application in this browser's private
 * cookie while its documents can be changed. With Vercel Blob the browser uploads straight to the store (this
 * route only hands out short-lived permission for one path inside the application's folder), which avoids the
 * ~4.5 MB request limit on Vercel. Without Blob (local development) the file is posted here. Either way the
 * attach action checks the file's content before it becomes part of the application.
 */
export async function POST(req: Request) {
  const app = await currentVendorApp();
  if (!app || !editableSections(app).includes("documents")) return Response.json({ error: "Your session has expired. Open the link from your email to continue." }, { status: 401 });
  const folder = uploadFolder(app.id);
  const pathOk = (pathname: string) => new RegExp(`^${folder}/[a-f0-9]{32}\.(pdf|jpg|png)$`).test(pathname);
  const limits = { allowedContentTypes: Object.values(UPLOAD_TYPES).map((t) => t.mime), maximumSizeInBytes: MAX_UPLOAD_BYTES };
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
    console.error("vendor upload permission failed", e);
    return Response.json({ error: (e as Error).message === "Bad upload path" ? "Bad upload path" : "The upload couldn't be started. Please try again." }, { status: 400 });
  }

  if (process.env.NODE_ENV === "production") return Response.json({ error: "File storage isn't set up." }, { status: 500 });
  const form = await req.formData();
  const file = form.get("file");
  if (!(file instanceof File)) return Response.json({ error: "No file." }, { status: 400 });
  if (file.size > MAX_UPLOAD_BYTES) return Response.json({ error: "That file is larger than 10 MB." }, { status: 400 });
  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = sniffType(bytes);
  if (!type) return Response.json({ error: "Upload a PDF, JPG or PNG file." }, { status: 400 });
  const key = newKey(folder, type);
  await putFile(key, bytes, UPLOAD_TYPES[type].mime);
  return Response.json({ key });
}
