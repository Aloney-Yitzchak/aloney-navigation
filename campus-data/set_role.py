"""Edits the roles list (roles/{email} in Firestore), which decides each school account's level
(docs/security.md). The same list is managed on the web page web/admin.html; this script is for
the first admin and for when the page is not at hand.

    python set_role.py teacher@a-y.org.il teacher       # teacher | management | admin
    python set_role.py teacher@a-y.org.il student       # back to the default (removes the entry)
    python set_role.py --list                           # everyone on the list
    python set_role.py --sign-out-everyone              # start of year, or an incident

A change counts at once: the Firestore rules read the list on every request.
Credentials: Application Default Credentials (Cloud Shell). Written with Claude (AI).
"""
import argparse
import getpass
import os
import sys
import time

import firebase_admin
from firebase_admin import auth, firestore

PROJECT_ID = os.environ.get("GCLOUD_PROJECT", "aloney-navigation")
ROLES = ("student", "teacher", "management", "admin")
DOMAIN = "@a-y.org.il"


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    p.add_argument("email", nargs="?")
    p.add_argument("role", nargs="?", choices=ROLES)
    p.add_argument("--list", action="store_true")
    p.add_argument("--sign-out-everyone", action="store_true")
    a = p.parse_args(argv)
    firebase_admin.initialize_app(options={"projectId": PROJECT_ID})
    from upload_to_firestore import connect   # Cloud Shell credentials, or the emulator in tests
    db = connect()
    by = os.environ.get("USER") or getpass.getuser()

    if a.list:
        for d in db.collection("roles").stream():
            r = d.to_dict()
            print(f"{r.get('role', '?'):12} {d.id:40} {r.get('source', '')}")
        return 0
    if a.sign_out_everyone:
        now = int(time.time())
        for u in auth.list_users().iterate_all():
            auth.revoke_refresh_tokens(u.uid)
        db.collection("meta").document("security").set({"minAuthTime": now})
        db.collection("audit").add({"what": "sign_out_everyone", "by": by, "at": firestore.SERVER_TIMESTAMP})
        print(f"everyone is signed out (minAuthTime={now})")
        return 0
    if not (a.email and a.role):
        p.error("email and role, or --list / --sign-out-everyone")
    email = a.email.strip().lower()
    if not email.endswith(DOMAIN):
        p.error("school accounts only (@a-y.org.il)")

    ref = db.collection("roles").document(email)
    if a.role == "student":
        ref.delete()
    else:
        ref.set({"role": a.role, "source": "manual", "by": by, "at": firestore.SERVER_TIMESTAMP})
    # The level used to be a claim on the account; the list replaces it, so clear any old one.
    try:
        user = auth.get_user_by_email(email)
        claims = dict(user.custom_claims or {})
        if claims.pop("role", None) is not None or claims.pop("staff", None) is not None:
            auth.set_custom_user_claims(user.uid, claims or None)
    except auth.UserNotFoundError:
        pass  # not signed in yet: the list entry is enough
    db.collection("audit").add({"what": "set_role", "email": email, "role": a.role, "by": by,
                                "at": firestore.SERVER_TIMESTAMP})
    print(f"{email}: {a.role}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
