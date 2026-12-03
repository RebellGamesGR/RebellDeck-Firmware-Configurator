#!/usr/bin/env python3
"""Run real master firmware and MIDI Library with inert hardware boundaries."""
from pathlib import Path
import argparse
import re
import hashlib
import json
import subprocess
import tempfile
import sys
from test_preset import compiler_environment, stage_msvc

ROOT = Path(__file__).resolve().parents[1]

# Configurator feature key -> the constant the generator emits for it.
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
}

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--case', action='append', default=[])
    parser.add_argument('--evidence-dir', type=Path)
    parser.add_argument('--label', default='master')
    parser.add_argument('--scratch-dir', type=Path)
    parser.add_argument('--feature', action='append', default=[], metavar='NAME=off',
                        help='compile with one generated kFeature constant flipped, so a '
                             'host case can prove the firmware honours the config')
    args = parser.parse_args()
    if args.scratch_dir: args.scratch_dir.mkdir(parents=True, exist_ok=True)
    midi = ROOT / '.pio/libdeps/master/MIDI Library/src'
    if not (midi / 'MIDI.h').exists():
        parser.error('Resolve dependencies first: pio pkg install -e master')
    receipt = {}
    with tempfile.TemporaryDirectory(prefix='rebell-master-', dir=args.scratch_dir) as tmp:
        build = Path(tmp)
        command, env, msvc = compiler_environment()
        source = stage_msvc(build) if msvc else ROOT / 'src'
        if msvc:
            for name in ['rebeldeck_master.cpp', 'rebeldeck_master.h']:
                (source / name).write_bytes((ROOT / 'src' / name).read_bytes())
        exe = build / ('master-tests.exe' if msvc else 'master-tests')
        include_override = None
        if args.feature:
            include_override = build / 'include'
            include_override.mkdir(parents=True, exist_ok=True)
            for header in (ROOT / 'include').glob('*.h'):
                (include_override / header.name).write_bytes(header.read_bytes())
            for spec in args.feature:
                name, _, value = spec.partition('=')
                constant = FEATURE_CONSTANTS.get(name)
                if constant is None:
                    parser.error('unknown feature %r (known: %s)' % (name, ', '.join(sorted(FEATURE_CONSTANTS))))
                path = include_override / 'rebeldeck_common_config.h'
                text = path.read_text(encoding='utf-8')
                pattern = re.compile(r'constexpr bool %s = (true|false);' % re.escape(constant))
                match = pattern.search(text)
                if not match:
                    parser.error('%s is not declared in the generated header' % constant)
                current = match.group(1)
                flipped = 'false' if current == 'true' else 'true'
                path.write_text(text[:match.start()] + pattern.sub('constexpr bool %s = %s;' % (constant, flipped), text[match.start():], count=1), encoding='utf-8')
        includes = [ROOT / 'tests/host/stubs', source] + ([include_override] if include_override else []) + [ROOT / 'include', midi]
        if msvc:
            argv = command + ['/nologo', '/std:c++17', '/EHsc', '/W3', '/DARDUINO=10819', '/DREBELDECK_ENABLE_USB_SERIAL=1']
            argv += ['/I'+str(p) for p in includes] + [str(ROOT / 'tests/host/test_master.cpp'), '/Fe:'+str(exe), '/Fo:'+str(build)+'/']
        else:
            argv = command + ['-std=c++17', '-Wall', '-Wextra', '-DARDUINO=10819', '-DREBELDECK_ENABLE_USB_SERIAL=1']
            argv += ['-I'+str(p) for p in includes] + [str(ROOT / 'tests/host/test_master.cpp'), '-o', str(exe)]
        compiled = subprocess.run(argv, cwd=build, env=env, capture_output=True, text=True, timeout=120)
        receipt['build'] = {'exit': compiled.returncode, 'stdout': compiled.stdout, 'stderr': compiled.stderr}
        print(compiled.stdout+compiled.stderr, end='')
        code = compiled.returncode
        if not code:
            ran = subprocess.run([str(exe)]+args.case, cwd=ROOT, capture_output=True, text=True, timeout=60)
            receipt['run'] = {'exit': ran.returncode, 'stdout': ran.stdout, 'stderr': ran.stderr}
            print(ran.stdout+ran.stderr, end='')
            code = ran.returncode
        inputs = list((ROOT / 'tests/host').rglob('*.h'))+list((ROOT / 'tests/host').rglob('*.cpp'))
        inputs += [ROOT/'src'/n for n in ['rebeldeck_master.cpp','rebeldeck_master.h','rebeldeck_preset.cpp','rebeldeck_preset.h','rebeldeck_types.h','rebeldeck_validation.h']]
        inputs += [ROOT/'include/rebeldeck_config.h',Path(__file__)]
        receipt['source_sha256'] = {str(p.relative_to(ROOT)):hashlib.sha256(p.read_bytes()).hexdigest() for p in inputs if p.is_file()}
        if args.evidence_dir:
            args.evidence_dir.mkdir(parents=True, exist_ok=True)
            (args.evidence_dir/(args.label+'.json')).write_text(json.dumps(receipt,indent=2),encoding='utf-8')
            (args.evidence_dir/(args.label+'.log')).write_text(compiled.stdout+compiled.stderr+receipt.get('run',{}).get('stdout','')+receipt.get('run',{}).get('stderr',''),encoding='utf-8')
        return code

if __name__ == '__main__': sys.exit(main())
