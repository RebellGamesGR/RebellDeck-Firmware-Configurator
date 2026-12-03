# Slave host regressions

Run from the firmware repository root (Python 3; MSVC Build Tools on Windows,
GCC with C++17 on other hosts):

```sh
python scripts/test_slave.py --build-root "$TMPDIR/slave-builds" --evidence-dir "$TMPDIR/slave-evidence"
```

`--case NAME` selects one test and may be repeated. `--label NAME` names the
JSON/log/source-ZIP evidence files. Compiler output lives in an isolated temporary
subdirectory of `--build-root` and is cleaned after the run. Windows discovers
MSVC through `vswhere.exe` or an existing developer environment.

The harness compiles the real `src/rebeldeck_slave.cpp`; only hardware peripherals
are inert host adapters. It covers:

- 12-bit ADC selection before initialization samples and unchanged GPIO26/27/28.
- High-impedance inactive keypad rows, LOW-before-OUTPUT transitions, same-column
  chords, both-edge debounce and return to INPUT after every scan.
- Exact ten-byte packet lengths, available-byte mismatches, read faults, whole
  command staging and exhaustive byte-domain command field boundaries using the
  shared production validator. A valid command still succeeds after rejections.
- Immutable RGB command snapshots under receive-callback interleaving for all
  five RGB modes; new commands become visible in the following frame.
- Exact prior interrupt-state restoration for publication, rendering snapshots
  and input-response snapshots. Peripheral reads/writes/rendering stay outside
  the short critical sections.
- Callback registration, packed ten-byte state/command ABI, sacrificial LED and
  the existing non-propagating, frame-expiring Ripple visual.

These tests do **not** measure electrical current, real interrupt latency,
NeoPixel brightness/gamma fidelity, or physical I2C/RGB overlap. They do not fix
or replace Arduino-Pico's Wire ISR. Hardware chord safety and concurrent
I2C/RGB stress still require a fixture; no hardware or OBS access is performed.
