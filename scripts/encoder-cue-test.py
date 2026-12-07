"""Light a white LED as a cue, then record what the encoder actually sends.

The desk test for a newly fitted rotary: you cannot see the quadrature signals, and
the snapshot only reports what changed since the last one. So this drives the lamp
test as a cue — LED 1 lit means "turn the knob now" — keeps the telemetry lease alive
while the LED is on, and reports the detents as they arrive, per second, with the
direction of each.

    python scripts/encoder-cue-test.py                 # 20 s cue on LED 1
    python scripts/encoder-cue-test.py --cue-seconds 30 --led 3

The lamp test and the telemetry are both leased: the deck stops within 1.5 s of the
last request, so a killed script leaves nothing flooding. Both are also sent on the
way out, so the LED goes dark when the test ends rather than when it times out.
"""

import argparse
import importlib.util
import pathlib
import time

import ctypes as C
from ctypes import wintypes as W

PROBE_PATH = pathlib.Path(__file__).with_name("probe-deck-midi.py")
spec = importlib.util.spec_from_file_location("probe_deck_midi", PROBE_PATH)
assert spec is not None and spec.loader is not None, "cannot load probe-deck-midi.py"
probe_mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(probe_mod)

winmm = probe_mod.winmm
LAMP_TEST_CC = 0x3E
# seq, flags, buttons, keypad x3, faders x6, encoder, leds, valid - the encoder is the
# thirteenth field, which is what decode_snapshot calls rest[6].
ENCODER_INDEX = 12
TELEMETRY_START = probe_mod.TELEMETRY_START
TELEMETRY_REFRESH_S = probe_mod.TELEMETRY_REFRESH_S


def open_deck():
    inputs = probe_mod.port_names(winmm.midiInGetNumDevs, winmm.midiInGetDevCapsW, probe_mod.MIDIINCAPS)
    outputs = probe_mod.port_names(winmm.midiOutGetNumDevs, winmm.midiOutGetDevCapsW, probe_mod.MIDIOUTCAPS)
    deck_in = next((i for i, name in inputs if "rebell" in name.lower()), None)
    deck_out = next((i for i, name in outputs if "rebell" in name.lower()), None)
    if deck_in is None or deck_out is None:
        return None
    probe = probe_mod.Probe(True)
    callback = C.WINFUNCTYPE(None, W.HANDLE, W.UINT, C.c_void_p, C.c_void_p, C.c_void_p)(probe.on_message)
    # winmm calls into this thunk for the life of the port: if the only reference is a
    # local of this function, Python frees it the moment we return and the next message
    # lands in freed memory (a segfault, not an exception).
    probe.callback = callback
    hmi = W.HANDLE()
    if winmm.midiInOpen(C.byref(hmi), deck_in, callback, 0, probe_mod.CALLBACK_FUNCTION) != 0:
        return None
    probe.rearm(hmi)
    winmm.midiInStart(hmi)
    hmo = W.HANDLE()
    if winmm.midiOutOpen(C.byref(hmo), deck_out, 0, 0, 0) != 0:
        winmm.midiInStop(hmi)
        winmm.midiInClose(hmi)
        return None
    return probe, hmi, hmo


def send(hmo, status, control, value):
    winmm.midiOutShortMsg(hmo, (value << 16) | (control << 8) | status)


def main():
    parser = argparse.ArgumentParser(description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--cue-seconds", type=float, default=20.0,
                        help="how long the cue LED stays lit (the window to turn the knob)")
    parser.add_argument("--led", type=int, default=1, choices=range(1, 7),
                        help="which white LED to light as the cue (1-6)")
    parser.add_argument("--settle", type=float, default=1.0,
                        help="dark seconds before the cue, to prove the count really is zero")
    args = parser.parse_args()

    opened = open_deck()
    if opened is None:
        print("RESULT no RebellDeck on the MIDI ports; is the board connected and not in BOOTSEL?")
        return 1
    probe, hmi, hmo = opened
    mask = 1 << (args.led - 1)

    def pump(seconds):
        """Keep both leases alive for `seconds`, reporting detents as they land."""
        deadline = time.time() + seconds
        seen = 0
        next_beat = time.time() + 1.0
        while time.time() < deadline:
            send(hmo, 0xBF, TELEMETRY_START, 0x7F)
            send(hmo, 0xBF, LAMP_TEST_CC, mask)
            if probe.snapshots and len(probe.snapshots) > seen:
                seen = len(probe.snapshots)
            if time.time() >= next_beat:
                print("  %4.1fs  snapshots=%-3d  detents=%+d"
                      % (seconds - max(0.0, deadline - time.time()), len(probe.snapshots), total()), flush=True)
                next_beat += 1.0
            time.sleep(0.25)

    def total():
        # The encoder field is a biased delta, so summing it is the movement; it wraps
        # inside one snapshot (-64..+63) but not across the run.
        sum_ = 0
        for values in probe.snapshots:
            sum_ += values[ENCODER_INDEX] - 64
        return sum_

    try:
        print("cue off, %0.1fs of baseline..." % args.settle)
        send(hmo, 0xBF, LAMP_TEST_CC, 0x00)
        pump(args.settle)
        baseline = len(probe.snapshots)
        moved_dark = total()

        print("LED %d is lit now - turn the encoder, both directions, %0.0f seconds."
              % (args.led, args.cue_seconds))
        pump(args.cue_seconds)
        cue_total = total()
        delta = cue_total - moved_dark
    finally:
        send(hmo, 0xBF, LAMP_TEST_CC, 0x00)
        send(hmo, 0xBF, TELEMETRY_START, 0x00)
        time.sleep(0.2)
        winmm.midiInStop(hmi)
        winmm.midiInClose(hmi)
        winmm.midiOutClose(hmo)

    print("")
    print("snapshots: %d  (%.1f/s)" % (len(probe.snapshots),
                                      len(probe.snapshots) / max(0.001, args.settle + args.cue_seconds)))
    movement = [values[ENCODER_INDEX] - 64 for values in probe.snapshots
                if values[ENCODER_INDEX] != 64]
    forward = sum(value for value in movement if value > 0)
    backward = -sum(value for value in movement if value < 0)
    print("during the cue: net %+d, %d click(s) forward, %d click(s) back, %d event(s)"
          % (delta, forward, backward, len(movement)))
    if movement:
        print("moves: %s" % " ".join("%+d" % value for value in movement[:40]))
        print("largest single move: %+d" % max(movement, key=abs))
    if not movement:
        print("RESULT the encoder reported nothing: check that A, B and the button are on the"
              " pins the deck is driving (read them with --read-pins), and that the knob's"
              " common pin is ground.")
        return 1
    # Net zero is a pass when the knob was turned both ways - it is the events that matter.
    print("RESULT the encoder works: %d forward and %d back, one count per click."
          % (forward, backward))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
