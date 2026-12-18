import { createHash } from 'node:crypto'

/**
 * obs-websocket v5's challenge response:
 *
 *   secret = base64(sha256(password + salt))
 *   answer = base64(sha256(secret + challenge))
 *
 * Both the salt and the challenge arrive in the Hello message, freshly generated
 * per connection, so an answer is only valid for that one handshake. Compared
 * against the live server on 2026-12-18 (OBS 33.0.3, obs-websocket 5.7.6).
 */
export function computeObsAuth(password: string, salt: string, challenge: string): string {
  const sha256Base64 = (value: string) => createHash('sha256').update(value, 'utf8').digest('base64')
  const secret = sha256Base64(password + salt)
  return sha256Base64(secret + challenge)
}
