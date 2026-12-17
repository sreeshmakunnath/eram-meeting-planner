// Eram's digital seal on approved PDFs, and checking a seal on a PDF someone uploads.
// The seal certificate (with its issuer, e.g. Eram Root CA) comes from SEAL_P12_BASE64 / SEAL_P12_PASSWORD; see
// scripts/make-seal-cert.mjs. Without them, documents are still approved and stamped, just not sealed.
import { pdflibAddPlaceholder } from "@signpdf/placeholder-pdf-lib";
import signpdf from "@signpdf/signpdf";
import { P12Signer } from "@signpdf/signer-p12";
import { extractSignature } from "@signpdf/utils";
import forge from "node-forge";
import type { PDFPage } from "pdf-lib";

type Cert = forge.pki.Certificate;
export type SealConfig = { p12: Buffer; pass: string; leaf: Cert; issuers: Cert[]; root: Cert | null; name: string };

let cached: SealConfig | null | undefined;

const certDer = (c: Cert) => Buffer.from(forge.asn1.toDer(forge.pki.certificateToAsn1(c)).getBytes(), "binary");
const fingerprint = (c: Cert) => forge.md.sha256.create().update(certDer(c).toString("binary")).digest().toHex();
const cn = (c: Cert) => String(c.subject.getField("CN")?.value ?? c.subject.getField("O")?.value ?? "Unknown");
const normHex = (h: string) => h.toLowerCase().replace(/^(00)+/, "");

/**
 * The seal from the environment, or null when none is configured. Throws if it's configured but unreadable, so a
 * broken setup is noticed instead of silently producing unsealed documents.
 */
export function sealConfig(): SealConfig | null {
  if (cached !== undefined) return cached;
  const b64 = process.env.SEAL_P12_BASE64?.trim();
  if (!b64) return (cached = null);
  const pass = process.env.SEAL_P12_PASSWORD ?? "";
  const p12Der = Buffer.from(b64, "base64");
  let p12: forge.pkcs12.Pkcs12Pfx;
  try {
    p12 = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(p12Der.toString("binary")), false, pass);
  } catch (e) {
    throw new Error(`SEAL_P12_BASE64 / SEAL_P12_PASSWORD can't be read: ${(e as Error).message}`);
  }
  const certs = (p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] ?? []).map((b) => b.cert).filter((c): c is Cert => !!c);
  const key = (p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[forge.pki.oids.pkcs8ShroudedKeyBag] ?? [])[0]?.key as forge.pki.rsa.PrivateKey | undefined;
  const leaf = key && certs.find((c) => (c.publicKey as forge.pki.rsa.PublicKey).n.equals(key.n));
  if (!leaf) throw new Error("The seal P12 has no certificate matching its private key.");
  const issuers = certs.filter((c) => c !== leaf);
  const root = issuers.find((c) => c.subject.hash === c.issuer.hash) ?? null;
  return (cached = { p12: p12Der, pass, leaf, issuers, root, name: cn(leaf) });
}

/** The root certificate PCs should trust (DER), if the seal's own root is included. */
export function sealRootCertDer() {
  const s = sealConfig();
  return s?.root ? certDer(s.root) : null;
}

/** Adds the empty signature field to `page` at `rect` ([x1, y1, x2, y2]). Call just before saving. */
export function addSealPlaceholder(page: PDFPage, rect: number[], at: Date, seal: SealConfig) {
  pdflibAddPlaceholder({
    pdfPage: page,
    reason: "Approved by every approver in Eram Meeting Planner",
    contactInfo: "",
    name: seal.name,
    location: "Eram Meeting Planner",
    signingTime: at,
    signatureLength: 16384, // room for a longer chain if a bought certificate replaces ours
    widgetRect: rect,
    appName: "Eram Meeting Planner",
  });
}

/** Signs a PDF saved with a placeholder from addSealPlaceholder. */
export async function signSealed(bytes: Uint8Array, at: Date, seal: SealConfig) {
  const signed = await signpdf.sign(Buffer.from(bytes), new P12Signer(seal.p12, { passphrase: seal.pass }), at);
  return new Uint8Array(signed);
}

export type SealCheck =
  | { state: "none" }
  | { state: "valid"; signer: string; at: Date | null; ours: boolean; coversAll: boolean }
  | { state: "altered"; signer: string | null; ours: boolean }
  | { state: "unreadable" };

/** One embedded signature: does it match the bytes it covers, and was it made by Eram's seal? */
function checkOne(sig: { ByteRange: number[]; signature: string; signedData: Buffer }, fileLength: number, seal: SealConfig | null): SealCheck {
  const A = forge.asn1;
  let msg: { certificates: Cert[]; rawCapture: { signerInfos?: forge.asn1.Asn1[] } };
  try {
    msg = forge.pkcs7.messageFromAsn1(A.fromDer(sig.signature)) as unknown as typeof msg; // signature is a binary string
  } catch {
    return { state: "unreadable" };
  }
  const si = msg.rawCapture.signerInfos?.[0];
  const parts = (si?.value ?? []) as forge.asn1.Asn1[];
  if (parts.length < 5) return { state: "unreadable" };

  const serial = forge.util.bytesToHex((parts[1].value as forge.asn1.Asn1[])[1].value as string);
  const signer = msg.certificates.find((c) => normHex(c.serialNumber) === normHex(serial)) ?? null;
  const ours = !!signer && !!seal && (fingerprint(signer) === fingerprint(seal.leaf) || seal.issuers.some((i) => {
    try {
      return i.verify(signer);
    } catch {
      return false;
    }
  }));
  const digestOid = A.derToOid((parts[2].value as forge.asn1.Asn1[])[0].value as string);
  const attrs = parts.find((p) => p.tagClass === A.Class.CONTEXT_SPECIFIC && p.type === 0);
  const encDigest = [...parts].reverse().find((p) => p.tagClass === A.Class.UNIVERSAL && p.type === A.Type.OCTETSTRING);
  if (!signer || !attrs || !encDigest || digestOid !== forge.pki.oids.sha256) return { state: "unreadable" };

  let messageDigest: string | null = null;
  let at: Date | null = null;
  for (const a of attrs.value as forge.asn1.Asn1[]) {
    const [oidAsn, set] = a.value as forge.asn1.Asn1[];
    const oid = A.derToOid(oidAsn.value as string);
    const v = (set.value as forge.asn1.Asn1[])[0];
    if (oid === forge.pki.oids.messageDigest) messageDigest = v.value as string;
    if (oid === forge.pki.oids.signingTime) at = v.type === A.Type.UTCTIME ? A.utcTimeToDate(v.value as string) : A.generalizedTimeToDate(v.value as string);
  }
  const contentDigest = forge.md.sha256.create().update(sig.signedData.toString("binary")).digest().getBytes();
  // The signature is over the authenticated attributes, encoded as a SET.
  const attrsDer = A.toDer(A.create(A.Class.UNIVERSAL, A.Type.SET, true, attrs.value as forge.asn1.Asn1[])).getBytes();
  const attrsDigest = forge.md.sha256.create().update(attrsDer).digest().getBytes();
  let sigOk = false;
  try {
    sigOk = (signer.publicKey as forge.pki.rsa.PublicKey).verify(attrsDigest, encDigest.value as string);
  } catch {
    sigOk = false;
  }
  if (!sigOk || messageDigest !== contentDigest) return { state: "altered", signer: cn(signer), ours };
  const [a, b, c, d] = sig.ByteRange;
  return { state: "valid", signer: cn(signer), at, ours, coversAll: a === 0 && c + d === fileLength && b <= c };
}

/**
 * Checks the digital signatures in a PDF. Reports the last one (the seal is always added last); a valid seal
 * that doesn't reach the end of the file means something was added after sealing.
 */
export function checkSeal(bytes: Uint8Array): SealCheck {
  const buf = Buffer.from(bytes);
  let seal: SealConfig | null = null;
  try {
    seal = sealConfig();
  } catch {
    seal = null;
  }
  let last: SealCheck = { state: "none" };
  for (let i = 1; i <= 20; i++) {
    let sig;
    try {
      sig = extractSignature(buf, i) as unknown as { ByteRange: number[]; signature: string; signedData: Buffer };
    } catch {
      break;
    }
    last = checkOne(sig, buf.length, seal);
  }
  return last;
}
