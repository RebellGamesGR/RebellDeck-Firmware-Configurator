#!/usr/bin/env python3
"""Keep capabilities.json honest against the firmware source.

    python scripts/test_capabilities.py [--generated <dir>] [--schema <path>]

Checks, in order:
  1. capabilities.json parses and carries the required keys.
  2. Its contract_version matches kExpectedContractVersion in
     include/rebeldeck_contract.h.
  3. Every feature declared true is not on the known-unimplemented list, and
     every feature declared false is genuinely absent from src/.
  4. hardware_fixed.i2c_pins matches the Wire.setSDA/setSCL literals in src/;
     a manifest that drifts from the code is worse than no manifest.
  5. config_honoured / config_ignored reference feature keys that exist in the
     configurator schema, when --schema is given.
  6. When --generated is given, the generated common header declares the same
     contract version.

Exit code 1 on any failure, printing one line per problem.
"""

import argparse
import glob
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MANIFEST = os.path.join(ROOT, "capabilities.json")
CONTRACT_HEADER = os.path.join(ROOT, "include", "rebeldeck_contract.h")

# Words that prove a capability exists in code. `not_implemented.flags` names
# the flags the schema must not carry; if any of these words appears in src/,
# the flag was deleted too early and the manifest is wrong.
NEVER_IMPLEMENTED = {
    "layer_support": ["layer"],
    "macro_support": ["macro"],
    "sys_ex_support": ["sysex", "sys_ex"],
    "nrpn_support": ["nrpn"],
    "bluetooth_midi": ["bluetooth"],
    "wifi_config": ["wifi"],
    "fader_motorization": ["motor"],
}

REQUIRED_KEYS = ["contract_version", "features", "components", "config_honoured", "config_ignored", "hardware_fixed"]

# Behavioural feature flags the firmware really reads. If the manifest claims one
# and no constant names it in src/, the gate was deleted and the flag is a lie
# again — which is what shipped before the flags were wired.
REQUIRED_GATES = {
    "boot_animation": ["kfeaturebootanim"],
    "display_menu_system": ["kfeaturedisplaymenu"],
    "eeprom_persistence": ["kfeatureeeprompersist"],
    "encoder_navigation": ["kfeatureencodernav"],
    "idle_screensaver": ["kfeatureidlescreensaver"],
    "led_feedback": ["kfeatureledfeedback"],
    "midi_input": ["kfeaturemidiinput"],
    "midi_output": ["kfeaturemidioutput"],
    "obs_integration": ["kfeatureobsintegration"],
}


def read_sources(patterns=("src/**/*.cpp", "src/**/*.h")):
    """Source with comments stripped.

    The gate checks below are about code, and a comment that names a constant
    ("kFeatureBootAnim off: ...") must not count as the gate itself — a first
    mutation test passed for exactly that reason.
    """
    text = ""
    for pattern in patterns:
        for path in glob.glob(os.path.join(ROOT, pattern), recursive=True):
            with open(path, encoding="utf-8", errors="ignore") as fh:
                chunk = fh.read()
            chunk = re.sub(r"/\*.*?\*/", " ", chunk, flags=re.S)
            chunk = re.sub(r"//[^\n]*", " ", chunk)
            text += chunk + "\n"
    return text


def check_manifest(manifest):
    problems = []
    for key in REQUIRED_KEYS:
        if key not in manifest:
            problems.append(f"capabilities.json is missing '{key}'")
    if problems:
        return problems

    version = manifest["contract_version"]
    header = open(CONTRACT_HEADER, encoding="utf-8").read()
    match = re.search(r"kExpectedContractVersion\s*=\s*(\d+)", header)
    if not match:
        problems.append("include/rebeldeck_contract.h defines no kExpectedContractVersion")
    elif int(match.group(1)) != version:
        problems.append(
            f"contract_version {version} in capabilities.json != {match.group(1)} in rebeldeck_contract.h"
        )

    source = read_sources()
    lowered = source.lower()

    removed = manifest.get("not_implemented", {}).get("flags", [])
    for flag in removed:
        if flag in manifest["features"]:
            problems.append(f"'{flag}' is listed in not_implemented but still present in features")
        needles = NEVER_IMPLEMENTED.get(flag, [])
        present = [n for n in needles if re.search(r"\b" + re.escape(n) + r"\b", lowered)]
        if present:
            problems.append(f"'{flag}' was deleted as unimplemented but src/ mentions {present[0]}")

    def mentions(needle):
        return re.search(r"\b" + re.escape(needle) + r"\b", lowered) is not None

    for feature, enabled in manifest["features"].items():
        needles = NEVER_IMPLEMENTED.get(feature)
        if enabled and needles:
            present = [n for n in needles if mentions(n)]
            if not present:
                problems.append(
                    f"features.{feature} claims true but src/ never mentions it — flip it to false"
                )
        if not enabled and needles:
            present = [n for n in needles if mentions(n)]
            if present:
                problems.append(
                    f"features.{feature} claims false but src/ mentions {present[0]} — wire it or keep it false and justify"
                )

    # I2C pins are either hardcoded literals (must match hardware_fixed) or read
    # from the generated config (must then be listed as honoured).
    fixed = manifest["hardware_fixed"].get("i2c_pins", {})
    for fn, pin_key, config_symbol in (
        ("setSDA", "sda", "kI2cSdaPin"),
        ("setSCL", "scl", "kI2cSclPin"),
    ):
        args = re.findall(r"Wire\." + fn + r"\(([^)]*)\)", source)
        if not args:
            continue
        arg = args[0].strip()
        if arg.isdigit():
            if int(arg) != fixed.get(pin_key):
                problems.append(f"hardware_fixed.i2c_pins.{pin_key} {fixed.get(pin_key)} != Wire.{fn}({arg})")
        elif config_symbol in arg:
            if f"i2c.{pin_key}_gpio" not in manifest["config_honoured"]:
                problems.append(f"Wire.{fn} reads {config_symbol} but i2c.{pin_key}_gpio is not in config_honoured")
        else:
            problems.append(f"Wire.{fn}({arg}) is neither a literal nor {config_symbol}")

    for feature, needles in REQUIRED_GATES.items():
        if not manifest["features"].get(feature):
            continue
        if not any(mentions(n) for n in needles):
            problems.append(f"features.{feature} claims true but src/ has no {needles[0]} gate")
        elif f"features.{feature}" not in manifest["config_honoured"]:
            problems.append(f"features.{feature} is gated in src/ but missing from config_honoured")

    for dotted in list(manifest["config_honoured"]) + list(manifest["config_ignored"]):
        if dotted.endswith(".*"):
            continue
        if not re.match(r"^[*a-z0-9_]+(\.[*a-z0-9_]+)+$|^[a-z0-9_]+$", dotted):
            problems.append(f"'{dotted}' is not a dotted config path")

    return problems


def check_schema(manifest, schema_path):
    problems = []
    schema = json.load(open(schema_path, encoding="utf-8"))
    schema_features = set(schema.get("properties", {}).get("features", {}).get("properties", {}))
    if not schema_features:
        return ["schema has no features properties to compare"]
    manifest_features = set(manifest["features"])
    for missing in sorted(schema_features - manifest_features):
        problems.append(f"schema feature '{missing}' is not described in capabilities.json")
    for extra in sorted(manifest_features - schema_features):
        problems.append(f"capabilities.json feature '{extra}' is not in the schema")
    return problems


def check_generated(manifest, generated_dir):
    path = os.path.join(generated_dir, "rebeldeck_common_config.h")
    if not os.path.exists(path):
        return [f"no rebeldeck_common_config.h in {generated_dir}"]
    header = open(path, encoding="utf-8").read()
    match = re.search(r"#define REBELDECK_CONTRACT_VERSION (\d+)", header)
    if not match:
        return ["generated header declares no REBELDECK_CONTRACT_VERSION"]
    if int(match.group(1)) != manifest["contract_version"]:
        return [
            f"generated contract {match.group(1)} != manifest {manifest['contract_version']} — "
            "bump CONTRACT_VERSION in generator/cli.py"
        ]
    return []


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--generated", help="directory of generated headers to cross-check")
    parser.add_argument("--schema", help="configurator schema to cross-check feature keys")
    args = parser.parse_args()

    if not os.path.exists(MANIFEST):
        sys.exit("capabilities.json not found next to the firmware")
    manifest = json.load(open(MANIFEST, encoding="utf-8"))

    problems = check_manifest(manifest)
    if args.schema:
        problems += check_schema(manifest, args.schema)
    if args.generated:
        problems += check_generated(manifest, args.generated)

    if problems:
        print(f"FAIL capabilities contract: {len(problems)} problem(s)")
        for problem in problems:
            print("   " + problem)
        sys.exit(1)

    print(
        "PASS capabilities contract: v{} — {} features, {} honoured paths, {} documented exceptions".format(
            manifest["contract_version"],
            len(manifest["features"]),
            len(manifest["config_honoured"]),
            len(manifest["config_ignored"]),
        )
    )


if __name__ == "__main__":
    main()
