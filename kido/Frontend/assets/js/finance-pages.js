/* ============================================================
   FINANCE ANALYTICS PLATFORM — reporting & budget-tracking pages.
   Every figure is computed from the active dataset (uploaded file
   or the sample company) by FSE, restricted to what the signed-in
   user's role and data scope allow.
   ============================================================ */
(function () {
  "use strict";
  const A = window.AV, P = A.pages, UI = window.UI, E = window.FSE, AC = window.ACCESS;
  const { icon, toast, esc, S, downloadFile } = UI;
  const getCss = UI.getCss;
  const ME = () => AC.current();
  const can = cap => AC.can(ME(), cap);

  /* ---------------- per-user persisted settings ---------------- */
  const DEFAULTS = { range: "12m", from: "", to: "", fy: "", q: "", region: "", dept: "", category: "", product: "", cur: "INR", scale: 1, fyStart: 3, thr: 0.10, budgets: {}, fixedShare: null, mapping: null, mapSig: "", useDemo: false, dim: "", bdim: "", sdim: "", fcScenario: "base", pnlGran: "month", stressRev: 0, stressCost: 0, read: {}, views: {} };
  const fsKey = () => "av.fs." + ((ME() || {}).email || "anon");
  let fs;
  try { fs = Object.assign({}, DEFAULTS, JSON.parse(localStorage.getItem(fsKey()) || "{}")); } catch (e) { fs = Object.assign({}, DEFAULTS); }
  function save() { try { localStorage.setItem(fsKey(), JSON.stringify(fs)); } catch (e) { /* quota */ } }
  const route = () => window.APP.route(true);
  const auditOnce = (k, action, entity, detail) => { const key = "av.ao." + k, last = +sessionStorage.getItem(key) || 0; if (Date.now() - last > 300000) { sessionStorage.setItem(key, String(Date.now())); AC.audit(action, entity, detail); } };

  /* ---------------- model + context ---------------- */
  let demoCache = null, modelCache = null, ctxCache = null, modelSeq = 0;
  function rawData() {
    const ds = A.DATASET;
    if (ds && Array.isArray(ds.columns) && Array.isArray(ds.rows) && !fs.useDemo) {
      const rows = Array.isArray(A.DASHBOARD_ALL_ROWS) && A.DASHBOARD_ALL_ROWS.length ? A.DASHBOARD_ALL_ROWS : ds.rows;
      return { name: ds.name || "Uploaded dataset", columns: ds.columns.map(String), rows, demo: false };
    }
    return demoCache || (demoCache = E.demoData());
  }
  function getModel() {
    const raw = rawData(), u = ME(); const sig = raw.name + "|" + raw.columns.join(",");
    if (fs.mapSig !== sig || !fs.mapping) { fs.mapping = E.autoMap(raw.columns, raw.rows); fs.mapSig = sig; Object.assign(fs, { region: "", dept: "", category: "", product: "", fy: "", q: "", dim: "", bdim: "", sdim: "", budgets: {} }); save(); }
    const scope = u ? u.scope : {}, mask = !(u && AC.can(u, "payroll"));
    const key = [sig, raw.rows, JSON.stringify(fs.mapping), fs.scale, fs.fyStart, u && u.email, JSON.stringify(scope), mask];
    if (modelCache && modelCache.key.every((k, i) => k === key[i])) return modelCache.M;
    const M = E.normalize(raw, fs.mapping, { fyStart: fs.fyStart, scale: fs.scale, scope, maskPayroll: mask });
    modelCache = { key, M, id: ++modelSeq }; ctxCache = null;
    return M;
  }
  const memo = fn => { let done = false, v; return () => { if (!done) { v = fn(); done = true; } return v; }; };
  const money = (v, dp) => E.money(v, fs.cur, 1, dp);
  const pct = E.pct, pctSign = E.pctSign;
  const profitLabel = M => M.has.split ? "Operating profit" : "Net profit";

  function buildCtx() {
    const M = getModel(); M.currency = fs.cur;
    ["region", "dept", "category", "product"].forEach(k => { if (fs[k] && !M.dims[k].includes(fs[k])) fs[k] = ""; });
    if (fs.fy !== "" && !M.fys.includes(+fs.fy)) fs.fy = "";
    const ckey = JSON.stringify([modelCache.id, fs.range, fs.from, fs.to, fs.fy, fs.q, fs.region, fs.dept, fs.category, fs.product, fs.cur, fs.thr, fs.fixedShare, fs.budgets, fs.bdim]);
    if (ctxCache && ctxCache.key === ckey) return ctxCache;
    const spec = E.filterSpec(M, fs);
    const recs = E.select(M, spec), dimRecs = E.select(M, spec, true), prior = E.priorRecs(M, spec);
    const c = { key: ckey, M, spec, recs, dimRecs, prior, agg: E.agg(recs), priorAgg: prior ? E.agg(prior) : null, series: E.monthly(recs), fullSeries: E.monthly(dimRecs) };
    const entCache = {};
    c.ents = k => entCache[k] || (entCache[k] = E.entityStats(M, spec, k, { noForecast: true }));
    c.forecast = memo(() => c.fullSeries.length >= 3 ? E.forecastSeries(c.fullSeries, 12, "rev") : null);
    c.forecastCost = memo(() => c.fullSeries.length >= 3 && M.has.hasPL ? E.forecastSeries(c.fullSeries, 12, "cost") : null);
    c.strategy = memo(() => E.strategy(M, spec, { total: c.agg }));
    c.be = memo(() => M.has.hasPL && c.recs.length ? E.breakEven(c.recs, fs.fixedShare) : null);
    c.bdim = () => fs.bdim && M.has[fs.bdim] ? fs.bdim : (["dept", "category", "region", "product"].find(k => M.has[k] && !spec[k]) || "");
    c.budget = memo(() => E.budgetTable(M, spec, c.bdim(), fs.budgets, fs.thr));
    c.growth = memo(() => E.growthOf(c.fullSeries, M.maxYM, M.minYM).g);
    c.stability = memo(() => {
      const ser = c.series.length >= 6 ? c.series : c.fullSeries;
      const re = M.has.region ? c.ents("region").ents : null, pe = M.has.product ? c.ents("product").ents : (M.has.category ? c.ents("category").ents : null);
      let bv = null; try { bv = c.budget().avgAbsVar; } catch (e) { /* no budget */ }
      return E.stability({ agg: c.agg, prior: c.priorAgg, series: ser, be: c.be(), regionEnts: re, productEnts: pe, budgetVar: bv, hasBudget: M.has.budget, hasPL: M.has.hasPL, growth: c.growth() });
    });
    c.alerts = memo(() => E.buildAlerts(M, spec, { budget: c.budget(), agg: c.agg, prior: c.priorAgg, strategy: c.strategy(), forecast: c.forecast(), stability: c.stability(), be: c.be() }));
    ctxCache = c; return c;
  }

  /* ---------------- colours: real-world finance semantics ----------------
     revenue blue · expense orange · profit green · loss red · plan grey · forecast purple;
     categorical series use a consistent Tableau-style palette keyed by entity. */
  const ENT = ["#6366F1", "#F59E0B", "#10B981", "#F43F5E", "#06B6D4", "#A855F7", "#EAB308", "#EC4899", "#14B8A6", "#64748B"];
  const col = () => ({ rev: getCss("--c-rev"), cost: getCss("--c-cost"), profit: getCss("--c-profit"), loss: getCss("--c-loss"), plan: getCss("--c-plan"), fc: getCss("--c-fc"), mute: getCss("--text-4") });
  const entColor = (M, k, name) => { const i = (M.dims[k] || []).indexOf(name); return i < 0 ? "#9AA8BC" : ENT[i % ENT.length]; };

  /* ---------------- chart helpers (animated) ---------------- */
  function merge(a, b) { for (const k in b) { if (b[k] && typeof b[k] === "object" && !Array.isArray(b[k]) && a[k] && typeof a[k] === "object") merge(a[k], b[k]); else a[k] = b[k]; } return a; }
  const dark = () => document.documentElement.getAttribute("data-theme") === "dark";
  function baseLayout() {
    const grid = dark() ? "rgba(160,190,255,.12)" : "rgba(90,115,160,.16)", txt = getCss("--text-3");
    return { paper_bgcolor: "rgba(0,0,0,0)", plot_bgcolor: "rgba(0,0,0,0)", font: { family: "Inter, system-ui, -apple-system, Segoe UI, sans-serif", size: 12, color: txt }, margin: { l: 56, r: 14, t: 8, b: 36 }, showlegend: true, legend: { orientation: "h", y: 1.13, x: 0, font: { size: 11.5 } }, xaxis: { gridcolor: grid, zerolinecolor: grid, automargin: true, linecolor: grid }, yaxis: { gridcolor: grid, zerolinecolor: grid, automargin: true }, hoverlabel: { bgcolor: dark() ? "rgba(16,26,48,.94)" : "rgba(255,255,255,.95)", bordercolor: "rgba(130,160,210,.45)", font: { size: 12, color: getCss("--text-1") } }, hovermode: "closest" };
  }
  const REDUCE = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const chartKind = tr => { const t = tr.map(x => x.type || "scatter"); if (t.includes("pie")) return "pie"; if (t.includes("heatmap") || t.includes("waterfall")) return "fade"; const bar = t.includes("bar"), line = t.some(x => x === "scatter"); return bar && line ? "mixed" : bar ? "bar" : "line"; };
  function whenVisible(el, fn) {
    if (!("IntersectionObserver" in window)) return fn();
    const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) { io.disconnect(); fn(); } }, { threshold: 0.12 }); io.observe(el);
  }
  // tag every bar so CSS can grow it from its baseline with a per-bar stagger
  function tagBars(el, traces) {
    const bt = traces.filter(t => t.type === "bar");
    [...el.querySelectorAll(".barlayer .trace.bars")].forEach((g, gi) => {
      const t = bt[gi]; if (!t) return; const h = t.orientation === "h", vals = (h ? t.x : t.y) || [];
      g.querySelectorAll(".point").forEach((pt, j) => {
        const p = pt.querySelector("path"), tx = pt.querySelector("text"), neg = (+vals[j] || 0) < 0, d = gi * 110 + j * 55;
        if (p) { p.style.transformOrigin = h ? (neg ? "right center" : "left center") : (neg ? "center top" : "center bottom"); p.style.setProperty("--d", d + "ms"); p.classList.add(h ? "lg-bx" : "lg-by"); }
        if (tx) { tx.style.setProperty("--d", d + 450 + "ms"); tx.classList.add("lg-btxt"); }
      });
    });
  }
  // Every axis is padded so data never touches the plot edge: categories get half a slot of air each side,
  // numeric axes get 14 % headroom, bar baselines stay at zero.
  function autoPad(traces, lay) {
    const key = (a, w) => (a === w ? w + "axis" : w + "axis" + a.slice(1)), ext = {};
    traces.forEach(t => {
      const ty = t.type || "scatter"; if (["pie", "heatmap", "waterfall"].includes(ty)) return;
      ["x", "y"].forEach(w => {
        const arr = t[w]; if (!Array.isArray(arr)) return; const k = key((w === "x" ? t.xaxis : t.yaxis) || w, w), e = ext[k] || (ext[k] = { min: Infinity, max: -Infinity, n: 0, cat: false, bar: false });
        arr.forEach(v => { if (typeof v === "number" && Number.isFinite(v)) { if (v < e.min) e.min = v; if (v > e.max) e.max = v; } else if (v != null) e.cat = true; });
        e.n = Math.max(e.n, arr.length); if (ty === "bar" && w === (t.orientation === "h" ? "x" : "y")) { e.bar = true; e.min = Math.min(e.min, 0); e.max = Math.max(e.max, 0); }
      });
    });
    Object.keys(ext).forEach(k => {
      const e = ext[k], ax = lay[k] = lay[k] || {}; if (ax.range) return;
      if (e.cat) { const n = Math.max(e.n, ax.categoryarray ? ax.categoryarray.length : 0); ax.range = [-0.75, n - 1 + 0.75]; return; }
      if (!(e.max >= e.min)) return; let span = e.max - e.min; if (span === 0) span = Math.abs(e.max) || 1; const pad = span * 0.14;
      ax.range = [e.bar && e.min >= 0 ? 0 : e.min - pad, e.max + pad]; ax.autorange = false;
    });
  }
  function plot(id, traces, layout, onClick) {
    const el = document.getElementById(id); if (!el) return null;
    if (!window.Plotly) { el.innerHTML = `<div class="fs-empty-chart">Chart library unavailable.</div>`; return null; }
    el.innerHTML = ""; el.removeAttribute("data-lg"); el.className = el.className.replace(/\blg-\w+/g, "").trim();
    el.__fig = { traces: JSON.parse(JSON.stringify(traces)), layout: layout || {} };
    const lay = merge(baseLayout(), layout || {}); autoPad(traces, lay);
    const done = Plotly.newPlot(el, traces, lay, { displayModeBar: false, responsive: true });
    const bind = () => { if (onClick) { if (el.removeAllListeners) el.removeAllListeners("plotly_click"); el.on("plotly_click", ev => { if (ev && ev.points && ev.points[0]) onClick(ev.points[0]); }); } };
    if (REDUCE) { done.then(bind); return el; }
    const kind = chartKind(traces);
    el.dataset.lg = "pre"; el.classList.add("lg-" + ({ bar: "bars", line: "wipe", mixed: "mixed", pie: "sweep", fade: "fade" })[kind]);
    done.then(() => {
      bind(); if (!el.isConnected) return;
      if (kind === "bar" || kind === "mixed") tagBars(el, traces);
      if (kind === "pie") { const pl = el.querySelector(".pielayer"); if (pl) { const r = pl.getBoundingClientRect(), b = el.getBoundingClientRect(); el.style.setProperty("--lg-cx", (r.left + r.width / 2 - b.left) + "px"); el.style.setProperty("--lg-cy", (r.top + r.height / 2 - b.top) + "px"); } }
      const reveal = () => { if (!el.isConnected || el.dataset.lg !== "pre") return; el.dataset.lg = "go"; setTimeout(() => { if (el.isConnected && el.dataset.lg === "go") el.dataset.lg = "done"; }, 2300); };
      whenVisible(el, reveal); setTimeout(reveal, 10000); // safety: never leave a chart blank
    }).catch(e => console.warn("plot failed", e));
    return el;
  }
  window.addEventListener("beforeprint", () => document.querySelectorAll(".fs-chart[data-lg]").forEach(e => { e.dataset.lg = "done"; }));
  function emptyChart(id, msg) { const el = document.getElementById(id); if (el) el.innerHTML = `<div class="fs-empty-chart">${esc(msg)}</div>`; }
  function niceTicks(min, max, n) { n = n || 5; if (!(max > min)) max = min + 1; const raw = (max - min) / n, mag = Math.pow(10, Math.floor(Math.log10(raw))), r = raw / mag, step = (r < 1.5 ? 1 : r < 3 ? 2 : r < 7 ? 5 : 10) * mag; const v = []; for (let x = Math.floor(min / step) * step; x <= max + step * 0.5; x += step) v.push(+x.toPrecision(12)); return v; }
  const tickText = v => E.money(v, fs.cur, 1, 1).replace(/\.0(?= |$)/, "").replace(/\.00(?= |$)/, "");
  function moneyAxis(vals, extra, n) { const f = vals.filter(Number.isFinite); if (!f.length) return {}; let lo = Math.min(0, ...f), hi = Math.max(0, ...f); if (hi === lo) hi = lo + 1; const sp = hi - lo; if (hi > 0) hi += sp * 0.14; if (lo < 0) lo -= sp * 0.14; const t = niceTicks(lo, hi, n || 5); return Object.assign({ tickvals: t, ticktext: t.map(tickText), range: [t[0], t[t.length - 1]] }, extra || {}); }
  const monthTicks = yms => yms.map(E.monthLabel);
  const fmtHover = vals => vals.map(v => money(v));

  /* ---------------- shared markup ---------------- */
  function delta(cur, prev, o) {
    o = o || {}; if (prev == null || !Number.isFinite(prev) || prev === 0 || !Number.isFinite(cur)) return "";
    const g = o.pp ? cur - prev : (cur - prev) / Math.abs(prev), up = g >= 0, good = o.invert ? !up : up;
    return `<span class="fs-delta ${Math.abs(g) < 0.0005 ? "flat" : good ? "good" : "bad"}"><i>${up ? "▲" : "▼"}</i>${o.pp ? Math.abs(g * 100).toFixed(1) + " pp" : Math.abs(g * 100).toFixed(1) + "%"} <em>vs prior</em></span>`;
  }
  const kpi = o => `<article class="fs-kpi ${o.tone ? "t-" + o.tone : ""}"><div class="fs-kpi-top"><span>${esc(o.label)}</span><span class="fs-kpi-ico">${icon(o.icon || "trendUp", "ic-16")}</span></div><div class="fs-kpi-val">${o.value}</div><div class="fs-kpi-sub">${o.sub || ""}</div></article>`;
  const card = (title, body, o) => { o = o || {}; return `<section class="fs-card fs-s${o.span || 6}"><div class="fs-card-h"><div class="t">${title}</div><div class="fs-card-r">${o.right || ""}</div></div><div class="fs-card-b">${body}</div></section>`; };
  const chartBox = (id, h) => `<div class="fs-chart" id="${id}" style="min-height:${h || 300}px"></div>`;
  const seg = (name, items, cur) => `<div class="seg" data-seg="${name}">${items.map(([v, l]) => `<button data-v="${esc(v)}" class="${String(v) === String(cur) ? "active" : ""}">${esc(l)}</button>`).join("")}</div>`;
  const badge = (tone, text) => `<span class="badge b-${tone}">${esc(text)}</span>`;
  const emptyState = (t, p, btn) => `<div class="fs-empty"><div class="e-ico">${icon("data", "ic-24")}</div><b>${esc(t)}</b><p>${p}</p>${btn || ""}</div>`;
  const DIM_LABEL = { region: "Region", dept: "Department", category: "Category", product: "Product" };
  const DIM_PLURAL = { region: "Regions", dept: "Departments", category: "Categories", product: "Products" };
  const availDims = M => ["product", "region", "category", "dept"].filter(k => M.has[k]);
  function curDim(M, ctx) { const a = availDims(M).filter(k => !(ctx && ctx.spec[k])), all = availDims(M); if (fs.dim && M.has[fs.dim]) return fs.dim; return a[0] || all[0] || ""; }
  const tableHost = id => `<div class="table-wrap" id="${id}"></div>`;
  const trendPill = g => !Number.isFinite(g) ? `<span class="pos-neg flat">—</span>` : `<span class="pos-neg ${g > 0.001 ? "pos" : g < -0.001 ? "neg" : "flat"}">${pctSign(g)}</span>`;
  const quadTone = q => ({ "Invest & expand": "ok", "Grow, fix margin": "warn", "Defend & harvest": "info", "Reassess": "bad" }[q] || "mut");
  const applyFocus = v => { const [k, n] = v.split("::"); fs[k] = n; save(); route(); };
  const bindFocus = (host, h) => { const el = typeof host === "string" ? document.querySelector(host) : host; if (el) el.addEventListener("click", e => { const b = e.target.closest("[data-focus]"); if (b) h(b.dataset.focus); }); };
  const focusBtn = (k, n) => `<button class="btn btn-g btn-sm" data-focus="${esc(k + "::" + n)}">Focus</button>`;

  /* ---------------- header + filters ---------------- */
  function head(c, title, extra) {
    const M = c.M, u = ME(), pol = u && u.roleDef.export;
    const scoped = u && (u.scope.region || u.scope.dept);
    return `<div class="fs-head"><div class="fs-head-copy"><h1>${esc(title)}</h1>
      <div class="fs-meta"><span class="fs-chip">${icon("db", "ic-14")}${esc(M.name)}</span><span>${esc(c.spec.label)}</span>${M.maxYM != null ? `<span>Data to ${esc(E.monthLabel(M.maxYM))}</span>` : ""}<span>${esc(fs.cur)}${M.scale !== 1 ? " · scaled" : ""}</span>${scoped ? `<span class="fs-scope">${icon("lock", "ic-14")}${esc(AC.scopeText(u))}</span>` : ""}</div></div>
      <div class="fs-actions">${extra || ""}${can("upload") ? `<label class="btn btn-s btn-sm fs-upload-btn" tabindex="0" id="fsUploadBtn">${icon("upload", "ic-14")} ${M.demo ? "Upload data" : "Replace data"}<input type="file" id="fsUploadInput" accept=".csv,.xlsx,.tsv,.json,.txt" hidden></label>` : ""}${pol ? `<button class="btn btn-p btn-sm" data-fsa="export">${icon("download", "ic-14")} Export</button>` : ""}</div></div>
      ${M.scopeBlocked ? `<div class="fs-note warn">${icon("lock", "ic-14")}<span>Your access is limited to <b>${esc(AC.scopeText(u))}</b>, but this dataset has no matching column, so no rows can be shown.</span></div>` : ""}
      ${M.quality.revenueFallback ? `<div class="fs-note warn">${icon("alerts", "ic-14")}<span>No revenue column found; <b>${esc(M.columns[M.mapping.revenue])}</b> is used as the primary measure.${can("upload") ? ` <a href="#/data">Review mapping</a>` : ""}</span></div>` : ""}`;
  }
  function filterBar(c) {
    const M = c.M, f = fs, opt = (v, l, cur) => `<option value="${esc(v)}" ${String(cur) === String(v) ? "selected" : ""}>${esc(l)}</option>`;
    const date = M.has.date ? `<label class="fs-f"><span>Date range</span><select data-fs="range">${[["all", "All time"], ["12m", "Last 12 months"], ["6m", "Last 6 months"], ["3m", "Last 3 months"], ["ytd", "Fiscal year to date"], ["custom", "Custom…"]].map(([v, l]) => opt(v, l, f.range)).join("")}</select></label>
      ${f.range === "custom" ? `<label class="fs-f"><span>From</span><input type="date" data-fs="from" value="${esc(f.from)}"></label><label class="fs-f"><span>To</span><input type="date" data-fs="to" value="${esc(f.to)}"></label>` : ""}
      <label class="fs-f"><span>Financial year</span><select data-fs="fy">${opt("", "All years", f.fy)}${M.fys.map(y => opt(y, E.fyLabel(y, M.fyStart), f.fy)).join("")}</select></label>
      <label class="fs-f"><span>Quarter</span><select data-fs="q">${opt("", "All quarters", f.q)}${[1, 2, 3, 4].map(q => opt(q, "Q" + q + " · " + E.qMonths(q, M.fyStart), f.q)).join("")}</select></label>` : "";
    const dims = ["region", "dept", "category", "product"].filter(k => M.has[k]).map(k => { const locked = M.dims[k].length === 1; return `<label class="fs-f ${locked ? "is-locked" : ""}"><span>${DIM_LABEL[k]}${locked ? " " + icon("lock", "ic-14") : ""}</span><select data-fs="${k}" ${locked ? "disabled" : ""}>${locked ? opt(M.dims[k][0], M.dims[k][0], M.dims[k][0]) : opt("", "All " + DIM_PLURAL[k].toLowerCase(), f[k]) + M.dims[k].map(v => opt(v, v, f[k])).join("")}</select></label>`; }).join("");
    return `<div class="fs-bar">${date}${dims}<label class="fs-f fs-f-sm"><span>Currency</span><select data-fs="cur">${Object.entries(E.CURRENCIES).map(([k, v]) => opt(k, k + " " + v.sym, f.cur)).join("")}</select></label><div class="fs-bar-actions"><button class="btn btn-g btn-sm" data-fsa="reset">Reset</button></div></div>`;
  }
  const noData = () => `<div class="fs-card fs-s12"><div class="fs-card-b">${emptyState("No records for this selection", "Widen the date range or clear a filter.", `<button class="btn btn-p btn-sm" data-fsa="reset">Reset filters</button>`)}</div></div>`;

  /* ---------------- export + upload (permission-checked) ---------------- */
  function exportView(c) {
    const M = c.M, cols = ["Date", "Region", "Category", "Product", "Department", "Revenue", "Cost", "Profit", "Budget", "Units"].concat(M.has.payroll ? ["Role", "Salary", "Headcount"] : []);
    const q = v => { const s = v == null ? "" : String(v); return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    AC.guardExport("Filtered records", c.recs.length, () => {
      const rows = c.recs.map(r => [Number.isFinite(r.t) ? new Date(r.t).toISOString().slice(0, 10) : "", r.region, r.category, r.product, r.dept, Math.round(r.rev / M.scale), Math.round(r.cost / M.scale), Math.round(r.profit / M.scale), Math.round(r.budget / M.scale), r.units].concat(M.has.payroll ? [r.role, Math.round(r.salary / M.scale), r.hc] : []));
      downloadFile("records-" + (M.name || "data").replace(/[^a-z0-9]+/gi, "-").slice(0, 40) + ".csv", [cols.join(","), ...rows.map(r => r.map(q).join(","))].join("\r\n"), "text/csv;charset=utf-8");
    });
  }
  async function handleFile(file) {
    if (!file) return;
    if (!can("upload")) { toast("bad", "Not permitted", "Your role cannot upload or replace data."); AC.audit("Upload blocked", file.name, "Role not permitted", "Denied"); return; }
    if (A.DATASET && Array.isArray(A.DATASET.rows) && AC.current()?.role !== "cfo") { toast("bad", "CFO approval required", "Only the CFO can overwrite the active dataset."); AC.audit("Dataset overwrite blocked", file.name, "CFO-only permission", "Denied"); return; }
    if (file.size > 25 * 1024 * 1024) { toast("bad", "File too large", "Maximum upload size is 25 MB."); return; }
    toast("info", "Reading " + file.name, "Detecting columns…");
    try {
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); await A.importDashboardFile(file);
      Object.assign(fs, { useDemo: false, mapSig: "", mapping: null, range: "all" }); save(); modelCache = null; ctxCache = null; const M = getModel();
      AC.audit("Data upload", file.name, M.quality.rows.toLocaleString("en-IN") + " rows");
      toast("ok", "Dataset loaded", file.name + " · " + M.quality.rows.toLocaleString("en-IN") + " rows"); route();
    } catch (e) { console.error(e); AC.audit("Data upload", file.name, "Failed to read file", "Failed"); toast("bad", "Upload failed", e && e.message ? e.message : "Unable to read this file."); }
  }

  /* ---------------- per-chart expand view ---------------- */
  const slug = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  function figCSV(fig) {
    const q = v => { const s = v == null ? "" : String(v); return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }, out = [["Series", "X", "Y"]];
    fig.traces.forEach(t => { const n = t.name || t.type; if (t.type === "pie") (t.labels || []).forEach((l, i) => out.push([n, l, t.values[i]])); else if (t.type === "heatmap") (t.y || []).forEach((yy, i) => (t.x || []).forEach((xx, j) => out.push([yy, xx, t.z[i][j]]))); else (t.orientation === "h" ? t.y : t.x || []).forEach((xx, i) => out.push([n, xx, t.orientation === "h" ? t.x[i] : t.y[i]])); });
    return out.map(r => r.map(q).join(",")).join("\r\n");
  }
  function expandChart(chartId, title) {
    const el = document.getElementById(chartId); if (!el || !el.__fig) return;
    const xl = "xl_" + chartId, pol = ME() && ME().roleDef.export;
    const m = UI.modal({ title: esc(title), size: "xl", body: `<div class="fs-chart fs-chart-xl" id="${xl}" style="height:min(64vh,580px)"></div>`, foot: `${pol ? `<button class="btn btn-g left" data-a="csv">${icon("download", "ic-14")} Data (CSV)</button><button class="btn btn-s" data-a="png">${icon("download", "ic-14")} Image (PNG)</button>` : ""}<button class="btn btn-p" data-a="close">Close</button>` });
    const lay = JSON.parse(JSON.stringify(el.__fig.layout || {})); delete lay.height;
    setTimeout(() => plot(xl, JSON.parse(JSON.stringify(el.__fig.traces)), lay), 80);
    const f = m.foot; f.querySelector('[data-a="close"]').onclick = m.close;
    const csv = f.querySelector('[data-a="csv"]'), png = f.querySelector('[data-a="png"]');
    if (csv) csv.onclick = () => AC.guardExport(title + " (data)", el.__fig.traces.reduce((n, t) => n + ((t.x || t.labels || []).length || 0), 0), () => downloadFile(slug(title) + ".csv", figCSV(el.__fig), "text/csv;charset=utf-8"));
    if (png) png.onclick = () => AC.guardExport(title + " (image)", 0, () => Plotly.downloadImage(document.getElementById(xl), { format: "png", filename: slug(title), width: 1600, height: 900, scale: 2 }));
  }
  function decorateCharts(root) {
    root.querySelectorAll(".fs-card").forEach(cardEl => {
      const ch = cardEl.querySelector(".fs-chart[id]"); if (!ch || cardEl.querySelector(".fs-expand")) return;
      const r = cardEl.querySelector(".fs-card-r"); if (!r) return;
      const b = document.createElement("button"); b.className = "btn-icon fs-expand"; b.type = "button"; b.setAttribute("aria-label", "Expand chart"); b.title = "Expand chart";
      b.innerHTML = '<svg class="ic ic-16" viewBox="0 0 24 24"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>';
      b.onclick = () => expandChart(ch.id, (cardEl.querySelector(".fs-card-h .t") || {}).textContent || "Chart");
      r.appendChild(b);
    });
  }

  /* ---------------- wiring shared by all pages ---------------- */
  function wire(root, c) {
    root.querySelectorAll("[data-fs]").forEach(sel => sel.addEventListener("change", () => {
      const k = sel.dataset.fs; let v = sel.value; if (["scale", "fyStart", "thr"].includes(k)) v = +v;
      fs[k] = v;
      if (k === "fy" && v !== "") fs.range = "all";
      if (k === "range" && v !== "custom") { fs.from = ""; fs.to = ""; }
      if (k === "range" && v !== "all") fs.fy = "";
      if (["scale", "fyStart", "cur"].includes(k)) AC.audit("Reporting setting changed", k, String(v));
      save(); route();
    }));
    root.querySelectorAll('[data-fsa="reset"]').forEach(b => b.onclick = () => { Object.assign(fs, { range: "12m", from: "", to: "", fy: "", q: "", region: "", dept: "", category: "", product: "" }); save(); route(); });
    root.querySelectorAll('[data-fsa="export"]').forEach(b => b.onclick = () => exportView(c));
    const inp = root.querySelector("#fsUploadInput"); if (inp) inp.onchange = () => { const f = inp.files && inp.files[0]; inp.value = ""; handleFile(f); };
    const lab = root.querySelector("#fsUploadBtn"); if (lab) lab.onkeydown = e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); inp.click(); } };
    root.querySelectorAll("[data-seg]").forEach(sg => sg.querySelectorAll("button").forEach(b => b.onclick = () => { const k = sg.dataset.seg; fs[k === "pdim" ? "dim" : k] = b.dataset.v; save(); route(); }));
    root.querySelectorAll("[data-drill]").forEach(b => b.onclick = () => applyFocus(b.dataset.drill));
    decorateCharts(root);
  }
  function shell(root, c, title, body, extra) {
    root.innerHTML = `<main class="fs-page">${head(c, title, extra)}${filterBar(c)}${c.recs.length ? body : noData()}</main>`;
    wire(root, c);
  }
  const needsPL = c => `<div class="fs-card fs-s12"><div class="fs-card-b">${emptyState("Cost data not found", `This page needs a revenue column plus cost columns (total cost, or cost of revenue and operating expenses) or a profit column.${can("upload") ? ` Map them in <a href="#/data">Data</a>.` : ""}`, "")}</div></div>`;

  /* ---------------- chart builders ---------------- */
  function piePlot(id, ents, key, M, dk, onClick, label) {
    const pos = ents.filter(e => e[key] > 0), list = pos.slice(0, 8), rest = pos.slice(8), others = rest.reduce((s, e) => s + e[key], 0);
    const labels = list.map(e => e.name), vals = list.map(e => e[key]), colors = list.map(e => entColor(M, dk, e.name));
    if (others > 0) { labels.push("Others (" + rest.length + ")"); vals.push(others); colors.push("#B8C2D0"); }
    if (!vals.length) return emptyChart(id, "No positive values to show.");
    const tot = vals.reduce((a, b) => a + b, 0);
    plot(id, [{ type: "pie", labels, values: vals, hole: 0.58, sort: false, texttemplate: vals.map(v => v / tot >= 0.045 ? "%{percent:.0%}" : ""), textposition: "inside", insidetextorientation: "horizontal", textfont: { color: "#fff", size: 12 }, marker: { colors, line: { color: dark() ? "#101a2c" : "#fff", width: 2 } }, customdata: vals.map(v => money(v)), hovertemplate: "<b>%{label}</b><br>" + (label || "Value") + ": %{customdata}<br>%{percent}<extra></extra>" }],
      { margin: { l: 4, r: 4, t: 4, b: 4 }, legend: { orientation: "v", x: 1.02, y: 0.5, font: { size: 11.5 } } }, onClick ? (pt => { if (!/^Others/.test(pt.label)) onClick(pt.label); }) : null);
  }
  function hbarPlot(id, ents, key, M, dk, onClick, color) {
    const list = ents.slice(0, 10).reverse(); if (!list.length) return emptyChart(id, "No data.");
    const vals = list.map(e => e[key]), C = col();
    plot(id, [{ type: "bar", orientation: "h", y: list.map(e => e.name), x: vals, marker: { color: vals.map((v, i) => v < 0 ? C.loss : dk ? entColor(M, dk, list[i].name) : (color || C.rev)), cornerradius: 3 }, customdata: fmtHover(vals), hovertemplate: "<b>%{y}</b><br>%{customdata}<extra></extra>", text: fmtHover(vals), textposition: "outside", cliponaxis: false, textfont: { size: 11 } }],
      { showlegend: false, margin: { l: 130, r: 90, t: 6, b: 8 }, xaxis: (() => { const ax = moneyAxis(vals, null, 3), sp = (ax.range ? ax.range[1] - ax.range[0] : 0) * 0.22; if (ax.range) ax.range = [Math.min(...vals) < 0 ? ax.range[0] - sp : ax.range[0], ax.range[1] + sp]; ax.showticklabels = false; return ax; })(), yaxis: { automargin: true } }, onClick ? (pt => onClick(pt.y)) : null);
  }
  /* One focused chart per measure (Revenue / Expenses / Operating profit): its own y-axis, an average line,
     and the best / weakest month called out, so each reads clearly on its own. */
  function metricStats(s, key) {
    const v = s.map(m => m[key]), n = v.length, total = v.reduce((a, b) => a + b, 0), avg = n ? total / n : 0;
    let hi = 0, lo = 0; v.forEach((x, i) => { if (x > v[hi]) hi = i; if (x < v[lo]) lo = i; });
    const half = Math.floor(n / 2), a1 = half ? v.slice(0, half).reduce((a, b) => a + b, 0) / half : 0, a2 = (n - half) ? v.slice(half).reduce((a, b) => a + b, 0) / (n - half) : 0;
    return { v, n, total, avg, hi, lo, trend: a1 ? (a2 - a1) / Math.abs(a1) : null };
  }
  const chip = (label, val, tone) => `<span class="fs-chip ${tone || ""}" style="display:inline-flex;gap:6px;align-items:baseline;padding:3px 10px;border-radius:999px;font-size:12px;background:rgba(120,150,200,.12);white-space:nowrap"><em style="font-style:normal;opacity:.7">${esc(label)}</em><b class="${tone === "bad" ? "neg-text" : tone === "good" ? "pos-text" : ""}">${val}</b></span>`;
  function metricChips(c, key) {
    const s = c.series; if (s.length < 2) return "";
    const st = metricStats(s, key), good = key === "cost" ? st.trend <= 0 : st.trend >= 0;
    return `<div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end">${chip("Total", money(st.total))}${chip("Avg / month", money(st.avg))}${st.trend == null ? "" : chip("Trend", (st.trend >= 0 ? "▲ " : "▼ ") + Math.abs(st.trend * 100).toFixed(1) + "%", good ? "good" : "bad")}</div>`;
  }
  // zoomed (non-zero) axis so month-to-month movement is visible; room above/below for call-outs
  function zoomAxis(v, name) {
    const lo = Math.min(...v), hi = Math.max(...v), sp = (hi - lo) || Math.abs(hi) * 0.1 || 1, t = niceTicks(Math.max(0, lo - sp * 0.6), hi + sp * 0.7, 5);
    return { tickvals: t, ticktext: t.map(tickText), range: [t[0], t[t.length - 1]], autorange: false, title: { text: name + " (axis zoomed)", font: { size: 11 } } };
  }
  function metricPlot(id, c, key, kind) {
    const s = c.series; if (s.length < 2) return emptyChart(id, "At least two periods are needed.");
    const C = col(), x = monthTicks(s.map(m => m.ym)), st = metricStats(s, key), v = st.v, txt = getCss("--text-1"), mute = getCss("--text-3");
    const name = key === "rev" ? "Revenue" : key === "cost" ? "Expenses" : profitLabel(c.M), color = key === "rev" ? C.rev : key === "cost" ? C.cost : C.profit;
    const ann = (i, up, label) => ({ x: x[i], y: v[i], xref: "x", yref: "y", text: `<b>${label}</b><br>${money(v[i])}`, showarrow: true, arrowhead: 0, arrowwidth: 1, arrowcolor: mute, ax: 0, ay: up ? -34 : 34, font: { size: 11, color: txt }, bgcolor: dark() ? "rgba(16,26,48,.85)" : "rgba(255,255,255,.9)", bordercolor: mute, borderwidth: 1, borderpad: 3 });
    const hiLbl = key === "cost" ? "Highest · " : "Best · ", loLbl = key === "cost" ? "Lowest · " : "Weakest · ";
    const anns = [ann(st.hi, v[st.hi] >= 0, hiLbl + x[st.hi])];
    if (st.lo !== st.hi) anns.push(ann(st.lo, v[st.lo] >= 0 && false, loLbl + x[st.lo]));
    anns.push({ xref: "paper", x: 0, yref: "y", y: st.avg, text: "Avg " + money(st.avg), showarrow: false, xanchor: "left", yanchor: "bottom", xshift: 4, font: { size: 11, color: mute } });
    const shapes = [{ type: "line", xref: "paper", x0: 0, x1: 1, yref: "y", y0: st.avg, y1: st.avg, line: { color: mute, width: 1.4, dash: "dash" } }];
    const tr = [];
    if (kind === "bar") {
      tr.push({ type: "bar", name, x, y: v, marker: { color: v.map(a => a >= 0 ? C.profit : C.loss), cornerradius: 3 }, customdata: fmtHover(v), hovertemplate: name + ": <b>%{customdata}</b><extra></extra>" });
      const mg = s.map(m => m.rev ? m.profit / m.rev * 100 : null);
      tr.push({ type: "scatter", mode: "lines+markers", name: "Margin %", yaxis: "y2", x, y: mg, line: { color: C.rev, width: 2, dash: "dot" }, marker: { size: 5 }, hovertemplate: "Margin: <b>%{y:.1f}%</b><extra></extra>" });
      const mv = mg.filter(Number.isFinite), mlo = Math.min(0, ...mv), mhi = Math.max(0, ...mv), sp = (mhi - mlo) || 1;
      const ya = moneyAxis(v, { title: { text: name, font: { size: 11 } } }), y1 = ya.range, zeroFrac = y1[1] / ((y1[1] - y1[0]) || 1);
      // align both zero lines so bars and margin share one baseline
      let r2lo = mlo - sp * 0.1, r2hi = mhi + sp * 0.1; if (mlo < 0 && mhi > 0) { const f = zeroFrac; const need = Math.max(mhi / f, -mlo / (1 - f)); r2hi = need * f * 1.08; r2lo = -need * (1 - f) * 1.08; } else if (mlo >= 0) { r2lo = 0; } else { r2hi = 0; }
      return plot(id, tr, { hovermode: "x unified", margin: { l: 70, r: 56, t: 44, b: 40 }, yaxis: ya, yaxis2: { overlaying: "y", side: "right", ticksuffix: "%", showgrid: false, zeroline: false, range: [r2lo, r2hi], title: { text: "Margin", font: { size: 11 } } }, xaxis: { type: "category", nticks: 12 }, bargap: 0.45, shapes: shapes.concat([{ type: "line", xref: "paper", x0: 0, x1: 1, yref: "y", y0: 0, y1: 0, line: { color: mute, width: 1 } }]), annotations: anns });
    }
    const rgba = key === "rev" ? "rgba(31,95,191,0.10)" : "rgba(232,131,58,0.10)";
    tr.push({ type: "scatter", mode: "lines+markers", name, x, y: v, line: { color, width: 2.8, shape: "spline", smoothing: 0.35 }, marker: { size: 5, color }, customdata: fmtHover(v), hovertemplate: name + ": <b>%{customdata}</b><extra></extra>" });
    plot(id, tr, { hovermode: "x unified", showlegend: false, margin: { l: 70, r: 20, t: 10, b: 40 }, yaxis: zoomAxis(v, name), xaxis: { type: "category", nticks: 12 }, shapes, annotations: anns });
  }
  const trendPlot = c => { metricPlot("chRev", c, "rev", "line"); if (c.M.has.hasPL) { metricPlot("chExp", c, "cost", "line"); metricPlot("chProfit", c, "profit", "bar"); } };
  function forecastPlot(id, c, o) {
    o = o || {}; const f = c.forecast(); if (!f) return emptyChart(id, "Forecasting needs a date column with at least 3 periods.");
    const hist = f.hist.slice(-(o.hist || 36)), hx = monthTicks(hist.map(h => h.ym)), fx = monthTicks(f.fc.map(h => h.ym)), lastH = hist[hist.length - 1], C = col();
    const tr = [{ type: "scatter", mode: "lines", x: fx, y: f.fc.map(h => h.hi90), line: { width: 0 }, showlegend: false, hoverinfo: "skip" },
      { type: "scatter", mode: "lines", x: fx, y: f.fc.map(h => h.lo90), line: { width: 0 }, fill: "tonexty", fillcolor: "rgba(123,97,209,0.16)", name: "90% range", hoverinfo: "skip" },
      { type: "scatter", mode: "lines", name: "Actual", x: hx, y: hist.map(h => h.v), line: { color: C.rev, width: 2.8, shape: "spline", smoothing: 0.3 }, customdata: fmtHover(hist.map(h => h.v)), hovertemplate: "Actual: <b>%{customdata}</b><extra></extra>" }];
    const sc = o.scenario || "base";
    const add = (key, name, color, dash) => tr.push({ type: "scatter", mode: "lines+markers", name, x: [E.monthLabel(lastH.ym)].concat(fx), y: [lastH.v].concat(f.fc.map(h => h[key])), line: { color, width: 2.4, dash }, marker: { size: 4 }, customdata: fmtHover([lastH.v].concat(f.fc.map(h => h[key]))), hovertemplate: name + ": <b>%{customdata}</b><extra></extra>" });
    if (sc === "base" || sc === "all") add("base", "Forecast", C.fc, "dash"); if (sc === "opt" || sc === "all") add("opt", "Optimistic", C.profit, "dot"); if (sc === "cons" || sc === "all") add("cons", "Conservative", C.loss, "dot");
    plot(id, tr, { hovermode: "x unified", yaxis: moneyAxis(hist.map(h => h.v).concat(f.fc.flatMap(h => [h.hi90, h.lo90]))), xaxis: { type: "category", categoryorder: "array", categoryarray: hx.concat(fx), nticks: 12 }, shapes: [{ type: "line", xref: "x", x0: E.monthLabel(lastH.ym), x1: E.monthLabel(lastH.ym), yref: "paper", y0: 0, y1: 1, line: { color: C.mute, width: 1, dash: "dot" } }] });
  }
  function cumChips(cm) {
    if (!cm || cm.length < 2) return "";
    const l = cm[cm.length - 1], gap = l.actual - l.budget, over = gap > 0, pc = l.budget ? gap / l.budget : 0;
    return `<div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end">${chip("Budget to date", money(l.budget))}${chip("Spent", money(l.actual))}${chip(over ? "Over by" : "Under by", money(Math.abs(gap)) + (l.budget ? " (" + (pc >= 0 ? "+" : "−") + Math.abs(pc * 100).toFixed(1) + "%)" : ""), over ? "bad" : "good")}</div>`;
  }
  function cumulativePlot(id, cm, C) {
    if (!cm || cm.length < 2) return emptyChart(id, "At least two periods are needed.");
    const x = monthTicks(cm.map(m => m.ym)), last = cm[cm.length - 1], over = last.actual > last.budget, mute = getCss("--text-3"), txt = getCss("--text-1");
    const gaps = cm.map(m => m.actual - m.budget), cross = gaps.findIndex(g => g > 0), pos = over ? C.loss : C.profit;
    const box = { bgcolor: dark() ? "rgba(16,26,48,.88)" : "rgba(255,255,255,.92)", bordercolor: mute, borderwidth: 1, borderpad: 3 };
    const anns = [
      { x: x[x.length - 1], y: last.budget, xref: "x", yref: "y", text: "<b>Budget</b> " + money(last.budget), showarrow: true, arrowhead: 0, arrowcolor: mute, ax: -10, ay: over ? 38 : -38, xanchor: "right", font: { size: 11, color: txt }, ...box },
      { x: x[x.length - 1], y: last.actual, xref: "x", yref: "y", text: "<b>Spent</b> " + money(last.actual), showarrow: true, arrowhead: 0, arrowcolor: mute, ax: -10, ay: over ? -38 : 38, xanchor: "right", font: { size: 11, color: txt }, ...box }];
    if (cross > 0) anns.push({ x: x[cross], y: cm[cross].actual, xref: "x", yref: "y", text: "<b>Spend passes budget</b><br>" + x[cross], showarrow: true, arrowhead: 2, arrowcolor: C.loss, ax: -40, ay: -50, font: { size: 11, color: txt }, ...box });
    const tr = [
      { type: "scatter", mode: "lines", name: "Budget (cumulative)", x, y: cm.map(m => m.budget), line: { color: C.plan, width: 2.6, dash: "dash" }, customdata: fmtHover(cm.map(m => m.budget)), hovertemplate: "Budget: <b>%{customdata}</b><extra></extra>" },
      { type: "scatter", mode: "lines+markers", name: "Actual spend (cumulative)", x, y: cm.map(m => m.actual), line: { color: C.cost, width: 3 }, marker: { size: 5, color: C.cost }, fill: "tonexty", fillcolor: over ? "rgba(214,69,69,0.13)" : "rgba(40,167,110,0.13)", customdata: cm.map((m, i) => [money(m.actual), (gaps[i] > 0 ? "+" : "−") + money(Math.abs(gaps[i])) + (gaps[i] > 0 ? " over" : " under")]), hovertemplate: "Actual: <b>%{customdata[0]}</b><br>vs budget: <b>%{customdata[1]}</b><extra></extra>" },
      { type: "bar", name: "Gap vs budget", x, y: gaps, yaxis: "y2", marker: { color: gaps.map(g => g > 0 ? C.loss : C.profit), cornerradius: 2 }, opacity: 0.85, customdata: gaps.map(g => (g > 0 ? "+" : "−") + money(Math.abs(g)) + (g > 0 ? " over" : " under")), hovertemplate: "Gap: <b>%{customdata}</b><extra></extra>" }];
    const g2 = moneyAxis(gaps.concat([0]), { domain: [0, 0.24], anchor: "x", zeroline: true, title: { text: "Over / (under)", font: { size: 11 } } }, 3);
    plot(id, tr, { hovermode: "x unified", margin: { l: 72, r: 24, t: 14, b: 44 }, yaxis: moneyAxis(cm.flatMap(m => [m.budget, m.actual]), { domain: [0.34, 1], title: { text: "Cumulative amount", font: { size: 11 } } }), yaxis2: g2, xaxis: { type: "category", nticks: 12, anchor: "y2", title: { text: "Month", font: { size: 11 } } }, bargap: 0.4, annotations: anns });
  }
  function breakEvenPlot(be, C, maxX) {
    const FC = be.fixedCost, v = be.varRatio, BE = be.breakEvenRevenue, hasBE = Number.isFinite(BE) && BE > 0 && BE <= maxX, mute = getCss("--text-3"), txt = getCss("--text-1");
    const set = new Set(Array.from({ length: 81 }, (_, i) => maxX * i / 80)); if (hasBE) set.add(BE); set.add(be.revenue);
    const xs = [...set].sort((a, b) => a - b), tc = x => FC + v * x, eps = maxX * 1e-6, inLoss = x => (x - tc(x)) <= eps, inProfit = x => (x - tc(x)) >= -eps;
    const box = { bgcolor: dark() ? "rgba(16,26,48,.88)" : "rgba(255,255,255,.92)", bordercolor: mute, borderwidth: 1, borderpad: 3 };
    const yTop = Math.max(maxX, tc(maxX)), profitNow = be.revenue - be.cost, ymax = yTop * 1.08;
    const zone = (name, test, fill) => [
      { type: "scatter", mode: "lines", x: xs, y: xs.map(x => test(x) ? x : null), line: { width: 0 }, showlegend: false, hoverinfo: "skip", connectgaps: false },
      { type: "scatter", mode: "lines", name, x: xs, y: xs.map(x => test(x) ? tc(x) : null), line: { width: 0 }, fill: "tonexty", fillcolor: fill, hoverinfo: "skip", connectgaps: false }];
    const tr = [...zone("Loss zone", inLoss, "rgba(214,69,69,0.14)"), ...zone("Profit zone", inProfit, "rgba(40,167,110,0.16)"),
      { type: "scatter", mode: "lines", name: "Revenue", x: xs, y: xs, line: { color: C.rev, width: 3 }, customdata: fmtHover(xs), hovertemplate: "Revenue: <b>%{customdata}</b><extra></extra>" },
      { type: "scatter", mode: "lines", name: "Total cost", x: xs, y: xs.map(tc), line: { color: C.cost, width: 3 }, customdata: xs.map(x => [money(tc(x)), (x - tc(x) >= 0 ? "Profit " : "Loss ") + money(Math.abs(x - tc(x)))]), hovertemplate: "Total cost: <b>%{customdata[0]}</b><br>%{customdata[1]}<extra></extra>" },
      { type: "scatter", mode: "lines", name: "Fixed cost", x: [0, maxX], y: [FC, FC], line: { color: mute, width: 1.8, dash: "dot" }, hoverinfo: "skip" }];
    if (hasBE) tr.push({ type: "scatter", mode: "markers", name: "Break-even point", x: [BE], y: [BE], marker: { size: 14, color: C.cost, line: { color: "#fff", width: 2.5 } }, hoverinfo: "skip" });
    tr.push({ type: "scatter", mode: "markers", name: "Actual revenue", x: [be.revenue], y: [be.revenue], marker: { size: 14, color: profitNow >= 0 ? C.profit : C.loss, line: { color: "#fff", width: 2.5 } }, hoverinfo: "skip" });
    const shapes = [{ type: "line", xref: "x", yref: "y", x0: be.revenue, x1: be.revenue, y0: 0, y1: be.revenue, line: { color: mute, width: 1, dash: "dot" } }];
    if (hasBE) shapes.push({ type: "line", xref: "x", yref: "y", x0: BE, x1: BE, y0: 0, y1: BE, line: { color: C.cost, width: 1.4, dash: "dot" } });
    const anns = [{ x: maxX, y: FC, xref: "x", yref: "y", text: "Fixed cost " + money(FC), showarrow: false, xanchor: "right", yanchor: "bottom", xshift: -6, font: { size: 11, color: mute } }];
    if (hasBE) {
      anns.push({ x: BE, y: BE, xref: "x", yref: "y", text: "<b>Break-even</b><br>" + money(BE), showarrow: true, arrowhead: 0, arrowcolor: C.cost, ax: -55, ay: -52, font: { size: 11.5, color: txt }, ...box });
      const yb = ymax * 0.05;
      anns.push({ x: BE, y: yb, ax: be.revenue, ay: yb, xref: "x", yref: "y", axref: "x", ayref: "y", showarrow: true, arrowhead: 2, arrowsize: 1, arrowwidth: 1.6, startarrowhead: 2, arrowcolor: be.marginOfSafety >= 0 ? C.profit : C.loss, text: "" });
      anns.push({ x: (BE + be.revenue) / 2, y: yb, xref: "x", yref: "y", yshift: 14, text: (be.marginOfSafety >= 0 ? "Margin of safety " : "Shortfall ") + pct(Math.abs(be.marginOfSafety)), showarrow: false, font: { size: 11, color: txt }, ...box });
    }
    anns.push({ x: be.revenue, y: be.revenue, xref: "x", yref: "y", text: "<b>Actual</b> " + money(be.revenue) + "<br>" + (profitNow >= 0 ? "Profit " : "Loss ") + money(Math.abs(profitNow)), showarrow: true, arrowhead: 0, arrowcolor: mute, ax: -62, ay: -48, font: { size: 11.5, color: txt }, ...box });
    plot("chBE", tr, { hovermode: "x unified", margin: { l: 72, r: 24, t: 14, b: 54 }, legend: { orientation: "h", y: 1.12, x: 0, font: { size: 11.5 } }, xaxis: Object.assign({ title: { text: "Revenue (period total)", font: { size: 11 } } }, moneyAxis([0, maxX])), yaxis: Object.assign({ title: { text: "Revenue / total cost", font: { size: 11 } } }, moneyAxis([0, ymax])), shapes, annotations: anns });
  }
  function budgetBars(id, b) {
    const r = b.rows.slice(0, 10); if (!r.length) return emptyChart(id, "No budget data.");
    const C = col();
    plot(id, [{ type: "bar", name: "Budget", x: r.map(x => x.name), y: r.map(x => x.planned), marker: { color: C.plan, cornerradius: 3 }, customdata: fmtHover(r.map(x => x.planned)), hovertemplate: "<b>%{x}</b><br>Budget: %{customdata}<extra></extra>" },
      { type: "bar", name: "Actual", x: r.map(x => x.name), y: r.map(x => x.actual), marker: { color: r.map(x => x.tone === "bad" ? C.loss : x.tone === "warn" ? C.cost : C.rev), cornerradius: 3 }, customdata: r.map(x => [money(x.actual), x.util == null ? "n/a" : pct(x.util)]), hovertemplate: "<b>%{x}</b><br>Actual: %{customdata[0]}<br>Utilisation: %{customdata[1]}<extra></extra>" }],
      { barmode: "group", bargap: 0.28, yaxis: moneyAxis(r.flatMap(x => [x.planned, x.actual])), xaxis: { automargin: true, tickangle: r.length > 3 ? -22 : 0, tickfont: { size: 11 } } });
  }
  function alertList(list, limit) {
    if (!list.length) return `<div class="fs-empty-chart ok">${icon("check", "ic-16")} No exceptions.</div>`;
    return `<div class="fs-alerts">${list.slice(0, limit || 5).map(a => `<a class="fs-alert sev-${a.sev}" href="${a.link}"><span class="fs-alert-ic">${icon(a.icon || "alerts", "ic-16")}</span><div><b>${esc(a.title)}</b><p>${esc(a.body)}</p></div>${badge(a.sev === "high" ? "bad" : a.sev === "med" ? "warn" : "mut", a.sev === "high" ? "High" : a.sev === "med" ? "Medium" : "Low")}</a>`).join("")}</div>`;
  }
  function ringHTML(score, size) {
    const tone = score == null ? "mut" : score >= 80 ? "ok" : score >= 65 ? "info" : score >= 50 ? "warn" : "bad";
    return `<div class="fs-ring t-${tone}" style="--p:${score == null ? 0 : score};--s:${size || 132}px"><div><strong>${score == null ? "—" : score}</strong><small>/ 100</small></div></div>`;
  }

  /* ============================================================
     OVERVIEW
     ============================================================ */
  P.dashboard = function (root) {
    const c = buildCtx(), M = c.M, a = c.agg, p = c.priorAgg, pl = M.has.hasPL, fc = c.forecast();
    const bud = c.bdim() ? c.budget() : null; const k = [];
    k.push(kpi({ label: "Revenue", value: money(a.rev), icon: "revenue", sub: delta(a.rev, p && p.rev) }));
    if (pl) {
      k.push(kpi({ label: "Expenses", value: money(a.cost), icon: "expense", sub: delta(a.cost, p && p.cost, { invert: true }) }));
      k.push(kpi({ label: profitLabel(M), value: money(a.profit), icon: "trendUp", tone: a.profit < 0 ? "bad" : "", sub: delta(a.profit, p && p.profit) }));
      k.push(kpi({ label: M.has.split ? "Operating margin" : "Profit margin", value: pct(a.margin), icon: "scale", sub: delta(a.margin, p && p.margin, { pp: true }) }));
    } else {
      k.push(kpi({ label: "Records", value: a.count.toLocaleString("en-IN"), icon: "db" }));
      k.push(kpi({ label: "Units", value: Math.round(a.units).toLocaleString("en-IN"), icon: "product" }));
    }
    k.push(kpi({ label: "Budget utilisation", value: bud && bud.total.util != null ? pct(bud.total.util) : "—", icon: "budget", tone: bud && bud.total.util != null ? (bud.total.util - 1 > fs.thr ? "bad" : bud.total.util > 1 ? "warn" : "") : "", sub: bud && bud.total.util != null ? `<span class="fs-delta flat">${money(bud.total.actual)} of ${money(bud.total.planned)}</span>` : "" }));
    k.push(kpi({ label: "Next 12 months (forecast)", value: fc ? money(fc.total12) : "—", icon: "forecast", tone: fc && fc.growth < 0 ? "bad" : "", sub: fc ? `<span class="fs-delta ${fc.growth >= 0 ? "good" : "bad"}"><i>${fc.growth >= 0 ? "▲" : "▼"}</i>${Math.abs(fc.growth * 100).toFixed(1)}% <em>vs last 12M</em></span>` : "" }));
    const pd = ["region", "category", "dept"].filter(d => M.has[d] && !c.spec[d]);
    const body = `<div class="fs-kpis fs-kpis-3">${k.join("")}</div>
      <div class="fs-grid">
        ${card("Revenue", chartBox("chRev", 300), { span: pl ? 6 : 12, right: metricChips(c, "rev") })}
        ${pl ? card("Expenses", chartBox("chExp", 300), { span: 6, right: metricChips(c, "cost") }) : ""}
        ${pl ? card(profitLabel(M) + " &amp; margin", chartBox("chProfit", 320), { span: 12, right: metricChips(c, "profit") }) : ""}
        ${pd[0] ? card("Revenue by " + DIM_LABEL[pd[0]].toLowerCase(), chartBox("chPie1", 300), { span: 6 }) : ""}
        ${pd[1] ? card("Revenue by " + DIM_LABEL[pd[1]].toLowerCase(), chartBox("chPie2", 300), { span: 6 }) : ""}
        ${M.has.product ? card("Top products by revenue", chartBox("chProd", 300), { span: 6 }) : ""}
        ${bud ? card("Budget vs actual · " + DIM_LABEL[c.bdim()].toLowerCase(), chartBox("chBud", 300), { span: M.has.product ? 6 : 12 }) : ""}
        ${card("12-month revenue forecast", chartBox("chFc", 300), { span: 12 })}
        ${c.alerts().length ? card("Exceptions", alertList(c.alerts(), 4), { span: 12, right: `<a class="btn btn-g btn-sm" href="#/alerts">View all</a>` }) : ""}
      </div>`;
    shell(root, c, "Overview", body); if (!c.recs.length) return;
    trendPlot(c);
    if (pd[0]) piePlot("chPie1", c.ents(pd[0]).ents, "rev", M, pd[0], n => applyFocus(pd[0] + "::" + n), "Revenue");
    if (pd[1]) piePlot("chPie2", c.ents(pd[1]).ents, "rev", M, pd[1], n => applyFocus(pd[1] + "::" + n), "Revenue");
    if (M.has.product) hbarPlot("chProd", c.ents("product").ents, "rev", M, "product", n => applyFocus("product::" + n));
    if (bud) budgetBars("chBud", bud);
    forecastPlot("chFc", c, { hist: 24 });
  };

  /* ============================================================
     PERFORMANCE
     ============================================================ */
  P.products = function (root) {
    const c = buildCtx(), M = c.M, dims = availDims(M);
    if (!dims.length) { shell(root, c, "Performance", `<div class="fs-card fs-s12"><div class="fs-card-b">${emptyState("No grouping columns found", `Map a Product, Region, Category or Department column${can("upload") ? ` in <a href="#/data">Data</a>` : ""}.`, "")}</div></div>`); return; }
    const dim = curDim(M, c), { ents: list } = c.ents(dim), pl = M.has.hasPL, PL = profitLabel(M);
    const body = `<div class="fs-seg-row">${seg("pdim", dims.map(d => [d, DIM_PLURAL[d]]), dim)}</div>
      <div class="fs-grid">
        ${card("Revenue by " + DIM_LABEL[dim].toLowerCase(), chartBox("chPerfBar", 330), { span: 6 })}
        ${card("Revenue share", chartBox("chPerfPie", 330), { span: 6 })}
        ${pl ? card(PL + " and margin", chartBox("chPerfPM", 330), { span: 12 }) : ""}
        ${list.some(e => Number.isFinite(e.growth)) ? card("Growth vs " + (pl ? "margin" : "share"), chartBox("chPerfBub", 340), { span: M.has.region && M.has.category ? 6 : 12 }) : ""}
        ${M.has.region && M.has.category ? card("Revenue: region × category", chartBox("chHeat", 340), { span: 6 }) : ""}
        ${card(DIM_PLURAL[dim], tableHost("perfTable"), { span: 12 })}
      </div>`;
    shell(root, c, "Performance", body); if (!c.recs.length) return;
    const click = n => applyFocus(dim + "::" + n), C = col();
    hbarPlot("chPerfBar", list, "rev", M, dim, click); piePlot("chPerfPie", list, "rev", M, dim, click, "Revenue");
    if (pl) { const l = list.slice(0, 12); plot("chPerfPM", [{ type: "bar", name: PL, x: l.map(e => e.name), y: l.map(e => e.profit), marker: { color: l.map(e => e.profit >= 0 ? C.profit : C.loss), cornerradius: 3 }, customdata: fmtHover(l.map(e => e.profit)), hovertemplate: "<b>%{x}</b><br>" + PL + ": %{customdata}<extra></extra>" }, { type: "scatter", mode: "lines+markers", name: "Margin", yaxis: "y2", x: l.map(e => e.name), y: l.map(e => e.margin * 100), line: { color: C.cost, width: 2.4 }, hovertemplate: "Margin: <b>%{y:.1f}%</b><extra></extra>" }], { yaxis: moneyAxis(l.map(e => e.profit)), yaxis2: { overlaying: "y", side: "right", ticksuffix: "%", showgrid: false, automargin: true }, xaxis: { automargin: true, tickangle: l.length > 6 ? -22 : 0 }, hovermode: "x unified" }, pt => click(pt.x)); }
    const gl = list.filter(e => Number.isFinite(e.growth) && e.rev > 0);
    if (gl.length && document.getElementById("chPerfBub")) { const mx = Math.max(...gl.map(e => e.rev)); plot("chPerfBub", [{ type: "scatter", mode: "markers+text", x: gl.map(e => (pl ? e.margin : e.share) * 100), y: gl.map(e => e.growth * 100), text: gl.map(e => e.name), textposition: "top center", textfont: { size: 10.5 }, marker: { size: gl.map(e => 14 + 44 * Math.sqrt(e.rev / mx)), color: gl.map(e => entColor(M, dim, e.name)), opacity: 0.85, line: { color: dark() ? "#101a2c" : "#fff", width: 1.5 } }, customdata: gl.map(e => [money(e.rev), pctSign(e.growth), pct(e.margin)]), hovertemplate: "<b>%{text}</b><br>Revenue: %{customdata[0]}<br>Growth: %{customdata[1]}<br>Margin: %{customdata[2]}<extra></extra>" }], { showlegend: false, xaxis: { title: { text: pl ? "Margin %" : "Revenue share %" }, ticksuffix: "%" }, yaxis: { title: { text: "Growth %" }, ticksuffix: "%" }, margin: { l: 56, r: 20, t: 10, b: 46 } }, pt => click(pt.text)); }
    if (M.has.region && M.has.category && document.getElementById("chHeat")) { const rs = c.ents("region").ents.map(e => e.name), cs = c.ents("category").ents.map(e => e.name), mat = rs.map(() => cs.map(() => 0)); c.recs.forEach(r => { const i = rs.indexOf(r.region), j = cs.indexOf(r.category); if (i >= 0 && j >= 0) mat[i][j] += r.rev; }); plot("chHeat", [{ type: "heatmap", x: cs, y: rs, z: mat, colorscale: [[0, dark() ? "#16233b" : "#EAF1FB"], [1, C.rev]], showscale: false, text: mat.map(r => r.map(v => money(v))), texttemplate: "%{text}", textfont: { size: 11 }, hovertemplate: "<b>%{y} × %{x}</b><br>%{text}<extra></extra>", xgap: 3, ygap: 3 }], { showlegend: false, margin: { l: 130, r: 10, t: 6, b: 50 }, yaxis: { autorange: "reversed", automargin: true }, xaxis: { automargin: true, tickangle: -15 } }); }
    const cols = [{ k: "name", label: DIM_LABEL[dim] }, { k: "rev", label: "Revenue", align: "r", render: r => money(r.rev) }, { k: "share", label: "Share", align: "r", render: r => pct(r.share) }];
    if (pl) cols.push({ k: "cost", label: "Cost", align: "r", render: r => money(r.cost) }, { k: "profit", label: PL, align: "r", render: r => `<span class="${r.profit < 0 ? "neg-text" : ""}">${money(r.profit)}</span>` }, { k: "margin", label: "Margin", align: "r", render: r => pct(r.margin) });
    cols.push({ k: "growth", label: "Growth", align: "r", render: r => trendPill(r.growth) }); if (M.has.units) cols.push({ k: "units", label: "Units", align: "r", render: r => Math.round(r.units).toLocaleString("en-IN") });
    if (!c.spec[dim]) cols.push({ k: "act", label: "", sort: false, render: r => focusBtn(dim, r.name) });
    UI.table({ el: "#perfTable", cols, rows: list, pageSize: 10, searchKeys: ["name"], exportName: "performance-by-" + dim, dense: true }); bindFocus("#perfTable", applyFocus);
  };
  P.revenue = P.regions = P.profitability = P.products;

  /* ============================================================
     PROFIT & LOSS
     ============================================================ */
  function periodRows(recs, gran, M) {
    const map = new Map(), short = fy => M.fyStart === 0 ? "FY" + String(fy).slice(2) : "FY" + String(fy).slice(2) + "-" + String((fy + 1) % 100).padStart(2, "0");
    recs.forEach(r => { if (!Number.isFinite(r.ym)) return; let key, label; if (gran === "month") { key = r.ym; label = E.monthLabel(r.ym); } else if (gran === "quarter") { key = r.fy * 4 + r.q - 1; label = "Q" + r.q + " " + short(r.fy); } else { key = r.fy; label = E.fyLabel(r.fy, M.fyStart); }
      let o = map.get(key); if (!o) { o = { key, label, rev: 0, cost: 0, profit: 0, budget: 0, salary: 0, cogs: 0, opex: 0 }; map.set(key, o); }
      o.rev += r.rev; o.cost += r.cost; o.profit += r.profit; o.budget += r.budget; o.salary += r.salary; o.cogs += r.cogs; o.opex += r.opex; });
    return [...map.values()].sort((a, b) => a.key - b.key);
  }
  P.expenses = function (root) {
    const c = buildCtx(), M = c.M, a = c.agg, gran = fs.pnlGran || "month", PL = profitLabel(M);
    if (!M.has.hasPL) { shell(root, c, "Profit & Loss", needsPL(c)); return; }
    const costDim = ["dept", "category", "region", "product"].find(k => M.has[k] && !c.spec[k]), dim = curDim(M, c);
    let per = M.has.date ? periodRows(c.recs, gran, M) : [{ key: 0, label: "Total", rev: a.rev, cost: a.cost, profit: a.profit, budget: a.budget, salary: a.salary, cogs: a.cogs, opex: a.opex }];
    per = per.slice(-(gran === "month" ? 12 : gran === "quarter" ? 8 : 6));
    const m1 = v => money(v, 1), cell = v => `<span class="${v < 0 ? "neg-text" : ""}">${m1(v)}</span>`;
    const row = (l, fn, cls) => `<tr class="${cls || ""}"><th>${l}</th>${per.map((q, i) => `<td>${fn(q, i)}</td>`).join("")}</tr>`;
    const gp = q => q.rev - q.cogs;
    const stmt = `<div class="fs-stmt-wrap"><table class="fs-stmt"><thead><tr><th>${esc(fs.cur)}</th>${per.map(q => `<th>${esc(q.label)}</th>`).join("")}</tr></thead><tbody>
      ${row("Revenue", q => cell(q.rev), "strong")}
      ${M.has.split ? row("Cost of revenue", q => cell(-q.cogs)) + row("Gross profit", q => cell(gp(q)), "strong total") + row("Gross margin", q => pct(q.rev ? gp(q) / q.rev : 0), "ratio") + row("Operating expenses", q => cell(-q.opex)) + row("Operating profit", q => cell(q.profit), "strong total") + row("Operating margin", q => pct(q.rev ? q.profit / q.rev : 0), "ratio")
        : row("Total expenses", q => cell(-q.cost)) + row(PL, q => cell(q.profit), "strong total") + row("Margin", q => pct(q.rev ? q.profit / q.rev : 0), "ratio")}
      ${row("Revenue growth", (q, i) => i ? trendPill(per[i - 1].rev ? q.rev / per[i - 1].rev - 1 : NaN) : "—", "ratio")}
      ${M.has.budget ? row("Budgeted cost", q => m1(q.budget), "sep") + row("Variance to budget", q => { const v = q.cost - q.budget; return `<span class="${v > 0 ? "neg-text" : "pos-text"}">${v > 0 ? "+" : "−"}${m1(Math.abs(v))}</span>`; }) : ""}
      </tbody></table></div>`;
    const body = `<div class="fs-grid">
        ${card("Statement of profit & loss", stmt, { span: 12, right: (M.has.date ? seg("pnlGran", [["month", "Monthly"], ["quarter", "Quarterly"], ["year", "Fiscal year"]], gran) : "") + (ME().roleDef.export ? `<button class="btn btn-g btn-sm" id="pnlExport">${icon("download", "ic-14")} CSV</button>` : "") })}
        ${card("Revenue to " + PL.toLowerCase(), chartBox("chWater", 320), { span: 6 })}
        ${costDim ? card("Expenses by " + DIM_LABEL[costDim].toLowerCase(), chartBox("chCostMix", 320), { span: 6 }) : ""}
        ${M.has.date ? card("Margin trend", chartBox("chMargin", 300), { span: 6 }) : ""}
        ${dim ? card(PL + " by " + DIM_LABEL[dim].toLowerCase(), chartBox("chProfDim", 300), { span: M.has.date ? 6 : 12 }) : ""}
        ${dim ? card("By " + DIM_LABEL[dim].toLowerCase(), tableHost("pnlDimTable"), { span: 12, right: seg("pdim", availDims(M).map(d => [d, DIM_PLURAL[d]]), dim) }) : ""}
      </div>`;
    shell(root, c, "Profit & Loss", body); if (!c.recs.length) return;
    const C = col();
    const wf = M.has.split ? { x: ["Revenue", "Cost of revenue", "Gross profit", "Operating expenses", PL], m: ["absolute", "relative", "total", "relative", "total"], y: [a.rev, -a.cogs, 0, -a.opex, 0], t: [money(a.rev), "−" + money(a.cogs), money(a.rev - a.cogs), "−" + money(a.opex), money(a.profit)] } : { x: ["Revenue", "Expenses", PL], m: ["absolute", "relative", "total"], y: [a.rev, -a.cost, 0], t: [money(a.rev), "−" + money(a.cost), money(a.profit)] };
    plot("chWater", [{ type: "waterfall", orientation: "v", measure: wf.m, x: wf.x, y: wf.y, text: wf.t, textposition: "outside", connector: { line: { color: "rgba(130,150,185,.5)" } }, increasing: { marker: { color: C.profit } }, decreasing: { marker: { color: C.cost } }, totals: { marker: { color: a.profit >= 0 ? C.rev : C.loss } }, hoverinfo: "x+text" }], { showlegend: false, yaxis: moneyAxis([a.rev, 0, a.profit]), margin: { l: 70, r: 10, t: 24, b: 40 } });
    if (costDim) piePlot("chCostMix", c.ents(costDim).ents, "cost", M, costDim, n => applyFocus(costDim + "::" + n), "Expenses");
    if (M.has.date && c.series.length > 1) { const s = c.series; plot("chMargin", [{ type: "scatter", mode: "lines+markers", name: "Margin", x: monthTicks(s.map(m => m.ym)), y: s.map(m => m.margin * 100), line: { color: C.rev, width: 2.6, shape: "spline" }, marker: { size: 4 }, hovertemplate: "Margin: <b>%{y:.1f}%</b><extra></extra>" }, { type: "scatter", mode: "lines", name: "Period average", x: monthTicks(s.map(m => m.ym)), y: s.map(() => a.margin * 100), line: { color: C.mute, dash: "dot", width: 1.5 }, hoverinfo: "skip" }], { yaxis: { ticksuffix: "%" }, xaxis: { type: "category", nticks: 8 }, hovermode: "x unified" }); }
    else if (M.has.date) emptyChart("chMargin", "At least two periods are needed.");
    if (dim) { const ents = c.ents(dim).ents.slice().sort((x, y) => y.profit - x.profit); hbarPlot("chProfDim", ents.map(e => Object.assign({}, e, { v: e.profit })), "v", M, null, n => applyFocus(dim + "::" + n), C.profit);
      UI.table({ el: "#pnlDimTable", cols: [{ k: "name", label: DIM_LABEL[dim] }, { k: "rev", label: "Revenue", align: "r", render: r => money(r.rev) }, { k: "cost", label: "Expenses", align: "r", render: r => money(r.cost) }, { k: "profit", label: PL, align: "r", render: r => `<span class="${r.profit < 0 ? "neg-text" : ""}">${money(r.profit)}</span>` }, { k: "margin", label: "Margin", align: "r", render: r => pct(r.margin) }, { k: "growth", label: "Growth", align: "r", render: r => trendPill(r.growth) }], rows: ents.slice().sort((x, y) => y.rev - x.rev), pageSize: 10, searchKeys: ["name"], exportName: "pnl-by-" + dim, dense: true }); }
    const ex = root.querySelector("#pnlExport"); if (ex) ex.onclick = () => AC.guardExport("Profit & loss (" + gran + ")", per.length * 5, () => { const L = [["Line item", ...per.map(q => q.label)], ["Revenue", ...per.map(q => Math.round(q.rev))], ...(M.has.split ? [["Cost of revenue", ...per.map(q => Math.round(q.cogs))], ["Gross profit", ...per.map(q => Math.round(q.rev - q.cogs))], ["Operating expenses", ...per.map(q => Math.round(q.opex))]] : [["Total expenses", ...per.map(q => Math.round(q.cost))]]), [PL, ...per.map(q => Math.round(q.profit))]]; downloadFile("profit-and-loss-" + gran + ".csv", L.map(r => r.map(v => '"' + String(v).replace(/"/g, '""') + '"').join(",")).join("\r\n"), "text/csv;charset=utf-8"); });
  };
  P.pl = P.reports = P.expenses;

  /* ============================================================
     BUDGET CONTROL
     ============================================================ */
  P.budgets = P.variance = function (root) {
    const c = buildCtx(), M = c.M;
    if (!M.has.cost && !M.has.hasPL) { shell(root, c, "Budget Control", needsPL(c)); return; }
    const dims = ["dept", "category", "region", "product"].filter(k => M.has[k]), bd = c.bdim(), b = c.budget(), t = b.total;
    const unitDiv = fs.cur === "INR" ? 1e7 : 1e6, unitName = fs.cur === "INR" ? "₹ Cr" : E.CURRENCIES[fs.cur].sym + " M";
    const overs = b.rows.filter(r => r.tone === "bad").length, watch = b.rows.filter(r => r.tone === "warn").length;
    const canEdit = !b.hasBudgetCol && can("edit_budget");
    const body = `<div class="fs-kpis fs-kpis-4">
        ${kpi({ label: "Budget", value: money(t.planned), icon: "budget", sub: `<span class="fs-delta flat">${b.hasBudgetCol ? "per budget file" : "set below"}</span>` })}
        ${kpi({ label: "Actual spend", value: money(t.actual), icon: "expense" })}
        ${kpi({ label: "Variance", value: (t.variance > 0 ? "+" : t.variance < 0 ? "−" : "") + money(Math.abs(t.variance)), icon: "variance", tone: t.util != null && t.util - 1 > fs.thr ? "bad" : t.util > 1 ? "warn" : "", sub: t.util == null ? "" : `<span class="fs-delta ${t.variance > 0 ? "bad" : "good"}">${pctSign(t.util - 1)} ${t.variance > 0 ? "over" : "under"} budget</span>` })}
        ${kpi({ label: "Utilisation", value: t.util == null ? "—" : pct(t.util), icon: "scale", sub: `<span class="fs-delta flat">${overs} over · ${watch} watch</span>` })}
      </div>
      <div class="fs-grid">
        ${card("Budget vs actual", chartBox("chBudGroup", 320), { span: 12, right: dims.length > 1 ? seg("bdim", dims.map(d => [d, DIM_PLURAL[d]]), bd) : "" })}
        ${M.has.date ? card("Cumulative spend vs budget", chartBox("chBurn", 480), { span: 12, right: cumChips(b.cum) }) : ""}
        ${card("Budget tracker", tableHost("budTable"), { span: 12, right: `<label class="fs-inline">Flag when over by <select data-fs="thr">${[0.05, 0.10, 0.15, 0.20, 0.25].map(v => `<option value="${v}" ${Math.abs(fs.thr - v) < 1e-9 ? "selected" : ""}>${Math.round(v * 100)}%</option>`).join("")}</select></label>${!b.hasBudgetCol && canEdit ? `<button class="btn btn-g btn-sm" id="budReset">Reset budgets</button>` : ""}` })}
      </div>`;
    shell(root, c, "Budget Control", body); if (!c.recs.length) return;
    budgetBars("chBudGroup", b); const C = col();
    if (document.getElementById("chBurn")) cumulativePlot("chBurn", b.cum, C);
    UI.table({ el: "#budTable", cols: [{ k: "name", label: bd ? DIM_LABEL[bd] : "Scope" }, { k: "planned", label: "Budget", align: "r", render: r => money(r.planned) }, { k: "actual", label: "Actual", align: "r", render: r => money(r.actual) },
      { k: "variance", label: "Variance", align: "r", render: r => `<span class="${r.variance > 0 ? "neg-text" : "pos-text"}">${r.variance > 0 ? "+" : "−"}${money(Math.abs(r.variance))}</span>` },
      { k: "util", label: "Utilisation", align: "r", render: r => r.util == null ? "—" : `<div class="fs-util"><i style="width:${Math.min(100, r.util * 100)}%" class="t-${r.tone}"></i><span>${pct(r.util)}</span></div>` },
      { k: "burn", label: "Monthly run-rate", align: "r", render: r => money(r.burn) }, { k: "proj", label: "Projected full-year", align: "r", render: r => Number.isFinite(r.proj) ? money(r.proj) : "—" },
      { k: "status", label: "Status", render: r => badge(r.tone, r.status) },
      ...(!b.hasBudgetCol ? [{ k: "annual", label: "Annual budget (" + unitName + ")", sort: false, render: r => `<input type="number" step="0.01" min="0" class="fs-input" data-bud="${esc(r.name)}" value="${Number.isFinite(r.annual) ? (r.annual / unitDiv).toFixed(2) : ""}" ${canEdit ? "" : "disabled"}>` }] : [])],
      rows: b.rows, pageSize: 10, searchKeys: ["name"], exportName: "budget-tracker", dense: true });
    const host = root.querySelector("#budTable"); if (host) host.addEventListener("change", e => { const i = e.target.closest("[data-bud]"); if (!i || !canEdit) return; const v = parseFloat(i.value); if (Number.isFinite(v) && v >= 0) { const old = fs.budgets[i.dataset.bud]; fs.budgets[i.dataset.bud] = v * unitDiv; save(); AC.audit("Budget changed", DIM_LABEL[bd] + " · " + i.dataset.bud, (old != null ? money(old) : "baseline") + " → " + money(v * unitDiv)); toast("ok", "Budget updated", i.dataset.bud + ": " + money(v * unitDiv)); route(); } });
    const rs = root.querySelector("#budReset"); if (rs) rs.onclick = () => { fs.budgets = {}; save(); AC.audit("Budget reset", "All budgets", "Reverted to baseline"); route(); };
  };

  /* ============================================================
     FORECAST
     ============================================================ */
  P.forecast = function (root) {
    const c = buildCtx(), M = c.M;
    if (!M.has.date) { shell(root, c, "Forecast", `<div class="fs-card fs-s12"><div class="fs-card-b">${emptyState("A date column is required", `Forecasting needs a date, month or period column.${can("upload") ? ` Map it in <a href="#/data">Data</a>.` : ""}`, "")}</div></div>`); return; }
    const f = c.forecast(), fcost = c.forecastCost(), sc = fs.fcScenario || "base";
    if (!f) { shell(root, c, "Forecast", `<div class="fs-card fs-s12"><div class="fs-card-b">${emptyState("Not enough history", "At least 3 periods of dated revenue are needed.", "")}</div></div>`); return; }
    const sum = k => f.fc.reduce((s, x) => s + x[k], 0), m = f.model, fProfit = fcost ? sum("base") - fcost.fc.reduce((s, x) => s + x.base, 0) : null;
    const tone = m.confidence === "High" ? "ok" : m.confidence === "Medium" ? "warn" : m.confidence === "Low" ? "bad" : "mut";
    const strat = c.strategy(), rk = ["region", "category", "product", "dept"].find(k => strat.dims[k]);
    const body = `<div class="fs-seg-row">${seg("fcScenario", [["base", "Base"], ["opt", "Optimistic"], ["cons", "Conservative"], ["all", "All"]], sc)}</div>
      <div class="fs-kpis fs-kpis-3">
        ${kpi({ label: "Next 12 months revenue", value: money(f.total12), icon: "forecast", sub: `<span class="fs-delta ${f.growth >= 0 ? "good" : "bad"}"><i>${f.growth >= 0 ? "▲" : "▼"}</i>${Math.abs(f.growth * 100).toFixed(1)}% <em>vs last 12M</em></span>` })}
        ${kpi({ label: "Forecast " + profitLabel(M).toLowerCase(), value: fProfit == null ? "—" : money(fProfit), icon: "trendUp", tone: fProfit != null && fProfit < 0 ? "bad" : "", sub: fProfit == null ? "" : `<span class="fs-delta flat">${pct(fProfit / sum("base"))} margin</span>` })}
        ${kpi({ label: "Forecast confidence", value: m.confidence, icon: "shield", tone: tone === "bad" ? "bad" : tone === "warn" ? "warn" : "", sub: `<span class="fs-delta flat">${m.mape == null ? "history too short to test" : "back-test error " + pct(m.mape)}</span>` })}
      </div>
      <div class="fs-grid">
        ${card("Revenue forecast", chartBox("chForecast", 350), { span: 12 })}
        ${rk ? card("Next 12 months by " + DIM_LABEL[rk].toLowerCase(), chartBox("chFcDim", 320), { span: 7 }) : ""}
        ${card("Model", `<dl class="fs-dl"><dt>Method</dt><dd>${esc(m.method)}</dd><dt>History</dt><dd>${m.n} months</dd><dt>Back-test (${m.holdout || 0} months)</dt><dd>${m.mape == null ? "n/a" : "MAPE " + pct(m.mape) + " · MAE " + money(m.mae)}</dd><dt>Scenario range</dt><dd>${money(sum("cons"))} – ${money(sum("opt"))}</dd></dl>`, { span: rk ? 5 : 12 })}
        ${card("Monthly forecast", tableHost("fcTable"), { span: 12 })}
      </div>`;
    shell(root, c, "Forecast", body);
    forecastPlot("chForecast", c, { scenario: sc, hist: 36 }); const C = col();
    if (rk) { const ents = strat.dims[rk].ents.filter(e => Number.isFinite(e.fcTotal)).slice(0, 10); if (ents.length) plot("chFcDim", [{ type: "bar", name: "Last 12 months", x: ents.map(e => e.name), y: ents.map(e => e.fcLast), marker: { color: C.rev, cornerradius: 3 }, customdata: fmtHover(ents.map(e => e.fcLast)), hovertemplate: "<b>%{x}</b><br>Last 12M: %{customdata}<extra></extra>" }, { type: "bar", name: "Next 12 months", x: ents.map(e => e.name), y: ents.map(e => e.fcTotal), marker: { color: C.fc, cornerradius: 3 }, text: ents.map(e => pctSign(e.fcGrowth, 0)), textposition: "outside", cliponaxis: false, customdata: fmtHover(ents.map(e => e.fcTotal)), hovertemplate: "<b>%{x}</b><br>Forecast: %{customdata}<extra></extra>" }], { barmode: "group", bargap: 0.28, yaxis: moneyAxis(ents.flatMap(e => [e.fcLast, e.fcTotal])), xaxis: { automargin: true, tickangle: ents.length > 3 ? -22 : 0 } }); else emptyChart("chFcDim", "Not enough history per segment."); }
    const cb = fcost ? fcost.fc : null;
    UI.table({ el: "#fcTable", cols: [{ k: "label", label: "Month" }, { k: "cons", label: "Conservative", align: "r", render: r => money(r.cons) }, { k: "base", label: "Base", align: "r", render: r => `<b>${money(r.base)}</b>` }, { k: "opt", label: "Optimistic", align: "r", render: r => money(r.opt) }, ...(cb ? [{ k: "cost", label: "Cost (base)", align: "r", render: r => money(r.cost) }, { k: "profit", label: profitLabel(M), align: "r", render: r => `<span class="${r.profit < 0 ? "neg-text" : ""}">${money(r.profit)}</span>` }] : [])], rows: f.fc.map((x, i) => ({ label: E.monthLabel(x.ym), cons: x.cons, base: x.base, opt: x.opt, cost: cb ? cb[i].base : 0, profit: cb ? x.base - cb[i].base : 0 })), pageSize: 12, sortable: false, exportName: "revenue-forecast", dense: true });
  };

  /* ============================================================
     MARKET STRATEGY
     ============================================================ */
  const ACTION = { "Invest & expand": "Increase investment", "Grow, fix margin": "Fix pricing / cost-to-serve", "Defend & harvest": "Defend share, harvest cash", "Reassess": "Reassess or restructure" };
  function narrative(c, d, key) {
    const co = c.agg, L = DIM_LABEL[key].toLowerCase(), out = [];
    const why = e => [Number.isFinite(e.fcGrowth) ? `forecast ${pctSign(e.fcGrowth)} next 12 months` : Number.isFinite(e.growth) ? `${pctSign(e.growth)} recent growth` : null, c.M.has.hasPL ? `${pct(e.margin)} margin vs ${pct(co.margin)} overall` : null, `${pct(e.share)} of revenue`].filter(Boolean).join(" · ");
    const e0 = d.focus[0]; if (e0) { const up = Number.isFinite(e0.fcTotal) && Number.isFinite(e0.fcLast) ? e0.fcTotal - e0.fcLast : null; out.push(`<b>Prioritise ${esc(e0.name)}</b> (score ${e0.score}/100): ${esc(why(e0))}.` + (up != null && up > 0 ? ` Adds about ${money(up)} of revenue over the next 12 months.` : "")); }
    if (d.focus[1]) out.push(`<b>Then ${esc(d.focus[1].name)}</b> (score ${d.focus[1].score}): ${esc(why(d.focus[1]))}.`);
    if (d.fix[0]) out.push(`<b>Fix margin in ${esc(d.fix[0].name)}</b>: growing faster than the median ${L} at ${pct(d.fix[0].margin)} margin.`);
    if (d.harvest[0]) out.push(`<b>Defend ${esc(d.harvest[0].name)}</b>: above-median margin (${pct(d.harvest[0].margin)}), slower growth.`);
    if (d.avoid[0]) out.push(`<b>Reassess ${esc(d.avoid[0].name)}</b>: below-median growth and margin.`);
    return out;
  }
  P.insights = function (root) {
    const c = buildCtx(), M = c.M, st = c.strategy(), keys = ["region", "category", "product", "dept"].filter(k => st.dims[k]);
    if (!keys.length) { shell(root, c, "Market Strategy", `<div class="fs-card fs-s12"><div class="fs-card-b">${emptyState("Not enough segments to compare", "Clear segment filters, or use a dataset with at least two regions, categories, products or departments.", `<button class="btn btn-p btn-sm" data-fsa="reset">Reset filters</button>`)}</div></div>`); return; }
    const key = fs.sdim && keys.includes(fs.sdim) ? fs.sdim : keys[0], d = st.dims[key], nar = narrative(c, d, key), ents = d.top, pl = M.has.hasPL, PL = profitLabel(M);
    const body = `<div class="fs-seg-row">${seg("sdim", keys.map(k => [k, DIM_PLURAL[k]]), key)}</div>
      <div class="fs-grid">
        ${card("Recommendations", `<ul class="fs-narr">${nar.map(t => `<li>${t}</li>`).join("")}</ul>`, { span: 12, right: ME().roleDef.export ? `<button class="btn btn-g btn-sm" id="stBrief">${icon("download", "ic-14")} Download brief</button>` : "" })}
        ${card("Growth vs " + (pl ? "margin" : "share"), chartBox("chQuad", 350), { span: 6 })}
        ${card("Revenue opportunity, next 12 months", chartBox("chOpp", 350), { span: 6 })}
        ${card("Scorecard", tableHost("stratTable"), { span: 12 })}
      </div>`;
    shell(root, c, "Market Strategy", body); const C = col();
    const colorOf = q => ({ "Invest & expand": C.profit, "Grow, fix margin": C.cost, "Defend & harvest": C.rev, "Reassess": C.loss }[q]);
    const pts = ents.filter(e => Number.isFinite(e.blendGrowth) && e.rev > 0);
    if (pts.length) { const mx = Math.max(...pts.map(e => e.rev)); plot("chQuad", [{ type: "scatter", mode: "markers+text", x: pts.map(e => (pl ? e.margin : e.share) * 100), y: pts.map(e => e.blendGrowth * 100), text: pts.map(e => e.name), textposition: "top center", textfont: { size: 10.5 }, marker: { size: pts.map(e => 16 + 44 * Math.sqrt(e.rev / mx)), color: pts.map(e => colorOf(e.quadrant)), opacity: 0.85, line: { color: dark() ? "#101a2c" : "#fff", width: 1.5 } }, customdata: pts.map(e => [e.quadrant, e.score, pctSign(e.blendGrowth), pct(e.margin), money(e.rev)]), hovertemplate: "<b>%{text}</b><br>%{customdata[0]} · score %{customdata[1]}<br>Growth: %{customdata[2]}<br>Margin: %{customdata[3]}<br>Revenue: %{customdata[4]}<extra></extra>" }], { showlegend: false, xaxis: { title: { text: pl ? "Margin %" : "Revenue share %" }, ticksuffix: "%" }, yaxis: { title: { text: "Growth %" }, ticksuffix: "%" }, margin: { l: 58, r: 20, t: 10, b: 48 }, shapes: [{ type: "line", xref: "paper", x0: 0, x1: 1, y0: d.med.medG * 100, y1: d.med.medG * 100, line: { color: C.mute, dash: "dash", width: 1 } }, ...(pl ? [{ type: "line", yref: "paper", y0: 0, y1: 1, x0: d.med.medM * 100, x1: d.med.medM * 100, line: { color: C.mute, dash: "dash", width: 1 } }] : [])] }, pt => applyFocus(key + "::" + pt.text)); } else emptyChart("chQuad", "Growth needs 6+ months of dated history.");
    const opp = ents.filter(e => Number.isFinite(e.fcTotal) && Number.isFinite(e.fcLast)).map(e => ({ name: e.name, v: e.fcTotal - e.fcLast })).sort((a, b) => b.v - a.v).slice(0, 8);
    if (opp.length) hbarPlot("chOpp", opp, "v", M, key, n => applyFocus(key + "::" + n)); else emptyChart("chOpp", "Forecast unavailable for these segments.");
    UI.table({ el: "#stratTable", cols: [{ k: "name", label: DIM_LABEL[key] }, { k: "score", label: "Score", align: "r", render: r => `<div class="fs-util"><i style="width:${r.score}%" class="t-${r.score >= 65 ? "ok" : r.score >= 45 ? "warn" : "bad"}"></i><span>${r.score}</span></div>` }, { k: "quadrant", label: "Verdict", render: r => badge(quadTone(r.quadrant), r.quadrant) }, { k: "rev", label: "Revenue", align: "r", render: r => money(r.rev) }, { k: "share", label: "Share", align: "r", render: r => pct(r.share) }, { k: "fcGrowth", label: "Forecast growth", align: "r", render: r => trendPill(r.fcGrowth) }, ...(pl ? [{ k: "margin", label: "Margin", align: "r", render: r => pct(r.margin) }] : []), { k: "act", label: "Action", sort: false, render: r => `<span class="fs-act">${esc(ACTION[r.quadrant] || "")}</span>` }, { k: "go", label: "", sort: false, render: r => focusBtn(key, r.name) }], rows: ents, pageSize: 10, searchKeys: ["name", "quadrant"], exportName: "market-scorecard-" + key, dense: true });
    bindFocus("#stratTable", applyFocus);
    const br = root.querySelector("#stBrief"); if (br) br.onclick = () => AC.guardExport("Strategy brief", ents.length, () => { const strip = h => h.replace(/<[^>]+>/g, ""); downloadFile("market-strategy-brief.txt", ["MARKET STRATEGY BRIEF", M.name, c.spec.label + " · by " + DIM_PLURAL[key], "", ...nar.map(n => "- " + strip(n)), "", "Score | Verdict | Revenue | Growth | Margin", ...ents.map(e => `${e.name} | ${e.score} | ${e.quadrant} | ${money(e.rev)} | ${pctSign(e.blendGrowth)} | ${pct(e.margin)}`)].join("\n"), "text/plain;charset=utf-8"); });
  };

  /* ============================================================
     STABILITY & BREAK-EVEN
     ============================================================ */
  P.stability = function (root) {
    const c = buildCtx(), M = c.M;
    if (!M.has.hasPL) { shell(root, c, "Stability & Break-even", needsPL(c)); return; }
    const st = c.stability(), be = c.be(); const fixedPct = Math.round((be ? be.fixedShare : 0.35) * 100), tone = st.score == null ? "mut" : st.score >= 80 ? "ok" : st.score >= 65 ? "info" : st.score >= 50 ? "warn" : "bad";
    const body = `<div class="fs-grid">
        ${card("Financial stability", `<div class="fs-stab-big">${ringHTML(st.score, 150)}<div>${badge(tone, st.rating)}${st.flags.length ? `<ul class="fs-flags">${st.flags.slice(0, 3).map(f => `<li>${esc(f)}</li>`).join("")}</ul>` : ""}</div></div>`, { span: 4 })}
        ${card("Score drivers", `<div class="fs-factors">${st.factors.map(f => `<div class="fs-factor"><div class="fs-factor-top"><b>${esc(f.label)}</b><span>${esc(f.value)}</span></div><div class="fs-bar-track"><i class="t-${f.score >= 75 ? "ok" : f.score >= 50 ? "warn" : "bad"}" style="width:${f.score}%"></i></div></div>`).join("")}</div>`, { span: 8 })}
        ${card("Break-even analysis", chartBox("chBE", 430), { span: 8, right: be ? chip("Break-even", Number.isFinite(be.breakEvenRevenue) ? money(be.breakEvenRevenue) : "n/a") + chip(be.marginOfSafety >= 0 ? "Margin of safety" : "Shortfall", pct(Math.abs(be.marginOfSafety)), be.marginOfSafety >= 0.1 ? "good" : "bad") : "" })}
        ${card("Key figures", be ? `<dl class="fs-dl"><dt>Break-even revenue</dt><dd><b>${money(be.breakEvenRevenue)}</b></dd><dt>Actual revenue</dt><dd>${money(be.revenue)}</dd><dt>Margin of safety</dt><dd><b class="${be.marginOfSafety < 0.1 ? "neg-text" : "pos-text"}">${pct(be.marginOfSafety)}</b></dd><dt>Contribution margin</dt><dd>${pct(be.contributionRatio)}</dd><dt>Operating leverage</dt><dd>${be.dol == null ? "n/a" : be.dol.toFixed(2) + "×"}</dd>${be.breakEvenUnits ? `<dt>Break-even units</dt><dd>${Math.round(be.breakEvenUnits).toLocaleString("en-IN")}</dd>` : ""}<dt>Fixed share of cost</dt><dd>${pct(be.fixedShare, 0)} ${badge(be.method === "regression" ? "ok" : be.method === "manual" ? "info" : "warn", be.method === "regression" ? "measured" : be.method === "manual" ? "manual" : "assumed")}</dd></dl>
          <div class="fs-slider"><label for="fxSlider">Fixed cost share <b id="fxVal">${fixedPct}%</b></label><input type="range" id="fxSlider" min="0" max="90" step="1" value="${fixedPct}"><button class="btn btn-g btn-sm" id="fxAuto">Auto-detect</button></div>` : "", { span: 4 })}
        ${card("Stress test", be ? `<div class="fs-stress"><div class="fs-stress-in"><label>Revenue change <b id="srVal"></b><input type="range" id="srSlider" min="-40" max="40" step="1" value="${fs.stressRev}"></label><label>Cost inflation <b id="scVal"></b><input type="range" id="scSlider" min="-20" max="30" step="1" value="${fs.stressCost}"></label></div><div class="fs-stress-out" id="stressOut"></div></div>` : "", { span: 12 })}
      </div>`;
    shell(root, c, "Stability & Break-even", body); if (!c.recs.length || !be) return;
    const C = col(), maxX = Math.max(be.revenue, Number.isFinite(be.breakEvenRevenue) ? be.breakEvenRevenue * 1.4 : 0) * 1.25;
    breakEvenPlot(be, C, maxX);
    const out = root.querySelector("#stressOut"), sr = root.querySelector("#srSlider"), sc = root.querySelector("#scSlider");
    function stress() {
      const r = +sr.value, k = +sc.value; fs.stressRev = r; fs.stressCost = k; save();
      root.querySelector("#srVal").textContent = (r > 0 ? "+" : "") + r + "%"; root.querySelector("#scVal").textContent = (k > 0 ? "+" : "") + k + "%";
      const cur = { revenue: be.revenue, cost: be.cost, profit: be.profit, margin: be.revenue ? be.profit / be.revenue : 0 }, s = E.pnlAt(be, 1 + r / 100, 1 + k / 100), bad = s.profit < 0;
      out.innerHTML = [["Revenue", cur.revenue, s.revenue], ["Expenses", cur.cost, s.cost], [profitLabel(M), cur.profit, s.profit]].map(([l, x, y]) => `<div class="fs-stress-card"><small>${esc(l)}</small><strong class="${y < 0 && l === profitLabel(M) ? "neg-text" : ""}">${money(y)}</strong><span>now ${money(x)}</span></div>`).join("") + `<div class="fs-stress-card"><small>Margin</small><strong>${pct(s.margin)}</strong><span>now ${pct(cur.margin)}</span></div><div class="fs-stress-verdict ${bad ? "bad" : "ok"}">${icon(bad ? "alerts" : "check", "ic-16")}<span>${bad ? "<b>Loss-making</b> in this scenario" : "<b>Remains profitable</b> in this scenario"}</span></div>`;
    }
    sr.oninput = sc.oninput = stress; stress();
    const fx = root.querySelector("#fxSlider"); if (fx) { fx.oninput = () => root.querySelector("#fxVal").textContent = fx.value + "%"; fx.onchange = () => { fs.fixedShare = +fx.value / 100; save(); route(); }; }
    const au = root.querySelector("#fxAuto"); if (au) au.onclick = () => { fs.fixedShare = null; save(); route(); };
  };

  /* ============================================================
     PEOPLE & PAYROLL (restricted: payroll permission)
     ============================================================ */
  P.people = function (root) {
    const c = buildCtx(), M = c.M;
    if (!can("payroll")) { shell(root, c, "People & Payroll", `<div class="fs-card fs-s12"><div class="fs-card-b">${emptyState("Restricted", "Salary and payroll data is available to Finance leadership only.", "")}</div></div>`); return; }
    auditOnce("people", "Viewed payroll data", "People & Payroll", c.spec.label);
    if (!M.has.salary && !M.has.role) { shell(root, c, "People & Payroll", `<div class="fs-card fs-s12"><div class="fs-card-b">${emptyState("No salary or role columns found", `Map Role and Salary columns${can("upload") ? ` in <a href="#/data">Data</a>` : ""}.`, "")}</div></div>`); return; }
    const pay = E.payroll(c.recs), a = c.agg, months = Math.max(1, new Set(c.recs.map(r => r.ym).filter(Number.isFinite)).size), avgHC = a.hc / months, C = col();
    const body = `<div class="fs-kpis fs-kpis-3">
        ${kpi({ label: "Total payroll", value: money(a.salary), icon: "users", sub: a.rev ? `<span class="fs-delta flat">${pct(a.salary / a.rev)} of revenue</span>` : "" })}
        ${kpi({ label: "Average headcount", value: Math.round(avgHC).toLocaleString("en-IN"), icon: "users" })}
        ${kpi({ label: "Average pay per head", value: money(a.hc ? a.salary / a.hc : 0), icon: "scale", sub: `<span class="fs-delta flat">per period</span>` })}
      </div>
      <div class="fs-grid">
        ${M.has.role ? card("Average pay by role", chartBox("chPayRole", 380), { span: 6 }) : ""}
        ${card(M.has.dept ? "Payroll by department" : "Payroll by role", chartBox("chPayMix", 380), { span: M.has.role ? 6 : 12 })}
        ${M.has.date ? card("Payroll as % of revenue", chartBox("chPayTrend", 300), { span: 6 }) : ""}
        ${M.has.region ? card("Payroll by region", chartBox("chPayReg", 300), { span: M.has.date ? 6 : 12 }) : ""}
        ${M.has.role ? card("Roles", tableHost("roleTable"), { span: 12 }) : ""}
      </div>`;
    shell(root, c, "People & Payroll", body); if (!c.recs.length) return;
    if (M.has.role) hbarPlot("chPayRole", pay.roles.map(x => Object.assign({ v: x.avg }, x)).slice(0, 12), "v", M, null, null, ENT[4]);
    const mix = (M.has.dept ? pay.depts : pay.roles).map(x => ({ name: x.name, v: x.salary })).sort((p, q) => q.v - p.v);
    piePlot("chPayMix", mix, "v", M, M.has.dept ? "dept" : "role", M.has.dept ? (n => applyFocus("dept::" + n)) : null, "Payroll");
    if (M.has.date && c.series.length > 1) { const s = c.series; plot("chPayTrend", [{ type: "bar", name: "Payroll", x: monthTicks(s.map(m => m.ym)), y: s.map(m => m.salary), marker: { color: C.plan, opacity: 0.7, cornerradius: 3 }, customdata: fmtHover(s.map(m => m.salary)), hovertemplate: "Payroll: <b>%{customdata}</b><extra></extra>" }, { type: "scatter", mode: "lines+markers", name: "% of revenue", yaxis: "y2", x: monthTicks(s.map(m => m.ym)), y: s.map(m => m.rev ? m.salary / m.rev * 100 : 0), line: { color: C.cost, width: 2.4 }, marker: { size: 4 }, hovertemplate: "%{y:.1f}% of revenue<extra></extra>" }], { yaxis: moneyAxis(s.map(m => m.salary)), yaxis2: { overlaying: "y", side: "right", ticksuffix: "%", showgrid: false, automargin: true }, xaxis: { type: "category", nticks: 8 }, hovermode: "x unified" }); } else if (M.has.date) emptyChart("chPayTrend", "At least two periods are needed.");
    if (M.has.region) hbarPlot("chPayReg", pay.regions.map(x => ({ name: x.name, v: x.salary })).sort((p, q) => q.v - p.v), "v", M, "region", n => applyFocus("region::" + n));
    if (M.has.role) { const tot = pay.roles.reduce((s, r) => s + r.salary, 0); UI.table({ el: "#roleTable", cols: [{ k: "name", label: "Role" }, { k: "avg", label: "Average pay", align: "r", render: r => money(r.avg) }, { k: "hc", label: "Avg headcount", align: "r", render: r => Math.round(r.hc / months).toLocaleString("en-IN") }, { k: "salary", label: "Total payroll", align: "r", render: r => money(r.salary) }, { k: "share", label: "Share", align: "r", render: r => pct(r.share) }], rows: pay.roles.map(r => Object.assign({}, r, { share: tot ? r.salary / tot : 0 })), pageSize: 10, searchKeys: ["name"], exportName: "payroll-by-role", dense: true }); }
  };

  /* ============================================================
     DATA — upload, mapping, quality (upload permission)
     ============================================================ */
  function sampleCSV() { const d = E.demoData(), q = v => { const s = String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }; return [d.columns.join(","), ...d.rows.map(r => r.map(q).join(","))].join("\n"); }
  P.data = P.quality = function (root) {
    const c = buildCtx(), M = c.M, raw = rawData(), hasUser = !!(A.DATASET && Array.isArray(A.DATASET.rows)), q = M.quality;
    const colOpts = key => `<option value="-1">— not mapped —</option>` + raw.columns.map((n, i) => `<option value="${i}" ${M.mapping[key] === i ? "selected" : ""}>${esc(n)}</option>`).join("");
    const sample = i => { const s = []; for (const r of raw.rows) { const v = r[i]; if (v != null && String(v).trim() !== "" && !s.includes(String(v))) { s.push(String(v)); if (s.length >= 3) break; } } return s.map(x => esc(x.slice(0, 18))).join(" · "); };
    const mapRows = E.FIELD_DEFS.map(def => `<tr><td><b>${esc(def.label)}</b></td><td><select class="fs-sel" data-map="${def.key}">${colOpts(def.key)}</select></td><td>${M.mapping[def.key] >= 0 ? sample(M.mapping[def.key]) : "—"}</td><td>${M.mapping[def.key] >= 0 ? badge("ok", "Mapped") : badge(def.key === "revenue" ? "bad" : "mut", def.key === "revenue" ? "Required" : "—")}</td></tr>`).join("");
    const body = `<div class="fs-grid">
      ${card("Dataset", `<div class="fs-drop" id="fsDrop" tabindex="0" role="button" aria-label="Upload dataset"><div class="fs-drop-ic">${icon("upload", "ic-24")}</div><div><b>Drop a CSV, XLSX, TSV or JSON file, or click to browse</b><p>Maximum 25 MB. Only the CFO can replace an active dataset; previous versions are retained by the backend when enabled.</p></div></div><div class="fs-data-actions"><button class="btn btn-s btn-sm" id="fsSample">Download sample file</button>${hasUser ? `<button class="btn btn-s btn-sm" id="fsToggleDemo">${fs.useDemo ? "Use uploaded dataset" : "Use sample dataset"}</button>` : ""}</div><input type="file" id="fsDropInput" accept=".csv,.xlsx,.tsv,.json,.txt" hidden>`, { span: 12 })}
      ${card("Reporting settings", `<div class="fs-settings"><label class="fs-f"><span>Currency</span><select data-fs="cur">${Object.entries(E.CURRENCIES).map(([k, v]) => `<option value="${k}" ${fs.cur === k ? "selected" : ""}>${esc(v.name)}</option>`).join("")}</select></label><label class="fs-f"><span>Amounts in file are in</span><select data-fs="scale">${[[1, "Full units"], [1000, "Thousands"], [1e6, "Millions"], [1e7, "Crores"], [1e5, "Lakhs"]].map(([v, l]) => `<option value="${v}" ${fs.scale === v ? "selected" : ""}>${l}</option>`).join("")}</select></label><label class="fs-f"><span>Fiscal year starts</span><select data-fs="fyStart">${[[0, "January"], [3, "April"], [6, "July"], [9, "October"]].map(([v, l]) => `<option value="${v}" ${fs.fyStart === v ? "selected" : ""}>${l}</option>`).join("")}</select></label></div>`, { span: 5 })}
      ${card("Data quality", `<dl class="fs-dl"><dt>Rows × columns</dt><dd>${q.rows.toLocaleString("en-IN")} × ${q.cols}</dd><dt>Completeness</dt><dd>${pct(q.completeness)} ${q.completeness < 0.9 ? badge("warn", "Review") : badge("ok", "Good")}</dd><dt>Duplicate rows</dt><dd>${q.duplicates.toLocaleString("en-IN")} ${q.duplicates ? badge("warn", "Review") : badge("ok", "None")}</dd><dt>Date coverage</dt><dd>${M.minYM != null ? esc(E.monthLabel(M.minYM) + " – " + E.monthLabel(M.maxYM)) : "No date column"}</dd><dt>Fiscal years</dt><dd>${M.fys.length ? M.fys.map(y => E.fyLabel(y, M.fyStart)).join(", ") : "—"}</dd></dl>`, { span: 7 })}
      ${card("Column mapping", `<div class="table-wrap"><table class="fs-map"><thead><tr><th>Field</th><th>Column</th><th>Sample</th><th>Status</th></tr></thead><tbody>${mapRows}</tbody></table></div>`, { span: 12, right: `<button class="btn btn-g btn-sm" id="fsRemap">Re-detect</button>` })}
      ${card("Source records", tableHost("rawTable"), { span: 12 })}
    </div>`;
    shell(root, c, "Data", body);
    const drop = root.querySelector("#fsDrop"), inp = root.querySelector("#fsDropInput");
    if (drop) { drop.onclick = () => inp.click(); drop.onkeydown = e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); inp.click(); } }; drop.ondragover = e => { e.preventDefault(); drop.classList.add("is-over"); }; drop.ondragleave = () => drop.classList.remove("is-over"); drop.ondrop = e => { e.preventDefault(); drop.classList.remove("is-over"); const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]; if (f) handleFile(f); }; inp.onchange = () => { const f = inp.files && inp.files[0]; inp.value = ""; handleFile(f); }; }
    const sm = root.querySelector("#fsSample"); if (sm) sm.onclick = () => downloadFile("sample-management-accounts.csv", sampleCSV(), "text/csv;charset=utf-8");
    const td = root.querySelector("#fsToggleDemo"); if (td) td.onclick = () => { fs.useDemo = !fs.useDemo; fs.mapSig = ""; fs.mapping = null; save(); modelCache = null; AC.audit("Dataset switched", fs.useDemo ? "Sample dataset" : "Uploaded dataset", ""); route(); };
    root.querySelectorAll("[data-map]").forEach(s => s.addEventListener("change", () => { fs.mapping = Object.assign({}, fs.mapping, { [s.dataset.map]: +s.value }); delete fs.mapping._revenueFallback; save(); AC.audit("Column mapping changed", s.dataset.map, +s.value >= 0 ? raw.columns[+s.value] : "unmapped"); route(); }));
    const rm = root.querySelector("#fsRemap"); if (rm) rm.onclick = () => { fs.mapping = E.autoMap(raw.columns, raw.rows); save(); AC.audit("Column mapping reset", "All fields", "Auto-detect"); route(); };
    UI.table({ el: "#rawTable", cols: raw.columns.map((n, i) => ({ k: "c" + i, label: n, sort: false, render: r => esc(String(r["c" + i] == null ? "" : r["c" + i]).slice(0, 40)) })).slice(0, 14), rows: raw.rows.slice(0, 200).map(r => { const o = {}; r.forEach((v, i) => o["c" + i] = v); return o; }), pageSize: 8, dense: true });
  };

  /* ============================================================
     ALERTS · AUDIT LOG · SETTINGS
     ============================================================ */
  P.alerts = function (root) { const c = buildCtx(), al = c.alerts(); shell(root, c, "Alerts", `<div class="fs-grid">${card(al.length + " open exception" + (al.length === 1 ? "" : "s"), alertList(al, 50), { span: 12 })}</div>`); };

  P.audit = function (root) {
    const list = AC.auditList(), u = ME(); AC.audit("Viewed audit log", "Audit Log", "");
    const fmt = t => new Date(t).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
    root.innerHTML = `<main class="fs-page"><div class="fs-head"><div class="fs-head-copy"><h1>Audit Log</h1><div class="fs-meta"><span>${list.length} events recorded on this device</span><span>Newest first</span></div></div></div><div class="fs-grid">${card("Activity", tableHost("audTable"), { span: 12 })}</div></main>`;
    UI.table({ el: "#audTable", cols: [{ k: "t", label: "Time", render: r => fmt(r.t) }, { k: "user", label: "User", render: r => `<b>${esc(r.user)}</b><div class="muted2 small">${esc(r.role)}</div>` }, { k: "action", label: "Action" }, { k: "entity", label: "Item" }, { k: "detail", label: "Detail" }, { k: "status", label: "Status", render: r => badge(r.status === "Success" ? "ok" : r.status === "Denied" ? "bad" : "warn", r.status) }], rows: list, pageSize: 15, searchKeys: ["user", "action", "entity", "detail", "status"], exportName: "audit-log", dense: true });
  };

  P.settings = function (root) {
    const c = buildCtx(), u = ME(), pol = u.roleDef.export, used = AC.quota(u);
    const theme = S.theme || "light";
    const body = `<div class="fs-grid">
      ${card("Profile", `<dl class="fs-dl"><dt>Name</dt><dd>${esc(u.name)}</dd><dt>Title</dt><dd>${esc(u.title)}</dd><dt>Email</dt><dd>${esc(u.email)}</dd><dt>Role</dt><dd>${esc(u.roleLabel)}</dd><dt>Data scope</dt><dd>${esc(AC.scopeText(u))}</dd></dl>`, { span: 6 })}
      ${card("Appearance", `<div class="seg" id="thSeg">${[["light", "Light"], ["dark", "Dark"]].map(([k, l]) => `<button data-v="${k}" class="${theme === k ? "active" : ""}">${l}</button>`).join("")}</div>`, { span: 6 })}
      ${card("Access & limits", `<dl class="fs-dl"><dt>Pages</dt><dd>${AC.ALL_PAGES.filter(p => AC.canView(u, p) && p !== "settings").map(p => esc((window.APP.TITLES[p] || [0, p])[1])).join(", ")}</dd><dt>Edit budgets</dt><dd>${can("edit_budget") ? "Yes" : "No"}</dd><dt>Upload data</dt><dd>${can("upload") ? "Yes" : "No"}</dd><dt>Payroll data</dt><dd>${can("payroll") ? "Yes" : "No"}</dd><dt>Export limit</dt><dd>${pol.rows.toLocaleString("en-IN")} rows · ${pol.perDay}/day (${used} used today)</dd><dt>Session</dt><dd>Signs out after ${AC.SESSION_MINUTES} minutes idle</dd></dl>`, { span: 6 })}
      ${card("Reporting", can("upload") ? `<div class="fs-settings"><label class="fs-f"><span>Currency</span><select data-fs="cur">${Object.entries(E.CURRENCIES).map(([k, v]) => `<option value="${k}" ${fs.cur === k ? "selected" : ""}>${esc(v.name)}</option>`).join("")}</select></label><label class="fs-f"><span>Fiscal year starts</span><select data-fs="fyStart">${[[0, "January"], [3, "April"], [6, "July"], [9, "October"]].map(([v, l]) => `<option value="${v}" ${fs.fyStart === v ? "selected" : ""}>${l}</option>`).join("")}</select></label></div>` : `<dl class="fs-dl"><dt>Currency</dt><dd>${esc(fs.cur)}</dd><dt>Fiscal year starts</dt><dd>${esc(E.MONTHS[fs.fyStart][0].toUpperCase() + E.MONTHS[fs.fyStart].slice(1))}</dd></dl>`, { span: 6 })}
    </div>`;
    root.innerHTML = `<main class="fs-page"><div class="fs-head"><div class="fs-head-copy"><h1>Settings</h1><div class="fs-meta"><span>${esc(AC.COMPANY)}</span></div></div></div>${body}</main>`;
    wire(root, c);
    root.querySelectorAll("#thSeg button").forEach(b => b.onclick = () => { S.theme = b.dataset.v; UI.persist(); UI.applyTheme(); setTimeout(() => window.APP.route(true), 60); });
  };

  /* ---------------- saved views ---------------- */
  function openViews() {
    const presets = { "Last 12 months": { range: "12m" }, "Fiscal year to date": { range: "ytd" }, "Last quarter": { range: "3m" }, "All time": { range: "all" } }, all = Object.assign({}, presets, fs.views), keys = ["range", "from", "to", "fy", "q", "region", "dept", "category", "product"];
    const scoped = ME().scope || {};
    const m = UI.modal({ title: "Saved views", size: "sm", body: `<div class="saved-views" style="flex-direction:column;align-items:stretch">${Object.keys(all).map(k => `<button class="view-chip" data-v="${esc(k)}" style="text-align:left;padding:10px 13px">${esc(k)}</button>`).join("")}<div class="row" style="margin-top:10px"><button class="btn btn-g btn-sm" id="vSave">${icon("plus", "ic-14")} Save current filters</button></div></div>` });
    m.body.querySelectorAll("[data-v]").forEach(b => b.onclick = () => { const v = all[b.dataset.v]; keys.forEach(k => fs[k] = ""); fs.range = "all"; Object.assign(fs, v); save(); m.close(); route(); });
    m.body.querySelector("#vSave").onclick = () => { const name = prompt("Name this view:", "My view"); if (!name) return; fs.views[name] = Object.fromEntries(keys.map(k => [k, fs[k]])); save(); m.close(); toast("ok", "View saved", name); };
  }

  /* ---------------- shell integration ---------------- */
  function syncNotifs() {
    try {
      const c = buildCtx(), list = c.alerts();
      A.NOTIFS = list.slice(0, 8).map((a, i) => { const n = { id: i + 1, type: a.sev === "high" ? "bad" : a.sev === "med" ? "warn" : "info", icon: a.icon || "alerts", title: esc(a.title), body: esc(a.body), time: c.spec.label, link: a.link }; Object.defineProperty(n, "read", { enumerable: true, get() { return !!fs.read[a.id]; }, set(v) { fs.read[a.id] = !!v; save(); } }); return n; });
    } catch (e) { console.warn("Notification sync failed", e); A.NOTIFS = A.NOTIFS || []; }
  }
  function searchIndex() {
    const c = buildCtx(), M = c.M, u = ME(); const pages = [["Overview", "dashboard"], ["Performance", "products"], ["Profit & Loss", "expenses"], ["Budget Control", "budgets"], ["Forecast", "forecast"], ["Market Strategy", "insights"], ["Stability & Break-even", "stability"], ["People & Payroll", "people"], ["Alerts", "alerts"], ["Audit Log", "audit"], ["Data & Mapping", "data"]].filter(([, id]) => AC.canView(u, id));
    const groups = [{ name: "Pages", icon: "reports", items: pages.map(([t, id]) => ({ title: t, meta: "Page", hash: "#/" + id })) }];
    ["region", "category", "dept", "product"].forEach(k => { if (M.has[k] && M.dims[k].length > 1) groups.push({ name: DIM_PLURAL[k], icon: k === "region" ? "region" : k === "product" ? "product" : "users", items: M.dims[k].slice(0, 60).map(v => ({ title: v, meta: "Filter by " + DIM_LABEL[k].toLowerCase(), hash: "#/dashboard", focus: k + "::" + v })) }); });
    return groups;
  }
  window.FSUI = { openViews, syncNotifs, searchIndex, getCtx: buildCtx, fs: () => fs, focus: applyFocus };
})();
