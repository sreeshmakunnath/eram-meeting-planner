import { issueSignedToken } from "@vercel/blob";
import { handleUpload, handleUploadPresigned, type HandleUploadBody, type HandleUploadPresignedBody } from "@vercel/blob/client";
import { getServerSession } from "next-auth";
import { authOptions, type SessionUser } from "@/lib/auth";
import { canEditContract, loadContract } from "@/lib/contract-access";
import { CONTRACT_FILE_EXTS, CONTRACT_FILE_TYPES, contractFileExt, MAX_CONTRACT_FILE_BYTES } from "@/lib/contracts";
import { blobMode, newKey, putFile } from "@/lib/storage";

export const dynamic = "force-dynamic";

const PATH = new RegExp(`^contracts/c(\\d+)/[a-f0-9]{32}\\.(${CONTRACT_FILE_EXTS.join("|")})$`);
const limits = { allowedContentTypes: Object.values(CONTRACT_FILE_TYPES).map((t) => t.mime), maximumSizeInBytes: MAX_CONTRACT_FILE_BYTES };

/** May this person put files in the contract's folder? Same people as editing the contract. */
async function mayUpload(me: SessionUser, contractId: number) {
  const x = await loadContract(me, contractId);
  return !!x && (await canEditContract(me, x));
}

/**
 * Contract document uploads. With Vercel Blob the browser uploads straight to the store (this route only hands
 * out short-lived permission for one path in the contract's folder), which avoids the ~4.5 MB request limit on
 * Vercel. Without Blob (local development) the file is posted here. Either way the attach action checks the
 * file's content before it becomes part of the contract.
 */
export async function POST(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id || (session as { inactive?: boolean }).inactive) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const me = session.user as SessionUser;
  const pathOk = async (pathname: string) => {
    const m = pathname.match(PATH);
    if (!m || !(await mayUpload(me, Number(m[1])))) throw new Error("Bad upload path");
  };
  const mode = blobMode();
  try {
    if (mode === "token") {
      // Store with a read-write token: the browser gets a client token for this one path.
      const body = (await req.json()) as HandleUploadBody;
      const res = await handleUpload({
        body,
        request: req,
        onBeforeGenerateToken: async (pathname) => {
          await pathOk(pathname);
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
          await pathOk(pathname);
          const token = await issueSignedToken({ pathname, operations: ["put"], validUntil: Date.now() + 10 * 60_000, ...limits });
          return { token, urlOptions: { ...limits, addRandomSuffix: false, allowOverwrite: false } };
        },
      });
      return Response.json(res);
    }
  } catch (e) {
    console.error("contract upload permission failed", e);
    return Response.json({ error: (e as Error).message === "Bad upload path" ? "You can't add files to this contract." : "The upload couldn't be started. Please try again." }, { status: 400 });
  }

  if (process.env.NODE_ENV === "production") return Response.json({ error: "File storage isn't set up." }, { status: 500 });
  const form = await req.formData();
  const file = form.get("file");
  const contractId = Number(form.get("contractId"));
  if (!(file instanceof File)) return Response.json({ error: "No file." }, { status: 400 });
  if (!Number.isInteger(contractId) || !(await mayUpload(me, contractId))) return Response.json({ error: "You can't add files to this contract." }, { status: 403 });
  if (file.size > MAX_CONTRACT_FILE_BYTES) return Response.json({ error: "That file is larger than 25 MB." }, { status: 400 });
  const ext = contractFileExt(file.name, file.type);
  if (!ext) return Response.json({ error: "Upload a PDF, Word, Excel, JPG or PNG file." }, { status: 400 });
  const key = newKey(`contracts/c${contractId}`, ext);
  await putFile(key, new Uint8Array(await file.arrayBuffer()), CONTRACT_FILE_TYPES[ext].mime);
  return Response.json({ key });
}
