import WebSocket from 'ws'
import { computeObsAuth } from './obs-auth'
import {
  OBS_OP,
  OBS_RPC_VERSION,
  DEFAULT_EVENT_SUBSCRIPTIONS,
  buildIdentify,
  buildRequest,
  parseHello,
  parseRequestResponse,
  parseEvent,
  describeCloseCode,
  classifySocketError,
} from '../shared/obs-ws-protocol'
import type { ObsHello, ObsEventMessage } from '../shared/obs-ws-protocol'
import type { ObsFailureReason } from '../shared/obs-transport'

export interface ObsEndpoint {
  url: string
  /** the password OBS wrote into its own settings file, or null when auth is off */
  password: string | null
}

export interface ObsSessionInfo {
  obsStudioVersion: string | null
  obsWebSocketVersion: string
  rpcVersion: number
  negotiatedRpcVersion: number
  authUsed: boolean
  identifiedAt: number
}

export interface ObsRequestResult {
  ok: boolean
  code: number
  comment: string | null
  data: Record<string, any> | null
  requestType: string
  requestId: number
}

export interface ObsClientFailure {
  reason: ObsFailureReason
  detail: string
  code?: number
}

export class ObsRequestError extends Error {
  code: 'not-connected' | 'timeout' | 'disconnected' | 'local-error'
  constructor(code: ObsRequestError['code'], message: string) {
    super(message)
    this.name = 'ObsRequestError'
    this.code = code
  }
}

export class ObsConnectionError extends Error {
  failure: ObsClientFailure
  constructor(failure: ObsClientFailure) {
    super(failure.detail)
    this.name = 'ObsConnectionError'
    this.failure = failure
  }
}

export interface ObsClientStats {
  phase: string
  sessions: number
  nextRequestId: number
  requestsSent: number
  responsesMatched: number
  responsesUnmatched: number
  pendingRequests: number
  numericIdsEchoed: number
  stringIdsEchoed: number
  eventsTotal: number
  eventsByType: Record<string, number>
  lastEvent: { type: string; at: number; intent: number } | null
  lastFailure: ObsClientFailure | null
  lastSession: ObsSessionInfo | null
}

interface Pending {
  requestType: string
  resolve: (value: ObsRequestResult) => void
  reject: (error: Error) => void
  timer: NodeJS.Timeout
}

/**
 * The obs-websocket v5 client, one connection at a time.
 *
 * Two things it deliberately keeps across reconnects, because "reconnect without
 * losing state" starts here: the request-id counter (ids are integers that never
 * repeat, so a late answer to an old request can never be mistaken for a new
 * one) and the session / event counters the diagnostics panel reports.
 *
 * The caller owns when to connect and when to retry; `connect()` resolves on
 * Identified and rejects with a classified failure, and a connection that dies
 * after that emits `closed` with the same shape.
 */
export class ObsWebSocketClient {
  private ws: WebSocket | null = null
  private phase: 'idle' | 'connecting' | 'identifying' | 'connected' | 'closed' = 'idle'
  private nextRequestId = 1
  private pending = new Map<number, Pending>()
  private session: ObsSessionInfo | null = null
  private lastSession: ObsSessionInfo | null = null
  private sessions = 0
  private requestsSent = 0
  private responsesMatched = 0
  private responsesUnmatched = 0
  private numericIdsEchoed = 0
  private stringIdsEchoed = 0
  private eventsTotal = 0
  private eventsByType: Record<string, number> = {}
  private lastEvent: { type: string; at: number; intent: number } | null = null
  private lastFailure: ObsClientFailure | null = null
  private hello: ObsHello | null = null
  private cancelConnect: ((failure: ObsClientFailure) => void) | null = null
  private listeners: {
    identified: Array<(info: ObsSessionInfo) => void>
    event: Array<(event: ObsEventMessage) => void>
    closed: Array<(failure: ObsClientFailure) => void>
  } = { identified: [], event: [], closed: [] }

  constructor(private readonly options: { requestTimeoutMs?: number; connectTimeoutMs?: number; log?: (line: string) => void } = {}) {}

  private trace(line: string): void {
    try {
      this.options.log?.(line)
    } catch {
      /* a logger must not break the socket */
    }
  }

  on(event: 'identified', handler: (info: ObsSessionInfo) => void): void
  on(event: 'event', handler: (event: ObsEventMessage) => void): void
  on(event: 'closed', handler: (failure: ObsClientFailure) => void): void
  on(event: 'identified' | 'event' | 'closed', handler: (arg: any) => void): void {
    ;(this.listeners as any)[event].push(handler)
  }

  private emit(event: 'identified' | 'event' | 'closed', arg: any): void {
    for (const handler of (this.listeners as any)[event]) {
      try {
        handler(arg)
      } catch {
        /* a listener must not take the socket down */
      }
    }
  }

  getStats(): ObsClientStats {
    return {
      phase: this.phase,
      sessions: this.sessions,
      nextRequestId: this.nextRequestId,
      requestsSent: this.requestsSent,
      responsesMatched: this.responsesMatched,
      responsesUnmatched: this.responsesUnmatched,
      pendingRequests: this.pending.size,
      numericIdsEchoed: this.numericIdsEchoed,
      stringIdsEchoed: this.stringIdsEchoed,
      eventsTotal: this.eventsTotal,
      eventsByType: { ...this.eventsByType },
      lastEvent: this.lastEvent,
      lastFailure: this.lastFailure,
      lastSession: this.lastSession,
    }
  }

  getSession(): ObsSessionInfo | null {
    return this.session
  }

  /**
   * Open one connection and complete the handshake. Resolves with the session
   * once OBS has sent Identified (op 2); rejects with an ObsConnectionError
   * carrying a reason the diagnostics panel can show.
   */
  connect(endpoint: ObsEndpoint, options: { eventSubscriptions?: number } = {}): Promise<ObsSessionInfo> {
    this.teardown('idle')
    const connectTimeoutMs = this.options.connectTimeoutMs ?? 6000
    const subscriptions = options.eventSubscriptions ?? DEFAULT_EVENT_SUBSCRIPTIONS

    return new Promise<ObsSessionInfo>((resolve, reject) => {
      let settled = false
      let helloSeen = false
      const ws = new WebSocket(endpoint.url, { handshakeTimeout: 4000, perMessageDeflate: false })
      this.ws = ws
      this.phase = 'connecting'
      this.hello = null

      /**
       * A deliberate teardown while the handshake is still running (a refresh,
       * or a second connect) must settle this promise too, or the caller waits
       * for a connection that no longer exists.
       */
      this.cancelConnect = (failure: ObsClientFailure) => {
        if (settled) return
        settled = true
        clearTimeout(handshakeTimer)
        reject(new ObsConnectionError(failure))
      }

      const fail = (failure: ObsClientFailure) => {
        this.lastFailure = failure
        this.phase = 'closed'
        if (!settled) {
          settled = true
          clearTimeout(handshakeTimer)
          reject(new ObsConnectionError(failure))
        }
        this.cancelConnect = null
        try {
          ws.terminate()
        } catch {
          /* already gone */
        }
        if (this.ws === ws) this.ws = null
        this.rejectPending('disconnected')
        this.session = null
        this.emit('closed', failure)
      }

      const handshakeTimer = setTimeout(() => {
        if (settled) return
        fail({ reason: 'timeout', detail: `OBS did not complete the handshake within ${connectTimeoutMs} ms.` })
      }, connectTimeoutMs)

      ws.on('open', () => {
        this.phase = 'identifying'
        this.trace(`obs-ws: socket open ${endpoint.url}`)
      })

      ws.on('message', (raw: WebSocket.RawData) => {
        let message: any
        try {
          message = JSON.parse(raw.toString())
        } catch {
          this.trace(`obs-ws: unparseable frame (${String(raw).length} bytes)`)
          return
        }
        if (!message || typeof message !== 'object') return
        // Responses and events are counted in getStats(); trace only the handshake
        // and the odd ops, so a busy OBS does not flood the log.
        if (message.op !== OBS_OP.Event && message.op !== OBS_OP.RequestResponse) this.trace(`obs-ws: op ${message.op} received`)

        switch (message.op) {
          case OBS_OP.Hello: {
            if (helloSeen) return
            helloSeen = true
            let hello: ObsHello
            try {
              hello = parseHello(message.d)
            } catch (error: any) {
              fail({ reason: 'protocol', detail: String(error?.message || error) })
              return
            }
            this.hello = hello
            if (hello.rpcVersion !== OBS_RPC_VERSION) {
              fail({
                reason: 'protocol',
                detail: `OBS offers RPC version ${hello.rpcVersion}; this app speaks RPC version ${OBS_RPC_VERSION}.`,
              })
              return
            }
            let authentication: string | null = null
            if (hello.authentication) {
              if (endpoint.password === null) {
                fail({
                  reason: 'auth-failed',
                  detail: 'OBS requires a password, but none was found in its settings file.',
                  code: 4009,
                })
                return
              }
              authentication = computeObsAuth(endpoint.password, hello.authentication.salt, hello.authentication.challenge)
            }
            this.trace(`obs-ws: identifying rpc=${hello.rpcVersion} auth=${Boolean(authentication)} subscriptions=${subscriptions}`)
            try {
              ws.send(JSON.stringify(buildIdentify({ authentication, eventSubscriptions: subscriptions })))
            } catch (error: any) {
              fail({ reason: 'closed', detail: `Could not send Identify: ${String(error?.message || error)}` })
            }
            return
          }
          case OBS_OP.Identified: {
            clearTimeout(handshakeTimer)
            const info: ObsSessionInfo = {
              obsStudioVersion: this.hello?.obsStudioVersion ?? null,
              obsWebSocketVersion: this.hello?.obsWebSocketVersion ?? '',
              rpcVersion: this.hello?.rpcVersion ?? OBS_RPC_VERSION,
              negotiatedRpcVersion: Number.isInteger(message.d?.negotiatedRpcVersion)
                ? message.d.negotiatedRpcVersion
                : OBS_RPC_VERSION,
              authUsed: Boolean(this.hello?.authentication),
              identifiedAt: Date.now(),
            }
            this.session = info
            this.lastSession = info
            this.sessions += 1
            this.phase = 'connected'
            this.lastFailure = null
            this.cancelConnect = null
            if (!settled) {
              settled = true
              resolve(info)
            }
            this.emit('identified', info)
            return
          }
          case OBS_OP.Event: {
            const event = parseEvent(message.d)
            this.eventsTotal += 1
            this.eventsByType[event.eventType] = (this.eventsByType[event.eventType] || 0) + 1
            this.lastEvent = { type: event.eventType, at: Date.now(), intent: event.eventIntent }
            this.emit('event', event)
            return
          }
          case OBS_OP.RequestResponse: {
            const response = parseRequestResponse(message.d)
            if (typeof message.d?.requestId === 'number') this.numericIdsEchoed += 1
            else this.stringIdsEchoed += 1
            const pending = typeof response.requestId === 'number' ? this.pending.get(response.requestId) : undefined
            if (!pending) {
              this.responsesUnmatched += 1
              return
            }
            this.pending.delete(response.requestId as number)
            clearTimeout(pending.timer)
            this.responsesMatched += 1
            pending.resolve({
              ok: response.result,
              code: response.code,
              comment: response.comment,
              data: response.responseData,
              requestType: response.requestType || pending.requestType,
              requestId: response.requestId as number,
            })
            return
          }
          default:
            // Reidentify / batches are not used yet; ignore them without counting
            // them as errors, so a newer OBS adding ops cannot break the link.
            return
        }
      })

      ws.on('error', (error: any) => {
        const classified = classifySocketError(error?.code, String(error?.message || error))
        this.trace(`obs-ws: socket error ${error?.code ?? ''} ${classified.detail}`)
        fail({ reason: classified.reason, detail: classified.detail })
      })

      ws.on('close', (code: number, reasonBuffer: Buffer) => {
        this.trace(`obs-ws: close ${code} ${reasonBuffer?.toString?.() || ''}`)
        if (this.ws === ws) this.ws = null
        if (settled) {
          // Closed after the handshake (or after a failure already handled).
          if (this.phase === 'connected') {
            const info = describeCloseCode(code, reasonBuffer?.toString?.() || '')
            const failure: ObsClientFailure = { reason: info.reason, detail: info.detail, code }
            this.lastFailure = failure
            this.phase = 'closed'
            this.session = null
            this.rejectPending('disconnected')
            this.emit('closed', failure)
          }
          return
        }
        const info = describeCloseCode(code, reasonBuffer?.toString?.() || '')
        fail({ reason: info.reason, detail: info.detail, code })
      })
    })
  }

  /** Close on purpose: no failure is reported for it. */
  disconnect(): void {
    this.teardown('closed')
  }

  private teardown(nextPhase: 'idle' | 'closed'): void {
    const ws = this.ws
    const cancel = this.cancelConnect
    this.cancelConnect = null
    if (cancel) cancel({ reason: 'closed', detail: 'Connection attempt cancelled.' })
    this.ws = null
    this.session = null
    this.phase = nextPhase
    this.rejectPending('disconnected')
    if (ws) {
      try {
        ws.removeAllListeners()
        ws.on('error', () => {})
        ws.close(1000)
      } catch {
        /* already closed */
      }
    }
  }

  private rejectPending(code: 'disconnected' | 'local-error'): void {
    for (const [id, pending] of this.pending) {
      clearTimeout(pending.timer)
      pending.reject(new ObsRequestError(code, `Request ${pending.requestType} (id ${id}) was lost with the connection.`))
    }
    this.pending.clear()
  }

  get connected(): boolean {
    return this.phase === 'connected' && this.ws !== null
  }

  /**
   * One op-6 request, answered by the op-7 with the same integer id. Never
   * throws for an OBS-level refusal — that resolves `ok: false` with OBS's code
   * and comment. Throws ObsRequestError only when the answer cannot arrive:
   * not connected, timed out, or the connection died first.
   */
  request<T = Record<string, any>>(requestType: string, requestData?: unknown, timeoutMs?: number): Promise<ObsRequestResult & { data: T | null }> {
    if (!this.connected || !this.ws) {
      return Promise.reject(new ObsRequestError('not-connected', `Not connected to OBS; ${requestType} was not sent.`))
    }
    const id = this.nextRequestId++
    let message: { op: number; d: Record<string, unknown> }
    try {
      message = buildRequest(requestType, id, requestData)
    } catch (error: any) {
      return Promise.reject(new ObsRequestError('local-error', String(error?.message || error)))
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new ObsRequestError('timeout', `OBS did not answer ${requestType} (id ${id}) within ${timeoutMs ?? this.options.requestTimeoutMs ?? 5000} ms.`))
      }, timeoutMs ?? this.options.requestTimeoutMs ?? 5000)
      this.pending.set(id, { requestType, resolve: resolve as Pending['resolve'], reject, timer })
      this.requestsSent += 1
      try {
        this.ws!.send(JSON.stringify(message))
      } catch (error: any) {
        this.pending.delete(id)
        clearTimeout(timer)
        reject(new ObsRequestError('disconnected', String(error?.message || error)))
      }
    })
  }
}
