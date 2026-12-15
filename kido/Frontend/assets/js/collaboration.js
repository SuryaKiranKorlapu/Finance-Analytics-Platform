/* ============================================================
   DATASET VISUALIZER + TWO-WAY WORKFLOW
   API-backed assignments, routing, replies and attached dataset snapshots.
   ============================================================ */
(function () {
  "use strict";
  const A = window.AV, P = A.pages, UI = window.UI;
  const esc = UI.esc, toast = UI.toast, icon = UI.icon;
  const ROLE_LABELS = { cfo: "CFO", fpna: "FP&A", controller: "IRC · Regional Finance Controller", depthead: "HMD · Department Head", analyst: "BA · Business Analyst", auditor: "Internal Audit", member: "Member" };
  const token = () => sessionStorage.getItem("av.apiToken") || localStorage.getItem("av.apiToken") || "";
  const LOCAL_MODE = () => sessionStorage.getItem("av.localDemo") === "1" && !token();
  const localGet = () => { try { return JSON.parse(localStorage.getItem("av.localWorkTasks") || "[]"); } catch { return []; } };
  const localSet = tasks => localStorage.setItem("av.localWorkTasks", JSON.stringify(tasks));
  const localUser = () => { const u = window.ACCESS?.current?.() || {}; return { name: u.name || "Local demo user", email: u.email || "local-demo@browser", role: u.role || "analyst" }; };
  function localAttachmentDb() {
    return new Promise((resolve, reject) => {
      if (!window.indexedDB) return reject(new Error("This browser does not support IndexedDB. Use the backend for dataset attachments."));
      const request = indexedDB.open("kido-work-attachments", 1);
      request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains("attachments")) request.result.createObjectStore("attachments"); };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("Could not open browser attachment storage."));
    });
  }
  async function localAttachmentPut(id, attachment) {
    const db = await localAttachmentDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("attachments", "readwrite");
      tx.objectStore("attachments").put(attachment, String(id));
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = () => { const err = tx.error; db.close(); reject(err || new Error("Browser storage could not save this dataset. Try the backend server.")); };
      tx.onabort = () => { const err = tx.error; db.close(); reject(err || new Error("Browser storage quota was exceeded. Try the backend server.")); };
    });
  }
  async function localAttachmentGet(id) {
    const db = await localAttachmentDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("attachments", "readonly");
      const request = tx.objectStore("attachments").get(String(id));
      request.onsuccess = () => { const value = request.result || null; db.close(); resolve(value); };
      request.onerror = () => { const err = request.error; db.close(); reject(err || new Error("Could not load the task dataset.")); };
    });
  }
  async function localApi(path, options = {}) {
    const method = (options.method || "GET").toUpperCase();
    let body = {}; try { body = options.body ? JSON.parse(options.body) : {}; } catch {}
    const now = () => new Date().toISOString();
    let tasks = localGet();
    const match = path.match(/^\/api\/work\/tasks\/(\d+)(?:\/(reply|redirect|status|attachment))?$/);
    if (path === "/api/datasets/active/data" && method === "GET") return { active: false, dataset: null };
    if (path === "/api/work/tasks" && method === "GET") return { tasks: tasks.map(t => ({ ...t, attachment: undefined })), roles: Object.keys(ROLE_LABELS).filter(k => k !== "member") };
    if (path === "/api/work/tasks" && method === "POST") {
      const u = localUser(), id = tasks.reduce((m,t)=>Math.max(m,t.id),0)+1;
      const attachment = body.attachment || null;
      const task = { id, title: String(body.title||""), description: String(body.description||""), priority: body.priority||"Normal", status:"Open", created_at:now(), updated_at:now(), created_by:u.email, created_by_name:u.name, created_by_role:u.role, assigned_role:body.assigned_role, assigned_role_label:ROLE_LABELS[body.assigned_role]||body.assigned_role, due_date:body.due_date||null, has_attachment:!!attachment, attachment:undefined, attachment_name:attachment?.name||null, attachment_rows:attachment?.rows?.length||0, route_history:[] };
      if (attachment) await localAttachmentPut(id, attachment);
      tasks.unshift(task); localSet(tasks); localStorage.setItem("av.localWorkMessages."+id, JSON.stringify([{task_id:id,created_at:now(),email:u.email,name:u.name,role:u.role,kind:"system",message:"Assignment created in this browser's local demo mode."}]));
      return { task };
    }
    if (match) {
      const id=Number(match[1]), action=match[2], i=tasks.findIndex(t=>t.id===id); if(i<0) throw new Error("Assignment not found in this browser's local storage.");
      const task=tasks[i], u=localUser();
      if (!action && method === "GET") return { task: { ...task, attachment: task.has_attachment ? await localAttachmentGet(id) : null }, messages: JSON.parse(localStorage.getItem("av.localWorkMessages."+id)||"[]") };
      if (action === "attachment" && method === "GET") return { attachment: await localAttachmentGet(id) };
      if (action === "reply" && method === "POST") { const msgs=JSON.parse(localStorage.getItem("av.localWorkMessages."+id)||"[]"); msgs.push({task_id:id,created_at:now(),email:u.email,name:u.name,role:u.role,kind:"reply",message:String(body.message||"")});localStorage.setItem("av.localWorkMessages."+id,JSON.stringify(msgs));task.updated_at=now();localSet(tasks);return {ok:true,created_at:now()}; }
      if (action === "redirect" && method === "POST") { task.route_history.push({at:now(),from_role:u.role,to_role:body.assigned_role,by:u.email,note:String(body.note||"")});task.assigned_role=body.assigned_role;task.assigned_role_label=ROLE_LABELS[body.assigned_role]||body.assigned_role;task.status="Open";task.updated_at=now();localSet(tasks);const msgs=JSON.parse(localStorage.getItem("av.localWorkMessages."+id)||"[]");msgs.push({task_id:id,created_at:now(),email:u.email,name:u.name,role:u.role,kind:"redirect",message:`Redirected to ${task.assigned_role_label}. Reason: ${body.note||""}`});localStorage.setItem("av.localWorkMessages."+id,JSON.stringify(msgs));return {ok:true,assigned_role:task.assigned_role,assigned_role_label:task.assigned_role_label}; }
      if (action === "status" && method === "PATCH") { task.status=String(body.message||"Open");task.updated_at=now();localSet(tasks);const msgs=JSON.parse(localStorage.getItem("av.localWorkMessages."+id)||"[]");msgs.push({task_id:id,created_at:now(),email:u.email,name:u.name,role:u.role,kind:"system",message:"Status changed to "+task.status});localStorage.setItem("av.localWorkMessages."+id,JSON.stringify(msgs));return {ok:true,status:task.status}; }
    }
    throw new Error("This operation is not available in local demo mode.");
  }
  async function api(path, options = {}) {
    const t = token();
    if (!t && LOCAL_MODE()) return localApi(path, options);
    if (!t) {
      // A remembered browser profile can outlive the tab-scoped server token. Force a
      // fresh server-authenticated sign-in rather than leaving users in a broken state.
      sessionStorage.removeItem("av.user");
      localStorage.removeItem("av.user");
      location.replace("index.html?requireApi=1");
      throw new Error("This browser tab has no server sign-in token. Start RUN_WINDOWS.bat, open http://127.0.0.1:8000/ (not app.html or index.html as a file), and sign in in the same tab before opening Work Assignments.");
    }
    const response = await fetch(path, { ...options, headers: { "Content-Type": "application/json", "Authorization": "Bearer " + t, ...(options.headers || {}) } });
    const body = await response.json().catch(() => ({}));
    if (response.status === 401) {
      sessionStorage.removeItem("av.apiToken"); sessionStorage.removeItem("av.apiUser");
      sessionStorage.removeItem("av.user"); localStorage.removeItem("av.user");
      location.replace("index.html?requireApi=1");
      throw new Error("Your server sign-in expired or was cleared. Sign in again at http://127.0.0.1:8000/ in this same tab before using shared workflows.");
    }
    if (!response.ok) throw new Error(body.detail || `Request failed (${response.status})`);
    return body;
  }
  function frame(title, subtitle, content) {
    return `<div class="page-head"><div><div class="eyebrow">FINANCE OPERATIONS</div><h1>${esc(title)}</h1><p class="muted">${esc(subtitle)}</p></div></div>${content}`;
  }
  function csvParse(text) {
    const rows = []; let row = [], cell = "", quoted = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (quoted) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c; }
      else if (c === '"' && cell === "") quoted = true;
      else if (c === ",") { row.push(cell); cell = ""; }
      else if (c === "\n") { row.push(cell.replace(/\r$/, "")); rows.push(row); row = []; cell = ""; }
      else cell += c;
    }
    if (quoted) throw new Error("CSV contains an unclosed quoted field. Correct the CSV formatting and retry.");
    if (cell !== "" || row.length) { row.push(cell.replace(/\r$/, "")); rows.push(row); }
    const columns = (rows.shift() || []).map(x => x.trim());
    const nonEmptyRows = rows.filter(r => r.some(x => String(x).trim()));
    const malformedRows = nonEmptyRows.filter(r => r.length !== columns.length).length;
    const data = nonEmptyRows.map(r => columns.map((_, i) => r[i] ?? ""));
    if (!columns.length || !data.length) throw new Error("The attached CSV needs a header row and at least one data row.");
    if (columns.some(c => !c) || new Set(columns.map(c => c.toLowerCase())).size !== columns.length) throw new Error("CSV headers must be non-empty and unique.");
    return { name: "", columns, rows: data, malformedRows };
  }
  async function datasetSource() {
    // Prefer the server-approved shared dataset so different roles see the same active version.
    try { const shared = await api("/api/datasets/active/data"); if (shared.active && shared.dataset) return shared.dataset; }
    catch (e) { if (!A.DATASET) throw e; }
    const local = A.DATASET;
    return local && Array.isArray(local.columns) && Array.isArray(local.rows) && local.rows.length ? local : null;
  }
  function numeric(v) {
    if (v == null || String(v).trim() === "") return NaN;
    const n = Number(String(v).replace(/[₹$€£,%\s,]/g, "").replace(/^\((.*)\)$/, "-$1"));
    return Number.isFinite(n) ? n : NaN;
  }
  function visualizer(root) {
    root.innerHTML = frame("Dataset Visualizer", "Build interactive wave, line, area, bar, scatter and distribution views from the active dataset. All authenticated roles can visualize approved data.", `
      <div class="grid" style="grid-template-columns:repeat(12,minmax(0,1fr));gap:16px">
        <section class="card" style="grid-column:span 12"><div class="card-h"><div><div class="t">Chart controls</div><div class="s">Choose any field in the current dataset. Numeric fields are detected automatically.</div></div><button class="btn btn-s btn-sm" id="vizReload">Refresh dataset</button></div><div class="card-b"><div id="vizMeta" class="muted">Loading active dataset…</div><div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px;margin-top:14px">
          <label>Chart style<select id="vizType" class="form-control"><option value="scatter-line">Wave / Line</option><option value="area">Area wave</option><option value="bar">Bar</option><option value="scatter">Scatter</option><option value="histogram">Histogram</option></select></label>
          <label>Horizontal axis<select id="vizX" class="form-control"></select></label><label>Vertical axis / metric<select id="vizY" class="form-control"></select></label><label>Group / series<select id="vizGroup" class="form-control"><option value="">No grouping</option></select></label>
        </div><div class="row gap-8" style="margin-top:14px"><button class="btn btn-p" id="vizDraw">Draw graph</button><button class="btn btn-s" id="vizPng">Export PNG</button><button class="btn btn-s" id="vizCsv">Download chart data CSV</button><button class="btn btn-s" id="vizEscalate">Escalate data issue to a team</button></div></div></section>
        <section class="card" style="grid-column:span 12"><div class="card-h"><div><div class="t">Dataset quality signal</div><div class="s">A quick profiling check helps you route suspicious data to the right team.</div></div></div><div class="card-b" id="vizQuality">Waiting for dataset profile…</div></section>
        <section class="card" style="grid-column:span 12"><div class="card-h"><div><div class="t">Interactive chart canvas</div><div class="s">Hover for values, zoom with the toolbar, and use the legend to isolate series.</div></div></div><div class="card-b"><div id="vizChart" style="height:440px;width:100%"><div class="empty"><b>No dataset loaded</b><p>Import or activate a dataset to start plotting.</p></div></div></div></section>
        <section class="card" style="grid-column:span 12"><div class="card-h"><div><div class="t">Data preview</div><div class="s" id="vizPreviewMeta">First 25 rows</div></div></div><div class="card-b"><div id="vizPreview" class="table-wrap"></div></div></section>
      </div>`);
    let dataset = null, plotRows = [];
    const xEl = root.querySelector("#vizX"), yEl = root.querySelector("#vizY"), groupEl = root.querySelector("#vizGroup");
    const option = (name, i) => `<option value="${i}">${esc(name)}</option>`;
    async function load() {
      root.querySelector("#vizMeta").textContent = "Loading active dataset…";
      try {
        dataset = await datasetSource();
        if (!dataset) { root.querySelector("#vizMeta").textContent = "No active dataset. Use Data & Mapping to import one, or ask the CFO to activate an approved version."; return; }
        const cols = dataset.columns || [], rows = dataset.rows || [];
        const numericCols = cols.map((c, i) => ({ c, i })).filter(({ i }) => rows.some(r => Number.isFinite(numeric(r[i]))));
        xEl.innerHTML = cols.map(option).join("");
        yEl.innerHTML = numericCols.length ? numericCols.map(({c,i}) => option(c,i)).join("") : cols.map(option).join("");
        groupEl.innerHTML = `<option value="">No grouping</option>` + cols.map(option).join("");
        const dateIdx = cols.findIndex(c => /date|month|period|time/i.test(c)); if (dateIdx >= 0) xEl.value = String(dateIdx);
        if (numericCols.length) yEl.value = String(numericCols[0].i);
        root.querySelector("#vizMeta").textContent = `${dataset.name || "Active dataset"} · ${rows.length.toLocaleString()} rows · ${cols.length} columns · accessible to ${ROLE_LABELS[window.ACCESS?.current()?.role] || "your role"}`;
        root.querySelector("#vizPreviewMeta").textContent = `Showing ${Math.min(25, rows.length)} of ${rows.length.toLocaleString()} rows`;
        const missing = rows.reduce((n,r)=>n+r.reduce((m,v)=>m+(v==null||String(v).trim()===""?1:0),0),0);
        const rowKeys = new Set(); let duplicates = 0;
        rows.forEach(r=>{const key=JSON.stringify(r);if(rowKeys.has(key))duplicates++;else rowKeys.add(key);});
        const issues = [];
        if(missing) issues.push(`${missing.toLocaleString()} empty cells`);
        if(duplicates) issues.push(`${duplicates.toLocaleString()} duplicate rows`);
        root.querySelector("#vizQuality").innerHTML = issues.length ? `<div class="note" style="margin-bottom:10px"><span><b>Potential data issues found:</b> ${issues.map(esc).join(" · ")}. These are screening signals, not automatic proof of a business error.</span></div><button class="btn btn-p btn-sm" id="vizQualityEscalate">Create investigation task</button>` : `<div class="note"><span>No blank cells or exact duplicate rows were found by this quick check. Validate business rules and field semantics separately.</span></div><button class="btn btn-s btn-sm" id="vizQualityEscalate">Create review task anyway</button>`;
        root.querySelector("#vizQualityEscalate").onclick=()=>goEscalate(dataset, issues);
        root.querySelector("#vizPreview").innerHTML = `<table class="data-table"><thead><tr>${cols.map(c=>`<th>${esc(c)}</th>`).join("")}</tr></thead><tbody>${rows.slice(0,25).map(r=>`<tr>${cols.map((_,i)=>`<td>${esc(r[i] == null ? "" : String(r[i]))}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
        draw();
      } catch (e) { root.querySelector("#vizMeta").textContent = e.message; }
    }
    function draw() {
      if (!dataset || !window.Plotly) return;
      const cols = dataset.columns, rows = dataset.rows, xi = Number(xEl.value), yi = Number(yEl.value), gi = groupEl.value === "" ? -1 : Number(groupEl.value);
      const groups = new Map();
      const stride = Math.max(1, Math.ceil(rows.length / 20000));
      rows.forEach((r, idx) => { if (idx % stride !== 0) return; const y = numeric(r[yi]); if (!Number.isFinite(y)) return; const g = gi < 0 ? "Series" : String(r[gi] ?? "(blank)"); if (!groups.has(g)) groups.set(g, { x: [], y: [], text: [] }); groups.get(g).x.push(r[xi] == null || r[xi] === "" ? idx + 1 : r[xi]); groups.get(g).y.push(y); groups.get(g).text.push(`Row ${idx+1}`); });
      const type = root.querySelector("#vizType").value;
      const traces = [...groups.entries()].slice(0, 12).map(([name,g]) => {
        if (type === "histogram") return { type: "histogram", x: g.y, name, opacity: 0.75 };
        if (type === "bar") return { type: "bar", x: g.x, y: g.y, name, hovertemplate: "%{x}<br>%{y}<extra>%{fullData.name}</extra>" };
        if (type === "scatter") return { type: "scatter", mode: "markers", x: g.x, y: g.y, name, text: g.text, hovertemplate: "%{x}<br>%{y}<extra>%{fullData.name}</extra>" };
        return { type: "scatter", mode: "lines+markers", fill: type === "area" ? "tozeroy" : undefined, line: { shape: "spline", smoothing: 0.65, width: 2.5 }, x: g.x, y: g.y, name, text: g.text, hovertemplate: "%{x}<br>%{y}<extra>%{fullData.name}</extra>" };
      });
      plotRows = [...groups.entries()].flatMap(([group,g]) => g.x.map((x,i)=>({[cols[xi]]:x,[cols[yi]]:g.y[i],...(gi<0?{}:{[cols[gi]]:group})})));
      if (!traces.length) { root.querySelector("#vizChart").innerHTML = `<div class="empty"><b>No plottable numeric values</b><p>Select a numeric field for the vertical axis or import numeric data.</p></div>`; return; }
      const layout = { autosize:true, margin:{l:58,r:24,t:24,b:68}, paper_bgcolor:"rgba(0,0,0,0)", plot_bgcolor:"rgba(0,0,0,0)", font:{color:getComputedStyle(document.body).getPropertyValue("--text").trim() || "#d9e3ef"}, xaxis:{title:cols[xi],automargin:true,gridcolor:"rgba(120,140,160,.15)"}, yaxis:{title:cols[yi],automargin:true,gridcolor:"rgba(120,140,160,.15)"}, legend:{orientation:"h",y:-0.25}, hovermode:"x unified", barmode:"group" };
      window.Plotly.newPlot(root.querySelector("#vizChart"), traces, layout, {responsive:true,displaylogo:false,modeBarButtonsToRemove:["select2d","lasso2d"]});
    }
    function goEscalate(d, issues) {
      const issueText = issues.length ? issues.join(", ") : "No simple structural issue detected; review business rules and values.";
      const title = `Dataset quality review: ${d?.name || "active dataset"}`;
      const description = `Please investigate the active dataset “${d?.name || "active dataset"}”. Automated screening detected: ${issueText}. Validate business rules, document findings, and reply with the correction or disposition. The active dataset will be attached as a snapshot when within attachment limits.`;
      location.hash = `#/work?title=${encodeURIComponent(title)}&description=${encodeURIComponent(description)}&source=visualizer`;
    }
    root.querySelector("#vizEscalate").onclick=()=>goEscalate(dataset, []);
    root.querySelector("#vizDraw").onclick = draw;
    ["vizX","vizY","vizGroup","vizType"].forEach(id=>root.querySelector("#"+id).onchange=draw);
    root.querySelector("#vizReload").onclick = load;
    root.querySelector("#vizPng").onclick = async()=>{ if (!plotRows.length) return toast("warn","Nothing to export","Draw a chart first."); try { const url=await Plotly.toImage(root.querySelector("#vizChart"),{format:"png",width:1400,height:800}); const a=document.createElement("a");a.href=url;a.download="dataset-wave-chart.png";a.click(); } catch(e){toast("bad","Export failed",e.message);} };
    root.querySelector("#vizCsv").onclick=()=>{ if(!plotRows.length) return toast("warn","Nothing to export","Draw a chart first."); const keys=Object.keys(plotRows[0]); const q=v=>'"'+String(v??"").replace(/"/g,'""')+'"'; const csv=[keys.map(q).join(","),...plotRows.map(r=>keys.map(k=>q(r[k])).join(","))].join("\r\n"); const a=document.createElement("a");a.href=URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8"}));a.download="dataset-chart-data.csv";a.click();URL.revokeObjectURL(a.href); };
    load();
  }
  P.visualizer = visualizer;

  function workPage(root, query) {
    const isMember = window.ACCESS?.current()?.role === "member"; // members cannot attach company datasets
    root.innerHTML = frame("Work Assignments", LOCAL_MODE() ? "Browser-local demo: assignments are saved only in this browser, not shared with other users." : "Assign data investigations, redirect between finance teams, attach dataset snapshots, and maintain a two-way discussion through the authenticated API.", `
      <div class="grid" style="grid-template-columns:repeat(12,minmax(0,1fr));gap:16px">
        <section class="card" style="grid-column:span 12"><div class="card-h"><div><div class="t">Create / assign work</div><div class="s">Choose a receiving team. You can attach the active dataset or a CSV file (up to 50 MB raw size, 250,000 data rows; 25 MB+ files supported).</div></div></div><div class="card-b"><form id="taskCreate"><div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px"><label>Task title<input id="taskTitle" class="form-control" required maxlength="180" placeholder="Investigate September revenue variance"></label><label>Assign to<select id="taskRole" class="form-control" required>${Object.entries(ROLE_LABELS).filter(([k])=>k!=="member").map(([k,v])=>`<option value="${k}">${esc(v)}</option>`).join("")}</select></label><label>Priority<select id="taskPriority" class="form-control"><option>Normal</option><option>Low</option><option>High</option><option>Critical</option></select></label><label>Due date<input id="taskDue" type="date" class="form-control"></label></div><label style="display:block;margin-top:12px">Work request / context<textarea id="taskDescription" class="form-control" required maxlength="8000" rows="3" placeholder="Explain the issue, expected result, checks already performed, and required response."></textarea></label><div class="row gap-12" style="align-items:center;flex-wrap:wrap;margin-top:12px">${isMember?`<span hidden><input type="checkbox" id="taskAttachActive"><input id="taskFile" type="file"></span>`:`<label class="row gap-8"><input type="checkbox" id="taskAttachActive" checked> Attach active dataset snapshot</label><label>Attach CSV<input id="taskFile" type="file" accept=".csv,text/csv" class="form-control"></label>`}<button class="btn btn-p" type="submit">Create assignment</button></div><div id="taskAttachInfo" class="muted small" style="margin-top:8px">CSV uploads up to 50 MB are supported. The application screens missing/null values, duplicate rows and structural problems before assignment.</div><section id="taskQuality" class="card" style="display:none;margin-top:12px"><div class="card-h"><div><div class="t" id="taskQualityTitle">Dataset completeness check</div><div class="s" id="taskQualitySummary"></div></div></div><div class="card-b"><ul id="taskQualityIssues" style="margin:0 0 12px 18px"></ul><div id="taskQualityChoices"></div></div></section></form></div></section>
        <section class="card" style="grid-column:span 4"><div class="card-h"><div><div class="t">Inbox & outbox</div><div class="s">Tasks assigned to your role and tasks you created.</div></div><button id="taskRefresh" class="btn btn-s btn-sm">Refresh</button></div><div class="card-b" id="taskList"><div class="muted">Loading tasks…</div></div></section>
        <section class="card" style="grid-column:span 8"><div class="card-h"><div><div class="t" id="taskDetailTitle">Task conversation</div><div class="s" id="taskDetailMeta">Select a task to view replies, attachment and routing history.</div></div></div><div class="card-b" id="taskDetail"><div class="empty"><b>No task selected</b><p>Select a task from the inbox.</p></div></div></section>
      </div>`);
    const listEl=root.querySelector("#taskList"), detailEl=root.querySelector("#taskDetail"); let selected=null, roles=[];
    if(query && query.get("title")) root.querySelector("#taskTitle").value=query.get("title").slice(0,180);
    if(query && query.get("description")) root.querySelector("#taskDescription").value=query.get("description").slice(0,8000);
    const labelRole=r=>ROLE_LABELS[r]||r;
    async function refresh() {
      try { const res=await api("/api/work/tasks"); roles=res.roles||[]; const tasks=res.tasks||[];
        listEl.innerHTML=tasks.length?tasks.map(t=>`<button class="task-item" data-task="${t.id}" style="display:block;text-align:left;width:100%;padding:12px;border:1px solid var(--border);border-radius:10px;background:${selected===t.id?'var(--surface-2)':'transparent'};color:inherit;margin-bottom:8px;cursor:pointer"><div class="row gap-8" style="justify-content:space-between"><b>${esc(t.title)}</b><span class="badge ${t.priority==='Critical'||t.priority==='High'?'b-warn':'b-mut'}">${esc(t.priority)}</span></div><div class="muted small" style="margin-top:5px">#${t.id} · ${esc(t.status)} · To ${esc(t.assigned_role_label)}${t.has_attachment?' · 📎 dataset':''}</div><div class="muted small">From ${esc(labelRole(t.created_by_role))} · ${esc(new Date(t.updated_at).toLocaleString())}</div></button>`).join(""):`<div class="empty"><b>No assignments yet</b><p>Create a task or refresh to check your inbox.</p></div>`;
        listEl.querySelectorAll("[data-task]").forEach(b=>b.onclick=()=>openTask(Number(b.dataset.task)));
        if(selected && tasks.some(t=>t.id===selected)) await openTask(selected); else if(!selected && tasks.length) await openTask(tasks[0].id);
      } catch(e) { listEl.innerHTML=`<div class="note"><span>${esc(e.message)}</span></div>`; }
    }
    async function openTask(id) {
      try { const data=await api(`/api/work/tasks/${id}`); selected=id; const t=data.task; const msgs=data.messages||[];
        root.querySelector("#taskDetailTitle").textContent=`#${t.id} · ${t.title}`; root.querySelector("#taskDetailMeta").textContent=`${t.status} · ${t.priority} priority · Assigned to ${t.assigned_role_label}`;
        detailEl.innerHTML=`<div class="row gap-8" style="flex-wrap:wrap;margin-bottom:10px"><span class="badge b-mut">Created by ${esc(t.created_by)} (${esc(labelRole(t.created_by_role))})</span>${t.due_date?`<span class="badge b-mut">Due ${esc(t.due_date)}</span>`:""}<span class="badge ${t.status==='Resolved'||t.status==='Closed'?'b-ok':'b-info'}">${esc(t.status)}</span></div><p style="white-space:pre-wrap">${esc(t.description)}</p>${t.attachment?`<details style="margin:12px 0"><summary><b>Attached dataset: ${esc(t.attachment.name||'dataset')}</b> · ${(t.attachment.row_count??t.attachment.rows?.length??0).toLocaleString()} rows</summary><div class="muted small" style="margin:8px 0">This assignment contains its own dataset snapshot. Download it to work on the exact assigned version.</div><button class="btn btn-s btn-sm" id="taskDownloadAttach">Download assigned dataset CSV</button></details>`:t.has_attachment?`<div class="card" style="margin:12px 0;padding:12px"><b>Assigned dataset attached</b><div class="muted small">Download the dataset linked to this assignment to work on this exact version.</div><button class="btn btn-s btn-sm" id="taskDownloadAttach">Download assigned dataset CSV</button></div>`:""}<div class="card" style="margin:14px 0"><div class="card-h"><div class="t">Two-way discussion</div></div><div class="card-b" id="taskMessages">${msgs.map(m=>`<div style="padding:10px 0;border-bottom:1px solid var(--border)"><div class="row gap-8" style="justify-content:space-between"><b>${esc(m.name)} <span class="muted small">· ${esc(labelRole(m.role))}</span></b><span class="muted small">${esc(new Date(m.created_at).toLocaleString())}</span></div><div style="white-space:pre-wrap;margin-top:5px">${esc(m.message)}</div></div>`).join("")}</div><form id="taskReply" style="margin-top:12px"><textarea class="form-control" id="taskReplyText" required maxlength="8000" rows="2" placeholder="Write a reply, ask a question, or provide the analysis result…"></textarea><button class="btn btn-p btn-sm" style="margin-top:8px">Send reply</button></form></div><div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:12px"><form id="taskRedirect"><label>Redirect to team<select class="form-control" id="taskRedirectRole">${Object.entries(ROLE_LABELS).map(([k,v])=>`<option value="${k}" ${k===t.assigned_role?'selected':''}>${esc(v)}</option>`).join("")}</select></label><label style="display:block;margin-top:8px">Reason<textarea class="form-control" id="taskRedirectNote" required minlength="3" maxlength="4000" rows="2" placeholder="Why is another team needed?"></textarea></label><button class="btn btn-s btn-sm" style="margin-top:8px">Redirect assignment</button></form><form id="taskStatus"><label>Update status<select class="form-control" id="taskStatusValue">${["Open","In progress","Blocked","Resolved","Closed"].map(s=>`<option ${s===t.status?'selected':''}>${s}</option>`).join("")}</select></label><button class="btn btn-s btn-sm" style="margin-top:8px">Save status</button></form></div><details style="margin-top:14px"><summary>Routing history (${t.route_history.length})</summary><ol>${t.route_history.map(h=>`<li style="margin:8px 0">${esc(labelRole(h.from_role))} → <b>${esc(labelRole(h.to_role))}</b> · ${esc(h.note)} <span class="muted small">${esc(new Date(h.at).toLocaleString())}</span></li>`).join("")}</ol></details>`;
        const download=detailEl.querySelector("#taskDownloadAttach"); if(download) download.onclick=async()=>{try{if(LOCAL_MODE()){const result=await api(`/api/work/tasks/${id}/attachment`);const a=result.attachment;if(!a)throw new Error("No dataset is attached to this assignment.");const q=v=>'"'+String(v??"").replace(/"/g,'""')+'"';const csv=[a.columns.map(q).join(","),...a.rows.map(r=>a.columns.map((_,i)=>q(r[i])).join(","))].join("\r\n");const url=URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8"}));const el=document.createElement("a");el.href=url;el.download=(a.name||"task-dataset.csv").replace(/[^\w.-]/g,"_");el.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}else{const response=await fetch(`/api/work/tasks/${id}/attachment`,{headers:{Authorization:"Bearer "+token()}});if(!response.ok){let err={};try{err=await response.json();}catch{}throw new Error(err.detail||`Download failed (${response.status})`);}const blob=await response.blob();const url=URL.createObjectURL(blob);const el=document.createElement("a");el.href=url;const disposition=response.headers.get("Content-Disposition")||"";el.download=(disposition.match(/filename="?([^";]+)"?/i)||[])[1]||`task-${id}-dataset.csv`;el.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}toast("ok","Dataset downloaded","You downloaded the dataset attached to this assignment.");}catch(err){toast("bad","Download failed",err.message);}};
        detailEl.querySelector("#taskReply").onsubmit=async e=>{e.preventDefault();const input=detailEl.querySelector("#taskReplyText");try{await api(`/api/work/tasks/${id}/reply`,{method:"POST",body:JSON.stringify({message:input.value})});toast("ok","Reply sent","Your response was saved to the task conversation.");await openTask(id);await refreshListOnly();}catch(err){toast("bad","Reply failed",err.message);}};
        detailEl.querySelector("#taskRedirect").onsubmit=async e=>{e.preventDefault();try{await api(`/api/work/tasks/${id}/redirect`,{method:"POST",body:JSON.stringify({assigned_role:detailEl.querySelector("#taskRedirectRole").value,note:detailEl.querySelector("#taskRedirectNote").value})});toast("ok","Assignment redirected","The new team can now find the task in its inbox.");await refresh();await openTask(id);}catch(err){toast("bad","Redirect failed",err.message);}};
        detailEl.querySelector("#taskStatus").onsubmit=async e=>{e.preventDefault();try{await api(`/api/work/tasks/${id}/status`,{method:"PATCH",body:JSON.stringify({message:detailEl.querySelector("#taskStatusValue").value})});toast("ok","Status updated","The task status and history were saved.");await refresh();await openTask(id);}catch(err){toast("bad","Status update failed",err.message);}};
      } catch(e) { detailEl.innerHTML=`<div class="note"><span>${esc(e.message)}</span></div>`; }
    }
    async function refreshListOnly(){try{const res=await api("/api/work/tasks");const tasks=res.tasks||[];listEl.innerHTML=tasks.map(t=>`<button class="task-item" data-task="${t.id}" style="display:block;text-align:left;width:100%;padding:12px;border:1px solid var(--border);border-radius:10px;background:${selected===t.id?'var(--surface-2)':'transparent'};color:inherit;margin-bottom:8px;cursor:pointer"><b>${esc(t.title)}</b><div class="muted small">#${t.id} · ${esc(t.status)} · To ${esc(t.assigned_role_label)}</div></button>`).join("");listEl.querySelectorAll("[data-task]").forEach(b=>b.onclick=()=>openTask(Number(b.dataset.task)));}catch{}}
    root.querySelector("#taskRefresh").onclick=refresh;
    const MAX_RAW_CSV_BYTES = 50 * 1024 * 1024;
    const MAX_PARSED_ATTACHMENT_BYTES = 100 * 1024 * 1024;
    let selectedFileData = null;
    let qualityDecision = "";
    let qualityIssues = [];
    function screenDataset(data) {
      const columns = data.columns || [], rows = data.rows || [];
      let missingCells = 0, rowsWithMissing = 0, duplicateRows = 0;
      const seen = new Set();
      for (const row of rows) {
        let rowMissing = false;
        for (let i = 0; i < columns.length; i++) {
          const value = String(row[i] ?? "").trim();
          if (!value || /^(null|undefined|n\/a|na|nan)$/i.test(value)) { missingCells++; rowMissing = true; }
        }
        if (rowMissing) rowsWithMissing++;
        const key = JSON.stringify(row.map(v => String(v ?? "").trim()));
        if (seen.has(key)) duplicateRows++; else seen.add(key);
      }
      const issues = [];
      if (missingCells) issues.push(`${missingCells.toLocaleString()} blank/null-like cells across ${rowsWithMissing.toLocaleString()} rows`);
      if (duplicateRows) issues.push(`${duplicateRows.toLocaleString()} duplicate row(s)`);
      if (data.malformedRows) issues.push(`${data.malformedRows.toLocaleString()} row(s) have a different number of fields than the header`);
      if (!columns.length) issues.push("No header row detected");
      if (!rows.length) issues.push("No data rows detected");
      return { complete: issues.length === 0, issues, rowCount: rows.length, columnCount: columns.length, missingCells, rowsWithMissing, duplicateRows };
    }
    function showQuality(data, result) {
      const panel = root.querySelector("#taskQuality");
      root.querySelector("#taskQualityTitle").textContent = result.complete ? "Dataset completeness: passed" : "Dataset completeness: issues detected";
      root.querySelector("#taskQualitySummary").textContent = `${data.name || "Dataset"} · ${result.rowCount.toLocaleString()} rows · ${result.columnCount.toLocaleString()} columns`;
      root.querySelector("#taskQualityIssues").innerHTML = result.complete ? "<li>No blank/null-like values or duplicate rows were detected by the basic check.</li>" : result.issues.map(x => `<li>${esc(x)}</li>`).join("");
      root.querySelector("#taskQualityChoices").innerHTML = result.complete ? `<p class="muted small">Basic completeness checks passed. This does not guarantee business accuracy.</p>` : `<p><b>Choose how to proceed:</b></p><label style="display:block;margin:8px 0"><input type="radio" name="qualityDecision" value="use" ${qualityDecision==="use"?"checked":""}> Continue with this dataset anyway</label><label style="display:block;margin:8px 0"><input type="radio" name="qualityDecision" value="correct" ${qualityDecision==="correct"?"checked":""}> Assign this dataset for correction (send it to the selected team)</label>`;
      root.querySelectorAll('input[name="qualityDecision"]').forEach(el => el.onchange = () => { qualityDecision = el.value; });
      panel.style.display = "block";
    }
    root.querySelector("#taskFile").onchange = async e => {
      const file = e.target.files && e.target.files[0];
      const info = root.querySelector("#taskAttachInfo");
      selectedFileData = null; qualityDecision = ""; qualityIssues = [];
      root.querySelector("#taskQuality").style.display = "none";
      if (!file) { info.textContent = "CSV uploads up to 50 MB are supported. The application screens missing/null values, duplicate rows and structural problems before assignment."; return; }
      if (file.size > MAX_RAW_CSV_BYTES) { info.textContent = `${file.name} · ${(file.size/(1024*1024)).toFixed(2)} MB · File exceeds the 50 MB raw CSV limit.`; return; }
      info.textContent = `Reading ${file.name} (${(file.size/(1024*1024)).toFixed(2)} MB) and checking data quality…`;
      try {
        const parsed = csvParse(await file.text()); parsed.name = file.name;
        if (parsed.rows.length > 250000) throw new Error("Attached CSV exceeds 250,000 rows. Filter or split the file before assigning it.");
        const payloadSize = new Blob([JSON.stringify(parsed)]).size;
        if (payloadSize > MAX_PARSED_ATTACHMENT_BYTES) throw new Error("The parsed dataset exceeds the 100 MB workflow limit. Filter the CSV and retry.");
        selectedFileData = parsed;
        const result = screenDataset(parsed); qualityIssues = result.issues;
        info.textContent = `Quality screening complete for ${file.name}. Review the report below before creating the assignment.`;
        showQuality(parsed, result);
      } catch (err) { info.textContent = err.message; toast("bad", "Dataset could not be checked", err.message); }
    };
    root.querySelector("#taskCreate").onsubmit=async e=>{e.preventDefault();const btn=e.submitter;btn.disabled=true;let attachment=null;
      try {
        const file=root.querySelector("#taskFile").files[0];
        let correctionTask = false;
        if(file){
          if(file.size>MAX_RAW_CSV_BYTES) throw new Error("Attached CSV exceeds 50 MB. Filter or split the file before assigning it.");
          if(!selectedFileData || selectedFileData.name !== file.name) { const parsed=csvParse(await file.text()); parsed.name=file.name; selectedFileData=parsed; const result=screenDataset(parsed); qualityIssues=result.issues; showQuality(parsed,result); }
          attachment = selectedFileData;
          if(attachment.rows.length>250000) throw new Error("Attached CSV exceeds 250,000 rows. Filter or split the file before assigning it.");
          const payloadSize=new Blob([JSON.stringify(attachment)]).size;
          if(payloadSize>MAX_PARSED_ATTACHMENT_BYTES) throw new Error("The parsed CSV attachment exceeds the 100 MB workflow limit. Filter the file and try again.");
          if(qualityIssues.length && !qualityDecision) throw new Error("Review the data-quality report and choose either ‘Continue with this dataset’ or ‘Assign this dataset for correction’ before creating the assignment.");
          correctionTask = qualityIssues.length > 0 && qualityDecision === "correct";
        } else if(root.querySelector("#taskAttachActive").checked){
          const d=await datasetSource();
          if(d){attachment={name:d.name||"active-dataset.csv",columns:d.columns,rows:d.rows};const result=screenDataset(attachment);qualityIssues=result.issues;showQuality(attachment,result);if(qualityIssues.length && !qualityDecision)throw new Error("Review the data-quality report and choose how to proceed before creating the assignment.");correctionTask=qualityIssues.length>0&&qualityDecision==="correct";if(attachment.rows.length>250000)throw new Error("The active dataset is larger than the 250,000-row task attachment limit. Attach a filtered CSV extract instead.");const snapshotSize=new Blob([JSON.stringify(attachment)]).size;if(snapshotSize>MAX_PARSED_ATTACHMENT_BYTES)throw new Error("The active dataset snapshot exceeds the 100 MB workflow limit. Attach a filtered CSV extract instead.");}
        }
        let title = root.querySelector("#taskTitle").value;
        let description = root.querySelector("#taskDescription").value;
        if(correctionTask){ title = title.toLowerCase().startsWith("data quality correction:") ? title : `Data quality correction: ${title}`; description += `\n\nDATA QUALITY SCREENING FINDINGS:\n- ${qualityIssues.join("\n- ")}\nPlease correct or document these issues and return the corrected dataset or findings in the task discussion.`; }
        const body={title,description,assigned_role:root.querySelector("#taskRole").value,priority:root.querySelector("#taskPriority").value,due_date:root.querySelector("#taskDue").value||null,attachment};
        const res=await api("/api/work/tasks",{method:"POST",body:JSON.stringify(body)});selected=res.task.id;toast("ok",correctionTask?"Correction task assigned":"Assignment created",`Task #${selected} assigned to ${labelRole(body.assigned_role)}${correctionTask?" with the quality findings attached.":"."}`);e.target.reset();root.querySelector("#taskAttachActive").checked=!isMember;selectedFileData=null;qualityDecision="";qualityIssues=[];root.querySelector("#taskQuality").style.display="none";await refresh();await openTask(selected);
      }catch(err){toast("bad","Could not create assignment",err.message);}finally{btn.disabled=false;}
    };
    refresh();
  }
  P.work = workPage;
})();
