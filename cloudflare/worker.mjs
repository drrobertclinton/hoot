// Cloudflare Worker entry: serves public/ (bundled in as text) and the two API
// routes from lib/routes.mjs. Build with `node cloudflare/build.mjs`, then
// upload dist/worker.js with the nodejs_compat flag and an ANTHROPIC_API_KEY secret.
import { study, klass, sse } from "../lib/routes.mjs";
import { callClaude } from "../lib/study.mjs";
import index from "../public/index.html";
import tutor from "../public/tutor.html";
import teacher from "../public/teacher.html";
import privacy from "../public/privacy.html";
import style from "../public/style.css";
import maker from "../public/maker.js.raw";
import curriculum from "../public/curriculum.mjs.raw";
import font0 from "../public/fonts/atkinson-hyperlegible-400-latin.32010990.woff2";
import font1 from "../public/fonts/atkinson-hyperlegible-700-latin.05dadf00.woff2";
import font2 from "../public/fonts/atkinson-hyperlegible-italic-400-latin.28700b8a.woff2";
import font3 from "../public/fonts/bricolage-grotesque-600-800-latin.11f6ab2d.woff2";
import font4 from "../public/fonts/inter-400-700-greek.c68aff86.woff2";
import font5 from "../public/fonts/inter-400-700-latin.f11d729b.woff2";

const FILES = {
  "/": [index, "text/html; charset=utf-8"],
  "/index.html": [index, "text/html; charset=utf-8"],
  "/tutor.html": [tutor, "text/html; charset=utf-8"],
  "/teacher.html": [teacher, "text/html; charset=utf-8"],
  "/privacy.html": [privacy, "text/html; charset=utf-8"],
  "/style.css": [style, "text/css; charset=utf-8"],
  "/maker.js": [maker, "text/javascript; charset=utf-8"],
  "/curriculum.mjs": [curriculum, "text/javascript; charset=utf-8"],
  "/fonts/atkinson-hyperlegible-400-latin.32010990.woff2": [font0, "font/woff2"],
  "/fonts/atkinson-hyperlegible-700-latin.05dadf00.woff2": [font1, "font/woff2"],
  "/fonts/atkinson-hyperlegible-italic-400-latin.28700b8a.woff2": [font2, "font/woff2"],
  "/fonts/bricolage-grotesque-600-800-latin.11f6ab2d.woff2": [font3, "font/woff2"],
  "/fonts/inter-400-700-greek.c68aff86.woff2": [font4, "font/woff2"],
  "/fonts/inter-400-700-latin.f11d729b.woff2": [font5, "font/woff2"],
};
const MAX_BODY = 12 * 1024 * 1024;
// Pages on these sites (for example the tutor on vilasi.co) may call the API from the browser.
const ALLOWED = ["https://vilasi.co", "https://www.vilasi.co", "capacitor://localhost", "ionic://localhost", "https://localhost", "http://localhost"];
let cors = {};
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...cors } });

export default {
  async fetch(req, env) {
    // Secrets reach the shared code through process.env.
    for (const k of ["ANTHROPIC_API_KEY", "STUDY_MODEL", "KV_REST_API_URL", "KV_REST_API_TOKEN", "UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN", "TUTOR_MODEL", "TUTOR_REQUESTS_PER_HOUR", "STUDY_REQUESTS_PER_HOUR"])
      if (env[k] && !process.env[k]) process.env[k] = env[k];
    const url = new URL(req.url);
    const origin = req.headers.get("origin");
    const extra = String(env.ALLOWED_ORIGINS || "").split(",").map(x => x.trim()).filter(Boolean);
    cors = origin && [...ALLOWED, ...extra].includes(origin)
      ? { "access-control-allow-origin": origin, "access-control-allow-methods": "GET, POST, OPTIONS", "access-control-allow-headers": "content-type", "vary": "origin" } : {};
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (url.pathname === "/selftest") {
      try { return json(200, { ok: true, model: process.env.STUDY_MODEL || "claude-opus-5-5", tutorModel: process.env.TUTOR_MODEL || "claude-sonnet-5-5", reply: (await callClaude("Reply with just: ok", { maxTokens: 20 })).trim() }); }
      catch (e) { return json(502, { ok: false, code: e.code || "upstream_error" }); }
    }
    const route = { "/api/study": study, "/api/class": klass }[url.pathname];
    if (route) {
      const ip = req.headers.get("cf-connecting-ip") || "unknown";
      let body = null;
      if (req.method === "POST") {
        if (Number(req.headers.get("content-length") || 0) > MAX_BODY) return json(413, { code: "too_large" });
        try { body = await req.json(); } catch { return json(400, { code: "bad_request" }); }
      }
      const [status, out, events] = await route({ method: req.method, ip, query: url.searchParams, body });
      if (!events) return json(status, out);
      // Streamed tutor reply: send each piece as soon as Claude writes it.
      const it = events[Symbol.asyncIterator](), enc = new TextEncoder();
      return new Response(new ReadableStream({
        async pull(ctl) { const { value, done } = await it.next(); if (done) ctl.close(); else ctl.enqueue(enc.encode(sse(value))); },
        cancel() { return it.return?.(); },
      }), { headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache, no-transform", ...cors } });
    }
    if (url.pathname === "/health") return json(200, { ok: true, app: "my-own-tutor", version: 5, key: !!process.env.ANTHROPIC_API_KEY });
    const f = FILES[url.pathname];
    if (!f) return new Response("Not found", { status: 404, headers: { "content-type": "text/plain" } });
    // Fonts have content-hashed names, so they can be kept forever; pages and
    // scripts are checked again within minutes so edits show up quickly.
    const cache = url.pathname.startsWith("/fonts/") || (url.searchParams.has("v") && !f[1].startsWith("text/html")) ? "public, max-age=31536000, immutable"
      : f[1].startsWith("text/html") ? "public, max-age=60, stale-while-revalidate=600" : "public, max-age=300, stale-while-revalidate=86400";
    return new Response(f[0], { headers: { "content-type": f[1], "cache-control": cache } });
  },
};
