# RebellDeck Firmware Configurator v1.1.0

**Professional visual firmware configurator for RebellDeck dual-RP2040/RP2350 macro controllers** — A complete wizard-style desktop application with live hardware preview, multi-architecture support, and self-contained installer.

## What's New in v1.1.0

- **Pin Grid Selection**: Visual checkbox grid (28 GPIOs per board) grouped by function — no typing required
- **Display Rotation in Degrees**: Dropdown with 0°, 90°, 180°, 270° — replaces numeric input
- **Pull-up Resistor Settings**: Global pull-up configuration per pin group (SPI, I2C, Buttons, Encoders) in Architecture step
- **Fader Noise Filter**: RC filter capacitor selection (none / 10nF / 100nF / 1µF) with series resistor
- **Architecture Cleanup**: Removed I/O expander variants — only 4 architectures remain (`single_pico`, `dual_pico`, `single_pico2`, `dual_pico2`)
- **Per-Board Configuration**: Master (board 0) and Slave (board 1) configured separately in wizard
- **Schema & Generator**: Added `pullup_global` and `faders.noise_filter` validation; new C++ constants emitted
- **Live Hardware Preview**: Pinout visualization updates in real-time as you configure

---

## Overview

The RebellDeck Firmware Configurator is a professional **Electron + React + TypeScript** desktop application that lets you visually configure every aspect of your RebellDeck hardware — from display and encoder on the master board to keypad, faders, buttons, and WS2812 LEDs on the slave board — then generates production-ready C++ firmware headers and builds/flashes them via bundled PlatformIO.

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                    REBELLDECK FIRMWARE CONFIGURATOR                         │
├─────────────────────────────────────────────────────────────────────────────┤
│                                                                             │
│  ┌──────────────────┐         ┌────────────────────────────────────────┐  │
│  │  STEP WIZARD     │         │  LIVE HARDWARE PREVIEW (Right Panel)   │  │
│  │  ┌────────────┐  │         │  ┌──────────────┐ ┌────────────────┐  │  │
│  │  │ 1.Architecture│◄─┼────────┼─►│ Master Board │ │ Slave Board    │  │  │
│  │  │ 2.Controls  │  │         │  │ • Display    │ │ • Keypad 4×4   │  │  │
│  │  │ 3.I²C/MIDI  │  │         │  │ • Encoder    │ │ • Buttons 8×   │  │  │
│  │  │ 4.Features  │  │         │  │ • Faders 4×  │ │ • Faders 3×    │  │  │
│  │  │ 5.Build     │  │         │  │ • LEDs 8×    │ │ • WS2812 17px  │  │  │
│  │  └────────────┘  │         │  └──────────────┘ └────────────────┘  │  │
│  │                  │         │                                        │  │
│  │ [← Back] [Next →]│         │  Architecture: Dual RP2350             │  │
│  │                  │         │  Controls: 8 enabled                   │  │
│  └──────────────────┘         │  Master: 4  Slave: 3  Expander: 1      │  │
│                               └────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────────────────────────────┘
```

## ✨ Key Features

| Feature | Description |
|---------|-------------|
| **🧙 5-Step Wizard** | Guided flow: Architecture → Controls → I²C/MIDI → Features → Build & Flash |
| **🖥 Live Visual Preview** | Real-time hardware layout on the right — see every control assigned to Master, Slave, or Expander |
| **🎯 Board/Expander Assignment** | Every control chooses its target: Master Board, Slave Board, or I/O Expander (MCP23017/TCA9555) |
| **🏗 6 Architectures** | Single/Dual Pico, Single/Dual Pico 2, with optional I/O Expander |
| **🔧 Full Control Config** | Display (SPI/I2C), Encoder, Faders (slider/rotary/motorized), LEDs, Keypad, Buttons, WS2812 |
| **🎵 MIDI Mapping** | Per-control CC, Note, Pitch Bend, NRPN, Relative/Absolute encoder modes |
| **📺 OBS MIDI-MG Export** | Generate profiles for `obs-midi-mg` plugin with scene/feedback mapping |
| **Self-Contained Installer** | Bundled Python 3.12.8 + PlatformIO 6.2.0 — **no system installs required** |
| **💾 Import/Export JSON** | Save/load complete configurations, share with team, version control |
| **🪟 Draggable Window** | Custom title bar with step indicator, fully draggable |

## Supported Architectures

| ID | Label | MCU | Boards | Chips |
|----|-------|-----|--------|-------|
| `single_pico` | Single RP2040 Pico | RP2040 | 1 | 1 × RP2040 |
| `dual_pico` | Dual RP2040 (Master/Slave) | RP2040 | 2 | 2 × RP2040 |
| `single_pico2` | Single RP2350 Pico 2 | RP2350 | 1 | 1 × RP2350 |
| `dual_pico2` | Dual RP2350 (Master/Slave) | RP2350 | 2 | 2 × RP2350 |

*I/O expander architectures removed in v1.1.0 — use dual architecture for additional I/O*

## Control Types & Targets

| Control | Master | Slave | Description |
|---------|--------|-------|-------------|
| **Display** | ✅ | ❌ | ST7789/ILI9341/SSD1306 via SPI or I2C |
| **Encoder** | ✅ | ❌ | Quadrature with button, MIDI CC/Note |
| **Faders** | ✅ | ✅ | Slider/rotary/motorized, 10/12-bit ADC, RC noise filter (10nF–1µF) |
| **LEDs** | ✅ | ✅ | Simple, PWM, RGB common anode/cathode |
| **Keypad** | ❌ | ✅ | Diode matrix, per-key WS2812, MIDI Note/CC |
| **Buttons** | ❌ | ✅ | Momentary/latching/toggle, LED feedback |
| **WS2812** | ✅ | ✅ | GRB/RGB/BRG/BGR, segments, sacrificial LED |

*Per-board configuration in v1.1.0 — each control assigned to Master (board 0) or Slave (board 1)*

## Quick Start

### Download Installer (Recommended)

1. Go to **[Releases](https://github.com/agalitsas/RebellDeck-Firmware-Configurator/releases)**
2. Download `RebellDeck-Configurator-Setup-1.1.0.exe` (~105 MB) or `.msi` (~114 MB)
3. Run installer — **no Python, no PlatformIO, no Node.js required**
4. Launch **RebellDeck Configurator** from Start Menu

### Developer Setup

```bash
# Clone with submodules
git clone --recurse-submodules https://github.com/agalitsas/RebellDeck-Firmware-Configurator.git
cd RebellDeck-Firmware-Configurator

# Install Node deps (for development only)
cd configurator && npm install

# Run in dev mode
npm run dev
```

### CLI Generator (Headless)

```bash
# Uses bundled Python in installer, or system Python
python -m generator.cli --config examples/dual_pico2.json --out build/
```

**Bundled runtime paths (after install):**
- Python: `%LOCALAPPDATA%\RebellDeck Configurator\resources\runtime\python\python.exe`
- PlatformIO: `%LOCALAPPDATA%\RebellDeck Configurator\resources\runtime\python\Scripts\pio.exe`

## Wizard Walkthrough

### Step 1: Architecture
Choose your hardware kit. This sets available boards, default controls, and expander type.

### Step 2: Controls
- **Tabbed by board**: Master / Slave / Expander
- **Add controls** per board with `+` button
- **Drag to reorder** (grip handle)
- **Board selector** on each card — move controls between Master/Slave/Expander
- **Enable/disable** toggle per control
- **Full parameter editing** per control type

### Step 3: I²C & MIDI
- Project metadata (name, version, author)
- I²C bus address, frequency, SDA/SCL pins
- Expander config (type, I²C address, GPIO count, interrupt pin)
- USB MIDI identity (product name, VID/PID, channel base)

### Step 4: Features & OBS
- **21 feature flags** across 6 categories (MIDI, Display, Hardware, Advanced, Wireless, System)
- **OBS MIDI-MG** profile export with scene mapping

### Step 5: Build & Flash
- **Generate Headers** → runs Python generator → outputs C++ headers
- **Build & Flash** → PlatformIO compiles both firmwares → flashes via USB (BOOTSEL mode)

## Configuration Schema

The configurator outputs `rebelldeck.schema.json` compliant JSON:

```json
{
  "metadata": { "name": "my_deck", "version": "1.0.0", "author": "Me" },
  "controller": {
    "architecture": "dual_pico2",
    "mcu_type": "RP2350",
    "board_count": 2,
    "io_expander": null
  },
  "controls": [
    { "type": "display", "id": "main_display", "board": 0, "enabled": true, ... },
    { "type": "encoder", "id": "main_encoder", "board": 0, "enabled": true, ... },
    { "type": "fader", "id": "master_faders", "board": 0, "enabled": true, "count": 4, ... },
    { "type": "led", "id": "master_leds", "board": 0, "enabled": true, "count": 8, ... },
    { "type": "keypad", "id": "slave_keypad", "board": 1, "enabled": true, "rows": 4, "cols": 4, ... },
    { "type": "button", "id": "slave_buttons", "board": 1, "enabled": true, "count": 8, ... },
    { "type": "fader", "id": "slave_faders", "board": 1, "enabled": true, "count": 3, ... },
    { "type": "ws2812", "id": "slave_ws2812", "board": 1, "enabled": true, "pixel_count": 17, ... }
  ],
  "i2c": { "address": 0x24, "frequency_khz": 400, "sda_gpio": 20, "scl_gpio": 21 },
  "midi": { "usb_product_name": "RebellDeck", "vendor_id": 0x1209, "product_id": 0x4D44, "channel_base": 0 },
  "features": { "midi_output": true, "display_menu_system": true, ... },
  "obs": { "enabled": true, "profile_name": "RebellDeck", ... }
}
```

**Key field:** `board` index — `0` = Master, `1` = Slave or Expander

## Example Configurations

Located in `examples/`:

| File | Architecture | Description |
|------|--------------|-------------|
| `dual_pico2.json` | `dual_pico2` | Full dual RP2350 with display, encoder, 4 faders, 8 LEDs, 4×4 keypad, 8 buttons, WS2812 |
| `dual_pico.json` | `dual_pico` | Same as above for RP2040 |
| `single_pico2.json` | `single_pico2` | Single RP2350 with all master controls |

*Expander examples removed in v1.1.0*

## Building from Source

```bash
cd configurator
npm install
npm run build           # Build renderer + main + preload
npm run build:installer # Create NSIS + MSI installers
```

Outputs:
- `dist-installer/RebellDeck-Configurator-Setup-1.1.0.exe` (NSIS, ~105 MB)
- `dist-installer/RebellDeck-Configurator-Setup-1.1.0.msi` (MSI, ~114 MB)

## Project Structure

```
RebellDeck-Firmware-Configurator/
├── configurator/                 # Electron + React app
│   ├── src/
│   │   ├── main/                # Electron main process
│   │   ├── preload/             # Preload scripts (IPC)
│   │   └── renderer/
│   │       └── src/
│   │           ├── App.tsx      # Main wizard application
│   │           ├── components/  # UI components (shadcn-style)
│   │           ├── lib/utils.ts # cn() helper
│   │           └── index.css    # Global styles + drag region
│   ├── resources/
│   │   ├── generator/           # Python CLI generator
│   │   └── runtime/             # Bundled Python + PlatformIO
│   ├── package.json
│   ├── electron-builder.yml
│   └── installer.nsh            # NSIS customizations
├── generator/                    # Python code generator (standalone)
│   ├── cli.py                   # Entry point
│   ├── templates/               # Jinja2 C++ templates
│   └── schema/                  # JSON schema + validation
├── schema/
│   └── rebelldeck.schema.json   # Canonical configuration schema
├── examples/                     # Example JSON configs
├── installer.nsh                # NSIS registry associations
└── README.md
```

## Flashing Instructions

1. **Generate headers** in configurator (Step 5)
2. **Put boards in BOOTSEL mode**: Hold BOOTSEL button while plugging USB
3. **Click "Build & Flash Both Boards"**
4. Wait for PlatformIO to compile and upload to both boards

> **Note**: The installer includes portable PlatformIO. First build downloads toolchains (~200 MB) — subsequent builds are fast.

## Requirements

| Component | Bundled | Version |
|-----------|---------|---------|
| Python | ✅ | 3.12.8 |
| PlatformIO | ✅ | 6.2.0 |
| Electron | ✅ | 33.4.11 |
| Node.js | Dev only | 20+ |

**Target hardware:**
- Raspberry Pi Pico (RP2040) or Pico 2 (RP2350) × 1 or 2
- Optional: MCP23017 (RP2040) or TCA9555 (RP2350) I/O expander
- ST7789 240×280/320 display, rotary encoder, slide potentiometers, WS2812 LEDs, mechanical keypad

## License

Private repository — Copyright (c) 2026 Agalitsas / Rebell. All rights reserved.

## Links

- **Repository**: https://github.com/agalitsas/RebellDeck-Firmware-Configurator
- **Issues**: https://github.com/agalitsas/RebellDeck-Firmware-Configurator/issues
- **Firmware Repo**: https://github.com/agalitsas/RebellDeck-v2-Firmware-beta
- **OBS MIDI-MG Plugin**: https://github.com/agalitsas/obs-midi-mg
