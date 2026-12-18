/**
 * A0 — the transport choice (MIDI through obs-midi-mg, or WebSocket direct) —
 * and A1's local discovery of OBS's WebSocket server.
 *
 * Nothing in this file touches the disk or a socket: the main process reads the
 * files and owns the connection, and hands the text in. That keeps the rules —
 * when to ask, what is preselected, where OBS keeps its settings on each
 * platform, what to tell a user whose WebSocket server is switched off — testable
 * without OBS installed, and keeps the one thing that must never happen (the app
 * writing into the user's OBS configuration) impossible from here.
 */

export type TransportMode = 'midi' | 'websocket'

export const TRANSPORT_LABELS: Record<TransportMode, string> = {
  midi: 'MIDI through obs-midi-mg',
  websocket: 'WebSocket direct',
}

export const TRANSPORT_DESCRIPTIONS: Record<TransportMode, string> = {
  midi: 'The plugin path exactly as 2.8.x works: the deck sends MIDI, obs-midi-mg answers and lights the lamps. Nothing new has to be enabled in OBS.',
  websocket: 'The app talks to OBS directly over its WebSocket server. No plugin needed for the deck to work — OBS must have its WebSocket server switched on.',
}

export interface TransportSettings {
  transport: TransportMode | null
  /** true only when the user asked for the choice to stick */
  remembered: boolean
}

export function isTransportMode(value: unknown): value is TransportMode {
  return value === 'midi' || value === 'websocket'
}

/** Anything unreadable, absent or unknown is "never answered" — never a guess. */
export function normaliseTransportSettings(raw: any): TransportSettings {
  const transport = isTransportMode(raw?.transport) ? (raw.transport as TransportMode) : null
  return { transport, remembered: transport !== null && raw?.remembered === true }
}

export type FirstRunReason = 'fresh-install' | 'existing-install' | 'not-remembered' | 'remembered'

export interface FirstRunDecision {
  /** true when the question must be shown (fresh install, or a choice that was not remembered) */
  ask: boolean
  /** what the dialog opens with; null means nothing is picked and the user must pick */
  preselected: TransportMode | null
  reason: FirstRunReason
}

/**
 * A0's rule, in one place:
 *  - a choice the user asked to remember is final until they change it;
 *  - a choice that was not remembered is asked again, with the last answer preselected;
 *  - a fresh install is asked with nothing preselected — nothing is guessed;
 *  - an existing 2.x install is pre-answered as MIDI, so it behaves as 2.8.x did.
 */
export function firstRunDecision(settings: TransportSettings, existingInstall: boolean): FirstRunDecision {
  if (settings.transport && settings.remembered) {
    return { ask: false, preselected: settings.transport, reason: 'remembered' }
  }
  if (settings.transport) {
    return { ask: true, preselected: settings.transport, reason: 'not-remembered' }
  }
  if (existingInstall) {
    return { ask: true, preselected: 'midi', reason: 'existing-install' }
  }
  return { ask: true, preselected: null, reason: 'fresh-install' }
}

/**
 * Which transport is in force right now. An existing install that has not
 * answered yet is MIDI: it keeps working the way it did before the question
 * exists. A fresh install that has not answered has none, because the question
 * is blocking it.
 */
export function effectiveTransport(settings: TransportSettings, existingInstall: boolean): TransportMode | null {
  if (settings.transport) return settings.transport
  return existingInstall ? 'midi' : null
}

export interface TransportInfo {
  transport: TransportMode | null
  remembered: boolean
  effective: TransportMode | null
  existingInstall: boolean
  /** which file in userData marked this as an existing install, or null for a fresh one */
  existingInstallMarker: string | null
  decision: FirstRunDecision
  pluginInstalled: boolean
  pluginPath: string | null
}

// ---- Where OBS keeps its files ---------------------------------------------------------

export interface ObsLocationInput {
  platform: string
  env: Record<string, string | undefined>
  home: string
}

const forward = (value: string) => value.replace(/\\/g, '/').replace(/\/+$/, '')

/** The directory OBS names `<config>` in its documentation, per platform. */
function obsConfigRoot(input: ObsLocationInput): string | null {
  const { platform, env, home } = input
  if (platform === 'win32') {
    if (env.APPDATA) return forward(env.APPDATA)
    if (env.USERPROFILE) return forward(`${env.USERPROFILE}/AppData/Roaming`)
    return null
  }
  if (platform === 'darwin') return home ? forward(`${home}/Library/Application Support`) : null
  if (env.XDG_CONFIG_HOME) return forward(env.XDG_CONFIG_HOME)
  return home ? forward(`${home}/.config`) : null
}

/**
 * `%APPDATA%/obs-studio/plugin_config/obs-websocket/config.json` on Windows,
 * `~/Library/Application Support/...` on macOS, `~/.config/...` on Linux.
 * Forward slashes on every platform: Node accepts them on Windows and the
 * renderer prints them as-is.
 */
export function obsWebSocketConfigPath(input: ObsLocationInput): string | null {
  const root = obsConfigRoot(input)
  if (!root) return null
  return `${root}/obs-studio/plugin_config/obs-websocket/config.json`
}

/**
 * Where OBS looks for plugins. The user's own obs-midi-mg is a custom build in
 * the all-users folder, so both the per-user and the system folder are checked:
 * the per-user one first, then ProgramData on Windows.
 */
export function obsPluginDirs(input: ObsLocationInput): string[] {
  const root = obsConfigRoot(input)
  const dirs: string[] = []
  if (root) dirs.push(`${root}/obs-studio/plugins`)
  if (input.platform === 'win32') {
    const programData = input.env.ProgramData || input.env.PROGRAMDATA || 'C:/ProgramData'
    dirs.push(`${forward(programData)}/obs-studio/plugins`)
  }
  return dirs
}

// ---- Reading what OBS wrote ------------------------------------------------------------

export const OBS_DEFAULT_PORT = 4455

export type ObsDiscoveryState = 'ok' | 'disabled' | 'needs-password' | 'missing'

export interface ObsDiscovery {
  state: ObsDiscoveryState
  configPath: string
  /** the port OBS is listening on (or would listen on when enabled) */
  port: number
  authRequired: boolean
  password: string | null
  guidance: ObsGuidance | null
}

export interface ObsGuidance {
  title: string
  steps: string[]
}

const NO_WRITE_NOTE = "The app never writes to OBS's files; turning the server back off is yours to do in OBS."

/**
 * Parse the text of OBS's obs-websocket config.json. `null` means the file is
 * not there (OBS has never written its WebSocket settings, or OBS is not
 * installed). Every branch that cannot connect carries the steps to fix it, so
 * the diagnostics panel can always say what to do next.
 */
export function readObsServerConfigText(text: string | null, configPath: string): ObsDiscovery {
  if (text === null) {
    return {
      state: 'missing',
      configPath,
      port: OBS_DEFAULT_PORT,
      authRequired: true,
      password: null,
      guidance: {
        title: 'OBS has not written its WebSocket settings yet',
        steps: [
          'Start OBS Studio once — it writes the settings file itself when it starts.',
          'Then open Tools → WebSocket Server Settings in OBS and tick "Enable WebSocket server".',
          'Come back here: the app re-reads OBS\'s settings every few seconds and connects on its own.',
          NO_WRITE_NOTE,
        ],
      },
    }
  }

  let parsed: any = null
  try {
    parsed = JSON.parse(text)
  } catch {
    parsed = null
  }
  if (!parsed || typeof parsed !== 'object') {
    return {
      state: 'missing',
      configPath,
      port: OBS_DEFAULT_PORT,
      authRequired: true,
      password: null,
      guidance: {
        title: "OBS's WebSocket settings file could not be read",
        steps: [
          `The file at ${configPath} is not valid JSON.`,
          'Open Tools → WebSocket Server Settings in OBS and press Apply — OBS rewrites the file.',
          NO_WRITE_NOTE,
        ],
      },
    }
  }

  const port = Number.isInteger(parsed.server_port) && parsed.server_port > 0 && parsed.server_port < 65536 ? parsed.server_port : OBS_DEFAULT_PORT
  const authRequired = parsed.auth_required !== false
  const password = typeof parsed.server_password === 'string' && parsed.server_password.length > 0 ? parsed.server_password : null
  const enabled = parsed.server_enabled === true

  if (!enabled) {
    return {
      state: 'disabled',
      configPath,
      port,
      authRequired,
      password,
      guidance: {
        title: "OBS's WebSocket server is switched off",
        steps: [
          'In OBS, open Tools → WebSocket Server Settings.',
          'Tick "Enable WebSocket server" and press Apply.',
          'Come back here — the app re-reads that setting on its own and connects without a restart.',
          NO_WRITE_NOTE,
        ],
      },
    }
  }

  if (authRequired && !password) {
    return {
      state: 'needs-password',
      configPath,
      port,
      authRequired,
      password: null,
      guidance: {
        title: 'OBS requires a password but none is stored',
        steps: [
          'In OBS, open Tools → WebSocket Server Settings.',
          'Press Apply (or set a new password, then Apply) so OBS writes the password to its settings file.',
          'Come back here — the app reads it from OBS\'s own file, so you never type it.',
          NO_WRITE_NOTE,
        ],
      },
    }
  }

  return { state: 'ok', configPath, port, authRequired, password, guidance: null }
}

/** True when the app cannot even open a socket because discovery said no. */
export function discoveryBlocksConnection(state: ObsDiscoveryState): boolean {
  return state !== 'ok'
}

// ---- What the diagnostics panel shows --------------------------------------------------

export interface ObsDiscoverySummary {
  state: ObsDiscoveryState
  configPath: string | null
  port: number
  authRequired: boolean
  /** the password was read from OBS's own settings file (the password itself never leaves main) */
  passwordAvailable: boolean
  pluginInstalled: boolean
  pluginPath: string | null
  guidance: ObsGuidance | null
}

export interface ObsSessionSummary {
  obsStudioVersion: string | null
  obsWebSocketVersion: string
  rpcVersion: number
  negotiatedRpcVersion: number
  authUsed: boolean
  identifiedAt: number
}

export interface ObsSnapshot {
  discovery: ObsDiscoverySummary
  connection: ObsConnectionSummary
  /** true while the last session's data is still on screen but the link is down */
  stale: boolean
  session: ObsSessionSummary | null
  obs: null | {
    version: string
    webSocketVersion: string
    rpcVersion: number
    platform: string
    platformDescription: string
    availableRequests: string[]
    fetchedAt: number
  }
  scenes: null | {
    count: number
    names: string[]
    /** scene name → scene UUID, which is what obs-midi-mg matches a scene on */
    uuids: Record<string, string>
    programScene: string | null
    programSceneItems: number | null
  }
  sources: null | { count: number; items: Array<{ name: string; kind: string; uuid: string }> }
  events: { total: number; last: null | { type: string; at: number }; counts: Record<string, number> }
  requests: { nextId: number; sent: number; matched: number; unmatched: number; pending: number; numericIdsEchoed: number }
  updatedAt: number
}

// ---- Connection states and what to do about them ---------------------------------------

export type ObsFailureReason =
  | 'obs-not-running'
  | 'server-disabled'
  | 'config-missing'
  | 'needs-password'
  | 'auth-failed'
  | 'timeout'
  | 'protocol'
  | 'closed'

export type ObsConnectionPhase = 'idle' | 'connecting' | 'identifying' | 'connected' | 'reconnecting' | 'unavailable'

export interface ObsConnectionSummary {
  phase: ObsConnectionPhase
  reason: ObsFailureReason | null
  detail: string | null
  attempts: number
  sessions: number
  connectedAt: number | null
  guidance: ObsGuidance | null
}

export function connectionGuidance(reason: ObsFailureReason | null, port: number): ObsGuidance | null {
  switch (reason) {
    case 'obs-not-running':
      return {
        title: `Nothing is listening on port ${port}`,
        steps: [
          'Start OBS Studio on this computer — the app connects to the same machine only.',
          `If OBS is already open, check Tools → WebSocket Server Settings: the server is enabled and the port is ${port}.`,
          'The app keeps trying in the background; it connects by itself when OBS answers.',
        ],
      }
    case 'auth-failed':
      return {
        title: 'OBS refused the password from its own settings file',
        steps: [
          'This usually means the settings file was edited while OBS was running, so OBS is still using the password it had in memory.',
          'In OBS, open Tools → WebSocket Server Settings and press Apply (or set a new password) so the file and OBS agree again.',
          'The app re-reads the file on its next attempt — no restart needed.',
        ],
      }
    case 'timeout':
      return {
        title: 'OBS accepted the connection but never finished the handshake',
        steps: [
          'OBS may still be loading its scene collection. The app retries on its own.',
          'If it keeps timing out, restart OBS and check Tools → WebSocket Server Settings.',
        ],
      }
    case 'protocol':
      return {
        title: 'This OBS speaks a different WebSocket protocol version',
        steps: [
          'The app speaks obs-websocket protocol 5 (RPC version 1).',
          'Update OBS to 28 or newer, or update the app.',
        ],
      }
    default:
      return null
  }
}

// ---- The parity list: the VERIFY rows, settled --------------------------------

export interface ParityVerifyRow {
  id: string
  category: string
  side: 'Input' | 'Output'
  entry: string
  /** the request an event-less output can be polled with, if one exists */
  pollRequest: string | null
  outcome: 'no-request' | 'poll'
  note: string
}

/**
 * The rows in docs/PLUGIN-PARITY.md marked VERIFY, as settled on 2026-12-18
 * against OBS 33.0.3 with obs-websocket 5.7.6: the request list is
 * GetVersion's `availableRequests` (151 entries), and "DescribeRequest" is not a
 * request type on that build (it answers 204, "Your request type is not valid").
 */
export const PARITY_VERIFY_ROWS: ParityVerifyRow[] = [
  {
    id: 'scene-items-scale-filtering',
    category: 'SceneItems',
    side: 'Input',
    entry: 'Scale Filtering',
    pollRequest: null,
    outcome: 'no-request',
    note: 'No v5 request sets it, and GetSceneItemTransform has no scaleFilter field on 5.7.6. Not reachable over WebSocket — set it in OBS.',
  },
  {
    id: 'scene-items-scale-filtering-changed',
    category: 'SceneItems',
    side: 'Output',
    entry: 'Scale Filtering Changed',
    pollRequest: null,
    outcome: 'no-request',
    note: 'No event exists, and the value is not readable, so it cannot even be polled. Set it in OBS.',
  },
  {
    id: 'sources-custom-settings-changed',
    category: 'Sources',
    side: 'Output',
    entry: 'Custom Source Settings Changed',
    pollRequest: 'GetInputSettings',
    outcome: 'poll',
    note: 'No event; poll GetInputSettings and compare the returned inputSettings.',
  },
  {
    id: 'transitions-tbar-moved',
    category: 'Transitions',
    side: 'Output',
    entry: 'Transition Bar Moved (Studio Mode)',
    pollRequest: 'GetCurrentSceneTransitionCursor',
    outcome: 'poll',
    note: 'No event; poll GetCurrentSceneTransitionCursor (answers transitionCursor).',
  },
  {
    id: 'filters-reordered',
    category: 'Filters',
    side: 'Output',
    entry: 'Filters Reordered',
    pollRequest: 'GetSourceFilterList',
    outcome: 'poll',
    note: 'No event; re-read GetSourceFilterList and compare index order.',
  },
  {
    id: 'filters-custom-settings-changed',
    category: 'Filters',
    side: 'Output',
    entry: 'Custom Filter Settings Changed',
    pollRequest: 'GetSourceFilter',
    outcome: 'poll',
    note: 'No event; re-read GetSourceFilter and compare its settings.',
  },
]

export interface SettledParityRow extends ParityVerifyRow {
  /** is the poll request (or, for a no-request row, nothing) present on the connected OBS? */
  available: boolean | null
}

/** `availableRequests` null means "no list yet", so nothing is claimed either way. */
export function settleParityVerify(availableRequests: string[] | null): SettledParityRow[] {
  const list = Array.isArray(availableRequests) ? new Set(availableRequests) : null
  return PARITY_VERIFY_ROWS.map((row) => ({
    ...row,
    available: row.pollRequest === null ? false : list ? list.has(row.pollRequest) : null,
  }))
}
