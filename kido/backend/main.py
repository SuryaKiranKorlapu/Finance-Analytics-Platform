"""Finance Analytics Platform API.

Local mode is a teaching/demo configuration. Production mode fails closed unless a
strong secret and hashed user directory are supplied through the environment.
This API is not a substitute for corporate SSO, network controls, or a security review.
"""
from __future__ import annotations

import base64
import csv
import io
import hashlib
import hmac
import json
import os
import re
import secrets
import sqlite3
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from fastapi import FastAPI, Header, HTTPException, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict, Field, model_validator

ROOT = Path(__file__).resolve().parent
try:
    from dotenv import load_dotenv
    load_dotenv(ROOT / ".env", override=False)
except ImportError:
    # Environment variables supplied by the host still work without python-dotenv.
    pass

APP_ENV = os.getenv("FINANCE_ENV", "development").strip().lower()
IS_PRODUCTION = APP_ENV in {"production", "prod"}
SECRET_KEY = os.getenv("FINANCE_SECRET_KEY", "local-development-secret-do-not-use-in-production-42")
if IS_PRODUCTION and (len(SECRET_KEY) < 32 or SECRET_KEY.startswith("replace-with-") or "development" in SECRET_KEY.lower()):
    raise RuntimeError("Production requires FINANCE_SECRET_KEY with at least 32 non-placeholder characters.")

DB_PATH = Path(os.getenv("FINANCE_DB_PATH", str(ROOT / "finance.db"))).expanduser().resolve()
TOKEN_IDLE_TTL = 30 * 60
TOKEN_ABSOLUTE_TTL = 8 * 60 * 60
LOGIN_MAX_FAILURES = 5
LOGIN_LOCK_SECONDS = 5 * 60
MAX_ROWS = 250_000
MAX_COLUMNS = 500
MAX_BODY_BYTES = 128 * 1024 * 1024
MAX_TASK_ATTACHMENT_BYTES = 100 * 1024 * 1024

ROLES = {"cfo", "fpna", "controller", "depthead", "analyst", "auditor"}
ROLE_LABELS = {"cfo": "CFO", "fpna": "FP&A", "controller": "IRC", "depthead": "HMD", "analyst": "BA", "auditor": "Internal Audit"}
# Self-service sign-ups always start as "member": a limited role that cannot see raw company
# records. Only the CFO can promote a registered account (never to CFO) from the Users page.
MEMBER_ROLE = "member"
ACCOUNT_ROLES = ROLES | {MEMBER_ROLE}
GRANTABLE_ROLES = (ROLES - {"cfo"}) | {MEMBER_ROLE}
REGISTER_MAX_PER_HOUR = 10
EMAIL_RE = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")
_DEMO_USERS = {
    "amrutha@gmail.com": {"name": "Amrutha", "role": "cfo", "password_hash": "pbkdf2_sha256$600000$xeXefPKEcWIjvJp-Bzf1vg$0a63d404152268d2331a2d6a5b4f82a5a5bdc56a7c47df13b30512bd5efd6842"},
    "sripriya@gmail.com": {"name": "Sri Priya", "role": "fpna", "password_hash": "pbkdf2_sha256$600000$WiT6OsLQZ6Kz1lo9pze_lg$25047e72757e61406d79324084eed95bd222d74cb9eacdc7ab68f38e60bdb305"},
    "suryakiran@gmail.com": {"name": "Surya Kiran", "role": "controller", "password_hash": "pbkdf2_sha256$600000$ITYIaeYOo7R1NpKC4rEkag$c6dc40eefae643b1fd0f2f31f3bdc362e0c81e64a98337c5ddeef22c8bbd9e6c"},
    "parkavi@gmail.com": {"name": "Parkavi", "role": "depthead", "password_hash": "pbkdf2_sha256$600000$mmINYJnoSVoWIRlmiIXhsg$049b2bf059adee7b1b9a68c92911793737cb10a3e5264c6804fc4e2df43817ce"},
    "asiya@gmail.com": {"name": "Asiya", "role": "analyst", "password_hash": "pbkdf2_sha256$600000$3ts0_TEayE7XdXOXKzV3ZQ$dca20dfe2a1767ba9e3b22e19d6aa29563cce42071ed34aaf90b8ecc9c9d2a0a"},
    "radhakrishna@gmail.com": {"name": "Radha Krishna", "role": "auditor", "password_hash": "pbkdf2_sha256$600000$QGkA1NFGKBUYBZh5J3trUg$1306af8904088e1d0315a9de6bf666762eb2f0b32d765df1e2a507f2de14f6db"},
}


def _load_users() -> dict[str, dict[str, str]]:
    raw = os.getenv("FINANCE_USERS_JSON", "").strip()
    if raw:
        try:
            items = json.loads(raw)
        except json.JSONDecodeError as exc:
            raise RuntimeError("FINANCE_USERS_JSON must be valid JSON.") from exc
        if not isinstance(items, list) or not items:
            raise RuntimeError("FINANCE_USERS_JSON must be a non-empty JSON array.")
        users: dict[str, dict[str, str]] = {}
        for item in items:
            if not isinstance(item, dict):
                raise RuntimeError("Each FINANCE_USERS_JSON item must be an object.")
            email = str(item.get("email", "")).strip().lower()
            name = str(item.get("name", "")).strip()
            role = str(item.get("role", "")).strip().lower()
            password_hash = str(item.get("password_hash", "")).strip()
            if not email or len(email) > 254 or not name or role not in ROLES or not password_hash.startswith("pbkdf2_sha256$"):
                raise RuntimeError("Every configured user needs email, name, an allowed role, and a PBKDF2 password_hash.")
            if email in users:
                raise RuntimeError(f"Duplicate user email configured: {email}")
            users[email] = {"name": name, "role": role, "password_hash": password_hash}
        return users

    enable_demo_default = "false" if IS_PRODUCTION else "true"
    demo_enabled = os.getenv("FINANCE_ENABLE_DEMO_USERS", enable_demo_default).strip().lower() in {"1", "true", "yes"}
    if IS_PRODUCTION and demo_enabled:
        raise RuntimeError("Demo users cannot be enabled in production.")
    if IS_PRODUCTION:
        raise RuntimeError("Production requires FINANCE_USERS_JSON containing PBKDF2 password hashes, or an SSO integration.")
    return dict(_DEMO_USERS) if demo_enabled else {}


if IS_PRODUCTION and os.getenv("FINANCE_ENABLE_DEMO_USERS", "false").strip().lower() in {"1", "true", "yes"}:
    raise RuntimeError("Demo users cannot be enabled in production.")

USERS = _load_users()
if IS_PRODUCTION:
    origins = [x.strip() for x in os.getenv("FINANCE_CORS_ORIGINS", "").split(",") if x.strip()]
    if not origins or "*" in origins:
        raise RuntimeError("Production requires explicit FINANCE_CORS_ORIGINS; wildcard origins are not allowed.")
else:
    origins = [x.strip() for x in os.getenv("FINANCE_CORS_ORIGINS", "http://127.0.0.1:8000,http://localhost:8000").split(",") if x.strip()]

app = FastAPI(
    title="Finance Analytics Platform API",
    version="1.3.0",
    docs_url=None if IS_PRODUCTION else "/docs",
    redoc_url=None if IS_PRODUCTION else "/redoc",
    openapi_url=None if IS_PRODUCTION else "/openapi.json",
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=False,
    allow_methods=["GET", "POST", "PATCH", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
    max_age=600,
)


@app.middleware("http")
async def security_headers_and_body_limit(request: Request, call_next):
    content_length = request.headers.get("content-length")
    if content_length:
        try:
            if int(content_length) > MAX_BODY_BYTES:
                return Response("Request body too large", status_code=413)
        except ValueError:
            return Response("Invalid Content-Length", status_code=400)
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    response.headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
    response.headers.setdefault("Cache-Control", "no-store" if request.url.path.startswith("/api/auth") else "no-cache")
    return response


class LoginIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    email: str = Field(min_length=3, max_length=254)
    password: str = Field(min_length=1, max_length=1024)


class RegisterIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(min_length=2, max_length=80)
    email: str = Field(min_length=5, max_length=254)
    password: str = Field(min_length=8, max_length=128)

    @model_validator(mode="after")
    def validate_account(self):
        self.name = " ".join(self.name.split())
        self.email = self.email.strip().lower()
        if len(self.name) < 2 or any(ord(c) < 32 for c in self.name):
            raise ValueError("Enter your full name.")
        if not EMAIL_RE.match(self.email):
            raise ValueError("Enter a valid email address.")
        if not (any(c.isalpha() for c in self.password) and any(c.isdigit() for c in self.password)):
            raise ValueError("Password must contain at least one letter and one number.")
        if self.password.lower() == self.email:
            raise ValueError("Password must not be the same as your email.")
        return self


class AdminUserPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    role: str | None = Field(default=None, max_length=32)
    disabled: bool | None = None


class WorkTaskIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    title: str = Field(min_length=3, max_length=180)
    description: str = Field(min_length=3, max_length=8000)
    priority: str = Field(default="Normal", pattern="^(Low|Normal|High|Critical)$")
    assigned_role: str = Field(min_length=2, max_length=32)
    due_date: str | None = Field(default=None, max_length=10)
    attachment: dict[str, Any] | None = None

    @model_validator(mode="after")
    def validate_task(self):
        self.assigned_role = self.assigned_role.strip().lower()
        if self.assigned_role not in ROLES:
            raise ValueError("Unknown recipient role.")
        if self.attachment is not None:
            columns = self.attachment.get("columns")
            rows = self.attachment.get("rows")
            name = self.attachment.get("name", "attached-dataset.csv")
            if not isinstance(columns, list) or not columns or len(columns) > 100:
                raise ValueError("Attached dataset must contain 1-100 columns.")
            if not isinstance(rows, list) or len(rows) > 250000:
                raise ValueError("Attached dataset must contain at most 250,000 rows.")
            if any(not isinstance(r, list) or len(r) != len(columns) for r in rows):
                raise ValueError("Attached dataset rows must match the column count.")
            if len(json.dumps(self.attachment, ensure_ascii=False, default=str).encode("utf-8")) > MAX_TASK_ATTACHMENT_BYTES:
                raise ValueError("Parsed task dataset exceeds 100 MB. Split or filter the CSV and retry. The raw CSV upload limit is 50 MB.")
            if not isinstance(name, str) or len(name) > 255:
                raise ValueError("Invalid attachment filename.")
        return self


class WorkMessageIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    message: str = Field(min_length=1, max_length=8000)


class WorkRedirectIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    assigned_role: str = Field(min_length=2, max_length=32)
    note: str = Field(min_length=3, max_length=4000)


class DatasetIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(min_length=1, max_length=255)
    type: str = Field(default="UNKNOWN", min_length=1, max_length=32)
    total: int = Field(ge=1, le=MAX_ROWS)
    columns: list[str] = Field(min_length=1, max_length=MAX_COLUMNS)
    rows: list[list[Any]] = Field(min_length=1, max_length=MAX_ROWS)
    importedAt: str | None = Field(default=None, max_length=64)

    @model_validator(mode="after")
    def check_tabular_shape(self):
        normalized = [c.strip().casefold() for c in self.columns]
        if any(not c or len(c) > 255 for c in self.columns):
            raise ValueError("Column names must be non-empty and at most 255 characters.")
        if len(set(normalized)) != len(normalized):
            raise ValueError("Column names must be unique, ignoring case and surrounding spaces.")
        if self.total != len(self.rows):
            raise ValueError("Declared total must match the number of uploaded rows.")
        if any(len(row) != len(self.columns) for row in self.rows):
            raise ValueError("Every row must match the column count.")
        if any(len(row) > MAX_COLUMNS for row in self.rows):
            raise ValueError("Dataset has too many columns.")
        return self


def db() -> sqlite3.Connection:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(str(DB_PATH), timeout=10)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA busy_timeout=10000")
    con.execute("PRAGMA foreign_keys=ON")
    return con


def init_db() -> None:
    with db() as con:
        con.execute("PRAGMA journal_mode=WAL")
        con.execute("CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, email TEXT NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL, created_at INTEGER NOT NULL DEFAULT 0, last_seen_at INTEGER NOT NULL DEFAULT 0, expires_at INTEGER NOT NULL, absolute_expires_at INTEGER NOT NULL DEFAULT 0)")
        # Migrate local databases created by earlier versions without dropping sessions/data.
        session_columns = {r["name"] for r in con.execute("PRAGMA table_info(sessions)").fetchall()}
        for col, declaration in (("created_at", "INTEGER NOT NULL DEFAULT 0"), ("last_seen_at", "INTEGER NOT NULL DEFAULT 0"), ("absolute_expires_at", "INTEGER NOT NULL DEFAULT 0")):
            if col not in session_columns:
                con.execute(f"ALTER TABLE sessions ADD COLUMN {col} {declaration}")
        con.execute("CREATE TABLE IF NOT EXISTS dataset_versions (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, file_type TEXT, total_rows INTEGER NOT NULL, columns_json TEXT NOT NULL, rows_json TEXT NOT NULL, created_at TEXT NOT NULL, created_by TEXT NOT NULL, is_active INTEGER NOT NULL DEFAULT 0)")
        con.execute("CREATE TABLE IF NOT EXISTS audit_log (id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT NOT NULL, email TEXT NOT NULL, role TEXT NOT NULL, action TEXT NOT NULL, detail TEXT NOT NULL)")
        con.execute("CREATE TABLE IF NOT EXISTS login_attempts (email TEXT NOT NULL, client_ip TEXT NOT NULL, failures INTEGER NOT NULL DEFAULT 0, locked_until INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL, PRIMARY KEY(email, client_ip))")
        con.execute("CREATE TABLE IF NOT EXISTS users (email TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'member', password_hash TEXT NOT NULL, created_at TEXT NOT NULL, last_login_at TEXT, disabled INTEGER NOT NULL DEFAULT 0)")
        con.execute("CREATE TABLE IF NOT EXISTS register_attempts (client_ip TEXT NOT NULL, at INTEGER NOT NULL)")
        con.execute("CREATE INDEX IF NOT EXISTS idx_register_attempts_ip ON register_attempts(client_ip, at)")
        con.execute("CREATE TABLE IF NOT EXISTS work_tasks (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, description TEXT NOT NULL, priority TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'Open', created_at TEXT NOT NULL, updated_at TEXT NOT NULL, created_by TEXT NOT NULL, created_by_role TEXT NOT NULL, assigned_role TEXT NOT NULL, due_date TEXT, attachment_json TEXT, route_history_json TEXT NOT NULL DEFAULT '[]')")
        con.execute("CREATE TABLE IF NOT EXISTS work_messages (id INTEGER PRIMARY KEY AUTOINCREMENT, task_id INTEGER NOT NULL REFERENCES work_tasks(id) ON DELETE CASCADE, created_at TEXT NOT NULL, email TEXT NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'reply', message TEXT NOT NULL)")
        con.execute("CREATE INDEX IF NOT EXISTS idx_work_tasks_assignee ON work_tasks(assigned_role, updated_at)")
        con.execute("CREATE INDEX IF NOT EXISTS idx_work_messages_task ON work_messages(task_id, id)")
        # Legacy data may have more than one active row; normalize before creating the invariant index.
        active = con.execute("SELECT id FROM dataset_versions WHERE is_active=1 ORDER BY id DESC").fetchall()
        for old in active[1:]:
            con.execute("UPDATE dataset_versions SET is_active=0 WHERE id=?", (old["id"],))
        con.execute("CREATE UNIQUE INDEX IF NOT EXISTS one_active_dataset ON dataset_versions(is_active) WHERE is_active=1")


init_db()


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _token_digest(token: str) -> str:
    return hmac.new(SECRET_KEY.encode("utf-8"), token.encode("utf-8"), hashlib.sha256).hexdigest()


def verify_password(password: str, encoded: str) -> bool:
    """Verify PBKDF2 password hashes generated by create_user_hash.py."""
    try:
        scheme, iterations_text, salt_text, expected = encoded.split("$", 3)
        if scheme != "pbkdf2_sha256":
            return False
        iterations = int(iterations_text)
        if iterations < 200_000 or iterations > 2_000_000:
            return False
        salt = base64.urlsafe_b64decode(salt_text + "=" * (-len(salt_text) % 4))
        actual = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, iterations).hex()
        return hmac.compare_digest(actual, expected)
    except (ValueError, TypeError, UnicodeError):
        return False


def hash_password(password: str) -> str:
    """Create a salted PBKDF2 hash in the same format create_user_hash.py produces."""
    salt = os.urandom(16)
    iterations = 600_000
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, iterations).hex()
    salt_text = base64.urlsafe_b64encode(salt).decode("ascii").rstrip("=")
    return f"pbkdf2_sha256${iterations}${salt_text}${digest}"


def find_account(email: str) -> dict[str, Any] | None:
    """Look in the configured/demo directory first, then in self-registered accounts."""
    record = USERS.get(email)
    if record:
        return {"email": email, "name": record["name"], "role": record["role"], "password_hash": record["password_hash"], "disabled": False, "registered": False}
    with db() as con:
        row = con.execute("SELECT email,name,role,password_hash,disabled FROM users WHERE email=?", (email,)).fetchone()
    if not row:
        return None
    return {"email": row["email"], "name": row["name"], "role": row["role"], "password_hash": row["password_hash"], "disabled": bool(row["disabled"]), "registered": True}


def issue_session(email: str, name: str, role: str) -> dict[str, Any]:
    token = secrets.token_urlsafe(48)
    now = int(time.time())
    with db() as con:
        con.execute(
            "INSERT INTO sessions(token_hash,email,name,role,created_at,last_seen_at,expires_at,absolute_expires_at) VALUES(?,?,?,?,?,?,?,?)",
            (_token_digest(token), email, name, role, now, now, now + TOKEN_IDLE_TTL, now + TOKEN_ABSOLUTE_TTL),
        )
    return {"access_token": token, "token_type": "bearer", "expires_in": TOKEN_IDLE_TTL, "user": {"email": email, "name": name, "role": role}}


def audit(email: str, role: str, action: str, detail: str) -> None:
    with db() as con:
        con.execute(
            "INSERT INTO audit_log(created_at,email,role,action,detail) VALUES(?,?,?,?,?)",
            (now_iso(), email, role, action[:100], detail[:1000]),
        )


def _get_session(authorization: str | None) -> dict[str, Any]:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(401, "Bearer token required")
    token = authorization[7:].strip()
    if not token or len(token) > 512:
        raise HTTPException(401, "Invalid session")
    digest = _token_digest(token)
    now = int(time.time())
    with db() as con:
        row = con.execute(
            "SELECT email,name,role,expires_at,absolute_expires_at FROM sessions WHERE token_hash=?",
            (digest,),
        ).fetchone()
        if not row or row["expires_at"] < now or row["absolute_expires_at"] < now:
            if row:
                con.execute("DELETE FROM sessions WHERE token_hash=?", (digest,))
            raise HTTPException(401, "Session expired. Sign in again.")
        # Sliding 30-minute idle timeout, capped by the eight-hour absolute lifetime.
        new_expiry = min(now + TOKEN_IDLE_TTL, row["absolute_expires_at"])
        con.execute("UPDATE sessions SET last_seen_at=?,expires_at=? WHERE token_hash=?", (now, new_expiry, digest))
        return {"email": row["email"], "name": row["name"], "role": row["role"]}


def get_user(authorization: str | None = Header(default=None)) -> dict[str, Any]:
    return _get_session(authorization)


def _login_state(email: str, client_ip: str) -> tuple[int, int]:
    now = int(time.time())
    with db() as con:
        row = con.execute("SELECT failures,locked_until FROM login_attempts WHERE email=? AND client_ip=?", (email, client_ip)).fetchone()
        if not row:
            return 0, 0
        if row["locked_until"] > now:
            return row["failures"], row["locked_until"]
        if row["locked_until"] and row["locked_until"] <= now:
            con.execute("DELETE FROM login_attempts WHERE email=? AND client_ip=?", (email, client_ip))
            return 0, 0
        return row["failures"], 0


def _record_login_failure(email: str, client_ip: str) -> int:
    now = int(time.time())
    with db() as con:
        row = con.execute("SELECT failures,locked_until FROM login_attempts WHERE email=? AND client_ip=?", (email, client_ip)).fetchone()
        failures = 0 if not row or (row["locked_until"] and row["locked_until"] <= now) else int(row["failures"])
        failures += 1
        locked_until = now + LOGIN_LOCK_SECONDS if failures >= LOGIN_MAX_FAILURES else 0
        con.execute(
            "INSERT INTO login_attempts(email,client_ip,failures,locked_until,updated_at) VALUES(?,?,?,?,?) "
            "ON CONFLICT(email,client_ip) DO UPDATE SET failures=excluded.failures,locked_until=excluded.locked_until,updated_at=excluded.updated_at",
            (email, client_ip, failures, locked_until, now),
        )
        return locked_until


def _clear_login_failures(email: str, client_ip: str) -> None:
    with db() as con:
        con.execute("DELETE FROM login_attempts WHERE email=? AND client_ip=?", (email, client_ip))


def _require_role(user: dict[str, Any], allowed: set[str], message: str) -> None:
    if user["role"] not in allowed:
        audit(user["email"], user["role"], "Authorization denied", message)
        raise HTTPException(403, message)


@app.get("/api/health")
def health() -> dict[str, str]:
    # A database check makes this endpoint useful as a readiness probe, not only a process check.
    with db() as con:
        con.execute("SELECT 1").fetchone()
    return {"status": "ok", "service": "finance-analytics-api", "time": now_iso(), "environment": "production" if IS_PRODUCTION else "development"}


@app.post("/api/auth/login")
def login(body: LoginIn, request: Request) -> dict[str, Any]:
    email = body.email.strip().lower()
    client_ip = request.client.host if request.client else "unknown"
    failures, locked_until = _login_state(email, client_ip)
    now = int(time.time())
    if locked_until > now:
        raise HTTPException(429, "Too many sign-in attempts. Try again in a few minutes.", headers={"Retry-After": str(locked_until - now)})

    record = find_account(email)
    # Use a dummy hash verification for unknown users to reduce obvious timing differences.
    dummy_hash = "pbkdf2_sha256$600000$eHh4eHh4eHh4eHh4eHh4eA$" + "0" * 64
    valid = verify_password(body.password, record["password_hash"] if record else dummy_hash)
    if not record or not valid:
        locked = _record_login_failure(email, client_ip)
        if locked:
            raise HTTPException(429, "Too many sign-in attempts. Try again in a few minutes.", headers={"Retry-After": str(LOGIN_LOCK_SECONDS)})
        raise HTTPException(401, "Invalid email or password")
    if record["disabled"]:
        # Only revealed after the correct password, so this does not help anyone guess accounts.
        audit(email, record["role"], "Sign in blocked", "Account is disabled")
        raise HTTPException(403, "This account has been disabled. Contact the CFO.")

    _clear_login_failures(email, client_ip)
    if record["registered"]:
        with db() as con:
            con.execute("UPDATE users SET last_login_at=? WHERE email=?", (now_iso(), email))
    session = issue_session(email, record["name"], record["role"])
    audit(email, record["role"], "Sign in", "Session created")
    return session


@app.post("/api/auth/register", status_code=201)
def register(body: RegisterIn, request: Request) -> dict[str, Any]:
    """Self-service sign-up. New accounts are always limited 'member' accounts."""
    client_ip = request.client.host if request.client else "unknown"
    now = int(time.time())
    with db() as con:
        con.execute("DELETE FROM register_attempts WHERE at < ?", (now - 3600,))
        recent = con.execute("SELECT COUNT(*) AS n FROM register_attempts WHERE client_ip=? AND at>=?", (client_ip, now - 3600)).fetchone()["n"]
        if recent >= REGISTER_MAX_PER_HOUR:
            raise HTTPException(429, "Too many accounts created from this network. Try again later.", headers={"Retry-After": "3600"})
        con.execute("INSERT INTO register_attempts(client_ip,at) VALUES(?,?)", (client_ip, now))
    if body.email in USERS:
        raise HTTPException(409, "An account with this email already exists. Sign in instead.")
    password_hash = hash_password(body.password)
    try:
        with db() as con:
            con.execute(
                "INSERT INTO users(email,name,role,password_hash,created_at,last_login_at,disabled) VALUES(?,?,?,?,?,?,0)",
                (body.email, body.name, MEMBER_ROLE, password_hash, now_iso(), now_iso()),
            )
    except sqlite3.IntegrityError:
        raise HTTPException(409, "An account with this email already exists. Sign in instead.")
    audit(body.email, MEMBER_ROLE, "Account created", f"Self-registered as {body.name}")
    return issue_session(body.email, body.name, MEMBER_ROLE)


@app.get("/api/auth/me")
def me(authorization: str | None = Header(default=None)) -> dict[str, Any]:
    """Lets the browser confirm its role with the server instead of trusting stored text."""
    user = get_user(authorization)
    return {"user": {"email": user["email"], "name": user["name"], "role": user["role"]}}


@app.post("/api/auth/logout")
def logout(authorization: str | None = Header(default=None)) -> dict[str, bool]:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(401, "Bearer token required")
    token = authorization[7:].strip()
    digest = _token_digest(token)
    with db() as con:
        row = con.execute("SELECT email,role FROM sessions WHERE token_hash=?", (digest,)).fetchone()
        if not row:
            return {"ok": True}
        con.execute("DELETE FROM sessions WHERE token_hash=?", (digest,))
    audit(row["email"], row["role"], "Sign out", "Session revoked")
    return {"ok": True}


@app.get("/api/datasets/active")
def active_dataset(authorization: str | None = Header(default=None)) -> dict[str, Any]:
    user = get_user(authorization)
    with db() as con:
        row = con.execute("SELECT id,name,file_type,total_rows,columns_json,created_at,created_by FROM dataset_versions WHERE is_active=1").fetchone()
    if not row:
        return {"active": False, "dataset": None}
    return {"active": True, "dataset": {"id": row["id"], "name": row["name"], "type": row["file_type"], "total": row["total_rows"], "columns": json.loads(row["columns_json"]), "importedAt": row["created_at"], "createdBy": row["created_by"]}, "viewerRole": user["role"]}


@app.get("/api/datasets/active/data")
def active_dataset_data(authorization: str | None = Header(default=None)) -> dict[str, Any]:
    user = get_user(authorization)
    # Staff roles may visualize the approved active dataset; write operations remain role-gated.
    # Self-registered members never receive raw company records.
    _require_role(user, ROLES, "Your account does not include access to company dataset records")
    with db() as con:
        row = con.execute("SELECT id,name,file_type,total_rows,columns_json,rows_json,created_at,created_by FROM dataset_versions WHERE is_active=1").fetchone()
    if not row:
        return {"active": False, "dataset": None}
    return {"active": True, "viewerRole": user["role"], "dataset": {"id": row["id"], "name": row["name"], "type": row["file_type"], "total": row["total_rows"], "columns": json.loads(row["columns_json"]), "rows": json.loads(row["rows_json"]), "importedAt": row["created_at"], "createdBy": row["created_by"]}}


@app.post("/api/datasets")
def save_dataset(body: DatasetIn, authorization: str | None = Header(default=None)) -> dict[str, Any]:
    user = get_user(authorization)
    # Upload is restricted even when no active dataset exists; replacement remains CFO-only.
    _require_role(user, {"cfo", "fpna"}, "Only CFO and FP&A can upload datasets")
    if len(body.rows) > MAX_ROWS or len(body.columns) > MAX_COLUMNS:
        raise HTTPException(413, "Dataset exceeds the configured row or column limit")
    denied_active_name: str | None = None
    version_id: int | None = None
    had_active = False
    with db() as con:
        # Acquire a write lock before checking and changing the active version to avoid racing uploads.
        con.execute("BEGIN IMMEDIATE")
        active = con.execute("SELECT id,name FROM dataset_versions WHERE is_active=1").fetchone()
        had_active = bool(active)
        if active and user["role"] != "cfo":
            denied_active_name = str(active["name"])
        else:
            con.execute("UPDATE dataset_versions SET is_active=0 WHERE is_active=1")
            cur = con.execute(
                "INSERT INTO dataset_versions(name,file_type,total_rows,columns_json,rows_json,created_at,created_by,is_active) VALUES(?,?,?,?,?,?,?,1)",
                (body.name, body.type.upper(), body.total, json.dumps(body.columns, ensure_ascii=False), json.dumps(body.rows, ensure_ascii=False, default=str), now_iso(), user["email"]),
            )
            version_id = int(cur.lastrowid)
            con.execute("INSERT INTO audit_log(created_at,email,role,action,detail) VALUES(?,?,?,?,?)", (now_iso(), user["email"], user["role"], "Dataset activated" if not active else "Dataset overwritten", f"version={version_id}; file={body.name}; rows={body.total}; previous={active['id'] if active else 'none'}"))
    if denied_active_name is not None:
        audit(user["email"], user["role"], "Dataset overwrite denied", f"Attempted {body.name}; active dataset is {denied_active_name}")
        raise HTTPException(403, "Only the CFO can overwrite the active dataset")
    return {"ok": True, "version_id": version_id, "active": True, "previous_version_retained": had_active, "message": "Dataset version saved and activated"}


@app.get("/api/datasets/versions")
def dataset_versions(authorization: str | None = Header(default=None)) -> dict[str, list[dict[str, Any]]]:
    user = get_user(authorization)
    _require_role(user, {"cfo", "auditor"}, "Only CFO and Internal Auditor can view dataset version history")
    with db() as con:
        rows = con.execute("SELECT id,name,file_type,total_rows,created_at,created_by,is_active FROM dataset_versions ORDER BY id DESC LIMIT 100").fetchall()
    return {"versions": [dict(r) for r in rows]}


@app.post("/api/datasets/{version_id}/restore")
def restore_dataset(version_id: int, authorization: str | None = Header(default=None)) -> dict[str, Any]:
    user = get_user(authorization)
    _require_role(user, {"cfo"}, "Only the CFO can restore a previous dataset")
    with db() as con:
        con.execute("BEGIN IMMEDIATE")
        target = con.execute("SELECT id,name FROM dataset_versions WHERE id=?", (version_id,)).fetchone()
        if not target:
            raise HTTPException(404, "Dataset version not found")
        con.execute("UPDATE dataset_versions SET is_active=0 WHERE is_active=1")
        con.execute("UPDATE dataset_versions SET is_active=1 WHERE id=?", (version_id,))
        con.execute("INSERT INTO audit_log(created_at,email,role,action,detail) VALUES(?,?,?,?,?)", (now_iso(), user["email"], user["role"], "Dataset version restored", f"version={version_id}; file={target['name']}"))
    return {"ok": True, "active_version": version_id, "name": target["name"]}


WORKFLOW_MANAGER_ROLES = {"cfo", "fpna", "auditor"}


def _task_participant(task: sqlite3.Row, user: dict[str, Any]) -> bool:
    history = json.loads(task["route_history_json"] or "[]")
    involved_roles = {task["assigned_role"], task["created_by_role"]}
    involved_roles.update(str(x.get("to_role", "")) for x in history if isinstance(x, dict))
    involved_roles.update(str(x.get("from_role", "")) for x in history if isinstance(x, dict))
    if user["email"] == task["created_by"]:
        return True
    if user["role"] == MEMBER_ROLE:
        # "member" is shared by every self-registered account, so a role match must never
        # reveal another member's tasks.
        return False
    return user["role"] in involved_roles or user["role"] in WORKFLOW_MANAGER_ROLES


def _task_dict(row: sqlite3.Row, include_attachment: bool = False) -> dict[str, Any]:
    out = {"id": row["id"], "title": row["title"], "description": row["description"], "priority": row["priority"], "status": row["status"], "created_at": row["created_at"], "updated_at": row["updated_at"], "created_by": row["created_by"], "created_by_role": row["created_by_role"], "assigned_role": row["assigned_role"], "assigned_role_label": ROLE_LABELS.get(row["assigned_role"], row["assigned_role"]), "due_date": row["due_date"], "has_attachment": bool(row["attachment_json"]), "route_history": json.loads(row["route_history_json"] or "[]")}
    if include_attachment:
        attachment = json.loads(row["attachment_json"]) if row["attachment_json"] else None
        out["attachment"] = ({"name": attachment.get("name", "attached-dataset.csv"), "columns": attachment.get("columns", []), "row_count": len(attachment.get("rows", []))} if attachment else None)
    return out


@app.get("/api/work/tasks")
def list_work_tasks(authorization: str | None = Header(default=None)) -> dict[str, Any]:
    user = get_user(authorization)
    with db() as con:
        rows = con.execute("SELECT * FROM work_tasks ORDER BY CASE priority WHEN 'Critical' THEN 0 WHEN 'High' THEN 1 WHEN 'Normal' THEN 2 ELSE 3 END, updated_at DESC LIMIT 300").fetchall()
        tasks = [_task_dict(row) for row in rows if _task_participant(row, user)]
    return {"tasks": tasks, "roles": [{"id": k, "label": v} for k, v in ROLE_LABELS.items()]}


@app.post("/api/work/tasks", status_code=201)
def create_work_task(body: WorkTaskIn, authorization: str | None = Header(default=None)) -> dict[str, Any]:
    user = get_user(authorization)
    if body.attachment is not None:
        _require_role(user, ROLES, "Member accounts cannot attach datasets")
    now = now_iso()
    route_history = [{"at": now, "from_role": user["role"], "to_role": body.assigned_role, "by": user["email"], "note": "Initial assignment"}]
    attachment_json = json.dumps(body.attachment, ensure_ascii=False, default=str) if body.attachment else None
    with db() as con:
        cur = con.execute("INSERT INTO work_tasks(title,description,priority,status,created_at,updated_at,created_by,created_by_role,assigned_role,due_date,attachment_json,route_history_json) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)", (body.title.strip(), body.description.strip(), body.priority, "Open", now, now, user["email"], user["role"], body.assigned_role, body.due_date, attachment_json, json.dumps(route_history)))
        task_id = int(cur.lastrowid)
        con.execute("INSERT INTO work_messages(task_id,created_at,email,name,role,kind,message) VALUES(?,?,?,?,?,?,?)", (task_id, now, user["email"], user["name"], user["role"], "system", f"Task created and assigned to {ROLE_LABELS[body.assigned_role]}"))
        row = con.execute("SELECT * FROM work_tasks WHERE id=?", (task_id,)).fetchone()
    audit(user["email"], user["role"], "Work task created", f"task={task_id}; assigned_role={body.assigned_role}; attachment={bool(attachment_json)}")
    return {"task": _task_dict(row)}


@app.get("/api/work/tasks/{task_id}")
def get_work_task(task_id: int, authorization: str | None = Header(default=None)) -> dict[str, Any]:
    user = get_user(authorization)
    with db() as con:
        row = con.execute("SELECT * FROM work_tasks WHERE id=?", (task_id,)).fetchone()
        if not row:
            raise HTTPException(404, "Task not found")
        if not _task_participant(row, user):
            raise HTTPException(403, "You are not a participant in this task")
        messages = con.execute("SELECT id,created_at,email,name,role,kind,message FROM work_messages WHERE task_id=? ORDER BY id", (task_id,)).fetchall()
    return {"task": _task_dict(row, include_attachment=True), "messages": [dict(m) for m in messages]}


@app.get("/api/work/tasks/{task_id}/attachment")
def download_work_task_attachment(task_id: int, authorization: str | None = Header(default=None)) -> Response:
    """Download only the dataset attached to a task the authenticated user participates in."""
    user = get_user(authorization)
    with db() as con:
        row = con.execute("SELECT * FROM work_tasks WHERE id=?", (task_id,)).fetchone()
        if not row:
            raise HTTPException(404, "Task not found")
        if not _task_participant(row, user):
            raise HTTPException(403, "You are not a participant in this task")
        if not row["attachment_json"]:
            raise HTTPException(404, "This assignment has no attached dataset")
        attachment = json.loads(row["attachment_json"])
    columns = attachment.get("columns", [])
    rows = attachment.get("rows", [])
    filename = str(attachment.get("name", f"task-{task_id}-dataset.csv"))
    safe_name = "".join(c for c in filename if c.isalnum() or c in " ._-()").strip() or f"task-{task_id}-dataset.csv"
    def csv_stream():
        buffer = io.StringIO(newline="")
        writer = csv.writer(buffer, lineterminator="\r\n")
        writer.writerow(columns)
        yield buffer.getvalue()
        buffer.seek(0); buffer.truncate(0)
        for item in rows:
            writer.writerow(item)
            yield buffer.getvalue()
            buffer.seek(0); buffer.truncate(0)
    audit(user["email"], user["role"], "Work task dataset downloaded", f"task={task_id}")
    return StreamingResponse(csv_stream(), media_type="text/csv; charset=utf-8", headers={"Content-Disposition": f'attachment; filename="{safe_name}"', "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"})


@app.post("/api/work/tasks/{task_id}/reply", status_code=201)
def reply_work_task(task_id: int, body: WorkMessageIn, authorization: str | None = Header(default=None)) -> dict[str, Any]:
    user = get_user(authorization)
    now = now_iso()
    with db() as con:
        row = con.execute("SELECT * FROM work_tasks WHERE id=?", (task_id,)).fetchone()
        if not row:
            raise HTTPException(404, "Task not found")
        if not _task_participant(row, user):
            raise HTTPException(403, "You are not a participant in this task")
        con.execute("INSERT INTO work_messages(task_id,created_at,email,name,role,kind,message) VALUES(?,?,?,?,?,?,?)", (task_id, now, user["email"], user["name"], user["role"], "reply", body.message.strip()))
        con.execute("UPDATE work_tasks SET updated_at=? WHERE id=?", (now, task_id))
    audit(user["email"], user["role"], "Work task reply", f"task={task_id}")
    return {"ok": True, "created_at": now}


@app.post("/api/work/tasks/{task_id}/redirect")
def redirect_work_task(task_id: int, body: WorkRedirectIn, authorization: str | None = Header(default=None)) -> dict[str, Any]:
    user = get_user(authorization)
    target_role = body.assigned_role.strip().lower()
    if target_role not in ROLES:
        raise HTTPException(422, "Unknown recipient role")
    now = now_iso()
    with db() as con:
        row = con.execute("SELECT * FROM work_tasks WHERE id=?", (task_id,)).fetchone()
        if not row:
            raise HTTPException(404, "Task not found")
        if not _task_participant(row, user):
            raise HTTPException(403, "You are not a participant in this task")
        history = json.loads(row["route_history_json"] or "[]")
        history.append({"at": now, "from_role": user["role"], "to_role": target_role, "by": user["email"], "note": body.note.strip()})
        con.execute("UPDATE work_tasks SET assigned_role=?, status='Open', updated_at=?, route_history_json=? WHERE id=?", (target_role, now, json.dumps(history, ensure_ascii=False), task_id))
        con.execute("INSERT INTO work_messages(task_id,created_at,email,name,role,kind,message) VALUES(?,?,?,?,?,?,?)", (task_id, now, user["email"], user["name"], user["role"], "redirect", f"Redirected from {ROLE_LABELS[row['assigned_role']]} to {ROLE_LABELS[target_role]}. Reason: {body.note.strip()}"))
    audit(user["email"], user["role"], "Work task redirected", f"task={task_id}; to={target_role}")
    return {"ok": True, "assigned_role": target_role, "assigned_role_label": ROLE_LABELS[target_role]}


@app.patch("/api/work/tasks/{task_id}/status")
def update_work_task_status(task_id: int, body: WorkMessageIn, authorization: str | None = Header(default=None)) -> dict[str, Any]:
    user = get_user(authorization)
    status_map = {"open": "Open", "in progress": "In progress", "blocked": "Blocked", "resolved": "Resolved", "closed": "Closed"}
    status = status_map.get(body.message.strip().casefold())
    if not status:
        raise HTTPException(422, "Status must be Open, In progress, Blocked, Resolved or Closed")
    now = now_iso()
    with db() as con:
        row = con.execute("SELECT * FROM work_tasks WHERE id=?", (task_id,)).fetchone()
        if not row:
            raise HTTPException(404, "Task not found")
        if not _task_participant(row, user):
            raise HTTPException(403, "You are not a participant in this task")
        con.execute("UPDATE work_tasks SET status=?, updated_at=? WHERE id=?", (status, now, task_id))
        con.execute("INSERT INTO work_messages(task_id,created_at,email,name,role,kind,message) VALUES(?,?,?,?,?,?,?)", (task_id, now, user["email"], user["name"], user["role"], "system", f"Status changed to {status}"))
    audit(user["email"], user["role"], "Work task status changed", f"task={task_id}; status={status}")
    return {"ok": True, "status": status}


@app.get("/api/admin/users")
def admin_list_users(authorization: str | None = Header(default=None)) -> dict[str, Any]:
    user = get_user(authorization)
    _require_role(user, {"cfo"}, "Only the CFO can view user accounts")
    with db() as con:
        rows = con.execute("SELECT email,name,role,created_at,last_login_at,disabled FROM users ORDER BY created_at DESC LIMIT 1000").fetchall()
    built_in = [{"email": e, "name": r["name"], "role": r["role"], "registered": False, "disabled": False, "created_at": None, "last_login_at": None} for e, r in USERS.items()]
    registered = [{"email": r["email"], "name": r["name"], "role": r["role"], "registered": True, "disabled": bool(r["disabled"]), "created_at": r["created_at"], "last_login_at": r["last_login_at"]} for r in rows]
    roles = [{"id": k, "label": ROLE_LABELS.get(k, "Member")} for k in sorted(GRANTABLE_ROLES, key=lambda x: (x != MEMBER_ROLE, x))]
    return {"users": built_in + registered, "grantable_roles": roles}


@app.patch("/api/admin/users/{email}")
def admin_update_user(email: str, body: AdminUserPatch, authorization: str | None = Header(default=None)) -> dict[str, Any]:
    user = get_user(authorization)
    _require_role(user, {"cfo"}, "Only the CFO can change user accounts")
    target_email = email.strip().lower()
    if target_email in USERS:
        raise HTTPException(409, "Built-in accounts are managed in server configuration, not here.")
    if body.role is None and body.disabled is None:
        raise HTTPException(422, "Nothing to change")
    new_role = body.role.strip().lower() if body.role is not None else None
    if new_role is not None and new_role not in GRANTABLE_ROLES:
        raise HTTPException(422, "That role cannot be granted from here")
    with db() as con:
        con.execute("BEGIN IMMEDIATE")
        row = con.execute("SELECT email,role,disabled FROM users WHERE email=?", (target_email,)).fetchone()
        if not row:
            raise HTTPException(404, "Account not found")
        role = new_role if new_role is not None else row["role"]
        disabled = int(body.disabled) if body.disabled is not None else row["disabled"]
        con.execute("UPDATE users SET role=?, disabled=? WHERE email=?", (role, disabled, target_email))
        # Force a fresh sign-in so the change takes effect immediately.
        con.execute("DELETE FROM sessions WHERE email=?", (target_email,))
        con.execute("INSERT INTO audit_log(created_at,email,role,action,detail) VALUES(?,?,?,?,?)", (now_iso(), user["email"], user["role"], "User account changed", f"target={target_email}; role={row['role']}->{role}; disabled={bool(row['disabled'])}->{bool(disabled)}"))
    return {"ok": True, "email": target_email, "role": role, "disabled": bool(disabled)}


@app.get("/api/audit")
def audit_history(authorization: str | None = Header(default=None)) -> dict[str, list[dict[str, Any]]]:
    user = get_user(authorization)
    _require_role(user, {"cfo", "auditor"}, "Only CFO and Internal Auditor can view audit history")
    with db() as con:
        rows = con.execute("SELECT created_at,email,role,action,detail FROM audit_log ORDER BY id DESC LIMIT 500").fetchall()
    return {"events": [dict(r) for r in rows]}


# Same-origin frontend serving is convenient for local development. Production should use a
# managed reverse proxy/CDN with TLS and an explicit CSP suitable for the inline demo UI.
FRONTEND_ROOT = ROOT.parent / "Frontend"
app.mount("/assets", StaticFiles(directory=str(FRONTEND_ROOT / "assets")), name="assets")


@app.get("/", include_in_schema=False)
def frontend_login():
    return FileResponse(FRONTEND_ROOT / "index.html")


@app.get("/index.html", include_in_schema=False)
def login_page_alias() -> FileResponse:
    # Sign-out and session-expiry redirect to "index.html"; without this route they hit a JSON 404.
    return FileResponse(FRONTEND_ROOT / "index.html")


@app.get("/favicon.ico", include_in_schema=False)
def favicon() -> Response:
    return Response(status_code=204)


@app.get("/app.html", include_in_schema=False)
def frontend_app():
    return FileResponse(FRONTEND_ROOT / "app.html")
