#!/usr/bin/env python3
"""Build a UF2 for every architecture so the configurator can flash without PlatformIO.

    python scripts/build_uf2.py [--firmware <dir>] [--out <dir>]

For each example configuration this generates its headers, builds the PlatformIO
environments that architecture needs, and copies `firmware.uf2` into
`build-resources/uf2/<architecture>/`. The firmware's own include/ is backed up
and restored, and generated headers that were not there before are removed, so a
clean checkout is left untouched.
"""

import argparse
import glob
import os
import shutil
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
GENERATOR = os.path.join(ROOT, "generator", "cli.py")
DEFAULT_OUT = os.path.join(ROOT, "build-resources", "uf2")
HEADERS = [
    "rebeldeck_common_config.h",
    "rebeldeck_board0_config.h",
    "rebeldeck_board1_config.h",
    "rebeldeck_controls_config.h",
    "rebeldeck_obs_config.h",
]

# The snapshot in firmware/ is what this repo builds; the sibling checkouts are
# only a fallback for a working tree that has not been synced yet.
DEFAULT_FIRMWARE_CANDIDATES = [
    "firmware",
    os.path.join("..", "RebellDeck", "RebellDeck-v2-Firmware-beta"),
    os.path.join("..", "RebellDeck-v2-Firmware-beta"),
]


def find_firmware(explicit):
    if explicit:
        return os.path.abspath(explicit)
    env = os.environ.get("REBELDECK_FIRMWARE_DIR")
    if env:
        return os.path.abspath(env)
    for candidate in DEFAULT_FIRMWARE_CANDIDATES:
        path = os.path.abspath(os.path.join(ROOT, candidate))
        if os.path.exists(os.path.join(path, "platformio.ini")):
            return path
    return None


def pio_available():
    try:
        subprocess.run(["pio", "--version"], capture_output=True, check=True)
        return True
    except (OSError, subprocess.CalledProcessError):
        return False


def install_headers(firmware, generated):
    """Swap the generated headers in; return what to restore afterwards."""
    include = os.path.join(firmware, "include")
    originals = {}
    for name in HEADERS:
        path = os.path.join(include, name)
        originals[name] = open(path, "rb").read() if os.path.exists(path) else None
    for name in HEADERS:
        shutil.copyfile(os.path.join(generated, name), os.path.join(include, name))
    return originals


def restore_headers(firmware, originals):
    include = os.path.join(firmware, "include")
    for name, data in originals.items():
        path = os.path.join(include, name)
        if data is None:
            if os.path.exists(path):
                os.remove(path)
        else:
            with open(path, "wb") as fh:
                fh.write(data)


def build_one(firmware, example, out_root):
    arch = os.path.splitext(os.path.basename(example))[0]
    generated = os.path.join(out_root, ".headers", arch)
    if os.path.isdir(generated):
        shutil.rmtree(generated)
    os.makedirs(generated)

    result = subprocess.run([sys.executable, GENERATOR, "--config", example, "--out", generated],
                            capture_output=True, text=True)
    if result.returncode != 0:
        return f"{arch}: generator failed: {(result.stderr or result.stdout).strip()[:200]}"

    with open(example, encoding="utf-8") as fh:
        import json
        is_dual = json.load(fh)["architecture"].startswith("dual")
    envs = ["master", "slave"] if is_dual else ["master"]

    originals = install_headers(firmware, generated)
    try:
        for env in envs:
            build = subprocess.run(["pio", "run", "-e", env], cwd=firmware, capture_output=True, text=True)
            if build.returncode != 0:
                errors = [l for l in build.stdout.splitlines() if "error" in l.lower()]
                return f"{arch}: {env} build failed: {errors[0] if errors else 'see the PlatformIO output'}"
            uf2 = os.path.join(firmware, ".pio", "build", env, "firmware.uf2")
            if not os.path.exists(uf2):
                return f"{arch}: {env} produced no firmware.uf2"
            dest_dir = os.path.join(out_root, arch)
            os.makedirs(dest_dir, exist_ok=True)
            shutil.copyfile(uf2, os.path.join(dest_dir, f"{env}.uf2"))
    finally:
        restore_headers(firmware, originals)
        shutil.rmtree(generated, ignore_errors=True)

    return None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--firmware", help="firmware tree (defaults to the vendored firmware/ snapshot)")
    parser.add_argument("--out", default=DEFAULT_OUT, help="where the UF2 files are collected")
    parser.add_argument("--configs", default=os.path.join(ROOT, "examples"),
                        help="directory of configs to build, one <name>.json per image folder "
                             "(default: examples; the installer passes contract/default-configs)")
    args = parser.parse_args()

    firmware = find_firmware(args.firmware)
    if not firmware or not os.path.exists(os.path.join(firmware, "platformio.ini")):
        print("No firmware checkout found. Pass --firmware <dir> or set REBELDECK_FIRMWARE_DIR.",
              file=sys.stderr)
        return 1
    if not pio_available():
        print("pio is not on PATH; install PlatformIO to build the UF2 files.", file=sys.stderr)
        return 1

    configs_dir = os.path.abspath(args.configs)
    examples = sorted(glob.glob(os.path.join(configs_dir, "*.json")))
    if not examples:
        print(f"No configurations found in {configs_dir}.", file=sys.stderr)
        return 1
    print(f"Building {len(examples)} configuration(s) from {configs_dir}")

    failures = []
    for example in examples:
        name = os.path.basename(example)
        problem = build_one(firmware, example, args.out)
        if problem:
            failures.append(problem)
            print(f"FAIL {problem}")
        else:
            print(f"PASS {name}")

    print(f"UF2 files in {args.out}")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
