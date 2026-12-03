// Ask the connected deck what it is running.
//
// The wizard knows the configuration on screen; it cannot know what firmware the
// board booted. The deck answers an identity SysEx with its version, the contract
// it was built against, the config revision it was compiled with, and which of the
// nine behavioural features are actually compiled in.
//
// The request and reply are defined in firmware/include/rebeldeck_identity.h —
// keep the two in step; tests/device-report.test.cjs pins the layout here.

export const IDENTITY_REQUEST = [0xf0, 0x7d, 0x52, 0x44, 0x01, 0xf7]

const MANUFACTURER = 0x7d
const VENDOR = [0x52, 0x44] // "RD"
const REPLY_COMMAND = 0x02
const PAYLOAD_LENGTH = 14

/** Feature names in the order of the flag bits, low byte first. */
export const FEATURE_BITS = [
  'boot animation',
  'display menu',
  'EEPROM persistence',
  'encoder navigation',
  'idle screensaver',
  'LED feedback',
  'MIDI input',
  'MIDI output',
  'OBS integration',
] as const

export type DeviceReport = {
  firmware: string
  contract: number
  revision: number
  revisionHex: string
  features: string[]
  missing: string[]
}

/** Parse a reply, with or without the F0/F7 framing. Returns null for anything else. */
export function parseIdentityReply(data: ArrayLike<number>): DeviceReport | null {
  if (!data || data.length < PAYLOAD_LENGTH) return null

  // Find the header rather than assuming an offset: Web MIDI hands over the bytes
  // it received, and different browsers keep or drop the framing.
  let start = -1
  for (let index = 0; index + 4 <= data.length; index += 1) {
    if (data[index] === MANUFACTURER && data[index + 1] === VENDOR[0] && data[index + 2] === VENDOR[1]) {
      start = index
      break
    }
  }
  if (start < 0 || start + PAYLOAD_LENGTH > data.length) return null

  const payload = Array.from({ length: PAYLOAD_LENGTH }, (_, index) => data[start + index])
  if (payload[3] !== REPLY_COMMAND) return null

  const contract = payload[7]
  const revision =
    (payload[8] | (payload[9] << 8) | (payload[10] << 16) | (payload[11] << 24)) >>> 0
  const flags = payload[12] | (payload[13] << 8)

  const features: string[] = []
  const missing: string[] = []
  FEATURE_BITS.forEach((name, bit) => {
    if (flags & (1 << bit)) features.push(name)
    else missing.push(name)
  })

  return {
    firmware: `${payload[4]}.${payload[5]}.${payload[6]}`,
    contract,
    revision,
    revisionHex: `0x${revision.toString(16).toUpperCase().padStart(8, '0')}`,
    features,
    missing,
  }
}

export type DeviceReportResult =
  | { ok: true; report: DeviceReport; device: string }
  | { ok: false; reason: string }

/**
 * Open the first RebellDeck MIDI port, ask, and wait briefly for the reply.
 *
 * Everything here can fail for ordinary reasons — no Web MIDI, no permission, no
 * board plugged in — so the caller gets a reason rather than an exception.
 */
export async function readDeviceReport(timeoutMs = 1500): Promise<DeviceReportResult> {
  const midi = (navigator as any)?.requestMIDIAccess
  if (typeof midi !== 'function') {
    return { ok: false, reason: 'This build has no Web MIDI support, so it cannot ask the deck.' }
  }

  let access: any
  try {
    access = await (navigator as any).requestMIDIAccess({ sysex: true })
  } catch (error: any) {
    const name = error?.name === 'SecurityError' ? 'permission to use MIDI was refused' : String(error?.message || error)
    return { ok: false, reason: `Web MIDI is unavailable: ${name}.` }
  }

  const ports = [...(access.inputs?.values?.() || [])]
  const outputs = [...(access.outputs?.values?.() || [])]
  const input = ports.find((port: any) => /rebell/i.test(port.name || ''))
  const output = outputs.find((port: any) => /rebell/i.test(port.name || ''))

  if (!input || !output) {
    return { ok: false, reason: 'No RebellDeck MIDI port found. Plug the master board in and try again.' }
  }

  return await new Promise<DeviceReportResult>((resolve) => {
    let settled = false
    const finish = (result: DeviceReportResult) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try {
        input.onmidimessage = null
      } catch {
        /* port may already be gone */
      }
      resolve(result)
    }

    const timer = setTimeout(
      () => finish({ ok: false, reason: 'The deck did not answer. Check it is powered and running a build with this handshake.' }),
      timeoutMs
    )

    input.onmidimessage = (event: any) => {
      const report = parseIdentityReply(event?.data)
      if (report) finish({ ok: true, report, device: input.name || 'RebellDeck' })
    }

    try {
      output.send(IDENTITY_REQUEST)
    } catch (error: any) {
      finish({ ok: false, reason: `Could not send to the deck: ${error?.message || error}` })
    }
  })
}
