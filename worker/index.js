// FitCheck Worker.
//
//   GET  /api/config                                      <- the Shortcut: { startDate }
//   POST /submit                 { token, data: "YYYY-MM-DD,steps\n..." }   <- the Shortcut
//                                (also { token, days: { "YYYY-MM-DD": steps } } and the older
//                                 { token, day, steps })
//   GET  /api/steps?from=YYYY-MM-DD&to=YYYY-MM-DD         <- the webpage
//   GET  /api/version                                     <- the webpage: { v } = newest updated_at
//   GET  /live   (WebSocket)                              <- the webpage: pushed on every submit
//   POST /admin/members          { name }  -> { name, token }   (Bearer ADMIN_SECRET)
//   GET  /admin/members                                          (Bearer ADMIN_SECRET)
//   DELETE /admin/members/:token                                 (Bearer ADMIN_SECRET)
//
// Everything else is served from web/ by the assets binding.

const MAX_STEPS = 200000;
const MAX_DAYS = 800;              // one request; about two years of history
const DEFAULT_HISTORY_DAYS = 60;   // used when START_DATE isn't set
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;

    if (request.method === "OPTIONS") return cors(new Response(null, { status: 204 }));

    try {
      if (path === "/submit" && request.method === "POST") return await submit(request, env, ctx);
      if (path === "/api/steps" && request.method === "GET") return await listSteps(url, env);
      if (path === "/api/version" && request.method === "GET") return await version(env);
      if (path === "/api/config" && request.method === "GET") return config(env);
      if (path === "/live") return live(request, env);
      if (path.startsWith("/admin/")) return await admin(request, env, path);
      return json({ error: "not found" }, 404);
    } catch (err) {
      console.error(err);
      return json({ error: err.message || "server error" }, 500);
    }
  },
};

// ---- write path -----------------------------------------------------------

// Three body shapes are accepted (data wins if several are present):
//   { token, data: "2026-12-01,8123\n2026-12-02,10456" }               <- current Shortcut:
//       one line per day since its start date (see parseDataLines)
//   { token, days: { "2026-12-01": 8123, "2026-12-02": 10456, ... } }  <- same, as a JSON object
//   { token, day, steps }                                               <- older Shortcut: one day
//
// Each day is checked on its own. Days before the start date are skipped.
// A 0 never replaces a count already stored (a Health read while the phone is
// locked can come back empty); any other value replaces it, because Health can
// legitimately revise a past day down once Apple Watch steps sync and de-duplicate.
async function submit(request, env, ctx) {
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") return json({ error: "body must be JSON" }, 400);

  const token = String(body.token ?? "").trim();
  if (!token) return json({ error: "token is required" }, 400);

  let entries;
  let malformed = 0;
  if (body.data != null) {
    ({ entries, malformed } = parseDataLines(body.data));
  } else if (body.days != null) {
    if (typeof body.days !== "object" || Array.isArray(body.days)) {
      return json({ error: "days must be an object of YYYY-MM-DD: steps" }, 400);
    }
    entries = Object.entries(body.days);
  } else if (body.day != null) {
    entries = [[body.day, body.steps]];
  } else {
    return json({ error: "send days, or day and steps" }, 400);
  }
  if (entries.length > MAX_DAYS) return json({ error: `at most ${MAX_DAYS} days per request` }, 400);

  const start = startDate(env);
  const latest = addDays(todayUTC(), 1); // phones east of UTC are already on tomorrow
  const rows = [];
  const skipped = [];
  const empty = [];
  for (const [rawDay, rawSteps] of entries) {
    const day = String(rawDay).trim();
    if (!isRealDay(day)) return json({ error: `"${day}" is not a YYYY-MM-DD date` }, 400);
    if (day > latest) return json({ error: `${day} is in the future` }, 400);
    const steps = parseSteps(rawSteps);
    if (steps === EMPTY) { empty.push(day); continue; }
    if (steps == null) {
      return json({ error: `steps for ${day} must be a whole number between 0 and ${MAX_STEPS}` }, 400);
    }
    if (day < start) { skipped.push(day); continue; }
    rows.push([day, steps]);
  }

  const member = await env.DB.prepare("select id, name from members where token = ?")
    .bind(token)
    .first();
  if (!member) return json({ error: "unknown token" }, 401);

  const now = new Date().toISOString();
  const upsert = env.DB.prepare(
    `insert into daily_steps (member_id, day, steps, updated_at)
     values (?1, ?2, ?3, ?4)
     on conflict (member_id, day) do update
       set steps = case when excluded.steps = 0 and daily_steps.steps > 0
                        then daily_steps.steps else excluded.steps end,
           updated_at = excluded.updated_at`
  );
  if (rows.length) await env.DB.batch(rows.map(([day, steps]) => upsert.bind(member.id, day, steps, now)));

  // Tell every open page, after the response is on its way.
  if (rows.length && env.LIVE) {
    const push = pushLive(env, { name: member.name, rows: Object.fromEntries(rows), updated_at: now });
    ctx ? ctx.waitUntil(push) : await push;
  }

  return json({
    ok: true,
    name: member.name,
    saved: rows.length,
    skipped_before_start: skipped.length,
    skipped_empty: empty.length,
    skipped_malformed: malformed,
    received: Object.fromEntries(rows),
  });
}

// `data` from the current Shortcut: one "YYYY-MM-DD,steps" line per day,
// e.g. "2026-12-02,7922\n2026-12-03,7496". Lines are split on any whitespace,
// so a Combine Text set to spaces works too. A line that isn't exactly a date,
// a comma and a count is skipped and counted, never guessed at, so a stray
// line can't put a number on the wrong day. An empty string (Health returned
// nothing) gives no entries.
const DATA_LINE_RE = /^(\d{4}-\d{2}-\d{2}),(\d+(?:\.\d+)?)$/;
function parseDataLines(data) {
  const entries = [];
  let malformed = 0;
  for (const line of String(data).split(/\s+/)) {
    if (!line) continue;
    const m = DATA_LINE_RE.exec(line);
    if (m) entries.push([m[1], m[2]]);
    else malformed++;
  }
  return { entries, malformed };
}

// The live Shortcut sends steps as Text, so strings are the normal case.
//   ""                  -> EMPTY: Health returned nothing (phone locked, or no
//                          steps yet today). Skipped, never stored as 0.
//   "8123", 8123        -> 8123
//   "10456.0000001"     -> 10456 (float noise from Health sums)
//   "12,345", "12.345"  -> rejected: thousands separators. A European-locale
//                          phone writes twelve thousand as "12.345", which
//                          Number() would read as 12.
const EMPTY = Symbol("empty");
function parseSteps(v) {
  if (v == null) return EMPTY;
  if (typeof v === "string") {
    v = v.trim();
    if (v === "") return EMPTY;
    if (!/^\d+(\.\d+)?$/.test(v) || /^\d{1,3}(\.\d{3})+$/.test(v)) return null;
  }
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  const r = Math.round(n);
  if (Math.abs(n - r) > 0.01 || r < 0 || r > MAX_STEPS) return null;
  return r;
}

function isRealDay(s) {
  if (!DAY_RE.test(s)) return false;
  const d = new Date(s + "T00:00:00Z");
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

function todayUTC() {
  return new Date().toISOString().slice(0, 10);
}

function addDays(day, n) {
  const d = new Date(day + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// The first day that counts. Set START_DATE in wrangler.jsonc; without it,
// the last DEFAULT_HISTORY_DAYS days are accepted.
function startDate(env) {
  const s = String(env.START_DATE || "").trim();
  return isRealDay(s) ? s : addDays(todayUTC(), -(DEFAULT_HISTORY_DAYS - 1));
}

// ---- config (read by the Shortcut) ------------------------------------------

function config(env) {
  return json({ startDate: startDate(env) }, 200, { "Cache-Control": "no-store" });
}

// ---- read path ------------------------------------------------------------

async function listSteps(url, env) {
  let from = url.searchParams.get("from") || "";
  if (!DAY_RE.test(from)) {
    const d = new Date();
    d.setUTCDate(d.getUTCDate() - 6);
    from = d.toISOString().slice(0, 10);
  }
  let to = url.searchParams.get("to") || "";
  if (!DAY_RE.test(to)) to = "9999-12-31";

  const { results } = await env.DB.prepare(
    `select m.name, d.day, d.steps, d.updated_at
       from daily_steps d
       join members m on m.id = d.member_id
      where d.day >= ?1 and d.day <= ?2
      order by d.day desc, d.steps desc`
  )
    .bind(from, to)
    .all();

  return json(results, 200, { "Cache-Control": "no-store" });
}

// The newest updated_at, so a page without a socket can poll something tiny.
async function version(env) {
  const row = await env.DB.prepare("select max(updated_at) as v from daily_steps").first();
  return json({ v: row?.v || null }, 200, { "Cache-Control": "no-store" });
}

// ---- live push ---------------------------------------------------------------
//
// One Durable Object, "board", holds a WebSocket to every open page. /submit
// posts each saved batch to it and it fans the batch out. Sockets hibernate
// between messages, so idle pages cost nothing.

function boardStub(env) {
  return env.LIVE.get(env.LIVE.idFromName("board"));
}

function live(request, env) {
  if (!env.LIVE) return json({ error: "live updates are not configured" }, 503);
  if (request.headers.get("Upgrade") !== "websocket") return json({ error: "expected a WebSocket" }, 426);
  return boardStub(env).fetch(request);
}

async function pushLive(env, payload) {
  try {
    await boardStub(env).fetch("https://live/notify", { method: "POST", body: JSON.stringify(payload) });
  } catch (err) {
    console.error("live push failed", err);
  }
}

export class Live {
  constructor(state) {
    this.state = state;
    // Answer the page's keepalive without waking up.
    this.state.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/notify" && request.method === "POST") {
      const msg = await request.text();
      let sent = 0;
      for (const ws of this.state.getWebSockets()) {
        try { ws.send(msg); sent++; } catch (_) { /* closing */ }
      }
      return new Response(JSON.stringify({ sent }), { headers: { "Content-Type": "application/json" } });
    }
    if (request.headers.get("Upgrade") === "websocket") {
      const pair = new WebSocketPair();
      this.state.acceptWebSocket(pair[1]);
      return new Response(null, { status: 101, webSocket: pair[0] });
    }
    return new Response("not found", { status: 404 });
  }

  webSocketMessage() { /* pages only send "ping", answered above */ }
  webSocketClose(ws) { try { ws.close(); } catch (_) { /* already closed */ } }
  webSocketError(ws) { try { ws.close(); } catch (_) { /* already closed */ } }
}

// ---- admin ----------------------------------------------------------------

async function admin(request, env, path) {
  const secret = (env.ADMIN_SECRET || "").trim();
  if (!secret) {
    return json({ error: "ADMIN_SECRET is not set. Run: npx wrangler secret put ADMIN_SECRET" }, 503);
  }
  const auth = (request.headers.get("Authorization") || "").trim();
  if (auth !== `Bearer ${secret}`) return json({ error: "unauthorized" }, 401);

  if (path === "/admin/members" && request.method === "GET") {
    const { results } = await env.DB.prepare(
      `select m.name, m.token, m.created_at,
              (select max(day) from daily_steps where member_id = m.id) as last_day
         from members m order by m.name`
    ).all();
    return json(results);
  }

  if (path === "/admin/members" && request.method === "POST") {
    const body = await request.json().catch(() => ({}));
    const name = String(body.name ?? "").trim();
    if (!name) return json({ error: "name is required" }, 400);
    const token = crypto.randomUUID();
    await env.DB.prepare("insert into members (name, token) values (?1, ?2)").bind(name, token).run();
    return json({ name, token }, 201);
  }

  const del = path.match(/^\/admin\/members\/([^/]+)$/);
  if (del && request.method === "DELETE") {
    const token = decodeURIComponent(del[1]);
    const member = await env.DB.prepare("select id from members where token = ?").bind(token).first();
    if (!member) return json({ error: "unknown token" }, 404);
    await env.DB.batch([
      env.DB.prepare("delete from daily_steps where member_id = ?").bind(member.id),
      env.DB.prepare("delete from members where id = ?").bind(member.id),
    ]);
    return json({ ok: true });
  }

  return json({ error: "not found" }, 404);
}

// ---- helpers --------------------------------------------------------------

function json(data, status = 200, extra = {}) {
  return cors(
    new Response(JSON.stringify(data), {
      status,
      headers: { "Content-Type": "application/json; charset=utf-8", ...extra },
    })
  );
}

function cors(res) {
  res.headers.set("Access-Control-Allow-Origin", "*");
  res.headers.set("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
  res.headers.set("Access-Control-Allow-Headers", "Content-Type, Authorization");
  return res;
}
