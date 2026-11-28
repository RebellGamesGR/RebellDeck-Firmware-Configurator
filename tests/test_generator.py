#!/usr/bin/env python3
"""Tests for RebellDeck Firmware Generator."""

import json
import subprocess
import sys
import tempfile
from pathlib import Path

import pytest

PROJECT_ROOT = Path(__file__).resolve().parents[1]
CLI = [sys.executable, "-m", "generator.cli"]
EXAMPLE = PROJECT_ROOT / "examples" / "dual_pico_st7789.json"
SCHEMA = PROJECT_ROOT / "schema" / "rebelldeck.schema.json"


def run_cli(*args, **kwargs):
    """Run generator CLI and return completed process."""
    return subprocess.run(
        [*CLI, *args],
        capture_output=True,
        text=True,
        cwd=PROJECT_ROOT,
        **kwargs,
    )


def test_cli_validates_example():
    """The example config should pass validation."""
    result = run_cli("--config", str(EXAMPLE), "--validate-only")
    assert result.returncode == 0, f"stderr: {result.stderr}"
    assert "Validation successful" in result.stdout


def test_cli_generates_headers(tmp_path):
    """CLI should generate C++ headers for all boards and control types."""
    result = run_cli("--config", str(EXAMPLE), "--out", str(tmp_path))
    assert result.returncode == 0, f"stderr: {result.stderr}"

    assert (tmp_path / "rebeldeck_common_config.h").exists()
    assert (tmp_path / "rebeldeck_board0_config.h").exists()
    assert (tmp_path / "rebeldeck_board1_config.h").exists()
    assert (tmp_path / "rebeldeck_controls_config.h").exists()
    assert (tmp_path / "rebeldeck_obs_config.h").exists()


def test_generated_headers_contain_key_constants():
    """Generated headers should contain expected constant names."""
    with tempfile.TemporaryDirectory() as tmp:
        tmp_path = Path(tmp)
        run_cli("--config", str(EXAMPLE), "--out", str(tmp_path))

        board0 = (tmp_path / "rebeldeck_board0_config.h").read_text()
        board1 = (tmp_path / "rebeldeck_board1_config.h").read_text()
        common = (tmp_path / "rebeldeck_common_config.h").read_text()
        controls = (tmp_path / "rebeldeck_controls_config.h").read_text()
        obs = (tmp_path / "rebeldeck_obs_config.h").read_text()

        # Board 0 (Master): Display, Encoder, Faders, LEDs
        assert "kBoard0DisplayController" in board0
        assert "kBoard0DisplayWidth = 240" in board0
        assert "kBoard0DisplayHeight = 280" in board0
        assert "kBoard0EncoderPinA = 2" in board0
        assert "kBoard0EncoderQuadrantsPerDetent = 4" in board0
        assert "kBoard0FaderCount = 3" in board0
        assert "kBoard0LedCount = 6" in board0

        # Board 1 (Slave): Keypad, Buttons, Faders, WS2812
        assert "kBoard1KeypadRows = 4" in board1
        assert "kBoard1KeypadDiodes = true" in board1
        assert "kBoard1ButtonCount = 6" in board1
        assert "kBoard1FaderCount = 3" in board1
        assert "kBoard1Ws2812PixelCount = 17" in board1
        assert "kBoard1Ws2812PowerSource = 0" in board1  # VBUS = 0

        # Common: I2C, MIDI, Features, Architecture
        assert "kI2cAddress = 0x24" in common
        assert "kMidiProductName" in common
        assert "kFeatureObsIntegration = true" in common
        assert "Architecture: dual_pico" in common
        assert "MCU Type: RP2040" in common
        assert "Board Count: 2" in common

        # Controls: MIDI mappings
        assert "kMidiMainEncoderType" in controls
        assert "kMidiMasterFadersType" in controls
        assert "kMidiSlaveKeypadType" in controls
        assert "kMidiSlaveButtonsType" in controls
        assert "kMidiSlaveFadersType" in controls

        # OBS: Scene and feedback mappings
        assert "kObsEnabled = true" in obs
        assert "kObsProfileName" in obs
        assert "kObsSceneMappingCount = 4" in obs
        assert "kObsFeedbackMappingCount = 3" in obs


def test_schema_valid_json():
    """Schema itself must be valid JSON."""
    with open(SCHEMA) as f:
        json.load(f)  # Should not raise


def test_schema_rejects_invalid_config():
    """Schema should reject config with missing required fields."""
    invalid = {
        "metadata": {
            "name": "test",
            "version": "1.0.0",
            "description": "x",
            "author": "x",
            "date": "2026-01-01",
        },
        "controller": {
            "architecture": "dual_pico",
            "mcu_type": "RP2040",
            "board_count": 2,
        },
        "i2c": {"address": 0x24, "frequency_khz": 400},  # missing sda_gpio, scl_gpio
        "midi": {
            "usb_product_name": "x",
            "vendor_id": 1,
            "product_id": 1,
            "channel_base": 0,
        },
        "controls": [],
        "features": {},
    }
    with tempfile.NamedTemporaryFile(mode="w", suffix=".json", delete=False) as f:
        json.dump(invalid, f)
        f.flush()
        result = run_cli("--config", f.name, "--validate-only")
    assert result.returncode != 0
    assert "Validation error" in result.stderr or "Validation error" in result.stdout


def test_schema_accepts_all_architectures():
    """Schema should accept all 6 controller architectures."""
    base_config = {
        "metadata": {
            "name": "test",
            "version": "1.0.0",
            "description": "x",
            "author": "x",
            "date": "2026-01-01",
        },
        "controller": {
            "architecture": "dual_pico",
            "mcu_type": "RP2040",
            "board_count": 2,
        },
        "i2c": {"address": 0x24, "frequency_khz": 400, "sda_gpio": 20, "scl_gpio": 21},
        "midi": {
            "usb_product_name": "x",
            "vendor_id": 1,
            "product_id": 1,
            "channel_base": 0,
        },
        "controls": [
            {
                "type": "button",
                "id": "btn1",
                "board": 0,
                "enabled": True,
                "count": 1,
                "pins": [0],
                "button_type": "momentary",
                "debounce_ms": 10,
                "pullup": True,
                "midi_mapping": {"type": "note", "channel": 0, "base_note": 60, "base_cc": 0}
            }
        ],
        "features": {"midi_output": True},
        "obs": {"enabled": False},
    }

    architectures = [
        ("single_pico", "RP2040", 1),
        ("pico_with_io_expander", "RP2040", 1),
        ("dual_pico", "RP2040", 2),
        ("single_pico2", "RP2350", 1),
        ("pico2_with_io_expander", "RP2350", 1),
        ("dual_pico2", "RP2350", 2),
    ]

    for arch, mcu, board_count in architectures:
        config = base_config.copy()
        config["controller"] = base_config["controller"].copy()
        config["controller"]["architecture"] = arch
        config["controller"]["mcu_type"] = mcu
        config["controller"]["board_count"] = board_count

        # Add io_expander config for expander architectures
        if "expander" in arch:
            config["controller"]["io_expander"] = {
                "type": "MCP23017",
                "i2c_address": 32,
                "gpio_count": 16,
                "interrupt_pin": 17
            }

        with tempfile.NamedTemporaryFile(mode="w", suffix=".json", delete=False) as f:
            json.dump(config, f)
            f.flush()
            result = run_cli("--config", f.name, "--validate-only")
        assert result.returncode == 0, f"Architecture {arch} failed: {result.stderr}"


if __name__ == "__main__":
    pytest.main([__file__, "-v"])