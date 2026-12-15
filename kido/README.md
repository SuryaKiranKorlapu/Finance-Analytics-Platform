# Finance Analytics Platform

A finance analytics prototype for management reporting, P&L, budget-vs-actual analysis, statistical forecasting, anomaly/exception review, dataset mapping and audit-oriented workflows. The project includes a no-build browser UI and an optional FastAPI + SQLite API.

> **Read before deployment:** this is a strengthened project-review/demo build, not a certified enterprise finance system. The UI still contains illustrative sample data and browser-local workflows. Do not load confidential company financial/payroll data or expose it to the public internet until the remaining production gates in `SECURITY.md` and `DEPLOYMENT.md` are complete.

## Run on Windows

**Quick UI preview (VS Code):** open the root `index.html` with VS Code Live Server, or open `Frontend/index.html` directly in a browser. Browser-local demo mode supports the UI and Work Assignments in this browser using `localStorage`; it does not share assignments with other people or provide server-side authorization. For persistent shared workflows across users, use the backend below.

**Full local backend:** double-click `RUN_WINDOWS.bat`, or use PowerShell:

```powershell
cd path\to\kido
cd backend
py -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
if (!(Test-Path .env)) { Copy-Item .env.example .env }
uvicorn main:app --host 127.0.0.1 --port 8000
```

Open `http://127.0.0.1:8000/`. The API health check is `http://127.0.0.1:8000/api/health`; interactive API docs are available at `http://127.0.0.1:8000/docs` in development mode only.

If PowerShell blocks environment activation, you can skip activation and run the environment's Python directly:

```powershell
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m uvicorn main:app --host 127.0.0.1 --port 8000
```

## Demo accounts (local development only)

| Role | Email | Demo password |
|---|---|---|
| CFO | `amrutha@gmail.com` | `Amrutha@2026` |
| FP&A | `sripriya@gmail.com` | `SriPriya@2026` |
| Regional controller | `suryakiran@gmail.com` | `SuryaKiran@2026` |
| Department head | `parkavi@gmail.com` | `Parkavi@2026` |
| Analyst | `asiya@gmail.com` | `Asiya@2026` |
| Auditor | `radhakrishna@gmail.com` | `RadhaKrishna@2026` |

These identities and passwords are for local evaluation only. They must never be used for a company environment. When served by FastAPI, login is checked server-side against PBKDF2 password hashes, and the API applies its own roles and session controls. Opening the HTML files directly uses the legacy browser demo path; that path is not a security boundary.

## Creating accounts (sign-up) and CFO control

Anyone can open `http://127.0.0.1:8000/`, choose **Create account**, enter a name, email and password (8+ characters with a letter and a number) and start using the app straight away. Sign-up needs the FastAPI server because accounts are stored in SQLite with PBKDF2-hashed passwords.

| Account type | What they can do |
|---|---|
| **Member** (every new sign-up) | Overview, Performance, Forecast and Work Assignments. Cannot see raw company records, payroll, audit logs or user management, cannot upload or attach datasets, and can only see their own assignments. Export is limited to 500 rows, twice a day. |
| **Built-in staff** (CFO, FP&A, Controller, Dept Head, Analyst, Auditor) | Unchanged from before. |
| **CFO** | Everything, plus **Users & Records**: every account (built-in and signed-up), each person's role, created and last sign-in time, the server activity trail for all users, and the ability to change a signed-up account's role or disable it. A change signs that person out immediately. The CFO role itself can never be granted from the UI or API. |

Safeguards: duplicate emails are rejected (including built-in ones), sign-ups are limited to 10 per hour per IP, sign-in lockout applies to signed-up accounts too, and a disabled account cannot sign in. The browser re-confirms its role with `/api/auth/me` on every page load, and the API checks the role on every request, so editing browser storage does not grant access.

Known gaps: there is no self-service password reset or email verification yet (a CFO can disable an account, but cannot set a new password), and browser-only preview mode (opening the HTML files without the server) cannot create accounts.

## Look and feel

- New indigo/violet brand palette with teal, amber and rose accents; charts, KPI tiles, buttons and badges share it.
- **Light / dark switch** in the top bar and on the sign-in page. First visit follows the device setting; the choice is remembered.
- Collapsible sidebar (button beside the logo), compact phone layout, password strength meter on sign-up, and toggle switches for options such as "Keep me signed in".
- All styling lives in `Frontend/assets/css/modern.css`, loaded after the older stylesheets, so it can be edited in one place.

## Tests

Install development dependencies and run the regression suite:

```powershell
cd backend
py -m pip install -r requirements-dev.txt
py -m pytest -q test_api.py
cd ..
node tests\smoke.js
```

`backend/test_api.py` covers API authentication, role checks, data validation, CFO-only replacement, audit/version access, logout revocation, login lockout, shared dataset reads, task attachments, replies, redirects and status updates. `tests/smoke.js` exercises finance-engine calculations; `tests/workflow-ui-smoke.js` checks that the new frontend module, navigation, chart modes and workflow routes remain wired. `RUN_TESTS_WINDOWS.bat` runs the configured checks.

## Backend API

| Method | Endpoint | Purpose / authorization |
|---|---|---|
| `GET` | `/api/health` | Process and database readiness probe |
| `POST` | `/api/auth/login` | Creates a bearer session; failed attempts are throttled |
| `POST` | `/api/auth/register` | Self-service sign-up; always creates a limited `member`; rate-limited per IP |
| `GET` | `/api/auth/me` | Returns the server's view of the current user (role confirmation) |
| `GET` | `/api/admin/users` | List all accounts; CFO only |
| `PATCH` | `/api/admin/users/{email}` | Change a signed-up account's role or disable/enable it; CFO only; revokes that user's sessions |
| `POST` | `/api/auth/logout` | Revokes the current server session |
| `GET` | `/api/datasets/active` | Active dataset metadata; authenticated users |
| `GET` | `/api/datasets/active/data` | Active dataset rows for visualization; staff roles only (not `member`) |
| `POST` | `/api/datasets` | Dataset upload; CFO/FP&A only; replacing an active dataset is CFO-only |
| `GET` | `/api/datasets/versions` | Version history; CFO/auditor only |
| `POST` | `/api/datasets/{version_id}/restore` | Restore a version; CFO only |
| `GET` | `/api/audit` | Backend API audit history; CFO/auditor only |
| `GET/POST` | `/api/work/tasks` | List/create role-based work assignments |
| `GET` | `/api/work/tasks/{task_id}` | Task detail, attachment, replies and route history for participants/managers |
| `POST` | `/api/work/tasks/{task_id}/reply` | Add a two-way reply |
| `POST` | `/api/work/tasks/{task_id}/redirect` | Redirect to another role with a required reason |
| `PATCH` | `/api/work/tasks/{task_id}/status` | Update task status and record a system message |

The API checks row/column consistency, duplicate column names and declared row totals; imposes payload/row/column bounds; retains prior dataset versions; and writes key API actions to SQLite audit history. API bearer tokens are stored hashed with an HMAC key, idle-expire after 30 minutes, have an 8-hour absolute lifetime and can be revoked through logout.

## Files

- `index.html`, `app.html` — root launchers for the frontend pages.
- `Frontend/` — login and app shells, `assets/css/`, and `assets/js/`.
- `backend/main.py` — FastAPI endpoints, role enforcement, sessions, data validation, SQLite persistence, and audit entries.
- `backend/create_user_hash.py` — creates a PBKDF2 hash for a configured user password.
- `backend/test_api.py` — API regression tests.
- `SECURITY.md` — implemented safeguards and known gaps.
- `DEPLOYMENT.md` — safe configuration notes and production readiness checklist.

## Current limits

Real corporate SSO/OIDC, MFA, PostgreSQL, tenant isolation, backend budget-approval workflows, production-grade row/field scopes, server-side report generation, persistent connector workers, notification delivery, central monitoring, backup/restore drills and independent security testing are **not** implemented. Several business modules remain local/demo workflows. The application must not be represented as production-ready until those are delivered and verified.

## Dataset Visualizer and Work Assignments

The application includes an interactive **Dataset Visualizer** for wave/line, area, bar, scatter and histogram charts; it is no longer shown as a separate sidebar item. The workflow module remains registered for direct internal navigation and data-issue escalation. Every authenticated role can visualize the active dataset. **Work Assignments** supports persistent task creation, role-based assignment (CFO, FP&A, IRC, HMD, BA and Internal Audit), dataset snapshot attachments, replies, status updates and two-way redirection with routing history.

See [`docs/WORKFLOW_AND_VISUALIZATION.md`](docs/WORKFLOW_AND_VISUALIZATION.md) for workflow behavior, API endpoints, attachment limits and data-access considerations. Run `python -m pytest -q backend/test_api.py` from the project root (after installing `backend/requirements-dev.txt`) and `node tests/smoke.js` for regression checks.


## Project structure

```text
project-root/
├── index.html                 # launcher for Frontend/index.html
├── app.html                   # launcher for Frontend/app.html
├── Frontend/                  # all actual browser UI
│   ├── index.html             # sign-in page
│   ├── app.html               # application shell
│   └── assets/
│       ├── css/               # application styles
│       └── js/                # UI modules, charts, finance engine
├── backend/                   # FastAPI, SQLite, auth, API tests
├── tests/                     # frontend regression checks
├── docs/                      # workflow and implementation notes
├── RUN_WINDOWS.bat            # optional shared backend launcher
└── RUN_TESTS_WINDOWS.bat      # regression suite
```


## Work assignment datasets (v7)

- CSV attachments support up to **50 MB raw file size**, **250,000 data rows**, and **100 MB parsed JSON size**. A 25 MB+ upload requires browser memory and sufficient backend/database storage.
- The assignment form screens blank/null-like cells, duplicate rows, malformed row widths, and basic structure before submission. When issues are detected, choose either **Continue with this dataset anyway** or **Assign this dataset for correction**. The correction option creates a normal work assignment with the dataset attached and the findings added to the task description.
- Each task stores its own dataset snapshot. The task details show a **Download assigned dataset CSV** action; the backend checks task participation before allowing the download.
- When opening the frontend directly in browser-local demo mode, large attachments are stored in IndexedDB and remain local to that browser/profile. They are not shared across users or computers. For shared assignments, sign in through the backend-served app and use the same team server.
- Basic quality screening cannot determine business correctness or every domain-specific validation rule; review the findings and use business-specific controls for production datasets.
