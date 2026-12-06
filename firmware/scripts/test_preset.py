#!/usr/bin/env python3
"""Compile and run real preset code with inert EEPROM (g++ or MSVC).

Set CXX to select a compiler; Windows can discover MSVC with vswhere, or use
VCVARS64 to select its developer environment. Build files stay outside the repo.
Use --scratch-dir on hosts whose normal temporary directory is unsuitable.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shlex
import shutil
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]


def compiler_environment():
    env = os.environ.copy()
    requested = env.get("CXX")
    if requested:
        command = [requested] if Path(requested).is_file() else shlex.split(requested)
        if Path(command[0]).stem.lower() not in ("cl", "clang-cl"):
            return command, env, False
    else:
        for name in ("g++", "clang++"):
            if shutil.which(name):
                return [name], env, False
        command = ["cl"]
    if os.name != "nt":
        raise RuntimeError("No C++ compiler found; install g++ or set CXX")
    if not shutil.which(command[0]):
        vcvars = env.get("VCVARS64")
        if not vcvars:
            program_files = Path(env.get("ProgramFiles(x86)", "C:/Program Files (x86)"))
            vswhere = program_files / "Microsoft Visual Studio/Installer/vswhere.exe"
            if vswhere.is_file():
                lookup = subprocess.run(
                    [str(vswhere), "-latest", "-products", "*", "-requires",
                     "Microsoft.VisualStudio.Component.VC.Tools.x86.x64", "-property", "installationPath"],
                    capture_output=True, text=True, check=True)
                if lookup.stdout.strip():
                    vcvars = str(Path(lookup.stdout.strip()) / "VC/Auxiliary/Build/vcvars64.bat")
        if not vcvars or not Path(vcvars).is_file():
            raise RuntimeError("MSVC not found; run in its developer prompt or set VCVARS64")
        setup = subprocess.run(f'call "{vcvars}" >nul && set', shell=True,
                               capture_output=True, text=True, check=True)
        for line in setup.stdout.splitlines():
            if "=" in line and not line.startswith("="):
                key, value = line.split("=", 1)
                env[key] = value
        resolved = shutil.which(command[0], path=env.get("PATH", env.get("Path")))
        if resolved:
            command[0] = resolved
    return command, env, True


def stage_msvc(build):
    # MSVC lacks GNU's trailing packed attribute. Translate only the two wire
    # declarations to equivalent pragmas; preserve every persistence byte/layout.
    staged = build / "source"
    staged.mkdir()
    for name in ("rebeldeck_preset.cpp", "rebeldeck_preset.h", "rebeldeck_types.h", "rebeldeck_validation.h"):
        original = ROOT / "src" / name
        if original.exists():
            text = original.read_text(encoding="utf-8")
            if name == "rebeldeck_types.h":
                # The wire structs carry #pragma pack in the source itself, because
                # MSVC ignores the GNU attribute. Nothing to translate now - but a
                # stray attribute would give the host a different layout from the
                # firmware without anyone noticing, so refuse one.
                if "__attribute__((packed))" in text:
                    raise RuntimeError("wire structs must use #pragma pack, not __attribute__((packed))")
                if "#pragma pack(push, 1)" not in text:
                    raise RuntimeError("wire structs must be packed with #pragma pack")
            (staged / name).write_text(text, encoding="utf-8")
    return staged


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--scratch-dir", type=Path)
    parser.add_argument("--evidence-dir", type=Path)
    parser.add_argument("--label", default="preset")
    args = parser.parse_args()
    if args.scratch_dir:
        args.scratch_dir.mkdir(parents=True, exist_ok=True)
    build = Path(tempfile.mkdtemp(prefix="rebeldeck-preset-", dir=args.scratch_dir))
    output = []
    result = {"label": args.label, "build_dir": str(build)}
    try:
        command, env, msvc = compiler_environment()
        source_dir = stage_msvc(build) if msvc else ROOT / "src"
        exe = build / ("preset_tests.exe" if msvc else "preset_tests")
        includes = [ROOT / "tests/preset/stubs", source_dir, ROOT / "include"]
        sources = [ROOT / "tests/preset/preset_tests.cpp", source_dir / "rebeldeck_preset.cpp"]
        if msvc:
            argv = command + ["/nologo", "/std:c++17", "/EHsc", "/W4", "/WX"]
            argv += [f"/I{p}" for p in includes] + [str(p) for p in sources]
            argv += [f"/Fe:{exe}", f"/Fo:{build}/"]
        else:
            argv = command + ["-std=c++17", "-Wall", "-Wextra", "-Werror", "-pedantic"]
            argv += [f"-I{p}" for p in includes] + [str(p) for p in sources] + ["-o", str(exe)]
        result["build_argv"] = argv
        result["msvc_packed_syntax_adapter"] = msvc
        compile_run = subprocess.run(argv, cwd=build, env=env, capture_output=True, text=True)
        result["build_exit"] = compile_run.returncode
        output.append(f"BUILD exit={compile_run.returncode}\n{compile_run.stdout}{compile_run.stderr}")
        code = compile_run.returncode
        if not code:
            run = subprocess.run([str(exe)], cwd=build, env=env, capture_output=True, text=True)
            result.update(run_exit=run.returncode, stdout=run.stdout, stderr=run.stderr)
            output.append(f"RUN exit={run.returncode}\n{run.stdout}{run.stderr}")
            code = run.returncode
        paths = list((ROOT / "tests/preset").rglob("*.h")) + list((ROOT / "tests/preset").rglob("*.cpp"))
        paths += [ROOT / "scripts/test_preset.py", ROOT / "include/rebeldeck_config.h"]
        paths += [ROOT / "src" / p for p in ("rebeldeck_preset.cpp", "rebeldeck_preset.h", "rebeldeck_types.h", "rebeldeck_validation.h")]
        result["sha256"] = {str(p.relative_to(ROOT)): hashlib.sha256(p.read_bytes()).hexdigest()
                            for p in paths if p.is_file()}
    except (RuntimeError, OSError, subprocess.SubprocessError) as error:
        output.append(f"HARNESS ERROR: {error}\n")
        code = 2
    text = "\n".join(output)
    print(text, end="")
    if args.evidence_dir:
        args.evidence_dir.mkdir(parents=True, exist_ok=True)
        (args.evidence_dir / f"{args.label}.log").write_text(text, encoding="utf-8")
        (args.evidence_dir / f"{args.label}.json").write_text(json.dumps(result, indent=2), encoding="utf-8")
    return code


if __name__ == "__main__":
    sys.exit(main())
