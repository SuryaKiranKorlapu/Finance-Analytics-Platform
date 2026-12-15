/* ============================================================
   FINANCE ANALYTICS PLATFORM — shell · router · access control · global chrome
   ============================================================ */
(function () {
  "use strict";
  const { icon, toast, modal, drawer, menu, delta, S, persist, esc, initials } = window.UI;
  const A = window.AV;
  window.AV.pages = window.AV.pages || {};

  /* ---------------- navigation model ---------------- */
  const NAV = [
    { group: "Workspace", items: [
      { id: "dashboard", label: "Overview", icon: "dashboard", hash: "#/dashboard" },
      { id: "products", label: "Performance", icon: "product", hash: "#/products" },
      { id: "expenses", label: "Profit & Loss", icon: "reports", hash: "#/expenses" },
      { id: "budgets", label: "Budget Control", icon: "budget", hash: "#/budgets" },
      { id: "forecast", label: "Forecast", icon: "forecast", hash: "#/forecast" },
      { id: "insights", label: "Market Strategy", icon: "insights", hash: "#/insights" },
      { id: "stability", label: "Stability & Break-even", icon: "shield", hash: "#/stability" },
      { id: "people", label: "People & Payroll", icon: "users", hash: "#/people" },
    ]},
    { group: "Data & Alerts", items: [
      { id: "alerts", label: "Alerts", icon: "alerts", hash: "#/alerts", badge: () => (A.NOTIFS || []).filter(n => !n.read && n.type === "bad").length },
      { id: "audit", label: "Audit Log", icon: "quality", hash: "#/audit" },
      { id: "users", label: "Users & Records", icon: "users", hash: "#/users" },
      { id: "data", label: "Data & Mapping", icon: "data", hash: "#/data" },
      { id: "work", label: "Work Assignments", icon: "users", hash: "#/work" },
    ]},
  ];
  const TITLES = {
    dashboard: ["Workspace", "Overview"], revenue: ["Workspace", "Performance"], expenses: ["Finance", "Profit & Loss"], products: ["Workspace", "Performance"],
    regions: ["Workspace", "Performance"], profitability: ["Workspace", "Performance"], budgets: ["Finance", "Budget Control"], variance: ["Finance", "Budget Control"],
    forecast: ["Planning", "Forecast"], reports: ["Finance", "Profit & Loss"], pl: ["Finance", "Profit & Loss"], insights: ["Intelligence", "Market Strategy"],
    stability: ["Risk", "Stability & Break-even"], people: ["People", "People & Payroll"], alerts: ["Intelligence", "Alerts"], data: ["Data", "Data & Mapping"], visualizer: ["Analytics", "Dataset Visualizer"], work: ["Collaboration", "Work Assignments"], quality: ["Data", "Data & Mapping"], audit: ["Governance", "Audit Log"], users: ["Governance", "Users & Records"], settings: ["Administration", "Settings"],
  };

  /* ---------------- auth / access ---------------- */
  const AC = window.ACCESS;
  const me = () => AC.current();
  const ROLES = AC.USERS;
  function can(action) {
    const u = me(); if (!u) return false;
    if (action === "write") return AC.can(u, "edit_budget") || AC.can(u, "upload");
    return AC.can(u, action);
  }
  const canSee = id => AC.canView(me(), id);
  const roleLabel = () => { const u = me(); return u ? u.roleLabel : ""; };

  /* ---------------- shell ---------------- */
  const appEl = document.getElementById("app");
  function sidebarHTML(activeId) {
    return `<aside class="sidebar" aria-label="Primary navigation">
      <div class="sb-head">
        <div class="logo-mark">F</div>
        <div class="sb-name"><b>Finance Analytics Platform</b><span>Reporting &amp; Budget Tracking</span></div>
        <button class="sb-collapse" id="sbCollapse" aria-label="Collapse sidebar" title="Collapse / expand sidebar"><svg viewBox="0 0 24 24"><path d="M15 18l-6-6 6-6"/></svg></button>
      </div>
      <nav class="sb-nav">
        ${NAV.map(g => ({ group: g.group, items: g.items.filter(it => canSee(it.id)) })).filter(g => g.items.length).map(g => `<div class="sb-group" role="group" aria-label="${g.group}">
          <div class="sb-group-label">${g.group}</div>
          ${g.items.map(it => {
            const active = activeId === it.id;
            const badge = it.badge ? it.badge() : 0;
            return `<button class="sb-link ${active ? "active" : ""}" data-hash="${it.hash}" aria-current="${active ? "page" : "false"}">
              ${icon(it.icon)}<span class="sb-label">${it.label}</span>${badge ? `<span class="sb-badge">${badge}</span>` : ""}</button>`;
          }).join("")}</div>`).join("")}
      </nav>
      <div class="sb-foot">
        <button class="sb-link" id="helpBtn">${icon("help")}<span class="sb-label">Help &amp; Support</span></button>
        <button class="sb-link sb-signout" id="sbSignOut" type="button">${icon("logout")}<span class="sb-label">Sign out</span></button>
        <button class="u-chip" id="sideUser">
          <span class="avatar">${initials(S.user.name)}</span>
          <span class="u-meta"><b>${esc(S.user.name)}</b><span>${esc(roleLabel())}</span></span>
        </button>
      </div></aside>`;
  }
  function topbarHTML(crumb, title) {
    return `<header class="topbar">
      <button class="tb-btn hamb" id="hamb" aria-label="Open navigation">${icon("menu")}</button>
      <div class="tb-page">
        <div class="crumb"><a href="#/dashboard">Finance Analytics</a><span>/</span><span>${crumb}</span></div>
        <div class="page-title">${title}</div>
      </div>
      <div class="tb-search" id="searchOpen" role="button" tabindex="0" aria-label="Search">
        ${icon("search", "ic-16")}<span class="ph" style="font-size:13px;color:var(--text-4);flex:1">Search pages, regions, products, departments…</span><span class="kbd">Ctrl K</span>
      </div>
      <div class="tb-right">
        <button class="theme-switch" id="themeSwitch" role="switch" aria-checked="${S.theme === "dark"}" aria-label="Dark mode" title="Switch light / dark theme">
          <span class="stars"></span><span class="knob">
            <svg class="sun" viewBox="0 0 24 24"><circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.2 5.2l1.6 1.6M17.2 17.2l1.6 1.6M18.8 5.2l-1.6 1.6M6.8 17.2l-1.6 1.6" fill="none"/></svg>
            <svg class="moon" viewBox="0 0 24 24"><path d="M20.5 14.3A8.5 8.5 0 0 1 9.7 3.5a8.5 8.5 0 1 0 10.8 10.8Z"/></svg>
          </span></button>
        <button class="tb-btn" id="viewsBtn" aria-label="Saved views" title="Saved filter views">${icon("filter")}</button>
        <button class="tb-btn" id="bellBtn" aria-label="Notifications" style="position:relative">${icon("bell")}${unread() ? `<span class="dot-badge">${unread()}</span>` : ""}</button>
        <button class="tb-btn" id="helpBtn2" aria-label="Help">${icon("help")}</button>
        <div class="tb-div"></div>
        <button class="u-menu-btn" id="userBtn">
          <span class="avatar">${initials(S.user.name)}</span>
          <span class="u-meta"><b>${esc(S.user.name)}</b><span>${esc(roleLabel())}</span></span>
          ${icon("chevronDown", "ic-14")}
        </button>
      </div></header>`;
  }
  const unread = () => A.NOTIFS.filter(n => !n.read).length;

  function wireChrome(activeId) {
    document.querySelectorAll(".sb-link[data-hash]").forEach(b => b.onclick = () => {
      location.hash = b.dataset.hash;
      appEl.classList.remove("sb-open");
    });
    const ts = document.getElementById("themeSwitch");
    if (ts) ts.onclick = () => {
      S.theme = S.theme === "dark" ? "light" : "dark"; persist(); window.UI.applyTheme();
      ts.setAttribute("aria-checked", String(S.theme === "dark"));
      setTimeout(() => route(true), 80); // redraw charts with the new palette
    };
    const sc = document.getElementById("sbCollapse");
    if (sc) sc.onclick = () => { const on = appEl.classList.toggle("sb-collapsed"); try { localStorage.setItem("av.sbCollapsed", on ? "1" : "0"); } catch (e) { /* ignore */ } sc.setAttribute("aria-label", on ? "Expand sidebar" : "Collapse sidebar"); };
    const hamb = document.getElementById("hamb"); if (hamb) hamb.onclick = () => appEl.classList.toggle("sb-open");
    const scrim = document.querySelector(".sb-scrim"); if (scrim) scrim.onclick = () => appEl.classList.remove("sb-open");
    const vb = document.getElementById("viewsBtn"); if (vb) vb.onclick = openViews;
    const bell = document.getElementById("bellBtn"); if (bell) bell.onclick = openNotifs;
    const h1 = document.getElementById("helpBtn"), h2 = document.getElementById("helpBtn2");
    if (h1) h1.onclick = openHelp; if (h2) h2.onclick = openHelp;
    const so2 = document.getElementById("sbSignOut"); if (so2) so2.onclick = () => signOut(false);
    const su = document.getElementById("sideUser"); if (su) su.onclick = openAccess;
    const ub = document.getElementById("userBtn");
    if (ub) ub.onclick = e => { e.stopPropagation(); menu(ub, [
      { id: "access", icon: "shield", label: "My access", action: openAccess },
      { id: "profile", icon: "users", label: "Profile & settings", action: () => location.hash = "#/settings" },
      { id: "views", icon: "filter", label: "Saved filter views", action: openViews },
      { id: "help", icon: "help", label: "Help & support", action: openHelp },
      "hr",
      { id: "signout", icon: "logout", label: "Sign out", danger: true, action: () => signOut(false) },
    ], "right"); };
    const so = document.getElementById("searchOpen");
    if (so) { so.onclick = openSearch; so.onkeydown = e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openSearch(); } }; }
    // mobile bottom nav
    const bn = document.getElementById("bnav");
    if (bn) bn.querySelectorAll("button").forEach(b => b.onclick = () => {
      const h = b.dataset.hash; if (h === "more") { openMore(); return; }
      location.hash = h;
    });
  }
  function openMore() {
    const items = [{ id: "expenses", label: "Profit & Loss", icon: "reports", hash: "#/expenses" }, { id: "insights", label: "Market Strategy", icon: "insights", hash: "#/insights" }, { id: "stability", label: "Stability & Break-even", icon: "shield", hash: "#/stability" }, { id: "people", label: "People & Payroll", icon: "users", hash: "#/people" }, { id: "alerts", label: "Alerts", icon: "alerts", hash: "#/alerts" }, { id: "data", label: "Upload dataset & mapping", icon: "data", hash: "#/data" }, { id: "settings", label: "Settings", icon: "settings", hash: "#/settings" }];
    const m = modal({ title: "All sections", size: "sm", body: items.filter(it => canSee(it.id)).map(it => `<div class="sr-item" data-h="${it.hash}">${icon(it.icon)}<b>${it.label}</b><span>${it.hash}</span></div>`).join("") });
    m.body.querySelectorAll(".sr-item").forEach(el => el.onclick = () => { location.hash = el.dataset.h; m.close(); });
  }

  /* ---------------- router ---------------- */
  function parseHash() {
    const h = location.hash || "#/dashboard";
    const [path, query] = h.split("?");
    const id = path.replace("#/", "") || "dashboard";
    return { id, query: new URLSearchParams(query || "") };
  }
  function deniedPage(id) {
    return function (root) {
      const t = (TITLES[id] || [0, id])[1]; AC.audit("Access denied", t, "Role: " + roleLabel(), "Denied");
      root.innerHTML = `<main class="fs-page"><section class="fs-card fs-s12"><div class="fs-card-b"><div class="fs-empty"><div class="e-ico">${icon("shield", "ic-24")}</div><b>Access restricted</b><p>The ${esc(roleLabel())} role does not include <b>${esc(t)}</b>. Contact the CFO or FP&amp;A team if you need access.</p><a class="btn btn-p btn-sm" href="#/dashboard">Back to Overview</a></div></div></section></main>`;
    };
  }
  let currentPage = null;
  function route(soft) {
    const { id, query } = parseHash();
    // Shared work is server-backed. Stop here, before showing a form that cannot submit,
    // when a remembered browser profile was opened in a new tab without its tab-scoped token.
    if (id === "work" && !sessionStorage.getItem("av.apiToken") && sessionStorage.getItem("av.localDemo") !== "1") {
      location.replace("index.html?requireApi=1");
      return;
    }
    const canon = AC.PAGE_ALIAS[id] || id;
    const allowed = canSee(canon);
    const page = allowed ? (A.pages[id] || A.pages.dashboard) : deniedPage(canon);
    const uiId = (id === "data" && query.get("tab") === "quality") ? "quality" : canon;
    const [crumb, title] = TITLES[uiId] || TITLES.dashboard;
    document.title = title + " · Finance Analytics Platform";
    if (window.FSUI) window.FSUI.syncNotifs();
    document.getElementById("chrome").innerHTML = topbarHTML(crumb, title);
    const sb = document.querySelector(".sidebar");
    if (sb) sb.outerHTML = sidebarHTML(uiId);
    const bn = document.getElementById("bnav");
    if (bn) bn.querySelectorAll("button").forEach(b => b.classList.toggle("active", (b.dataset.hash || "").includes(id)));
    wireChrome(id);
    const content = document.getElementById("content");
    content.innerHTML = "";
    document.removeEventListener("click", closePopovers);
    currentPage = page(content, query, soft);
    document.addEventListener("click", closePopovers);
    if (!soft) window.scrollTo({ top: 0 });
  }
  function closePopovers() { document.querySelectorAll(".dd.open").forEach(d => { const host = d.parentElement; if (host && !host.contains(document.activeElement) && !host.classList.contains("dd")) d.remove(); }); }
  window.addEventListener("hashchange", () => route(false));

  /* ---------------- global search ---------------- */
  function openSearch() {
    const idx = buildSearchIndex();
    const m = modal({ size: "sm", body: `<div class="sr-input">${icon("search")}<input id="srIn" placeholder="Search pages, regions, products, departments, alerts…" aria-label="Search" autocomplete="off"><span class="kbd" style="font-size:10.5px;color:var(--text-4);border:1px solid var(--border);border-radius:5px;padding:1px 5px">ESC</span></div>
      <div class="sr-body" id="srBody"></div>
      <div class="sr-foot"><span>↑↓ to navigate</span><span>Enter to open</span><span style="margin-left:auto">Finance Analytics Search · v2.4</span></div>` });
    const inp = m.el.querySelector("#srIn"), body = m.el.querySelector("#srBody");
    let sel = 0;
    function results(q) {
      if (!q) return idx.map(g => ({ ...g, items: g.items.slice(0, 3) }));
      const out = [];
      idx.forEach(g => {
        const hits = g.items.filter(it => (it.title + " " + it.meta).toLowerCase().includes(q.toLowerCase())).slice(0, 4);
        if (hits.length) out.push({ ...g, items: hits });
      });
      return out;
    }
    function draw() {
      const groups = results(inp.value.trim());
      sel = 0;
      const total = groups.reduce((s, g) => s + g.items.length, 0);
      body.innerHTML = groups.length ? groups.map(g => `
        <div class="sr-group">${g.icon ? "" : ""}${g.name}</div>
        ${g.items.map((it, i) => `<div class="sr-item ${g === groups[0] && i === 0 ? "sel" : ""}" data-h="${it.hash}" data-f="${esc(it.focus || "")}" data-t="${esc(it.title)}">${icon(g.icon)}<b>${esc(it.title)}</b><span>${esc(it.meta)}</span></div>`).join("")}`).join("")
        : `<div class="empty" style="padding:30px"><div class="e-ico">${icon("search")}</div><b>No results for “${esc(inp.value)}”</b><p>Check the spelling or search for products, reports, departments or transactions.</p><button class="btn btn-s btn-sm" id="srReset">Clear search</button></div>`;
      const rs = body.querySelector("#srReset"); if (rs) rs.onclick = () => { inp.value = ""; draw(); };
      body.querySelectorAll(".sr-item").forEach(el => {
        el.onmouseenter = () => { body.querySelectorAll(".sr-item").forEach(x => x.classList.remove("sel")); el.classList.add("sel"); };
        el.onclick = () => { m.close(); if (el.dataset.f && window.FSUI) window.FSUI.focus(el.dataset.f); location.hash = el.dataset.h; };
      });
    }
    draw();
    inp.focus();
    inp.addEventListener("input", draw);
    inp.addEventListener("keydown", e => {
      const items = [...body.querySelectorAll(".sr-item")];
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        if (!items.length) return;
        sel = (sel + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
        items.forEach((x, i) => x.classList.toggle("sel", i === sel));
        items[sel].scrollIntoView({ block: "nearest" });
      } else if (e.key === "Enter" && items[sel]) { m.close(); if (items[sel].dataset.f && window.FSUI) window.FSUI.focus(items[sel].dataset.f); location.hash = items[sel].dataset.h; }
    });
  }
  function buildSearchIndex() {
    return window.FSUI ? window.FSUI.searchIndex() : [];
  }

  /* ---------------- notifications drawer ---------------- */
  function openNotifs() {
    const d = drawer({
      title: "Notifications", sub: unread() + " unread",
      body: `<div style="display:flex;gap:7px;margin-bottom:12px">
          <button class="btn btn-g btn-sm" id="nRead">Mark all as read</button>
          <button class="btn btn-g btn-sm" id="nClear">Clear all</button>
        </div><div id="nList"></div>`,
      onClose: () => {},
    });
    const list = d.body.querySelector("#nList");
    function draw() {
      list.innerHTML = A.NOTIFS.length ? A.NOTIFS.map(n => `
        <div class="n-item ${n.read ? "" : "unread"}" data-id="${n.id}">
          <div class="n-ic ${n.type}">${icon(n.icon)}</div>
          <div style="flex:1;min-width:0"><b>${n.title}</b><p>${n.body}</p><time>${n.time}</time></div>
          ${n.read ? "" : '<span style="color:var(--primary);margin-top:4px">' + icon("dot", "ic-14") + "</span>"}
        </div>`).join("") : `<div class="empty"><div class="e-ico">${icon("bell")}</div><b>You're all caught up</b><p>New alerts, forecasts and import results will appear here.</p></div>`;
      list.querySelectorAll(".n-item").forEach(el => el.onclick = () => {
        const n = A.NOTIFS.find(x => x.id === +el.dataset.id);
        n.read = true;
        location.hash = n.link;
        d.close();
        const b = document.getElementById("bellBtn");
        if (b) b.querySelector(".dot-badge")?.remove();
      });
    }
    draw();
    d.body.querySelector("#nRead").onclick = () => { A.NOTIFS.forEach(n => n.read = true); toast("ok", "All caught up", "Notifications marked as read."); location.hash = location.hash; route(true); draw(); const b = document.getElementById("bellBtn"); if (b) b.querySelector(".dot-badge")?.remove(); };
    d.body.querySelector("#nClear").onclick = () => { A.NOTIFS.length = 0; draw(); route(true); toast("info", "Cleared", "All notifications removed."); };
  }

  /* ---------------- saved views ---------------- */
  function openViews() { if (window.FSUI) window.FSUI.openViews(); }

  /* ---------------- help ---------------- */
  function openHelp() {
    modal({
      title: "Help & Support", sub: "Finance Analytics Platform for Financial Reporting and Budget Tracking", size: "md",
      body: `<div class="grid" style="gap:12px">
        <div class="c-6"><div class="card"><div class="card-b"><b class="small">Shortcuts</b>
          <dl class="kv" style="grid-template-columns:110px 1fr;margin-top:8px;font-size:12.5px">
            <dt>Global search</dt><dd>Ctrl / ⌘ + K</dd>
            <dt>Close dialogs</dt><dd>Esc</dd>
            <dt>Next / previous page</dt><dd>Use table pager</dd>
          </dl></div></div></div>
        <div class="c-6"><div class="card"><div class="card-b"><b class="small">Support</b>
          <p class="small muted" style="margin:8px 0 10px;line-height:1.55">In-app guide: <a href="#/settings">Settings</a> · <a href="#/data">Data guide</a> · <a href="#/insights">Insights</a></p>
          <div class="row gap-8"><button class="btn btn-s btn-sm" id="hContact">Contact support</button><button class="btn btn-g btn-sm" id="hShort">Keyboard shortcuts</button></div>
        </div></div></div>
        <div class="c-12 note"><span>${icon("shield", "ic-16")}</span><span>Data is processed in your browser; uploaded files stay on your device. Sample data is synthetic.</span></div>
      </div>`,
      foot: `<button class="btn btn-g" id="hClose">Close</button>`,
    }).foot.querySelector("#hClose").onclick = () => location.hash;
    document.querySelector("#hContact").onclick = () => toast("info", "Support", "Contact the Finance Systems team via the IT Service Desk.");
    document.querySelector("#hShort").onclick = () => toast("info", "Shortcuts", "Ctrl/⌘ + K to search anywhere in the app.");
  }

  function openAccess() {
    const u = me(); if (!u) return; const pol = u.roleDef.export, used = AC.quota(u);
    const yes = v => v ? `<span class="badge b-ok">Allowed</span>` : `<span class="badge b-mut">Not allowed</span>`;
    const pages = AC.ALL_PAGES.filter(p => p !== "settings").map(p => `<span class="badge ${AC.canView(u, p) ? "b-info" : "b-mut"}" style="margin:2px">${esc((TITLES[p] || [0, p])[1])}</span>`).join("");
    modal({ title: "My access", sub: esc(u.name) + " · " + esc(u.title), size: "md", body: `<dl class="kv" style="grid-template-columns:160px 1fr;row-gap:10px">
      <dt>Role</dt><dd>${esc(u.roleLabel)}</dd><dt>Data scope</dt><dd>${esc(AC.scopeText(u))}</dd>
      <dt>Edit budgets</dt><dd>${yes(AC.can(u, "edit_budget"))}</dd><dt>Upload / replace data</dt><dd>${yes(AC.can(u, "upload"))}</dd>
      <dt>Salary &amp; payroll data</dt><dd>${yes(AC.can(u, "payroll"))}</dd><dt>Audit log</dt><dd>${yes(AC.can(u, "audit"))}</dd>
      <dt>Export limits</dt><dd>${pol ? pol.rows.toLocaleString("en-IN") + " rows per export · " + pol.perDay + " per day (" + used + " used today)" : "Not permitted"}</dd>
      <dt>Session</dt><dd>Signs out after ${AC.SESSION_MINUTES} minutes of inactivity</dd>
      <dt>Pages</dt><dd>${pages}</dd></dl>`, foot: `<button class="btn btn-s" id="accSignOut" type="button">Sign out</button>` }).foot.querySelector("#accSignOut").onclick = () => signOut(false);
  }
  function signOut(expired) {
    AC.audit(expired === true ? "Session expired" : "Sign out", "Session", expired === true ? "Idle timeout" : "");
    if (expired === true) sessionStorage.setItem("av.expired", "1");
    const token = sessionStorage.getItem("av.apiToken");
    // Revoke the server session before clearing its client token. UI sign-out still completes
    // if the API is temporarily offline; the server-side absolute/idle expiry remains a backstop.
    if (token) fetch("/api/auth/logout", { method: "POST", keepalive: true, headers: { "Authorization": "Bearer " + token } }).catch(() => {});
    sessionStorage.removeItem("av.apiToken");
    sessionStorage.removeItem("av.apiUser");
    sessionStorage.removeItem("av.localDemo");
    localStorage.removeItem("av.apiToken");
    localStorage.removeItem("av.apiUser");
    sessionStorage.removeItem("av.user");
    localStorage.removeItem("av.user");
    location.href = "index.html";
  }

  /* ---------------- boot ---------------- */
  function boot() {
    if (!S.user || !me()) { sessionStorage.removeItem("av.user"); localStorage.removeItem("av.user"); location.replace("index.html"); return; }
    S.user = { name: me().name, role: me().role, email: me().email }; // always trust the directory, not stored text
    const idleMs = AC.SESSION_MINUTES * 60000, last = +sessionStorage.getItem("av.last") || Date.now();
    if (Date.now() - last > idleMs) { signOut(true); return; }
    let lastTouch = 0; const touch = () => { const n = Date.now(); if (n - lastTouch > 15000) { lastTouch = n; sessionStorage.setItem("av.last", String(n)); } };
    ["click", "keydown", "pointermove", "scroll", "touchstart"].forEach(ev => document.addEventListener(ev, touch, { passive: true })); touch();
    setInterval(() => { if (Date.now() - (+sessionStorage.getItem("av.last") || Date.now()) > idleMs) signOut(true); }, 30000);
    appEl.innerHTML = sidebarHTML(parseHash().id) +
      `<div class="main"><div id="chrome"></div><div class="content" id="content"></div>
      <nav class="bnav" id="bnav" aria-label="Mobile navigation">
        <button data-hash="#/dashboard" class="${parseHash().id === "dashboard" ? "active" : ""}">${icon("dashboard", "ic-20")} Dashboard</button>
        <button data-hash="#/products" class="${parseHash().id === "products" ? "active" : ""}">${icon("product", "ic-20")} Performance</button>
        <button data-hash="#/budgets" class="${parseHash().id === "budgets" ? "active" : ""}">${icon("budget", "ic-20")} Budget</button>
        <button data-hash="#/forecast" class="${parseHash().id === "forecast" ? "active" : ""}">${icon("forecast", "ic-20")} Forecast</button>
        <button data-hash="more" class="${!["dashboard", "products", "budgets", "forecast"].includes(parseHash().id) ? "active" : ""}">${icon("menu", "ic-20")} More</button>
      </nav></div><div class="sb-scrim"></div>`;
    // Hide mobile shortcuts for pages this account cannot open (e.g. Budget for members).
    document.querySelectorAll("#bnav button[data-hash^='#/']").forEach(b => { const id = b.dataset.hash.slice(2); if (!canSee(AC.PAGE_ALIAS[id] || id)) b.remove(); });
    document.addEventListener("keydown", e => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); openSearch(); }
    });
    if (localStorage.getItem("av.sbCollapsed") === "1") appEl.classList.add("sb-collapsed");
    document.addEventListener("revenuebi:rendered", () => {});
    route(false);
    confirmSessionWithServer();
  }

  // The role shown in the UI for a signed-up account comes from the server. Re-check it on load so
  // a promoted/disabled account, or an edited browser storage value, cannot keep a stale identity.
  async function confirmSessionWithServer() {
    const token = sessionStorage.getItem("av.apiToken");
    if (!token) return;
    try {
      const res = await fetch("/api/auth/me", { cache: "no-store", headers: { "Authorization": "Bearer " + token } });
      if (res.status === 401) { signOut(true); return; }
      if (!res.ok) return;
      const { user } = await res.json();
      const cur = AC.current();
      if (!cur || cur.role !== user.role || cur.email !== String(user.email).toLowerCase()) {
        sessionStorage.setItem("av.apiUser", JSON.stringify(user));
        location.reload();
      }
    } catch (e) { /* offline: keep working with what the last sign-in returned */ }
  }
  document.addEventListener("DOMContentLoaded", boot);
  window.APP = { route, signOut, openAccess, openSearch, openNotifs, can, ROLES, parseHash, TITLES, openViews, openHelp, refreshChrome: () => route(true) };
})();
