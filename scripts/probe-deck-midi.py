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

# Pin write (0x10) and its acknowledgement (0x11). The payload is five 7-bit bytes of
# config revision, the 46-byte pin table with 255 sent as 0x7F, then an XOR checksum.
PIN_WRITE = 0x10
PIN_ACK = 0x11
PIN_ACK_CC = 0x42
PIN_START_CC = 0x43
PIN_DATA_CC = 0x44
PIN_READ_CC = 0x45
PIN_TABLE_BYTE_CC = 0x46

PIN_FIELD_NAMES = (
    ["displayCs", "displayDc", "displayRst", "displaySck", "displayMosi", "displayBl", "displayRotation"]
    + ["encoderA", "encoderB", "encoderButton"]
    + ["masterFader%d" % i for i in range(3)]
    + ["masterLed%d" % i for i in range(6)]
    + ["masterWs2812"]
    + ["slaveFader%d" % i for i in range(3)]
    + ["slaveButton%d" % i for i in range(6)]
    + ["slaveLed%d" % i for i in range(6)]
    + ["slaveWs2812"]
    + ["keypadRow%d" % i for i in range(4)]
    + ["keypadCol%d" % i for i in range(4)]
    + ["i2cSda", "i2cScl"]
)


def decode_pin_payload(payload):
    """Revision, pins and checksum out of the 52 bytes the deck sends back."""
    if len(payload) != 52:
        return None
    checksum = 0
    for byte in payload[:-1]:
        checksum ^= byte & 0x7F
    if (checksum & 0x7F) != (payload[-1] & 0x7F):
        return None
    revision = (payload[0] | (payload[1] << 7) | (payload[2] << 14)
                | (payload[3] << 21) | ((payload[4] & 0x0F) << 28))
    table = [255 if byte == 0x7F else byte for byte in payload[5:51]]
    return revision, table
PIN_ACK_MEANING = {0: "accepted", 1: "refused: bad length", 2: "refused: bad checksum",
                   3: "refused: bad pin", 4: "refused: wrong config revision",
                   5: "refused: could not save"}
COMPACT_START = 0x3F
COMPACT_NIBBLE = 0x40
COMPACT_BYTES = 10

def pin_write_payload(revision, pins=None):
    """Revision, pins and checksum: five 7-bit bytes, 46 pins, one checksum."""
    table = bytes(pins) if pins is not None else bytes([0x7F] * 46)
    assert len(table) == 46, "the table is 46 pins"
    payload = bytes([revision & 0x7F, (revision >> 7) & 0x7F, (revision >> 14) & 0x7F,
                     (revision >> 21) & 0x7F, (revision >> 28) & 0x0F]) + bytes(
        pin if pin != 255 else 0x7F for pin in table)
    checksum = 0
    for byte in payload:
        checksum ^= byte & 0x7F
    return payload + bytes([checksum & 0x7F])


def pin_write_controls(revision, pins=None):
    """The same payload as channel messages - the transport that works on Windows.

    A host-to-device SysEx is not delivered reliably here: the deck answered neither an
    identity request nor a pin write sent as one. Control changes arrive every time.
    """
    payload = pin_write_payload(revision, pins)
    messages = [[0xBF, PIN_START_CC, 0x7F]]
    messages += [[0xBF, PIN_DATA_CC, byte & 0x7F] for byte in payload]
    messages.append([0xBF, PIN_START_CC, 0x00])
    return messages


def pin_write_frame(revision, pins=None):
    """A pin write frame. `pins` defaults to all-unassigned, which is only ever sent
    with a revision the deck cannot accept, so nothing is repointed by a self-test."""
    table = bytes(pins) if pins is not None else bytes([0x7F] * 46)
    assert len(table) == 46, "the table is 46 pins"
    payload = bytes([revision & 0x7F, (revision >> 7) & 0x7F, (revision >> 14) & 0x7F,
                     (revision >> 21) & 0x7F, (revision >> 28) & 0x0F]) + table
    checksum = 0
    for byte in payload:
        checksum ^= byte & 0x7F
    return bytes([0xF0, 0x7D, 0x52, 0x44, PIN_WRITE]) + payload + bytes([checksum & 0x7F, 0xF7])

# Live telemetry (contract 2), same channel-message transport, different controls:
#   host -> deck  BF 3C 7F start/refresh      deck -> host  BF 3D 7F marker
#                                                        BF 41 <v> x15
SETTINGS_START_CC = 0x60
SETTINGS_DATA_CC = 0x61
SETTINGS_READ_CC = 0x62
SETTINGS_BYTE_CC = 0x63
SETTINGS_BYTES = 8
SETTINGS_FIELDS = ("midiChannel", "startupView", "displayPercent", "rgbPercent",
                   "powerPercent", "rgbMode", "effectSpeed", "checksum")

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
        self.longs = []
        self.acks = []
        self.pin_table = None
        self.settings = None
        self._settings_bytes = None
        self.pin_revision = None
        self._pin_bytes = None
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
                elif control == PIN_ACK_CC:
                    # The acknowledgement arrives three times, because one CC can be lost
                    # and the host has no way to ask again.
                    self.acks.append(value)
                    self.log("PIN-ACK " + PIN_ACK_MEANING.get(value, "unknown status %d" % value))
                elif control == PIN_READ_CC and value == 0x7F:
                    # The marker restarts the buffer: one lost message costs one table
                    # rather than shifting every pin after it.
                    self._pin_bytes = []
                elif control == PIN_TABLE_BYTE_CC and self._pin_bytes is not None:
                    self._pin_bytes.append(value & 0x7F)
                    if len(self._pin_bytes) == 52:
                        decoded = decode_pin_payload(self._pin_bytes)
                        self._pin_bytes = None
                        if decoded:
                            self.pin_revision, self.pin_table = decoded
                            self.log("PIN-TABLE revision 0x%08X" % self.pin_revision)
                elif control == SETTINGS_READ_CC and value == 0x7F:
                    # The marker restarts the buffer, exactly like the pin table.
                    self._settings_bytes = []
                elif control == SETTINGS_BYTE_CC and self._settings_bytes is not None:
                    self._settings_bytes.append(value & 0x7F)
                    if len(self._settings_bytes) == SETTINGS_BYTES:
                        self.settings = list(self._settings_bytes)
                        self._settings_bytes = None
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
            self.longs.append(data)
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
    parser.add_argument("--pin-write-selftest", action="store_true",
                        help="send a pin write with a revision the deck must refuse, and report the ack")
    parser.add_argument("--pin-write-revision", default="0x0123456",
                        help="the revision to put in the self-test frame (hex)")
    parser.add_argument("--pin-write-bad-pin", action="store_true",
                        help="also put GP30 in the table, so a correct revision must be refused as a bad pin")
    parser.add_argument("--settings-set", default=None,
                        help="write settings: channel,view,display%%,led%%,power%%,mode,speed")
    parser.add_argument("--read-settings", action="store_true",
                        help="ask the deck for its preset settings (MIDI channel, brightness, mode, speed)")
    parser.add_argument("--read-pins", action="store_true",
                        help="ask the deck which pins it is driving, and print them")
    parser.add_argument("--pin-write-table", default=None,
                        help="46 comma-separated pins to send instead of the all-unassigned self-test table")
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

    if args.pin_write_selftest and deck_out is not None and hmo.value:
        # A revision the deck cannot hold, so the only possible answer is a refusal:
        # the point is to prove framing, checksum, decode and the ack survive a real
        # USB MIDI port, without touching a single pin.
        # Channel messages, paced: 54 short messages on a real port is well within
        # what the deck handles, and a burst can overrun its USB input ring.
        pins = [0x7F] * 46
        if args.pin_write_table:
            pins = [int(value, 0) for value in args.pin_write_table.replace(" ", "").split(",")]
            assert len(pins) == 46, "the table is 46 pins"
        if args.pin_write_bad_pin:
            pins[0] = 30  # not a pin on this chip: refused as a bad pin, never stored
        messages = pin_write_controls(int(args.pin_write_revision, 16), pins)
        for status, control, value in messages:
            winmm.midiOutShortMsg(hmo, (value << 16) | (control << 8) | status)
            time.sleep(0.003)
        probe.log("sent pin write as %d control messages (start %02X %02X %02X, end %02X %02X %02X)"
                  % (len(messages), *messages[0], *messages[-1]))

    if args.settings_set and deck_out is not None and hmo.value:
        values = [int(part, 0) for part in args.settings_set.replace(" ", "").split(",")]
        assert len(values) == 7, "settings are channel,view,display,leds,power,mode,speed"
        payload = values + [0]
        checksum_value = 0
        for byte in payload[:7]:
            checksum_value ^= byte & 0x7F
        payload[7] = checksum_value & 0x7F
        winmm.midiOutShortMsg(hmo, (0x7F << 16) | (SETTINGS_START_CC << 8) | 0xBF)
        for byte in payload:
            winmm.midiOutShortMsg(hmo, ((byte & 0x7F) << 16) | (SETTINGS_DATA_CC << 8) | 0xBF)
            time.sleep(0.003)
        winmm.midiOutShortMsg(hmo, (0x00 << 16) | (SETTINGS_START_CC << 8) | 0xBF)
        probe.log("sent settings %s" % payload[:7])

    if args.read_settings and deck_out is not None and hmo.value:
        winmm.midiOutShortMsg(hmo, (0x7F << 16) | (SETTINGS_READ_CC << 8) | 0xBF)
        probe.log("asked for the settings (BF %02X 7F)" % SETTINGS_READ_CC)

    if args.read_pins and deck_out is not None and hmo.value:
        winmm.midiOutShortMsg(hmo, (0x7F << 16) | (PIN_READ_CC << 8) | 0xBF)
        probe.log("asked for the pin table (BF %02X 7F)" % PIN_READ_CC)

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

    if args.read_pins:
        if probe.pin_table is None:
            print("pin table: no answer (firmware older than beta.18?)")
        else:
            print("pin table (revision 0x%08X):" % probe.pin_revision)
            for name, pin in zip(PIN_FIELD_NAMES, probe.pin_table):
                if pin != 255:
                    print("  %-14s GP%d" % (name, pin))
    if args.read_settings:
        if probe.settings is None:
            print("settings: no answer (firmware older than beta.27?)")
        else:
            print("settings:")
            for name, value in zip(SETTINGS_FIELDS, probe.settings):
                print("  %-16s %d" % (name, value))
    if args.pin_write_selftest:
        if probe.acks:
            print("pin-write selftest: the deck answered %s" %
                  PIN_ACK_MEANING.get(probe.acks[0], "status %d" % probe.acks[0]))
        elif any(PIN_ACK in data for data in probe.longs):
            print("pin-write selftest: answered by SysEx only")
        else:
            print("pin-write selftest: no answer reached the host (firmware older than beta.11?)")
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
