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
  contractUploadScope,
  PRICE_STRUCTURES,
  type ContractFileExt,
} from "@/lib/contracts";
import { FormError, req, str, toFormError } from "@/lib/form";
import { deleteFile } from "@/lib/storage";
import { contractDocKey } from "@/lib/storage-paths";
import { fileAway, takeUpload } from "@/lib/upload-request";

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
      const files = await db.select({ key: schema.contractDocuments.storageKey }).from(schema.contractDocuments).where(eq(schema.contractDocuments.contractId, id));
      await db.delete(schema.contracts).where(eq(schema.contracts.id, id));
      for (const f of files) await deleteFile(f.key);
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

const cleanName = (n: string | null) => (n ?? "file").replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "_").slice(0, 255) || "file";

/** Attaches an uploaded file. The upload must be in this contract's incoming folder and really the type it claims; it's then filed under the client. */
export async function addContractDocument(id: number, _: ActionState, fd: FormData): Promise<ActionState> {
  const me = await requireUser();
  try {
    const x = await loadContract(me, id);
    if (!x) throw new FormError("Contract not found.");
    if (!(await canEditContract(me, x))) throw new FormError("Only the people who can edit the bid can add documents.");
    const kind = oneOf(CONTRACT_DOC_KINDS, str(fd, "kind"), "Document type");
    if (!kind) throw new FormError("Choose what kind of document this is.");
    const up = await takeUpload(str(fd, "fileKey"), contractUploadScope(id), CONTRACT_FILE_EXTS, (e) => CONTRACT_FILE_TYPES[e as ContractFileExt].label);
    const ext = up.ext as ContractFileExt;
    const fileName = cleanName(str(fd, "fileName"));
    const name = (str(fd, "name") ?? CONTRACT_DOC_KIND_LABEL[kind]).slice(0, 200);
    const key = await contractDocKey(id, fileName, ext);
    await fileAway(up.key, key, () =>
      db.insert(schema.contractDocuments).values({
        contractId: id,
        kind,
        name,
        fileName,
        storageKey: key,
        mimeType: CONTRACT_FILE_TYPES[ext].mime,
        sizeBytes: up.size,
        sha256: up.sha256,
        uploadedById: me.id,
      }),
    );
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
