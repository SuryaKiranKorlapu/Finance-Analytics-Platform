# Deployment notes

## Local development

1. Copy `backend/.env.example` to `backend/.env`.
2. Run the backend using the Windows commands in `README.md`.
3. Keep `FINANCE_ENV=development`; the listed credentials are only local demo identities.
4. Keep `backend/.env`, the SQLite database, logs and user secrets out of source control.

## Production-mode configuration example (not a complete production deployment)

The current API has a production configuration guard for secrets, CORS and password hashes, but this does **not** make the whole product enterprise-ready. In particular, corporate OIDC/MFA and PostgreSQL are still outstanding, and several UI modules are client-side demonstrations.

1. Generate a high-entropy secret outside source control. For example, create one with a platform secret manager or a cryptographic random generator.
2. Create each user's PBKDF2 password hash using `python backend/create_user_hash.py`, or integrate a managed identity provider instead.
3. Supply a JSON array through a protected environment variable or secret store. Each entry must have `email`, `name`, an allowed `role`, and `password_hash`, e.g.:

```json
[
  {
    "email": "finance.user@company.com",
    "name": "Finance User",
    "role": "analyst",
    "password_hash": "pbkdf2_sha256$600000$BASE64URL_SALT$HEX_DIGEST"
  }
]
```

The hash shown above is a placeholder and will not authenticate. Do not use the demo passwords from README in production.

Set these environment values in the hosting platform/secret manager (not in a committed `.env`):

- `FINANCE_ENV=production`
- `FINANCE_SECRET_KEY` — at least 32 random non-placeholder characters
- `FINANCE_USERS_JSON` — the configured users with hashed passwords, unless replaced by a future SSO implementation
- `FINANCE_CORS_ORIGINS` — explicit HTTPS origins only; wildcard is rejected
- `FINANCE_DB_PATH` — durable, protected database path for the current SQLite implementation
- `FINANCE_ENABLE_DEMO_USERS=false`

Run under a managed service process and place behind a TLS-terminating reverse proxy with request limits, access logging, health monitoring and restricted network access. Production disables the FastAPI docs UI. The current version still requires a real production database, corporate SSO/MFA, server-side authorization for all sensitive data operations and independent testing before a company deployment.

## Verification checklist

- [ ] `python -m pytest -q backend/test_api.py` passes in CI.
- [ ] `node tests/smoke.js` passes in CI.
- [ ] No `.env`, demo credentials, real user hashes, databases, or sample payroll/financial data are in the deployment artifact.
- [ ] HTTPS, strict origin allowlist, proxy body limits, centralized rate limiting and access logs are configured.
- [ ] SSO/MFA, account lifecycle and session revocation have been verified.
- [ ] Row/field/tenant access is enforced at every backend query, report and export.
- [ ] Report generation, connector status, budget approvals and audit history use persisted backend workflows rather than demo state.
- [ ] Database migration, encrypted backups, restore drills, retention and incident runbooks are verified.
- [ ] A security review and relevant compliance review are signed off.
