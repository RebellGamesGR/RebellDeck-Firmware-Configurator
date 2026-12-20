/**
 * A2 — the transport-neutral OBS mapping.
 *
 * One binding says what a deck control does in OBS, and nothing about how it
 * gets there: `{ control: 'fader.0', action: 'sources.volume', target: { name: 'Music' } }`.
 * From that single model:
 *
 *   - the obs-midi-mg emitter (lib/obs-profile.ts) renders the MIDI profile, and
 *   - renderBridgeConfig() renders the WebSocket bridge config, and
 *   - the bridge in the main process (main/obs-bridge.ts) executes the same
 *     bindings as op-6 requests on the live connection.
 *
 * The catalog below has one row per entry of docs/PLUGIN-PARITY.md's 79-entry
 * list, in the same order — tests/obs-mapping.test.cjs parses that document and
 * refuses any drift. A row is a thing, a field of that thing and a value shape,
 * with the WebSocket verdict (a request, a polled request, an event, or none at
 * all — the two scale-filtering rows), settled against OBS 33.0.3 / 5.7.6.
 */

export type MappingSide = 'input' | 'output'

export type ValueShape = 'trigger' | 'toggle' | 'switch' | 'range' | 'json' | 'none'

/** How the WebSocket path can cover a parity row. */
export type ActionSupport = 'bridge' | 'event' | 'poll' | 'none' | 'not-applicable'

export type TargetThing =
  | 'none'
  | 'output'
  | 'studio'
  | 'scene'
  | 'sceneItem'
  | 'source'
  | 'transition'
  | 'filter'
  | 'hotkey'
  | 'profile'
  | 'collection'
  | 'deck'

export interface ObsTarget {
  /** source, scene, transition, hotkey, profile or collection name — the thing itself */
  name?: string
  /** filter name, when the thing needs both a source and a filter */
  filter?: string
  /** sub-field, enum choice, media action or JSON payload — whatever the action asks for */
  field?: string
  /** scene item id, for the SceneItems actions */
  itemId?: number
  /** range endpoints, when the action's default travel is wrong for the user's canvas */
  min?: number
  max?: number
  /** hotkey group (the plugin's "hotkey group"; obs-websocket's contextName) */
  group?: string
}

export interface ObsBinding {
  control: string
  action: string
  target?: ObsTarget
  /**
   * The LED's own choice, independent of the action — obs-midi-mg's output binding
   * folded into the same control. `lamp` is a row id from LED_STATES (the output
   * catalogue: mute status changed, scene status change, filter visibility, ...).
   * Absent = the LED follows the action's default state (DEFAULT_LED), which is
   * itself nil for an action with no state (a hotkey, Save Replay Buffer, volume).
   */
  lamp?: string
  /** The LED's target when it needs one different from the action's (e.g. mute another source). */
  lampTarget?: ObsTarget
}

export interface ObsMapping {
  bindings: ObsBinding[]
}

export interface TargetFieldSpec {
  key: 'name' | 'filter' | 'field' | 'itemId' | 'min' | 'max' | 'group'
  label: string
  kind: 'text' | 'number' | 'choice' | 'json'
  choices?: Array<{ value: string; label: string }>
  /** live names to offer from the connected OBS */
  suggest?: 'sources' | 'scenes'
  required?: boolean
  placeholder?: string
}

export interface RenderedRequest {
  requestType: string
  requestData?: Record<string, any>
}

export interface ObsActionSpec {
  id: string
  category: string
  entry: string
  side: MappingSide
  thing: TargetThing
  field: string
  shape: ValueShape
  support: ActionSupport
  /** the op-6 request the bridge sends, or the polled/primary request an output reads */
  wsRequest: string | null
  /** the event op-5 subscription covers the row with, or null when there is none */
  wsEvent: string | null
  /** the default deck-to-value conversion for range actions */
  range?: { min: number; max: number; unit?: string }
  /** what the target form asks for */
  fields?: TargetFieldSpec[]
  note?: string
}

const TRIGGER_ONLY: TargetFieldSpec[] = []

const MEDIA_ACTIONS: TargetFieldSpec['choices'] = [
  { value: 'play', label: 'Play' },
  { value: 'pause', label: 'Pause' },
  { value: 'restart', label: 'Restart' },
  { value: 'stop', label: 'Stop' },
  { value: 'next', label: 'Next' },
  { value: 'previous', label: 'Previous' },
]

const BLEND_MODES: TargetFieldSpec['choices'] = [
  { value: 'OBS_BLEND_NORMAL', label: 'Normal' },
  { value: 'OBS_BLEND_ADDITIVE', label: 'Additive' },
  { value: 'OBS_BLEND_SUBTRACT', label: 'Subtract' },
  { value: 'OBS_BLEND_SCREEN', label: 'Screen' },
  { value: 'OBS_BLEND_MULTIPLY', label: 'Multiply' },
  { value: 'OBS_BLEND_LIGHTEN', label: 'Lighten' },
  { value: 'OBS_BLEND_DARKEN', label: 'Darken' },
]

const BOUNDS_TYPES: TargetFieldSpec['choices'] = [
  { value: 'OBS_BOUNDS_STRETCH', label: 'Stretch to bounds' },
  { value: 'OBS_BOUNDS_SCALE_INNER', label: 'Scale to inner bounds' },
  { value: 'OBS_BOUNDS_SCALE_OUTER', label: 'Scale to outer bounds' },
  { value: 'OBS_BOUNDS_SCALE_TO_WIDTH', label: 'Scale to width' },
  { value: 'OBS_BOUNDS_SCALE_TO_HEIGHT', label: 'Scale to height' },
  { value: 'OBS_BOUNDS_MAX_ONLY', label: 'Max only' },
  { value: 'OBS_BOUNDS_NONE', label: 'No bounds' },
]

const TRANSFORM_FIELDS: TargetFieldSpec['choices'] = [
  { value: 'positionX', label: 'Position X' },
  { value: 'positionY', label: 'Position Y' },
  { value: 'cropLeft', label: 'Crop left' },
  { value: 'cropRight', label: 'Crop right' },
  { value: 'cropTop', label: 'Crop top' },
  { value: 'cropBottom', label: 'Crop bottom' },
  { value: 'scaleX', label: 'Scale X' },
  { value: 'scaleY', label: 'Scale Y' },
  { value: 'rotation', label: 'Rotation' },
  { value: 'alignment', label: 'Alignment' },
  { value: 'boundsWidth', label: 'Bounds width' },
  { value: 'boundsHeight', label: 'Bounds height' },
  { value: 'boundsAlignment', label: 'Bounds alignment' },
]

const SCENE_ITEM_FIELDS: TargetFieldSpec[] = [
  { key: 'name', label: 'Scene', kind: 'text', suggest: 'scenes', required: true },
  { key: 'itemId', label: 'Scene item ID', kind: 'number', required: true, placeholder: 'from OBS' },
]

const CANVAS_FIELDS: TargetFieldSpec[] = [
  { key: 'min', label: 'From (fader 0)', kind: 'number', placeholder: 'default below' },
  { key: 'max', label: 'To (fader 127)', kind: 'number', placeholder: 'default below' },
]

const SOURCE_FIELDS: TargetFieldSpec[] = [
  { key: 'name', label: 'Source', kind: 'text', suggest: 'sources', required: true, placeholder: 'audio source name' },
]

const SCENE_FIELDS: TargetFieldSpec[] = [
  { key: 'name', label: 'Scene', kind: 'text', suggest: 'scenes', required: true, placeholder: 'scene name' },
]

const FILTER_FIELDS: TargetFieldSpec[] = [
  { key: 'name', label: 'Source', kind: 'text', suggest: 'sources', required: true, placeholder: 'source with the filter' },
  { key: 'filter', label: 'Filter', kind: 'text', required: true, placeholder: 'filter name' },
]

function eventRow(id: string, category: string, entry: string, thing: TargetThing, field: string, wsEvent: string | null, pollRequest: string | null, note?: string): ObsActionSpec {
  return {
    id,
    category,
    entry,
    side: 'output',
    thing,
    field,
    shape: 'none',
    support: wsEvent ? 'event' : pollRequest ? 'poll' : 'none',
    wsRequest: pollRequest,
    wsEvent,
    note,
  }
}

/**
 * The 79 rows of docs/PLUGIN-PARITY.md, in the document's order. Every input
 * row with support 'bridge' can be turned into requests by renderRequests();
 * output rows name the event that covers them (A3 will subscribe to it) or the
 * request that must be polled, or neither.
 */
export const OBS_ACTIONS: ObsActionSpec[] = [
  { id: 'none.action', category: 'None', entry: 'No Action', side: 'input', thing: 'none', field: '', shape: 'none', support: 'not-applicable', wsRequest: null, wsEvent: null },
  { id: 'none.event', category: 'None', entry: 'No Event', side: 'output', thing: 'none', field: '', shape: 'none', support: 'not-applicable', wsRequest: null, wsEvent: null },

  { id: 'streaming.status', category: 'Streaming', entry: 'Streaming Status', side: 'input', thing: 'output', field: 'stream_state', shape: 'toggle', support: 'bridge', wsRequest: 'ToggleStream', wsEvent: null, note: 'A press toggles the stream; StartStream / StopStream exist if you need a fixed state.' },
  eventRow('streaming.statusChanged', 'Streaming', 'Streaming Status Changed', 'output', 'streaming', 'StreamStateChanged', null),

  { id: 'recording.status', category: 'Recording', entry: 'Recording Status', side: 'input', thing: 'output', field: 'record_state', shape: 'toggle', support: 'bridge', wsRequest: 'ToggleRecord', wsEvent: null },
  { id: 'recording.pause', category: 'Recording', entry: 'Pause Status', side: 'input', thing: 'output', field: 'pause_state', shape: 'toggle', support: 'bridge', wsRequest: 'ToggleRecordPause', wsEvent: null },
  eventRow('recording.statusChanged', 'Recording', 'Recording Status Changed', 'output', 'recording', 'RecordStateChanged', null),
  eventRow('recording.pauseChanged', 'Recording', 'Pause Status Changed', 'output', 'recording', 'RecordStateChanged', null, 'Same event, read the paused flag.'),

  { id: 'virtualcam.status', category: 'VirtualCamera', entry: 'Virtual Camera Status', side: 'input', thing: 'output', field: 'virtualcam_state', shape: 'toggle', support: 'bridge', wsRequest: 'ToggleVirtualCam', wsEvent: null },
  eventRow('virtualcam.statusChanged', 'VirtualCamera', 'Virtual Camera Status Changed', 'output', 'virtualcam', 'VirtualcamStateChanged', null),

  { id: 'replaybuffer.status', category: 'ReplayBuffer', entry: 'Replay Buffer Status', side: 'input', thing: 'output', field: 'replaybuffer_state', shape: 'toggle', support: 'bridge', wsRequest: 'ToggleReplayBuffer', wsEvent: null },
  { id: 'replaybuffer.save', category: 'ReplayBuffer', entry: 'Save Replay Buffer', side: 'input', thing: 'output', field: 'save', shape: 'trigger', support: 'bridge', wsRequest: 'SaveReplayBuffer', wsEvent: null },
  eventRow('replaybuffer.statusChanged', 'ReplayBuffer', 'Replay Buffer Status Changed', 'output', 'replaybuffer', 'ReplayBufferStateChanged', null),
  eventRow('replaybuffer.saved', 'ReplayBuffer', 'Replay Buffer Saved', 'output', 'replaybuffer', 'ReplayBufferSaved', null),

  { id: 'studiomode.status', category: 'StudioMode', entry: 'Studio Mode Status', side: 'input', thing: 'studio', field: 'enabled', shape: 'switch', support: 'bridge', wsRequest: 'SetStudioModeEnabled', wsEvent: null, note: 'A switch: fader above half (or button press) turns studio mode on, down turns it off.' },
  { id: 'studiomode.previewScene', category: 'StudioMode', entry: 'Change Studio Mode Preview Scene', side: 'input', thing: 'studio', field: 'preview_scene', shape: 'trigger', support: 'bridge', wsRequest: 'SetCurrentPreviewScene', wsEvent: null, fields: [{ key: 'name', label: 'Scene', kind: 'text', suggest: 'scenes', required: true, placeholder: 'preview scene name' }] },
  eventRow('studiomode.statusChanged', 'StudioMode', 'Studio Mode Status Changed', 'studio', 'enabled', 'StudioModeStateChanged', null),
  eventRow('studiomode.previewSceneChanged', 'StudioMode', 'Studio Mode Preview Scene Changed', 'studio', 'preview_scene', 'CurrentPreviewSceneChanged', null),

  { id: 'scenes.switch', category: 'Scenes', entry: 'Switch Scene', side: 'input', thing: 'scene', field: 'program', shape: 'trigger', support: 'bridge', wsRequest: 'SetCurrentProgramScene', wsEvent: null, fields: SCENE_FIELDS },
  { id: 'scenes.screenshot', category: 'Scenes', entry: 'Take Screenshot', side: 'input', thing: 'scene', field: 'screenshot', shape: 'trigger', support: 'bridge', wsRequest: 'SaveSourceScreenshot', wsEvent: null, fields: [{ key: 'name', label: 'Source', kind: 'text', suggest: 'sources', required: true, placeholder: 'source to capture' }, { key: 'field', label: 'Save to', kind: 'text', required: true, placeholder: 'C:/path/shot.png' }] },
  eventRow('scenes.switched', 'Scenes', 'Scene Switched', 'scene', 'program', 'CurrentProgramSceneChanged', null),
  eventRow('scenes.screenshotTaken', 'Scenes', 'Screenshot Taken', 'scene', 'screenshot', 'ScreenshotSaved', null),
  eventRow('scenes.statusChange', 'Scenes', 'Scene status change', 'scene', 'live', 'CurrentProgramSceneChanged', null, "The user's custom output: one comparison of the program scene per change, which is what lights the scene keys."),

  { id: 'sceneitems.position', category: 'SceneItems', entry: 'Position', side: 'input', thing: 'sceneItem', field: 'position', shape: 'range', support: 'bridge', wsRequest: 'SetSceneItemTransform', wsEvent: null, range: { min: 0, max: 1920, unit: 'px' }, fields: [...SCENE_ITEM_FIELDS, { key: 'field', label: 'Axis', kind: 'choice', choices: [{ value: 'positionX', label: 'X' }, { value: 'positionY', label: 'Y' }], required: true }, ...CANVAS_FIELDS] },
  { id: 'sceneitems.visibility', category: 'SceneItems', entry: 'Visibility', side: 'input', thing: 'sceneItem', field: 'enabled', shape: 'switch', support: 'bridge', wsRequest: 'SetSceneItemEnabled', wsEvent: null, fields: SCENE_ITEM_FIELDS },
  { id: 'sceneitems.locking', category: 'SceneItems', entry: 'Locking', side: 'input', thing: 'sceneItem', field: 'locked', shape: 'switch', support: 'bridge', wsRequest: 'SetSceneItemLocked', wsEvent: null, fields: SCENE_ITEM_FIELDS },
  { id: 'sceneitems.crop', category: 'SceneItems', entry: 'Crop', side: 'input', thing: 'sceneItem', field: 'crop', shape: 'range', support: 'bridge', wsRequest: 'SetSceneItemTransform', wsEvent: null, range: { min: 0, max: 1080, unit: 'px' }, fields: [...SCENE_ITEM_FIELDS, { key: 'field', label: 'Edge', kind: 'choice', choices: [{ value: 'cropLeft', label: 'Left' }, { value: 'cropRight', label: 'Right' }, { value: 'cropTop', label: 'Top' }, { value: 'cropBottom', label: 'Bottom' }], required: true }, ...CANVAS_FIELDS] },
  { id: 'sceneitems.alignment', category: 'SceneItems', entry: 'Alignment', side: 'input', thing: 'sceneItem', field: 'alignment', shape: 'range', support: 'bridge', wsRequest: 'SetSceneItemTransform', wsEvent: null, range: { min: 0, max: 10, unit: 'alignment' }, fields: SCENE_ITEM_FIELDS },
  { id: 'sceneitems.scale', category: 'SceneItems', entry: 'Scale', side: 'input', thing: 'sceneItem', field: 'scale', shape: 'range', support: 'bridge', wsRequest: 'SetSceneItemTransform', wsEvent: null, range: { min: 0.1, max: 4, unit: 'x' }, fields: [...SCENE_ITEM_FIELDS, { key: 'field', label: 'Axis', kind: 'choice', choices: [{ value: 'scaleX', label: 'X' }, { value: 'scaleY', label: 'Y' }], required: true }, ...CANVAS_FIELDS] },
  { id: 'sceneitems.scaleFiltering', category: 'SceneItems', entry: 'Scale Filtering', side: 'input', thing: 'sceneItem', field: 'scale_filter', shape: 'none', support: 'none', wsRequest: null, wsEvent: null, note: 'Not reachable over WebSocket: no v5 request sets it and GetSceneItemTransform has no scaleFilter field (5.7.6). Set it in OBS.' },
  { id: 'sceneitems.rotation', category: 'SceneItems', entry: 'Rotation', side: 'input', thing: 'sceneItem', field: 'rotation', shape: 'range', support: 'bridge', wsRequest: 'SetSceneItemTransform', wsEvent: null, range: { min: -180, max: 180, unit: 'degrees' }, fields: [...SCENE_ITEM_FIELDS, ...CANVAS_FIELDS] },
  { id: 'sceneitems.boundsType', category: 'SceneItems', entry: 'Bounding Box Type', side: 'input', thing: 'sceneItem', field: 'boundsType', shape: 'trigger', support: 'bridge', wsRequest: 'SetSceneItemTransform', wsEvent: null, fields: [...SCENE_ITEM_FIELDS, { key: 'field', label: 'Type', kind: 'choice', choices: BOUNDS_TYPES, required: true }] },
  { id: 'sceneitems.boundsSize', category: 'SceneItems', entry: 'Bounding Box Size', side: 'input', thing: 'sceneItem', field: 'bounds', shape: 'range', support: 'bridge', wsRequest: 'SetSceneItemTransform', wsEvent: null, range: { min: 0, max: 1920, unit: 'px' }, fields: [...SCENE_ITEM_FIELDS, { key: 'field', label: 'Side', kind: 'choice', choices: [{ value: 'boundsWidth', label: 'Width' }, { value: 'boundsHeight', label: 'Height' }], required: true }, ...CANVAS_FIELDS] },
  { id: 'sceneitems.boundsAlignment', category: 'SceneItems', entry: 'Bounding Box Alignment', side: 'input', thing: 'sceneItem', field: 'boundsAlignment', shape: 'range', support: 'bridge', wsRequest: 'SetSceneItemTransform', wsEvent: null, range: { min: 0, max: 10, unit: 'alignment' }, fields: SCENE_ITEM_FIELDS },
  { id: 'sceneitems.blendMode', category: 'SceneItems', entry: 'Blending Mode', side: 'input', thing: 'sceneItem', field: 'blendMode', shape: 'trigger', support: 'bridge', wsRequest: 'SetSceneItemBlendMode', wsEvent: null, fields: [...SCENE_ITEM_FIELDS, { key: 'field', label: 'Mode', kind: 'choice', choices: BLEND_MODES, required: true }] },
  eventRow('sceneitems.positionChanged', 'SceneItems', 'Position Changed', 'sceneItem', 'position', 'SceneItemTransformChanged', null),
  eventRow('sceneitems.visibilityChanged', 'SceneItems', 'Visibility Changed', 'sceneItem', 'enabled', 'SceneItemEnableStateChanged', null),
  eventRow('sceneitems.locked', 'SceneItems', 'Locked', 'sceneItem', 'locked', 'SceneItemLockStateChanged', null),
  eventRow('sceneitems.cropChanged', 'SceneItems', 'Crop Changed', 'sceneItem', 'crop', 'SceneItemTransformChanged', null),
  eventRow('sceneitems.realigned', 'SceneItems', 'Realigned', 'sceneItem', 'alignment', 'SceneItemTransformChanged', null),
  eventRow('sceneitems.scaleChanged', 'SceneItems', 'Scale Changed', 'sceneItem', 'scale', 'SceneItemTransformChanged', null),
  eventRow('sceneitems.scaleFilteringChanged', 'SceneItems', 'Scale Filtering Changed', 'sceneItem', 'scale_filter', null, null, 'Not reachable: no event exists and the value cannot be read to poll it.'),
  eventRow('sceneitems.rotated', 'SceneItems', 'Rotated', 'sceneItem', 'rotation', 'SceneItemTransformChanged', null),
  eventRow('sceneitems.boundsTypeChanged', 'SceneItems', 'Bounding Box Type Changed', 'sceneItem', 'boundsType', 'SceneItemTransformChanged', null),
  eventRow('sceneitems.boundsResized', 'SceneItems', 'Bounding Box Resized', 'sceneItem', 'bounds', 'SceneItemTransformChanged', null),
  eventRow('sceneitems.boundsRealigned', 'SceneItems', 'Bounding Box Realigned', 'sceneItem', 'boundsAlignment', 'SceneItemTransformChanged', null),
  eventRow('sceneitems.blendModeChanged', 'SceneItems', 'Blending Mode Changed', 'sceneItem', 'blendMode', 'SceneItemBlendModeChanged', null),

  { id: 'sources.volume', category: 'Sources', entry: 'Volume', side: 'input', thing: 'source', field: 'volume', shape: 'range', support: 'bridge', wsRequest: 'SetInputVolume', wsEvent: null, range: { min: -90, max: 0, unit: 'dB' }, fields: SOURCE_FIELDS, note: 'Decibels on both transports: ninety decibels across the fader, as the plugin profile does.' },
  { id: 'sources.mute', category: 'Sources', entry: 'Mute Status', side: 'input', thing: 'source', field: 'mute', shape: 'toggle', support: 'bridge', wsRequest: 'ToggleInputMute', wsEvent: null, fields: SOURCE_FIELDS },
  { id: 'sources.syncOffset', category: 'Sources', entry: 'Sync Offset', side: 'input', thing: 'source', field: 'sync_offset', shape: 'range', support: 'bridge', wsRequest: 'SetInputAudioSyncOffset', wsEvent: null, range: { min: -950, max: 950, unit: 'ms' }, fields: [...SOURCE_FIELDS, ...CANVAS_FIELDS] },
  { id: 'sources.monitor', category: 'Sources', entry: 'Monitor', side: 'input', thing: 'source', field: 'monitor', shape: 'switch', support: 'bridge', wsRequest: 'SetInputAudioMonitorType', wsEvent: null, fields: SOURCE_FIELDS, note: 'On above half travel (or button held): monitor and output. Off: monitoring off.' },
  { id: 'sources.mediaStatus', category: 'Sources', entry: 'Media Status', side: 'input', thing: 'source', field: 'media', shape: 'trigger', support: 'bridge', wsRequest: 'TriggerMediaInputAction', wsEvent: null, fields: [...SOURCE_FIELDS, { key: 'field', label: 'Action', kind: 'choice', choices: MEDIA_ACTIONS, required: true }] },
  { id: 'sources.customSettings', category: 'Sources', entry: 'Custom Source Settings', side: 'input', thing: 'source', field: 'settings', shape: 'json', support: 'bridge', wsRequest: 'SetInputSettings', wsEvent: null, fields: [...SOURCE_FIELDS, { key: 'field', label: 'Settings (JSON)', kind: 'json', required: true, placeholder: '{"key": "value"}' }] },
  eventRow('sources.volumeChanged', 'Sources', 'Volume Changed', 'source', 'volume', 'InputVolumeChanged', null),
  eventRow('sources.muteChanged', 'Sources', 'Mute Status Changed', 'source', 'mute', 'InputMuteStateChanged', null),
  eventRow('sources.syncOffsetChanged', 'Sources', 'Sync Offset Changed', 'source', 'sync_offset', 'InputAudioSyncOffsetChanged', null),
  eventRow('sources.monitorChanged', 'Sources', 'Monitor Changed', 'source', 'monitor', 'InputAudioMonitorTypeChanged', null),
  eventRow('sources.mediaStatusChanged', 'Sources', 'Media Status Changed', 'source', 'media', 'MediaInputPlaybackStarted', null, 'MediaInputPlaybackStarted / MediaInputPlaybackEnded; position needs polling.'),
  eventRow('sources.customSettingsChanged', 'Sources', 'Custom Source Settings Changed', 'source', 'settings', null, 'GetInputSettings', 'No event; poll GetInputSettings and compare.'),

  { id: 'transitions.current', category: 'Transitions', entry: 'Change Current Transition', side: 'input', thing: 'transition', field: 'current', shape: 'trigger', support: 'bridge', wsRequest: 'SetCurrentSceneTransition', wsEvent: null, fields: [{ key: 'name', label: 'Transition', kind: 'text', required: true, placeholder: 'transition name' }] },
  { id: 'transitions.tbar', category: 'Transitions', entry: 'Set Transition Bar (Studio Mode)', side: 'input', thing: 'transition', field: 'tbar', shape: 'range', support: 'bridge', wsRequest: 'SetTBarPosition', wsEvent: null, range: { min: 0, max: 1, unit: 'position' } },
  { id: 'transitions.customSettings', category: 'Transitions', entry: 'Custom Transition Settings', side: 'input', thing: 'transition', field: 'settings', shape: 'json', support: 'bridge', wsRequest: 'SetCurrentSceneTransitionSettings', wsEvent: null, fields: [{ key: 'field', label: 'Settings (JSON)', kind: 'json', required: true, placeholder: '{"duration": 300}' }] },
  eventRow('transitions.currentChanged', 'Transitions', 'Current Transition Changed', 'transition', 'current', 'CurrentSceneTransitionChanged', null),
  eventRow('transitions.tbarMoved', 'Transitions', 'Transition Bar Moved (Studio Mode)', 'transition', 'tbar', null, 'GetCurrentSceneTransitionCursor', 'No event; poll GetCurrentSceneTransitionCursor.'),
  eventRow('transitions.customSettingsChanged', 'Transitions', 'Custom Transition Settings Changed', 'transition', 'settings', 'CurrentSceneTransitionDurationChanged', null, 'The event carries duration only; full settings need polling.'),

  { id: 'filters.visibility', category: 'Filters', entry: 'Visibility', side: 'input', thing: 'filter', field: 'enabled', shape: 'switch', support: 'bridge', wsRequest: 'SetSourceFilterEnabled', wsEvent: null, fields: FILTER_FIELDS },
  { id: 'filters.reorder', category: 'Filters', entry: 'Reorder Filter Appearance', side: 'input', thing: 'filter', field: 'index', shape: 'range', support: 'bridge', wsRequest: 'SetSourceFilterIndex', wsEvent: null, range: { min: 0, max: 20, unit: 'index' }, fields: FILTER_FIELDS },
  { id: 'filters.customSettings', category: 'Filters', entry: 'Custom Filter Settings', side: 'input', thing: 'filter', field: 'settings', shape: 'json', support: 'bridge', wsRequest: 'SetSourceFilterSettings', wsEvent: null, fields: [...FILTER_FIELDS, { key: 'field', label: 'Settings (JSON)', kind: 'json', required: true, placeholder: '{"key": "value"}' }] },
  eventRow('filters.visibilityChanged', 'Filters', 'Visibility Changed', 'filter', 'enabled', 'SourceFilterEnableStateChanged', null),
  eventRow('filters.reordered', 'Filters', 'Filters Reordered', 'filter', 'index', null, 'GetSourceFilterList', 'No event; re-read GetSourceFilterList and compare index order.'),
  eventRow('filters.customSettingsChanged', 'Filters', 'Custom Filter Settings Changed', 'filter', 'settings', null, 'GetSourceFilter', 'No event; re-read GetSourceFilter and compare settings.'),

  { id: 'hotkeys.trigger', category: 'Hotkeys', entry: 'Activate Predefined Hotkey', side: 'input', thing: 'hotkey', field: 'trigger', shape: 'trigger', support: 'bridge', wsRequest: 'TriggerHotkeyByName', wsEvent: null, fields: [{ key: 'name', label: 'Hotkey name', kind: 'text', required: true, placeholder: 'from Settings → Hotkeys' }, { key: 'group', label: 'Hotkey group (optional)', kind: 'text', required: false, placeholder: 'Frontend' }] },
  eventRow('hotkeys.activated', 'Hotkeys', 'Hotkey Activated (Experimental)', 'hotkey', 'trigger', null, null, 'No v5 event exists — this is why the plugin calls it experimental.'),

  { id: 'profiles.change', category: 'Profiles', entry: 'Change Profiles', side: 'input', thing: 'profile', field: 'current', shape: 'trigger', support: 'bridge', wsRequest: 'SetCurrentProfile', wsEvent: null, fields: [{ key: 'name', label: 'Profile', kind: 'text', required: true, placeholder: 'profile name' }] },
  eventRow('profiles.changed', 'Profiles', 'Profile Changed', 'profile', 'current', 'CurrentProfileChanged', null),

  { id: 'collections.change', category: 'Collections', entry: 'Change Scene Collections', side: 'input', thing: 'collection', field: 'current', shape: 'trigger', support: 'bridge', wsRequest: 'SetCurrentSceneCollection', wsEvent: null, fields: [{ key: 'name', label: 'Scene collection', kind: 'text', required: true, placeholder: 'collection name' }] },
  eventRow('collections.changed', 'Collections', 'Scene Collection Changed', 'collection', 'current', 'CurrentSceneCollectionChanged', null),

  { id: 'midi.deviceConnection', category: 'MIDI', entry: 'Device Connection', side: 'input', thing: 'deck', field: 'connection', shape: 'none', support: 'not-applicable', wsRequest: null, wsEvent: null, note: "The bridge's own transport status replaces it." },
  { id: 'midi.deviceConnectionChanged', category: 'MIDI', entry: 'Device Connection Changed', side: 'output', thing: 'deck', field: 'connection', shape: 'none', support: 'not-applicable', wsRequest: null, wsEvent: null, note: 'Reported by the app, not by OBS.' },
]

const ACTIONS_BY_ID: Map<string, ObsActionSpec> = new Map(OBS_ACTIONS.map((spec) => [spec.id, spec]))

export function actionSpec(id: string): ObsActionSpec | null {
  return ACTIONS_BY_ID.get(id) || null
}

/** The input-side actions a control can be bound to, grouped by category in catalog order. */
export function bindableActions(): ObsActionSpec[] {
  return OBS_ACTIONS.filter((spec) => spec.side === 'input' && spec.support !== 'not-applicable')
}

export function actionLabel(spec: ObsActionSpec): string {
  return `${spec.category} · ${spec.entry}`
}

// ---- The LED side: which OBS output each lamp / pixel can show ----------------------------
//
// The plugin's output bindings, as LED choices: one per output row OBS WebSocket can
// actually observe. Two kinds:
//   state     — a boolean (or a name comparison) the deck shows steadily: muted, live,
//               recording, visible, playing, ...
//   momentary — an event with no on/off: the LED flashes briefly (Replay Buffer Saved,
//               Screenshot Taken).
// Rows that only carry a continuous or arbitrary value (volume, sync offset, transform
// numbers, custom settings, the T-bar, filter order) are not LED states: an LED cannot
// show "changed to 137". Rows with no WebSocket surface at all stay out too.

export interface LedStateSpec {
  /** the output row id from OBS_ACTIONS (eventRow ids) */
  id: string
  category: string
  label: string
  kind: 'state' | 'momentary'
  /** the target the LED needs (source, filter, scene + item, a name), when it needs one */
  fields?: TargetFieldSpec[]
  note?: string
}

export const LED_STATES: LedStateSpec[] = [
  { id: 'streaming.statusChanged', category: 'Streaming', label: 'Streaming Status Changed', kind: 'state', note: 'Lit while the stream is active.' },
  { id: 'recording.statusChanged', category: 'Recording', label: 'Recording Status Changed', kind: 'state', note: 'Lit while recording, including while paused.' },
  { id: 'recording.pauseChanged', category: 'Recording', label: 'Pause Status Changed', kind: 'state', note: 'Lit while the recording is paused.' },
  { id: 'virtualcam.statusChanged', category: 'VirtualCamera', label: 'Virtual Camera Status Changed', kind: 'state', note: 'Lit while the virtual camera is active.' },
  { id: 'replaybuffer.statusChanged', category: 'ReplayBuffer', label: 'Replay Buffer Status Changed', kind: 'state', note: 'Lit while the replay buffer is running.' },
  { id: 'replaybuffer.saved', category: 'ReplayBuffer', label: 'Replay Buffer Saved', kind: 'momentary', note: 'Flashes when the replay buffer is saved.' },
  { id: 'studiomode.statusChanged', category: 'StudioMode', label: 'Studio Mode Status Changed', kind: 'state', note: 'Lit while studio mode is enabled.' },
  { id: 'studiomode.previewSceneChanged', category: 'StudioMode', label: 'Studio Mode Preview Scene Changed', kind: 'state', fields: SCENE_FIELDS, note: 'Lit while the chosen scene is the studio-mode preview scene.' },
  { id: 'scenes.switched', category: 'Scenes', label: 'Scene Switched', kind: 'state', fields: SCENE_FIELDS, note: 'Lit while the chosen scene is the program scene.' },
  { id: 'scenes.statusChange', category: 'Scenes', label: 'Scene status change', kind: 'state', fields: SCENE_FIELDS, note: 'Lit while the chosen scene is the program scene (the plugin\'s own output).' },
  { id: 'scenes.screenshotTaken', category: 'Scenes', label: 'Screenshot Taken', kind: 'momentary', note: 'Flashes when OBS saves a screenshot.' },
  { id: 'sceneitems.visibilityChanged', category: 'SceneItems', label: 'Visibility Changed', kind: 'state', fields: SCENE_ITEM_FIELDS, note: 'Lit while the scene item is visible.' },
  { id: 'sceneitems.locked', category: 'SceneItems', label: 'Locked', kind: 'state', fields: SCENE_ITEM_FIELDS, note: 'Lit while the scene item is locked.' },
  { id: 'sources.muteChanged', category: 'Sources', label: 'Mute Status Changed', kind: 'state', fields: SOURCE_FIELDS, note: 'Lit while the source is muted.' },
  { id: 'sources.monitorChanged', category: 'Sources', label: 'Monitor Changed', kind: 'state', fields: SOURCE_FIELDS, note: 'Lit while monitoring is on (monitor and output, or monitor only).' },
  { id: 'sources.mediaStatusChanged', category: 'Sources', label: 'Media Status Changed', kind: 'state', fields: SOURCE_FIELDS, note: 'Lit while the media source is playing.' },
  { id: 'filters.visibilityChanged', category: 'Filters', label: 'Visibility Changed', kind: 'state', fields: FILTER_FIELDS, note: 'Lit while the filter is enabled.' },
  { id: 'transitions.currentChanged', category: 'Transitions', label: 'Current Transition Changed', kind: 'state', fields: [{ key: 'name', label: 'Transition', kind: 'text', required: true, placeholder: 'transition name' }], note: 'Lit while the chosen transition is the current one.' },
  { id: 'profiles.changed', category: 'Profiles', label: 'Profile Changed', kind: 'state', fields: [{ key: 'name', label: 'Profile', kind: 'text', required: true, placeholder: 'profile name' }], note: 'Lit while the chosen profile is the current one.' },
  { id: 'collections.changed', category: 'Collections', label: 'Scene Collection Changed', kind: 'state', fields: [{ key: 'name', label: 'Scene collection', kind: 'text', required: true, placeholder: 'collection name' }], note: 'Lit while the chosen scene collection is the current one.' },
]

const LED_BY_ID: Map<string, LedStateSpec> = new Map(LED_STATES.map((led) => [led.id, led]))

/** LED ids the first A3 build accepted (the input action ids) → the output rows they meant. */
const LEGACY_LAMP: Record<string, string> = {
  'sources.mute': 'sources.muteChanged',
  'scenes.switch': 'scenes.statusChange',
  'streaming.status': 'streaming.statusChanged',
  'recording.status': 'recording.statusChanged',
  'recording.pause': 'recording.pauseChanged',
  'replaybuffer.status': 'replaybuffer.statusChanged',
}

/** The LED each action shows by default, when the LED is not chosen separately. */
export const DEFAULT_LED: Record<string, string> = { ...LEGACY_LAMP }

export function ledStateSpec(id: string): LedStateSpec | null {
  return LED_BY_ID.get(id) || null
}

/** Accepts an LED id, a legacy id, or nothing; returns a valid LED id or null. */
export function normaliseLedId(id: unknown): string | null {
  if (typeof id !== 'string' || !id) return null
  const mapped = LEGACY_LAMP[id] || id
  return LED_BY_ID.has(mapped) ? mapped : null
}

export function ledLabel(spec: LedStateSpec): string {
  return `${spec.category} · ${spec.label}`
}

/** Which LED state a binding shows; null = the LED stays dark. */
export function ledStateOf(binding: Pick<ObsBinding, 'action' | 'lamp'>): string | null {
  const chosen = normaliseLedId(binding.lamp)
  if (chosen) return chosen
  // No explicit choice: an action with a default state shows that, anything else is dark.
  return normaliseLedId(DEFAULT_LED[binding.action])
}

/** The target the LED uses: its own when it has one, otherwise whatever the action targets. */
export function ledTargetOf(binding: Pick<ObsBinding, 'target' | 'lampTarget' | 'lamp'>): ObsTarget | undefined {
  if (binding.lamp && binding.lampTarget) return binding.lampTarget
  return binding.lampTarget || binding.target
}

/** The LED's required fields that are still empty. */
export function incompleteLedFields(binding: ObsBinding): string[] {
  const spec = ledStateSpec(ledStateOf(binding) || '')
  if (!spec || !spec.fields) return []
  const target = ledTargetOf(binding) || {}
  const missing: string[] = []
  for (const field of spec.fields) {
    if (!field.required) continue
    const value = (target as any)[field.key]
    if (field.key === 'itemId') {
      if (!Number.isInteger(Number(value)) || value === undefined || value === null || (value as any) === '') missing.push(field.label)
    } else if (value === undefined || value === null || value === '') missing.push(field.label)
  }
  return missing
}

// ---- The mapping object -----------------------------------------------------------------

export function normaliseObsMapping(raw: any): ObsMapping {
  const bindings: ObsBinding[] = []
  const seen = new Set<string>()
  for (const entry of Array.isArray(raw?.bindings) ? raw.bindings : []) {
    if (!entry || typeof entry.control !== 'string' || typeof entry.action !== 'string') continue
    // The encoder is deck-only (roadmap decision 10): it has no control reference here.
    if (!parseControl(entry.control)) continue
    if (seen.has(entry.control)) continue
    if (!actionSpec(entry.action)) continue
    seen.add(entry.control)
    const target = entry.target && typeof entry.target === 'object' ? entry.target : undefined
    const lamp = normaliseLedId(entry.lamp) || undefined
    const lampTarget = entry.lampTarget && typeof entry.lampTarget === 'object' ? entry.lampTarget : undefined
    const binding: ObsBinding = { control: entry.control, action: entry.action }
    if (target) binding.target = target
    if (lamp) binding.lamp = lamp
    if (lampTarget && lamp) binding.lampTarget = lampTarget
    bindings.push(binding)
  }
  return { bindings }
}

export function mappingOf(config: any): ObsMapping {
  return normaliseObsMapping(config?.obs)
}

export function bindingFor(mapping: ObsMapping, control: string): ObsBinding | null {
  return mapping.bindings.find((binding) => binding.control === control) || null
}

// ---- Deck layout and control names --------------------------------------------------------

export interface DeckLayout {
  masterFaders: number
  slaveFaders: number
  buttons: number
  keypadRows: number
  keypadCols: number
}

export function layoutOf(config: any): DeckLayout {
  const faders = (board: any) => (board?.faders && board.faders.enabled !== false ? Number(board.faders.count ?? 0) : 0)
  const buttons = config?.slave?.buttons && config.slave.buttons.enabled !== false ? Number(config.slave.buttons.count ?? 0) : 0
  const keypad = config?.slave?.keypad && config.slave.keypad.enabled !== false ? config.slave.keypad : null
  return {
    masterFaders: faders(config?.master),
    slaveFaders: config?.slave ? faders(config.slave) : 0,
    buttons,
    keypadRows: keypad ? Number(keypad.rows ?? 4) : 0,
    keypadCols: keypad ? Number(keypad.cols ?? 4) : 0,
  }
}

export type ControlKind = 'fader' | 'button' | 'key'

export interface ParsedControl {
  kind: ControlKind
  index: number
}

export function parseControl(ref: string): ParsedControl | null {
  const match = /^(fader|button|key)\.(\d+)$/.exec(String(ref || ''))
  if (!match) return null
  return { kind: match[1] as ControlKind, index: Number(match[2]) }
}

/** Control refs the configuration's hardware actually has, in a stable order. */
export function controlRefs(layout: DeckLayout): string[] {
  const refs: string[] = []
  for (let i = 0; i < layout.masterFaders; i += 1) refs.push(`fader.${i}`)
  for (let i = 0; i < layout.slaveFaders; i += 1) refs.push(`fader.${layout.masterFaders + i}`)
  for (let i = 0; i < layout.buttons; i += 1) refs.push(`button.${i}`)
  for (let i = 0; i < layout.keypadRows * layout.keypadCols; i += 1) refs.push(`key.${i}`)
  return refs
}

export function controlLabel(ref: string, layout: DeckLayout): string {
  const parsed = parseControl(ref)
  if (!parsed) return ref
  if (parsed.kind === 'fader') {
    if (parsed.index < layout.masterFaders) return `Master fader ${parsed.index + 1}`
    return `Slave fader ${parsed.index - layout.masterFaders + 1}`
  }
  if (parsed.kind === 'button') return `Button ${parsed.index + 1}`
  // Plain sequential names: Keypad 1..16. Row/column names (1-1, 1-2) read as if the
  // wiring order were the physical layout, which it need not be.
  return `Keypad ${parsed.index + 1}`
}

export function controlKind(ref: string): ControlKind | null {
  return parseControl(ref)?.kind ?? null
}

// ---- The MIDI each control sends (the mapping's input side) ------------------------------

export interface ControlMessage {
  control: string
  type: 'cc' | 'note'
  /** 0-based, exactly as the config stores it */
  channel: number
  number: number
}

/**
 * Which message each control sends, from `midi.mappings` — the same arithmetic
 * the generator writes into the firmware and obs-profile.ts writes into the plugin
 * file. One definition, so the bridge in main and the renderer's MIDI listener
 * cannot disagree about which note is which button.
 */
export function controlMessages(config: any): ControlMessage[] {
  const layout = layoutOf(config)
  const mappings = config?.midi?.mappings || {}
  const messages: ControlMessage[] = []

  if (mappings.master_faders) {
    for (let i = 0; i < layout.masterFaders; i += 1) {
      messages.push({ control: `fader.${i}`, type: 'cc', channel: Number(mappings.master_faders.channel ?? 0), number: Number(mappings.master_faders.base_cc ?? 21) + i })
    }
  }
  if (mappings.slave_faders) {
    for (let i = 0; i < layout.slaveFaders; i += 1) {
      messages.push({ control: `fader.${layout.masterFaders + i}`, type: 'cc', channel: Number(mappings.slave_faders.channel ?? 0), number: Number(mappings.slave_faders.base_cc ?? 24) + i })
    }
  }
  if (mappings.slave_buttons) {
    for (let i = 0; i < layout.buttons; i += 1) {
      messages.push({ control: `button.${i}`, type: 'note', channel: Number(mappings.slave_buttons.channel ?? 0), number: Number(mappings.slave_buttons.base_note ?? 60) + i })
    }
  }
  if (mappings.slave_keypad && layout.keypadRows * layout.keypadCols > 0) {
    const isCc = mappings.slave_keypad.type === 'cc'
    const keyNotes: number[] = Array.isArray(config?.slave?.keypad?.key_notes) ? config.slave.keypad.key_notes : []
    for (let index = 0; index < layout.keypadRows * layout.keypadCols; index += 1) {
      const fallback = (isCc ? Number(mappings.slave_keypad.base_cc ?? 20) : Number(mappings.slave_keypad.base_note ?? 36)) + index
      const value = typeof keyNotes[index] === 'number' ? keyNotes[index] : fallback
      messages.push({ control: `key.${index}`, type: isCc ? 'cc' : 'note', channel: Number(mappings.slave_keypad.channel ?? 0), number: value })
    }
  }
  return messages
}

export function messageFor(messages: ControlMessage[], control: string): ControlMessage | null {
  return messages.find((message) => message.control === control) || null
}

/** One MIDI message → which control, and its value (a note-off is a release, value 0). */
export function decodeDeckMessage(messages: ControlMessage[], bytes: ArrayLike<number>): { control: string; value: number } | null {
  if (!messages || !bytes || bytes.length < 3) return null
  const status = bytes[0] & 0xf0
  const channel = bytes[0] & 0x0f
  const data1 = bytes[1]
  const data2 = bytes[2]
  if (status !== 0xb0 && status !== 0x90 && status !== 0x80) return null
  const type = status === 0xb0 ? 'cc' : 'note'
  const value = status === 0x80 ? 0 : data2
  const match = messages.find((message) => message.type === type && message.channel === channel && message.number === data1)
  return match ? { control: match.control, value } : null
}

// ---- Target completeness and value shaping ---------------------------------------------

export function requiredFields(spec: ObsActionSpec): TargetFieldSpec[] {
  return (spec.fields || []).filter((field) => field.required)
}

export function incompleteFields(spec: ObsActionSpec, target: ObsTarget | undefined): string[] {
  const t = target || {}
  const missing: string[] = []
  for (const field of requiredFields(spec)) {
    const value = (t as any)[field.key]
    if (field.key === 'itemId') {
      if (!Number.isInteger(Number(value)) || Number(value) < 0 || value === undefined || value === null || (value as any) === '') missing.push(field.label)
    } else if (value === undefined || value === null || String(value).trim() === '') {
      missing.push(field.label)
    }
  }
  return missing
}

export function rangeFor(spec: ObsActionSpec, target: ObsTarget | undefined): { min: number; max: number; unit?: string } {
  const base = spec.range || { min: 0, max: 1 }
  const min = typeof target?.min === 'number' && Number.isFinite(target.min) ? target.min : base.min
  const max = typeof target?.max === 'number' && Number.isFinite(target.max) ? target.max : base.max
  return { min, max, unit: base.unit }
}

/** 0..127 → min..max, rounded to a tenth (dB, milliseconds and scale factors all want that). */
export function scaleRange(value: number, min: number, max: number): number {
  const clamped = Math.max(0, Math.min(127, Number(value) || 0))
  return Math.round((min + ((max - min) * clamped) / 127) * 10) / 10
}

export function shapeBoolean(value: number): boolean {
  return Number(value) >= 64
}

const MEDIA_ACTION_CONSTANTS: Record<string, string> = {
  play: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_PLAY',
  pause: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_PAUSE',
  restart: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_RESTART',
  stop: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_STOP',
  next: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_NEXT',
  previous: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_PREVIOUS',
}

function parseJsonField(raw: string | undefined, label: string): Record<string, any> | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

/**
 * The concrete op-6 requests for one action at one deck value (0..127). Returns
 * null when the target is incomplete or the action has no WebSocket surface —
 * the caller says why rather than sending something half-formed.
 */
export function renderRequests(spec: ObsActionSpec, target: ObsTarget | undefined, value: number): RenderedRequest[] | null {
  if (spec.side !== 'input' || spec.support !== 'bridge') return null
  if (incompleteFields(spec, target).length > 0) return null
  const t = target || {}
  const on = shapeBoolean(value)
  const range = rangeFor(spec, target)

  switch (spec.id) {
    case 'streaming.status':
      return [{ requestType: 'ToggleStream' }]
    case 'recording.status':
      return [{ requestType: 'ToggleRecord' }]
    case 'recording.pause':
      return [{ requestType: 'ToggleRecordPause' }]
    case 'virtualcam.status':
      return [{ requestType: 'ToggleVirtualCam' }]
    case 'replaybuffer.status':
      return [{ requestType: 'ToggleReplayBuffer' }]
    case 'replaybuffer.save':
      return [{ requestType: 'SaveReplayBuffer' }]
    case 'studiomode.status':
      return [{ requestType: 'SetStudioModeEnabled', requestData: { studioModeEnabled: on } }]
    case 'studiomode.previewScene':
      return [{ requestType: 'SetCurrentPreviewScene', requestData: { sceneName: t.name } }]
    case 'scenes.switch':
      return [{ requestType: 'SetCurrentProgramScene', requestData: { sceneName: t.name } }]
    case 'scenes.screenshot':
      return [{ requestType: 'SaveSourceScreenshot', requestData: { sourceName: t.name, imageFormat: imageFormatOf(t.field), imageFilePath: t.field } }]
    case 'sceneitems.position':
    case 'sceneitems.crop':
    case 'sceneitems.alignment':
    case 'sceneitems.scale':
    case 'sceneitems.rotation':
    case 'sceneitems.boundsSize':
    case 'sceneitems.boundsAlignment': {
      const field = transformFieldOf(spec, t)
      return [{ requestType: 'SetSceneItemTransform', requestData: sceneItemData(t, { [field]: scaleRange(value, range.min, range.max) }) }]
    }
    case 'sceneitems.boundsType':
      return [{ requestType: 'SetSceneItemTransform', requestData: sceneItemData(t, { boundsType: t.field }) }]
    case 'sceneitems.visibility':
      return [{ requestType: 'SetSceneItemEnabled', requestData: { ...sceneItemRef(t), sceneItemEnabled: on } }]
    case 'sceneitems.locking':
      return [{ requestType: 'SetSceneItemLocked', requestData: { ...sceneItemRef(t), sceneItemLocked: on } }]
    case 'sceneitems.blendMode':
      return [{ requestType: 'SetSceneItemBlendMode', requestData: { ...sceneItemRef(t), sceneItemBlendMode: t.field } }]
    case 'sources.volume':
      return [{ requestType: 'SetInputVolume', requestData: { inputName: t.name, inputVolumeDb: scaleRange(value, range.min, range.max) } }]
    case 'sources.mute':
      return [{ requestType: 'ToggleInputMute', requestData: { inputName: t.name } }]
    case 'sources.syncOffset':
      return [{ requestType: 'SetInputAudioSyncOffset', requestData: { inputName: t.name, inputAudioSyncOffset: Math.round(scaleRange(value, range.min, range.max)) } }]
    case 'sources.monitor':
      return [{ requestType: 'SetInputAudioMonitorType', requestData: { inputName: t.name, monitorType: on ? 'OBS_MONITORING_TYPE_MONITOR_AND_OUTPUT' : 'OBS_MONITORING_TYPE_NONE' } }]
    case 'sources.mediaStatus':
      return [{ requestType: 'TriggerMediaInputAction', requestData: { inputName: t.name, mediaAction: MEDIA_ACTION_CONSTANTS[String(t.field || 'play')] || MEDIA_ACTION_CONSTANTS.play } }]
    case 'sources.customSettings': {
      const settings = parseJsonField(t.field, 'inputSettings')
      if (!settings) return null
      return [{ requestType: 'SetInputSettings', requestData: { inputName: t.name, inputSettings: settings, overlay: true } }]
    }
    case 'transitions.current':
      return [{ requestType: 'SetCurrentSceneTransition', requestData: { transitionName: t.name } }]
    case 'transitions.tbar':
      return [{ requestType: 'SetTBarPosition', requestData: { position: Math.round(scaleRange(value, range.min, range.max) * 1000) / 1000, release: true } }]
    case 'transitions.customSettings': {
      const settings = parseJsonField(t.field, 'transitionSettings')
      if (!settings) return null
      return [{ requestType: 'SetCurrentSceneTransitionSettings', requestData: { transitionSettings: settings, overlay: true } }]
    }
    case 'filters.visibility':
      return [{ requestType: 'SetSourceFilterEnabled', requestData: { sourceName: t.name, filterName: t.filter, filterEnabled: on } }]
    case 'filters.reorder':
      return [{ requestType: 'SetSourceFilterIndex', requestData: { sourceName: t.name, filterName: t.filter, filterIndex: Math.round(scaleRange(value, range.min, range.max)) } }]
    case 'filters.customSettings': {
      const settings = parseJsonField(t.field, 'filterSettings')
      if (!settings) return null
      return [{ requestType: 'SetSourceFilterSettings', requestData: { sourceName: t.name, filterName: t.filter, filterSettings: settings, overlay: true } }]
    }
    case 'hotkeys.trigger':
      return [{ requestType: 'TriggerHotkeyByName', requestData: { hotkeyName: t.name, ...(t.group ? { contextName: t.group } : {}) } }]
    case 'profiles.change':
      return [{ requestType: 'SetCurrentProfile', requestData: { profileName: t.name } }]
    case 'collections.change':
      return [{ requestType: 'SetCurrentSceneCollection', requestData: { sceneCollectionName: t.name } }]
    default:
      return null
  }
}

function imageFormatOf(path: string | undefined): string {
  const match = /\.([a-z0-9]+)$/i.exec(String(path || ''))
  return match ? match[1].toLowerCase() : 'png'
}

function sceneItemRef(t: ObsTarget): Record<string, any> {
  return { sceneName: t.name, sceneItemId: Number(t.itemId) }
}

function sceneItemData(t: ObsTarget, transform: Record<string, any>): Record<string, any> {
  return { ...sceneItemRef(t), sceneItemTransform: transform }
}

const DEFAULT_TRANSFORM_FIELD: Record<string, string> = {
  'sceneitems.position': 'positionX',
  'sceneitems.crop': 'cropLeft',
  'sceneitems.alignment': 'alignment',
  'sceneitems.scale': 'scaleX',
  'sceneitems.rotation': 'rotation',
  'sceneitems.boundsSize': 'boundsWidth',
  'sceneitems.boundsAlignment': 'boundsAlignment',
}

function transformFieldOf(spec: ObsActionSpec, t: ObsTarget): string {
  const field = t.field && TRANSFORM_FIELDS.some((choice) => choice.value === t.field) ? t.field : null
  return field || DEFAULT_TRANSFORM_FIELD[spec.id] || 'positionX'
}

export interface BindingPlan {
  requests: RenderedRequest[]
  /** why nothing is sent, when nothing is */
  skipped: string | null
}

/**
 * Decide what one deck message does for one binding.
 *
 * Buttons and keys are momentary (press then release): triggers and toggles fire
 * on the press only, a switch sends on both edges. A fader is continuous: ranges
 * follow the travel, toggles and triggers fire on the rising edge across the
 * middle, a switch follows the threshold.
 */
export function planBinding(
  mapping: ObsMapping,
  control: string,
  value: number,
  previousValue: number | null = null,
): BindingPlan {
  const binding = bindingFor(mapping, control)
  if (!binding) return { requests: [], skipped: 'unbound' }
  const spec = actionSpec(binding.action)
  if (!spec) return { requests: [], skipped: 'unknown action' }
  // A key or button can be bound with no action at all when only its LED is wanted.
  if (spec.id === 'none.action') return { requests: [], skipped: 'no action: LED only' }
  if (spec.support !== 'bridge') return { requests: [], skipped: spec.support === 'none' ? 'not reachable over WebSocket' : `handled as ${spec.support}` }
  const missing = incompleteFields(spec, binding.target)
  if (missing.length) return { requests: [], skipped: `target incomplete: ${missing.join(', ')}` }

  const kind = controlKind(control)
  const isFader = kind === 'fader'
  const press = value > 0

  if (spec.shape === 'range') {
    if (!isFader && value === 0) return { requests: [], skipped: 'release' }
    const requests = renderRequests(spec, binding.target, value)
    return { requests: requests || [], skipped: requests ? null : 'could not render' }
  }
  if (spec.shape === 'json') {
    if (isFader) return { requests: [], skipped: 'a settings payload needs a button or a key' }
    if (!press) return { requests: [], skipped: 'release' }
    const requests = renderRequests(spec, binding.target, 127)
    return { requests: requests || [], skipped: requests ? null : 'the JSON payload is not valid' }
  }
  // trigger, toggle, switch
  if (isFader) {
    const wasOn = previousValue !== null && shapeBoolean(previousValue)
    const isOn = shapeBoolean(value)
    if (wasOn === isOn) return { requests: [], skipped: 'no edge' }
    if (!isOn && spec.shape !== 'switch') return { requests: [], skipped: 'no edge' }
    const requests = renderRequests(spec, binding.target, isOn ? 127 : 0)
    return { requests: requests || [], skipped: requests ? null : 'could not render' }
  }
  if (!press && spec.shape !== 'switch') return { requests: [], skipped: 'release' }
  const requests = renderRequests(spec, binding.target, press ? 127 : 0)
  return { requests: requests || [], skipped: requests ? null : 'could not render' }
}

// ---- The WebSocket bridge config — the second rendering ----------------------------------

export interface BridgeBinding {
  control: string
  controlLabel: string
  message: ControlMessage | null
  action: string
  actionEntry: string
  target: ObsTarget | null
  shape: ValueShape
  value: { from: [number, number]; to: [number, number]; unit?: string } | null
  requestType: string | null
  support: ActionSupport
  /** what the bridge sends at mid-travel (or on a press), so the file shows the real request */
  example: { value: number; requests: RenderedRequest[] } | null
  incomplete: string[]
  note?: string
}

export interface BridgeConfig {
  format: 'rebelldeck-obs-bridge'
  version: 1
  profile: string
  configuration: string
  transport: 'websocket'
  discovery: string
  generatedAt: string
  bindings: BridgeBinding[]
}

export function renderBridgeConfig(config: any, generatedAt = new Date().toISOString()): BridgeConfig {
  const layout = layoutOf(config)
  const messages = controlMessages(config)
  const mapping = mappingOf(config)
  const refs = controlRefs(layout)

  const bindings: BridgeBinding[] = []
  for (const control of refs) {
    const binding = bindingFor(mapping, control)
    if (!binding) continue
    const spec = actionSpec(binding.action)
    if (!spec) continue
    const target = binding.target || null
    const range = spec.shape === 'range' ? rangeFor(spec, target) : null
    const sampleValue = spec.shape === 'range' ? 64 : 127
    const requests = renderRequests(spec, target, sampleValue)
    bindings.push({
      control,
      controlLabel: controlLabel(control, layout),
      message: messageFor(messages, control),
      action: spec.id,
      actionEntry: actionLabel(spec),
      target,
      shape: spec.shape,
      value: range ? { from: [0, 127], to: [range.min, range.max], unit: range.unit } : null,
      requestType: spec.wsRequest,
      support: spec.support,
      example: requests ? { value: sampleValue, requests } : null,
      incomplete: incompleteFields(spec, target),
      ...(spec.note ? { note: spec.note } : {}),
    })
  }

  return {
    format: 'rebelldeck-obs-bridge',
    version: 1,
    profile: config?.obs_midi_mg?.profile_name || 'RebellDeck Profile',
    configuration: config?.metadata?.name || 'RebellDeck',
    transport: 'websocket',
    discovery: 'obs-studio/plugin_config/obs-websocket/config.json (local, read-only)',
    generatedAt,
    bindings,
  }
}

// ---- What the two outputs can carry, per binding (for the preview) -----------------------

export type MidiOutputKind =
  | 'volume'
  | 'mute'
  | 'sceneSwitch'
  | 'streamToggle'
  | 'recordToggle'
  | 'recordPause'
  | 'replayBufferToggle'
  | 'replayBufferSave'
  | 'virtualCamToggle'
  | 'studioModeToggle'
  | 'hotkey'
  | 'placeholder'

/**
 * Which obs-midi-mg action template a binding renders to. Only the actions whose
 * JSON was verified against a profile the plugin itself wrote are real templates
 * (volume 0x1301, mute 0x1302, scene switch 0x1101, stream 0x0101, record 0x0201,
 * record pause 0x0281); the plugin's remaining actions are left as a placeholder
 * for the user to pick after import, exactly as 2.8.x exported them.
 */
export function midiOutputKind(action: string): MidiOutputKind {
  switch (action) {
    case 'sources.volume':
      return 'volume'
    case 'sources.mute':
      return 'mute'
    case 'scenes.switch':
      return 'sceneSwitch'
    case 'streaming.status':
      return 'streamToggle'
    case 'recording.status':
      return 'recordToggle'
    case 'recording.pause':
      return 'recordPause'
    case 'replaybuffer.status':
      return 'replayBufferToggle'
    case 'replaybuffer.save':
      return 'replayBufferSave'
    case 'virtualcam.status':
      return 'virtualCamToggle'
    case 'studiomode.status':
      return 'studioModeToggle'
    case 'hotkeys.trigger':
      return 'hotkey'
    default:
      return 'placeholder'
  }
}

export interface FeedbackLastNote {
  control: string
  velocity: number
  reason: string
  at: number
}

/** A3 — what the diagnostics panel shows about feedback ownership and state. */
export interface FeedbackStatus {
  /** true only in WebSocket mode: the plugin owns feedback in MIDI mode */
  owner: boolean
  connected: boolean
  /** button and keypad controls whose state the bridge drives */
  controlled: number
  notesSent: number
  lastNote: FeedbackLastNote | null
  lastIgnored: string | null
  programScene: string | null
  muted: Record<string, boolean>
  /** the other boolean states the deck can show; null = not read yet */
  recording: boolean | null
  recordingPaused: boolean | null
  streaming: boolean | null
  replayBuffer: boolean | null
  virtualCam: boolean | null
  studioMode: boolean | null
  previewScene: string | null
  currentTransition: string | null
  currentProfile: string | null
  currentCollection: string | null
  volumeEvents: number
}

/** What the diagnostics panel shows about the bridge's execution of the mapping. */
export interface BridgeLast {
  control: string
  action: string
  requests: string[]
  ok: boolean
  code: number | null
  comment: string | null
  at: number
}

export interface BridgeStatus {
  bindings: number
  executed: number
  failed: number
  ignored: number
  last: BridgeLast | null
  lastIgnored: string | null
}

export const MIDI_OUTPUT_KINDS: Record<MidiOutputKind, { pluginActionId: number | null; label: string; needsUuid: 'sources' | 'scenes' | null; note?: string }> = {
  volume: { pluginActionId: 0x1301, label: 'Volume (dB, range on the value field)', needsUuid: 'sources' },
  mute: { pluginActionId: 0x1302, label: 'Mute Status (toggled from the incoming value)', needsUuid: 'sources' },
  sceneSwitch: { pluginActionId: 0x1101, label: 'Scene switch', needsUuid: 'scenes' },
  streamToggle: { pluginActionId: 0x0101, label: 'Streaming status (toggle)', needsUuid: null },
  recordToggle: { pluginActionId: 0x0201, label: 'Recording status (toggle)', needsUuid: null },
  recordPause: { pluginActionId: 0x0281, label: 'Pause status (toggle)', needsUuid: null },
  replayBufferToggle: { pluginActionId: 0x0401, label: 'Replay Buffer Status (toggle)', needsUuid: null },
  replayBufferSave: { pluginActionId: 0x0481, label: 'Save Replay Buffer', needsUuid: null },
  virtualCamToggle: { pluginActionId: 0x0301, label: 'Virtual Camera Status (toggle)', needsUuid: null },
  studioModeToggle: { pluginActionId: 0x1001, label: 'Studio Mode Status (toggle)', needsUuid: null },
  hotkey: { pluginActionId: 0x1601, label: 'Activate Predefined Hotkey (name + group)', needsUuid: null },
  placeholder: { pluginActionId: null, label: "The plugin's placeholder action — pick the action and target in obs-midi-mg after import", needsUuid: null },
}
