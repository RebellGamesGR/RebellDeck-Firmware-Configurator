# obs-midi-mg integration

This firmware is designed for **nhielost/obs-midi-mg**, not a proprietary OBS protocol. The source contract was checked against plugin **3.1.5**, commit `4525d692ffec83a1769fe659bae9aaf83619f57d`. This is source-level compatibility plus firmware host testing, not a completed OBS/hardware integration test.

## Device setup

Open Tools → obs-midi-mg Setup. In Preferences → MIDI Connection, select **MIDI 1.0 (24-bit)**. Enable the controller's Input Status and Output Status in Devices, selecting the actual enumerated MIDI port in each direction. The USB product string defaults to `RebellDeck v2 MIDI Interface`; use the port name shown by your system.

Leave **Throughput** without a destination. It forwards raw controller input; it is not OBS-authoritative state feedback. Firmware MIDI soft-thru is disabled independently. Leave message learning at **Not Listening for Messages...** when configuring normal bindings.

Create separate **Input Bindings** for commands and **Output Bindings** for feedback. Changing a binding's type clears its previous messages/actions, so select the direction first. Set the active preset's channel and identifiers explicitly; factory defaults below use channel 1.

## Commands: controller to OBS

### Six faders

Create one Input Binding per fader. Message Type is **Control Change**, Channel Fixed 1, Control # Fixed 21 through 26. Change **Value** from Fixed to **Depends on incoming value range**, with minimum 0 and maximum 127.

Action Category is **Sources**, Action **Volume**, with the intended audio source selected. Use **Volume Format = Percentage (%)**. Set Volume to **Depends on incoming value range**, minimum 0, maximum 100, and **Reference Field = Value** from the Message Condition.

This is linear gain percentage: MIDI 0 is silence, 127 is unity gain at 100 percent. A learned Value left Fixed only matches one fader position. The source contract does not make this a logarithmic physical-fader curve.

### Six strip buttons

For notes 60 through 65, create Input Bindings with **Type = Note On**, Channel Fixed 1, Note # Fixed to the relevant number, and **Velocity = Fixed 127**. Select **Sources → Mute Status**, the corresponding source, and Status **Toggled**.

The firmware sends Note On velocity 127 on press and an actual Note Off velocity 0 on release. Bind toggles to the press only. Do not use Toggle Note On/Off as press filtering. OBS remains the authority for mute state; source Status On means muted, not audible.

### Sixteen keypad keys

Keypad notes are 36 through 51, with the same Note On/channel/velocity press filter. Assign explicit actions as desired. One suggested layout is notes 36–39 for **Scenes → Switch Scene**, 40 for **Streaming → Streaming Status**, 41 for **Recording → Recording Status**, and 42 for microphone **Sources → Mute Status**.

For fixed program-scene selection, set **Use Studio Mode Preview (if enabled)? = Off**. The remaining keys are unassigned until you create bindings. Feedback IDs 52–55 and 70–72 are not physical command notes.

## Feedback: OBS to controller

Use Output Bindings driven by OBS events, not a raw command echo. A simple explicit setup uses two fixed bindings per Boolean state: one On event sends Control Change value **127**, one Off event sends value **0**. Channel is Fixed 1 and Control # is the destination below. Do not use 1 for true: the firmware's Boolean CC threshold is 64.

For each strip source, **Sources → Mute Status Changed**, Status Fixed On/Off, sends CC 60–65 respectively. On/127 means muted; Off/0 means unmuted.

**Streaming → Streaming Status Changed** sends CC 70; **Recording → Recording Status Changed** sends CC 71. Use successful STARTED/STOPPED events, not a controller start request. Recording pause is a separate plugin event and is not represented by CC 71 alone.

For the microphone source, **Sources → Mute Status Changed** sends CC 72 with the same muted polarity. If the microphone is also a strip source, add the extra CC 72 message to that source's existing output bindings.

For a compact Boolean Mapping, associate **On → 127** and **Off → 0**, with Reference Field set to the event's Status. The default list is On first, Off second: enter **127 then 0**, not the opposite. Paired fixed-event bindings avoid this ordering trap.

### Fader feedback and pickup

Optionally create **Sources → Volume Changed** Output Bindings using Percentage format. Set the event's Volume to Range 0–100 and the outgoing CC Value to Range 0–127, referencing Volume. Send to CC 21–26. This supplies the display/pickup target; it is not motor control. Gain above unity needs a deliberate separate range policy.

### Scenes and keypad lamps

Create four **Scenes → Scene Switched** Output Bindings, each scoped to program scene A, B, C or D. Send value 127 to CC 52, 53, 54 or 55 respectively. These update the scene label, not keypad flags. A false event does not clear the stored scene index; a fifth unassigned scene cannot be represented as “none of the four.”

If notes 36–39 are scene keys and should light one-hot, add explicit feedback messages to each scene binding: send 127 to the selected key's CC and 0 to the other three. Merely sending CC 52–55 does not light those keys. Likewise, send CC 40/41/42 separately if those keypad lamps should mirror stream/record/mic state in addition to status CC 70/71/72.

Select RGB Mode **OBS** to display those keypad states. The default Ripple mode remains a short local blink; it is not an OBS-state lamp mode. RGB retains the documented neutral fallback before recognised feedback. Individual scene/mute/status validity is separate in the beta UI; a traffic indicator is not a complete-state synchronisation receipt.

## Startup and reconnect limitations

The inspected plugin binding/device paths do **not** automatically send a complete OBS-state snapshot when the controller starts or reconnects. There is no RebellDeck handshake or documented full-state query in this integration. Unknown scene/mute/live/record/mic fields remain unknown until matching feedback arrives. Quiet, event-driven feedback is latched rather than declared disconnected after an arbitrary traffic timeout.

USB mounting resynchronises physical fader output; this is not an OBS-state request and can update a bound source to the physical level unless pickup already has an authoritative target. Do not initialise lamps by starting live streams or recordings. Use harmless test sources/scenes and obtain a separately designed state bridge if full startup synchronisation is required.

No supposedly importable plugin JSON profile is supplied: source UUIDs, ports, field modes and references must be set in your actual OBS collection. Export a working profile from the plugin UI after validating it there.

## Acceptance checks still requiring OBS and boards

Confirm one press performs one toggle and release performs none. Move every fader through both endpoints and its midpoint. Change mute, volume and program scenes using OBS itself and verify the corresponding feedback. Test unplug/reconnect, held-key recovery, pickup after external volume changes, and a fifth scene. Distinguish recording pause and failed start requests from successful recording/streaming events. Never mark startup full-state sync passed merely because the device is connected.

## Source references

The upstream plugin source at the pinned commit establishes these contracts:

- `src/messages/mmg-message-channel-voice.cpp`: channel conversion, exact status/note matching, CC range fields and MIDI 1.0 output values.
- `src/mmg-binding.cpp`: separate input/output binding directions and event-driven execution.
- `src/actions/mmg-action-sources.cpp`: source volume and authoritative mute state.
- `src/actions/mmg-action-stream.cpp`, `mmg-action-record.cpp`, `mmg-action-scenes.cpp`: successful state events and scene semantics.
- `src/mmg-midi.cpp`: MIDI mode, raw Throughput and reconnection paths.
- `src/mmg-config.cpp`, `src/mmg-signal.cpp`: binding setup/subscription, not a full-state snapshot.
- `src/mmg-params.h`, `src/mmg-states.cpp`, `src/mmg-mapping.h`: Boolean ordering, ranges and references.
- `data/locale/en-US.ini`: exact English UI labels.

Upstream: [obs-midi-mg 3.1.5 source](https://github.com/nhielost/obs-midi-mg/tree/4525d692ffec83a1769fe659bae9aaf83619f57d). Official help: [the author's documentation](https://nhielost.github.io).
