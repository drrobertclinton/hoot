// Adapts a route from lib/routes.mjs to a Vercel Node function.
import { sse } from "./routes.mjs";

export const vercel = route => async (req, res) => {
  const ip = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || "unknown";
  const query = new URL(req.url, "http://x").searchParams;
  const [status, json, events] = await route({ method: req.method, ip, query, body: req.body });
  if (!events) return res.status(status).json(json);
  res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache, no-transform", "x-accel-buffering": "no" });
  for await (const ev of events) res.write(sse(ev));
  res.end();
};
