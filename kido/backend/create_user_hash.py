"""Generate a password hash for FINANCE_USERS_JSON configuration.

Usage: python create_user_hash.py
The generated hash can be copied into a protected deployment secret/config store.
Do not commit real user hashes or passwords to source control.
"""
import base64
import getpass
import hashlib
import os

password = getpass.getpass("New password: ")
confirm = getpass.getpass("Confirm password: ")
if password != confirm:
    raise SystemExit("Passwords do not match.")
if len(password) < 12:
    raise SystemExit("Use a password with at least 12 characters.")
salt = os.urandom(16)
iterations = 600_000
digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, iterations).hex()
salt_text = base64.urlsafe_b64encode(salt).decode("ascii").rstrip("=")
print(f"pbkdf2_sha256${iterations}${salt_text}${digest}")
