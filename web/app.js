(function () {
  const cfg = window.FITCHECK || {};
  const DEMO = cfg.demo === true;
  const API = (cfg.apiBase || "").replace(/\/$/, "");
  const GOAL = Number(cfg.dailyGoal) || 10000;
  const CHART_DAYS = 14;
  const WEEK_DAYS = 7;
  const REFRESH_MS = 5 * 60 * 1000;
  const STORE_KEY = "fitcheck.selected";

  const $ = (id) => document.getElementById(id);
  const pad = (n) => String(n).padStart(2, "0");
  const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const fmt = (n) => Math.round(Number(n)).toLocaleString();
  const parse = (s) => new Date(s + "T00:00:00");

  function dayOffset(n) {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() + n);
    return d;
  }

  function lastNDays(n) {
    const out = [];
    for (let i = n - 1; i >= 0; i--) out.push(ymd(dayOffset(-i)));
    return out;
  }

  function monthDays() {
    const today = dayOffset(0);
    const out = [];
    for (let d = 1; d <= today.getDate(); d++) {
      out.push(ymd(new Date(today.getFullYear(), today.getMonth(), d)));
    }
    return out;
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

  function esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function shortDate(d) {
    return parse(d).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  }

  function weekday(d) {
    return parse(d).toLocaleDateString(undefined, { weekday: "short" });
  }

  // ---- state --------------------------------------------------------------

  let people = new Map(); // name -> { days: Map(day -> steps), updated, lastDay }
  let names = [];
  let range = "today";
  let selected = null;
  let settled = false;
  let hoverDay = null;
  let chartDays = [];

  try { selected = localStorage.getItem(STORE_KEY) || null; } catch (_) { /* private mode */ }

  // ---- data ---------------------------------------------------------------

  function fetchFrom() {
    const monthStart = new Date(dayOffset(0));
    monthStart.setDate(1);
    const chartStart = dayOffset(-(CHART_DAYS - 1));
    return ymd(monthStart < chartStart ? monthStart : chartStart);
  }

  async function fetchRows() {
    if (DEMO) return demoRows();
    const res = await fetch(`${API}/api/steps?from=${fetchFrom()}`, { cache: "no-store" });
    if (!res.ok) throw new Error(`API ${res.status}: ${await res.text()}`);
    return res.json();
  }

  function index(rows) {
    people = new Map();
    rows.forEach((r) => {
      if (!people.has(r.name)) people.set(r.name, { days: new Map(), updated: null, lastDay: null });
      const p = people.get(r.name);
      p.days.set(r.day, r.steps);
      if (!p.updated || r.updated_at > p.updated) p.updated = r.updated_at;
      if (!p.lastDay || r.day > p.lastDay) p.lastDay = r.day;
    });
    names = [...people.keys()].sort((a, b) => a.localeCompare(b));
    if (selected && !people.has(selected)) selected = null;
  }

  function demoRows() {
    const who = ["Seni", "Yinka", "KT", "Priya", "Jordan"];
    const base = [9800, 12400, 6100, 14200, 8300];
    const rows = [];
    let seed = 11;
    const rnd = () => (seed = (seed * 9301 + 49297) % 233280) / 233280;
    const from = parse(fetchFrom());
    const n = Math.round((dayOffset(0) - from) / 86400000) + 1;
    for (let i = 0; i < n; i++) {
      const day = ymd(dayOffset(-i));
      who.forEach((name, p) => {
        if (i === 0 && p === 4) return;
        if (i === 3 && p === 1) return;
        if (i === 9 && p === 2) return;
        const steps = Math.round(base[p] * (0.55 + rnd() * 0.9) * (i === 0 ? 0.65 : 1));
        rows.push({
          name, day, steps,
          updated_at: new Date(Date.now() - (i * 24 * 60 + Math.round(rnd() * 240)) * 60000).toISOString(),
        });
      });
    }
    return rows;
  }

  // ---- derived ------------------------------------------------------------

  const stepsOn = (p, day) => p.days.get(day);
  const sumOver = (p, days) => days.reduce((s, d) => s + (stepsOn(p, d) || 0), 0);
  const loggedOver = (p, days) => days.filter((d) => stepsOn(p, d) != null).length;
  const atGoalOver = (p, days) => days.filter((d) => (stepsOn(p, d) || 0) >= GOAL).length;

  // Consecutive days at goal, counting back from today, or from yesterday if today isn't there yet.
  function streak(p) {
    let i = (stepsOn(p, ymd(dayOffset(0))) || 0) >= GOAL ? 0 : 1;
    let n = 0;
    for (; i < 400; i++) {
      const v = stepsOn(p, ymd(dayOffset(-i)));
      if (v == null || v < GOAL) break;
      n++;
    }
    return n;
  }

  function bestDay(p, days) {
    let best = null;
    days.forEach((d) => {
      const v = stepsOn(p, d);
      if (v != null && (!best || v > best.steps)) best = { day: d, steps: v };
    });
    return best;
  }

  function rangeDays() {
    if (range === "week") return lastNDays(WEEK_DAYS);
    if (range === "month") return monthDays();
    return [ymd(dayOffset(0))];
  }

  // ---- render: summary ----------------------------------------------------

  function renderStats() {
    const today = ymd(dayOffset(0));
    const yesterday = ymd(dayOffset(-1));
    let total = 0, totalY = 0, crossed = 0, present = 0;
    names.forEach((n) => {
      const p = people.get(n);
      const v = stepsOn(p, today);
      if (v != null) { present++; total += v; if (v >= GOAL) crossed++; }
      totalY += stepsOn(p, yesterday) || 0;
    });

    $("stat-total").textContent = fmt(total);
    $("stat-total-sub").textContent = totalY ? `yesterday ${fmt(totalY)}` : "no data yesterday";

    $("stat-goal").textContent = present ? `${crossed} of ${present}` : "0";
    $("stat-goal-sub").textContent = `past ${fmt(GOAL)} today`;

    let leader = null;
    names.forEach((n) => {
      const s = streak(people.get(n));
      if (s > 0 && (!leader || s > leader.n)) leader = { name: n, n: s };
    });
    $("stat-streak").textContent = leader ? `${leader.n} ${leader.n === 1 ? "day" : "days"}` : "0";
    $("stat-streak-sub").textContent = leader ? `${leader.name}, days at goal in a row` : "nobody on a run yet";
  }

  // ---- render: lanes ------------------------------------------------------

  function renderLanes() {
    const days = rangeDays();
    const goal = GOAL * days.length;
    const list = names
      .map((n) => {
        const p = people.get(n);
        return { name: n, value: sumOver(p, days), logged: loggedOver(p, days), atGoal: atGoalOver(p, days), updated: p.updated };
      })
      .filter((r) => r.logged > 0)
      .sort((a, b) => b.value - a.value);

    const ol = $("lanes");
    ol.innerHTML = "";
    const empty = $("lanes-empty");
    empty.hidden = list.length > 0;
    $("lanes-empty-title").textContent =
      range === "today" ? "Nothing logged yet today" : range === "week" ? "Nothing logged this week" : "Nothing logged this month";

    $("goal-hint").textContent = `Goal ${fmt(goal)}`;
    $("goal-hint").title = days.length > 1 ? `${fmt(GOAL)} a day for ${days.length} days` : `${fmt(GOAL)} a day`;

    const top = list.length ? list[0].value : 0;
    const scale = Math.max(goal * 1.15, top * 1.05);
    const goalPct = ((goal / scale) * 100).toFixed(2);

    list.forEach((r, i) => {
      const li = document.createElement("li");
      li.className = "lane" + (r.value >= goal ? " crossed" : "") + (r.name === selected ? " selected" : "");
      li.dataset.name = r.name;
      li.tabIndex = 0;
      li.setAttribute("role", "button");
      li.setAttribute("aria-pressed", String(r.name === selected));
      const w = Math.min(1, r.value / scale).toFixed(4);
      const meta = range === "today"
        ? ago(r.updated)
        : `${r.atGoal} of ${days.length} days at goal`;
      li.innerHTML = `
        <span class="rank">${i + 1}</span>
        <span class="name">${esc(r.name)}<small>${esc(meta)}</small></span>
        <span class="steps">${fmt(r.value)}</span>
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

  // ---- render: chips + chart ---------------------------------------------

  function renderChips() {
    const box = $("chips");
    box.innerHTML = "";
    names.forEach((n) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "chip" + (n === selected ? " on" : "");
      b.dataset.name = n;
      b.setAttribute("aria-pressed", String(n === selected));
      b.textContent = n;
      box.appendChild(b);
    });
    $("chart-hint").textContent = selected ? `Following ${selected}` : "Tap a name to follow one person";
  }

  const C = { W: 640, H: 240, L: 48, R: 12, T: 12, B: 28 };

  function smooth(pts) {
    if (pts.length === 0) return "";
    if (pts.length === 1) return `M${pts[0][0]} ${pts[0][1]}`;
    let d = `M${pts[0][0]} ${pts[0][1]}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
      const lo = Math.min(p1[1], p2[1]), hi = Math.max(p1[1], p2[1]);
      const c1y = Math.min(hi, Math.max(lo, p1[1] + (p2[1] - p0[1]) / 6));
      const c2y = Math.min(hi, Math.max(lo, p2[1] - (p3[1] - p1[1]) / 6));
      d += ` C${p1[0] + (p2[0] - p0[0]) / 6} ${c1y} ${p2[0] - (p3[0] - p1[0]) / 6} ${c2y} ${p2[0]} ${p2[1]}`;
    }
    return d;
  }

  function renderChart() {
    chartDays = lastNDays(CHART_DAYS);
    const svg = $("chart");
    const innerW = C.W - C.L - C.R;
    const innerH = C.H - C.T - C.B;

    let maxV = 0;
    names.forEach((n) => chartDays.forEach((d) => { maxV = Math.max(maxV, stepsOn(people.get(n), d) || 0); }));
    const top = Math.ceil(Math.max(GOAL * 1.25, maxV * 1.08) / 2000) * 2000;
    const x = (i) => C.L + (i / (chartDays.length - 1)) * innerW;
    const y = (v) => C.T + innerH - (v / top) * innerH;

    const any = names.some((n) => chartDays.some((d) => stepsOn(people.get(n), d) != null));
    $("chart-empty").hidden = any;
    svg.parentElement.hidden = !any;
    if (!any) return;

    let out = "";
    // grid
    [0, top].forEach((v) => {
      out += `<line class="grid" x1="${C.L}" x2="${C.W - C.R}" y1="${y(v)}" y2="${y(v)}"/>`;
      out += `<text class="ylab" x="${C.L - 8}" y="${y(v)}">${fmt(v)}</text>`;
    });
    // goal line, the finish line turned sideways
    out += `<line class="goal" x1="${C.L}" x2="${C.W - C.R}" y1="${y(GOAL)}" y2="${y(GOAL)}"/>`;
    out += `<text class="ylab goal-lab" x="${C.L - 8}" y="${y(GOAL)}">${fmt(GOAL)}</text>`;
    // x labels, every other day
    chartDays.forEach((d, i) => {
      if ((chartDays.length - 1 - i) % 2 !== 0) return;
      const anchor = i === 0 ? "start" : i === chartDays.length - 1 ? "end" : "middle";
      out += `<text class="xlab" style="text-anchor:${anchor}" x="${x(i)}" y="${C.H - 8}">${esc(shortDate(d))}</text>`;
    });

    const ordered = [...names.filter((n) => n !== selected), ...(selected ? [selected] : [])];
    ordered.forEach((n) => {
      const p = people.get(n);
      let seg = [];
      const segs = [];
      chartDays.forEach((d, i) => {
        const v = stepsOn(p, d);
        if (v == null) { if (seg.length) segs.push(seg); seg = []; return; }
        seg.push([x(i), y(v)]);
      });
      if (seg.length) segs.push(seg);
      const cls = "line" + (selected ? (n === selected ? " on" : " off") : "");
      segs.forEach((s) => {
        if (s.length === 1) out += `<circle class="${cls} dot" cx="${s[0][0]}" cy="${s[0][1]}" r="2.5"/>`;
        else out += `<path class="${cls}" d="${smooth(s)}"/>`;
      });
      if (n === selected) {
        segs.flat().forEach(([cx, cy]) => { out += `<circle class="pt" cx="${cx}" cy="${cy}" r="3"/>`; });
      }
    });

    out += `<line id="cursor" class="cursor" x1="0" x2="0" y1="${C.T}" y2="${C.T + innerH}" visibility="hidden"/>`;
    out += `<rect id="hit" x="${C.L}" y="${C.T}" width="${innerW}" height="${innerH}" fill="transparent"/>`;
    svg.innerHTML = out;
    svg._x = x;
    setHover(hoverDay);
  }

  function setHover(i) {
    hoverDay = i;
    const svg = $("chart");
    const cursor = svg.querySelector("#cursor");
    const tip = $("tip");
    if (i == null || !cursor || !chartDays[i]) {
      if (cursor) cursor.setAttribute("visibility", "hidden");
      tip.hidden = true;
      return;
    }
    const px = svg._x(i);
    cursor.setAttribute("x1", px);
    cursor.setAttribute("x2", px);
    cursor.setAttribute("visibility", "visible");

    const d = chartDays[i];
    const vals = names
      .map((n) => ({ n, v: stepsOn(people.get(n), d) }))
      .filter((r) => r.v != null)
      .sort((a, b) => b.v - a.v);
    tip.innerHTML =
      `<div class="tip-date">${esc(weekday(d))} ${esc(shortDate(d))}</div>` +
      (vals.length
        ? vals.map((r) => `<div class="tip-row${r.n === selected ? " on" : ""}"><span>${esc(r.n)}</span><span>${fmt(r.v)}</span></div>`).join("")
        : `<div class="tip-row"><span>No data</span></div>`);
    tip.hidden = false;

    const wrap = svg.parentElement;
    const rect = svg.getBoundingClientRect();
    const scale = rect.width / C.W;
    const left = px * scale;
    const flip = left > rect.width * 0.6;
    tip.style.left = flip ? "" : `${left + 10}px`;
    tip.style.right = flip ? `${rect.width - left + 10}px` : "";
    tip.style.top = `${C.T * scale}px`;
    void wrap;
  }

  function dayFromPointer(e) {
    const svg = $("chart");
    const rect = svg.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * C.W;
    const innerW = C.W - C.L - C.R;
    const i = Math.round(((px - C.L) / innerW) * (chartDays.length - 1));
    return Math.max(0, Math.min(chartDays.length - 1, i));
  }

  // ---- render: detail -----------------------------------------------------

  function renderDetail() {
    const box = $("detail");
    if (!selected || !people.has(selected)) { box.hidden = true; return; }
    const p = people.get(selected);
    const days = lastNDays(CHART_DAYS);
    const logged = loggedOver(p, days);
    const best = bestDay(p, days);
    $("detail-name").textContent = `${selected}, last ${CHART_DAYS} days`;
    $("d-avg").textContent = logged ? fmt(sumOver(p, days) / logged) : "0";
    $("d-best").textContent = best ? fmt(best.steps) : "0";
    $("d-best-sub").textContent = best ? `${weekday(best.day)} ${shortDate(best.day)}` : "no days logged";
    $("d-goal").textContent = `${atGoalOver(p, days)} of ${logged}`;
    $("d-streak").textContent = String(streak(p));
    box.hidden = false;
  }

  // ---- render: week table -------------------------------------------------

  function renderWeek() {
    const days = lastNDays(WEEK_DAYS);
    const today = days[days.length - 1];
    const list = names
      .map((n) => ({ name: n, p: people.get(n), total: sumOver(people.get(n), days) }))
      .filter((r) => loggedOver(r.p, days) > 0)
      .sort((a, b) => b.total - a.total);

    $("week-empty").hidden = list.length > 0;
    $("week").hidden = list.length === 0;

    $("week-head").innerHTML = `<th>Name</th>` +
      days.map((d) => `<th class="${d === today ? "today" : ""}" title="${esc(shortDate(d))}">${esc(weekday(d))}</th>`).join("") +
      `<th>Total</th>`;

    const body = $("week-body");
    body.innerHTML = "";
    list.forEach(({ name, p, total }) => {
      const tr = document.createElement("tr");
      tr.dataset.name = name;
      tr.tabIndex = 0;
      tr.setAttribute("role", "button");
      tr.setAttribute("aria-pressed", String(name === selected));
      if (name === selected) tr.classList.add("selected");
      tr.innerHTML = `<td>${esc(name)}</td>` +
        days.map((d) => {
          const v = stepsOn(p, d);
          const cls = [d === today ? "today" : "", v == null ? "none" : v >= GOAL ? "hit" : ""].join(" ").trim();
          const title = `${shortDate(d)}: ${v == null ? "not logged" : fmt(v)}`;
          return `<td class="${cls}" title="${esc(title)}">${v == null ? "·" : fmt(v)}</td>`;
        }).join("") +
        `<td>${fmt(total)}</td>`;
      body.appendChild(tr);
    });
  }

  // ---- orchestration ------------------------------------------------------

  function renderAll() {
    renderStats();
    renderLanes();
    renderChips();
    renderChart();
    renderDetail();
    renderWeek();
  }

  function select(name) {
    selected = selected === name ? null : name;
    try { selected ? localStorage.setItem(STORE_KEY, selected) : localStorage.removeItem(STORE_KEY); } catch (_) { /* ignore */ }
    renderLanes();
    renderChips();
    renderChart();
    renderDetail();
    renderWeek();
  }

  function setRange(r) {
    if (r === range) return;
    range = r;
    document.querySelectorAll(".seg button").forEach((b) => {
      const on = b.dataset.range === r;
      b.classList.toggle("on", on);
      b.setAttribute("aria-selected", String(on));
    });
    renderLanes();
  }

  async function refresh() {
    const btn = $("refresh");
    btn.classList.add("spin");
    try {
      index(await fetchRows());
      renderAll();
      $("status").textContent = `Updated ${new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
      if (!settled) {
        settled = true;
        setTimeout(() => document.body.classList.add("settled"), 600);
      }
    } catch (err) {
      console.error(err);
      $("status").textContent = "Couldn't load steps, see the console";
    } finally {
      setTimeout(() => btn.classList.remove("spin"), 500);
    }
  }

  // ---- events -------------------------------------------------------------

  document.querySelector(".seg").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-range]");
    if (b) setRange(b.dataset.range);
  });

  function onPick(e) {
    const el = e.target.closest("[data-name]");
    if (el) select(el.dataset.name);
  }
  function onPickKey(e) {
    if (e.key !== "Enter" && e.key !== " ") return;
    const el = e.target.closest("[data-name]");
    if (el) { e.preventDefault(); select(el.dataset.name); }
  }
  ["lanes", "chips", "week-body"].forEach((id) => {
    $(id).addEventListener("click", onPick);
    $(id).addEventListener("keydown", onPickKey);
  });
  $("detail-clear").addEventListener("click", () => select(selected));

  const chart = $("chart");
  chart.addEventListener("pointermove", (e) => setHover(dayFromPointer(e)));
  chart.addEventListener("pointerdown", (e) => setHover(dayFromPointer(e)));
  chart.addEventListener("pointerleave", () => setHover(null));
  window.addEventListener("resize", () => setHover(hoverDay));

  $("refresh").addEventListener("click", refresh);

  // ---- boot ---------------------------------------------------------------

  document.title = cfg.title || "FitCheck";
  $("title").textContent = cfg.title || "FitCheck";
  $("subtitle").textContent = new Date().toLocaleDateString(undefined, {
    weekday: "long", month: "long", day: "numeric",
  });
  $("demo-note").hidden = !DEMO;

  refresh();
  setInterval(refresh, REFRESH_MS);
})();
