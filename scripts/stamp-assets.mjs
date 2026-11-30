// Adds ?v=<content hash> to the unversioned static files the pages load (style.css, maker.js,
// curriculum.mjs). Run automatically before `npm start` and `npm run build:cloudflare`, or by hand
// with `npm run stamp`. Safe to run again: it only rewrites a link when the file's content changed.
import { readFile, writeFile, readdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "public");
const ASSETS = ["style.css", "maker.js", "curriculum.mjs"];
const hashes = {};
for (const a of ASSETS) hashes[a] = createHash("sha256").update(await readFile(path.join(PUBLIC, a))).digest("hex").slice(0, 10);

const re = new RegExp(`(/(?:${ASSETS.map(a => a.replace(".", "\\.")).join("|")}))(\\?v=[0-9a-f]+)?(?=["'])`, "g");
let changed = 0;
for (const f of (await readdir(PUBLIC)).filter(f => f.endsWith(".html"))) {
  const file = path.join(PUBLIC, f), before = await readFile(file, "utf8");
  const after = before.replace(re, (_, p) => `${p}?v=${hashes[p.slice(1)]}`);
  if (after !== before) { await writeFile(file, after); changed++; console.log("stamped", f); }
}
console.log(changed ? "assets stamped" : "assets already up to date");
