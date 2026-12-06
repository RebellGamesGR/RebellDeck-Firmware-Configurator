#pragma once

// Contract between the RebellDeck Firmware Configurator's generator and this
// firmware. capabilities.json advertises what this build honours; this header
// makes a *mismatched* generated header set fail at compile time instead of
// producing firmware that silently ignores settings.
//
// Contract 2 adds the live telemetry channel (include/rebeldeck_telemetry.h):
// a host that can ask a deck what it sees. A contract-1 firmware cannot answer,
// so the configurator refuses it rather than showing an empty panel.
//
// Bump kExpectedContractVersion only together with:
//   - capabilities.json "contract_version"
//   - generator/cli.py's emitted REBELDECK_CONTRACT_VERSION
//
// The check is tolerant of generated headers that predate the contract: those
// define no macro, and the firmware still builds. Newly generated sets always
// define it, so from then on a mismatch is a hard error.

#include <cstdint>

#include "rebeldeck_common_config.h"

// Generated headers from before the contract carry no revision; treat them as
// "unknown", which forces one reapply on the next boot.
#ifndef REBELDECK_CONFIG_REVISION
#define REBELDECK_CONFIG_REVISION 0UL
#endif

namespace RebelDeck {
inline constexpr uint16_t kExpectedContractVersion = 2;

// EEPROM preset layout. 2 was the pre-revision image; 3 appends the config
// revision and migrates from 2 without disturbing stored brightness/RGB/view.
// 4 appends the pin table and its own checksum, and migrates from 3 the same way:
// an append, with the table seeded from the generated headers.
inline constexpr uint16_t kPresetLayoutVersion = 4;
inline constexpr uint16_t kPreviousPresetLayoutVersion = 3;
inline constexpr uint16_t kLegacyPresetLayoutVersion = 2;
} // namespace RebelDeck

#ifdef REBELDECK_CONTRACT_VERSION
static_assert(REBELDECK_CONTRACT_VERSION == RebelDeck::kExpectedContractVersion,
	      "Generated headers come from a different configurator contract version; "
	      "regenerate them and check capabilities.json");
#endif
