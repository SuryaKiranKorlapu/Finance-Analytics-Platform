const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8');
const app = read('Frontend/app.html');
const nav = read('Frontend/assets/js/app.js');
const access = read('Frontend/assets/js/access.js');
const ui = read('Frontend/assets/js/collaboration.js');
const api = read('backend/main.py');
const checks = [
  ['frontend module loaded', app.includes('assets/js/collaboration.js')],
  ['visualizer removed from sidebar navigation', !nav.includes('id: "visualizer", label: "Dataset Visualizer"') && nav.includes('visualizer: ["Analytics", "Dataset Visualizer"]')],
  ['work assignment navigation', nav.includes('id: "work"')],
  ['all six roles retain visualizer/work access', ['cfo','fpna','controller','depthead','analyst','auditor'].every(r => access.includes(r + ':')) && access.includes('"visualizer", "work"')],
  ['wave and area charts', ui.includes('Wave / Line') && ui.includes('Area wave')],
  ['chart exports', ui.includes('Export PNG') && ui.includes('Download chart data CSV')],
  ['quality escalation pre-fills task', ui.includes('vizQualityEscalate') && ui.includes('#/work?title=')],
  ['task attachment, reply and redirect UI', ui.includes('taskFile') && ui.includes('/reply') && ui.includes('/redirect')],
  ['25 MB+ CSV support and stale-session recovery', ui.includes('MAX_RAW_CSV_BYTES = 50 * 1024 * 1024') && ui.includes('localAttachmentDb') && api.includes('MAX_TASK_ATTACHMENT_BYTES = 100 * 1024 * 1024') && read('Frontend/assets/js/app.js').includes('sessionStorage.getItem("av.localDemo") !== "1"')],
  ['dataset quality screening and correction assignment choices', ui.includes('screenDataset(data)') && ui.includes('Continue with this dataset anyway') && ui.includes('Assign this dataset for correction') && ui.includes('DATA QUALITY SCREENING FINDINGS')],
  ['task-specific dataset download is authenticated', ui.includes('/attachment`)') && api.includes('/api/work/tasks/{task_id}/attachment') && api.includes('You are not a participant in this task')],
  ['login enables browser-local demo fallback', read('Frontend/index.html').includes('browser-local demo') && read('Frontend/index.html').includes('av.localDemo')],
  ['sign-up form, member role and CFO user management', read('Frontend/index.html').includes('signupForm') && access.includes('member:') && access.includes('manage_users') && api.includes('/api/auth/register') && api.includes('/api/admin/users') && read('Frontend/app.html').includes('accounts.js')],
  ['backend dataset and workflow routes', api.includes('/api/datasets/active/data') && api.includes('/api/work/tasks/{task_id}/redirect')],
];
let failed = false;
for (const [name, ok] of checks) { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); if (!ok) failed = true; }
if (failed) process.exit(1);
console.log(`WORKFLOW UI SMOKE: ${checks.length} checks passed`);
