/// <reference types="vite/client" />

// Mirrors src/preload/index.ts exactly. The renderer reaches these through
// contextBridge; without this declaration every window.electron.* is a type
// error even though it works at runtime.
interface Window {
  electron: {
    app: {
      getPaths: () => Promise<{
        userData: string
        temp: string
        exe: string
        resources: string
        generator: string
        schema: string
        examples: string
      }>
    }
    dialog: {
      openFile: (options?: { title?: string; properties?: string[]; filters?: Array<{ name: string; extensions: string[] }> }) => Promise<{ canceled: boolean; filePaths: string[] }>
      saveFile: (options?: { title?: string; defaultPath?: string }) => Promise<{ canceled: boolean; filePath?: string }>
    }
    shell: {
      openExternal: (url: string) => Promise<void>
    }
    process: {
      spawn: (
        command: string,
        args: string[],
        options?: { cwd?: string; input?: string; env?: Record<string, string> }
      ) => Promise<{ code: number; stdout: string; stderr: string }>
      onStdout: (callback: (data: string) => void) => void
      onStderr: (callback: (data: string) => void) => void
      removeListeners: () => void
    }
    fs: {
      readFile: (filePath: string) => Promise<{ success: boolean; content?: string; error?: string }>
      writeFile: (filePath: string, content: string) => Promise<{ success: boolean; error?: string }>
    }
    firmware: {
      flashUf2: (arch: string, envs: string[]) => Promise<{ success: boolean; copied?: string[]; error?: string }>
      prepareBundled: () => Promise<{ success: boolean; path?: string; error?: string }>
    }
  }
}

