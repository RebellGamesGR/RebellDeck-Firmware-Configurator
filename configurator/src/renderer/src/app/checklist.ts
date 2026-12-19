// U2 — the first-run checklist.
//
// Four things stand between a new owner and a working deck: saying what the
// hardware is, setting the controls up, connecting OBS and deciding what each
// control does, and flashing the firmware. The checklist derives its ticks from
// the configuration itself — nothing is stored except whether the user hid it — so
// it can never lie about what is done.

import type { WorkspaceId } from './workspaces'

export interface ChecklistInput {
  /** boards the current architecture has (always at least 1) */
  boardCount: number
  /** enabled components on the master and (for dual) the slave */
  enabledMaster: number
  enabledSlave: number
  isDual: boolean
  /** a transport was chosen (first run or Deck Settings) */
  transportChosen: boolean
  effective: 'midi' | 'websocket' | null
  /** OBS bindings in the mapping */
  bindings: number
  /** the identity read answered (the deck is on USB and talking) */
  deckAnswered: boolean
  /** a build finished in this session or the deck reported a firmware */
  builtOrRead: boolean
}

export interface ChecklistItem {
  id: 'deck' | 'controls' | 'obs' | 'build'
  label: string
  done: boolean
  workspace: WorkspaceId
}

export function checklistItems(input: ChecklistInput): ChecklistItem[] {
  const controlsDone = input.enabledMaster > 0 && (!input.isDual || input.enabledSlave > 0)
  // MIDI mode needs only the choice: obs-midi-mg does the answering there. WebSocket
  // mode needs at least one binding — otherwise nothing on the deck reaches OBS.
  const obsDone = input.transportChosen && (input.effective === 'midi' ? true : input.effective === 'websocket' ? input.bindings > 0 : false)
  return [
    { id: 'deck', label: 'Choose your boards', done: input.boardCount >= 1, workspace: 'deck' },
    { id: 'controls', label: 'Set up your controls', done: controlsDone, workspace: 'controls' },
    { id: 'obs', label: 'Connect OBS and decide what each control does', done: obsDone, workspace: 'obs' },
    { id: 'build', label: 'Build and flash the firmware', done: input.builtOrRead, workspace: 'build' },
  ]
}

export function checklistProgress(items: ChecklistItem[]): { done: number; total: number; complete: boolean } {
  const done = items.filter((item) => item.done).length
  return { done, total: items.length, complete: done === items.length }
}
