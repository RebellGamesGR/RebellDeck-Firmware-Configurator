// Windows PlatformIO toolchain repair (arm-none-eabi-ar.exe "Bad Image" libdep.a).
//
// The earlephilhower toolchain ships a static libdep.a inside lib/bfd-plugins; the mingw
// arm-none-eabi-ar.exe tries to load it as a plugin and Windows aborts with 0xc000012f.
// The shell moves the file aside before the build runs. This pins the wiring and the
// Rust logic's shape; the move itself is unit-tested in v4 (cargo test).

const assert = require('node:assert')
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.resolve(__dirname, '..')
const REN = path.join(ROOT, 'configurator/src/renderer/src')

const platform = fs.readFileSync(path.join(REN, 'lib/platform.ts'), 'utf8')
assert.ok(platform.includes('repairToolchain:'), 'the platform adapter exposes repairToolchain')
assert.ok(platform.includes("call('repair_windows_toolchain')"), 'which invokes the shell command on Tauri')
assert.ok(/repairToolchain: \(\) =>\s*isTauriShell\(\)\s*\?\s*call\('repair_windows_toolchain'\)\s*:\s*Promise\.resolve\(\{ ok: true, moved: false \}\)/.test(platform), 'the Electron branch is a harmless no-op')

const app = fs.readFileSync(path.join(REN, 'App.tsx'), 'utf8')
assert.ok(app.includes('platform.pio?.repairToolchain()'), 'ensureToolchain asks the shell to repair the toolchain on Windows')
const winBlock = app.slice(app.indexOf("if (paths.platform === 'win32') {"), app.indexOf("if (paths.platform === 'win32') {") + 1200)
assert.ok(winBlock.includes('repairToolchain'), 'the repair runs in the Windows branch')
assert.ok(app.includes('moved a Windows-incompatible plugin (libdep.a) aside'), 'the build log says what was done')

const main = fs.readFileSync(path.join(ROOT, 'v4/src-tauri/src/main.rs'), 'utf8')
assert.ok(/#\[tauri::command\]\s*fn repair_windows_toolchain\(\) -> Value/.test(main), 'the command exists')
assert.ok(main.includes('            repair_windows_toolchain,') || main.includes('repair_windows_toolchain,\n'), 'the command is registered in the invoke handler')
assert.ok(main.includes('fn repair_toolchain_at(core_dir: &std::path::Path)'), 'the filesystem logic is factored for testing')
assert.ok(main.includes('.join("bfd-plugins")') && main.includes('.join("libdep.a")'), 'it targets lib/bfd-plugins/libdep.a')
assert.ok(main.includes('.join("bfd-plugins-disabled")'), 'the file is moved aside, not deleted')
assert.ok(main.includes('repair_toolchain_at_moves_the_bad_plugin'), 'the cargo unit test is present')
assert.ok(main.includes('PLATFORMIO_CORE_DIR'), 'it honours PLATFORMIO_CORE_DIR as well as ~/.platformio')

console.log('WIN-TOOLCHAIN TEST: PASS')
