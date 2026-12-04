(function () {
  const cfg = window.FITCHECK || {};
  const DEMO = cfg.demo === true;
  const API = (cfg.apiBase || "").replace(/\/$/, "");
  const GOAL = Number(cfg.dailyGoal) || 10000;
  const DAYS = 7;
  const REFRESH_MS = 5 * 60 * 1000;
  let settled = false; // true after the first render, so refreshes don't replay the entrance

  const $ = (id) => document.getElementById(id);
  const pad = (n) => String(n).padStart(2, "0");
  const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const fmt = (n) => Number(n).toLocaleString();

  function dayOffset(n) {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() + n);
    return d;
  }

  function ago(iso) {
    if (!iso) return "";
    const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
    if (mins < 1) return "just now";
    if (mins < 60) return `${mins} min ago`;
    const h = Math.round(mins / 60);
    if (h < 24) return `${h} h ago`;
    return `${Math.round(h / 24)} d ago`;
  }

  // ---- data -------------------------------------------------------------

  async function fetchRows() {
    if (DEMO) return demoRows();
    const from = ymd(dayOffset(-(DAYS - 1)));
    const res = await fetch(`${API}/api/steps?from=${from}`, { cache: "no-store" });
    if (!res.ok) throw new Error(`API ${res.status}: ${await res.text()}`);
    return res.json();
  }

  function demoRows() {
    const people = ["Ola", "Sam", "Priya", "Jordan", "Mei"];
    const rows = [];
    let seed = 7;
    const rnd = () => (seed = (seed * 9301 + 49297) % 233280) / 233280;
    for (let i = 0; i < DAYS; i++) {
      const day = ymd(dayOffset(-i));
      people.forEach((name, p) => {
        if (i === 0 && p === 4) return; // Mei hasn't logged today yet
        if (i === 3 && p === 1) return; // Sam missed a day
        const base = [9800, 12400, 6100, 14200, 8300][p];
        const steps = Math.round(base * (0.6 + rnd() * 0.8) * (i === 0 ? 0.7 : 1));
        rows.push({
          name,
          day,
          steps,
          updated_at: new Date(Date.now() - (i * 24 * 60 + Math.round(rnd() * 300)) * 60000).toISOString(),
        });
      });
    }
    return rows;
  }

  // ---- render -----------------------------------------------------------

  function renderToday(rows) {
    const today = ymd(dayOffset(0));
    const list = rows.filter((r) => r.day === today).sort((a, b) => b.steps - a.steps);
    const ol = $("today");
    ol.innerHTML = "";
    $("today-empty").hidden = list.length > 0;
    $("goal-hint").textContent = `Goal ${fmt(GOAL)}`;

    // Leave room past the line so the finish never sits on the right edge.
    const top = list.length ? list[0].steps : 0;
    const scale = Math.max(GOAL * 1.15, top * 1.05);
    const goalPct = ((GOAL / scale) * 100).toFixed(2);

    list.forEach((r, i) => {
      const li = document.createElement("li");
      li.className = "lane" + (r.steps >= GOAL ? " crossed" : "");
      const w = Math.min(1, r.steps / scale).toFixed(4);
      li.innerHTML = `
        <span class="rank">${i + 1}</span>
        <span class="name">${esc(r.name)}<small>${ago(r.updated_at)}</small></span>
        <span class="steps">${fmt(r.steps)}</span>
        <span class="track-wrap" style="--goal:${goalPct}%">
          <span class="track"><i class="fill" style="--w:${settled ? w : 0}"></i></span>
          <i class="finish" aria-hidden="true"></i>
        </span>`;
      ol.appendChild(li);
      if (!settled) {
        const fill = li.querySelector(".fill");
        requestAnimationFrame(() => requestAnimationFrame(() => fill.style.setProperty("--w", w)));
      }
    });
  }

  function renderWeek(rows) {
    const days = [];
    for (let i = DAYS - 1; i >= 0; i--) days.push(ymd(dayOffset(-i)));
    const today = days[days.length - 1];

    const byPerson = new Map();
    rows.forEach((r) => {
      if (!byPerson.has(r.name)) byPerson.set(r.name, { total: 0, days: {} });
      const p = byPerson.get(r.name);
      p.days[r.day] = r.steps;
      p.total += r.steps;
    });

    $("week-empty").hidden = byPerson.size > 0;
    $("week").hidden = byPerson.size === 0;

    const head = $("week-head");
    head.innerHTML = `<th>Name</th>` +
      days.map((d) => {
        const dt = new Date(d + "T00:00:00");
        const label = dt.toLocaleDateString(undefined, { weekday: "short" });
        return `<th class="${d === today ? "today" : ""}" title="${d}">${label}</th>`;
      }).join("") +
      `<th>Total</th>`;

    const body = $("week-body");
    body.innerHTML = "";
    [...byPerson.entries()]
      .sort((a, b) => b[1].total - a[1].total)
      .forEach(([name, p]) => {
        const tr = document.createElement("tr");
        tr.innerHTML = `<td>${esc(name)}</td>` +
          days.map((d) => {
            const v = p.days[d];
            const cls = [d === today ? "today" : "", v == null ? "none" : v >= GOAL ? "hit" : ""].join(" ").trim();
            return `<td class="${cls}">${v == null ? "·" : fmt(v)}</td>`;
          }).join("") +
          `<td>${fmt(p.total)}</td>`;
        body.appendChild(tr);
      });
  }

  function esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  // ---- main -------------------------------------------------------------

  async function refresh() {
    try {
      const rows = await fetchRows();
      renderToday(rows);
      renderWeek(rows);
      $("status").textContent = `Updated ${new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
      if (!settled) {
        settled = true;
        setTimeout(() => document.body.classList.add("settled"), 600);
      }
    } catch (err) {
      console.error(err);
      $("status").textContent = "Couldn't load steps, see the console";
    }
  }

  document.title = cfg.title || "FitCheck";
  $("title").textContent = cfg.title || "FitCheck";
  $("subtitle").textContent = new Date().toLocaleDateString(undefined, {
    weekday: "long", month: "long", day: "numeric",
  });
  $("demo-note").hidden = !DEMO;

  refresh();
  setInterval(refresh, REFRESH_MS);
})();
