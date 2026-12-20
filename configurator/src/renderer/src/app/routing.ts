// U0 — deep links: the step in view is mirrored into location.hash ("#/obs", "#/build")
// so a reload, a bookmark or a hand-edited address lands on the same place.
//
// The hash is the step id, because the step decides the workspace
// (workspaces.ts: workspaceOf). A workspace id is accepted too ("#/deck") and means
// that workspace's first step — handy when a step depends on what is enabled and
// the exact step list is not known ahead of time. Anything else is ignored.
import { WORKSPACES, workspaceOf, type WorkspaceId } from './workspaces'

export interface StepLike {
  id: string
}

export interface ResolvedHash {
  index: number | null
  workspace: WorkspaceId | null
}

/** The token after '#': '#/obs' → 'obs', '#obs/' → 'obs', '' → null. Only [A-Za-z0-9_-]. */
export function hashToken(hash: string): string | null {
  const raw = String(hash || '')
    .trim()
    .replace(/^#/, '')
    .replace(/^\/+/, '')
    .replace(/\/+$/, '')
    .trim()
  if (!raw) return null
  let token = raw.split('/')[0]
  try {
    token = decodeURIComponent(token)
  } catch {
    /* malformed escape: keep the raw token, the pattern below decides */
  }
  if (!/^[A-Za-z0-9_-]+$/.test(token)) return null
  return token
}

/** The hash to write for a step. */
export function stepHash(stepId: string): string {
  return `#/${stepId}`
}

/** The hash that means "the first step of this workspace". */
export function workspaceHash(id: WorkspaceId): string {
  return `#/${id}`
}

/** Resolve a hash against the steps in view: a step id picks that step; otherwise a
 *  known workspace id picks that workspace (first step); anything else is ignored. */
export function resolveHash(hash: string, steps: StepLike[]): ResolvedHash {
  const token = hashToken(hash)
  if (!token) return { index: null, workspace: null }
  const index = steps.findIndex((step) => step.id === token)
  if (index >= 0) return { index, workspace: workspaceOf(token) }
  const workspace = WORKSPACES.find((w) => w.id === token)
  return workspace ? { index: null, workspace: workspace.id } : { index: null, workspace: null }
}
