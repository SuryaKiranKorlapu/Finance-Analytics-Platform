"""API regression tests. Run from backend with: python -m pytest -q"""
import os
import tempfile
from pathlib import Path

TEST_DB = Path(tempfile.gettempdir()) / f"finance-api-tests-{os.getpid()}.db"
os.environ["FINANCE_ENV"] = "development"
os.environ["FINANCE_ENABLE_DEMO_USERS"] = "true"
os.environ["FINANCE_SECRET_KEY"] = "automated-test-secret-key-that-is-only-for-tests-000000"
os.environ["FINANCE_DB_PATH"] = str(TEST_DB)
os.environ["FINANCE_CORS_ORIGINS"] = "http://testserver"

from fastapi.testclient import TestClient
from main import app, db  # noqa: E402

client = TestClient(app)


def login(email="amrutha@gmail.com", password="Amrutha@2026"):
    response = client.post("/api/auth/login", json={"email": email, "password": password})
    assert response.status_code == 200, response.text
    return response.json()["access_token"]


def auth(token):
    return {"Authorization": f"Bearer {token}"}


def dataset(name="test.csv", **overrides):
    payload = {
        "name": name,
        "type": "CSV",
        "total": 2,
        "columns": ["date", "revenue"],
        "rows": [["2026-01-01", 100], ["2026-01-02", 200]],
    }
    payload.update(overrides)
    return payload


def test_health_and_security_headers():
    response = client.get("/api/health")
    assert response.status_code == 200
    assert response.json()["status"] == "ok"
    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.headers["x-frame-options"] == "DENY"


def test_protected_endpoint_requires_bearer_token():
    response = client.get("/api/datasets/active")
    assert response.status_code == 401


def test_upload_role_is_enforced_even_for_first_dataset():
    analyst = login("asiya@gmail.com", "Asiya@2026")
    response = client.post("/api/datasets", headers=auth(analyst), json=dataset())
    assert response.status_code == 403


def test_dataset_shape_and_total_are_validated():
    cfo = login()
    mismatch = client.post("/api/datasets", headers=auth(cfo), json=dataset(total=3))
    assert mismatch.status_code == 422
    duplicate_columns = client.post("/api/datasets", headers=auth(cfo), json=dataset(columns=["Revenue", " revenue "]))
    assert duplicate_columns.status_code == 422
    bad_width = client.post("/api/datasets", headers=auth(cfo), json=dataset(rows=[["2026-01-01"]]))
    assert bad_width.status_code == 422


def test_cfo_can_upload_and_fpa_cannot_replace_active_dataset():
    cfo = login()
    response = client.post("/api/datasets", headers=auth(cfo), json=dataset())
    assert response.status_code == 200, response.text
    assert response.json()["active"] is True

    fpna = login("sripriya@gmail.com", "SriPriya@2026")
    replacement = client.post("/api/datasets", headers=auth(fpna), json=dataset(name="replacement.csv"))
    assert replacement.status_code == 403
    active = client.get("/api/datasets/active", headers=auth(fpna))
    assert active.status_code == 200
    assert active.json()["dataset"]["name"] == "test.csv"


def test_version_and_audit_role_checks():
    analyst = login("asiya@gmail.com", "Asiya@2026")
    assert client.get("/api/datasets/versions", headers=auth(analyst)).status_code == 403
    assert client.get("/api/audit", headers=auth(analyst)).status_code == 403
    auditor = login("radhakrishna@gmail.com", "RadhaKrishna@2026")
    assert client.get("/api/datasets/versions", headers=auth(auditor)).status_code == 200
    assert client.get("/api/audit", headers=auth(auditor)).status_code == 200


def test_logout_revokes_session():
    token = login()
    assert client.get("/api/datasets/active", headers=auth(token)).status_code == 200
    assert client.post("/api/auth/logout", headers=auth(token)).status_code == 200
    assert client.get("/api/datasets/active", headers=auth(token)).status_code == 401


def test_repeated_bad_passwords_are_rate_limited():
    # Use a fresh identity key so earlier tests cannot affect this case.
    email = "rate-limit-case@example.test"
    for _ in range(4):
        response = client.post("/api/auth/login", json={"email": email, "password": "wrong-password"})
        assert response.status_code == 401
    locked = client.post("/api/auth/login", json={"email": email, "password": "wrong-password"})
    assert locked.status_code == 429
    assert "retry-after" in locked.headers


def test_any_authenticated_role_can_read_active_dataset_for_visualization():
    cfo = login()
    response = client.post("/api/datasets", headers=auth(cfo), json=dataset())
    assert response.status_code == 200
    analyst = login("asiya@gmail.com", "Asiya@2026")
    data = client.get("/api/datasets/active/data", headers=auth(analyst))
    assert data.status_code == 200
    assert data.json()["dataset"]["rows"] == [["2026-01-01", 100], ["2026-01-02", 200]]


def test_work_assignment_reply_redirect_and_attachment_round_trip():
    cfo = login()
    payload = {
        "title": "Investigate revenue variance",
        "description": "Review the attached rows and report the root cause.",
        "priority": "High",
        "assigned_role": "fpna",
        "due_date": "2026-11-01",
        "attachment": {"name": "variance.csv", "columns": ["period", "revenue"], "rows": [["2026-09", 100], ["2026-10", 80]]},
    }
    created = client.post("/api/work/tasks", headers=auth(cfo), json=payload)
    assert created.status_code == 201, created.text
    task_id = created.json()["task"]["id"]
    fpna = login("sripriya@gmail.com", "SriPriya@2026")
    detail = client.get(f"/api/work/tasks/{task_id}", headers=auth(fpna))
    assert detail.status_code == 200
    assert detail.json()["task"]["attachment"]["name"] == "variance.csv"
    assert detail.json()["task"]["attachment"]["row_count"] == 2
    download = client.get(f"/api/work/tasks/{task_id}/attachment", headers=auth(fpna))
    assert download.status_code == 200
    assert download.headers["content-type"].startswith("text/csv")
    assert b'period,revenue' in download.content and b'2026-09,100' in download.content
    assert client.post(f"/api/work/tasks/{task_id}/reply", headers=auth(fpna), json={"message": "I will reconcile the two periods."}).status_code == 201
    redirected = client.post(f"/api/work/tasks/{task_id}/redirect", headers=auth(fpna), json={"assigned_role": "controller", "note": "Regional source validation is required."})
    assert redirected.status_code == 200
    controller = login("suryakiran@gmail.com", "SuryaKiran@2026")
    inbox = client.get("/api/work/tasks", headers=auth(controller))
    assert any(t["id"] == task_id and t["assigned_role"] == "controller" for t in inbox.json()["tasks"])
    final = client.get(f"/api/work/tasks/{task_id}", headers=auth(controller))
    assert final.status_code == 200
    assert any(m["kind"] == "reply" for m in final.json()["messages"])
    assert any(m["kind"] == "redirect" for m in final.json()["messages"])


def test_work_tasks_are_not_visible_to_unrelated_role_without_involvement():
    cfo = login()
    created = client.post("/api/work/tasks", headers=auth(cfo), json={"title": "Private finance follow-up", "description": "Only the assigned team should see this.", "assigned_role": "fpna", "priority": "Normal"})
    assert created.status_code == 201
    task_id = created.json()["task"]["id"]
    # The business analyst is not a participant; CFO/FP&A/Internal Audit are elevated workflow reviewers.
    analyst = login("asiya@gmail.com", "Asiya@2026")
    assert client.get(f"/api/work/tasks/{task_id}", headers=auth(analyst)).status_code == 403
    assert client.get(f"/api/work/tasks/{task_id}/attachment", headers=auth(analyst)).status_code == 403


def test_work_status_updates_accept_in_progress_and_invalid_status_is_rejected():
    cfo = login()
    created = client.post("/api/work/tasks", headers=auth(cfo), json={"title": "Status test task", "description": "Confirm status changes are persisted.", "assigned_role": "fpna"})
    task_id = created.json()["task"]["id"]
    assert client.patch(f"/api/work/tasks/{task_id}/status", headers=auth(cfo), json={"message": "In progress"}).json()["status"] == "In progress"
    assert client.patch(f"/api/work/tasks/{task_id}/status", headers=auth(cfo), json={"message": "Not a status"}).status_code == 422


def test_work_assignment_accepts_csv_payloads_larger_than_25mb():
    cfo = login()
    # A 26 MiB cell makes a deterministic payload larger than the required raw CSV threshold.
    # This exercises request-size validation, persistence, task metadata, and attachment download.
    large_cell = "x" * (26 * 1024 * 1024)
    payload = {
        "title": "Review large CSV extract",
        "description": "Confirm that CSV attachments larger than 25 MB can be assigned.",
        "assigned_role": "fpna",
        "priority": "Normal",
        "attachment": {"name": "large-extract.csv", "columns": ["payload"], "rows": [[large_cell]]},
    }
    response = client.post("/api/work/tasks", headers=auth(cfo), json=payload)
    assert response.status_code == 201, response.text[:500]
    task_id = response.json()["task"]["id"]
    detail = client.get(f"/api/work/tasks/{task_id}", headers=auth(cfo))
    assert detail.status_code == 200
    assert detail.json()["task"]["attachment"]["row_count"] == 1
    download = client.get(f"/api/work/tasks/{task_id}/attachment", headers=auth(cfo))
    assert download.status_code == 200
    assert len(download.content) > 26 * 1024 * 1024


# ---------------------------------------------------------------------------
# Self-service accounts: sign-up, sign-in, member limits, CFO user management
# ---------------------------------------------------------------------------
def register(email, name="Test Person", password="Passw0rd!x", reset_limit=True):
    if reset_limit:  # keep unrelated tests independent of the per-IP sign-up limiter
        with db() as con:
            con.execute("DELETE FROM register_attempts")
    return client.post("/api/auth/register", json={"name": name, "email": email, "password": password})


def test_register_creates_limited_member_and_can_sign_in_again():
    r = register("new.person@example.com")
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["user"]["role"] == "member"
    assert body["user"]["email"] == "new.person@example.com"
    # Stored as a hash, never plaintext.
    with db() as con:
        row = con.execute("SELECT password_hash FROM users WHERE email=?", ("new.person@example.com",)).fetchone()
    assert row["password_hash"].startswith("pbkdf2_sha256$") and "Passw0rd!x" not in row["password_hash"]
    token = login("New.Person@example.com", "Passw0rd!x")  # email is case-insensitive
    me = client.get("/api/auth/me", headers=auth(token))
    assert me.status_code == 200 and me.json()["user"]["role"] == "member"


def test_register_validation_and_duplicates():
    assert register("dup@example.com").status_code == 201
    assert register("DUP@example.com").status_code == 409
    assert register("amrutha@gmail.com").status_code == 409  # cannot shadow a built-in account
    assert register("weak@example.com", password="short1").status_code == 422
    assert register("weak@example.com", password="onlyletters").status_code == 422
    assert register("not-an-email", password="Passw0rd!x").status_code == 422
    # Role cannot be smuggled in at sign-up.
    r = client.post("/api/auth/register", json={"name": "Evil", "email": "evil@example.com", "password": "Passw0rd!x", "role": "cfo"})
    assert r.status_code == 422


def test_wrong_password_for_registered_account_is_rejected():
    register("wrongpw@example.com")
    r = client.post("/api/auth/login", json={"email": "wrongpw@example.com", "password": "Nope12345"})
    assert r.status_code == 401


def test_member_cannot_read_company_records_or_admin_endpoints():
    cfo = login()
    assert client.post("/api/datasets", headers=auth(cfo), json=dataset(name="members-test.csv")).status_code == 200
    member = register("limited@example.com").json()["access_token"]
    assert client.get("/api/datasets/active/data", headers=auth(member)).status_code == 403
    assert client.post("/api/datasets", headers=auth(member), json=dataset(name="x.csv")).status_code == 403
    assert client.get("/api/datasets/versions", headers=auth(member)).status_code == 403
    assert client.get("/api/audit", headers=auth(member)).status_code == 403
    assert client.get("/api/admin/users", headers=auth(member)).status_code == 403
    attach = {"title": "Check this", "description": "with data", "assigned_role": "cfo", "attachment": {"name": "a.csv", "columns": ["a"], "rows": [[1]]}}
    assert client.post("/api/work/tasks", headers=auth(member), json=attach).status_code == 403
    # The CFO, in contrast, can read the records.
    assert client.get("/api/datasets/active/data", headers=auth(cfo)).status_code == 200


def test_members_only_see_their_own_tasks_but_cfo_sees_all():
    a = register("member.a@example.com").json()["access_token"]
    b = register("member.b@example.com").json()["access_token"]
    task = client.post("/api/work/tasks", headers=auth(a), json={"title": "Question from A", "description": "Please check", "assigned_role": "cfo"})
    assert task.status_code == 201, task.text
    tid = task.json()["task"]["id"]
    assert client.get(f"/api/work/tasks/{tid}", headers=auth(a)).status_code == 200
    assert client.get(f"/api/work/tasks/{tid}", headers=auth(b)).status_code == 403
    assert tid not in [t["id"] for t in client.get("/api/work/tasks", headers=auth(b)).json()["tasks"]]
    cfo = login()
    assert tid in [t["id"] for t in client.get("/api/work/tasks", headers=auth(cfo)).json()["tasks"]]
    assert client.post(f"/api/work/tasks/{tid}/reply", headers=auth(cfo), json={"message": "Looking now"}).status_code == 201
    assert any(m["kind"] == "reply" for m in client.get(f"/api/work/tasks/{tid}", headers=auth(a)).json()["messages"])


def test_cfo_manages_users_and_changes_take_effect_immediately():
    reg = register("promote.me@example.com").json()
    token = reg["access_token"]
    cfo = login()
    listing = client.get("/api/admin/users", headers=auth(cfo))
    assert listing.status_code == 200
    emails = {u["email"]: u for u in listing.json()["users"]}
    assert "promote.me@example.com" in emails and emails["promote.me@example.com"]["registered"] is True
    assert "amrutha@gmail.com" in emails  # built-in accounts are listed too

    # Cannot make someone CFO, cannot edit built-in accounts.
    assert client.patch("/api/admin/users/promote.me@example.com", headers=auth(cfo), json={"role": "cfo"}).status_code == 422
    assert client.patch("/api/admin/users/amrutha@gmail.com", headers=auth(cfo), json={"disabled": True}).status_code == 409
    assert client.patch("/api/admin/users/ghost@example.com", headers=auth(cfo), json={"role": "analyst"}).status_code == 404

    ok = client.patch("/api/admin/users/promote.me@example.com", headers=auth(cfo), json={"role": "analyst"})
    assert ok.status_code == 200 and ok.json()["role"] == "analyst"
    # Old session is revoked; the next sign-in carries the new role and unlocks dataset reads.
    assert client.get("/api/auth/me", headers=auth(token)).status_code == 401
    new_token = login("promote.me@example.com", "Passw0rd!x")
    assert client.get("/api/auth/me", headers=auth(new_token)).json()["user"]["role"] == "analyst"

    off = client.patch("/api/admin/users/promote.me@example.com", headers=auth(cfo), json={"disabled": True})
    assert off.status_code == 200
    blocked = client.post("/api/auth/login", json={"email": "promote.me@example.com", "password": "Passw0rd!x"})
    assert blocked.status_code == 403
    assert client.get("/api/auth/me", headers=auth(new_token)).status_code == 401


def test_non_cfo_staff_cannot_manage_users():
    for email, pw in (("sripriya@gmail.com", "SriPriya@2026"), ("radhakrishna@gmail.com", "RadhaKrishna@2026")):
        token = login(email, pw)
        assert client.get("/api/admin/users", headers=auth(token)).status_code == 403
        assert client.patch("/api/admin/users/limited@example.com", headers=auth(token), json={"role": "analyst"}).status_code == 403


def test_registration_is_rate_limited_per_ip():
    with db() as con:
        con.execute("DELETE FROM register_attempts")
    statuses = [register(f"bulk{i}@example.com", reset_limit=False).status_code for i in range(12)]
    assert statuses[:10] == [201] * 10
    assert statuses[10:] == [429, 429]
    with db() as con:
        con.execute("DELETE FROM register_attempts")


def test_login_page_is_served_at_root_and_index_html():
    # Sign-out redirects to /index.html; it must be the login page, not a JSON 404.
    for path in ("/", "/index.html"):
        r = client.get(path)
        assert r.status_code == 200 and "text/html" in r.headers["content-type"], path
        assert "loginForm" in r.text
    assert client.get("/app.html").status_code == 200
    assert client.get("/favicon.ico").status_code == 204
