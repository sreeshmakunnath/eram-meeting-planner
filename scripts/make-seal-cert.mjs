// Makes Eram's own certificates for sealing approved PDFs:
//   Eram Root CA         – vouches for the seal. PCs are told to trust this one (eram-root-ca.cer). Its key stays offline.
//   Eram Document Seal   – issued by the root; the app signs with it (eram-seal.p12 → SEAL_P12_BASE64 / SEAL_P12_PASSWORD).
//
// New root + seal:   node scripts/make-seal-cert.mjs --out D:/Eram-certs [--org "Eram"] [--write-env .env]
// Renew the seal:    node scripts/make-seal-cert.mjs --renew --out D:/Eram-certs [--write-env .env]
//                    (asks for nothing: reads the root key password from ROOT_KEY_PASSWORD)
//
// Never point --out inside the project: the keys must not end up in Git.
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import forge from "node-forge";

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : def;
};
const flag = (name) => args.includes(`--${name}`);

const out = path.resolve(opt("out", "D:/Eram-certs"));
const org = opt("org", "Eram");
const writeEnv = opt("write-env");
const renew = flag("renew");
const project = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, "$1")), "..");
if (out.toLowerCase().startsWith(project.toLowerCase() + path.sep) || out.toLowerCase() === project.toLowerCase()) {
  console.error(`Refusing to write keys inside the project (${out}). Choose a folder outside it.`);
  process.exit(1);
}
mkdirSync(out, { recursive: true });
const file = (n) => path.join(out, n);

const password = () => randomBytes(18).toString("base64url");
const serial = () => {
  const b = randomBytes(16);
  b[0] &= 0x7f; // positive
  return b.toString("hex");
};
const keyPair = (bits) => forge.pki.rsa.generateKeyPair({ bits, e: 0x10001 });
const years = (n) => {
  const from = new Date(Date.now() - 5 * 60_000); // a little slack for clocks
  const to = new Date(from);
  to.setFullYear(to.getFullYear() + n);
  return [from, to];
};

let root, rootKey, rootPass;
if (renew) {
  if (!existsSync(file("eram-root-ca.pem")) || !existsSync(file("eram-root-ca.key.pem"))) {
    console.error(`No root found in ${out}. Run without --renew to create one.`);
    process.exit(1);
  }
  rootPass = process.env.ROOT_KEY_PASSWORD;
  if (!rootPass) {
    console.error("Set ROOT_KEY_PASSWORD to the root key's password (from where you stored it).");
    process.exit(1);
  }
  root = forge.pki.certificateFromPem(readFileSync(file("eram-root-ca.pem"), "utf8"));
  rootKey = forge.pki.decryptRsaPrivateKey(readFileSync(file("eram-root-ca.key.pem"), "utf8"), rootPass);
  if (!rootKey) {
    console.error("Wrong ROOT_KEY_PASSWORD.");
    process.exit(1);
  }
} else {
  if (existsSync(file("eram-root-ca.key.pem"))) {
    console.error(`A root already exists in ${out}. Use --renew for a new seal, or choose another folder.`);
    process.exit(1);
  }
  console.log("Creating Eram Root CA (RSA 4096)...");
  const keys = keyPair(4096);
  rootKey = keys.privateKey;
  root = forge.pki.createCertificate();
  root.publicKey = keys.publicKey;
  root.serialNumber = serial();
  [root.validity.notBefore, root.validity.notAfter] = years(20);
  const name = [
    { name: "commonName", value: `${org} Root CA` },
    { name: "organizationName", value: org },
  ];
  root.setSubject(name);
  root.setIssuer(name);
  root.setExtensions([
    { name: "basicConstraints", cA: true, critical: true },
    { name: "keyUsage", keyCertSign: true, cRLSign: true, critical: true },
    { name: "subjectKeyIdentifier" },
  ]);
  root.sign(rootKey, forge.md.sha256.create());
  rootPass = password();
  writeFileSync(file("eram-root-ca.pem"), forge.pki.certificateToPem(root));
  writeFileSync(file("eram-root-ca.cer"), Buffer.from(forge.asn1.toDer(forge.pki.certificateToAsn1(root)).getBytes(), "binary"));
  writeFileSync(file("eram-root-ca.key.pem"), forge.pki.encryptRsaPrivateKey(rootKey, rootPass, { algorithm: "aes256" }));
}

console.log("Creating Eram Document Seal (RSA 3072)...");
const keys = keyPair(3072);
const seal = forge.pki.createCertificate();
seal.publicKey = keys.publicKey;
seal.serialNumber = serial();
[seal.validity.notBefore, seal.validity.notAfter] = years(3);
seal.setSubject([
  { name: "commonName", value: `${org} Document Seal` },
  { name: "organizationName", value: org },
]);
seal.setIssuer(root.subject.attributes);
seal.setExtensions([
  { name: "basicConstraints", cA: false, critical: true },
  { name: "keyUsage", digitalSignature: true, nonRepudiation: true, critical: true },
  // Document signing (Microsoft) and Adobe Authentic Documents Trust, plus email protection that most readers accept.
  { name: "extKeyUsage", emailProtection: true, "1.3.6.1.4.1.311.10.3.12": true, "1.2.840.113583.1.1.5": true },
  { name: "subjectKeyIdentifier" },
  { name: "authorityKeyIdentifier", keyIdentifier: root.generateSubjectKeyIdentifier().getBytes() },
]);
seal.sign(rootKey, forge.md.sha256.create());

const sealPass = password();
// 3DES so Windows and older tools can open it too.
const p12 = forge.pkcs12.toPkcs12Asn1(keys.privateKey, [seal, root], sealPass, { algorithm: "3des", friendlyName: `${org} Document Seal` });
const p12Der = Buffer.from(forge.asn1.toDer(p12).getBytes(), "binary");
// Never overwrite earlier files (a same-day renewal would lose the README with the root password).
let stamp = new Date().toISOString().slice(0, 10);
for (let n = 2; existsSync(file(`eram-seal-${stamp}.p12`)) || existsSync(file(`README-${stamp}.txt`)); n++) stamp = `${new Date().toISOString().slice(0, 10)}-${n}`;
writeFileSync(file(`eram-seal-${stamp}.p12`), p12Der);
writeFileSync(file(`eram-seal-${stamp}.cer`), Buffer.from(forge.asn1.toDer(forge.pki.certificateToAsn1(seal)).getBytes(), "binary"));

const p12b64 = p12Der.toString("base64");
if (writeEnv) {
  const envPath = path.resolve(writeEnv);
  let env = existsSync(envPath) ? readFileSync(envPath, "utf8") : "";
  const set = (k, v) => {
    const line = `${k}="${v}"`;
    env = new RegExp(`^${k}=.*$`, "m").test(env) ? env.replace(new RegExp(`^${k}=.*$`, "m"), line) : `${env.replace(/\n?$/, "\n")}${line}\n`;
  };
  set("SEAL_P12_BASE64", p12b64);
  set("SEAL_P12_PASSWORD", sealPass);
  writeFileSync(envPath, env);
  console.log(`Wrote SEAL_P12_BASE64 and SEAL_P12_PASSWORD to ${envPath}.`);
}

const fp = (c) => forge.md.sha256.create().update(forge.asn1.toDer(forge.pki.certificateToAsn1(c)).getBytes()).digest().toHex().match(/../g).join(":").toUpperCase();
const notes = [
  `Made ${new Date().toISOString()}`,
  "",
  `Root:  ${root.subject.getField("CN").value}, valid to ${root.validity.notAfter.toISOString().slice(0, 10)}`,
  `       SHA-256 ${fp(root)}`,
  `Seal:  ${seal.subject.getField("CN").value}, valid to ${seal.validity.notAfter.toISOString().slice(0, 10)}`,
  `       SHA-256 ${fp(seal)}`,
  "",
  "eram-root-ca.cer      give to PCs to trust (Trusted Root Certification Authorities)",
  "eram-root-ca.key.pem  the root's key, encrypted. Keep offline; needed only to renew the seal.",
  `eram-seal-${stamp}.p12  the seal the app signs with. Goes into SEAL_P12_BASE64 (base64 of this file) in .env and Vercel.`,
  "",
  renew ? "" : `ROOT_KEY_PASSWORD = ${rootPass}`,
  `SEAL_P12_PASSWORD = ${sealPass}`,
  "",
  "Move both passwords into a password manager, then delete them from this file.",
].join("\n");
writeFileSync(file(`README-${stamp}.txt`), notes + "\n");
console.log(`\nDone. Files in ${out}. Passwords are in README-${stamp}.txt: move them to a password manager.`);
