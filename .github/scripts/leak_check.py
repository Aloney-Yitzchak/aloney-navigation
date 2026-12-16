"""Fails if campus data that is for school accounts only gets into the repo.

What stays public: the code, the path graph (nodes.csv, edges.csv), room numbers and the map.
Everything else (room names, roles, places, shelters, the siren plan, photos) lives in
Firestore behind a school sign-in. See docs/security.md. Run: python .github/scripts/leak_check.py
Written with Claude (AI).
"""
import csv
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
files = subprocess.run(["git", "ls-files"], cwd=ROOT, capture_output=True, text=True,
                       check=True).stdout.splitlines()
problems = []

FORBIDDEN_FILES = {"web/data/alarm.json", "web/data/places.geojson", "web/data/names.json"}
FORBIDDEN_EXT = (".geojson", ".gpx", ".kml", ".kmz")
for f in files:
    if f in FORBIDDEN_FILES or f.lower().endswith(FORBIDDEN_EXT) or f.startswith("web/img/places/"):
        problems.append(f"{f}: private campus data, keep it out of the repo")

# rooms.csv may carry numbers and entrances only
rooms = ROOT / "campus-data" / "rooms.csv"
if rooms.exists():
    rows = list(csv.DictReader(rooms.open(encoding="utf-8")))
    for r in rows:
        if (r.get("name") or "").strip() or (r.get("owner") or "").strip():
            problems.append(f"campus-data/rooms.csv: room {r.get('number')} has a name/owner "
                            "(names go to Firestore, not the repo)")
            break

campus_json = ROOT / "web" / "data" / "campus.json"
if campus_json.exists():
    import json
    for r in json.loads(campus_json.read_text(encoding="utf-8")).get("rooms", []):
        if r.get("name") or r.get("owner"):
            problems.append("web/data/campus.json: rooms carry names/owners")
            break

# Words for the safety layer, in data files (code and UI strings may use them)
WORDS = ("מקלט", "מיגונית", "פינוי")
for f in files:
    if f.endswith((".csv", ".json")) and not f.startswith(("app/schemas/", "firestore-tests/")):
        text = (ROOT / f).read_text(encoding="utf-8", errors="ignore")
        hit = [w for w in WORDS if w in text]
        if hit:
            problems.append(f"{f}: contains {', '.join(hit)}")

if problems:
    print("Private campus data found:\n  " + "\n  ".join(problems))
    sys.exit(1)
print(f"leak check: {len(files)} files, nothing private")
