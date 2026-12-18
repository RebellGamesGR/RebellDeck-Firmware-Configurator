import { normaliseObsMapping, planBinding, bindingFor, actionSpec, type ObsMapping, type RenderedRequest, type BridgeStatus, type BridgeLast } from '../shared/obs-mapping'

export interface SendResult {
  ok: boolean
  code: number
  comment: string | null
}

export type { BridgeStatus, BridgeLast }

/**
 * A2 — the WebSocket path's executor.
 *
 * It is deliberately tiny: the plan for a control lives in shared/obs-mapping.ts,
 * the connection lives in ObsService, and this only keeps the per-control previous
 * value (so a fader's edge-triggered action fires once) and the counters the
 * diagnostics panel reports. It never guesses: an unbound control, a release, a
 * fader that did not cross the middle, or a target with a field missing all
 * result in nothing being sent and a reason being recorded.
 */
export class ObsBridge {
  private mapping: ObsMapping = { bindings: [] }
  private previous = new Map<string, number>()
  private executed = 0
  private failed = 0
  private ignored = 0
  private last: BridgeLast | null = null
  private lastIgnored: string | null = null
  private readonly send: (requestType: string, requestData?: unknown) => Promise<SendResult>
  private readonly getConnected: () => boolean
  private readonly log: (line: string) => void

  constructor(options: {
    send: (requestType: string, requestData?: unknown) => Promise<SendResult>
    getConnected: () => boolean
    log?: (line: string) => void
  }) {
    this.send = options.send
    this.getConnected = options.getConnected
    this.log = options.log ?? (() => {})
  }

  /** Replace the active mapping (the renderer pushes it whenever the config changes). */
  setMapping(raw: unknown): BridgeStatus {
    this.mapping = normaliseObsMapping(raw)
    return this.getStatus()
  }

  getMapping(): ObsMapping {
    return this.mapping
  }

  getStatus(): BridgeStatus {
    return {
      bindings: this.mapping.bindings.length,
      executed: this.executed,
      failed: this.failed,
      ignored: this.ignored,
      last: this.last,
      lastIgnored: this.lastIgnored,
    }
  }

  /**
   * One control message from the deck: `control` is `fader.N` / `button.N` / `key.N`
   * and `value` is the MIDI value (0..127; a release arrives as 0).
   */
  async handle(control: unknown, value: unknown): Promise<{ control: string; sent: number; skipped: string | null; ok: boolean }> {
    const ref = typeof control === 'string' ? control : ''
    const raw = Number(value)
    if (!/^(fader|button|key)\.\d+$/.test(ref) || !Number.isFinite(raw)) {
      return { control: ref, sent: 0, skipped: 'not a control message', ok: false }
    }
    const clamped = Math.max(0, Math.min(127, Math.round(raw)))
    const previous = this.previous.has(ref) ? (this.previous.get(ref) as number) : null
    this.previous.set(ref, clamped)

    const binding = bindingFor(this.mapping, ref)
    if (!binding) {
      this.ignored += 1
      this.lastIgnored = `${ref}: unbound`
      return { control: ref, sent: 0, skipped: 'unbound', ok: false }
    }
    const spec = actionSpec(binding.action)
    if (!spec) {
      this.ignored += 1
      this.lastIgnored = `${ref}: unknown action ${binding.action}`
      return { control: ref, sent: 0, skipped: 'unknown action', ok: false }
    }

    const plan = planBinding(this.mapping, ref, clamped, previous)
    if (plan.skipped || plan.requests.length === 0) {
      // A release or a fader that did not cross the middle is the normal case, not
      // a failure: count it as ignored so the counters stay honest.
      this.ignored += 1
      this.lastIgnored = `${ref} ${spec.id}: ${plan.skipped || 'nothing to send'}`
      return { control: ref, sent: 0, skipped: plan.skipped || 'nothing to send', ok: false }
    }

    let sent = 0
    let allOk = true
    let lastCode: number | null = null
    let lastComment: string | null = null
    for (const request of plan.requests) {
      const result = await this.send(request.requestType, request.requestData)
      lastCode = result.code
      lastComment = result.comment
      if (result.ok) {
        sent += 1
        this.executed += 1
      } else {
        allOk = false
        this.failed += 1
      }
    }
    this.last = {
      control: ref,
      action: spec.id,
      requests: plan.requests.map(requestSummary),
      ok: allOk,
      code: lastCode,
      comment: lastComment,
      at: Date.now(),
    }
    this.log(`bridge: ${ref} ${spec.id} -> ${plan.requests.map(requestSummary).join(', ')} ${allOk ? 'ok' : `failed (${lastCode} ${lastComment ?? ''})`}`)
    return { control: ref, sent, skipped: null, ok: allOk }
  }
}

function requestSummary(request: RenderedRequest): string {
  if (!request.requestData) return request.requestType
  const keys = Object.keys(request.requestData)
  return `${request.requestType}(${keys.map((key) => `${key}=${JSON.stringify(request.requestData?.[key])}`).join(' ')})`
}
