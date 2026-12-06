#!/usr/bin/env python3
"""Compile and exercise the real slave source with inert host GPIO/Wire/RGB adapters."""
from pathlib import Path
import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]

# Configurator feature key -> the constant the generator emits for it. Kept in step
# with test_master.py: a case that proves behaviour follows a constant needs the
# same flip on both sides.
FEATURE_CONSTANTS = {
    'boot_animation': 'kFeatureBootAnim',
    'display_menu_system': 'kFeatureDisplayMenu',
    'eeprom_persistence': 'kFeatureEepromPersist',
    'encoder_navigation': 'kFeatureEncoderNav',
    'idle_screensaver': 'kFeatureIdleScreensaver',
    'led_feedback': 'kFeatureLedFeedback',
    'midi_input': 'kFeatureMidiInput',
    'midi_output': 'kFeatureMidiOutput',
    'obs_integration': 'kFeatureObsIntegration',
    'slave_keypad': 'kFeatureSlaveKeypad',
}


def compiler():
    env = os.environ.copy()
    if os.name != "nt":
        cxx = shutil.which(os.environ.get("CXX", "g++"))
        if not cxx:
            raise RuntimeError("Install g++ or set CXX to a C++17 compiler")
        return [cxx, "-std=c++17", "-Wall", "-Wextra", "-Werror"], env
    cl = shutil.which("cl.exe")
    if not cl:
        installer = Path(os.environ.get("ProgramFiles(x86)", "C:/Program Files (x86)")) / "Microsoft Visual Studio/Installer/vswhere.exe"
        if not installer.exists():
            raise RuntimeError("MSVC is not on PATH and vswhere.exe is unavailable")
        found = subprocess.check_output([str(installer), "-latest", "-products", "*", "-requires", "Microsoft.VisualStudio.Component.VC.Tools.x86.x64", "-property", "installationPath"], text=True).strip()
        vcvars = Path(found) / "VC/Auxiliary/Build/vcvars64.bat"
        if not found or not vcvars.exists():
            raise RuntimeError("Run in an MSVC x64 developer prompt or install MSVC Build Tools")
        setup = subprocess.run(f'call "{vcvars}" >nul && set', shell=True, capture_output=True, text=True)
        if setup.returncode:
            raise RuntimeError(setup.stdout + setup.stderr)
        for line in setup.stdout.splitlines():
            if "=" in line:
                key, value = line.split("=", 1)
                env[key] = value
        cl = shutil.which("cl.exe", path=env.get("Path", env.get("PATH", "")))
    if not cl:
        raise RuntimeError("MSVC initialization did not expose cl.exe")
    # GCC -Wall/-Wextra also permits the existing Arduino int-to-byte conversions.
    return [cl, "/nologo", "/EHsc", "/std:c++17", "/W4", "/WX", "/wd4244"], env


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--case", action="append", default=[], help="Run only a named test (repeatable)")
    parser.add_argument("--evidence-dir", type=Path)
    parser.add_argument("--build-root", type=Path, help="Scratch directory for isolated compiler output")
    parser.add_argument("--label", default="slave-tests")
    parser.add_argument("--feature", action="append", default=[], metavar="NAME=off",
                        help="compile with one generated kFeature constant flipped, so a "
                             "host case can prove the firmware honours the config")
    args = parser.parse_args()
    evidence = args.evidence_dir.resolve() if args.evidence_dir else None
    if evidence:
        evidence.mkdir(parents=True, exist_ok=True)
    inputs = [ROOT / "src/rebeldeck_slave.cpp", ROOT / "src/rebeldeck_slave.h", ROOT / "src/rebeldeck_types.h", ROOT / "include/rebeldeck_config.h", Path(__file__).resolve()]
    inputs += sorted((ROOT / "tests/slave").rglob("*.h")) + sorted((ROOT / "tests/slave").rglob("*.cpp"))
    validation = ROOT / "src/rebeldeck_validation.h"
    if validation.exists():
        inputs.append(validation)
    hashes = {str(p.relative_to(ROOT)): hashlib.sha256(p.read_bytes()).hexdigest() for p in inputs}
    log = {"source_sha256": hashes, "cases": args.case}
    if evidence:
        with zipfile.ZipFile(evidence / (args.label + "-source.zip"), "w", zipfile.ZIP_DEFLATED) as snapshot:
            for source in inputs:
                snapshot.write(source, source.relative_to(ROOT))
    build_parent = args.build_root or Path(os.environ.get("TMPDIR") or tempfile.gettempdir())
    build_parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="rebell-slave-", dir=build_parent) as build:
        build = Path(build)
        flags, env = compiler()
        msvc = os.name == "nt"
        executable = build / ("slave-tests.exe" if msvc else "slave-tests")
        includes = [ROOT / "tests/slave/stubs", ROOT / "src", ROOT / "include"]
        if args.feature:
            # A private copy of the generated headers with one constant flipped, in
            # front of the real include path. The sources are untouched, so a failing
            # case is about the gate, never about a half-edited header.
            override = build / "include"
            override.mkdir(parents=True, exist_ok=True)
            for header in (ROOT / "include").glob("*.h"):
                (override / header.name).write_bytes(header.read_bytes())
            for spec in args.feature:
                name, _, _value = spec.partition("=")
                constant = FEATURE_CONSTANTS.get(name)
                if constant is None:
                    parser.error("unknown feature %r (known: %s)" % (name, ", ".join(sorted(FEATURE_CONSTANTS))))
                path = override / "rebeldeck_common_config.h"
                text = path.read_text(encoding="utf-8")
                pattern = re.compile(r"constexpr bool %s = (true|false);" % re.escape(constant))
                match = pattern.search(text)
                if not match:
                    parser.error("%s is not declared in the generated header" % constant)
                flipped = "false" if match.group(1) == "true" else "true"
                path.write_text(text[:match.start()] + pattern.sub("constexpr bool %s = %s;" % (constant, flipped), text[match.start():], count=1), encoding="utf-8")
            includes = [override] + includes
        argv = flags + [("/I" if msvc else "-I") + str(p) for p in includes]
        argv += [str(ROOT / "tests/slave/test_slave.cpp")]
        argv += [f"/Fe:{executable}", f"/Fo:{build}/"] if msvc else ["-o", str(executable)]
        compiled = subprocess.run(argv, cwd=build, env=env, capture_output=True, text=True, timeout=120)
        log["build"] = {"argv": argv, "exit": compiled.returncode, "stdout": compiled.stdout, "stderr": compiled.stderr}
        print(compiled.stdout + compiled.stderr, end="")
        code = compiled.returncode
        if not code:
            ran = subprocess.run([str(executable)] + args.case, cwd=ROOT, env=env, capture_output=True, text=True, timeout=60)
            log["run"] = {"exit": ran.returncode, "stdout": ran.stdout, "stderr": ran.stderr}
            print(ran.stdout + ran.stderr, end="")
            code = ran.returncode
        if evidence:
            (evidence / (args.label + ".json")).write_text(json.dumps(log, indent=2), encoding="utf-8")
            (evidence / (args.label + ".log")).write_text(compiled.stdout + compiled.stderr + log.get("run", {}).get("stdout", "") + log.get("run", {}).get("stderr", ""), encoding="utf-8")
        return code


if __name__ == "__main__":
    sys.exit(main())
