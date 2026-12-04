# Device report over USB MIDI

The configurator can see the configuration on screen but not the firmware on the
board. This handshake answers that in one round trip: the app sends a SysEx
request, the deck replies with its version, the contract it was built against, the
config revision it compiled with, and which behavioural features are actually
compiled in.

Defined in `include/rebeldeck_identity.h`; answered by `MasterApp::handleSysEx`.

## Messages

Manufacturer `0x7D` is the non-commercial / educational id, so nothing has to be
allocated. The two vendor bytes keep it distinguishable from any other device that
also uses `0x7D`.

```
request : F0 7D 52 44 01 F7

reply   : F0 7D 52 44 02  maj min pat  contract  rev0 rev1 rev2 rev3  lo hi  F7
          └──── header ───┘  └version┘  └contract┘ └── revision ──┘ └flags┘
```

- `maj min pat` — firmware version, currently 2.0.0.
- `contract` — the configurator contract the build came from; the app refuses to
  trust a reply whose contract version it does not know.
- `revision` — `kConfigRevision`, little-endian. This is the CRC the firmware uses
  to decide whether stored presets belong to this build, so comparing it with the
  revision of the configuration on screen is exactly the question "was this board
  built from what I am looking at?".
- `flags` — nine bits, little-endian word, in the order the configurator lists
  them: boot animation, display menu, EEPROM persistence, encoder navigation, idle
  screensaver, LED feedback, MIDI input, MIDI output, OBS integration.

Anything that is not this request is ignored, so a SysEx from another device in
the chain is never answered.

The handshake does not depend on the `midi_input` feature flag: the byte pump in
`MasterApp::readMidi` always runs, and the flag decides whether note and CC feedback
is *applied* in the callbacks. A build that ignores OBS feedback can still answer —
that is a diagnostic channel, not a feature.

## Host side

The app asks from the renderer with Web MIDI (`navigator.requestMIDIAccess({sysex:
true})`), which needs no native module; Electron grants the MIDI permissions in
`src/main/index.ts`. The reply is parsed by
`configurator/src/renderer/src/lib/device-report.ts`, which accepts the payload with
or without the F0/F7 framing because browsers differ.

The expected revision comes from `generator/cli.py --revision-only`, so the
comparison uses the same CRC the generator emits into the headers — one
implementation, no second definition to drift.

## What is proved, and what is not

- `firmware/scripts/test_master.py` asserts the reply byte for byte: framing,
  version, contract, revision and the flag word for a default build, and that an
  unknown SysEx produces no traffic.
- `configurator/tests/device-report.test.cjs` asserts the request bytes and that
  the parser accepts framed and bare replies, refuses a wrong vendor or command,
  and reports missing features.
- The app path was exercised against a simulated port that answers the request:
  the panel showed firmware 2.0.0, contract 1, revision 0x294F7CA9 and "built from
  this configuration".

**Not yet verified on hardware.** No board has answered this request over a real
cable, and the Web MIDI permission has not been tested in a packaged build. If the
panel reports "no RebellDeck MIDI port found" on real hardware, check the device
name Windows enumerates before assuming the handshake is wrong.

## Transport

The reply is written as explicit USB MIDI packets, not through the library's SysEx
path. The stream writer has to infer a code index from each byte, and on some hosts
what arrives is a malformed short message rather than a SysEx; packets state the code
index outright — 4 for a SysEx that starts or continues with three bytes, 5, 6 or 7
for one that ends with one, two or three.
