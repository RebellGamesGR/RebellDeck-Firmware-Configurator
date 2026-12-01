// Integration test for the Electron process:spawn path:
// spawn python with `--config -`, write JSON to stdin, expect generated headers.
const { spawn } = require('child_process')
const fs = require('fs')
const path = require('path')

const root = 'C:/Users/agali/Documents/AI Projects/RebellDeck-Firmware-Configurator'
const outDir = path.join(process.env.TMPDIR || 'C:/Users/agali/AppData/Local/Temp', 'spawn_test_out')
fs.rmSync(outDir, { recursive: true, force: true })

const config = fs.readFileSync(path.join(root, 'examples/dual_pico2.json'), 'utf8')

// Mirrors the compiled ipcMain handler in out/main/index.js
const options = { input: config }
const { input, ...spawnOptions } = options || {}
const proc = spawn('python', [path.join(root, 'generator/cli.py'), '--config', '-', '--out', outDir], {
  cwd: spawnOptions.cwd || process.cwd(),
  ...spawnOptions,
  windowsHide: true,
})
let stdout = '', stderr = ''
if (input !== undefined && proc.stdin) { proc.stdin.write(String(input)); proc.stdin.end() }
proc.stdout.on('data', d => stdout += d.toString())
proc.stderr.on('data', d => stderr += d.toString())
proc.on('close', code => {
  const files = fs.existsSync(outDir) ? fs.readdirSync(outDir).sort() : []
  console.log(JSON.stringify({ code, stdout: stdout.trim(), stderr: stderr.trim(), files }, null, 2))
  const ok = code === 0 && files.length === 5
  console.log(ok ? 'SPAWN-STDIN TEST: PASS' : 'SPAWN-STDIN TEST: FAIL')
  process.exit(ok ? 0 : 1)
})
