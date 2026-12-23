"""Uploads the campus data for school accounts only (docs/security.md) to Firestore.

That data is never in the repo. It lives in a private folder (the school Drive), given with
--folder or CAMPUS_DATA_DIR:

    places.geojson   every place; each one must carry "minLevel" (1 student, 2 teacher, 3 management)
    shelters.json    [{"id", "name", "sub", "lat", "lng"}]
    alarm.json       {"shelter": {class: shelter}, "first": {class: first stop}, "src": ...}
    names.json       {hebrew name: {"en", "ru", "am", "ar"}}
    photos/*.jpg     entrance photos (level 2); never a shelter photo

Order (run-cloudshell.sh does it): 1. the rules (--deploy-rules), so nothing is ever uploaded
while the old "read for everyone" rule is live; 2. upload_to_firestore.py --folder <private>
for nodes, edges, public_rooms and rooms; 3. this script.

    python upload_private.py --folder ~/campus-private --deploy-rules --dry-run
    python upload_private.py --folder ~/campus-private --deploy-rules
    python upload_private.py --rules-only          # only the rules, after a change to firestore.rules

Credentials: Application Default Credentials (Cloud Shell, or gcloud auth application-default
login). No key files. Written with Claude (AI).
"""
import argparse
import base64
import getpass
import hashlib
import json
import os
import sys
from datetime import datetime, timezone
from pathlib import Path

PROJECT_ID = "aloney-navigation"
HERE = Path(__file__).resolve().parent
RULES = HERE.parent / "firestore.rules"
MAX_PHOTO = 700_000          # bytes; base64 adds a third and a Firestore document holds 1 MiB
SAFETY_WORDS = ("מקלט", "מיגונית")


def place_id(p):
    lng, lat = p["geometry"]["coordinates"][:2]
    key = f'{p["properties"]["name"]}|{lat:.6f}|{lng:.6f}'
    return hashlib.sha1(key.encode()).hexdigest()[:12]


def build(folder):
    """Reads the private folder -> {collection: {doc id: fields}}, and a list of problems."""
    folder = Path(folder)
    docs = {"places": {}, "placeNames": {}, "shelters": {}, "alarmPlan": {}, "photos": {}}
    problems = []

    for f in json.loads((folder / "places.geojson").read_text(encoding="utf-8"))["features"]:
        pr = f["properties"]
        lvl = pr.get("minLevel")
        if lvl not in (1, 2, 3):
            problems.append(f'place {pr.get("name")}: minLevel must be 1, 2 or 3')
            continue
        if pr.get("t") == "shelter":
            problems.append(f'place {pr["name"]}: shelters go to shelters.json, not places')
            continue
        lng, lat = f["geometry"]["coordinates"][:2]
        docs["places"][place_id(f)] = {
            "name": pr["name"], "sub": pr.get("sub"), "note": pr.get("note"), "kind": pr.get("t"),
            "keywords": pr.get("k"),
            "building": pr.get("b"), "accessible": pr.get("acc"), "approximate": pr.get("v", False),
            "photo": pr.get("photo"), "lat": lat, "lng": lng, "minLevel": lvl,
        }

    shelters = json.loads((folder / "shelters.json").read_text(encoding="utf-8"))
    for s in shelters:
        docs["shelters"][s["id"]] = {k: s.get(k) for k in ("name", "sub", "lat", "lng")}

    alarm = json.loads((folder / "alarm.json").read_text(encoding="utf-8"))
    docs["alarmPlan"]["shelter"] = {"classes": alarm.get("shelter", {}), "source": alarm.get("src")}
    docs["alarmPlan"]["firstStop"] = {"classes": alarm.get("first", {}), "source": alarm.get("src")}

    names = json.loads((folder / "names.json").read_text(encoding="utf-8"))
    for he, tr in names.items():
        docs["placeNames"][hashlib.sha1(he.encode()).hexdigest()[:12]] = {"he": he, **tr}

    photos = folder / "photos"
    if photos.is_dir():
        shelter_photos = {s.get("photo") for s in shelters if s.get("photo")}
        for jpg in sorted(photos.glob("*.jpg")):
            data = jpg.read_bytes()
            if jpg.name in shelter_photos or any(w in jpg.stem for w in ("shelter",)):
                problems.append(f"photos/{jpg.name}: no shelter photos (docs/security.md)")
            elif len(data) > MAX_PHOTO:
                problems.append(f"photos/{jpg.name}: {len(data)} bytes, over {MAX_PHOTO}")
            else:
                docs["photos"][jpg.stem] = {"file": jpg.name, "jpegBase64": base64.b64encode(data).decode()}

    for pid, p in docs["places"].items():
        if p["minLevel"] < 1 or any(w in (p["name"] or "") for w in SAFETY_WORDS):
            problems.append(f'place {p["name"]}: safety places belong in shelters.json')
    return docs, problems


def deploy_rules(dry_run):
    """Publishes firestore.rules through the Firebase Rules API, with the same credentials."""
    source = RULES.read_text(encoding="utf-8")
    print(f"rules: {RULES.name}, {len(source.splitlines())} lines")
    if dry_run:
        return
    import google.auth
    from google.auth.transport.requests import AuthorizedSession
    creds, _ = google.auth.default(scopes=["https://www.googleapis.com/auth/cloud-platform"])
    s = AuthorizedSession(creds)
    base = f"https://firebaserules.googleapis.com/v1/projects/{PROJECT_ID}"
    r = s.post(f"{base}/rulesets", json={"source": {"files": [{"name": "firestore.rules", "content": source}]}})
    r.raise_for_status()
    ruleset = r.json()["name"]
    release = f"projects/{PROJECT_ID}/releases/cloud.firestore"
    r = s.patch(f"{base}/releases/cloud.firestore",
                json={"release": {"name": release, "rulesetName": ruleset}})
    r.raise_for_status()
    print(f"rules: published ({ruleset.rsplit('/', 1)[-1]})")


def connect():
    # same connection as upload_to_firestore.py: the emulator, or Application Default Credentials
    from upload_to_firestore import connect as campus_connect
    return campus_connect()


def upload(db, docs):
    from firebase_admin import firestore
    total = 0
    for name, items in docs.items():
        existing = {d.id for d in db.collection(name).list_documents()}
        batch, n = db.batch(), 0
        for i, fields in items.items():
            batch.set(db.collection(name).document(i), fields)
            n += 1
            if n % 400 == 0:
                batch.commit(); batch = db.batch()
        for gone in existing - set(items):
            batch.delete(db.collection(name).document(gone))
        batch.commit()
        total += n
        print(f"{name}: {n} written, {len(existing - set(items))} removed")
    sec = db.collection("meta").document("security")
    if not sec.get().exists:
        sec.set({"minAuthTime": 0})
    db.collection("audit").add({
        "what": "upload_private", "counts": {k: len(v) for k, v in docs.items()},
        "by": os.environ.get("USER") or getpass.getuser(), "at": firestore.SERVER_TIMESTAMP,
    })
    return total


def main(argv=None):
    p = argparse.ArgumentParser(description="העלאת הנתונים המוגנים ל-Firestore (docs/security.md)")
    p.add_argument("--folder", default=os.environ.get("CAMPUS_DATA_DIR"))
    p.add_argument("--deploy-rules", action="store_true", help="לפרסם קודם את firestore.rules")
    p.add_argument("--dry-run", action="store_true", help="בדיקה בלי לכתוב")
    p.add_argument("--rules-only", action="store_true", help="לפרסם רק את firestore.rules, בלי נתונים")
    args = p.parse_args(argv)
    if args.rules_only:
        deploy_rules(args.dry_run)
        return 0
    if not args.folder:
        p.error("צריך --folder או CAMPUS_DATA_DIR (התיקייה הפרטית)")

    docs, problems = build(args.folder)
    for k, v in docs.items():
        print(f"{k}: {len(v)}")
    if problems:
        print("לא הועלה:\n  " + "\n  ".join(problems))
        return 1
    if args.deploy_rules:
        deploy_rules(args.dry_run)
    if args.dry_run:
        print("(dry run — שום דבר לא נכתב)")
        return 0
    upload(connect(), docs)
    print(f"הועלה, {datetime.now(timezone.utc):%Y-%m-%d %H:%M} UTC")
    return 0


if __name__ == "__main__":
    sys.exit(main())
