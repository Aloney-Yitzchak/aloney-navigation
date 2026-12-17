"""Gives a school account its access level (docs/security.md). Admins only.

    python set_role.py teacher@a-y.org.il teacher       # teacher | management | admin
    python set_role.py teacher@a-y.org.il student       # back to the default (removes the role)
    python set_role.py --list                           # everyone with a role
    python set_role.py --sign-out-everyone              # start of year, or an incident

The account must have signed in once. A new role counts from the user's next sign-in or token
refresh (up to an hour). Credentials: Application Default Credentials. Written with Claude (AI).
"""
import argparse
import sys
import time

import firebase_admin
from firebase_admin import auth, firestore

PROJECT_ID = "aloney-navigation"
ROLES = ("student", "teacher", "management", "admin")


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    p.add_argument("email", nargs="?")
    p.add_argument("role", nargs="?", choices=ROLES)
    p.add_argument("--list", action="store_true")
    p.add_argument("--sign-out-everyone", action="store_true")
    a = p.parse_args(argv)
    firebase_admin.initialize_app(options={"projectId": PROJECT_ID})

    if a.list:
        for u in auth.list_users().iterate_all():
            role = (u.custom_claims or {}).get("role") or ("teacher (staff)" if (u.custom_claims or {}).get("staff") else None)
            if role:
                print(f"{role:12} {u.email}")
        return 0
    if a.sign_out_everyone:
        now = int(time.time())
        for u in auth.list_users().iterate_all():
            auth.revoke_refresh_tokens(u.uid)
        firestore.client().collection("meta").document("security").set({"minAuthTime": now})
        print(f"everyone is signed out (minAuthTime={now})")
        return 0
    if not (a.email and a.role):
        p.error("email and role, or --list / --sign-out-everyone")
    if not a.email.lower().endswith("@a-y.org.il"):
        p.error("school accounts only (@a-y.org.il)")
    user = auth.get_user_by_email(a.email)
    claims = dict(user.custom_claims or {})
    claims.pop("staff", None)
    if a.role == "student":
        claims.pop("role", None)
    else:
        claims["role"] = a.role
    auth.set_custom_user_claims(user.uid, claims or None)
    firestore.client().collection("audit").add({
        "what": "set_role", "email": a.email, "role": a.role, "at": firestore.SERVER_TIMESTAMP})
    print(f"{a.email}: {a.role}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
