# Enterprise review changes

This update hardens the existing project without claiming to supply missing corporate infrastructure.

## Implemented

- API upload authorization now applies to the first dataset as well as subsequent uploads: CFO and FP&A may upload; replacing an active dataset remains CFO-only.
- Dataset API rejects mismatched totals, blank/duplicate column names, mismatched row widths, extra request fields and over-limit payloads/row/column counts.
- Backend password verification uses PBKDF2-SHA256 hashes with random salts; `create_user_hash.py` is available for new configured users.
- API login has server-side lockout/throttling, generic invalid-credential errors, hashed bearer-token storage, 30-minute idle expiration, an 8-hour absolute lifetime and logout revocation.
- Production mode now fails closed if its secret, non-wildcard CORS allowlist or password-hashed user directory is missing; demo user identities and API documentation are not enabled in production mode.
- SQLite uses WAL/busy timeout; dataset activation and restore use explicit write transactions, and audit actions are stored server-side.
- Security headers and an upload request-size check were added.
- The login page uses the API as the authority when served by FastAPI instead of requiring a client-side password match first. A server health-check failure does not fall back to browser demo authentication.
- API tokens are kept in session storage rather than local storage and logout requests revoke the server token when possible.
- Selected UI actions that previously reported fake source syncs, budget imports, MFA/password updates, session revocation, or historical report downloads now clearly report that those integrations are not configured. Profile/role information is read-only in the current UI.
- Added API regression tests, developer test dependencies, Windows run/test scripts, and security/deployment guidance.

## Verification performed

- `python -m py_compile main.py create_user_hash.py test_api.py`
- `python -m pytest -q test_api.py` — 8 tests passed
- `node tests/smoke.js` — passed
- `node --check` on the edited JavaScript files — passed

## Still not implemented

Corporate OIDC/SSO and MFA, PostgreSQL, tenant and row/field security across all analytics/reporting queries, durable budget approval workflows, fully connected report export, live data source adapters, persistent alert delivery, centralized observability and a formal security/compliance review remain outstanding. The browser UI still has demo users/sample data and local-only workflows. This is a meaningful hardening pass, not a production certification.
