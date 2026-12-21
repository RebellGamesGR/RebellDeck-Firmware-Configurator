# Plugin parity checklist

The user's requirement for 3.0: the WebSocket path must **eventually do everything their
obs-midi-mg build does**. That build is not stock — it is installed at
`C:\ProgramData\obs-studio\plugins\obs-midi-mg` and adds a *Scene status change* output — so the
list below is taken from that installation's own `data/locale/en-US.ini`, not from the upstream
project or from memory. Every action and every event the plugin exposes appears once.

The right-hand column is what OBS WebSocket v5 offers for it. Entries marked **VERIFY** could
not be matched with confidence; they were settled in A1 against the live runtime, not by guesswork.
There is no `DescribeRequest` on obs-websocket 5.7.6 (that name answers code 204, "Your request
type is not valid"); the request-type list is `GetVersion`'s `availableRequests`, which returned
**151** entries on OBS 33.0.3 with obs-websocket 5.7.6. That list is captured in
`tests/fixtures/obs-5.7.6-available-requests.json`, and the app's OBS link diagnostics panel
(3.0.0-build1) re-checks each VERIFY row against whichever OBS it is connected to.

**79 entries**, 6 VERIFY rows (settled below). This is the acceptance list for A2 and A3, not
a plan: each row is a target the mapping model must be able to express and the bridge must be
able to drive, or a reason why it cannot.

| Category | Side | Plugin entry | Over WebSocket | Note |
| --- | --- | --- | --- | --- |
| None | Input | No Action | not applicable | the absence of an action |
| None | Output | No Event | not applicable | the absence of an event |
| Streaming | Input | Streaming Status | StartStream / StopStream / ToggleStream | the value picks which |
| Streaming | Output | Streaming Status Changed | StreamStateChanged |  |
| Recording | Input | Recording Status | StartRecord / StopRecord / ToggleRecord |  |
| Recording | Input | Pause Status | PauseRecord / ResumeRecord / ToggleRecordPause |  |
| Recording | Output | Recording Status Changed | RecordStateChanged |  |
| Recording | Output | Pause Status Changed | RecordStateChanged | same event, paused flag |
| VirtualCamera | Input | Virtual Camera Status | StartVirtualCam / StopVirtualCam / ToggleVirtualCam |  |
| VirtualCamera | Output | Virtual Camera Status Changed | VirtualcamStateChanged |  |
| ReplayBuffer | Input | Replay Buffer Status | StartReplayBuffer / StopReplayBuffer |  |
| ReplayBuffer | Input | Save Replay Buffer | SaveReplayBuffer |  |
| ReplayBuffer | Output | Replay Buffer Status Changed | ReplayBufferStateChanged |  |
| ReplayBuffer | Output | Replay Buffer Saved | ReplayBufferSaved |  |
| StudioMode | Input | Studio Mode Status | GetStudioModeEnabled / SetStudioModeEnabled |  |
| StudioMode | Input | Change Studio Mode Preview Scene | SetCurrentPreviewScene |  |
| StudioMode | Output | Studio Mode Status Changed | StudioModeStateChanged |  |
| StudioMode | Output | Studio Mode Preview Scene Changed | CurrentPreviewSceneChanged |  |
| Scenes | Input | Switch Scene | SetCurrentProgramScene |  |
| Scenes | Input | Take Screenshot | SaveSourceScreenshot |  |
| Scenes | Output | Scene Switched | CurrentProgramSceneChanged |  |
| Scenes | Output | Screenshot Taken | ScreenshotSaved |  |
| Scenes | Output | Scene status change | CurrentProgramSceneChanged (+ scene list) | the user's custom output: it reports each scene's status and that is what lights the keys. Confirmed by the user, 2026-12-18 |
| SceneItems | Input | Position | SetSceneItemTransform (positionX/Y) |  |
| SceneItems | Input | Visibility | SetSceneItemEnabled |  |
| SceneItems | Input | Locking | SetSceneItemLocked |  |
| SceneItems | Input | Crop | SetSceneItemTransform (crop*) |  |
| SceneItems | Input | Alignment | SetSceneItemTransform (alignment) |  |
| SceneItems | Input | Scale | SetSceneItemTransform (scaleX/Y) |  |
| SceneItems | Input | Scale Filtering | none | not reachable over WebSocket: no v5 request sets it, and `GetSceneItemTransform` carries no `scaleFilter` field (settled on 33.0.3 / 5.7.6) |
| SceneItems | Input | Rotation | SetSceneItemTransform (rotation) |  |
| SceneItems | Input | Bounding Box Type | SetSceneItemTransform (boundsType) |  |
| SceneItems | Input | Bounding Box Size | SetSceneItemTransform (bounds*) |  |
| SceneItems | Input | Bounding Box Alignment | SetSceneItemTransform (boundsAlignment) |  |
| SceneItems | Input | Blending Mode | SetSceneItemBlendMode |  |
| SceneItems | Output | Position Changed | SceneItemTransformChanged |  |
| SceneItems | Output | Visibility Changed | SceneItemEnableStateChanged |  |
| SceneItems | Output | Locked | SceneItemLockStateChanged |  |
| SceneItems | Output | Crop Changed | SceneItemTransformChanged |  |
| SceneItems | Output | Realigned | SceneItemTransformChanged |  |
| SceneItems | Output | Scale Changed | SceneItemTransformChanged |  |
| SceneItems | Output | Scale Filtering Changed | none | not reachable: no event exists, and the value cannot be read to poll it |
| SceneItems | Output | Rotated | SceneItemTransformChanged |  |
| SceneItems | Output | Bounding Box Type Changed | SceneItemTransformChanged |  |
| SceneItems | Output | Bounding Box Resized | SceneItemTransformChanged |  |
| SceneItems | Output | Bounding Box Realigned | SceneItemTransformChanged |  |
| SceneItems | Output | Blending Mode Changed | SceneItemBlendModeChanged |  |
| Sources | Input | Volume | SetInputVolume / GetInputVolume | decibels, as the deck already sends |
| Sources | Input | Mute Status | SetInputMute / ToggleInputMute |  |
| Sources | Input | Sync Offset | SetInputAudioSyncOffset |  |
| Sources | Input | Monitor | SetInputAudioMonitorType |  |
| Sources | Input | Media Status | TriggerMediaInputAction |  |
| Sources | Input | Custom Source Settings | SetInputSettings | JSON, so the app needs a per-source form |
| Sources | Output | Volume Changed | InputVolumeChanged |  |
| Sources | Output | Mute Status Changed | InputMuteStateChanged |  |
| Sources | Output | Sync Offset Changed | InputAudioSyncOffsetChanged |  |
| Sources | Output | Monitor Changed | InputAudioMonitorTypeChanged |  |
| Sources | Output | Media Status Changed | MediaInputPlaybackStarted / MediaInputPlaybackEnded | plus polling for position |
| Sources | Output | Custom Source Settings Changed | GetInputSettings (poll) | no event; poll and compare `inputSettings` — advertised by 5.7.6 |
| Transitions | Input | Change Current Transition | SetCurrentSceneTransition |  |
| Transitions | Input | Set Transition Bar (Studio Mode) | SetTBarPosition |  |
| Transitions | Input | Custom Transition Settings | SetCurrentSceneTransitionSettings |  |
| Transitions | Output | Current Transition Changed | CurrentSceneTransitionChanged |  |
| Transitions | Output | Transition Bar Moved (Studio Mode) | GetCurrentSceneTransitionCursor (poll) | no event; poll the cursor — advertised by 5.7.6, answers `transitionCursor` |
| Transitions | Output | Custom Transition Settings Changed | CurrentSceneTransitionDurationChanged | duration only; full settings need polling |
| Filters | Input | Visibility | SetSourceFilterEnabled |  |
| Filters | Input | Reorder Filter Appearance | SetSourceFilterIndex |  |
| Filters | Input | Custom Filter Settings | SetSourceFilterSettings | JSON |
| Filters | Output | Visibility Changed | SourceFilterEnableStateChanged |  |
| Filters | Output | Filters Reordered | GetSourceFilterList (poll) | no event; re-read and compare index order — advertised by 5.7.6 |
| Filters | Output | Custom Filter Settings Changed | GetSourceFilter (poll) | no event; re-read and compare settings — advertised by 5.7.6 |
| Hotkeys | Input | Activate Predefined Hotkey | TriggerHotkeyByName |  |
| Hotkeys | Output | Hotkey Activated (Experimental) | none | no v5 event — this is why it was experimental |
| Profiles | Input | Change Profiles | SetCurrentProfile |  |
| Profiles | Output | Profile Changed | CurrentProfileChanged |  |
| Collections | Input | Change Scene Collections | SetCurrentSceneCollection |  |
| Collections | Output | Scene Collection Changed | CurrentSceneCollectionChanged |  |
| MIDI | Input | Device Connection | not applicable | the bridge's own transport status replaces it |
| MIDI | Output | Device Connection Changed | not applicable | reported by the app, not by OBS |

## How the VERIFY rows were settled (A1, 2026-12-18)

Against OBS **33.0.3**, obs-websocket **5.7.6**, port 4455, auth on, on the development box:

- The Hello carried `obsStudioVersion: "33.0.3"`, `obsWebSocketVersion: "5.7.6"`, `rpcVersion: 1`.
- `GetVersion` answered with an `availableRequests` array of **151** request names. A
  `DescribeRequest` request answers `requestStatus.code: 204` ("Your request type is not valid"),
  so the list above comes from `GetVersion` rather than from a self-describe call.
- Integer `requestId`s are accepted and echoed back as JSON numbers.
- Of the six VERIFY rows, four are covered by polling an advertised request (listed above) and
  two — SceneItems · Scale Filtering and its Changed event — have no WebSocket surface at all:
  `GetSceneItemTransform` returns 20 fields and none of them is a scale filter.
- The app's OBS link diagnostics (`ObsDiagnosticsDialog`, 3.0.0-build1) reads the same list from
  the connected OBS and shows this verdict per row, so it is re-checked at run time rather than
  trusted from this document.

The captured list is committed as `tests/fixtures/obs-5.7.6-available-requests.json` and
`tests/obs-transport.test.cjs` asserts the six rows against it.

## How feedback is driven (A3)

The session subscribes to all non-high-volume events; what reaches the deck is the state the deck
can actually show, and only in WebSocket mode (obs-midi-mg owns it in MIDI mode):

| OBS event | What the bridge does with it |
| --- | --- |
| `InputMuteStateChanged` | a button or key bound to `Sources · Mute Status` gets its own note: 127 muted, 0 unmuted (white lamp + mixer mute box; a mute-bound key follows the same rule) |
| `CurrentProgramSceneChanged` | one comparison per program change: keys bound to `Scenes · Switch Scene` are on only while their scene is the program scene (active colour vs base colour) |
| `StreamStateChanged` | a key bound to `Streaming · Streaming Status` is on while the stream is active (initial state from `GetStreamStatus`) |
| `RecordStateChanged` | `Recording · Recording Status` follows `outputActive`; `Recording · Pause Status` follows `outputState` being `OBS_WEBSOCKET_OUTPUT_PAUSED` (initial state from `GetRecordStatus`) |
| `ReplayBufferStateChanged` | a key bound to `Replay Buffer · Replay Buffer Status` — or whose `lamp` names it — is on while the buffer is running (initial state from `GetReplayBufferStatus`; 604 reads as inactive) |
| `InputVolumeChanged` | observed and counted, never painted: the faders have no motors and the mixer's fader rows are the user's own positions |

Every bound key or button also chooses its LED independently of its action (the binding's
optional `lamp` field, the editor's **LED shows** selector, with its own `lampTarget` when it
needs one): unset it follows the action's default state, set it names one of the twenty output
rows OBS can observe — `LED_STATES` in `src/shared/obs-mapping.ts`, each naming an event or
polled request from the table above. Steady outputs light the LED; the two momentary ones
(`Replay Buffer Saved`, `Screenshot Taken`) flash it briefly. Outputs that carry only a
continuous or arbitrary value (volume, sync offset, transforms, custom settings, T-bar, filter
order) are not LED states, and the three rows with no WebSocket surface cannot be watched.

## How the WebSocket path covers the list (A2)

`configurator/src/shared/obs-mapping.ts` holds one catalog row per entry above, in the same
order; `tests/obs-mapping.test.cjs` parses this document and fails on any drift. Each row carries
a thing, a field and a value shape, and one verdict:

| Verdict | Rows | Meaning |
| --- | --- | --- |
| `bridge` | 36 | an input the bridge executes now as an op-6 request (`renderRequests`) |
| `event` | 32 | an output a v5 event covers (A3 subscribes and drives the lamps / keypad / mixer) |
| `poll` | 4 | no event; poll the advertised request named on the row (the four VERIFY rows above) |
| `none` | 3 | no WebSocket surface at all: SceneItems · Scale Filtering (input and changed) and Hotkeys · Activated (experimental) |
| `not-applicable` | 4 | No Action / No Event and the two MIDI device rows (the app reports its own transport) |

For the MIDI transport the same mapping renders the obs-midi-mg profile. The plugin matches
sources and scenes by UUID, so while the app is connected the exporter fills in real targets for
the actions whose JSON was verified against a profile the plugin itself wrote — Volume (0x1301),
Mute Status (0x1302), Scene switch (0x1101), Streaming status (0x0101), Recording status
(0x0201), Pause status (0x0281). Every other action stays the plugin's placeholder for the user
to choose after import, exactly as 2.8.x exported it.

## What this changes in the roadmap

- "All the features the plugin has" is 79 entries, not four. Milestone 1 should still start with
  the four that matter (source volume, mute, scene, media), but A2's model has to be shaped for
  the whole list from the start: a target is a *thing, a field of that thing, and a value shape* —
  not a hard-coded "volume".
- The custom build is a dependency of the MIDI path. If it is rebuilt and a scene-status
  behaviour changes, the MIDI route changes with it, so the equivalence test must run against
  this installation rather than a stock download.
- "Scene status change" is the user's own addition: it reports each scene's status, and that
  is what lights the keys today. So A3's feedback follows scene state, not only mute and volume —
  each key's base colour when its scene is not live, its active colour when it is. The user does
  not use studio mode, so 'live' is the program scene and nothing else - one comparison per
  program change, no preview handling to disambiguate.
