# Dataset Visualization and Work Assignment Workflow

## Features

- Dataset Visualizer supports interactive Plotly wave/line, area, bar, scatter, and histogram charts.
- Every authenticated role can read the active dataset for visualization. Dataset upload and replacement permissions are unchanged and remain server-enforced.
- Work Assignments creates persistent tasks with title, request, priority, due date, role assignment, and an optional dataset snapshot.
- Tasks support replies, status changes, bidirectional redirection, and routing history.
- Supported role routing: CFO (`cfo`), FP&A (`fpna`), IRC (`controller`), HMD (`depthead`), BA (`analyst`), and Internal Audit (`auditor`).
- Attachments can be an active dataset snapshot or a CSV file. Task attachments are limited to 250,000 rows and 25 MB of parsed JSON data; CSV files may be up to 25 MB raw, subject to the parsed-payload limit. The UI displays the selected file size and explains any limit that is exceeded. The raw CSV upload limit is 25 MB and the parsed attachment limit is 25 MB; split or filter a file if it exceeds either byte limit.

## API endpoints

- `GET /api/datasets/active/data` — authenticated dataset metadata and rows for visualization.
- `GET /api/work/tasks` — current user's inbox/outbox and routing roles.
- `POST /api/work/tasks` — create assignment and optional dataset snapshot.
- `GET /api/work/tasks/{task_id}` — task detail, attachment, messages and route history.
- `POST /api/work/tasks/{task_id}/reply` — add a reply.
- `POST /api/work/tasks/{task_id}/redirect` — redirect to another role with a reason.
- `PATCH /api/work/tasks/{task_id}/status` — update task status.

All endpoints require a bearer session. Sign in through `http://127.0.0.1:8000/` after starting `RUN_WINDOWS.bat`; opening `index.html` or `app.html` directly from File Explorer does not create a server session. The sign-in screen now blocks browser-only sign-in when the API is unavailable, rather than letting users reach a workflow that cannot save. SQLite tables are created automatically and existing database content is retained.

## Navigation and browser cache

- Dataset Visualizer remains available to authorized roles but is not listed as a separate sidebar item beneath Data & Mapping.
- Static asset cache versions are bumped with this release. After replacing an older extracted project, close old app tabs and reopen the new project URL.

## Important operational notes

- The shared dataset visualization endpoint intentionally makes the active dataset readable to every authenticated role, per the product requirement. Do not use this behavior for payroll or other restricted columns until row/field-level policies and data masking are implemented.
- The current task notification behavior is in-app only. Email/Teams notifications require a configured delivery integration.
- CSV attachments are snapshots, not live links to the source dataset. This preserves what was assigned at the time of creation.
- Before deployment, run the tests and complete an access-control review against real business data and retention policies.


## Frontend-only VS Code preview

Open the root `index.html` with Live Server (or open `Frontend/index.html` directly). If the backend is unavailable, sign-in uses the built-in demo account directory and work assignments/replies/routing are stored in browser `localStorage`. This is a single-browser demo only; it is not shared across users and must not be used for confidential finance data. Use `RUN_WINDOWS.bat` for server-backed shared assignments and server-side authorization.

## Assignment dataset quality and delivery (v7)

Before creating an assignment with a CSV, the form performs a basic completeness screen for blank/null-like values, duplicate rows, rows whose field count differs from the header, and basic CSV structure. If issues are found, the creator must explicitly choose either to continue with the dataset or assign a correction task. The correction task keeps the dataset attached, includes the findings in the task description, and is routed to the team selected in the assignment form.

CSV task attachments accept up to 50 MB raw size, 250,000 data rows, and 100 MB parsed JSON size. The backend request limit is 128 MB. Each task has its own dataset snapshot and an authenticated task-specific CSV download endpoint. The endpoint checks task participation and records a download audit event. Task detail responses return attachment metadata rather than transmitting the full dataset on every refresh.

When using browser-local demo mode through the frontend launcher, IndexedDB stores attachment snapshots so files larger than the browser localStorage quota can be used within that browser profile. Browser-local assignments are not synchronized across computers or users. Shared team workflow requires the backend server.
