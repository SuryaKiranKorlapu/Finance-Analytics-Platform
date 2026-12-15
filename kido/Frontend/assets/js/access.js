/* ============================================================
   ACCESS CONTROL — users, roles, data scope, export limits, audit.
   Front-end implementation for a self-contained deployment: the
   rules below are enforced in the UI and in the data model, but a
   browser-only app cannot replace server-side authorisation.
   ============================================================ */
(function (root) {
  "use strict";
  const COMPANY = "Aster Global Technologies Ltd";
  const SESSION_MINUTES = 30, MAX_FAILS = 5, LOCK_MINUTES = 5;
  const ALL_PAGES = ["dashboard", "products", "expenses", "budgets", "forecast", "insights", "stability", "people", "alerts", "data", "visualizer", "work", "audit", "users", "settings"];
  const PAGE_ALIAS = { revenue: "products", regions: "products", profitability: "products", variance: "budgets", pl: "expenses", reports: "expenses", quality: "data" };

  /* ---- sha-256 (sync, UTF-8) — passwords are stored only as salted hashes ---- */
  function sha256(str) {
    const K = [0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2];
    const rr = (x, n) => (x >>> n) | (x << (32 - n));
    const bytes = unescape(encodeURIComponent(str)).split("").map(c => c.charCodeAt(0));
    const bitLen = bytes.length * 8; bytes.push(0x80); while (bytes.length % 64 !== 56) bytes.push(0);
    for (let i = 7; i >= 0; i--) bytes.push(i >= 4 ? 0 : (bitLen >>> (i * 8)) & 255);
    let h = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    for (let o = 0; o < bytes.length; o += 64) {
      const w = new Array(64); for (let i = 0; i < 16; i++) w[i] = (bytes[o + 4 * i] << 24) | (bytes[o + 4 * i + 1] << 16) | (bytes[o + 4 * i + 2] << 8) | bytes[o + 4 * i + 3];
      for (let i = 16; i < 64; i++) { const s0 = rr(w[i - 15], 7) ^ rr(w[i - 15], 18) ^ (w[i - 15] >>> 3), s1 = rr(w[i - 2], 17) ^ rr(w[i - 2], 19) ^ (w[i - 2] >>> 10); w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0; }
      let [a, b, c, d, e, f, g, hh] = h;
      for (let i = 0; i < 64; i++) { const S1 = rr(e, 6) ^ rr(e, 11) ^ rr(e, 25), ch = (e & f) ^ (~e & g), t1 = (hh + S1 + ch + K[i] + w[i]) | 0, S0 = rr(a, 2) ^ rr(a, 13) ^ rr(a, 22), mj = (a & b) ^ (a & c) ^ (b & c), t2 = (S0 + mj) | 0; hh = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0; }
      h = [(h[0] + a) | 0, (h[1] + b) | 0, (h[2] + c) | 0, (h[3] + d) | 0, (h[4] + e) | 0, (h[5] + f) | 0, (h[6] + g) | 0, (h[7] + hh) | 0];
    }
    return h.map(x => (x >>> 0).toString(16).padStart(8, "0")).join("");
  }
  const SALT = "fap|aster|2026|";
  const hashPw = (email, pw) => sha256(SALT + email.toLowerCase() + "|" + pw);

  /* ---- roles: pages, capabilities and export limits ---- */
  const ROLES = {
    cfo: { label: "Chief Financial Officer", pages: ALL_PAGES, caps: ["edit_budget", "upload", "payroll", "audit", "manage_users"], export: { rows: 250000, perDay: 100 } },
    fpna: { label: "FP&A Manager", pages: ALL_PAGES.filter(p => p !== "audit" && p !== "users"), caps: ["edit_budget", "upload", "payroll"], export: { rows: 50000, perDay: 25 } },
    controller: { label: "Regional Finance Controller", pages: ["dashboard", "products", "expenses", "budgets", "forecast", "stability", "alerts", "visualizer", "work", "settings"], caps: ["edit_budget"], export: { rows: 5000, perDay: 5 } },
    depthead: { label: "Department Head", pages: ["dashboard", "products", "expenses", "budgets", "forecast", "alerts", "visualizer", "work", "settings"], caps: [], export: { rows: 1000, perDay: 3 } },
    analyst: { label: "Business Analyst", pages: ["dashboard", "products", "expenses", "budgets", "forecast", "insights", "stability", "alerts", "visualizer", "work", "settings"], caps: [], export: { rows: 10000, perDay: 10 } },
    // Self-registered accounts. They can sign in, see headline reporting and use Work Assignments,
    // but never raw company records, payroll, uploads, exports of company data or user management.
    member: { label: "Member", pages: ["dashboard", "products", "forecast", "work", "settings"], caps: [], export: { rows: 500, perDay: 2 } },
    auditor: { label: "Internal Auditor", pages: ["dashboard", "products", "expenses", "budgets", "forecast", "stability", "alerts", "visualizer", "work", "audit", "settings"], caps: ["audit"], export: { rows: 5000, perDay: 5 } },
  };
  const USERS = [
    { email: "amrutha@gmail.com", name: "Amrutha", title: "Chief Financial Officer", role: "cfo", scope: {}, h: "92d4269c6bf403e8a8e409c924222c3e086e3733d704ea67e2397c50036d54bc" },
    { email: "sripriya@gmail.com", name: "Sri Priya", title: "FP&A Manager", role: "fpna", scope: {}, h: "550ab1ffda54fe18f16a4b1302d9f60fe00aeb12b44cb28be09d7a33a07778c8" },
    { email: "suryakiran@gmail.com", name: "Surya Kiran", title: "Regional Finance Controller · India", role: "controller", scope: { region: ["India"] }, h: "a50c11b181345f3784aec449401266dfd1f531f3c059fa336dd140a65966695d" },
    { email: "parkavi@gmail.com", name: "Parkavi", title: "Head of Sales & Marketing", role: "depthead", scope: { dept: ["Sales & Marketing"] }, h: "19e5a1dbe2e2305f1037395a12818e530fc2d89dbe914ad6fad4e40264f9de79" },
    { email: "asiya@gmail.com", name: "Asiya", title: "Business Analyst", role: "analyst", scope: {}, h: "1a8edab24a3b37c1e427217ec405b9655cc4b3af4df82584d56cc82c10f36937" },
    { email: "radhakrishna@gmail.com", name: "Radha Krishna", title: "Internal Auditor", role: "auditor", scope: {}, h: "60f03bc2e1324c7ee3dba543d3e7a8ce083db716fd5f8af0f9c5a67ed5fdbc5a" },
  ];

  /* ---- storage helpers ---- */
  const jget = (k, d) => { try { return JSON.parse(localStorage.getItem(k) || "null") ?? d; } catch (e) { return d; } };
  const jset = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* quota */ } };
  const today = () => new Date().toISOString().slice(0, 10);
  const stamp = () => new Date().toISOString();

  /* ---- sign-in with lockout ---- */
  function lockInfo(email) { const m = jget("av.lock", {}), r = m[email.toLowerCase()]; if (!r) return { locked: false, fails: 0 }; if (r.until && r.until > Date.now()) return { locked: true, minutes: Math.ceil((r.until - Date.now()) / 60000), fails: r.fails }; return { locked: false, fails: r.until ? 0 : r.fails }; }
  function recordFail(email) { const m = jget("av.lock", {}), k = email.toLowerCase(), r = m[k] || { fails: 0 }; r.fails = (r.until && r.until <= Date.now() ? 0 : r.fails) + 1; if (r.fails >= MAX_FAILS) { r.until = Date.now() + LOCK_MINUTES * 60000; r.fails = 0; } else delete r.until; m[k] = r; jset("av.lock", m); return r; }
  function clearFails(email) { const m = jget("av.lock", {}); delete m[email.toLowerCase()]; jset("av.lock", m); }
  function verify(email, pw) {
    const u = USERS.find(x => x.email === String(email || "").trim().toLowerCase());
    if (!u) return null;
    return u.h === hashPw(u.email, pw) ? u : null;
  }

  /* ---- current user (always resolved from the directory, never trusted from storage) ---- */
  function storedUser() { try { return JSON.parse(localStorage.getItem("av.user") || sessionStorage.getItem("av.user") || "null"); } catch (e) { return null; } }
  function apiUser() { try { return JSON.parse(sessionStorage.getItem("av.apiUser") || "null"); } catch (e) { return null; } }
  // Registered (self sign-up) accounts are not in the built-in directory. Their identity comes from
  // the server's login response, held in this tab's sessionStorage next to the bearer token. The UI
  // only uses it to decide what to show; the API re-checks the role on every request.
  function fromApi(a) {
    if (!a || !a.email || !ROLES[a.role]) return null;
    return { email: String(a.email).toLowerCase(), name: a.name || a.email, title: ROLES[a.role].label + " account", role: a.role, scope: {}, registered: true };
  }
  function current() {
    const s = storedUser(); if (!s) return null;
    let u = USERS.find(x => x.email === s.email);
    if (!u) { const a = apiUser(); if (!a || String(a.email).toLowerCase() !== s.email) return null; u = fromApi(a); if (!u) return null; }
    return Object.assign({}, u, { roleDef: ROLES[u.role], roleLabel: ROLES[u.role].label });
  }
  const canView = (u, id) => !!u && u.roleDef.pages.includes(PAGE_ALIAS[id] || id);
  const can = (u, cap) => !!u && u.roleDef.caps.includes(cap);
  const scopeText = u => { if (!u) return ""; const s = u.scope || {}; const p = []; if (s.region) p.push("Region: " + s.region.join(", ")); if (s.dept) p.push("Department: " + s.dept.join(", ")); return p.length ? p.join(" · ") : "All regions & departments"; };

  /* ---- audit trail ---- */
  function audit(action, entity, detail, status) {
    const u = current(); const list = jget("av.audit", []);
    list.unshift({ t: stamp(), user: u ? u.name : "Unknown", email: u ? u.email : "", role: u ? u.roleLabel : "", action, entity: entity || "", detail: detail || "", status: status || "Success" });
    jset("av.audit", list.slice(0, 500));
  }
  const auditList = () => jget("av.audit", []);

  /* ---- export policy + daily quota ---- */
  function quota(u) { const k = "av.exp." + u.email, r = jget(k, {}); return r.day === today() ? r.n : 0; }
  function guardExport(label, rowCount, run) {
    const T = root.UI && root.UI.toast ? root.UI.toast : () => { };
    const u = current(); if (!u) return false;
    const pol = u.roleDef.export;
    if (!pol) { T("bad", "Export not permitted", "Your role cannot export data."); audit("Export blocked", label, "Role not permitted", "Denied"); return false; }
    if (rowCount > pol.rows) { T("bad", "Export limit exceeded", `Your role may export up to ${pol.rows.toLocaleString("en-IN")} rows at a time; this view has ${rowCount.toLocaleString("en-IN")}. Narrow the filters and try again.`); audit("Export blocked", label, rowCount + " rows > limit " + pol.rows, "Denied"); return false; }
    const used = quota(u); if (used >= pol.perDay) { T("bad", "Daily export quota reached", `Your role allows ${pol.perDay} exports per day. The quota resets tomorrow.`); audit("Export blocked", label, "Daily quota " + pol.perDay, "Denied"); return false; }
    jset("av.exp." + u.email, { day: today(), n: used + 1 });
    audit("Export", label, rowCount ? rowCount.toLocaleString("en-IN") + " rows" : "chart image");
    run();
    T("ok", "Export complete", `${label} · ${pol.perDay - used - 1} export${pol.perDay - used - 1 === 1 ? "" : "s"} left today.`);
    return true;
  }

  const api = { COMPANY, SESSION_MINUTES, MAX_FAILS, LOCK_MINUTES, ALL_PAGES, PAGE_ALIAS, ROLES, USERS, fromApi, sha256, hashPw, verify, lockInfo, recordFail, clearFails, current, canView, can, scopeText, audit, auditList, quota, guardExport };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.ACCESS = api;
})(typeof window !== "undefined" ? window : globalThis);
