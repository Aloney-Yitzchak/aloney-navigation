"""Builds web/data/campus.json from campus-data/*.csv, for the web version.

The web page reads this file first (it works offline and needs no database), then
asks Firestore for the newest room names, so a staff edit in the Android app shows
on the web too. Run after changing the CSV files:

    python web/build_data.py

Uses campus-data/campus.py, so the data is read exactly as the other scripts read it.
Written with Claude (AI).
"""
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "campus-data"))
import campus  # noqa: E402

OUT = HERE / "data" / "campus.json"


def build(data):
    by_id = {n.id: n for n in data.nodes}
    edges = []
    for e in data.edges:
        a, b = by_id.get(e.from_id), by_id.get(e.to_id)
        if a is None or b is None:
            continue
        length = round(campus.distance_m(a.lat, a.lng, b.lat, b.lng), 1)
        edges.append([e.from_id, e.to_id, length])
    return {
        "nodes": [[n.id, round(n.lat, 7), round(n.lng, 7)] for n in data.nodes],
        "edges": edges,
        "rooms": [
            {"number": r.number, "name": r.name or "", "owner": r.owner or "",
             "entrance": r.entrance_node_id}
            for r in data.rooms if r.entrance_node_id is not None
        ],
    }


def main():
    data = campus.load()
    if data.read_errors:
        print("\n".join(data.read_errors), file=sys.stderr)
        return 1
    OUT.parent.mkdir(exist_ok=True)
    OUT.write_text(json.dumps(build(data), ensure_ascii=False, separators=(",", ":")) + "\n",
                   encoding="utf-8")
    print(f"{OUT.relative_to(HERE.parent)}: {len(data.nodes)} nodes, {len(data.edges)} edges, "
          f"{len(data.rooms)} rooms")
    return 0


if __name__ == "__main__":
    sys.exit(main())
