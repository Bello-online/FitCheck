(function () {
  const cfg = window.FITCHECK || {};
  const DEMO = cfg.demo === true;
  const API = (cfg.apiBase || "").replace(/\/$/, "");
  const GOAL = Number(cfg.dailyGoal) || 10000;
  const CHART_DAYS = 14;
  const WEEK_DAYS = 7;
  const REFRESH_MS = 5 * 60 * 1000;
  const POLL_MS = 15 * 1000;     // fallback when the live socket is down
  const PING_MS = 30 * 1000;     // keeps the socket open through idle proxies
  const TICK_MS = 30 * 1000;
  const STORE_KEY = "fitcheck.selected";
  const WAKE_START = 7;   // pace marker runs from 7 AM
  const WAKE_END = 23;    // to 11 PM
  const STRIDE_M = 0.762; // rough metres per step, for the "about N km" line

  const CHECK = '<svg class="cal-check" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';

  const reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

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

  // The challenge's first day, from /api/config. Days before it are outside
  // the challenge: not counted, not drawn as missed.
  let START = "";
  const inChallenge = (day) => !START || day >= START;

  function lastNDays(n) {
    const out = [];
    for (let i = n - 1; i >= 0; i--) {
      const d = ymd(dayOffset(-i));
      if (inChallenge(d)) out.push(d);
    }
    return out.length ? out : [ymd(dayOffset(0))];
  }

  function monthDays() {
    const today = dayOffset(0);
    const out = [];
    for (let d = 1; d <= today.getDate(); d++) {
      const day = ymd(new Date(today.getFullYear(), today.getMonth(), d));
      if (inChallenge(day)) out.push(day);
    }
    return out.length ? out : [ymd(today)];
  }

  async function loadConfig() {
    if (DEMO) return;
    try {
      const res = await fetch(`${API}/api/config`, { cache: "no-store" });
      if (res.ok) START = String((await res.json()).startDate || "");
    } catch (_) { /* no start date, count everything */ }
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

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const shortDate = (d) => parse(d).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  const weekday = (d) => parse(d).toLocaleDateString(undefined, { weekday: "short" });

  // ---- state --------------------------------------------------------------

  let people = new Map(); // name -> { days: Map(day -> steps), updated }
  let names = [];
  let range = "today";
  let selected = null;
  let settled = false;
  let hoverDay = null;
  let chartDays = [];
  let loadedFrom = null;
  let calMonth = new Date(dayOffset(0).getFullYear(), dayOffset(0).getMonth(), 1);
  let calPick = null;

  try { selected = localStorage.getItem(STORE_KEY) || null; } catch (_) { /* private mode */ }

  // ---- data ---------------------------------------------------------------

  function defaultFrom() {
    const monthStart = new Date(dayOffset(0));
    monthStart.setDate(1);
    const chartStart = dayOffset(-(CHART_DAYS - 1));
    return ymd(monthStart < chartStart ? monthStart : chartStart);
  }

  async function fetchRange(from, to) {
    if (DEMO) return demoRows(from, to);
    const res = await fetch(`${API}/api/steps?from=${from}&to=${to}`, { cache: "no-store" });
    if (!res.ok) throw new Error(`API ${res.status}: ${await res.text()}`);
    return res.json();
  }

  function merge(rows) {
    rows.forEach((r) => {
      if (!people.has(r.name)) people.set(r.name, { days: new Map(), updated: null });
      const p = people.get(r.name);
      // A 0 is a phone that checked in before walking (or while locked), not a
      // score: show the day as not logged until a real count arrives.
      if (!(r.steps > 0)) { if (!p.days.has(r.day)) return; else if (p.days.get(r.day) > 0) return; }
      p.days.set(r.day, r.steps);
      if (!p.updated || r.updated_at > p.updated) p.updated = r.updated_at;
    });
    names = [...people.keys()].sort((a, b) => a.localeCompare(b));
    if (selected && !people.has(selected)) selected = null;
  }

  // Load older data on demand, for calendar months before what the page has.
  async function ensureFrom(from) {
    if (loadedFrom && from >= loadedFrom) return;
    const end = loadedFrom ? ymd(new Date(parse(loadedFrom).getTime() - 86400000)) : ymd(dayOffset(0));
    merge(await fetchRange(from, end));
    loadedFrom = from;
  }

  function hash(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return ((h >>> 0) % 10000) / 10000;
  }

  function demoRows(from, to) {
    const who = ["Seni", "Yinka", "KT", "Priya", "Jordan"];
    const base = [9800, 12400, 6100, 14200, 8300];
    const rows = [];
    const today = ymd(dayOffset(0));
    for (let d = parse(from); ymd(d) <= to && ymd(d) <= today; d.setDate(d.getDate() + 1)) {
      const day = ymd(d);
      who.forEach((name, p) => {
        const r = hash(day + name);
        if (r < 0.07) return; // a missed day now and then
        const steps = Math.round(base[p] * (0.55 + r * 0.9) * (day === today ? 0.65 : 1));
        const agoMin = day === today ? Math.round(r * 90) : 24 * 60;
        rows.push({ name, day, steps, updated_at: new Date(Date.now() - agoMin * 60000).toISOString() });
      });
    }
    return rows;
  }

  // ---- derived ------------------------------------------------------------

  const stepsOn = (p, day) => p.days.get(day);
  const sumOver = (p, days) => days.reduce((s, d) => s + (stepsOn(p, d) || 0), 0);
  const loggedOver = (p, days) => days.filter((d) => stepsOn(p, d) != null).length;
  const atGoalOver = (p, days) => days.filter((d) => (stepsOn(p, d) || 0) >= GOAL).length;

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

  // Where you should be by now to land on the goal by evening.
  function paceNow() {
    const now = new Date();
    const h = now.getHours() + now.getMinutes() / 60;
    const f = Math.max(0, Math.min(1, (h - WAKE_START) / (WAKE_END - WAKE_START)));
    return Math.round(GOAL * f);
  }

  function rankOn(day) {
    const r = new Map();
    names.map((n) => ({ n, v: stepsOn(people.get(n), day) }))
      .filter((x) => x.v != null)
      .sort((a, b) => b.v - a.v)
      .forEach((x, i) => r.set(x.n, i + 1));
    return r;
  }

  // ---- small animations ---------------------------------------------------

  function tween(el, to, format) {
    const from = Number(el.dataset.v || 0);
    el.dataset.v = String(to);
    if (reduceMotion || from === to) { el.textContent = format(to); return; }
    const start = performance.now();
    const dur = 600;
    (function step(t) {
      const k = Math.min(1, (t - start) / dur);
      const e = 1 - Math.pow(1 - k, 3);
      el.textContent = format(from + (to - from) * e);
      if (k < 1) requestAnimationFrame(step);
    })(start);
  }

  // ---- render: header -----------------------------------------------------

  function renderInsight() {
    const today = ymd(dayOffset(0));
    const list = names.map((n) => ({ n, v: stepsOn(people.get(n), today) }))
      .filter((r) => r.v != null)
      .sort((a, b) => b.v - a.v);
    const parts = [];
    if (list.length) {
      const l = list[0];
      parts.push(l.v >= GOAL ? `${l.n} leads today and is past the goal` : `${l.n} leads today, ${fmt(GOAL - l.v)} short of the goal`);
    }
    const weekSteps = names.reduce((s, n) => s + sumOver(people.get(n), lastNDays(WEEK_DAYS)), 0);
    if (weekSteps) parts.push(`together about ${fmt((weekSteps * STRIDE_M) / 1000)} km this week`);
    $("insight").textContent = parts.join(" · ");
    $("insight").hidden = parts.length === 0;
  }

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

    tween($("stat-total"), total, fmt);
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
    const yRank = range === "today" ? rankOn(ymd(dayOffset(-1))) : new Map();

    const list = names
      .map((n) => {
        const p = people.get(n);
        return { name: n, value: sumOver(p, days), logged: loggedOver(p, days), atGoal: atGoalOver(p, days), updated: p.updated };
      })
      .filter((r) => r.logged > 0)
      .sort((a, b) => b.value - a.value);

    const ol = $("lanes");
    ol.innerHTML = "";
    $("lanes-empty").hidden = list.length > 0;
    $("lanes-empty-title").textContent =
      range === "today" ? "Nothing logged yet today" : range === "week" ? "Nothing logged this week" : "Nothing logged this month";

    $("goal-hint").textContent = `Goal ${fmt(goal)}`;
    $("goal-hint").title = days.length > 1 ? `${fmt(GOAL)} a day for ${days.length} days` : `${fmt(GOAL)} a day`;

    const top = list.length ? list[0].value : 0;
    const scale = Math.max(goal * 1.15, top * 1.05);
    const goalPct = ((goal / scale) * 100).toFixed(2);

    const pace = range === "today" ? paceNow() : 0;
    const showPace = pace > 0 && pace < goal;
    $("pace-wrap").hidden = !showPace;
    if (showPace) $("pace-hint").textContent = `Pace ${fmt(pace)}`;
    const pacePct = ((pace / scale) * 100).toFixed(2);

    list.forEach((r, i) => {
      const li = document.createElement("li");
      li.className = "lane" + (r.value >= goal ? " crossed" : "") + (r.name === selected ? " selected" : "");
      li.dataset.name = r.name;
      li.tabIndex = 0;
      li.setAttribute("role", "button");
      li.setAttribute("aria-pressed", String(r.name === selected));
      const w = Math.min(1, r.value / scale).toFixed(4);

      const meta = range === "today" ? ago(r.updated) : `${r.atGoal} of ${days.length} days at goal`;
      let move = "";
      if (range === "today" && yRank.has(r.name)) {
        const d = yRank.get(r.name) - (i + 1);
        if (d > 0) move = `<span class="move up" title="Up ${d} from yesterday">▲${d}</span>`;
        else if (d < 0) move = `<span class="move down" title="Down ${-d} from yesterday">▼${-d}</span>`;
      }

      li.innerHTML = `
        <span class="rank">${i + 1}</span>
        <span class="name">${esc(r.name)}<small>${esc(meta)}</small>${move}</span>
        <span class="steps">${fmt(r.value)}</span>
        <span class="track-wrap" style="--goal:${goalPct}%;--pace:${pacePct}%">
          <span class="track"><i class="fill" style="--w:${settled ? w : 0}"></i></span>
          ${showPace ? '<i class="pace" aria-hidden="true"></i>' : ""}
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

  // One row of bars per person, the goal as a dashed line through each row.
  const C = { W: 640, L: 68, R: 12, T: 8, B: 28, ROW: 52, GAP: 10 };

  function renderChart() {
    chartDays = lastNDays(CHART_DAYS);
    const svg = $("chart");
    const today = chartDays[chartDays.length - 1];
    const rows = names
      .map((n) => ({ n, p: people.get(n) }))
      .filter((r) => chartDays.some((d) => stepsOn(r.p, d) != null))
      .sort((a, b) => sumOver(b.p, chartDays) - sumOver(a.p, chartDays));

    $("chart-empty").hidden = rows.length > 0;
    svg.parentElement.hidden = rows.length === 0;
    if (!rows.length) return;

    // Draw at the real pixel width so text stays readable on narrow screens
    const W = Math.max(300, Math.round(svg.parentElement.clientWidth) || C.W);
    const H = C.T + rows.length * (C.ROW + C.GAP) - C.GAP + C.B;
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    const innerW = W - C.L - C.R;
    const band = innerW / chartDays.length;
    const bw = Math.min(18, band * 0.56);
    const x = (i) => C.L + band * (i + 0.5);

    let maxV = 0;
    rows.forEach((r) => chartDays.forEach((d) => { maxV = Math.max(maxV, stepsOn(r.p, d) || 0); }));
    const top = Math.max(GOAL * 1.25, maxV * 1.05);

    let out = "";
    rows.forEach((r, ri) => {
      const y0 = C.T + ri * (C.ROW + C.GAP);
      const base = y0 + C.ROW;
      const yv = (v) => base - (v / top) * (C.ROW - 2);
      const cls = "row" + (selected ? (r.n === selected ? " on" : " off") : "");
      out += `<g class="${cls}">`;
      out += `<line class="base" x1="${C.L}" x2="${W - C.R}" y1="${base}" y2="${base}"/>`;
      out += `<line class="row-goal" x1="${C.L}" x2="${W - C.R}" y1="${yv(GOAL).toFixed(1)}" y2="${yv(GOAL).toFixed(1)}"/>`;
      out += `<text class="rlab" x="${C.L - 12}" y="${y0 + C.ROW / 2}">${esc(r.n)}</text>`;
      chartDays.forEach((d, i) => {
        const v = stepsOn(r.p, d);
        if (v == null) {
          out += `<circle class="miss" cx="${x(i).toFixed(1)}" cy="${base - 3}" r="1.5"/>`;
          return;
        }
        const yTop = yv(v);
        const h = Math.max(2, base - yTop);
        const k = "bar" + (v >= GOAL ? " hit" : "") + (d === today ? " today" : "");
        out += `<rect class="${k}" x="${(x(i) - bw / 2).toFixed(1)}" y="${(base - h).toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" rx="2"/>`;
      });
      out += `</g>`;
    });

    // Fewer date labels when the columns are narrow
    const step = band * 2 >= 52 ? 2 : band * 4 >= 52 ? 4 : 7;
    chartDays.forEach((d, i) => {
      if ((chartDays.length - 1 - i) % step !== 0) return;
      out += `<text class="xlab" style="text-anchor:middle" x="${x(i).toFixed(1)}" y="${H - 8}">${esc(shortDate(d))}</text>`;
    });

    out += `<line id="cursor" class="cursor" x1="0" x2="0" y1="${C.T}" y2="${H - C.B + 4}" visibility="hidden"/>`;
    out += `<rect id="hit" x="${C.L}" y="${C.T}" width="${innerW}" height="${H - C.T - C.B + 4}" fill="transparent"/>`;
    svg.innerHTML = out;
    svg._x = x;
    svg._band = band;
    svg._W = W;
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
    const vals = names.map((n) => ({ n, v: stepsOn(people.get(n), d) })).filter((r) => r.v != null).sort((a, b) => b.v - a.v);
    tip.innerHTML =
      `<div class="tip-date">${esc(weekday(d))} ${esc(shortDate(d))}</div>` +
      (vals.length
        ? vals.map((r) => `<div class="tip-row${r.n === selected ? " on" : ""}"><span>${esc(r.n)}</span><span>${fmt(r.v)}</span></div>`).join("")
        : `<div class="tip-row"><span>No data</span></div>`);
    tip.hidden = false;

    const rect = svg.getBoundingClientRect();
    const scale = rect.width / (svg._W || C.W);
    const left = px * scale;
    const flip = left > rect.width * 0.6;
    tip.style.left = flip ? "" : `${left + 10}px`;
    tip.style.right = flip ? `${rect.width - left + 10}px` : "";
    tip.style.top = `${C.T * scale}px`;
  }

  function dayFromPointer(e) {
    const svg = $("chart");
    const rect = svg.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * (svg._W || C.W);
    const i = Math.floor((px - C.L) / (svg._band || 1));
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
    tween($("d-avg"), logged ? sumOver(p, days) / logged : 0, fmt);
    tween($("d-best"), best ? best.steps : 0, fmt);
    $("d-best-sub").textContent = best ? `${weekday(best.day)} ${shortDate(best.day)}` : "no days logged";
    $("d-goal").textContent = `${atGoalOver(p, days)} of ${logged}`;
    $("d-streak").textContent = String(streak(p));
    box.hidden = false;
  }

  // ---- render: calendar ---------------------------------------------------

  function renderCalendar() {
    const y = calMonth.getFullYear(), m = calMonth.getMonth();
    const first = new Date(y, m, 1);
    const daysIn = new Date(y, m + 1, 0).getDate();
    const todayD = dayOffset(0);
    const today = ymd(todayD);
    const isCurrent = y === todayD.getFullYear() && m === todayD.getMonth();
    const p = selected ? people.get(selected) : null;

    $("cal-title").textContent = first.toLocaleDateString(undefined, { month: "long", year: "numeric" });
    $("cal-next").disabled = isCurrent;
    $("cal-hint").textContent = selected ? `Following ${selected}` : "Everyone";

    const head = $("cal-head");
    if (!head.childElementCount) {
      const sunday = new Date(2026, 10, 1); // a Sunday
      head.innerHTML = [0, 1, 2, 3, 4, 5, 6].map((i) => {
        const d = new Date(sunday); d.setDate(sunday.getDate() + i);
        return `<span>${esc(d.toLocaleDateString(undefined, { weekday: "narrow" }))}</span>`;
      }).join("");
    }

    const monthList = [];
    let out = "";
    for (let i = 0; i < first.getDay(); i++) out += `<span class="cal-blank"></span>`;
    for (let d = 1; d <= daysIn; d++) {
      const day = ymd(new Date(y, m, d));
      const future = day > today || !inChallenge(day);
      if (!future) monthList.push(day);
      const cls = ["cal-day", day === today ? "cal-today" : "", day === calPick ? "cal-pick" : "", future ? "cal-future" : ""].join(" ").trim();
      let inner = `<span class="cal-num">${d}</span>`;
      let style = "";
      let title = shortDate(day);
      if (future) {
        /* just the number */
      } else if (p) {
        const v = stepsOn(p, day);
        if (v != null) {
          const heat = Math.min(1, v / GOAL);
          style = `--heat:${heat.toFixed(3)}`;
          inner += (v >= GOAL ? CHECK : "") + `<span class="cal-val">${fmt(v)}</span>`;
          title += `: ${fmt(v)}${v >= GOAL ? ", goal hit" : ""}`;
        } else {
          title += ": not logged";
        }
      } else {
        const dots = names.map((n) => {
          const v = stepsOn(people.get(n), day);
          const k = v == null ? "none" : v >= GOAL ? "hit" : "some";
          return `<i class="dot ${k}"></i>`;
        }).join("");
        const hits = names.filter((n) => (stepsOn(people.get(n), day) || 0) >= GOAL).length;
        if (hits) inner += CHECK;
        const top = dayRanking(day)[0];
        if (top) inner += `<span class="cal-win">${esc(top.n)}</span>`;
        inner += `<span class="dots">${dots}</span>`;
        title += top ? `: ${top.n} won with ${fmt(top.v)}, ${hits} of ${names.length} at goal` : ": nothing logged";
      }
      out += `<button type="button" class="${cls}" data-day="${day}" style="${style}" title="${esc(title)}"${future ? " disabled" : ""}>${inner}</button>`;
    }
    $("cal").innerHTML = out;

    // The picked day as a result panel, otherwise the month in one line
    const note = $("cal-note");
    const picked = calPick && calPick.slice(0, 7) === `${y}-${pad(m + 1)}`;
    $("day").hidden = !picked;
    note.hidden = !!picked;
    if (picked) { renderDay(calPick); return; }
    if (p) {
      const logged = loggedOver(p, monthList);
      const best = bestDay(p, monthList);
      note.textContent = logged
        ? `${atGoalOver(p, monthList)} of ${logged} days at goal · ${fmt(sumOver(p, monthList))} steps · best ${fmt(best.steps)} on ${shortDate(best.day)}`
        : "Nothing logged this month";
    } else {
      const anyHit = monthList.filter((d) => names.some((n) => (stepsOn(people.get(n), d) || 0) >= GOAL)).length;
      const total = names.reduce((s, n) => s + sumOver(people.get(n), monthList), 0);
      note.textContent = total ? `${anyHit} ${anyHit === 1 ? "day" : "days"} with someone at goal · ${fmt(total)} steps together` : "Nothing logged this month";
    }
  }

  // Everyone who logged a day, best first
  function dayRanking(day) {
    return names.map((n) => ({ n, v: stepsOn(people.get(n), day) }))
      .filter((r) => r.v != null)
      .sort((a, b) => b.v - a.v);
  }

  function renderDay(day) {
    const box = $("day");
    const list = dayRanking(day);
    const missing = names.filter((n) => stepsOn(people.get(n), day) == null);
    const isToday = day === ymd(dayOffset(0));
    const label = `${weekday(day)} ${shortDate(day)}`;
    let out = `<div class="day-head"><span class="day-date">${esc(label)}${isToday ? " · so far" : ""}</span><button type="button" class="text-btn" id="day-clear">Close</button></div>`;
    if (!list.length) {
      out += `<p class="day-none">Nobody checked in</p>`;
    } else {
      const w = list[0];
      const tie = list.length > 1 && list[1].v === w.v;
      out += `<div class="day-win" data-name="${esc(w.n)}">
        <span class="badge-disc win">${icon("trophy")}</span>
        <span class="day-win-text"><span class="badge-title">${tie ? "Tied for the win" : isToday ? "Leading today" : "Winner"}</span>
        <span class="day-win-name">${esc(w.n)}</span>
        <span class="badge-sub">${fmt(w.v)} steps${w.v >= GOAL ? ", past the line" : `, ${fmt(GOAL - w.v)} short of the line`}${list.length > 1 && !tie ? ` · ${fmt(w.v - list[1].v)} ahead of ${esc(list[1].n)}` : ""}</span></span>
      </div>`;
      out += `<ol class="day-rank">` + list.map((r, i) => `<li class="${r.v >= GOAL ? "hit" : ""}${r.n === selected ? " selected" : ""}" data-name="${esc(r.n)}">
          <span class="rank">${i + 1}</span><span class="name">${esc(r.n)}</span>
          <span class="day-steps">${fmt(r.v)}</span>
          <span class="day-goal">${r.v >= GOAL ? "goal hit" : `${fmt(GOAL - r.v)} short`}</span>
        </li>`).join("") + `</ol>`;
      if (list.length > 1 && !isToday) {
        const l = list[list.length - 1];
        if (l.v < GOAL) out += `<p class="day-none">Loser of the day: ${esc(l.n)}, ${fill(pick(ROASTS, day + l.n), l.v)}</p>`;
      }
    }
    if (missing.length && list.length) out += `<p class="day-none">${esc(missing.join(", "))} ${missing.length === 1 ? "didn't" : "didn't"} check in</p>`;
    box.innerHTML = out;
  }

  async function moveMonth(delta) {
    const next = new Date(calMonth.getFullYear(), calMonth.getMonth() + delta, 1);
    if (next > dayOffset(0)) return;
    calMonth = next;
    calPick = null;
    try {
      await ensureFrom(ymd(calMonth));
    } catch (err) {
      console.error(err);
      $("status").textContent = "Couldn't load that month, see the console";
    }
    renderCalendar();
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
    $("week-h").textContent = days.length < WEEK_DAYS ? `Since ${shortDate(days[0])}` : "Last 7 days";

    $("week").style.setProperty("--n", days.length);
    $("week-head").innerHTML = `<span></span>` +
      days.map((d) => `<span class="${d === today ? "today" : ""}">${esc(weekday(d))}<small>${esc(shortDate(d))}</small></span>`).join("") +
      `<span class="wk-th-total">Total</span>`;

    const body = $("week-body");
    body.innerHTML = "";
    list.forEach(({ name, p, total }) => {
      const row = document.createElement("button");
      row.type = "button";
      row.className = "wk-row" + (name === selected ? " selected" : "");
      row.dataset.name = name;
      row.setAttribute("aria-pressed", String(name === selected));
      row.title = `Follow ${name}`;
      const hits = atGoalOver(p, days);
      row.innerHTML = `<span class="wk-name">${esc(name)}</span>` +
        days.map((d) => {
          const v = stepsOn(p, d);
          if (v == null) return `<span class="wk-cell none${d === today ? " today" : ""}" title="${esc(shortDate(d))}: not logged">·</span>`;
          const heat = Math.min(1, v / GOAL).toFixed(3);
          const cls = "wk-cell" + (v >= GOAL ? " hit" : "") + (d === today ? " today" : "");
          return `<span class="${cls}" style="--heat:${heat}" title="${esc(shortDate(d))}: ${fmt(v)}">${fmt(v)}</span>`;
        }).join("") +
        `<span class="wk-total">${fmt(total)}<small>${hits} of ${days.length} at goal</small></span>`;
      body.appendChild(row);
    });
  }

  // ---- render: podium + badges -------------------------------------------

  const ICON = {
    trophy: "M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4zM7 6H4v2a3 3 0 0 0 3 3M17 6h3v2a3 3 0 0 1-3 3",
    sofa: "M4 11V8a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v3M3 13a2 2 0 0 1 4 0v2h10v-2a2 2 0 0 1 4 0v4H3zM6 19v1M18 19v1",
    ghost: "M5 20V11a7 7 0 0 1 14 0v9l-2.5-2-2.5 2-2-2-2 2-2.5-2zM10 11h.01M14 11h.01",
    flame: "M12 22c4 0 7-3 7-7 0-3-2-5-3-7-1 2-2 3-3 3 0-3-1-6-4-8 0 4-4 6-4 11 0 4 3 8 7 8z",
    flag: "M5 21V4M5 4h12l-2 4 2 4H5",
    up: "M3 17l6-6 4 4 8-8M15 7h6v6",
    down: "M3 7l6 6 4-4 8 8M15 17h6v-6",
    mountain: "M3 20l6-11 4 6 2-3 6 8z",
    route: "M4 19a3 3 0 0 1 3-3h10a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h7",
    metronome: "M7 21h10l1.5-15h-13zM12 16l4-9",
    camera: "M4 8h3l2-3h6l2 3h3v11H4zM12 17a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z",
  };
  const icon = (k) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${ICON[k]}"/></svg>`;

  const ROASTS = [
    "{v} steps. The fridge counts, apparently",
    "{v} steps, most of them to the kettle",
    "A strong showing in the sitting category",
    "Conserving energy for tomorrow, allegedly",
    "{v} steps. The couch sends its regards",
    "Walked {v}. Scrolled considerably more",
    "Has discovered that the bed is also a place",
  ];
  const COUCH = [
    "{v} all week. Impressive restraint",
    "{v} this week. The sofa has a dent now",
    "A quiet week. Very quiet. Suspiciously quiet",
  ];
  const pick = (arr, seed) => arr[Math.floor(hash(seed) * arr.length) % arr.length];
  const fill = (t, v) => t.replace("{v}", fmt(v));

  function medalSVG(rank) {
    const cls = rank === 1 ? "gold" : rank === 2 ? "silver" : "bronze";
    return `<span class="coin ${cls}" role="button" tabindex="0" aria-label="${rank === 1 ? "Gold" : rank === 2 ? "Silver" : "Bronze"} medal, tap to celebrate" data-burst>
      <span class="coin-face front">${rank}</span><span class="coin-face back">FIT</span></span>`;
  }

  function renderPodium(list) {
    const box = $("podium");
    const heights = { 1: 112, 2: 80, 3: 56 };
    const order = [2, 1, 3];
    box.innerHTML = order.map((rank) => {
      const r = list[rank - 1];
      if (!r) {
        return `<div class="spot open"><span class="who">Open</span><span class="val">·</span>
          <div class="block" style="--h:${heights[rank]}px"><span class="face top"></span><span class="face side"></span><span class="face front">${rank}</span></div></div>`;
      }
      // Hitting the goal is what counts, so a spot past 12k is never "behind"
      const gap = r.v >= GOAL ? "past the line" : `${fmt(GOAL - r.v)} to the line`;
      return `<div class="spot${r.v >= GOAL ? " crossed" : ""}" data-name="${esc(r.n)}">
        ${medalSVG(rank)}
        <span class="who">${esc(r.n)}</span>
        <span class="val">${fmt(r.v)}</span>
        <span class="gap">${esc(gap)}</span>
        <div class="block" style="--h:${heights[rank]}px"><span class="face top"></span><span class="face side"></span><span class="face front">${rank}</span></div>
      </div>`;
    }).join("");

    const note = $("podium-note");
    if (list.length === 1) note.textContent = `${list[0].n} is alone out there. Everyone else, phones on`;
    else if (list.length >= 2) {
      const lead = list[0].v - list[1].v;
      let t = lead === 0 ? `${list[0].n} and ${list[1].n} are dead level` : lead < 500 ? `${list[0].n} leads ${list[1].n} by ${fmt(lead)}. Anyone's race` : `${list[0].n} leads ${list[1].n} by ${fmt(lead)}`;
      if (list.length > 3) t += ` · ${list.length - 3} off the podium`;
      note.textContent = t;
    } else note.textContent = "";
  }

  function badgesFor(today, list) {
    const out = [];
    const yesterday = ymd(dayOffset(-1));
    const week = lastNDays(WEEK_DAYS);
    const fortnight = lastNDays(CHART_DAYS);
    const hour = new Date().getHours();
    const add = (cls, k, title, who, sub) => out.push({ cls, k, title, who, sub });

    if (list.length) {
      const l = list[0];
      add("win", "trophy", "Out in front", l.n, l.v >= GOAL ? `${fmt(l.v)}, already past the line` : `${fmt(l.v)}, ${fmt(GOAL - l.v)} to the line`);
    }
    if (list.length >= 2) {
      const last = list[list.length - 1];
      add("roast", "sofa", hour < 21 ? "Loser of the day, so far" : "Loser of the day", last.n, fill(pick(ROASTS, today + last.n), last.v));
    }
    const crossed = list.filter((r) => r.v >= GOAL);
    if (crossed.length) {
      add("", "flag", crossed.length === list.length && list.length > 1 ? "Everyone over the line" : "Over the line", crossed.map((r) => r.n).join(", "), `past ${fmt(GOAL)} today`);
    }
    if (list.length >= 2 && list[0].v - list[1].v > 0 && list[0].v - list[1].v <= 500) {
      add("", "camera", "Photo finish", `${list[0].n} and ${list[1].n}`, `${fmt(list[0].v - list[1].v)} apart right now`);
    }
    const yRank = rankOn(yesterday);
    let climb = null, drop = null;
    list.forEach((r, i) => {
      if (!yRank.has(r.n)) return;
      const d = yRank.get(r.n) - (i + 1);
      if (d > 0 && (!climb || d > climb.d)) climb = { n: r.n, d };
      if (d < 0 && (!drop || d < drop.d)) drop = { n: r.n, d };
    });
    if (climb) add("", "up", "Comeback", climb.n, `up ${climb.d} ${climb.d === 1 ? "place" : "places"} since yesterday`);
    if (drop) add("", "down", "Fell off", drop.n, `down ${-drop.d} ${drop.d === -1 ? "place" : "places"} since yesterday`);

    if (list.length) {
      const ghosts = names.filter((n) => stepsOn(people.get(n), today) == null);
      ghosts.slice(0, 1).forEach((n) => {
        const days = [...people.get(n).days.keys()].sort();
        const lastSeen = days[days.length - 1];
        add("", "ghost", "Ghost", n, lastSeen ? `nothing since ${shortDate(lastSeen)}` : "never checked in");
      });
    }

    let fire = null;
    names.forEach((n) => { const sk = streak(people.get(n)); if (sk >= 2 && (!fire || sk > fire.s)) fire = { n, s: sk }; });
    if (fire) add("", "flame", "On fire", fire.n, `${fire.s} days at goal in a row`);

    const totals = names.map((n) => ({ n, v: sumOver(people.get(n), week), logged: loggedOver(people.get(n), week) })).filter((r) => r.logged > 0).sort((a, b) => b.v - a.v);
    if (totals.length) {
      const m = totals[0];
      const km = (m.v * STRIDE_M) / 1000;
      add("", "route", "Marathoner", m.n, km >= 42.2 ? `${fmt(km)} km this week, a marathon and change` : `${fmt(km)} km this week`);
    }
    if (totals.length >= 2) {
      const c = totals[totals.length - 1];
      if (c.logged >= 3) add("roast", "sofa", "Couch of the week", c.n, fill(pick(COUCH, week[0] + c.n), c.v));
    }

    let big = null;
    names.forEach((n) => { const b = bestDay(people.get(n), fortnight); if (b && (!big || b.steps > big.steps)) big = { n, ...b }; });
    if (big && big.steps >= GOAL) add("", "mountain", "Big day", big.n, `${fmt(big.steps)} on ${shortDate(big.day)}`);

    let steady = null;
    names.forEach((n) => {
      const p = people.get(n);
      const vals = week.map((d) => stepsOn(p, d)).filter((v) => v != null);
      if (vals.length < 5) return;
      const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
      if (mean < GOAL * 0.5) return;
      const sd = Math.sqrt(vals.reduce((a, v) => a + (v - mean) ** 2, 0) / vals.length);
      const cv = sd / mean;
      if (!steady || cv < steady.cv) steady = { n, cv, sd };
    });
    if (steady && steady.cv < 0.25) add("", "metronome", "Metronome", steady.n, `same every day, give or take ${fmt(steady.sd)}`);

    return out.slice(0, 9);
  }

  function renderAwards() {
    const today = ymd(dayOffset(0));
    const list = names.map((n) => ({ n, v: stepsOn(people.get(n), today) })).filter((r) => r.v != null).sort((a, b) => b.v - a.v);
    const any = list.length > 0;
    $("awards-empty").hidden = any;
    $("awards-grid").hidden = !any;
    if (!any) return;

    renderPodium(list);

    const badges = badgesFor(today, list);
    $("badges").innerHTML = badges.map((b) => {
      const one = people.has(b.who);
      return `<button type="button" class="badge ${b.cls}${one && b.who === selected ? " selected" : ""}"${one ? ` data-name="${esc(b.who)}"` : ""} title="${one ? `Follow ${esc(b.who)}` : ""}">
        <span class="badge-disc">${icon(b.k)}</span>
        <span class="badge-title">${esc(b.title)}</span>
        <span class="badge-who">${esc(b.who)}</span>
        <span class="badge-sub">${esc(b.sub)}</span>
      </button>`;
    }).join("");
  }

  // ---- confetti -----------------------------------------------------------

  const confetti = (() => {
    const cv = $("confetti");
    const ctx = cv.getContext("2d");
    let parts = [];
    let raf = 0;
    const colors = () => {
      const cs = getComputedStyle(document.documentElement);
      return [cs.getPropertyValue("--accent").trim(), cs.getPropertyValue("--gold").trim(), cs.getPropertyValue("--ink").trim(), cs.getPropertyValue("--silver").trim()];
    };
    function size() {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      if (cv.width !== innerWidth * dpr || cv.height !== innerHeight * dpr) {
        cv.width = innerWidth * dpr; cv.height = innerHeight * dpr;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    function tick() {
      size();
      ctx.clearRect(0, 0, innerWidth, innerHeight);
      parts = parts.filter((p) => p.life > 0 && p.y < innerHeight + 20);
      parts.forEach((p) => {
        p.vx *= 0.985; p.vy += 0.32; p.x += p.vx; p.y += p.vy; p.a += p.va; p.life -= 0.011;
        ctx.save();
        ctx.globalAlpha = Math.max(0, Math.min(1, p.life * 1.4));
        ctx.translate(p.x, p.y);
        ctx.rotate(p.a);
        ctx.fillStyle = p.c;
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        ctx.restore();
      });
      raf = parts.length ? requestAnimationFrame(tick) : (ctx.clearRect(0, 0, innerWidth, innerHeight), 0);
    }
    function burst(x, y, n = 90) {
      if (reduceMotion) return;
      const cs = colors();
      for (let i = 0; i < n; i++) {
        const ang = -Math.PI / 2 + (Math.random() - 0.5) * 1.6;
        const sp = 6 + Math.random() * 9;
        parts.push({ x, y, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp, w: 4 + Math.random() * 5, h: 3 + Math.random() * 4, c: cs[i % cs.length], a: Math.random() * Math.PI, va: (Math.random() - 0.5) * 0.35, life: 1 + Math.random() * 0.4 });
      }
      if (!raf) raf = requestAnimationFrame(tick);
    }
    function burstAt(el) {
      const r = el.getBoundingClientRect();
      burst(r.left + r.width / 2, r.top + r.height / 2);
    }
    return { burst, burstAt };
  })();

  // Throw confetti when a new name crosses the goal between refreshes.
  let crossedSeen = null;
  function celebrateCrossings() {
    const today = ymd(dayOffset(0));
    const now = new Set(names.filter((n) => (stepsOn(people.get(n), today) || 0) >= GOAL));
    if (crossedSeen) {
      now.forEach((n) => {
        if (crossedSeen.has(n)) return;
        const lane = document.querySelector(`.lane[data-name="${CSS.escape(n)}"] .steps`);
        lane ? confetti.burstAt(lane) : confetti.burst(innerWidth / 2, innerHeight / 3);
      });
    }
    crossedSeen = now;
  }

  // Badges lean toward the pointer a little
  function tilt(e) {
    const b = e.target.closest(".badge");
    if (!b || reduceMotion) return;
    const r = b.getBoundingClientRect();
    const px = (e.clientX - r.left) / r.width - 0.5;
    const py = (e.clientY - r.top) / r.height - 0.5;
    b.style.setProperty("--ry", `${(px * 10).toFixed(2)}deg`);
    b.style.setProperty("--rx", `${(-py * 10).toFixed(2)}deg`);
  }
  function untilt(e) {
    const b = e.target.closest(".badge");
    if (b) { b.style.removeProperty("--rx"); b.style.removeProperty("--ry"); }
  }

  // ---- orchestration ------------------------------------------------------

  function renderAll() {
    renderInsight();
    renderStats();
    renderAwards();
    renderLanes();
    renderChips();
    renderChart();
    renderDetail();
    renderCalendar();
    renderWeek();
    celebrateCrossings();
  }

  function select(name) {
    selected = selected === name ? null : name;
    try { selected ? localStorage.setItem(STORE_KEY, selected) : localStorage.removeItem(STORE_KEY); } catch (_) { /* ignore */ }
    renderAwards();
    renderLanes();
    renderChips();
    renderChart();
    renderDetail();
    renderCalendar();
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

  const timeNow = () => new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

  function setStatus(text) {
    $("status").textContent = text;
  }

  async function refresh() {
    const btn = $("refresh");
    btn.classList.add("spin");
    try {
      const from = defaultFrom();
      merge(await fetchRange(from, ymd(dayOffset(0))));
      if (!loadedFrom || from < loadedFrom) loadedFrom = from;
      renderAll();
      setStatus(`Updated ${timeNow()}`);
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

  // ---- live updates ---------------------------------------------------------
  //
  // A WebSocket to the Worker's "board" object. Every /submit is pushed down
  // it as { name, rows: { day: steps }, updated_at } and applied on the spot.
  // Without a socket the page polls /api/version every 15 s instead.

  let ws = null;
  let wsLive = false;
  let wsTries = 0;
  let wsTimer = 0;
  let lastVersion = null;

  function liveUrl() {
    const base = API || location.origin;
    return base.replace(/^http/, "ws") + "/live";
  }

  function setLive(on) {
    wsLive = on;
    $("status").classList.toggle("live", on);
    $("refresh-note").textContent = on ? "Live, updates the moment a phone checks in" : `Refreshes every ${POLL_MS / 1000} seconds`;
  }

  function connectLive() {
    if (DEMO || !("WebSocket" in window)) return;
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
    try { ws = new WebSocket(liveUrl()); } catch (_) { return scheduleReconnect(); }

    ws.addEventListener("open", () => { wsTries = 0; setLive(true); });
    ws.addEventListener("message", (e) => {
      if (e.data === "pong") return;
      let msg;
      try { msg = JSON.parse(e.data); } catch (_) { return; }
      if (!msg || !msg.name || !msg.rows) return;
      merge(Object.entries(msg.rows).map(([day, steps]) => ({ name: msg.name, day, steps, updated_at: msg.updated_at })));
      renderAll();
      setStatus(`${msg.name} checked in ${timeNow()}`);
    });
    ws.addEventListener("close", () => { setLive(false); scheduleReconnect(); });
    ws.addEventListener("error", () => { try { ws.close(); } catch (_) { /* ignore */ } });
  }

  function scheduleReconnect() {
    clearTimeout(wsTimer);
    const wait = Math.min(30000, 1000 * 2 ** Math.min(wsTries++, 5));
    wsTimer = setTimeout(connectLive, wait);
  }

  setInterval(() => { if (ws && ws.readyState === WebSocket.OPEN) ws.send("ping"); }, PING_MS);

  // Fallback: a tiny version check while the socket is down
  async function pollVersion() {
    if (DEMO || wsLive || document.hidden) return;
    try {
      const res = await fetch(`${API}/api/version`, { cache: "no-store" });
      if (!res.ok) return;
      const { v } = await res.json();
      if (lastVersion && v && v !== lastVersion) await refresh();
      lastVersion = v;
    } catch (_) { /* next time */ }
  }
  setInterval(pollVersion, POLL_MS);

  // Phones coming back from the lock screen: catch up at once
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) return;
    refresh();
    connectLive();
  });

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
  ["lanes", "chips", "week-body", "badges"].forEach((id) => {
    $(id).addEventListener("click", onPick);
    $(id).addEventListener("keydown", onPickKey);
  });
  $("badges").addEventListener("pointermove", tilt);
  $("badges").addEventListener("pointerleave", untilt, true);
  $("badges").addEventListener("pointerout", untilt);

  // Medals: tap for confetti, otherwise the spot follows that person
  $("podium").addEventListener("click", (e) => {
    const coin = e.target.closest("[data-burst]");
    if (coin) { confetti.burstAt(coin); return; }
    onPick(e);
  });
  $("podium").addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    const coin = e.target.closest("[data-burst]");
    if (coin) { e.preventDefault(); confetti.burstAt(coin); }
  });
  $("detail-clear").addEventListener("click", () => select(selected));

  const chart = $("chart");
  chart.addEventListener("pointermove", (e) => setHover(dayFromPointer(e)));
  chart.addEventListener("pointerdown", (e) => setHover(dayFromPointer(e)));
  chart.addEventListener("pointerleave", () => setHover(null));
  let resizeT = 0;
  window.addEventListener("resize", () => {
    clearTimeout(resizeT);
    resizeT = setTimeout(() => {
      const svg = $("chart");
      if (settled && Math.abs((svg.parentElement.clientWidth || 0) - (svg._W || 0)) > 2) renderChart();
      else setHover(hoverDay);
    }, 120);
  });

  $("cal").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-day]");
    if (!b) return;
    calPick = calPick === b.dataset.day ? null : b.dataset.day;
    renderCalendar();
    const i = chartDays.indexOf(calPick);
    setHover(i >= 0 ? i : null);
  });
  $("day").addEventListener("click", (e) => {
    if (e.target.closest("#day-clear")) { calPick = null; renderCalendar(); setHover(null); return; }
    onPick(e);
  });
  $("cal-prev").addEventListener("click", () => moveMonth(-1));
  $("cal-next").addEventListener("click", () => moveMonth(1));
  document.addEventListener("keydown", (e) => {
    if (e.target.closest("input, textarea")) return;
    if (e.key === "ArrowLeft") moveMonth(-1);
    if (e.key === "ArrowRight") moveMonth(1);
  });

  $("refresh").addEventListener("click", refresh);

  // ---- boot ---------------------------------------------------------------

  document.title = cfg.title || "FitCheck";
  $("title").textContent = cfg.title || "FitCheck";
  $("subtitle").textContent = new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
  $("demo-note").hidden = !DEMO;

  loadConfig().then(refresh).then(connectLive);
  setInterval(refresh, REFRESH_MS);
  // Keep "min ago" labels and the pace marker moving between refreshes.
  setInterval(() => { if (settled) renderLanes(); }, TICK_MS);
})();
