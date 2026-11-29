// The two API endpoints, written once and shared by the Vercel functions in
// api/ and by server.mjs. Each takes {method, ip, query, body} and returns
// [status, json].
import { runJob, allow, StudyError } from "./study.mjs";
import { getClass, classAction } from "./classes.mjs";
import { tutorTurn, tutorStream, masteryCheck, diagnose, weakSpots } from "./tutor.mjs";

const TUTOR = { tutor: tutorTurn, mastery: masteryCheck, diagnose, weakspots: weakSpots };

async function guard(fn) {
  try { return [200, { data: await fn() }]; }
  catch (e) {
    if (e instanceof StudyError) return [e.status, { code: e.code }];
    console.error(e);
    return [500, { code: "upstream_error" }];
  }
}

// Server-sent events: each event is one `data: {...}` line pair.
//   {t:"delta", text}  a piece of the tutor's reply
//   {t:"done", say}    the full reply (always sent last on success)
//   {t:"error", code}  something failed after the stream started
export const sse = obj => `data: ${JSON.stringify(obj)}\n\n`;

async function* tutorEvents(pieces) {
  let say = "";
  try {
    for await (const text of pieces) { say += text; yield { t: "delta", text }; }
    yield { t: "done", say: say.trim() };
  } catch (e) {
    if (!(e instanceof StudyError)) console.error(e);
    yield { t: "error", code: e instanceof StudyError ? e.code : "upstream_error" };
  }
}

// Returns [status, json] or, for a streamed tutor turn, [200, null, events]
// where events is an async iterable of objects for sse().
export async function study({ method, ip, body }) {
  if (method !== "POST") return [405, { code: "method_not_allowed" }];
  const tutor = body && TUTOR[body.kind];
  if (tutor) {
    if (!await allow("tutor:" + ip, Number(process.env.TUTOR_REQUESTS_PER_HOUR) || 300)) return [429, { code: "rate_limited" }];
    if (body.stream === true && body.kind === "tutor") {
      try { return [200, null, tutorEvents(await tutorStream(body))]; }
      catch (e) {
        if (e instanceof StudyError) return [e.status, { code: e.code }];
        console.error(e); return [500, { code: "upstream_error" }];
      }
    }
    return guard(() => tutor(body));
  }
  if (!await allow("study:" + ip)) return [429, { code: "rate_limited" }];
  return guard(() => runJob(body));
}

export async function klass({ method, ip, query, body }) {
  if (method === "GET") {
    if (!await allow("read:" + ip, 600)) return [429, { code: "rate_limited" }];
    return guard(() => getClass(query.get("code")));
  }
  if (method !== "POST") return [405, { code: "method_not_allowed" }];
  const creating = body && body.action === "create";
  if (!await allow((creating ? "create:" : "teach:") + ip, creating ? 10 : 300)) return [429, { code: "rate_limited" }];
  return guard(() => classAction(body));
}
