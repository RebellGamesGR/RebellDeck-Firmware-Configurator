import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { ObsWebSocketClient } from './obs-client'
import type { ObsClientFailure, ObsSessionInfo } from './obs-client'
import {
  obsWebSocketConfigPath,
  obsPluginDirs,
  readObsServerConfigText,
  connectionGuidance,
  OBS_DEFAULT_PORT,
} from '../shared/obs-transport'
import type {
  ObsDiscovery,
  ObsDiscoverySummary,
  ObsFailureReason,
  ObsSnapshot,
  ObsLocationInput,
  ObsConnectionSummary,
} from '../shared/obs-transport'
import type { ObsEventMessage } from '../shared/obs-ws-protocol'

export interface ObsServiceOptions {
  platform?: string
  env?: Record<string, string | undefined>
  home?: string
  /** injection points so the service can be driven in a suite without OBS installed */
  readTextFile?: (path: string) => string | null
  pathExists?: (path: string) => boolean
  retryInitialMs?: number
  retryMaxMs?: number
  requestTimeoutMs?: number
  connectTimeoutMs?: number
  /** delays before re-reading version/scenes/sources: OBS's first query fails while the scene collection loads */
  snapshotRetryDelaysMs?: number[]
  structureRefreshDebounceMs?: number
  now?: () => number
  log?: (line: string) => void
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * A1's bridge: discovery, the v5 client, and the snapshot the diagnostics panel
 * reads. It is deliberately free of Electron imports so the suite can run it
 * against a protocol-faithful local server, and so the main process holds
 * nothing but the IPC glue.
 *
 * Reconnect policy: every attempt re-reads OBS's settings file first, because
 * the server may have been switched on (or its password rewritten) while the app
 * was open. A failure keeps the previous snapshot on screen marked `stale`, and
 * the retry delay backs off from 1 s to 5 s. The request-id counter lives in the
 * client and is never reset, so an answer from before a drop cannot be matched
 * to a request sent after it.
 */
export class ObsService {
  private readonly platform: string
  private readonly env: Record<string, string | undefined>
  private readonly home: string
  private readonly readTextFile: (path: string) => string | null
  private readonly pathExists: (path: string) => boolean
  private readonly retryInitialMs: number
  private readonly retryMaxMs: number
  private readonly structureRefreshDebounceMs: number
  private readonly snapshotRetryDelaysMs: number[]
  private readonly now: () => number
  private readonly log: (line: string) => void
  private readonly client: ObsWebSocketClient
  private readonly listeners: Array<(snapshot: ObsSnapshot) => void> = []
  private readonly eventListeners: Array<(event: ObsEventMessage) => void> = []
  private timer: NodeJS.Timeout | null = null
  private structureTimer: NodeJS.Timeout | null = null
  private started = false
  private attempts = 0
  private sessionActive = false
  private hadSession = false
  private lastPort = OBS_DEFAULT_PORT
  private discovery: ObsDiscoverySummary = emptyDiscovery()
  private snapshot: ObsSnapshot

  constructor(options: ObsServiceOptions = {}) {
    this.platform = options.platform ?? process.platform
    this.env = options.env ?? process.env
    this.home = options.home ?? homedir()
    this.readTextFile = options.readTextFile ?? ((path: string) => {
      try {
        return readFileSync(path, 'utf-8')
      } catch {
        return null
      }
    })
    this.pathExists = options.pathExists ?? ((path: string) => existsSync(path))
    this.retryInitialMs = options.retryInitialMs ?? 1000
    this.retryMaxMs = options.retryMaxMs ?? 5000
    this.structureRefreshDebounceMs = options.structureRefreshDebounceMs ?? 350
    this.snapshotRetryDelaysMs = options.snapshotRetryDelaysMs ?? [0, 400, 900]
    this.now = options.now ?? (() => Date.now())
    this.log = options.log ?? (() => {})
    this.client = new ObsWebSocketClient({
      requestTimeoutMs: options.requestTimeoutMs ?? 5000,
      connectTimeoutMs: options.connectTimeoutMs ?? 6000,
      log: (line) => this.log(line),
    })
    this.snapshot = {
      discovery: this.discovery,
      connection: { phase: 'idle', reason: null, detail: null, attempts: 0, sessions: 0, connectedAt: null, guidance: null },
      stale: false,
      session: null,
      obs: null,
      scenes: null,
      sources: null,
      events: { total: 0, last: null, counts: {} },
      requests: { nextId: 1, sent: 0, matched: 0, unmatched: 0, pending: 0, numericIdsEchoed: 0 },
      updatedAt: this.now(),
    }
  }

  onStatus(listener: (snapshot: ObsSnapshot) => void): void {
    this.listeners.push(listener)
  }

  /** Every op-5 event the subscription receives, for the feedback engine. */
  onEvent(listener: (event: ObsEventMessage) => void): void {
    this.eventListeners.push(listener)
  }

  /** True once the handshake completed on the current socket. */
  isConnected(): boolean {
    return this.sessionActive
  }

  /**
   * One op-6 request on the live connection, for the bridge. Never throws: a lost
   * connection or a timeout comes back as `{ ok: false }` with the reason, so a
   * button press during an OBS restart is a counted failure rather than an
   * unhandled rejection.
   */
  async send(requestType: string, requestData?: unknown): Promise<{ ok: boolean; code: number; comment: string | null; data: Record<string, any> | null }> {
    try {
      const result = await this.client.request(requestType, requestData)
      return { ok: result.ok, code: result.code, comment: result.comment, data: result.data }
    } catch (error: any) {
      return { ok: false, code: -1, comment: String(error?.message || error), data: null }
    }
  }

  /** Send this OBS message to every listener (the main process forwards it to the window). */
  private publish(): void {
    this.snapshot.updatedAt = this.now()
    const snapshot = this.getSnapshot()
    for (const listener of this.listeners) {
      try {
        listener(snapshot)
      } catch {
        /* a listener must not stop the reconnect loop */
      }
    }
  }

  getSnapshot(): ObsSnapshot {
    const stats = this.client.getStats()
    return {
      ...this.snapshot,
      discovery: this.discovery,
      events: {
        total: stats.eventsTotal,
        last: stats.lastEvent ? { type: stats.lastEvent.type, at: stats.lastEvent.at } : null,
        counts: stats.eventsByType,
      },
      requests: {
        nextId: stats.nextRequestId,
        sent: stats.requestsSent,
        matched: stats.responsesMatched,
        unmatched: stats.responsesUnmatched,
        pending: stats.pendingRequests,
        numericIdsEchoed: stats.numericIdsEchoed,
      },
    }
  }

  start(): void {
    if (this.started) return
    this.started = true
    this.client.on('event', (event) => this.handleEvent(event))
    this.client.on('closed', (failure) => this.onClientClosed(failure))
    void this.runAttempt()
  }

  stop(): void {
    this.started = false
    this.sessionActive = false
    if (this.timer) clearTimeout(this.timer)
    if (this.structureTimer) clearTimeout(this.structureTimer)
    this.timer = null
    this.structureTimer = null
    this.client.disconnect()
  }

  /** Re-read OBS's settings now, drop any connection and try once, settling when the attempt finishes. */
  async refresh(): Promise<ObsSnapshot> {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.attempts = 0
    this.sessionActive = false
    this.client.disconnect()
    if (this.started) await this.runAttempt()
    else await this.attempt()
    return this.getSnapshot()
  }

  private async runAttempt(): Promise<boolean> {
    const ok = await this.attempt()
    if (!ok && this.started) this.scheduleNext()
    return ok
  }

  private scheduleNext(): void {
    if (!this.started) return
    if (this.timer) clearTimeout(this.timer)
    const exponent = Math.min(Math.max(this.attempts - 1, 0), 3)
    const wait = Math.min(this.retryMaxMs, this.retryInitialMs * 2 ** exponent)
    this.timer = setTimeout(() => {
      this.timer = null
      void this.runAttempt()
    }, wait)
  }

  private discover(): { discovery: ObsDiscovery | null; summary: ObsDiscoverySummary } {
    const location: ObsLocationInput = { platform: this.platform, env: this.env, home: this.home }
    const configPath = obsWebSocketConfigPath(location)
    const discovery = configPath ? readObsServerConfigText(this.readTextFile(configPath), configPath) : null
    let pluginPath: string | null = null
    for (const dir of obsPluginDirs(location)) {
      const candidate = `${dir}/obs-midi-mg`
      if (this.pathExists(candidate)) {
        pluginPath = candidate
        break
      }
    }
    const summary: ObsDiscoverySummary = {
      state: discovery ? discovery.state : 'missing',
      configPath,
      port: discovery ? discovery.port : OBS_DEFAULT_PORT,
      authRequired: discovery ? discovery.authRequired : true,
      passwordAvailable: Boolean(discovery?.password),
      pluginInstalled: pluginPath !== null,
      pluginPath,
      guidance: discovery ? discovery.guidance : null,
    }
    return { discovery, summary }
  }

  private async attempt(): Promise<boolean> {
    if (!this.started) return false
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    const { discovery, summary } = this.discover()
    this.discovery = summary
    this.lastPort = summary.port

    if (!discovery || discovery.state !== 'ok') {
      const reason: ObsFailureReason =
        summary.state === 'disabled' ? 'server-disabled' : summary.state === 'needs-password' ? 'needs-password' : 'config-missing'
      this.snapshot.connection = {
        phase: 'unavailable',
        reason,
        detail: summary.guidance?.title ?? 'OBS WebSocket settings could not be read.',
        attempts: this.attempts,
        sessions: this.client.getStats().sessions,
        connectedAt: this.snapshot.connection.connectedAt,
        guidance: summary.guidance,
      }
      this.snapshot.stale = this.snapshot.obs !== null
      this.publish()
      return false
    }

    this.attempts += 1
    this.snapshot.connection = {
      phase: this.hadSession || this.attempts > 1 ? 'reconnecting' : 'connecting',
      reason: null,
      detail:
        (this.hadSession || this.attempts > 1 ? 'Reconnecting' : 'Connecting') +
        ` to OBS on port ${discovery.port}` +
        (this.attempts > 1 ? ` (attempt ${this.attempts})` : '') +
        '…',
      attempts: this.attempts,
      sessions: this.client.getStats().sessions,
      connectedAt: this.snapshot.connection.connectedAt,
      guidance: null,
    }
    this.publish()

    try {
      const session = await this.client.connect({ url: `ws://127.0.0.1:${discovery.port}`, password: discovery.password })
      await this.onIdentified(session)
      return true
    } catch (error: any) {
      const failure: ObsClientFailure = error?.failure ?? { reason: 'closed', detail: String(error?.message || error) }
      this.applyFailure(failure)
      return false
    }
  }

  private async onIdentified(session: ObsSessionInfo): Promise<void> {
    this.sessionActive = true
    this.hadSession = true
    this.attempts = 0
    this.snapshot.session = {
      obsStudioVersion: session.obsStudioVersion,
      obsWebSocketVersion: session.obsWebSocketVersion,
      rpcVersion: session.rpcVersion,
      negotiatedRpcVersion: session.negotiatedRpcVersion,
      authUsed: session.authUsed,
      identifiedAt: session.identifiedAt,
    }
    this.snapshot.connection = {
      phase: 'connected',
      reason: null,
      detail: `Connected to OBS ${session.obsStudioVersion || '(version unknown)'} over obs-websocket ${session.obsWebSocketVersion} on port ${this.lastPort}.`,
      attempts: 0,
      sessions: this.client.getStats().sessions,
      connectedAt: session.identifiedAt,
      guidance: null,
    }
    this.log(`obs: identified session ${this.client.getStats().sessions} (obs ${session.obsStudioVersion ?? '?'}, ws ${session.obsWebSocketVersion})`)
    await this.fetchSnapshot()
    this.snapshot.stale = false
    this.publish()
  }

  private async fetchSnapshot(): Promise<void> {
    let lastError: unknown = null
    for (const wait of this.snapshotRetryDelaysMs) {
      if (wait > 0) await delay(wait)
      if (!this.sessionActive) return
      try {
        const version = await this.client.request('GetVersion')
        if (!version.ok) throw new Error(version.comment || `GetVersion answered ${version.code}`)
        const sceneList = await this.client.request('GetSceneList')
        if (!sceneList.ok) throw new Error(sceneList.comment || `GetSceneList answered ${sceneList.code}`)
        const inputList = await this.client.request('GetInputList')
        if (!inputList.ok) throw new Error(inputList.comment || `GetInputList answered ${inputList.code}`)

        this.applyVersion(version.data || {})
        this.applyScenes(sceneList.data || {})
        this.applySources(inputList.data || {})

        const programScene = this.snapshot.scenes?.programScene
        if (programScene) await this.refreshProgramSceneItems(programScene)
        return
      } catch (error) {
        lastError = error
      }
    }
    const message = String((lastError as any)?.message || lastError || 'unknown error')
    this.snapshot.connection.detail = `Connected, but the version and scene list could not be read: ${message}`
    this.log(`obs: snapshot failed: ${message}`)
  }

  private applyVersion(data: Record<string, any>): void {
    const available = Array.isArray(data.availableRequests) ? data.availableRequests.map(String) : []
    this.snapshot.obs = {
      version: String(data.obsVersion ?? ''),
      webSocketVersion: String(data.obsWebSocketVersion ?? ''),
      rpcVersion: Number.isInteger(data.rpcVersion) ? data.rpcVersion : 0,
      platform: String(data.platform ?? ''),
      platformDescription: String(data.platformDescription ?? ''),
      availableRequests: available,
      fetchedAt: this.now(),
    }
  }

  private applyScenes(data: Record<string, any>): void {
    const raw: any[] = Array.isArray(data.scenes) ? [...data.scenes] : []
    raw.sort((a, b) => (a.sceneIndex ?? 0) - (b.sceneIndex ?? 0))
    const uuids: Record<string, string> = {}
    for (const scene of raw) {
      if (typeof scene.sceneName === 'string' && typeof scene.sceneUuid === 'string') uuids[scene.sceneName] = scene.sceneUuid
    }
    this.snapshot.scenes = {
      count: raw.length,
      names: raw.map((s) => String(s.sceneName)),
      uuids,
      programScene: typeof data.currentProgramSceneName === 'string' ? data.currentProgramSceneName : null,
      programSceneItems: this.snapshot.scenes?.programSceneItems ?? null,
    }
  }

  private applySources(data: Record<string, any>): void {
    const inputs: any[] = Array.isArray(data.inputs) ? data.inputs : []
    this.snapshot.sources = {
      count: inputs.length,
      items: inputs.map((i) => ({ name: String(i.inputName), kind: String(i.inputKind), uuid: String(i.inputUuid ?? '') })),
    }
  }

  private async refreshProgramSceneItems(sceneName: string): Promise<void> {
    try {
      const items = await this.client.request('GetSceneItemList', { sceneName })
      if (items.ok && Array.isArray(items.data?.sceneItems) && this.snapshot.scenes) {
        this.snapshot.scenes.programSceneItems = items.data.sceneItems.length
      }
    } catch {
      /* the count is a nicety; a lost connection is handled by the closed handler */
    }
  }

  private async refreshStructure(): Promise<void> {
    if (!this.sessionActive) return
    try {
      const sceneList = await this.client.request('GetSceneList')
      if (sceneList.ok) this.applyScenes(sceneList.data || {})
      const inputList = await this.client.request('GetInputList')
      if (inputList.ok) this.applySources(inputList.data || {})
      const programScene = this.snapshot.scenes?.programScene
      if (programScene) await this.refreshProgramSceneItems(programScene)
      this.publish()
    } catch {
      /* connection loss is reported through the closed handler */
    }
  }

  private handleEvent(event: ObsEventMessage): void {
    for (const listener of this.eventListeners) {
      try {
        listener(event)
      } catch {
        /* a listener must not stop the snapshot bookkeeping */
      }
    }
    if (event.eventType === 'Exiting') {
      this.snapshot.connection.detail = 'OBS is closing; the app reconnects as soon as it is back.'
    } else if (event.eventType === 'CurrentProgramSceneChanged') {
      const sceneName = typeof event.eventData?.sceneName === 'string' ? event.eventData.sceneName : null
      if (sceneName && this.snapshot.scenes) {
        this.snapshot.scenes.programScene = sceneName
        void this.refreshProgramSceneItems(sceneName).then(() => this.publish())
      }
    } else if (
      ['SceneListChanged', 'SceneCreated', 'SceneRemoved', 'SceneNameChanged', 'InputCreated', 'InputRemoved', 'InputNameChanged', 'InputListChanged'].includes(
        event.eventType,
      )
    ) {
      if (this.structureTimer) clearTimeout(this.structureTimer)
      this.structureTimer = setTimeout(() => {
        this.structureTimer = null
        void this.refreshStructure()
      }, this.structureRefreshDebounceMs)
    }
    this.publish()
  }

  private onClientClosed(failure: ObsClientFailure): void {
    if (!this.started) return
    if (!this.sessionActive) return // a failed handshake is reported by attempt()
    this.sessionActive = false
    this.log(`obs: connection lost (${failure.reason}): ${failure.detail}`)
    this.applyFailure(failure)
    this.scheduleNext()
  }

  private applyFailure(failure: ObsClientFailure): void {
    this.log(`obs: attempt failed (${failure.reason}): ${failure.detail}`)
    const summary: ObsConnectionSummary = {
      phase: 'reconnecting',
      reason: failure.reason,
      detail: failure.detail,
      attempts: this.attempts,
      sessions: this.client.getStats().sessions,
      connectedAt: this.snapshot.connection.connectedAt,
      guidance: connectionGuidance(failure.reason, this.lastPort),
    }
    this.snapshot.connection = summary
    // "Reconnect without losing state": what was read stays visible, flagged stale,
    // until a fresh session replaces it.
    this.snapshot.stale = this.snapshot.obs !== null
    this.publish()
  }
}

function emptyDiscovery(): ObsDiscoverySummary {
  return {
    state: 'missing',
    configPath: null,
    port: OBS_DEFAULT_PORT,
    authRequired: true,
    passwordAvailable: false,
    pluginInstalled: false,
    pluginPath: null,
    guidance: null,
  }
}
