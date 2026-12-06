#!/usr/bin/env python3
"""Ask the deck what it is running, over raw winmm, with no app and no dependencies.

This is the outside view. When the configurator says the deck did not answer, run
this: it reports the MIDI ports Windows exposes, sends the SysEx request, decodes the
compact report the deck also sends as channel messages, and counts what came back.

    python scripts/probe-deck-midi.py            # listen 10 s, send one request
    python scripts/probe-deck-midi.py --quiet    # count only

Three answers are possible and they mean different things:

  short messages only   the deck is alive and talking; its SysEx is not surviving the
                        host's driver (this is the common one on Windows).
  long messages         a SysEx arrived; decode it against include/rebeldeck_identity.h.
  nothing at all        the deck is silent: diagnostics mode (a component switched off
                        compiles to pin 255, which boots self-test) or the cable.
"""

import argparse
import ctypes as C
import ctypes.wintypes as W
import time

winmm = C.WinDLL("winmm")

CALLBACK_FUNCTION = 0x00030000
MIM_DATA, MIM_ERROR, MIM_LONGDATA, MIM_LONGERROR = 0x3C3, 0x3C4, 0x3C8, 0x3C9

IDENTITY_REQUEST = bytes([0xF0, 0x7D, 0x52, 0x44, 0x01, 0xF7])
COMPACT_START = 0x3F
COMPACT_NIBBLE = 0x40
COMPACT_BYTES = 10

# Live telemetry (contract 2), same channel-message transport, different controls:
#   host -> deck  BF 3C 7F start/refresh      deck -> host  BF 3D 7F marker
#                                                        BF 41 <v> x15
TELEMETRY_START = 0x3C
TELEMETRY_MARKER = 0x3D
TELEMETRY_DATA = 0x41
TELEMETRY_BYTES = 15
TELEMETRY_REFRESH_S = 0.5

FLAG_NAMES = (
    (0x01, "slave-online"), (0x02, "self-test"), (0x04, "menu"),
    (0x08, "obs"), (0x10, "encoder"), (0x20, "screen-blanked"),
    (0x40, "lamp-test"),
)


def bits(value, count):
    return "".join("1" if value >> i & 1 else "0" for i in range(count - 1, -1, -1))


def decode_snapshot(values):
    seq, flags, buttons, k0, k1, k2, *rest = values
    faders = rest[0:6]
    encoder, leds, valid = rest[6], rest[7], rest[8]
    keypad = k0 | (k1 << 7) | (k2 << 14)
    active = ",".join(name for bit, name in FLAG_NAMES if flags & bit) or "none"
    return ("seq=%-3d buttons=%s keypad=%s faders=%s encoder=%+d leds=%s valid=%s flags=%s"
            % (seq, bits(buttons, 6), bits(keypad, 16), "/".join(str(v) for v in faders),
               encoder - 64, bits(leds, 6), bits(valid, 6), active))


class MIDIHDR(C.Structure):
    _fields_ = [
        ("lpData", C.c_char_p),
        ("dwBufferLength", W.DWORD),
        ("dwBytesRecorded", W.DWORD),
        ("dwUser", C.c_void_p),
        ("dwFlags", W.DWORD),
        ("lpNext", C.c_void_p),
        ("reserved", C.c_void_p),
    ]


class MIDIINCAPS(C.Structure):
    _fields_ = [
        ("wMid", W.WORD), ("wPid", W.WORD), ("vDriverVersion", W.UINT),
        ("szPname", W.WCHAR * 32), ("dwSupport", W.DWORD),
    ]


class MIDIOUTCAPS(C.Structure):
    _fields_ = [
        ("wMid", W.WORD), ("wPid", W.WORD), ("vDriverVersion", W.UINT),
        ("szPname", W.WCHAR * 32), ("wTechnology", W.WORD), ("wVoices", W.WORD),
        ("wNotes", W.WORD), ("wChannelMask", W.WORD), ("dwSupport", W.DWORD),
    ]


def port_names(get_count, get_caps, caps_type):
    names = []
    for index in range(get_count()):
        caps = caps_type()
        get_caps(index, C.byref(caps), C.sizeof(caps))
        names.append((index, caps.szPname))
    return names


def decode_compact(bytes10):
    major, minor, patch, contract, r0, r1, r2, r3, lo, hi = bytes10
    revision = r0 | (r1 << 8) | (r2 << 16) | (r3 << 24)
    flags = lo | (hi << 8)
    return ("firmware %d.%d.%d contract %d revision 0x%08X flags 0x%04X"
            % (major, minor, patch, contract, revision, flags))


class Probe:
    def __init__(self, quiet):
        self.quiet = quiet
        self.counts = {"short": 0, "long": 0, "error": 0}
        self.reports = []
        self.nibbles = []
        self.snapshots = []
        self.telemetry = None
        self.headers = []
        self.buffers = []
        self.started = time.time()

    def log(self, text):
        if not self.quiet:
            print("%5.2fs %s" % (time.time() - self.started, text), flush=True)

    def on_message(self, hmi, msg, instance, param1, param2):
        if msg == MIM_DATA:
            self.counts["short"] += 1
            status = param1 & 0xFF
            control = (param1 >> 8) & 0xFF
            value = (param1 >> 16) & 0xFF
            if status == 0xBF:
                if control == COMPACT_START:
                    self.nibbles = []
                elif control == COMPACT_NIBBLE:
                    self.nibbles.append(value & 0x0F)
                    if len(self.nibbles) == COMPACT_BYTES * 2:
                        pairs = [self.nibbles[i] << 4 | self.nibbles[i + 1]
                                 for i in range(0, len(self.nibbles), 2)]
                        text = decode_compact(pairs)
                        self.reports.append(pairs)
                        self.log("COMPACT " + text)
                        self.nibbles = []
                elif control == TELEMETRY_MARKER and value == 0x7F:
                    # A marker always starts a fresh buffer: one lost message costs
                    # one snapshot, never a shift into the wrong fields.
                    self.telemetry = []
                elif control == TELEMETRY_DATA and self.telemetry is not None:
                    self.telemetry.append(value & 0x7F)
                    if len(self.telemetry) == TELEMETRY_BYTES:
                        self.snapshots.append(self.telemetry)
                        if len(self.snapshots) == 1:
                            self.log("SNAPSHOT " + decode_snapshot(self.telemetry))
                        self.telemetry = None
            else:
                self.log("short   %02X %02X %02X" % (status, control, value))
        elif msg in (MIM_LONGDATA, MIM_LONGERROR):
            self.counts["long"] += 1
            header = C.cast(param1, C.POINTER(MIDIHDR)).contents
            data = C.string_at(header.lpData, header.dwBytesRecorded)
            label = "LONGERR" if msg == MIM_LONGERROR else "long    "
            self.log("%s %s" % (label, data.hex(" ").upper()))
            self.rearm(hmi)
        elif msg == MIM_ERROR:
            self.counts["error"] += 1
            self.log("error")

    def rearm(self, hmi):
        buffer = C.create_string_buffer(512)
        header = MIDIHDR()
        header.lpData = C.cast(buffer, C.c_char_p)
        header.dwBufferLength = 512
        self.buffers.append(buffer)
        self.headers.append(header)
        winmm.midiInPrepareHeader(hmi, C.byref(header), C.sizeof(header))
        winmm.midiInAddBuffer(hmi, C.byref(header), C.sizeof(header))


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--seconds", type=float, default=10.0, help="how long to listen")
    parser.add_argument("--no-request", action="store_true", help="listen only, send nothing")
    parser.add_argument("--quiet", action="store_true", help="counts only")
    parser.add_argument("--telemetry", action="store_true",
                        help="also ask for the live telemetry stream (contract 2) and decode it")
    args = parser.parse_args()

    inputs = port_names(winmm.midiInGetNumDevs, winmm.midiInGetDevCapsW, MIDIINCAPS)
    outputs = port_names(winmm.midiOutGetNumDevs, winmm.midiOutGetDevCapsW, MIDIOUTCAPS)
    print("inputs :", [name for _, name in inputs])
    print("outputs:", [name for _, name in outputs])

    deck_in = next((i for i, name in inputs if "rebell" in name.lower()), None)
    deck_out = next((i for i, name in outputs if "rebell" in name.lower()), None)
    if deck_in is None:
        print("RESULT no RebellDeck MIDI input; is the board connected and not in BOOTSEL?")
        return 1

    probe = Probe(args.quiet)
    callback = C.WINFUNCTYPE(None, W.HANDLE, W.UINT, C.c_void_p, C.c_void_p, C.c_void_p)(probe.on_message)
    hmi = W.HANDLE()
    if winmm.midiInOpen(C.byref(hmi), deck_in, callback, 0, CALLBACK_FUNCTION) != 0:
        print("RESULT midiInOpen failed")
        return 1
    probe.rearm(hmi)
    winmm.midiInStart(hmi)

    hmo = W.HANDLE()
    if not args.no_request and deck_out is not None and winmm.midiOutOpen(C.byref(hmo), deck_out, 0, 0, 0) == 0:
        request = C.create_string_buffer(IDENTITY_REQUEST, len(IDENTITY_REQUEST))
        header = MIDIHDR()
        header.lpData = C.cast(request, C.c_char_p)
        header.dwBufferLength = len(IDENTITY_REQUEST)
        winmm.midiOutPrepareHeader(hmo, C.byref(header), C.sizeof(header))
        winmm.midiOutLongMsg(hmo, C.byref(header), C.sizeof(header))
        probe.log("sent F0 7D 52 44 01 F7")

    if args.telemetry and deck_out is not None and hmo.value:
        # The stream is leased: refresh while we listen, and stop on the way out so
        # the deck is silent the moment this probe lets go of the port.
        deadline = time.time() + args.seconds
        while time.time() < deadline:
            winmm.midiOutShortMsg(hmo, 0x7F3CBF)  # BF 3C 7F
            time.sleep(min(TELEMETRY_REFRESH_S, max(0.0, deadline - time.time())))
        winmm.midiOutShortMsg(hmo, 0x003CBF)      # BF 3C 00
    else:
        time.sleep(args.seconds)
    winmm.midiInStop(hmi)
    winmm.midiInClose(hmi)
    if hmo.value:
        winmm.midiOutClose(hmo)

    print("counts:", probe.counts, "| compact reports:", len(probe.reports))
    if args.telemetry:
        rate = (len(probe.snapshots) / args.seconds) if args.seconds else 0.0
        print("telemetry: %d snapshots in %.1fs (%.1f/s)" % (len(probe.snapshots), args.seconds, rate))
        if probe.snapshots:
            print("first snapshot:", decode_snapshot(probe.snapshots[0]))
            print("last  snapshot:", decode_snapshot(probe.snapshots[-1]))
    if probe.snapshots:
        print("RESULT the deck answered with telemetry — contract 2 firmware is running")
    elif probe.counts["long"]:
        print("RESULT long messages arrived — decode them against include/rebeldeck_identity.h")
    elif probe.reports:
        print("RESULT the deck answers as channel messages; its SysEx is not surviving this host")
    elif probe.counts["short"] or probe.counts["error"]:
        print("RESULT traffic arrived but not this report — check for another program on the port")
    else:
        print("RESULT silence: diagnostics mode (a disabled component compiles to pin 255) or the cable")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
