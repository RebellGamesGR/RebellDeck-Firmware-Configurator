# Plugin parity checklist

The user's requirement for 3.0: the WebSocket path must **eventually do everything their
obs-midi-mg build does**. That build is not stock — it is installed at
`C:\ProgramData\obs-studio\plugins\obs-midi-mg` and adds a *Scene status change* output — so the
list below is taken from that installation's own `data/locale/en-US.ini`, not from the upstream
project or from memory. Every action and every event the plugin exposes appears once.

The right-hand column is what OBS WebSocket v5 offers for it. Entries marked **VERIFY** could
not be matched with confidence and must be settled at implementation time, against the runtime
itself: `DescribeRequest` returns every request type the connected OBS actually has, which is
better evidence than any document, including this one. Do not treat a mapping here as proven.

**79 entries**, 7 needing verification. This is the acceptance list for A2 and A3, not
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
| SceneItems | Input | Scale Filtering | VERIFY | no obvious v5 request; check DescribeRequest on 33.0.3 |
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
| SceneItems | Output | Scale Filtering Changed | VERIFY | no obvious v5 event; may need polling |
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
| Sources | Output | Custom Source Settings Changed | VERIFY | may need polling via GetInputSettings |
| Transitions | Input | Change Current Transition | SetCurrentSceneTransition |  |
| Transitions | Input | Set Transition Bar (Studio Mode) | SetTBarPosition |  |
| Transitions | Input | Custom Transition Settings | SetCurrentSceneTransitionSettings |  |
| Transitions | Output | Current Transition Changed | CurrentSceneTransitionChanged |  |
| Transitions | Output | Transition Bar Moved (Studio Mode) | VERIFY | no v5 event; poll GetCurrentSceneTransitionCursor |
| Transitions | Output | Custom Transition Settings Changed | CurrentSceneTransitionDurationChanged | duration only; full settings need polling |
| Filters | Input | Visibility | SetSourceFilterEnabled |  |
| Filters | Input | Reorder Filter Appearance | SetSourceFilterIndex |  |
| Filters | Input | Custom Filter Settings | SetSourceFilterSettings | JSON |
| Filters | Output | Visibility Changed | SourceFilterEnableStateChanged |  |
| Filters | Output | Filters Reordered | VERIFY | no v5 event; re-read GetSourceFilterList |
| Filters | Output | Custom Filter Settings Changed | VERIFY | no v5 event; re-read GetSourceFilter |
| Hotkeys | Input | Activate Predefined Hotkey | TriggerHotkeyByName |  |
| Hotkeys | Output | Hotkey Activated (Experimental) | none | no v5 event — this is why it was experimental |
| Profiles | Input | Change Profiles | SetCurrentProfile |  |
| Profiles | Output | Profile Changed | CurrentProfileChanged |  |
| Collections | Input | Change Scene Collections | SetCurrentSceneCollection |  |
| Collections | Output | Scene Collection Changed | CurrentSceneCollectionChanged |  |
| MIDI | Input | Device Connection | not applicable | the bridge's own transport status replaces it |
| MIDI | Output | Device Connection Changed | not applicable | reported by the app, not by OBS |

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
  each key's base colour when its scene is not live, its active colour when it is. The detail to
  settle at implementation is studio mode: whether 'live' means the program scene only, or the
  preview scene as well, since a key can only show one of them.
