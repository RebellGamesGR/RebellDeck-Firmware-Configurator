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
    """CLI should generate three C++ headers."""
    result = run_cli("--config", str(EXAMPLE), "--out", str(tmp_path))
    assert result.returncode == 0, f"stderr: {result.stderr}"

    assert (tmp_path / "rebeldeck_common_config.h").exists()
    assert (tmp_path / "rebeldeck_master_config.h").exists()
    assert (tmp_path / "rebeldeck_slave_config.h").exists()


def test_generated_headers_contain_key_constants():
    """Generated headers should contain expected constant names."""
    with tempfile.TemporaryDirectory() as tmp:
        tmp_path = Path(tmp)
        run_cli("--config", str(EXAMPLE), "--out", str(tmp_path))

        master = (tmp_path / "rebeldeck_master_config.h").read_text()
        slave = (tmp_path / "rebeldeck_slave_config.h").read_text()
        common = (tmp_path / "rebeldeck_common_config.h").read_text()

        # Master
        assert "kEncoderPinA = 2" in master
        assert "kEncoderQuadrantsPerDetent = 4" in master
        assert "kFaderCount = 3" in master
        assert "kDisplayWidth = 240" in master

        # Slave
        assert "kKeypadRows = 4" in slave
        assert "kKeypadHasDiodes = true" in slave
        assert "kWs2812PixelCount = 17" in slave

        # Common
        assert "kI2cAddress = 0x24" in common
        assert "kMidiProductName" in common


def test_schema_valid_json():
    """Schema itself must be valid JSON."""
    with open(SCHEMA) as f:
        json.load(f)  # Should not raise


def test_schema_rejects_invalid_config():
    """Schema should reject config with missing required fields."""
    invalid = {
        "metadata": {"name": "test", "version": "1.0.0", "description": "x", "author": "x", "date": "2026-01-01"},
        "i2c": {"address": 0x24, "frequency_khz": 400},  # missing sda_gpio, scl_gpio
        "midi": {"usb_product_name": "x", "vendor_id": 1, "product_id": 1, "channel_base": 0},
        "master": {},  # missing required sub-sections
        "slave": {},
    }
    with tempfile.NamedTemporaryFile(mode="w", suffix=".json", delete=False) as f:
        json.dump(invalid, f)
        f.flush()
        result = run_cli("--config", f.name, "--validate-only")
    assert result.returncode != 0
    assert "Validation error" in result.stderr or "Validation error" in result.stdout


if __name__ == "__main__":
    pytest.main([__file__, "-v"])