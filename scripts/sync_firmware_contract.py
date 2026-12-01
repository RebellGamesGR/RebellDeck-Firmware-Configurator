#!/usr/bin/env python3
"""Refresh the vendored firmware contract snapshots.

    python scripts/sync_firmware_contract.py --firmware <RebellDeck-v2-Firmware-beta>

The firmware repository is private, so CI cannot clone it. Instead two artefacts
travel with this repository and are refreshed by whoever last touched both:

    contract/firmware-symbols.txt   every constant the firmware's headers define
    contract/capabilities.json      the firmware's capability manifest

Run this after changing the firmware, commit the result, and CI will keep the
generator honest against it.
"""

import argparse
import glob
import json
import os
import re
import shutil
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CONTRACT = os.path.join(ROOT, "contract")

HEADERS = [
    "rebeldeck_board0_config.h",
    "rebeldeck_board1_config.h",
    "rebeldeck_common_config.h",
    "rebeldeck_controls_config.h",
    "rebeldeck_obs_config.h",
]

CONSTEXPR = re.compile(r"constexpr\s+[\w:<>\s]+?\b(k[A-Za-z0-9_]+)\s*(?:\[|=)")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--firmware", required=True, help="path to the firmware checkout")
    args = parser.parse_args()

    include = os.path.join(args.firmware, "include")
    missing = [n for n in HEADERS if not os.path.exists(os.path.join(include, n))]
    if missing:
        print(
            "missing generated headers in the firmware checkout: " + ", ".join(missing),
            file=sys.stderr,
        )
        return 1

    symbols = set()
    for name in HEADERS:
        with open(os.path.join(include, name), encoding="utf-8") as fh:
            symbols |= set(CONSTEXPR.findall(fh.read()))

    os.makedirs(CONTRACT, exist_ok=True)
    with open(os.path.join(CONTRACT, "firmware-symbols.txt"), "w", encoding="utf-8", newline="\n") as fh:
        fh.write("\n".join(sorted(symbols)) + "\n")

    manifest = os.path.join(args.firmware, "capabilities.json")
    if not os.path.exists(manifest):
        print("firmware has no capabilities.json", file=sys.stderr)
        return 1
    shutil.copy2(manifest, os.path.join(CONTRACT, "capabilities.json"))

    print(f"synced {len(symbols)} symbols and the capability manifest into contract/")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
