#!/usr/bin/env node
// Build the complete tauri-latest.json for a release from the collected release assets.
//
//   node scripts/make-release-feed.mjs <version> <tag> <assets-dir> [out.json]
//
// Looks (recursively) in <assets-dir> for the release-named files:
//   RebellDeck-Configurator-Setup-<v>.exe(.sig)
//   RebellDeck-Configurator-<v>-x86_64.AppImage(.sig)
//   RebellDeck-Configurator-<v>-x86_64.deb(.sig)
//   RebellDeck-Configurator-<v>-aarch64.app.tar.gz(.sig)
// Tauri's updater looks up `{os}-{arch}-{installer}` first and falls back to `{os}-{arch}`;
// the manifest carries both. The installer-specific key matters on Linux: a .deb install
// verifies a .deb payload (and refuses an AppImage with "invalid updater binary format"),
// while an AppImage install takes the AppImage.
import fs from 'node:fs'
import path from 'node:path'

const [version, tag, assetsArg, outArg] = process.argv.slice(2)
if (!version || !tag || !assetsArg) {
  console.error('usage: node scripts/make-release-feed.mjs <version> <tag> <assets-dir> [out.json]')
  process.exit(1)
}
const assetsDir = path.resolve(assetsArg)
const outFile = path.resolve(outArg || 'tauri-latest.json')
const repo = process.env.GITHUB_REPOSITORY || 'RebellGamesGR/RebellDeck-Firmware-Configurator'

function findFile(name) {
  const stack = [assetsDir]
  while (stack.length) {
    const dir = stack.pop()
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) stack.push(full)
      else if (entry.name === name) return full
    }
  }
  return null
}

const expected = {
  win: `RebellDeck-Configurator-Setup-${version}.exe`,
  appimage: `RebellDeck-Configurator-${version}-x86_64.AppImage`,
  deb: `RebellDeck-Configurator-${version}-x86_64.deb`,
  mac: `RebellDeck-Configurator-${version}-aarch64.app.tar.gz`,
}
const keysFor = {
  win: ['windows-x86_64-nsis', 'windows-x86_64'],
  appimage: ['linux-x86_64-appimage', 'linux-x86_64'],
  deb: ['linux-x86_64-deb'],
  mac: ['darwin-aarch64-app', 'darwin-aarch64'],
}
const platforms = {}
for (const [kind, name] of Object.entries(expected)) {
  const file = findFile(name)
  const sigFile = file && `${file}.sig`
  if (!file || !fs.existsSync(sigFile)) {
    console.error(`missing asset or signature for ${kind}: ${name}(.sig) in ${assetsDir}`)
    process.exit(1)
  }
  const signature = fs.readFileSync(sigFile, 'utf-8').trim()
  const url = `https://github.com/${repo}/releases/download/${tag}/${name}`
  for (const key of keysFor[kind]) platforms[key] = { signature, url }
}
const feed = {
  version,
  notes: `RebellDeck Configurator ${version}`,
  pub_date: new Date().toISOString(),
  platforms,
}
fs.writeFileSync(outFile, JSON.stringify(feed, null, 2) + '\n')
console.log(`feed ${outFile}: ${version} (${Object.keys(platforms).join(', ')})`)
