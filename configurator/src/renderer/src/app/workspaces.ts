// U0 — the four workspaces the app is organised around.
//
// Until U0 the app was a single linear wizard of fourteen steps. A workspace is one
// of the four jobs a person comes to do: say what the hardware is (Deck), shape the
// controls (Controls), connect OBS (OBS), make it real (Build). The wizard steps
// still exist inside each workspace — U0 only changes how they are grouped and
// reached; U1 folds the OBS pieces into one page and U2 makes the deck the
// navigator.
//
// The mapping is by step id, kept in one place so the sidebar, the tests and later
// deep links cannot disagree.

export type WorkspaceId = 'deck' | 'controls' | 'obs' | 'build'

export interface WorkspaceDef {
  id: WorkspaceId
  label: string
  hint: string
}

export const WORKSPACES: WorkspaceDef[] = [
  { id: 'deck', label: 'Deck', hint: 'What the hardware is: boards, components' },
  { id: 'controls', label: 'Controls', hint: 'Every control on the deck' },
  { id: 'obs', label: 'OBS', hint: 'Connect OBS, map every control, preview both outputs' },
  { id: 'build', label: 'Build', hint: 'Flash the firmware and watch it live' },
]

export function workspaceOf(stepId: string): WorkspaceId {
  if (stepId === 'arch' || stepId === 'master_components' || stepId === 'slave_components') return 'deck'
  // U1 — OBS has its own page; 'advanced' is the remaining global settings
  // (project, I²C, MIDI, presets, features) and belongs with Controls.
  if (stepId === 'obs') return 'obs'
  if (stepId === 'advanced') return 'controls'
  if (stepId === 'build' || stepId === 'live') return 'build'
  return 'controls'
}

/** The steps of one workspace, with their index in the full step list. */
export function stepsInWorkspace<T extends { id: string }>(steps: T[], workspace: WorkspaceId): Array<{ step: T; index: number }> {
  const out: Array<{ step: T; index: number }> = []
  steps.forEach((step, index) => {
    if (workspaceOf(step.id) === workspace) out.push({ step, index })
  })
  return out
}
