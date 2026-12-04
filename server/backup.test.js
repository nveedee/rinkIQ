// Isoliert in einem Temp-PERSIST_DIR, kein echter Netzwerk-/Produktionszugriff.
// PERSIST_DIR MUSS vor dem Require von backup.cjs gesetzt sein (DB_PATH/BACKUP_DIR
// sind Modul-Konstanten).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { createRequire } from 'node:module'

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'nl-backup-test-'))
process.env.PERSIST_DIR = TMP

const require = createRequire(import.meta.url)
const backup = require('./backup.cjs')

const DB_PATH = path.join(TMP, 'db.json')
const BACKUP_DIR = path.join(TMP, 'backups')

function writeDb(obj) { fs.writeFileSync(DB_PATH, JSON.stringify(obj)) }
function dayAgo(base, days, hour = 12) {
  const d = new Date(base)
  d.setUTCDate(d.getUTCDate() - days)
  d.setUTCHours(hour, 0, 0, 0)
  return d
}
// Backup-Datei mit kontrolliertem Zeitstempel direkt schreiben (ohne Rotation).
function fakeBackup(date, reason = 'daily', body = { teams: [], games: [] }) {
  fs.mkdirSync(BACKUP_DIR, { recursive: true })
  const name = `db-${backup._internal.tsForFile(date)}-${reason}.json.gz`
  fs.writeFileSync(path.join(BACKUP_DIR, name), zlib.gzipSync(Buffer.from(JSON.stringify(body))))
  return name
}
function clearBackups() { fs.rmSync(BACKUP_DIR, { recursive: true, force: true }) }

test('Rotation: pro Tag nur das jüngste Backup behalten', () => {
  clearBackups()
  const base = new Date('2026-12-04T12:00:00Z')
  fakeBackup(dayAgo(base, 0, 8), 'daily')
  const newest = fakeBackup(dayAgo(base, 0, 20), 'import') // selber Tag, später
  const yesterday = fakeBackup(dayAgo(base, 1), 'daily')
  backup.rotateBackups()
  const files = backup.listBackups().map((b) => b.file)
  assert.equal(files.length, 2, 'ein Tag mit 2 Backups -> 1, Vortag -> 1')
  assert.ok(files.includes(newest), 'jüngstes des Tages bleibt')
  assert.ok(files.includes(yesterday), 'Vortag bleibt')
})

test('Rotation: 14 tägliche + 8 wöchentliche', () => {
  clearBackups()
  const base = new Date('2026-12-04T12:00:00Z')
  for (let i = 0; i < 100; i++) fakeBackup(dayAgo(base, i), 'daily')
  backup.rotateBackups()
  const kept = backup.listBackups()
  assert.equal(kept.length, 14 + 8, 'genau 14 tägliche + 8 wöchentliche')
  // Die 14 jüngsten Tage müssen alle erhalten sein.
  const keptSet = new Set(kept.map((b) => b.file))
  for (let i = 0; i < 14; i++) {
    const name = `db-${backup._internal.tsForFile(dayAgo(base, i))}-daily.json.gz`
    assert.ok(keptSet.has(name), `Tag -${i} muss als tägliches Backup bleiben`)
  }
  // Das älteste (Tag -99) muss weg sein.
  assert.ok(!keptSet.has(`db-${backup._internal.tsForFile(dayAgo(base, 99))}-daily.json.gz`), 'ältestes Backup rotiert raus')
})

test('createBackup schreibt gzip und rotiert', () => {
  clearBackups()
  writeDb({ teams: [{ id: 't' }], players: [], games: [{ id: 'g' }] })
  const r = backup.createBackup({ reason: 'test' })
  assert.ok(r && r.file.endsWith('.json.gz'))
  assert.ok(fs.existsSync(r.path))
  const back = JSON.parse(zlib.gunzipSync(fs.readFileSync(r.path)).toString('utf-8'))
  assert.equal(back.teams.length, 1)
})

test('restoreBackup: Roundtrip stellt den gesicherten Stand wieder her', () => {
  clearBackups()
  writeDb({ teams: [{ id: 'a' }], players: [], games: [{ id: 'g1' }, { id: 'g2' }] })
  backup.createBackup({ reason: 'test' })
  // db.json nach dem Backup verändern
  writeDb({ teams: [], players: [], games: [] })
  const res = backup.restoreBackup({})
  assert.equal(res.dryRun, false)
  assert.equal(res.counts.games, 2)
  const restored = JSON.parse(fs.readFileSync(DB_PATH, 'utf-8'))
  assert.equal(restored.games.length, 2, 'db.json entspricht wieder dem Backup')
  assert.ok(res.safetyBackup, 'Sicherungskopie des vorherigen Stands angelegt')
})

test('restoreBackup: dry-run schreibt nichts', () => {
  clearBackups()
  writeDb({ teams: [{ id: 'x' }], players: [], games: [{ id: 'g' }] })
  backup.createBackup({ reason: 'test' })
  writeDb({ teams: [], players: [], games: [] }) // aktueller (leerer) Stand
  const res = backup.restoreBackup({ dryRun: true })
  assert.equal(res.dryRun, true)
  assert.equal(res.counts.games, 1, 'Backup-Inhalt wird gemeldet')
  const current = JSON.parse(fs.readFileSync(DB_PATH, 'utf-8'))
  assert.equal(current.games.length, 0, 'db.json unverändert im Dry-Run')
})

test('restoreBackup: unbekannte Datei wird abgewiesen (kein Pfad-Traversal)', () => {
  clearBackups()
  writeDb({ teams: [], players: [], games: [] })
  backup.createBackup({ reason: 'test' })
  assert.throws(() => backup.restoreBackup({ file: '../../etc/passwd' }), /nicht gefunden/)
})

test('preBackfillBackup: --write legt ein Backup an', () => {
  clearBackups()
  writeDb({ teams: [{ id: 't' }], players: [], games: [{ id: 'g' }] })
  const r = backup.preBackfillBackup({ write: true, reason: 'resync-nl' })
  assert.ok(r && fs.existsSync(r.path), 'Backup-Datei existiert')
  assert.equal(backup.listBackups().length, 1, 'genau ein Backup angelegt')
})

test('preBackfillBackup: Dry-Run (write=false) sichert nichts', () => {
  clearBackups()
  writeDb({ teams: [], players: [], games: [] })
  const r = backup.preBackfillBackup({ write: false })
  assert.equal(r, null, 'kein Backup im Dry-Run')
  assert.equal(backup.listBackups().length, 0, 'keine Backup-Datei angelegt')
})

test('latestBackupInfo liefert Anzahl und jüngstes Backup', () => {
  clearBackups()
  const base = new Date('2026-12-04T12:00:00Z')
  fakeBackup(dayAgo(base, 2), 'daily')
  const newest = fakeBackup(dayAgo(base, 0), 'daily')
  const info = backup.latestBackupInfo()
  assert.equal(info.count, 2)
  assert.equal(info.latest.file, newest)
  assert.ok(info.latest.ageSec >= 0)
})
