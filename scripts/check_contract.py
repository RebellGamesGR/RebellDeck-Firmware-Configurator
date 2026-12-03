#!/usr/bin/env python3
"""Check the generator against the vendored firmware contract.

    python scripts/check_contract.py [--compile]

Always:   every example validates, generates five headers, and emits every
          symbol in contract/firmware-symbols.txt; the manifest in
          contract/capabilities.json still describes the schema's features.
With --compile: swap the generated headers into a firmware checkout
          (--firmware <dir>) and build master and slave.

Exits non-zero on the first category of problem, printing every failure.
"""

import argparse
import glob
import json
import os
import re
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CONTRACT = os.path.join(ROOT, "contract")
GENERATOR = os.path.join(ROOT, "generator", "cli.py")
EXAMPLES = sorted(glob.glob(os.path.join(ROOT, "examples", "*.json")))
HEADERS = [
    "rebeldeck_common_config.h",
    "rebeldeck_board0_config.h",
    "rebeldeck_board1_config.h",
    "rebeldeck_controls_config.h",
    "rebeldeck_obs_config.h",
]
CONSTEXPR = re.compile(r"constexpr\s+[\w:<>\s]+?\b(k[A-Za-z0-9_]+)\s*(?:\[|=)")


def emitted_symbols(directory):
    found = set()
    for name in HEADERS:
        path = os.path.join(directory, name)
        with open(path, encoding="utf-8") as fh:
            found |= set(CONSTEXPR.findall(fh.read()))
    return found


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--compile", action="store_true", help="also compile against a firmware checkout")
    parser.add_argument("--firmware", help="firmware tree for --compile (defaults to firmware/)")
    parser.add_argument("--envs", default="master,slave")
    args = parser.parse_args()

    symbol_path = os.path.join(CONTRACT, "firmware-symbols.txt")
    if not os.path.exists(symbol_path):
        print("contract/firmware-symbols.txt is missing; run scripts/sync_firmware_contract.py", file=sys.stderr)
        return 1
    required = {line.strip() for line in open(symbol_path, encoding="utf-8") if line.strip()}

    problems = []

    # 1. the vendored manifest must still describe the schema's features
    manifest_path = os.path.join(CONTRACT, "capabilities.json")
    schema_path = os.path.join(ROOT, "schema", "rebelldeck.schema.json")
    if os.path.exists(manifest_path) and os.path.exists(schema_path):
        manifest = json.load(open(manifest_path, encoding="utf-8"))
        schema = json.load(open(schema_path, encoding="utf-8"))
        schema_features = set(schema["properties"]["features"]["properties"])
        manifest_features = set(manifest.get("features", {}))
        for missing in sorted(schema_features - manifest_features):
            problems.append(f"feature '{missing}' is in the schema but not in the firmware manifest")
        for extra in sorted(manifest_features - schema_features):
            problems.append(f"feature '{extra}' is in the firmware manifest but not in the schema")
    else:
        problems.append("missing contract/capabilities.json or the schema")

    # 2. every example must emit every required symbol
    for example in EXAMPLES:
        name = os.path.splitext(os.path.basename(example))[0]
        out_dir = tempfile.mkdtemp(prefix=f"contract_{name}_")
        result = subprocess.run(
            [sys.executable, GENERATOR, "--config", example, "--out", out_dir],
            capture_output=True,
            text=True,
        )
        if result.returncode != 0:
            problems.append(f"{name}: generator failed: {(result.stderr or result.stdout).strip()[:200]}")
            continue
        produced = set(os.listdir(out_dir))
        if set(HEADERS) - produced:
            problems.append(f"{name}: missing headers {sorted(set(HEADERS) - produced)}")
            continue
        missing = sorted(required - emitted_symbols(out_dir))
        if missing:
            problems.append(f"{name}: missing {len(missing)} symbols, e.g. {missing[:3]}")
        else:
            print(f"PASS {name}: {len(required)} contract symbols emitted")

        if args.compile and not missing:
            firmware_dir = args.firmware or os.path.join(ROOT, "firmware")
            if not os.path.exists(os.path.join(firmware_dir, "platformio.ini")):
                problems.append("--compile needs a firmware tree: firmware/ is missing or has no platformio.ini")
                break
            envs = [e.strip() for e in args.envs.split(",") if e.strip()]
            compile_problems = compile_with(args.firmware, out_dir, envs)
            problems.extend(f"{name}: {p}" for p in compile_problems)
            if not compile_problems:
                print(f"PASS {name}: built {' + '.join(envs)}")

    if problems:
        print(f"FAIL contract: {len(problems)} problem(s)")
        for problem in problems:
            print("   " + problem)
        return 1
    print("PASS contract")
    return 0


def compile_with(firmware, generated, envs):
    """Swap generated headers into the firmware include/ and build, restoring after.

    The generated headers are build artefacts, not tracked files, so a fresh
    clone does not have them. Record which ones were absent and delete them
    again afterwards instead of pretending they were always there.
    """
    include = os.path.join(firmware, "include")
    if not os.path.isdir(include):
        return [f"{firmware} is not a firmware checkout (no include/ directory)"]

    originals = {}
    for name in HEADERS:
        path = os.path.join(include, name)
        originals[name] = open(path, "rb").read() if os.path.exists(path) else None

    failures = []
    try:
        for name in HEADERS:
            with open(os.path.join(generated, name), "rb") as src, open(os.path.join(include, name), "wb") as dst:
                dst.write(src.read())
        for env in envs:
            try:
                result = subprocess.run(
                    ["pio", "run", "-e", env], cwd=firmware, capture_output=True, text=True
                )
            except FileNotFoundError:
                failures.append("pio is not on PATH")
                break
            if result.returncode != 0:
                out = (result.stdout or "") + "\n" + (result.stderr or "")
                lines = [l.strip() for l in out.splitlines() if l.strip()]
                worth = [l for l in lines if re.search(r"error|fatal|cannot|not found|unknown|missing|denied", l, re.I)]
                detail = " | ".join((worth or lines)[-3:])
                failures.append(f"{env}: build failed: {detail[:500]}")
    finally:
        for name, data in originals.items():
            path = os.path.join(include, name)
            if data is None:
                if os.path.exists(path):
                    os.remove(path)
            else:
                with open(path, "wb") as fh:
                    fh.write(data)
    return failures


if __name__ == "__main__":
    sys.exit(main())
