# Device report over USB MIDI

The configurator can see the configuration on screen but not the firmware on the
board. This handshake answers that in one round trip: the app sends a SysEx
request, the deck replies with its version, the contract it was built against, the
config revision it compiled with, and which behavioural features are actually
compiled in.

Defined in `include/rebeldeck_identity.h`; answered by `MasterApp::sendIdentityReply`.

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
that is a diagnostic channel, not a feature. It does not depend on application state
either: the announcement runs from `MasterApp::loop`, so a deck in self-test, or with
a menu cycling, still says what it is.

## Two transports, because one is not reliable

The deck announces itself every two seconds while mounted and answers a request when
it hears one. The same ten facts go out twice, because on Windows the SysEx arrives
mangled — the revision bytes delivered as if they were note-ons, with one MIM_ERROR,
and no long message ever appearing:

```
CC 63 127          start of a report        (channel 16, status 0xBF)
CC 64 <nibble>     two nibbles per byte, high nibble first
                   bytes: version 3, contract 1, revision 4, flags 2
```

The app accepts either form and takes whichever arrives first
(`parseIdentityReply` / `parseCompactReport` in
`configurator/src/renderer/src/lib/device-report.ts`).

## Host side

The app asks from the renderer with Web MIDI (`navigator.requestMIDIAccess({sysex:
true})`), which needs no native module; Electron grants the MIDI permissions in
`src/main/index.ts`. The reply is parsed by
`configurator/src/renderer/src/lib/device-report.ts`, which accepts the payload with
or without the F0/F7 framing because browsers differ.

The expected revision is computed in the app (`lib/config-revision.ts`), not asked of
the Python generator at run time: a packaged application should not need an interpreter
and a path inside its own installer to hash a configuration. The value is the same CRC
the generator emits into the headers, and
`configurator/tests/config-revision.test.cjs` asserts the two agree for every shipped
configuration.

## What is proved

- `firmware/scripts/test_master.py` asserts the reply byte for byte: framing,
  version, contract, revision and the flag word for a default build; that an unknown
  SysEx produces no traffic; that the announcement fires unprompted, does not repeat
  inside its interval, repeats after it, stays silent when unmounted, and still fires
  in self-test.
- `configurator/tests/device-report.test.cjs` asserts the request bytes and that
  the parser accepts framed and bare replies, refuses a wrong vendor or command,
  reports missing features, and decodes the compact report.
- `configurator/tests/read-compact.test.cjs` drives the whole read path against a
  simulated port that speaks the compact report — permission, port matching, message
  handling and decoding, the way the app does it.
- **Verified on hardware.** A dual-Pico carrier reported firmware 2.0.0, contract 1,
  revision 0x294F7CA9 and flags 0x01FF — three reports in seven seconds with nothing
  sent — and the app matched it against its own configuration and showed the green
  "built from this configuration".

## The live view

The identity report says which firmware is running; it cannot say whether the deck
*saw* a press. That second question is `docs/TELEMETRY.md` — a leased, 10 Hz
snapshot of the deck's own inputs, added in contract 2. A contract-1 firmware
answers the handshake but has no telemetry channel, which is why the configurator
bumps the contract with it.

## Transport

The reply is written as explicit USB MIDI packets, not through the library's SysEx
path. The stream writer has to infer a code index from each byte, and on some hosts
what arrives is a malformed short message rather than a SysEx; packets state the code
index outright — 4 for a SysEx that starts or continues with three bytes, 5, 6 or 7
for one that ends with one, two or three.
