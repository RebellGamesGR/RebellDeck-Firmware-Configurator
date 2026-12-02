/// <reference types="vite/client" />

interface Window {
  electron: {
    app: {
      getPaths: () => Promise<Record<string, string>>
    }
    dialog: {
      openFile: (options?: Record<string, any>) => Promise<string | null>
    }
    shell: {
      openExternal: (url: string) => void
    }
    process: {
      spawn: (command: string, args: string[], options?: Record<string, any>) => {
        on: (event: string, listener: (...args: any[]) => void) => void
        kill: () => void
      }
    }
    fs: {
      readFile: (path: string, encoding?: string) => Promise<string>
      writeFile: (path: string, data: string) => Promise<void>
    }
    firmware: {
      flashUf2: (arch: string, envs: string[]) => Promise<{ success: boolean; message: string }>
      prepareBundled: (arch: string, envs: string[]) => Promise<{ success: boolean; message: string }>
    }
  }
}
