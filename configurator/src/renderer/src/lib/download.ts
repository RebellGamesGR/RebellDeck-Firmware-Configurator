/**
 * Saving a file from the renderer.
 *
 * The obvious way - a blob URL, an anchor with a download attribute, a click - does not survive
 * Electron. The downloader writes the blob to a temporary name and never renames it, so what
 * appears in Downloads is a UUID with a .tmp extension: the file is there, complete, and useless.
 * Revoking the URL a minute later does not help; the naming is the downloader's own doing.
 *
 * So go through the desktop: ask for a path, then write it. That also gives the user a say in
 * where the file goes, and a cancel is a cancel rather than a stray file. The anchor remains as a
 * fallback for the renderer being opened outside Electron.
 */

type SaveResult = 'saved' | 'cancelled' | 'failed'

type DesktopBridge = {
  dialog?: { saveFile: (options: unknown) => Promise<{ canceled: boolean; filePath?: string }> }
  fs?: { writeFile: (path: string, content: string) => Promise<{ success: boolean; error?: string }> }
}

/** What the preload exposes on `window.electron`, if anything. */
function bridge(): DesktopBridge | null {
  const electron = (window as unknown as { electron?: DesktopBridge }).electron
  return electron && electron.dialog && electron.fs ? electron : null
}

const FILTERS: Record<string, { name: string; extensions: string[] }[]> = {
  'application/json': [{ name: 'JSON', extensions: ['json'] }],
  'text/html': [{ name: 'HTML', extensions: ['html'] }],
  'application/zip': [{ name: 'Zip archive', extensions: ['zip'] }],
}

/**
 * Save `text` as `filename`, asking for a location when the desktop bridge is there.
 * Returns what happened so a caller can say so.
 */
export async function saveText(
  filename: string,
  text: string,
  type = 'application/json'
): Promise<SaveResult> {
  const desktop = bridge()
  if (desktop && desktop.dialog && desktop.fs) {
    try {
      const target = await desktop.dialog.saveFile({
        defaultPath: filename,
        filters: FILTERS[type] || [{ name: 'All files', extensions: ['*'] }],
      })
      if (target.canceled || !target.filePath) return 'cancelled'
      const written = await desktop.fs.writeFile(target.filePath, text)
      return written && written.success ? 'saved' : 'failed'
    } catch {
      return 'failed'
    }
  }

  // Outside Electron - a plain browser tab - the anchor is all there is.
  const url = URL.createObjectURL(new Blob([text], { type }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.rel = 'noopener'
  anchor.style.display = 'none'
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 60000)
  return 'saved'
}

/** A filename stem from the configuration's name: no spaces, no surprises. */
export function filenameStem(name: string | undefined, fallback: string): string {
  const stem = (name || fallback).trim().replace(/[^\w.-]+/g, '_').replace(/^_+|_+$/g, '')
  return stem || fallback
}
