// Plain Node server for running the app anywhere (local testing, Render,
// Railway, a VPS): serves public/ and the /api routes. `npm start`.
import http from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { study, klass, sse } from "./lib/routes.mjs";
import { persistent } from "./lib/store.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(here, "public");
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".json": "application/json" };
const packed = new Map(); // compressed copies of static files, made once
const MAX_BODY = 12 * 1024 * 1024;

const send = (res, status, body, type = "application/json", headers = {}) => {
  res.writeHead(status, { "content-type": type, ...headers });
  res.end(type === "application/json" ? JSON.stringify(body) : body);
};

// Static files: fonts have versioned names so they never change; everything
// else is revalidated quickly so edits show up within minutes.
// Requests that carry ?v=<content hash> (style.css, maker.js, curriculum.mjs) can also be kept forever.
const cacheFor = (file, versioned) => versioned || /[\\/]fonts[\\/]/.test(file) ? "public, max-age=31536000, immutable"
  : /\.html$/.test(file) ? "public, max-age=60, stale-while-revalidate=600" : "public, max-age=300, stale-while-revalidate=86400";

http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  const route = { "/api/study": study, "/api/class": klass }[url.pathname];
  if (route) {
    const ip = String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",")[0].trim();
    let body = null;
    if (req.method === "POST") {
      let size = 0; const chunks = [];
      for await (const c of req) { size += c.length; if (size > MAX_BODY) return send(res, 413, { code: "too_large" }); chunks.push(c); }
      try { body = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { return send(res, 400, { code: "bad_request" }); }
    }
    const [status, json, events] = await route({ method: req.method, ip, query: url.searchParams, body });
    if (!events) return send(res, status, json);
    res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache, no-transform", "x-accel-buffering": "no" });
    const abort = () => events.return?.();
    res.on("close", abort);
    try { for await (const ev of events) res.write(sse(ev)); } catch {}
    return res.end();
  }
  const file = path.join(PUBLIC, path.normalize(url.pathname === "/" ? "/index.html" : url.pathname));
  if (!file.startsWith(PUBLIC)) return send(res, 404, "Not found", "text/plain");
  try {
    const type = TYPES[path.extname(file)] || "application/octet-stream";
    let data = await readFile(file);
    const headers = { "cache-control": cacheFor(file, url.searchParams.has("v") && !/\.html$/.test(file)), vary: "accept-encoding" };
    const accept = String(req.headers["accept-encoding"] || "");
    const enc = /^(text\/|image\/svg|application\/json)/.test(type) && data.length > 1024 ? (/\bbr\b/.test(accept) ? "br" : /\bgzip\b/.test(accept) ? "gzip" : null) : null;
    if (enc) {
      const k = enc + ":" + file + ":" + data.length;
      data = packed.get(k) || (packed.set(k, enc === "br" ? zlib.brotliCompressSync(data) : zlib.gzipSync(data)), packed.get(k));
      headers["content-encoding"] = enc;
    }
    send(res, 200, data, type, headers);
  }
  catch { send(res, 404, "Not found", "text/plain"); }
}).listen(process.env.PORT || 3000, () => console.log(`Hoot on http://localhost:${process.env.PORT || 3000}` + (persistent ? "" : " (classes kept in memory only)")));
