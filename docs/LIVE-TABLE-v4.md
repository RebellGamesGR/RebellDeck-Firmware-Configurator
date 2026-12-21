# v4 live check — A2 (bridge) and A3 (feedback) in the Tauri shell

> Status: evidence recorded during the rewrite (renderer 3.0.0-build11). The shipped 3.0.0 build
> carries the same bridge and feedback code; this file is kept as the measurement record.

Measured on Windows 11 against the owner's real OBS 33.0.3 / obs-websocket 5.7.6
(port 4455, auth on) and the RebellDeck v2 on the bench (firmware 2.8.1).
Build: `src-tauri` debug (renderer 3.0.0-build11), driven over the WebView2 debugging
port with `window.__TAURI__.core.invoke`. The renderer's own deck path is unchanged:
its `lib/midi.ts` native branch forwards every deck message to `bridge_deck` and plays
every `feedback:note` back through `midi_send`; the table drives the same `bridge_deck`
command directly rather than pressing keys on the deck by hand.

OBS was neither streaming nor recording during the run (checked with
GetStreamStatus / GetRecordStatus first). Every value touched was restored and read back.

## Bridge — controls → OBS

| Control | Binding | Sent | OBS before | OBS after | Restored |
| --- | --- | --- | --- | --- | --- |
| fader.0 | Screen_Audio volume | 64 / 127 | -34.5 dB | -29.8 dB / 0 dB | -34.5 dB ✓ |
| fader.1 | Microphone volume | 64 / 127 | -24.1 dB | -29.8 dB / 0 dB | -24.1 dB ✓ |
| fader.2 | VoiceChat volume | 64 / 127 | -25.5 dB | -29.8 dB / 0 dB | -25.5 dB ✓ |
| fader.3 | Capture_Game volume | 64 / 127 | -25.5 dB | -29.8 dB / 0 dB | -25.5 dB ✓ |
| fader.4 | Music volume | 64 / 127 | -22.2 dB | -29.8 dB / 0 dB | -22.2 dB ✓ |
| fader.5 | alerts volume | 64 / 127 | -21.3 dB | -29.8 dB / 0 dB | -21.3 dB ✓ |
| button.0 | Screen_Audio mute | 127, 0, 127 | unmuted | muted → release sent nothing → unmuted | unmuted ✓ |
| button.1 | Microphone mute | 127, 0, 127 | unmuted | muted → release sent nothing → unmuted | unmuted ✓ |
| button.2 | VoiceChat mute | 127, 0, 127 | unmuted | muted → release sent nothing → unmuted | unmuted ✓ |
| button.3 | Capture_Game mute | 127, 0, 127 | unmuted | muted → release sent nothing → unmuted | unmuted ✓ |
| button.4 | Music mute | 127, 0, 127 | unmuted | muted → release sent nothing → unmuted | unmuted ✓ |
| button.5 | alerts mute | 127, 0, 127 | unmuted | muted → release sent nothing → unmuted | unmuted ✓ |
| key.5 | scenes.switch Chat | 127, 0 | Lobby | program = Chat, release sent nothing | Lobby ✓ |
| key.6 | scenes.switch Game | 127, 0 | Chat | program = Game, release sent nothing | Lobby ✓ |
| key.7 | scenes.switch Recording | 127, 0 | Game | program = Recording, release sent nothing | Lobby ✓ |
| key.4 | scenes.switch Lobby | 127, 0 | Lobby | already live: nothing sent, no note (by design) | — |

Bridge counters at the end: executed 32, failed 0; ignored counts the button/key releases
("release") and one unbound probe. Every fader press reported `sent: 1`; every button/key
press `ok: true`.

**Not exercised, by design** (would start capture or play sounds on the owner's OBS):
key.0 recording.status, key.1 recording.pause, key.2 replaybuffer.save, key.3
streaming.status, key.8–key.11 hotkeys (soundboard). Their request rendering is covered by
the golden vectors and the Rust plan tests instead. The two momentary LED flashes
(Replay Buffer Saved, Screenshot Taken) were not triggered for the same reason.

## Feedback — OBS → LED notes

| Event | Result |
| --- | --- |
| Initial paint after connect | 14 controlled controls, 14 notes; program scene Lobby, six mute states read, recording/paused/streaming/replay buffer false |
| ToggleInputMute Music → on | note button.4 velocity 127 "source Music muted" (notesSent 15) |
| ToggleInputMute Music → off | note button.4 velocity 0 "source Music unmuted" (16) |
| button.0..5 mute cycle | each press produced the matching note on its own button (127 when muted, 0 when unmuted) |
| SetInputVolume Music ×2 | volumeEvents 1 then 2, no notes sent, lastNote unchanged |
| SetCurrentProgramScene Chat | note key.5 127 "program scene is Chat", key.4 0 (notesSent +2) |
| SetCurrentProgramScene Game | note key.6 127, key.5 0 (+2) |
| SetCurrentProgramScene Recording | note key.7 127, key.6 0 (+2) |
| Restore Lobby | fb program scene Lobby, keys repainted, notesSent 38 |
| Transport → midi | owner false, lastIgnored "feedback owned by obs-midi-mg (MIDI transport)", notesSent frozen |
| Transport → websocket | owner true, lastIgnored null, all 14 controls repainted (+14) |

Timing note: OBS reports the new program scene to a GetCurrentProgramScene request at once,
but its CurrentProgramSceneChanged event arrived roughly 300–600 ms later (after the scene
transition), so a table that reads the LED note after 200 ms sees the previous state. The
first run of the scene rows showed exactly that; with a 600 ms wait all three real switches
lit the right key and cleared the previous one.

## Still open for the live table

- The Debian 12 run: needs the Linux build of the Tauri shell (packaging step) — the Electron
  build's Linux path is unchanged.
- A physical press-through on the deck (the bench firmware 2.8.1): the table drives the same
  command the renderer sends on a deck message, and the MIDI input path was measured
  separately (identity round-trip, listen running, note 40 LED on/off).
- Recording, pause, replay buffer, streaming and the soundboard hotkeys: to be pressed by the
  owner when the OBS outputs are inactive.
