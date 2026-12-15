# Security posture and review notes

## Safeguards included in this revision

- FastAPI dataset upload checks authorization before checking whether an active dataset already exists; only CFO and FP&A can upload, and only CFO can replace an active dataset.
- Pydantic request models reject unexpected fields, invalid row totals, duplicate/blank columns, inconsistent row width, and oversized row/column counts.
- PBKDF2-HMAC-SHA256 password hash verification uses per-password salts for backend accounts. Use `backend/create_user_hash.py` to produce hashes; do not store raw passwords in `FINANCE_USERS_JSON`.
- Login attempts are throttled by email and client IP after five failures for five minutes. Deployments behind reverse proxies must carefully configure trusted proxy behavior at the edge; this app does not blindly trust forwarded IP headers.
- Bearer tokens are high-entropy random values; only HMAC digests are stored. Sessions expire after 30 minutes idle, have an eight-hour absolute cap, and can be revoked by logout.
- Production startup fails when the secret, allowed CORS origins or configured hashed user directory are missing; demo identities and API documentation are disabled in production mode.
- SQLite uses a busy timeout and WAL mode; data writes and restore operations are transactional. Key API actions and denials are audited. Work assignment creation, replies, redirects and status changes are persisted and audited.
- Work assignments are visible to the creator, involved/assigned roles, and designated workflow reviewer roles (CFO, FP&A and Internal Audit). Attachments are validated and limited to 10,000 rows / 25 MB.
- The Dataset Visualizer uses an authenticated endpoint for the active dataset and supports interactive charts plus a quick blank-cell/duplicate-row screen with escalation into Work Assignments.
- Response headers include MIME-sniffing and framing protections. Auth responses are marked `no-store`.

## Important gaps (do not skip)

1. **Corporate identity:** no Microsoft Entra ID/Okta/Keycloak OIDC integration, MFA, conditional access, SCIM provisioning, password reset flow, or managed session policy. The local demo credentials remain visible in demo assets and documentation; never deploy those identities.
2. **Data authorization:** the new `/api/datasets/active/data` endpoint intentionally allows every authenticated role to read the entire active dataset for the requested shared visualization workflow. It does not implement row/field masking. Do not include payroll, personal data, or fields restricted by department/region in the active shared dataset until server-side field-level policies and masking are implemented. The UI still contains browser-local calculations, demo users/role mappings, sample datasets and local audit history; browser controls are not a security boundary.
3. **Database:** SQLite is for development/evaluation, not a multi-user enterprise production database. PostgreSQL migrations, encryption/backup policy, retention, disaster-recovery testing, least-privilege DB access and operational ownership remain outstanding.
4. **Reports and integrations:** source-sync cards, some report-history rows, password/MFA administration, cross-session management, and some budget/approval controls are prototypes or local workflows. They do not represent live integrations or persisted enterprise approvals. The UI was changed to stop showing fake success for selected connector/import actions, but not every demo workflow has been converted.
5. **Web app security:** no comprehensive CSP, CSRF design for cookie-based sessions, central rate-limiting/WAF, secure reverse-proxy configuration, dependency scanning, penetration test, threat model, privacy review, or formal security sign-off is included.
6. **Operational resilience:** no PostgreSQL high availability, central metrics/logs/traces, alert routing, backup restore drill, incident response, or disaster-recovery objectives are defined.

## Release gate

Before a real-company pilot, complete identity integration, remove browser demo credentials from the deployed frontend, migrate all confidential data paths to authorized backend APIs, enforce row/field/tenant scopes server-side, add end-to-end tests and audit integrations, deploy behind TLS with strict origin controls, scan dependencies, test backups/restore and obtain a security review. Do not upload real payroll or confidential financial information into this build until those controls are in place.
