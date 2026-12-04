// FitCheck Worker.
//
//   POST /submit                 { token, day, steps }   <- the iPhone Shortcut
//   GET  /api/steps?from=YYYY-MM-DD&to=YYYY-MM-DD         <- the webpage
//   POST /admin/members          { name }  -> { name, token }   (Bearer ADMIN_SECRET)
//   GET  /admin/members                                          (Bearer ADMIN_SECRET)
//   DELETE /admin/members/:token                                 (Bearer ADMIN_SECRET)
//
// Everything else is served from web/ by the assets binding.

const MAX_STEPS = 200000;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;

    if (request.method === "OPTIONS") return cors(new Response(null, { status: 204 }));

    try {
      if (path === "/submit" && request.method === "POST") return await submit(request, env);
      if (path === "/api/steps" && request.method === "GET") return await listSteps(url, env);
      if (path.startsWith("/admin/")) return await admin(request, env, path);
      return json({ error: "not found" }, 404);
    } catch (err) {
      console.error(err);
      return json({ error: err.message || "server error" }, 500);
    }
  },
};

// ---- write path -----------------------------------------------------------

async function submit(request, env) {
  const body = await request.json().catch(() => null);
  if (!body) return json({ error: "body must be JSON" }, 400);

  const token = String(body.token ?? "").trim();
  const day = String(body.day ?? "").trim();
  const steps = Math.round(Number(body.steps));

  if (!token) return json({ error: "token is required" }, 400);
  if (!DAY_RE.test(day)) return json({ error: "day must be YYYY-MM-DD" }, 400);
  if (!Number.isFinite(steps) || steps < 0 || steps > MAX_STEPS) {
    return json({ error: `steps must be a number between 0 and ${MAX_STEPS}` }, 400);
  }

  const member = await env.DB.prepare("select id, name from members where token = ?")
    .bind(token)
    .first();
  if (!member) return json({ error: "unknown token" }, 401);

  const now = new Date().toISOString();
  await env.DB.prepare(
    `insert into daily_steps (member_id, day, steps, updated_at)
     values (?1, ?2, ?3, ?4)
     on conflict (member_id, day) do update
       set steps = excluded.steps, updated_at = excluded.updated_at`
  )
    .bind(member.id, day, steps, now)
    .run();

  return json({ ok: true, name: member.name, day, steps });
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
