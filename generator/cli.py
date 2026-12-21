#!/usr/bin/env python3
"""
RebellDeck Firmware Generator CLI

Validates a hardware layout JSON against the schema and generates
PlatformIO-compatible C++ firmware configuration headers.
Supports 4 MCU architectures: single_pico, dual_pico, single_pico2, dual_pico2
with per-board component configuration (expanders removed).
"""

import argparse
import json
import sys
import zlib
from pathlib import Path

try:
    import jsonschema
except ImportError:
    print("Error: jsonschema not installed. Run: pip install jsonschema", file=sys.stderr)
    sys.exit(1)

SCHEMA_PATH = Path(__file__).resolve().parents[1] / "schema" / "rebelldeck.schema.json"

# Bump together with the firmware's include/rebeldeck_contract.h and
# capabilities.json. A mismatch fails the firmware build on purpose.
CONTRACT_VERSION = 2

NEOPIXEL_ORDER_MACROS = {
    "GRB": "NEO_GRB",
    "RGB": "NEO_RGB",
    "BRG": "NEO_BRG",
    "BGR": "NEO_BGR",
}


def load_schema() -> dict:
    with open(SCHEMA_PATH, "r", encoding="utf-8") as f:
        return json.load(f)


def validate_config(config_path: Path, schema: dict) -> dict:
    """Load and validate a config. A config_path of '-' reads JSON from stdin,
    which is how the Electron app passes the live wizard state to the generator."""
    if str(config_path) == "-":
        import sys as _sys
        raw = _sys.stdin.read()
        if not raw.strip():
            print("Error: --config - given but stdin was empty", file=sys.stderr)
            sys.exit(1)
        try:
            config = json.loads(raw)
        except json.JSONDecodeError as e:
            print(f"Error: invalid JSON on stdin: {e}", file=sys.stderr)
            sys.exit(1)
        label = "<stdin>"
    else:
        with open(config_path, "r", encoding="utf-8") as f:
            config = json.load(f)
        label = str(config_path)

    try:
        jsonschema.validate(instance=config, schema=schema)
    except jsonschema.ValidationError as e:
        print(f"Validation error in {label}: {e.message}", file=sys.stderr)
        sys.exit(1)

    problems = check_pin_capabilities(config)
    if problems:
        print(f"Validation error in {label}: {problems[0]}", file=sys.stderr)
        for extra in problems[1:4]:
            print(f"  also: {extra}", file=sys.stderr)
        sys.exit(1)

    print(f"Configuration validated: {label}")
    return config


# Pin facts the schema cannot express. GP23-25 are not on the Pico header (GP25 is
# the onboard LED on some boards), so they cannot drive anything. Only GP26-29
# reach the ADC, so a fader anywhere else reads nothing at all — which is the
# failure that shipped a faderless image once. GP29 is shared with the VSYS divider
# on a Pico, and the Pico 2 builds do use it as a fourth fader.
UNAVAILABLE_PINS = {23, 24, 25}
ADC_PINS = {26, 27, 28, 29}
COMPONENTS = ("display", "encoder", "faders", "leds", "ws2812", "keypad", "buttons")


def _component_pins(component: dict):
    for key, value in component.items():
        if key in ("pins", "row_pins", "col_pins") and isinstance(value, list):
            for pin in value:
                yield pin
        elif key == "pins" and isinstance(value, dict):
            for pin in value.values():
                yield pin
        elif key == "pin" and isinstance(value, int):
            yield value
        elif key.endswith("_pin") and isinstance(value, int):
            yield value


def check_pin_capabilities(config: dict) -> list:
    """Problems the schema allows and the silicon does not."""
    problems = []

    for board in ("master", "slave"):
        section = config.get(board) or {}
        for name in COMPONENTS:
            component = section.get(name) or {}
            if not component.get("enabled", False):
                continue
            for pin in _component_pins(component):
                if not isinstance(pin, int) or pin < 0 or pin == 255:
                    continue
                if pin in UNAVAILABLE_PINS:
                    problems.append(f"{board}.{name}: GP{pin} is not available on the board")
                elif name == "faders" and pin not in ADC_PINS:
                    problems.append(
                        f"{board}.faders: GP{pin} has no ADC — faders can only be read on GP26 to GP29"
                    )

    i2c = config.get("i2c") or {}
    for key in ("sda_gpio", "scl_gpio"):
        pin = i2c.get(key)
        if isinstance(pin, int) and pin in UNAVAILABLE_PINS:
            problems.append(f"i2c.{key}: GP{pin} is not available on the board")

    return problems


def generate_cpp_config(config: dict, out_dir: Path) -> None:
    """Generate C++ configuration headers from validated layout config."""

    out_dir.mkdir(parents=True, exist_ok=True)

    architecture = config["architecture"]
    is_dual = architecture in ("dual_pico", "dual_pico2")
    board_count = 2 if is_dual else 1

    # Generate common config (I2C, MIDI, features)
    common_header = generate_common_header(config)
    (out_dir / "rebeldeck_common_config.h").write_text(common_header, encoding="utf-8")

    # Generate board-specific configs (master = board 0, slave = board 1)
    master_header = generate_board_header(config, 0, config["master"])
    (out_dir / "rebeldeck_board0_config.h").write_text(master_header, encoding="utf-8")

    # Board 1 header is always emitted: the firmware includes it unconditionally,
    # so single-board architectures get a stub with sentinel (255) pin values.
    slave_config = config.get("slave") or config["master"]
    slave_header = generate_board_header(config, 1, slave_config)
    (out_dir / "rebeldeck_board1_config.h").write_text(slave_header, encoding="utf-8")

    # Generate control-specific configs (per control type)
    controls_header = generate_controls_header(config)
    (out_dir / "rebeldeck_controls_config.h").write_text(controls_header, encoding="utf-8")

    # OBS header is always emitted (the firmware includes it unconditionally)
    obs_header = generate_obs_header(config)
    (out_dir / "rebeldeck_obs_config.h").write_text(obs_header, encoding="utf-8")

    print(f"Generated C++ headers in {out_dir}")


def neopixel_order_macro(config: dict) -> str:
    """Colour order of the addressable chain, taken from whichever board drives it."""
    slave = config.get("slave") or {}
    master = config.get("master") or {}
    order = (slave.get("ws2812") or {}).get("pixel_order") if slave.get("ws2812", {}).get("enabled") else None
    if not order:
        order = (master.get("ws2812") or {}).get("pixel_order", "GRB")
    return NEOPIXEL_ORDER_MACROS.get(order, "NEO_GRB")


def _mapping(config: dict, group: str, field: str, default):
    maps = (config.get("midi", {}) or {}).get("mappings", {}) or {}
    return (maps.get(group, {}) or {}).get(field, default)


def midi_type_enum(value: str) -> int:
    return {"note": 0, "cc": 1, "relative_cc": 2, "absolute_cc": 3, "pitch_bend": 4, "nrpn": 5}.get(value, 0)


def _board_pin_values(config: dict, board_idx: int) -> dict:
    """Board pins exactly as the generated header will define them.

    Mirrors the emitter's rules - a disabled component is pin 255, pads are 255 -
    because this feeds the revision, and a revision that disagrees with the header is
    worse than no revision at all.
    """
    arch = str(config.get("architecture", "dual_pico"))
    present = arch.startswith("dual") or board_idx == 0
    board = config.get("master" if board_idx == 0 else "slave", {}) or {}

    disp = board.get("display", {}) or {}
    disp_on = present and disp.get("enabled", False)
    dpins = disp.get("pins", {}) or {}
    display = [dpins.get(k, 255) if disp_on else 255 for k in ("cs", "dc", "rst", "sck", "mosi", "blk")]
    rotation = disp.get("rotation", 0) if disp_on else 0

    enc = board.get("encoder", {}) or {}
    enc_on = present and enc.get("enabled", False)
    encoder = [enc.get(k, 255) if enc_on else 255 for k in ("pin_a", "pin_b", "pin_btn")]

    fad = board.get("faders", {}) or {}
    fad_on = present and fad.get("enabled", False)
    faders = (_pad_pins(fad.get("pins", []), 3) if fad_on else _pad_pins([], 3))

    leds = board.get("leds", {}) or {}
    led_on = present and leds.get("enabled", False)
    led_pins = (_pad_pins(leds.get("pins", []), 6) if led_on else _pad_pins([], 6))

    buttons = board.get("buttons", {}) or {}
    btn_on = present and buttons.get("enabled", False)
    btn_pins = (_pad_pins(buttons.get("pins", []), 6) if btn_on else _pad_pins([], 6))

    keypad = board.get("keypad", {}) or {}
    kp_on = present and keypad.get("enabled", False)
    rows = (_pad_pins(keypad.get("row_pins", []), 4) if kp_on else _pad_pins([], 4))
    cols = (_pad_pins(keypad.get("col_pins", []), 4) if kp_on else _pad_pins([], 4))

    ws = board.get("ws2812", {}) or {}
    ws_on = present and ws.get("enabled", False)
    return {
        "display": display,
        "rotation": rotation,
        "encoder": encoder,
        "faders": faders[:3],
        "leds": led_pins[:6],
        "buttons": btn_pins[:6],
        "keypad_rows": rows[:4],
        "keypad_cols": cols[:4],
        "ws2812": ws.get("pin", 255) if ws_on else 255,
    }


def pin_table(config: dict) -> list:
    """The 46-byte pin table the firmware seeds, in PinTable order."""
    p0 = _board_pin_values(config, 0)
    p1 = _board_pin_values(config, 1)
    i2c = config.get("i2c", {}) or {}
    # struct PinTable order in firmware/src/rebeldeck_types.h, field for field. A
    # different order is a table the deck refuses as a bad pin.
    return (
        p0["display"] + [p0["rotation"]] + p0["encoder"]
        + p0["faders"] + p0["leds"] + [p0["ws2812"]]
        + p1["faders"] + p1["buttons"] + p1["leds"] + [p1["ws2812"]]
        + p1["keypad_rows"] + p1["keypad_cols"]
        + [i2c.get("sda_gpio", 255), i2c.get("scl_gpio", 255)]
    )


def config_revision(config: dict) -> int:
    """CRC-32 of every generated value the firmware seeds presets from.

    The firmware compares this against the revision stored in EEPROM and
    re-applies the MIDI mappings when it changes, so a reflash takes effect
    without a factory reset.
    """
    midi = config.get("midi", {}) or {}
    parts = [
        str(midi.get("channel_base", 0)),
        str(midi.get("vendor_id", 0)),
        str(midi.get("product_id", 0)),
        str(midi.get("usb_product_name", "")),
        str(config.get("architecture", "")),
    ]
    for group in ("encoder", "master_faders", "slave_faders", "slave_buttons", "slave_keypad"):
        parts.append(
            group + ":" + ",".join(
                f"{field}={_mapping(config, group, field, '')}"
                for field in ("type", "channel", "cc", "acceleration", "base_cc", "base_note", "invert")
            )
        )
    # The keypad's per-key notes and LED map are seeded into presets, so a change
    # to either has to bump the revision or a reflash would leave the old maps in
    # EEPROM.
    parts.append("keypad_notes:" + ",".join(str(note) for note in keypad_note_map(config)))
    parts.append("keypad_leds:" + ",".join(str(pixel) for pixel in keypad_led_map(config)))
    # Hold-to-activate delays on the keypad change what the deck sends, so a change has to
    # bump the revision. Appended only when one is set (like fader_invert below): an
    # all-zero part would change the revision of every existing configuration.
    keypad_hold = keypad_hold_seconds(config)
    if any(keypad_hold):
        parts.append("keypad_hold:" + ",".join(str(seconds) for seconds in keypad_hold))
    # Action-colour blink times (slave.keypad.blink_seconds) change what the keypad shows,
    # so they are part of the revision too - appended only when one is set.
    keypad_blink = keypad_blink_seconds(config)
    if any(keypad_blink):
        parts.append("keypad_blink:" + ",".join(_fmt_blink(seconds) for seconds in keypad_blink))
    # The pin table is seeded into EEPROM the same way the MIDI maps are, so it has to
    # be part of the revision: without it, reflashing a board with rewired pins left the
    # old table in place and the firmware kept driving pins that no longer existed.
    parts.append("pins:" + ",".join(str(pin) for pin in pin_table(config)))
    # Inverting a fader changes what every preset reads from it, and the app has to agree
    # with the deck about the value it expects the board to report.
    invert_parts = []
    for board in ("master", "slave"):
        faders = (config.get(board, {}) or {}).get("faders", {}) or {}
        values = faders.get("invert", []) if faders.get("enabled", False) else []
        count = max(int(faders.get("count", 0) or 0), 3) if faders.get("enabled", False) else 3
        invert_parts.append(",".join("1" if (i < len(values) and values[i]) else "0" for i in range(count)))
    # Only when something is actually inverted: appending an all-zero part would change
    # the revision of every existing configuration and force a needless re-seed.
    if any("1" in part for part in invert_parts):
        parts.append("fader_invert:" + "|".join(invert_parts))
    return zlib.crc32("|".join(parts).encode("utf-8")) & 0xFFFFFFFF


# Default key -> WS2812 pixel map for the 4x4 keypad: serpentine, because the PCB
# traces run left to right, then right to left. Pixel 0 is the sacrificial
# booster and is never addressable, so it never appears here.
KEYPAD_LED_DEFAULT = [1, 2, 3, 4, 8, 7, 6, 5, 9, 10, 11, 12, 16, 15, 14, 13]


MAX_KEYPAD_LABEL = 11


def keypad_labels(config: dict) -> list:
    """Short names shown on the deck's keypad map: slave.keypad.labels, blank by default."""
    keypad = (config.get("slave") or {}).get("keypad") or {}
    explicit = keypad.get("labels") or []
    labels = []
    for index in range(16):
        text = str(explicit[index]) if index < len(explicit) else ""
        labels.append(text.strip()[:MAX_KEYPAD_LABEL])
    return labels


def keypad_note_map(config: dict, count: int = 16) -> list:
    """Per-key MIDI notes: slave.keypad.key_notes, else base_note + index."""
    base = int(_mapping(config, "slave_keypad", "base_note", 36) or 36)
    keypad = (config.get("slave") or {}).get("keypad") or {}
    explicit = keypad.get("key_notes") or []
    notes = []
    for index in range(count):
        value = explicit[index] if index < len(explicit) else None
        note = int(value) if isinstance(value, int) and 0 <= value <= 127 else base + index
        notes.append(max(0, min(127, note)))
    return notes


MAX_HOLD_SECONDS = 5


def _hold_seconds(values, count: int) -> list:
    """Per-key hold-to-activate delay in whole seconds (0..5); missing entries are 0."""
    out = []
    for index in range(count):
        raw = values[index] if isinstance(values, list) and index < len(values) else 0
        try:
            seconds = int(raw)
        except (TypeError, ValueError):
            seconds = 0
        out.append(min(MAX_HOLD_SECONDS, max(0, seconds)))
    return out


def keypad_hold_seconds(config: dict, count: int = 16) -> list:
    """Per-key hold-to-activate delay: slave.keypad.hold_seconds, whole seconds 0..5."""
    keypad = (config.get("slave") or {}).get("keypad") or {}
    return _hold_seconds(keypad.get("hold_seconds") or [], count)


def _blink_seconds(values, count: int = 16) -> list:
    """Per-key action-colour blink time in seconds: 0, 0.5 or 1; missing entries are 0.
    Values between the steps snap to the nearest one (boundaries at 0.25 and 0.75)."""
    out = []
    for index in range(count):
        raw = values[index] if isinstance(values, list) and index < len(values) else 0
        try:
            seconds = float(raw)
        except (TypeError, ValueError):
            seconds = 0.0
        if seconds >= 0.75:
            out.append(1.0)
        elif seconds >= 0.25:
            out.append(0.5)
        else:
            out.append(0.0)
    return out


def keypad_blink_seconds(config: dict, count: int = 16) -> list:
    """Per-key action-colour blink time: slave.keypad.blink_seconds (0, 0.5, 1)."""
    keypad = (config.get("slave") or {}).get("keypad") or {}
    return _blink_seconds(keypad.get("blink_seconds") or [], count)


def _fmt_blink(seconds: float) -> str:
    """The text both sides use for a blink value: '0', '0.5' or '1'."""
    return "%g" % seconds


def keypad_led_map(config: dict, count: int = 16) -> list:
    """Key -> WS2812 pixel. Zero means that key lights nothing."""
    keypad = (config.get("slave") or {}).get("keypad") or {}
    explicit = keypad.get("led_map") or []
    mapping = []
    for index in range(count):
        value = explicit[index] if index < len(explicit) else None
        if isinstance(value, int) and value >= 0:
            mapping.append(int(value))
        else:
            mapping.append(KEYPAD_LED_DEFAULT[index] if index < len(KEYPAD_LED_DEFAULT) else 0)
    return mapping


def resolve_preset_names(config: dict) -> list:
    """Four names, each at most 11 characters plus a terminator."""
    names = (config.get("presets") or {}).get("names") or []
    names = [str(n)[:11] for n in names][:4]
    while len(names) < 4:
        names.append(f"Preset {len(names) + 1}")
    return names


def c_string(value: str) -> str:
    return value.replace("\\", "\\\\").replace('"', '\\"')


def generate_common_header(config: dict) -> str:
    i2c = config["i2c"]
    midi = config["midi"]
    features = config.get("features", {})
    pullup_global = config.get("pullup_global", {"enabled": True, "voltage": "3V3"})

    lines = [
        "// Auto-generated by RebellDeck Firmware Generator",
        "// DO NOT EDIT - changes will be overwritten on next generation",
        "",
        "#pragma once",
        "",
        "#include <cstdint>",
        "",
        "// ==== Configurator Contract ====",
        f"// Must match include/rebeldeck_contract.h and capabilities.json in the firmware.",
        f"#define REBELDECK_CONTRACT_VERSION {CONTRACT_VERSION}",
        f"constexpr uint16_t kContractVersion = {CONTRACT_VERSION};",
        "",
        "// Revision of the settings below. The firmware compares it with the value",
        "// stored in EEPROM and re-applies the MIDI mappings when it changes.",
        f"#define REBELDECK_CONFIG_REVISION 0x{config_revision(config):08X}UL",
        f"constexpr uint32_t kConfigRevision = 0x{config_revision(config):08X}UL;",
        "",
        "// WS2812 chain colour order (consumed by the slave's Adafruit_NeoPixel)",
        f"#define REBELDECK_NEOPIXEL_ORDER {neopixel_order_macro(config)}",
        "",
        "// ==== Common Configuration (All Boards) ====",
        "",
        f"// Architecture: {config['architecture']}",
        f"// Board Count: {2 if config['architecture'].startswith('dual') else 1}",
        "",
        "// I2C Bus",
        f"constexpr uint8_t kI2cAddress = 0x{i2c['address']:02X};",
        f"constexpr uint32_t kI2cFrequency = {i2c['frequency_khz']}000UL;",
        f"constexpr uint8_t kI2cSdaPin = {i2c['sda_gpio']};",
        f"constexpr uint8_t kI2cSclPin = {i2c['scl_gpio']};",
        "",
        "// MIDI / USB",
        f'constexpr char kMidiProductName[] = "{midi["usb_product_name"]}";',
        "",
        "// The fader's response is the fader's own: the deck reports its position and shapes",
        "// nothing, so there is no curve constant to emit. (A legacy 'curve' key is still",
        "// accepted in the configuration so older files load.)",
        "// Preset names shown on the display. Configuration, not user state: they",
        "// live in the generated header so a reflash updates them without touching",
        "// the preset EEPROM image.",
        "constexpr char kPresetNames[4][12] = {",
        *[f'    "{c_string(name)}",' for name in resolve_preset_names(config)],
        "};",
        f"constexpr uint16_t kMidiVendorId = 0x{midi['vendor_id']:04X};",
        f"constexpr uint16_t kMidiProductId = 0x{midi['product_id']:04X};",
        f"constexpr uint8_t kMidiChannelBase = {midi['channel_base']};",
        f'constexpr char kMidiDeviceName[] = "{midi.get("device_name", "RebellDeck")}";',
        "",
        "// Feature Flags (only what this firmware implements; layers/macros/SysEx/NRPN/BLE/WiFi/motor were removed)",
        f"constexpr bool kFeatureMidiOutput = {str(features.get('midi_output', True)).lower()};",
        f"constexpr bool kFeatureMidiInput = {str(features.get('midi_input', False)).lower()};",
        f"constexpr bool kFeatureObsIntegration = {str(features.get('obs_integration', True)).lower()};",
        f"constexpr bool kFeatureDisplayMenu = {str(features.get('display_menu_system', True)).lower()};",
        f"constexpr bool kFeatureEncoderNav = {str(features.get('encoder_navigation', True)).lower()};",
        f"constexpr bool kFeatureLedFeedback = {str(features.get('led_feedback', True)).lower()};",
        f"constexpr bool kFeatureEepromPersist = {str(features.get('eeprom_persistence', True)).lower()};",
        f"constexpr bool kFeatureBootAnim = {str(features.get('boot_animation', True)).lower()};",
        f"constexpr bool kFeatureIdleScreensaver = {str(features.get('idle_screensaver', True)).lower()};",
        "",
        "// Global Pull-up Resistor Settings",
        f"constexpr bool kPullupGlobalEnabled = {str(pullup_global.get('enabled', True)).lower()};",
        f"constexpr bool kPullupGlobalVoltage5V = {str(pullup_global.get('voltage', '3V3') == '5V').lower()};",
        "",
        "// Per-board feature enable flags",
        f"constexpr bool kFeatureMasterDisplay = {str(features.get('master_display', True)).lower()};",
        f"constexpr bool kFeatureMasterEncoder = {str(features.get('master_encoder', True)).lower()};",
        f"constexpr bool kFeatureMasterFaders = {str(features.get('master_faders', True)).lower()};",
        f"constexpr bool kFeatureMasterLeds = {str(features.get('master_leds', True)).lower()};",
        f"constexpr bool kFeatureMasterWs2812 = {str(features.get('master_ws2812', False)).lower()};",
        f"constexpr bool kFeatureSlaveKeypad = {str(features.get('slave_keypad', True)).lower()};",
        f"constexpr bool kFeatureSlaveButtons = {str(features.get('slave_buttons', True)).lower()};",
        f"constexpr bool kFeatureSlaveFaders = {str(features.get('slave_faders', False)).lower()};",
        f"constexpr bool kFeatureSlaveWs2812 = {str(features.get('slave_ws2812', False)).lower()};",
        f"constexpr bool kFeatureSlaveLeds = {str(features.get('slave_leds', False)).lower()};",
        "",
    ]

    return "\n".join(lines)


def _fmt_float(value) -> str:
    """Format a number as a valid C++ float literal (never `10f`, always `10.0f`)."""
    try:
        num = float(value)
    except (TypeError, ValueError):
        num = 0.0
    text = f"{num:.6f}".rstrip("0").rstrip(".")
    if "." not in text:
        text += ".0"
    return text + "f"


def _pad_pins(pins: list, size: int, sentinel: int = 255) -> list:
    """Pad a pin list to the size the firmware expects, using 255 as 'unassigned'."""
    out = list(pins or [])[:size]
    while len(out) < size:
        out.append(sentinel)
    return out


def _fmt_list(values: list) -> str:
    return ", ".join(str(v) for v in values)


def generate_board_header(config: dict, board_idx: int, board_config: dict) -> str:
    """Generate per-board GPIO pin assignments and board-specific settings.

    Every symbol the firmware's include/rebeldeck_config.h references is emitted
    unconditionally, with 'disabled' sentinel values (pin 255) where a component
    is not present. The firmware includes both board headers regardless of
    architecture, so a missing symbol is a compile error, not a feature flag.
    """

    architecture = config["architecture"]
    mcu_type = "RP2040" if "pico2" not in architecture else "RP2350"
    role = "Master" if board_idx == 0 else "Slave"
    present = not (board_idx == 1 and not architecture.startswith("dual"))

    lines = [
        "// Auto-generated by RebellDeck Firmware Generator",
        "// DO NOT EDIT - changes will be overwritten on next generation",
        "",
        "#pragma once",
        "",
        "#include <cstdint>",
        "",
        f"// ==== Board {board_idx} Configuration ====",
        f"// Role: {role}" + ("" if present else " (not present in this architecture)"),
        f"// MCU: {mcu_type}",
        "",
    ]

    # ---- Display ----
    disp = board_config.get("display", {}) or {}
    disp_on = present and disp.get("enabled", False)
    dpins = disp.get("pins", {}) or {}
    lines.append("// Display")
    lines.append(f"constexpr uint8_t kBoard{board_idx}DisplayController = {display_controller_enum(disp.get('controller', 'ST7789V2')) if disp_on else 255};")
    lines.append(f"constexpr uint8_t kBoard{board_idx}DisplayInterface = 0;  // 0 = SPI")
    lines.append(f"constexpr uint16_t kBoard{board_idx}DisplayWidth = {disp.get('width', 240) if disp_on else 240};")
    lines.append(f"constexpr uint16_t kBoard{board_idx}DisplayHeight = {disp.get('height', 280) if disp_on else 280};")
    lines.append(f"constexpr uint8_t kBoard{board_idx}DisplayRotation = {disp.get('rotation', 0) if disp_on else 0};")
    lines.append(f"constexpr uint8_t kBoard{board_idx}DisplayColorMode = 0;  // 0 = RGB565")
    for pin_name, key in (("Cs", "cs"), ("Dc", "dc"), ("Rst", "rst"), ("Sck", "sck"), ("Mosi", "mosi"), ("Blk", "blk")):
        val = dpins.get(key, 255) if disp_on else 255
        lines.append(f"constexpr uint8_t kBoard{board_idx}Display{pin_name} = {val};")
    spi_mhz = (disp.get("spi", {}) or {}).get("frequency_mhz", 24)
    lines.append(f"constexpr uint32_t kBoard{board_idx}DisplaySpiFreq = {spi_mhz}000000UL;")
    lines.append(f"constexpr uint8_t kBoard{board_idx}DisplaySpiMode = 0;")
    lines.append(f"constexpr bool kBoard{board_idx}DisplayPwmBacklight = {'true' if disp_on else 'false'};")
    lines.append(f"constexpr uint8_t kBoard{board_idx}DisplayBlPin = {dpins.get('blk', 255) if disp_on else 255};")
    lines.append(f"constexpr uint8_t kBoard{board_idx}DisplayDefaultBrightness = 200;")
    lines.append("")

    # ---- Encoder ----
    enc = board_config.get("encoder", {}) or {}
    enc_on = present and enc.get("enabled", False)
    lines.append("// Encoder")
    lines.append(f"constexpr uint8_t kBoard{board_idx}EncoderPinA = {enc.get('pin_a', 255) if enc_on else 255};")
    lines.append(f"constexpr uint8_t kBoard{board_idx}EncoderPinB = {enc.get('pin_b', 255) if enc_on else 255};")
    lines.append(f"constexpr uint8_t kBoard{board_idx}EncoderPinBtn = {enc.get('pin_btn', 255) if enc_on else 255};")
    lines.append(f"constexpr uint8_t kBoard{board_idx}EncoderPulsesPerRev = {enc.get('pulses_per_revolution', 20) if enc_on else 20};")
    lines.append(f"constexpr uint8_t kBoard{board_idx}EncoderDetentType = 0;  // 0 = quadrature x4")
    lines.append(f"constexpr uint8_t kBoard{board_idx}EncoderQuadrantsPerDetent = {enc.get('quadrature_states_per_detent', 4) if enc_on else 4};")
    lines.append(f"constexpr bool kBoard{board_idx}EncoderPullupExt = {'true' if (enc_on and enc.get('pullup_external', True)) else 'false'};")
    lines.append(f"constexpr bool kBoard{board_idx}EncoderInvertDir = false;")
    lines.append(f"constexpr bool kBoard{board_idx}EncoderVoltage5V = {'true' if (enc_on and enc.get('voltage_supply', '3V3') == '5V') else 'false'};")
    lines.append("")

    # ---- Faders (firmware indexes [0..2], so pad to at least 3) ----
    faders = board_config.get("faders", {}) or {}
    fad_on = present and faders.get("enabled", False)
    count = faders.get("count", 0) if fad_on else 0
    arr_size = max(count, 3)
    fad_pins = _pad_pins(faders.get("pins", []), arr_size) if fad_on else _pad_pins([], arr_size)
    cal = faders.get("calibration", {}) or {}
    nf = faders.get("noise_filter", {}) or {}
    lines.append("// Faders")
    lines.append(f"constexpr uint8_t kBoard{board_idx}FaderCount = {count};")
    lines.append(f"constexpr uint8_t kBoard{board_idx}FaderPins[{arr_size}] = {{{_fmt_list(fad_pins)}}};")
    invert = faders.get("invert", []) if fad_on else []
    invert = [bool(invert[i]) if i < len(invert) else False for i in range(arr_size)]
    lines.append(f"constexpr bool kBoard{board_idx}FaderInvert[{arr_size}] = {{{_fmt_list([str(v).lower() for v in invert])}}};")
    lines.append(f"constexpr uint8_t kBoard{board_idx}FaderType = 0;  // 0 = slider")
    lines.append(f"constexpr uint16_t kBoard{board_idx}FaderResistance = 10000;")
    lines.append(f"constexpr uint8_t kBoard{board_idx}FaderAdcBits = {faders.get('adc_bits', 12) if fad_on else 12};")
    lines.append(f"constexpr uint16_t kBoard{board_idx}FaderCalMin = {cal.get('min_raw', 64) if fad_on else 64};")
    lines.append(f"constexpr uint16_t kBoard{board_idx}FaderCalMax = {cal.get('max_raw', 4030) if fad_on else 4030};")
    lines.append(f"constexpr bool kBoard{board_idx}FaderNoiseFilter = {'true' if (fad_on and nf.get('enabled', False)) else 'false'};")
    lines.append(f"constexpr uint8_t kBoard{board_idx}FaderFilterType = 0;  // 0 = moving average")
    lines.append(f"constexpr uint8_t kBoard{board_idx}FaderFilterWindow = 8;")
    # RC noise-filter hardware values (new in v1.1.0)
    lines.append(f"constexpr bool kBoard{board_idx}FaderNoiseFilterEnabled = {'true' if (fad_on and nf.get('enabled', False)) else 'false'};")
    lines.append(f"constexpr float kBoard{board_idx}FaderNoiseFilterCapacitorUF = {_fmt_float(nf.get('capacitor_uf', 0.1) if fad_on else 0.0)};")
    lines.append(f"constexpr float kBoard{board_idx}FaderNoiseFilterResistorKohm = {_fmt_float(nf.get('resistor_kohm', 10.0) if fad_on else 0.0)};")
    lines.append("")

    # ---- Discrete LEDs (firmware maps 6) ----
    leds = board_config.get("leds", {}) or {}
    led_on = present and leds.get("enabled", False)
    led_count = leds.get("count", 0) if led_on else 0
    led_size = max(led_count, 6)
    led_pins = _pad_pins(leds.get("pins", []), led_size) if led_on else _pad_pins([], led_size)
    lines.append("// LEDs")
    lines.append(f"constexpr uint8_t kBoard{board_idx}LedCount = {led_count};")
    lines.append(f"constexpr uint8_t kBoard{board_idx}LedPins[{led_size}] = {{{_fmt_list(led_pins)}}};")
    lines.append(f"constexpr uint8_t kBoard{board_idx}LedType = 0;  // 0 = simple GPIO")
    lines.append(f"constexpr bool kBoard{board_idx}LedDefaultState = false;")
    lines.append("")

    # ---- Keypad (firmware indexes a 4x4 matrix) ----
    keypad = board_config.get("keypad", {}) or {}
    kp_on = present and keypad.get("enabled", False)
    rows = keypad.get("rows", 4) if kp_on else 4
    cols = keypad.get("cols", 4) if kp_on else 4
    row_size = max(rows, 4)
    col_size = max(cols, 4)
    row_pins = _pad_pins(keypad.get("row_pins", []), row_size) if kp_on else _pad_pins([], row_size)
    col_pins = _pad_pins(keypad.get("col_pins", []), col_size) if kp_on else _pad_pins([], col_size)
    lines.append("// Keypad")
    lines.append(f"constexpr uint8_t kBoard{board_idx}KeypadRows = {rows};")
    lines.append(f"constexpr uint8_t kBoard{board_idx}KeypadCols = {cols};")
    lines.append(f"constexpr uint8_t kBoard{board_idx}KeypadRowPins[{row_size}] = {{{_fmt_list(row_pins)}}};")
    lines.append(f"constexpr uint8_t kBoard{board_idx}KeypadColPins[{col_size}] = {{{_fmt_list(col_pins)}}};")
    lines.append(f"constexpr bool kBoard{board_idx}KeypadDiodes = {'true' if (kp_on and keypad.get('diodes', True)) else 'false'};")
    lines.append(f"constexpr bool kBoard{board_idx}KeypadAddrLeds = false;")
    lines.append(f"constexpr uint8_t kBoard{board_idx}KeypadLedPin = 255;")
    lines.append(f"constexpr uint8_t kBoard{board_idx}KeypadLedsPerKey = 1;")
    lines.append(f"constexpr uint8_t kBoard{board_idx}KeypadDebounce = 10;")
    # Per-key MIDI notes and the key -> WS2812 pixel map. Both are emitted for
    # every board so the aggregator can alias them; a single-board build gets the
    # defaults and never uses them.
    note_map = keypad_note_map(config)
    led_map = keypad_led_map(config)
    lines.append(f"constexpr uint8_t kBoard{board_idx}KeypadNoteMap[16] = {{{_fmt_list(note_map)}}};")
    lines.append(f"constexpr uint8_t kBoard{board_idx}KeypadLedMap[16] = {{{_fmt_list(led_map)}}};")
    # Hold-to-activate delay per key (whole seconds): the firmware multiplies by 1000.
    keypad_hold = _hold_seconds(keypad.get("hold_seconds") or [], 16) if kp_on else _hold_seconds([], 16)
    lines.append(f"constexpr uint8_t kBoard{board_idx}KeypadHoldSeconds[16] = {{{_fmt_list(keypad_hold)}}};")
    # Action-colour blink half-periods in milliseconds per key: 0 = no blink (solid active
    # colour), 250 ms = 0.5 s cycle (two blinks a second), 500 ms = 1 s cycle (one a second).
    blink = _blink_seconds(keypad.get("blink_seconds") or [], 16) if kp_on else _blink_seconds([], 16)
    blink_half_ms = [int(round(seconds * 500)) for seconds in blink]
    lines.append(f"constexpr uint16_t kBoard{board_idx}KeypadBlinkHalfMs[16] = {{{_fmt_list(blink_half_ms)}}};")
    # Short names for the keypad map page. The deck cannot know what a key does - that
    # meaning lives in the OBS plugin - so the configuration says it.
    labels = keypad_labels(config)
    lines.append(f"constexpr char kBoard{board_idx}KeypadLabels[16][12] = {{")
    for row in range(0, 16, 4):
        text = ", ".join('"' + c_string(labels[i])[:11] + '"' for i in range(row, row + 4))
        lines.append("    " + text + ",")
    lines.append("};")
    lines.append("")

    # ---- Buttons (firmware maps 6) ----
    buttons = board_config.get("buttons", {}) or {}
    btn_on = present and buttons.get("enabled", False)
    btn_count = buttons.get("count", 0) if btn_on else 0
    btn_size = max(btn_count, 6)
    btn_pins = _pad_pins(buttons.get("pins", []), btn_size) if btn_on else _pad_pins([], btn_size)
    features = config.get("features", {})
    lines.append("// Buttons")
    lines.append(f"constexpr uint8_t kBoard{board_idx}ButtonCount = {btn_count};")
    lines.append(f"constexpr uint8_t kBoard{board_idx}ButtonPins[{btn_size}] = {{{_fmt_list(btn_pins)}}};")
    lines.append(f"constexpr uint8_t kBoard{board_idx}ButtonType = 0;  // 0 = momentary")
    lines.append(f"constexpr uint8_t kBoard{board_idx}ButtonDebounce = 10;")
    lines.append(f"constexpr bool kBoard{board_idx}ButtonPullup = {'true' if (btn_on and config.get('pullup_global', {}).get('enabled', True)) else 'false'};")
    lines.append(f"constexpr bool kBoard{board_idx}ButtonLedFeedback = false;  // discrete button LEDs are not wired on this build")
    lines.append("")

    # ---- WS2812 ----
    ws = board_config.get("ws2812", {}) or {}
    ws_on = present and ws.get("enabled", False)
    pixels = max(1, ws.get("pixel_count", 1) if ws_on else 1)
    sacrificial = ws_on and ws.get("led_zero_sacrificial", True)
    # Physical layout: [sacrificial LED 0][keypad LEDs][status LED]
    seg_len = max(1, pixels - 1) if sacrificial else max(1, pixels)
    lines.append("// WS2812")
    lines.append(f"constexpr uint8_t kBoard{board_idx}Ws2812Pin = {ws.get('pin', 255) if ws_on else 255};")
    lines.append(f"constexpr uint16_t kBoard{board_idx}Ws2812PixelCount = {pixels};")
    lines.append(f"constexpr uint8_t kBoard{board_idx}Ws2812Voltage = {voltage_enum(ws.get('voltage', '5V')) if ws_on else 0};")
    lines.append(f"constexpr uint8_t kBoard{board_idx}Ws2812PixelOrder = {pixel_order_enum(ws.get('pixel_order', 'GRB')) if ws_on else 0};")
    lines.append(f"constexpr uint8_t kBoard{board_idx}Ws2812BrightnessLimit = {ws.get('brightness_limit', 64) if ws_on else 0};")
    lines.append(f"constexpr bool kBoard{board_idx}Ws2812Sacrificial = {'true' if (ws_on and ws.get('led_zero_sacrificial', True)) else 'false'};")
    lines.append(f"constexpr uint8_t kBoard{board_idx}Ws2812PowerSource = 0;  // 0 = external 5V")
    lines.append(f"constexpr uint8_t kBoard{board_idx}Ws2812SegmentCount = 2;")
    lines.append(f"constexpr uint16_t kBoard{board_idx}Ws2812Seg0Start = 0;")
    lines.append(f"constexpr uint16_t kBoard{board_idx}Ws2812Seg0Len = {seg_len};")
    lines.append(f'constexpr char kBoard{board_idx}Ws2812Seg0Name[] = "keypad_leds";')
    lines.append(f"constexpr uint16_t kBoard{board_idx}Ws2812Seg1Start = {seg_len};")
    lines.append(f"constexpr uint16_t kBoard{board_idx}Ws2812Seg1Len = 1;")
    lines.append(f'constexpr char kBoard{board_idx}Ws2812Seg1Name[] = "status_led";')
    lines.append("")

    lines.append('#include "rebeldeck_common_config.h"')
    return "\n".join(lines)


def generate_controls_header(config: dict) -> str:
    """Generate MIDI mapping and control logic configuration.

    The schema does not yet carry per-control MIDI mappings, so the firmware's
    documented defaults are emitted. Base CC/note values stay configurable later
    by extending the MIDI section of the schema.
    """

    features = config.get("features", {})
    master = config.get("master", {})
    slave = config.get("slave", {})
    channel = config.get("midi", {}).get("channel_base", 0)

    lines = [
        "// Auto-generated by RebellDeck Firmware Generator",
        "// DO NOT EDIT - changes will be overwritten on next generation",
        "",
        "#pragma once",
        "",
        "#include <cstdint>",
        "",
        "// ==== Controls & MIDI Mapping Configuration ====",
        "",
    ]

    def count_type(board: dict, comp_type: str) -> int:
        """1 per enabled component group on a board (the firmware addresses groups)."""
        comp = board.get(comp_type, {})
        return 1 if comp.get("enabled", False) else 0

    total_faders = count_type(master, "faders") + count_type(slave, "faders")
    total_leds = count_type(master, "leds") + count_type(slave, "leds")
    total_buttons = count_type(master, "buttons") + count_type(slave, "buttons")
    has_display = master.get("display", {}).get("enabled", False) or slave.get("display", {}).get("enabled", False)
    has_encoder = master.get("encoder", {}).get("enabled", False) or slave.get("encoder", {}).get("enabled", False)
    has_ws2812 = master.get("ws2812", {}).get("enabled", False) or slave.get("ws2812", {}).get("enabled", False)
    has_keypad = master.get("keypad", {}).get("enabled", False) or slave.get("keypad", {}).get("enabled", False)

    lines.append("// Control counts")
    lines.append(f"constexpr uint8_t kControlCountDisplay = {1 if has_display else 0};")
    lines.append(f"constexpr uint8_t kControlCountEncoder = {1 if has_encoder else 0};")
    lines.append(f"constexpr uint8_t kControlCountFader = {total_faders};")
    lines.append(f"constexpr uint8_t kControlCountLed = {total_leds};")
    lines.append(f"constexpr uint8_t kControlCountKeypad = {1 if has_keypad else 0};")
    lines.append(f"constexpr uint8_t kControlCountButton = {total_buttons};")
    lines.append(f"constexpr uint8_t kControlCountWs2812 = {1 if has_ws2812 else 0};")
    lines.append("")

    def mapping_line(group: str, field: str, default):
        return _mapping(config, group, field, default)

    lines.append("// Encoder: main_encoder")
    lines.append(f"constexpr uint8_t kMidiMainEncoderType = {midi_type_enum(mapping_line('encoder', 'type', 'relative_cc'))};")
    lines.append(f"constexpr uint8_t kMidiMainEncoderChannel = {mapping_line('encoder', 'channel', channel)};")
    lines.append(f"constexpr uint8_t kMidiMainEncoderCcNumber = {mapping_line('encoder', 'cc', 10)};")
    lines.append(f"constexpr bool kMidiMainEncoderAcceleration = {str(mapping_line('encoder', 'acceleration', True)).lower()};")
    lines.append("")

    lines.append("// Fader Group: master_faders")
    lines.append(f"constexpr uint8_t kMidiMasterFadersType = {midi_type_enum(mapping_line('master_faders', 'type', 'cc'))};")
    lines.append(f"constexpr uint8_t kMidiMasterFadersChannel = {mapping_line('master_faders', 'channel', channel)};")
    lines.append(f"constexpr uint8_t kMidiMasterFadersBaseCc = {mapping_line('master_faders', 'base_cc', 1)};")
    lines.append(f"constexpr bool kMidiMasterFadersInvert = {str(mapping_line('master_faders', 'invert', False)).lower()};")
    lines.append("")

    lines.append("// Keypad: slave_keypad")
    lines.append(f"constexpr uint8_t kMidiSlaveKeypadType = {midi_type_enum(mapping_line('slave_keypad', 'type', 'note'))};")
    lines.append(f"constexpr uint8_t kMidiSlaveKeypadChannel = {mapping_line('slave_keypad', 'channel', channel)};")
    lines.append(f"constexpr uint8_t kMidiSlaveKeypadBaseNote = {mapping_line('slave_keypad', 'base_note', 48)};")
    lines.append(f"constexpr uint8_t kMidiSlaveKeypadBaseCc = {mapping_line('slave_keypad', 'base_cc', 20)};")
    lines.append("")

    lines.append("// Button Group: slave_buttons")
    lines.append(f"constexpr uint8_t kMidiSlaveButtonsType = {midi_type_enum(mapping_line('slave_buttons', 'type', 'note'))};")
    lines.append(f"constexpr uint8_t kMidiSlaveButtonsChannel = {mapping_line('slave_buttons', 'channel', channel)};")
    lines.append(f"constexpr uint8_t kMidiSlaveButtonsBaseNote = {mapping_line('slave_buttons', 'base_note', 60)};")
    lines.append(f"constexpr uint8_t kMidiSlaveButtonsBaseCc = {mapping_line('slave_buttons', 'base_cc', 0)};")
    lines.append("")

    lines.append("// Fader Group: slave_faders")
    lines.append(f"constexpr uint8_t kMidiSlaveFadersType = {midi_type_enum(mapping_line('slave_faders', 'type', 'cc'))};")
    lines.append(f"constexpr uint8_t kMidiSlaveFadersChannel = {mapping_line('slave_faders', 'channel', channel)};")
    lines.append(f"constexpr uint8_t kMidiSlaveFadersBaseCc = {mapping_line('slave_faders', 'base_cc', 4)};")
    lines.append(f"constexpr bool kMidiSlaveFadersInvert = {str(mapping_line('slave_faders', 'invert', False)).lower()};")
    lines.append("")

    lines.append("// Layer Support")
    lines.append(f"constexpr uint8_t kMaxLayers = {4 if features.get('layer_support', True) else 1};")
    lines.append("")

    return "\n".join(lines)


def generate_obs_header(config: dict) -> str:
    """Generate OBS MIDI-MG integration configuration.

    Scene/feedback mapping tables are emitted with the firmware's default
    mapping layout; the profile name and enabled flag come from the config.
    """

    obs = config.get("obs_midi_mg", {})
    scene_collection = obs.get("scene_collection", "Main")

    scenes = [
        ("slave_keypad", 0, f"{scene_collection}: Scene 1", 20),
        ("slave_buttons", 1, f"{scene_collection}: Scene 2", 21),
        ("master_faders", 2, f"{scene_collection}: Scene 3", 1),
        ("main_encoder", 7, "Transition", 10),
    ]
    feedbacks = [
        (0, "slave_keypad", "0x00FF00"),
        (2, "slave_ws2812", "0xFF0000"),
        (3, "slave_ws2812", "0xFF8000"),
    ]

    lines = [
        "// Auto-generated by RebellDeck Firmware Generator",
        "// DO NOT EDIT - changes will be overwritten on next generation",
        "",
        "#pragma once",
        "",
        "#include <cstdint>",
        "",
        "// ==== OBS MIDI-MG Integration Configuration ====",
        "",
        f"constexpr bool kObsEnabled = {'true' if obs.get('enabled', True) else 'false'};",
        f'constexpr char kObsProfileName[] = "{obs.get("profile_name", "RebellDeck Profile")}";',
        "",
        f"constexpr uint8_t kObsSceneMappingCount = {len(scenes)};",
    ]
    for i, (control_id, action, target, cc) in enumerate(scenes):
        lines.append(f"// Scene Mapping {i}")
        lines.append(f'constexpr char kObsMap{i}ControlId[] = "{control_id}";')
        lines.append(f"constexpr uint8_t kObsMap{i}Action = {action};")
        lines.append(f'constexpr char kObsMap{i}Target[] = "{target}";')
        lines.append(f"constexpr uint8_t kObsMap{i}MidiCc = {cc};")
        lines.append(f"constexpr uint8_t kObsMap{i}MidiChannel = 0;")
        lines.append("")

    lines.append(f"constexpr uint8_t kObsFeedbackMappingCount = {len(feedbacks)};")
    # Per-key colours for the OBS effect. Two arrays rather than one table of pairs because
    # the slave indexes them by key number and nothing else.
    ws = (config.get("slave") or {}).get("ws2812") or {}
    colours = ws.get("obs_colors") or {}
    base = colours.get("base") or []
    active = colours.get("active") or []
    default_base, default_active = "FF0000", "00FF00"

    def rgb(entry, fallback):
        text = str(entry or "").lstrip("#")
        return text.upper() if len(text) == 6 else fallback

    base = [rgb(base[i] if i < len(base) else None, default_base) for i in range(16)]
    active = [rgb(active[i] if i < len(active) else None, default_active) for i in range(16)]
    lines.append("")
    lines.append("// Per-key colours in the OBS effect: what each keypad pixel shows when its")
    lines.append("// state is off (base) and on (active). Edited in the app, applied by flashing.")
    lines.append("constexpr uint32_t kObsKeyBaseColors[16] = {")
    for i in range(0, 16, 4):
        lines.append("    " + ", ".join(f"0x00{c}UL" for c in base[i:i+4]) + ",")
    lines.append("};")
    lines.append("constexpr uint32_t kObsKeyActiveColors[16] = {")
    for i in range(0, 16, 4):
        lines.append("    " + ", ".join(f"0x00{c}UL" for c in active[i:i+4]) + ",")
    lines.append("};")


    for i, (state, control_id, color) in enumerate(feedbacks):
        lines.append(f"// Feedback Mapping {i}")
        lines.append(f"constexpr uint8_t kObsFb{i}State = {state};")
        lines.append(f'constexpr char kObsFb{i}ControlId[] = "{control_id}";')
        lines.append(f"constexpr uint32_t kObsFb{i}Color = {color};")
        lines.append("")

    return "\n".join(lines)


# Enum helper functions
def display_controller_enum(name: str) -> int:
    mapping = {
        "ST7789V2": 0, "ST7789V3": 1, "ILI9341": 2, "SSD1306": 3
    }
    return mapping.get(name, 0)


def voltage_enum(name: str) -> int:
    mapping = {"5V": 0, "3V3": 1}
    return mapping.get(name, 0)


def pixel_order_enum(name: str) -> int:
    mapping = {"GRB": 0, "RGB": 1, "BRG": 2, "BGR": 3}
    return mapping.get(name, 0)


def main():
    parser = argparse.ArgumentParser(
        description="RebellDeck Firmware Generator - validate config and generate C++ headers"
    )
    parser.add_argument(
        "--config", "-c", type=Path, required=True,
        help="Path to hardware layout JSON configuration",
    )
    parser.add_argument(
        "--out", "-o", type=Path, default=Path("build"),
        help="Output directory for generated C++ headers (default: build/)",
    )
    parser.add_argument(
        "--validate-only", action="store_true",
        help="Only validate the configuration, do not generate headers",
    )
    parser.add_argument(
        "--revision-only", action="store_true",
        help="Print the config revision (CRC of the firmware-seeded values) and exit",
    )
    args = parser.parse_args()

    schema = load_schema()
    config = validate_config(args.config, schema)

    if args.revision_only:
        # The connected deck reports this over SysEx; printing it here lets the app
        # compare the board with the configuration on screen without generating.
        print(f"0x{config_revision(config):08X}")
        return

    if args.validate_only:
        print("Validation successful.")
        return

    generate_cpp_config(config, args.out)
    print("Done.")


if __name__ == "__main__":
    main()
