#!/usr/bin/env python3
"""Prove the firmware honours every behavioural feature flag.

For each flag the configurator can generate, rebuild the host harness with that
one constant flipped and run the matching case. The case asserts that behaviour
follows the constant, so it passes in both worlds only when the firmware really
reads the flag — a hardcoded `true` (or a gate in the wrong place) shows up as a
failure here rather than on the bench.

    python scripts/test_features.py            # one flag at a time, then all nine off
    python scripts/test_features.py --feature midi_input
"""
from pathlib import Path
import argparse
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]

# configurator feature key -> host case that observes it
CASES = {
    'boot_animation': 'feature_boot_anim',
    'display_menu_system': 'feature_menu',
    'eeprom_persistence': 'feature_eeprom',
    'encoder_navigation': 'feature_encoder_nav',
    'idle_screensaver': 'feature_screensaver',
    'led_feedback': 'feature_leds',
    'midi_input': 'feature_midi_input',
    'midi_output': 'feature_midi_output',
    'obs_integration': 'feature_obs',
}


def run(flags, cases):
    argv = [sys.executable, str(ROOT / 'scripts/test_master.py')]
    for flag in flags:
        argv += ['--feature', f'{flag}=off']
    for case in cases:
        argv += ['--case', case]
    result = subprocess.run(argv, cwd=ROOT, capture_output=True, text=True, timeout=300)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--feature', action='append', default=[], choices=sorted(CASES))
    args = parser.parse_args()

    flags = args.feature or list(CASES)
    failures = []

    for flag in flags:
        result = run([flag], [CASES[flag]])
        ok = result.returncode == 0 and f'PASS {CASES[flag]}' in result.stdout
        print(f"{'PASS' if ok else 'FAIL'} {flag} off -> {CASES[flag]}")
        if not ok:
            tail = (result.stdout + result.stderr).strip().splitlines()[-6:]
            failures.append((flag, tail))
            for line in tail:
                print('   ', line)

    if not args.feature:
        result = run(list(CASES), list(CASES.values()))
        ok = result.returncode == 0
        print(f"{'PASS' if ok else 'FAIL'} all nine off at once")
        if not ok:
            failures.append(('all', (result.stdout + result.stderr).strip().splitlines()[-8:]))

    if failures:
        print(f"FEATURE-FLAGS TEST: FAIL ({len(failures)} of {len(flags) + (0 if args.feature else 1)})")
        return 1
    print('FEATURE-FLAGS TEST: PASS')
    return 0


if __name__ == '__main__':
    sys.exit(main())
