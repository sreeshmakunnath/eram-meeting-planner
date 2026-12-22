"use server";
// Contracts: created from a won bid, edited by whoever may edit the bid. Only actions are exported (every
// export of a "use server" file can be called from a browser); the rules live in contract-access.ts.
import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { ActionState } from "@/components/action-form";
import { db, schema } from "@/db";
import { bidVisibleTo, canEditBid } from "@/lib/access";
import { audit } from "@/lib/audit";
import { requireUser } from "@/lib/auth";
import { canDeleteContract, canEditContract, loadContract } from "@/lib/contract-access";
import {
  CONTRACT_DOC_KIND_LABEL,
  CONTRACT_DOC_KINDS,
  CONTRACT_FILE_EXTS,
  CONTRACT_FILE_TYPES,
  CONTRACT_STATUS_LABEL,
  CONTRACT_STATUSES,
  contractFolder,
  PRICE_STRUCTURES,
  type ContractFileExt,
} from "@/lib/contracts";
import { FormError, req, str, toFormError } from "@/lib/form";
import { deleteFile, deleteFolder, readFileBytes, sha256 } from "@/lib/storage";

type ContractInsert = typeof schema.contracts.$inferInsert;
const ENTITY = "contract";

const day = (fd: FormData, key: string, label: string) => {
  const s = str(fd, key);
  if (s && !/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new FormError(`${label}: pick the date from the calendar.`);
  return s;
};
const num = (fd: FormData, key: string, label: string, { whole = false, max }: { whole?: boolean; max?: number } = {}) => {
  const s = str(fd, key)?.replace(/[,\s$]/g, "");
  if (!s) return null;
  const n = Number(s);
  if (!Number.isFinite(n) || n < 0 || (whole && !Number.isInteger(n)) || (max != null && n > max))
    throw new FormError(`${label} should be ${whole ? "a whole number" : "a number"}${max != null ? ` up to ${max}` : ""}.`);
  return n;
};
const oneOf = <T extends string>(list: readonly T[], v: string | null, label: string): T | null => {
  if (!v) return null;
  if (!list.includes(v as T)) throw new FormError(`Choose a valid ${label.toLowerCase()}.`);
  return v as T;
};

/** The contract's own fields from the form, checked. */
function readFields(fd: FormData): Omit<ContractInsert, "bidId"> {
  const data = {
    title: req(fd, "title", "Title").slice(0, 200),
    contractNo: str(fd, "contractNo")?.slice(0, 100) ?? null,
    poNo: str(fd, "poNo")?.slice(0, 100) ?? null,
    status: oneOf(CONTRACT_STATUSES, str(fd, "status"), "Status") ?? "AWARDED",
    awardedValue: num(fd, "awardedValue", "Contract value"),
    priceStructure: oneOf(PRICE_STRUCTURES, str(fd, "priceStructure"), "Price structure"),
    retentionPct: num(fd, "retentionPct", "Retention %", { max: 100 }),
    paymentTerms: str(fd, "paymentTerms")?.slice(0, 2000) ?? null,
    awardDate: day(fd, "awardDate", "Award date"),
    startDate: day(fd, "startDate", "Start date"),
    endDate: day(fd, "endDate", "End date"),
    optionMonths: num(fd, "optionMonths", "Option months", { whole: true, max: 240 }),
    completedDate: day(fd, "completedDate", "Completion date"),
    plannedHeadcount: num(fd, "plannedHeadcount", "Planned headcount", { whole: true, max: 100000 }),
    rotation: fd.get("rotation") === "on",
    rotationPattern: str(fd, "rotationPattern")?.slice(0, 20) ?? null,
    notes: str(fd, "notes")?.slice(0, 5000) ?? null,
  };
  if (data.startDate && data.endDate && data.endDate < data.startDate) throw new FormError("End date can't be before the start date.");
  if (data.awardDate && data.startDate && data.startDate < data.awardDate) throw new FormError("Start date can't be before the award date.");
  if (data.status === "COMPLETED" && !data.completedDate) throw new FormError("Give the completion date for a completed contract.");
  if (data.status !== "COMPLETED" && data.status !== "TERMINATED") data.completedDate = null;
  if (!data.rotation) data.rotationPattern = null;
  return data;
}

const changedKeys = (before: Record<string, unknown>, after: Record<string, unknown>) =>
  Object.keys(after).filter((k) => String(after[k] ?? "") !== String(before[k] ?? ""));

/** A won bid becomes a contract; one contract per bid. Same people as editing the bid. */
export async function createContract(bidId: number, _: ActionState, fd: FormData): Promise<ActionState> {
  const me = await requireUser();
  let id: number;
  try {
    const [bid] = await db
      .select({ id: schema.bids.id, title: schema.bids.title, stage: schema.bids.stage, businessUnitId: schema.bids.businessUnitId, ownerId: schema.bids.ownerId, confidential: schema.bids.confidential, createdById: schema.bids.createdById })
      .from(schema.bids)
      .where(and(eq(schema.bids.id, bidId), bidVisibleTo(me)));
    if (!bid) throw new FormError("Bid not found.");
    if (!(await canEditBid(me, bid))) throw new FormError("Only the people who can edit the bid can create its contract.");
    if (bid.stage !== "WON") throw new FormError("A contract can only be created from a won bid.");
    const data = readFields(fd);
    const [row] = await db
      .insert(schema.contracts)
      .values({ ...data, bidId, createdById: me.id })
      .onConflictDoNothing({ target: schema.contracts.bidId })
      .returning({ id: schema.contracts.id });
    if (!row) throw new FormError("This bid already has a contract.");
    id = row.id;
    await audit(me.id, "CONTRACT_CREATED", ENTITY, id, { title: data.title, bidId });
    await audit(me.id, "BID_CONTRACT_CREATED", "bid", bidId, { title: bid.title, contract: data.contractNo ?? data.title });
  } catch (e) {
    return toFormError(e);
  }
  revalidatePath("/contracts");
  revalidatePath(`/bids/${bidId}`);
  redirect(`/contracts/${id}?msg=created`);
}

export async function saveContract(id: number, _: ActionState, fd: FormData): Promise<ActionState> {
  const me = await requireUser();
  try {
    const x = await loadContract(me, id);
    if (!x) throw new FormError("Contract not found.");
    if (!(await canEditContract(me, x))) throw new FormError("Only the people who can edit the bid can change its contract.");
    const data = readFields(fd);
    const changed = changedKeys(x.contract, data);
    if (!changed.length) return { ok: "No changes." };
    await db.update(schema.contracts).set(data).where(eq(schema.contracts.id, id));
    if (data.status !== x.contract.status)
      await audit(me.id, "CONTRACT_STATUS", ENTITY, id, { title: data.title, from: CONTRACT_STATUS_LABEL[x.contract.status], to: CONTRACT_STATUS_LABEL[data.status!] });
    const rest = changed.filter((k) => k !== "status");
    if (rest.length) await audit(me.id, "CONTRACT_UPDATED", ENTITY, id, { title: data.title, changed: rest });
  } catch (e) {
    return toFormError(e);
  }
  revalidatePath(`/contracts/${id}`);
  revalidatePath("/contracts");
  return { ok: "Saved." };
}

/** Deletes the contract and its files. The owner side of the bid only; the bid stays Won. */
export async function deleteContract(id: number) {
  const me = await requireUser();
  let bidId: number | null = null;
  try {
    const x = await loadContract(me, id);
    if (x && (await canDeleteContract(me, x))) {
      await db.delete(schema.contracts).where(eq(schema.contracts.id, id));
      await deleteFolder(contractFolder(id));
      await audit(me.id, "CONTRACT_DELETED", ENTITY, id, { title: x.contract.title, bidId: x.bid.id });
      await audit(me.id, "BID_CONTRACT_DELETED", "bid", x.bid.id, { title: x.bid.title, contract: x.contract.contractNo ?? x.contract.title });
      bidId = x.bid.id;
    }
  } catch (e) {
    console.error("contract delete failed", id, e);
  }
  revalidatePath("/contracts");
  redirect(bidId ? `/contracts?msg=deleted` : `/contracts/${id}?msg=denied`);
}

/** Does the file's content match its extension? Office files are zip archives; the rest have their own headers. */
function contentMatches(ext: ContractFileExt, b: Uint8Array) {
  const head = (sig: number[]) => sig.every((v, i) => b[i] === v);
  if (ext === "pdf") return head([0x25, 0x50, 0x44, 0x46, 0x2d]);
  if (ext === "png") return head([0x89, 0x50, 0x4e, 0x47]);
  if (ext === "jpg") return head([0xff, 0xd8, 0xff]);
  return head([0x50, 0x4b, 0x03, 0x04]); // docx, xlsx
}

const cleanName = (n: string | null) => (n ?? "file").replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "_").slice(0, 255) || "file";

/** Attaches an uploaded file. The upload must be in this contract's folder, unused, and really the type it claims. */
export async function addContractDocument(id: number, _: ActionState, fd: FormData): Promise<ActionState> {
  const me = await requireUser();
  try {
    const x = await loadContract(me, id);
    if (!x) throw new FormError("Contract not found.");
    if (!(await canEditContract(me, x))) throw new FormError("Only the people who can edit the bid can add documents.");
    const kind = oneOf(CONTRACT_DOC_KINDS, str(fd, "kind"), "Document type");
    if (!kind) throw new FormError("Choose what kind of document this is.");
    const key = str(fd, "fileKey");
    const m = key?.match(new RegExp(`^${contractFolder(id)}/[a-f0-9]{32}\\.(${CONTRACT_FILE_EXTS.join("|")})$`));
    if (!key || !m) throw new FormError("Upload the file first.");
    const ext = m[1] as ContractFileExt;
    const [used] = await db.select({ id: schema.contractDocuments.id }).from(schema.contractDocuments).where(eq(schema.contractDocuments.storageKey, key));
    if (used) throw new FormError("That upload is already attached. Upload the file again.");
    const bytes = await readFileBytes(key);
    if (!bytes) throw new FormError("The upload didn't arrive. Please upload the file again.");
    if (!contentMatches(ext, bytes)) {
      await deleteFile(key);
      throw new FormError(`That file isn't a valid ${CONTRACT_FILE_TYPES[ext].label} file.`);
    }
    const fileName = cleanName(str(fd, "fileName"));
    const name = (str(fd, "name") ?? CONTRACT_DOC_KIND_LABEL[kind]).slice(0, 200);
    await db.insert(schema.contractDocuments).values({
      contractId: id,
      kind,
      name,
      fileName,
      storageKey: key,
      mimeType: CONTRACT_FILE_TYPES[ext].mime,
      sizeBytes: bytes.length,
      sha256: sha256(bytes),
      uploadedById: me.id,
    });
    await audit(me.id, "CONTRACT_DOC_ADDED", ENTITY, id, { title: x.contract.title, document: `${name} (${fileName})` });
  } catch (e) {
    return toFormError(e);
  }
  revalidatePath(`/contracts/${id}`);
  return { ok: "Document added." };
}

export async function removeContractDocument(id: number, docId: number) {
  const me = await requireUser();
  const x = await loadContract(me, id);
  if (x && (await canEditContract(me, x))) {
    const [doc] = await db
      .delete(schema.contractDocuments)
      .where(and(eq(schema.contractDocuments.id, docId), eq(schema.contractDocuments.contractId, id)))
      .returning();
    if (doc) {
      await deleteFile(doc.storageKey);
      await audit(me.id, "CONTRACT_DOC_REMOVED", ENTITY, id, { title: x.contract.title, document: `${doc.name} (${doc.fileName})` });
    }
  }
  revalidatePath(`/contracts/${id}`);
}
