# RebellDeck Firmware Generator & Layout Configurator

An automated firmware code generator, layout schema, and visual configurator for customized dual-RP2040 RebellDeck macro controllers.

## System Architecture

```
                               ┌─────────────────────────────┐
                               │   Visual Web Configurator   │
                               │  (Interactive Drag & Drop)  │
                               └──────────────┬──────────────┘
                                              │ exports
                                              ▼
 ┌───────────────────────────┐ ┌─────────────────────────────┐
 │  Hardware Layout Specs    │ │    rebelldeck.schema.json   │
 │ (Picos, Matrix, TFT, LEDs)├─► (JSON Schema Validation)  │
 ┌───────────────────────────┐ └──────────────┬──────────────┘
                                              │ reads
                                              ▼
                               ┌─────────────────────────────┐
                               │    Python Code Generator    │
                               │   (Template Engine Jinja2)  │
                               └──────────────┬──────────────┘
                                              │ generates C++
                                              ▼
                               ┌─────────────────────────────┐
                               │    PlatformIO Workspace     │
                               │   (Master & Slave Firmware) │
                               └──────────────┬──────────────┘
                                              │ compiles
                                              ▼
                               ┌─────────────────────────────┐
                               │  UF2 Firmware Binaries      │
                               │ (master.uf2 / slave.uf2)   │
                               └─────────────────────────────┘
```

## Quick Start

### Python Generator CLI

```bash
# Install dependencies
pip install jinja2 jsonschema pytest

# Validate and generate C++ firmware headers from a JSON layout specification
python -m generator.cli --config examples/dual_pico_st7789.json --out build/
```

### Features

- **Schema-Driven Hardware Definition**: Define RP2040 pinouts, rotary encoders, fader arrays, diode key matrices, WS2812 pixel chains, and ST7789 display options in a validated JSON schema.
- **Dual-Board Architecture**: Automatic code generation for Master (USB MIDI + TFT) and Slave (Keypad + Faders + LEDs) RP2040 microcontrollers linked over I2C.
- **Template Engine**: Jinja2-powered C++ header and source code generator built on hardened firmware code from `RebellDeck-v2-Firmware`.
- **OBS Studio Binding Integration**: Pre-configure MIDI CC and Note mappings for `obs-midi-mg`.

## License

Private repository — Copyright (c) 2026 Agalitsas / Rebell. All rights reserved.
