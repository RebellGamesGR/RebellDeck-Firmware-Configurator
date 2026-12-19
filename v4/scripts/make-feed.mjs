#!/usr/bin/env node
// Build (or extend) tauri-latest.json — the feed tauri-plugin-updater polls.
//
//   node scripts/make-feed.mjs <signed-installer> <version> <tag> <platform-key> [--out file]
//
// The signature is the .sig file Tauri wrote next to the installer (minisign text),
// the URL is the GitHub release asset download URL. Running it again with another
// platform key merges into the same file, so one upload step can collect Windows,
// Linux and macOS entries for the same release.
import fs from 'node:fs'
import path from 'node:path'

const [installerArg, version, tag, platform, ...rest] = process.argv.slice(2)
if (!installerArg || !version || !tag || !platform) {
  console.error('usage: node scripts/make-feed.mjs <installer> <version> <tag> <platform-key> [--out file]')
  process.exit(1)
}
const outIndex = rest.indexOf('--out')
const outFile = path.resolve(outIndex >= 0 ? rest[outIndex + 1] : 'tauri-latest.json')
const installer = path.resolve(installerArg)
const sigFile = `${installer}.sig`
if (!fs.existsSync(sigFile)) {
  console.error(`missing signature: ${sigFile}`)
  process.exit(1)
}
const repo = process.env.GITHUB_REPOSITORY || 'RebellGamesGR/RebellDeck-Firmware-Configurator'
const asset = path.basename(installer)
const url = `https://github.com/${repo}/releases/download/${tag}/${asset}`
let feed = { version, notes: `RebellDeck Configurator ${version} (Tauri)`, pub_date: new Date().toISOString(), platforms: {} }
if (fs.existsSync(outFile)) {
  try {
    const existing = JSON.parse(fs.readFileSync(outFile, 'utf-8'))
    if (existing.version === version && existing.platforms) feed = { ...existing, pub_date: existing.pub_date || feed.pub_date }
  } catch {
    /* start fresh */
  }
}
feed.platforms[platform] = { signature: fs.readFileSync(sigFile, 'utf-8').trim(), url }
fs.writeFileSync(outFile, JSON.stringify(feed, null, 2) + '\n')
console.log(`feed ${outFile}: ${version} ${platform} -> ${asset}`)
