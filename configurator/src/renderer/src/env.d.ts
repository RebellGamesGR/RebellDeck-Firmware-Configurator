/// <reference types="vite/client" />

// Mirrors src/preload/index.ts exactly. The renderer reaches these through
// contextBridge; without this declaration every window.electron.* is a type
// error even though it works at runtime.

// window.electron is declared by src/preload/index.ts's `declare global`; the
// renderer must not declare it again with a different shape.
