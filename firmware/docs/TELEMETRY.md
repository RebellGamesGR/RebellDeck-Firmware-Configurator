# Live telemetry

The identity report says which firmware a deck is running. It cannot say whether
the deck *saw* the button you just pressed — and that is the question behind most
"this key does nothing" reports. A key that lights its LED but never sends its
note is a different fault from a key that was never read, and from the host side
the two are identical.

So the deck publishes its own input state while the configurator's Live View panel
is open. Defined in `include/rebeldeck_telemetry.h`, emitted by
`MasterApp::sendTelemetrySnapshot`.

## Messages

Both directions ride the channel-message transport on channel 16 (status `0xBF`),
the one Windows delivers intact on this hardware. The control numbers differ from
the identity report's `0x3F`/`0x40`, so the two streams can interleave and be
decoded independently.

```
host -> deck : BF 3C 7F      start, and refresh the lease
               BF 3C 00      stop

deck -> host : BF 3D 7F      a snapshot starts here
               BF 41 <v>     one 7-bit value each, fifteen per snapshot
```

Any value of `0x3C` at or above 64 starts and refreshes; below 64 stops. Same
convention as every other boolean on this wire.

## The lease

The deck reports for `kLeaseMs` (1500 ms) after the last start it heard, and then
stops on its own. The app refreshes every 500 ms while the panel is open, so one
lost message is harmless and a crashed or closed app leaves the board quiet within
1.5 s. That is the whole safety story: an unleased stream would keep filling the
USB endpoint if the host died, which is the class of fault that truncated the
identity reply before 1.9.9.

## The snapshot

| # | Field | Meaning |
|---|-------|---------|
| 0 | sequence | 0..127, wraps; a gap means a snapshot was lost |
| 1 | flags | bit 0 slave online, 1 self-test, 2 menu open, 3 OBS link, 4 encoder fitted, 5 screen blanked |
| 2 | buttons | bits 0..5, the six strip buttons |
| 3-5 | keypad | 16 keys across three 7-bit values: `b3 \| (b4 << 7) \| (b5 << 14)` |
| 6-11 | faders | MIDI value 0..127 per fader, as the deck reads it |
| 12 | encoder | detents since the previous snapshot, −63..63 biased by 64 |
| 13 | white LEDs | bits 0..5, as driven |
| 14 | faders valid | bits 0..5; a fader the deck is not reading reports 0 and is not valid |

A marker always starts a fresh buffer, so a host that joins mid-report loses one
snapshot rather than assembling a plausible lie from the tail of the previous one.

## What is proved

- `firmware/scripts/test_master.py` asserts the lease (silent until asked, one
  snapshot per interval, expiry after 1.5 s, refresh keeps it alive, stop silences
  it, unmounted decks stay quiet), the payload (every field, the three-byte keypad
  split, the biased encoder delta, LED mask, fader validity), that a deck in
  self-test still reports, and that a start on any other channel is not one.
- `configurator/tests/live-view.test.cjs` reads this header and pins every constant
  against `lib/live-view.ts`, decodes snapshots, proves a marker is required and
  restarts cleanly, and drives a whole session against a fake MIDI port: start
  sent, snapshots delivered, lease refreshed, listener detached and stop sent.
- Not yet proved on hardware: the protocol is exercised by the host suites and a
  simulated port only. The first bench run with a contract-2 build is the real
  test — press a key with the panel open and watch it appear.
