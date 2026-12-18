import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'path'

export default defineConfig({
  main: {
    plugins: [react()],
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/main/index.ts'),
        },
        // ws stays a runtime dependency instead of being bundled. Rollup's
        // commonjs handling compiles ws's `require('bufferutil')` probe into an
        // empty module rather than a throw, so the library's own try/catch never
        // falls back to its JavaScript mask and every send fails with
        // "bufferUtil.mask is not a function" — only in the bundled app, not in
        // the esbuild-bundled test suite. electron-builder ships production
        // dependencies (electron-updater already relies on that).
        external: ['ws'],
      },
    },
  },
  preload: {
    plugins: [react()],
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/preload/index.ts'),
        },
      },
    },
  },
  renderer: {
    plugins: [react()],
    resolve: {
      alias: {
        '@renderer': resolve('src/renderer/src'),
      },
    },
  },
})