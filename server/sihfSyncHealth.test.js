import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'

const SYNC = path.join(process.cwd(), 'server', 'scripts', 'sync-sihf.cjs')

function runIsolated({ failures, total }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nl-sihf-health-'))
  const games = Array.from({ length: total }, (_, i) => ({
    id: `game_2026-12-04_test_${i}`,
    date: '2026-12-04',
    time: '19:45',
    homeTeamId: 'team_klo',
    awayTeamId: 'team_zug',
    status: 'scheduled',
    sihfGameId: `2027110500018${i}`,
  }))
  fs.writeFileSync(path.join(dir, 'db.json'), JSON.stringify({ teams: [], players: [], games, predictions: [] }))
  const script = `
    const s = require(${JSON.stringify(SYNC)})
    const failures = ${JSON.stringify(failures)}
    s.runSync({
      write: true,
      now: new Date('2026-12-04T12:00:00+01:00'),
      log: () => {},
      fetchGame: async (id) => failures.includes(id) ? Promise.reject(new Error('HTTP 403')) : { status: 404, json: null },
    }).then((summary) => console.log(JSON.stringify({ summary, status: s.readSyncStatus() })))
      .catch((error) => { console.error(error); process.exitCode = 1 })
  `
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['-e', script], {
      cwd: process.cwd(),
      env: { ...process.env, PERSIST_DIR: dir },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => { stdout += chunk })
    child.stderr.on('data', (chunk) => { stderr += chunk })
    child.on('error', reject)
    child.on('exit', (code) => {
      try {
        if (code !== 0) throw new Error(stderr || `child exited ${code}`)
        resolve(JSON.parse(stdout.trim()))
      } catch (error) { reject(error) }
      finally { fs.rmSync(dir, { recursive: true, force: true }) }
    })
  })
}

test('SIHF-Detail-Health-Warnung wird bei mehr als 20% Fehlerquote geloggt und gespeichert', async () => {
  const ids = ['20271105000180', '20271105000181']
  const { summary, status } = await runIsolated({ failures: ids, total: 5 })
  assert.equal(summary.detailRequests, 5)
  assert.equal(summary.detailFailures, 2)
  assert.equal(summary.detailFailureRate, 0.4)
  assert.match(summary.healthWarning, /40\.0%/)
  assert.equal(status.healthWarning, summary.healthWarning)
  assert.equal(status.detailFailureRate, 0.4)
})

test('SIHF-Detail-Health bleibt ohne Warnung bei höchstens 20% Fehlerquote', async () => {
  const ids = ['20271105000180']
  const { summary, status } = await runIsolated({ failures: ids, total: 5 })
  assert.equal(summary.detailFailureRate, 0.2)
  assert.equal(summary.healthWarning, null)
  assert.equal(status.healthWarning, null)
})
