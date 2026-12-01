#!/usr/bin/env python3
"""Verify generated RebellDeck headers against what the firmware actually uses.

    python scripts/verify_headers.py --firmware <RebellDeck-v2-Firmware-beta> [--compile]

Without --compile it regenerates headers from every examples/*.json and reports
any constant the firmware references that the generator does not emit.
With --compile it additionally swaps each generated set into the firmware's
include/ directory and runs `pio run -e <env>`, restoring the originals in a
finally block.
"""

import argparse
import glob
import os
import re
import shutil
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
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
REFERENCED = re.compile(
    r"\bk(?:Board[01]|I2c|Midi|Feature|Pullup|Fader|Obs|Control|Max|Tft|Encoder|Keypad|Button|Ws2812|White|Slave|Master)[A-Za-z0-9_]*"
)


def defined_symbols(directory):
    found = set()
    for name in HEADERS:
        path = os.path.join(directory, name)
        if os.path.exists(path):
            with open(path, encoding="utf-8") as fh:
                found |= set(CONSTEXPR.findall(fh.read()))
    return found


def contract_from_firmware(firmware):
    """The contract is what the firmware's current generated headers define.

    Fallback for a firmware checkout without generated headers: symbols its
    sources reference that its hand-written headers do not define.
    """
    include = os.path.join(firmware, "include")
    if all(os.path.exists(os.path.join(include, n)) for n in HEADERS):
        return defined_symbols(include), "generated headers in include/"

    referenced = set()
    for pattern in ("src/**/*.h", "src/**/*.cpp", "src/**/*.c", "include/**/*.h"):
        for path in glob.glob(os.path.join(firmware, pattern), recursive=True):
            with open(path, encoding="utf-8", errors="ignore") as fh:
                referenced |= set(REFERENCED.findall(fh.read()))
    locally_defined = set()
    for path in glob.glob(os.path.join(include, "*.h")):
        if os.path.basename(path) in HEADERS:
            continue
        with open(path, encoding="utf-8", errors="ignore") as fh:
            locally_defined |= set(CONSTEXPR.findall(fh.read()))
    return referenced - locally_defined, "symbols referenced by firmware sources"


def generate(example, out_dir):
    result = subprocess.run(
        [sys.executable, GENERATOR, "--config", example, "--out", out_dir],
        capture_output=True, text=True,
    )
    if result.returncode != 0:
        raise RuntimeError((result.stderr or result.stdout).strip())
    return defined_symbols(out_dir)


def compile_check(firmware, generated, envs):
    """Swap each generated set into include/ and build, restoring afterwards."""
    include = os.path.join(firmware, "include")
    absent = [n for n in HEADERS if not os.path.exists(os.path.join(include, n))]
    if absent:
        # Nothing to restore into: report it as a failed check, never a silent pass.
        return ["cannot compile-check: firmware include/ lacks " + ", ".join(absent)]

    backup = tempfile.mkdtemp(prefix="fw_headers_")
    saved = []
    for name in HEADERS:
        shutil.copy2(os.path.join(include, name), os.path.join(backup, name))
        saved.append(name)
    failures = []
    try:
        for name in HEADERS:
            shutil.copy2(os.path.join(generated, name), os.path.join(include, name))
        for env in envs:
            try:
                result = subprocess.run(["pio", "run", "-e", env], cwd=firmware,
                                        capture_output=True, text=True)
            except FileNotFoundError:
                failures.append("pio not on PATH")
                break
            if result.returncode != 0:
                errors = [l for l in result.stdout.splitlines() if "error:" in l]
                failures.append(f"{env}: {errors[0] if errors else 'build failed'}")
    finally:
        for name in saved:
            shutil.copy2(os.path.join(backup, name), os.path.join(include, name))
        shutil.rmtree(backup, ignore_errors=True)
    return failures


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--firmware", required=True, help="path to RebellDeck-v2-Firmware-beta")
    parser.add_argument("--compile", action="store_true", help="also run pio run -e <env>")
    parser.add_argument("--envs", default="master,slave")
    args = parser.parse_args()

    if not os.path.isdir(args.firmware):
        sys.exit(f"firmware not found: {args.firmware}")
    if not EXAMPLES:
        sys.exit("no examples/*.json found")

    required, source = contract_from_firmware(args.firmware)
    print(f"contract: {len(required)} symbols from {source}")

    failed = False
    for example in EXAMPLES:
        name = os.path.splitext(os.path.basename(example))[0]
        out_dir = tempfile.mkdtemp(prefix=f"gen_{name}_")
        try:
            emitted = generate(example, out_dir)
            missing = sorted(required - emitted)
            if missing:
                failed = True
                print(f"FAIL {name}: {len(missing)} missing")
                for symbol in missing:
                    print(f"   {symbol}")
            else:
                print(f"PASS {name}: {len(emitted)} symbols")
            if args.compile and not missing:
                envs = [e.strip() for e in args.envs.split(",") if e.strip()]
                failures = compile_check(args.firmware, out_dir, envs)
                if failures:
                    failed = True
                    print(f"FAIL {name}: " + "; ".join(failures))
                else:
                    print(f"PASS {name}: pio {' + '.join(envs)}")
        except RuntimeError as exc:
            failed = True
            print(f"FAIL {name}: generator error: {exc}")
        finally:
            shutil.rmtree(out_dir, ignore_errors=True)

    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
