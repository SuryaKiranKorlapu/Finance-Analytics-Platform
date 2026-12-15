/* ============================================================
   USERS & RECORDS — CFO-only account management.
   Lists every account (built-in staff + people who signed up),
   lets the CFO change a registered account's role or disable it,
   and shows the server-side activity trail for all users.
   The API enforces CFO-only access; this page is only the UI.
   ============================================================ */
(function () {
  "use strict";
  const A = window.AV, P = A.pages, UI = window.UI, AC = window.ACCESS;
  const { esc, toast, icon } = UI;
  const token = () => sessionStorage.getItem("av.apiToken") || "";

  async function api(path, opts) {
    const res = await fetch(path, Object.assign({ cache: "no-store" }, opts, {
      headers: Object.assign({ "Content-Type": "application/json", "Authorization": "Bearer " + token() }, (opts && opts.headers) || {}),
    }));
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(typeof body.detail === "string" ? body.detail : "Request failed (" + res.status + ")");
    return body;
  }

  const fmtTime = t => t ? new Date(t).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }) : "—";
  const badge = (tone, text) => `<span class="badge b-${tone}">${esc(text)}</span>`;
  const ROLE_NAMES = { cfo: "CFO", fpna: "FP&A Manager", controller: "Regional Controller", depthead: "Department Head", analyst: "Business Analyst", auditor: "Internal Auditor", member: "Member" };
  const card = (title, body, right) => `<section class="fs-card fs-s12"><div class="fs-card-h"><div class="t">${title}</div><div class="fs-card-r">${right || ""}</div></div><div class="fs-card-b">${body}</div></section>`;
  const shell = inner => `<main class="fs-page"><div class="fs-head"><div class="fs-head-copy"><h1>Users &amp; Records</h1><div class="fs-meta"><span>${esc(AC.COMPANY)}</span><span>CFO only</span></div></div></div>${inner}</main>`;
  const empty = (title, text) => `<div class="fs-empty"><div class="e-ico">${icon("shield", "ic-24")}</div><b>${esc(title)}</b><p>${text}</p></div>`;

  P.users = function (root) {
    if (!AC.can(AC.current(), "manage_users")) { root.innerHTML = shell(card("Restricted", empty("CFO access only", "Only the CFO can manage accounts."))); return; }
    if (!token()) {
      root.innerHTML = shell(card("Server required", empty("Account management needs the server", "You are in browser-only demo mode. Start the app with <b>RUN_WINDOWS.bat</b> and sign in again to manage accounts.")));
      return;
    }
    root.innerHTML = shell(`<div class="fs-grid" id="usrGrid">${card("Loading…", '<div class="muted">Fetching accounts and activity…</div>')}</div>`);
    load(root);
  };

  async function load(root) {
    const grid = root.querySelector("#usrGrid");
    let users, grantable, events;
    try {
      const [u, a] = await Promise.all([api("/api/admin/users"), api("/api/audit")]);
      users = u.users || []; grantable = u.grantable_roles || []; events = a.events || [];
    } catch (err) {
      grid.innerHTML = card("Could not load", empty("Unable to load accounts", esc(err.message)));
      return;
    }
    const me = AC.current().email;
    const registered = users.filter(x => x.registered), staff = users.filter(x => !x.registered);
    const stat = (label, value) => `<div class="fs-stat"><div class="muted small">${label}</div><div style="font-size:26px;font-weight:700">${value}</div></div>`;
    const stats = `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:14px">${stat("Total accounts", users.length)}${stat("Built-in staff", staff.length)}${stat("Signed up", registered.length)}${stat("Members", registered.filter(x => x.role === "member").length)}${stat("Disabled", registered.filter(x => x.disabled).length)}</div>`;

    const roleSelect = r => `<select class="input" data-role-for="${esc(r.email)}" style="height:32px;padding:0 8px;min-width:150px">${grantable.map(g => `<option value="${esc(g.id)}" ${g.id === r.role ? "selected" : ""}>${esc(ROLE_NAMES[g.id] || g.label)}</option>`).join("")}</select>`;
    const cols = [
      { k: "name", label: "Name", render: r => `<b>${esc(r.name)}</b><div class="muted2 small">${esc(r.email)}</div>` },
      { k: "role", label: "Role", render: r => r.registered ? roleSelect(r) : badge("info", ROLE_NAMES[r.role] || r.role) },
      { k: "registered", label: "Type", render: r => r.registered ? badge("mut", "Signed up") : badge("info", "Built-in") },
      { k: "created_at", label: "Created", render: r => fmtTime(r.created_at) },
      { k: "last_login_at", label: "Last sign-in", render: r => fmtTime(r.last_login_at) },
      { k: "disabled", label: "Status", render: r => r.disabled ? badge("bad", "Disabled") : badge("ok", "Active") },
      { k: "email", label: "", render: r => r.registered && r.email !== me ? `<button class="btn btn-g btn-sm" data-toggle="${esc(r.email)}" data-disabled="${r.disabled ? 1 : 0}">${r.disabled ? "Enable" : "Disable"}</button>` : "" },
    ];
    grid.innerHTML =
      card("Overview", stats) +
      card("Accounts", '<div class="table-wrap" id="usrTable"></div><p class="muted small" style="margin-top:10px">New sign-ups start as <b>Member</b> (headline reporting and Work Assignments only; no raw company records, payroll or uploads). Changing a role or disabling an account signs that person out immediately. The CFO role cannot be granted here.</p>') +
      card("Account & activity records (all users)", '<div class="table-wrap" id="usrAudit"></div>', `<span class="muted small">${events.length} most recent server events</span>`);

    const rerender = () => load(root);
    UI.table({ el: "#usrTable", cols, rows: users, pageSize: 10, searchKeys: ["name", "email", "role"], dense: true });
    UI.table({
      el: "#usrAudit", rows: events, pageSize: 15, dense: true, exportName: "all-user-activity", searchKeys: ["email", "role", "action", "detail"],
      cols: [
        { k: "created_at", label: "Time", render: r => fmtTime(r.created_at) },
        { k: "email", label: "User", render: r => `<b>${esc(r.email)}</b><div class="muted2 small">${esc(ROLE_NAMES[r.role] || r.role)}</div>` },
        { k: "action", label: "Action" },
        { k: "detail", label: "Detail", render: r => esc(r.detail) },
      ],
    });

    const tbl = root.querySelector("#usrTable");
    if (!tbl) return;
    tbl.addEventListener("change", async e => {
      const sel = e.target.closest("[data-role-for]"); if (!sel) return;
      const email = sel.dataset.roleFor;
      try {
        await api("/api/admin/users/" + encodeURIComponent(email), { method: "PATCH", body: JSON.stringify({ role: sel.value }) });
        AC.audit("User role changed", email, "New role: " + sel.value);
        toast("ok", "Role updated", email + " is now " + (ROLE_NAMES[sel.value] || sel.value) + ". They must sign in again.");
      } catch (err) { toast("bad", "Could not change role", err.message); }
      rerender();
    });
    tbl.addEventListener("click", async e => {
      const b = e.target.closest("[data-toggle]"); if (!b) return;
      const email = b.dataset.toggle, disable = b.dataset.disabled !== "1";
      if (disable && !window.confirm("Disable " + email + "? They will be signed out and will not be able to sign in.")) return;
      try {
        await api("/api/admin/users/" + encodeURIComponent(email), { method: "PATCH", body: JSON.stringify({ disabled: disable }) });
        AC.audit(disable ? "User disabled" : "User enabled", email, "");
        toast("ok", disable ? "Account disabled" : "Account enabled", email);
      } catch (err) { toast("bad", "Could not update account", err.message); }
      rerender();
    });
  }
})();
