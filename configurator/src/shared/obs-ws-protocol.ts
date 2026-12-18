/**
 * OBS WebSocket v5 — the wire protocol, as pure message builders and parsers.
 *
 * Pinned to RPC version 1 against obs-websocket 5.7.6 on OBS 33.0.3: the hello
 * the server sent, the request ids it echoed (integers, unchanged) and the close
 * code it used for a refused password (4009) were all observed on a live host,
 * not taken from a document.
 *
 * The hashing lives in main/obs-auth.ts because it needs node:crypto; this file
 * stays importable from the renderer and from tests.
 */

export const OBS_RPC_VERSION = 1

/**
 * OpCodes. 4 is unused on the wire; Event is 5, Request 6, RequestResponse 7.
 * (A common misreading puts Event at 4 — a client that does will treat every
 * event as unknown and every response as a request.)
 */
export const OBS_OP = {
  Hello: 0,
  Identify: 1,
  Identified: 2,
  Reidentify: 3,
  Event: 5,
  Request: 6,
  RequestResponse: 7,
  RequestBatch: 8,
  RequestBatchResponse: 9,
} as const

export const OBS_EVENT_SUBSCRIPTION = {
  None: 0,
  General: 1 << 0,
  Config: 1 << 1,
  Scenes: 1 << 2,
  Inputs: 1 << 3,
  Transitions: 1 << 4,
  Filters: 1 << 5,
  Outputs: 1 << 6,
  SceneItems: 1 << 7,
  MediaInputs: 1 << 8,
  Vendors: 1 << 9,
  Ui: 1 << 10,
  /** Everything except the high-volume ones (meters, transforms): 2047. */
  All: 2047,
  InputVolumeMeters: 1 << 16,
  InputActiveStateChanged: 1 << 17,
  InputShowStateChanged: 1 << 18,
  SceneItemTransformChanged: 1 << 19,
} as const

export const DEFAULT_EVENT_SUBSCRIPTIONS: number = OBS_EVENT_SUBSCRIPTION.All

export interface ObsHello {
  obsWebSocketVersion: string
  rpcVersion: number
  obsStudioVersion: string | null
  authentication: { challenge: string; salt: string } | null
}

export interface ObsIdentified {
  negotiatedRpcVersion: number
}

export interface ObsEventMessage {
  eventType: string
  eventIntent: number
  eventData: Record<string, any>
}

export interface ObsRequestResponse {
  requestType: string
  /** echoed exactly as sent; this client sends integers and checks it is one */
  requestId: number | string
  result: boolean
  code: number
  comment: string | null
  responseData: Record<string, any> | null
}

export interface ObsIdentifyInput {
  /** the challenge response from obs-auth.computeObsAuth, or null when auth is off */
  authentication: string | null
  eventSubscriptions?: number
}

export function buildIdentify(input: ObsIdentifyInput): { op: number; d: Record<string, unknown> } {
  const d: Record<string, unknown> = {
    rpcVersion: OBS_RPC_VERSION,
    eventSubscriptions: (input.eventSubscriptions ?? DEFAULT_EVENT_SUBSCRIPTIONS) >>> 0,
  }
  if (input.authentication) d.authentication = input.authentication
  return { op: OBS_OP.Identify, d }
}

export function buildRequest(requestType: string, requestId: number, requestData?: unknown): { op: number; d: Record<string, unknown> } {
  if (!Number.isInteger(requestId)) throw new Error('requestId must be an integer')
  const d: Record<string, unknown> = { requestType, requestId }
  if (requestData !== undefined) d.requestData = requestData
  return { op: OBS_OP.Request, d }
}

export function buildReidentify(eventSubscriptions: number): { op: number; d: Record<string, unknown> } {
  return { op: OBS_OP.Reidentify, d: { eventSubscriptions: eventSubscriptions >>> 0 } }
}

export function parseHello(d: any): ObsHello {
  if (!d || typeof d !== 'object') throw new Error('Hello carried no payload')
  if (!Number.isInteger(d.rpcVersion)) throw new Error('Hello carried no rpcVersion')
  const auth = d.authentication
  return {
    obsWebSocketVersion: String(d.obsWebSocketVersion ?? ''),
    rpcVersion: d.rpcVersion,
    obsStudioVersion: typeof d.obsStudioVersion === 'string' ? d.obsStudioVersion : null,
    authentication:
      auth && typeof auth.challenge === 'string' && typeof auth.salt === 'string'
        ? { challenge: auth.challenge, salt: auth.salt }
        : null,
  }
}

export function parseRequestResponse(d: any): ObsRequestResponse {
  const status = (d && d.requestStatus) || {}
  const rawId = d?.requestId
  // Integers stay integers. A numeric string is tolerated and converted; anything
  // else is passed through so the caller can count it as unmatched rather than
  // collide with an integer id.
  const id = typeof rawId === 'number' ? rawId : typeof rawId === 'string' && /^\d+$/.test(rawId) ? Number(rawId) : rawId
  return {
    requestType: String(d?.requestType ?? ''),
    requestId: id,
    result: status.result === true,
    code: Number.isInteger(status.code) ? status.code : 0,
    comment: typeof status.comment === 'string' ? status.comment : null,
    responseData: d?.responseData && typeof d.responseData === 'object' ? d.responseData : null,
  }
}

export function parseEvent(d: any): ObsEventMessage {
  return {
    eventType: String(d?.eventType ?? ''),
    eventIntent: Number.isInteger(d?.eventIntent) ? d.eventIntent : 0,
    eventData: d?.eventData && typeof d.eventData === 'object' ? d.eventData : {},
  }
}

/** obs-websocket's documented close codes — the ones a client can act on. */
export function describeCloseCode(code: number, reason?: string): { reason: 'auth-failed' | 'protocol' | 'closed'; detail: string } {
  const suffix = reason ? ` ${reason}` : ''
  if (code === 4009) return { reason: 'auth-failed', detail: `OBS refused the password (close 4009${suffix}).` }
  if (code === 4010 || code === 4011) {
    return { reason: 'protocol', detail: `OBS reported an incompatible protocol version (close ${code}${suffix}).` }
  }
  if (code === 1000 || code === 1001 || code === 1005 || code === 1006) {
    return { reason: 'closed', detail: `Connection closed (code ${code}${suffix}).` }
  }
  return { reason: 'closed', detail: `Connection closed (code ${code}${suffix}).` }
}

/** Turn a `ws` socket error (ECONNREFUSED and friends) into a reason a user can read. */
export function classifySocketError(
  code: string | undefined,
  message: string,
): { reason: 'obs-not-running' | 'closed' | 'timeout'; detail: string } {
  if (code === 'ECONNREFUSED') return { reason: 'obs-not-running', detail: message || 'Connection refused' }
  if (code === 'ECONNRESET' || code === 'EPIPE') return { reason: 'closed', detail: message || 'Connection reset' }
  if (code === 'ETIMEDOUT') return { reason: 'timeout', detail: message || 'Connection timed out' }
  if (code === 'EHOSTUNREACH' || code === 'ENETUNREACH') return { reason: 'obs-not-running', detail: message || 'Host unreachable' }
  return { reason: 'closed', detail: message || 'Connection failed' }
}

/** Known report types that matter for the scene keys (A3) — the one comparison per program change. */
export const SCENE_EVENTS = ['CurrentProgramSceneChanged', 'SceneListChanged', 'SceneCreated', 'SceneRemoved', 'SceneNameChanged'] as const
export const SOURCE_EVENTS = ['InputCreated', 'InputRemoved', 'InputNameChanged', 'InputMuteStateChanged', 'InputVolumeChanged'] as const
