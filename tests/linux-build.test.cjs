// Linux packaging is one config entry away from being silently wrong: a target that is not
// declared, a Windows-only runtime carried into the Linux bundle, or a path joined with a
// backslash all build fine here and fail on the target. This suite pins the three.

const assert = require('node:assert')
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.resolve(__dirname, '..')
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'configurator', 'package.json'), 'utf8'))
const build = pkg.build

const targets = (build.linux?.target ?? []).map((t) => (typeof t === 'string' ? t : t.target))
assert.ok(targets.includes('AppImage'), 'a Linux build ships an AppImage')
assert.ok(targets.includes('deb'), 'and a .deb for Debian and Ubuntu')
assert.strictEqual(build.linux.category, 'Development')
assert.ok(fs.existsSync(path.join(ROOT, 'configurator', build.linux.icon)), 'the Linux icon exists')

// The bundled Python is a Windows build. On Linux the app uses the system python3 and builds
// its own PlatformIO environment, so shipping the runtime there would be ~150 MB of nothing.
const common = (build.extraResources ?? []).map((e) => e.to)
assert.ok(!common.includes('runtime'), 'the Windows runtime is not in the common resource list')
const win = (build.win?.extraResources ?? []).map((e) => e.to)
assert.ok(win.includes('runtime'), 'the Windows build still carries its interpreter')
for (const shared of ['generator', 'schema', 'examples', 'firmware', 'contract/default-configs']) {
  assert.ok(common.includes(shared), `${shared} ships on every platform`)
  assert.ok(win.includes(shared), `${shared} must also be in the Windows list, which overrides the common one`)
}

// A backslash separator is invisible on Windows and fatal on Linux. The renderer joined paths
// with '\' in a dozen places before this rule existed.
const app = fs.readFileSync(path.join(ROOT, 'configurator', 'src', 'renderer', 'src', 'App.tsx'), 'utf8')
const separator = String.fromCharCode(92).repeat(2)
const offenders = app.split('\n').filter((line) => line.includes(separator) && !line.trim().startsWith('//'))
assert.deepStrictEqual(offenders, [], 'no path may be built with a backslash separator')

// The upgrader that replaces a portable copy must never run inside one.
const main = fs.readFileSync(path.join(ROOT, 'configurator', 'src', 'main', 'index.ts'), 'utf8')
assert.ok(main.includes('PORTABLE_EXECUTABLE_DIR'), 'the portable build finds its own folder')
assert.ok(/if \(isPortable\)/.test(main), 'and refuses to update itself')

console.log('LINUX-BUILD TEST: PASS')
