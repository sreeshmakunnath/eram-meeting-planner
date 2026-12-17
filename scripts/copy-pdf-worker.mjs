// Copies pdf.js's browser files into public/pdfjs/<version>/ so the browser can load them: the worker, the
// standard fonts and character maps (text in PDFs that don't embed their fonts) and the image decoders (wasm).
// Runs after npm install; the folder is not committed.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";

const src = "node_modules/pdfjs-dist";
const { version } = JSON.parse(readFileSync(`${src}/package.json`, "utf8"));
const out = `public/pdfjs/${version}`;
rmSync("public/pdfjs", { recursive: true, force: true });
mkdirSync(out, { recursive: true });
cpSync(`${src}/build/pdf.worker.min.mjs`, `${out}/pdf.worker.min.mjs`);
for (const dir of ["standard_fonts", "cmaps", "wasm", "iccs"]) if (existsSync(`${src}/${dir}`)) cpSync(`${src}/${dir}`, `${out}/${dir}`, { recursive: true });
console.log(`pdf.js ${version} files copied to ${out}`);
