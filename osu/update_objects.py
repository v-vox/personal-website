#!/usr/bin/env python3
"""Re-export saved pond objects from the flow DB into osu/objects.js."""

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
WEBSITE = ROOT.parent
FLOW_POND = WEBSITE.parent / "flow" / "pond"
OUT = ROOT / "objects.js"

sys.path.insert(0, str(FLOW_POND))
from export_objects import all_pond_objects


def main():
    objects = all_pond_objects()
    OUT.write_text("window.OSU_OBJECTS = " + json.dumps(objects) + ";\n")
    selected = sum(1 for obj in objects if obj.get("selected"))
    print(f"wrote {len(objects)} objects ({selected} selected) to {OUT}")
    for obj in objects:
        mark = " selected" if obj.get("selected") else ""
        print(f"  {obj['id']}: {obj['title']} [{obj['version']}] {obj['stamp']}{mark}")


if __name__ == "__main__":
    main()
