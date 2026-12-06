import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { MAX_UPLOAD_BYTES, UPLOAD_TYPES } from "@/lib/vendor-app-labels";
import { currentVendorApp, editableSections, uploadFolder } from "@/lib/vendor-app-public";
import { newKey, putFile, usesBlob } from "@/lib/storage";
import { sniffType } from "@/lib/vendor-app-validate";

export const dynamic = "force-dynamic";

/**
 * Document uploads from the public vendor form, allowed only for the application in this browser's private
 * cookie while its documents can be changed. With Vercel Blob the browser uploads straight to the store (this
 * route only hands out a short-lived token for a path inside the application's folder), which avoids the
 * ~4.5 MB request limit on Vercel. Without Blob (local development) the file is posted here. Either way the
 * attach action checks the file's content before it becomes part of the application.
 */
export async function POST(req: Request) {
  const app = await currentVendorApp();
  if (!app || !editableSections(app).includes("documents")) return Response.json({ error: "Your session has expired. Open the link from your email to continue." }, { status: 401 });
  const folder = uploadFolder(app.id);

  if (usesBlob()) {
    const body = (await req.json()) as HandleUploadBody;
    try {
      const res = await handleUpload({
        body,
        request: req,
        onBeforeGenerateToken: async (pathname) => {
          if (!new RegExp(`^${folder}/[a-f0-9]{32}\\.(pdf|jpg|png)$`).test(pathname)) throw new Error("Bad upload path");
          return {
            allowedContentTypes: Object.values(UPLOAD_TYPES).map((t) => t.mime),
            maximumSizeInBytes: MAX_UPLOAD_BYTES,
            addRandomSuffix: false,
            allowOverwrite: false,
          };
        },
      });
      return Response.json(res);
    } catch (e) {
      return Response.json({ error: (e as Error).message }, { status: 400 });
    }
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
