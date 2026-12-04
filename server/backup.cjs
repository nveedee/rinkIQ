'use strict'
// ============================================================================
// Automatische Backups von db.json (gzip, mit Zeitstempel) + Rotation + Restore.
//
// Ablage: PERSIST_DIR/backups/db-<UTC-Zeitstempel>-<grund>.json.gz
//   Beispiel: db-2026-12-04T21-46-45Z-import.json.gz
//
// Ausgelöst:
//   - täglich (Timer in server/index.js),
//   - vor jedem Import/Reset (server/index.js),
//   - vor einem Backfill (CLI-Schreiblauf von sync-sihf.cjs).
//
// Rotation (rotateBackups): 14 tägliche + 8 wöchentliche. Pro Tag wird das
// JÜNGSTE Backup behalten (Intra-Tag-Kopien, z.B. mehrere Importe am selben Tag,
// werden zusammengefasst), für die 14 jüngsten Tage mit Backup. Alles ältere
// wird auf das jüngste Backup je ISO-Woche reduziert, für die 8 jüngsten Wochen.
//
// Als .cjs geschrieben, damit sowohl der ESM-Server (server/index.js) als auch
// die CJS-Sync-Skripte (sync-sihf.cjs) es nutzen können. PERSIST_DIR wird wie in
// den übrigen Modulen aus der Umgebung aufgelöst (Render-Disk) bzw. server/data.
// ============================================================================
const fs = require('fs')
const path = require('path')
const zlib = require('zlib')

const PERSIST_DIR = process.env.PERSIST_DIR || path.join(__dirname, 'data')
const DB_PATH = path.join(PERSIST_DIR, 'db.json')
const BACKUP_DIR = path.join(PERSIST_DIR, 'backups')

const DAILY_KEEP = 14
const WEEKLY_KEEP = 8

// db-YYYY-MM-DDTHH-mm-ssZ-<grund>.json.gz  (Grund optional, [a-z0-9])
const FILE_RE = /^db-(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})Z(?:-([a-z0-9]+))?\.json\.gz$/

// Dateiname-Zeitstempel: UTC, sortierbar, ohne ':' (dateisystemtauglich).
function tsForFile(d = new Date()) {
  return d.toISOString().replace(/\.\d{3}Z$/, 'Z').replace(/:/g, '-')
}

// Dateiname-Match -> Date (UTC).
function parseFileTs(m) {
  // m = [full, date, HH, mm, ss, reason]
  return new Date(`${m[1]}T${m[2]}:${m[3]}:${m[4]}Z`)
}

// Tages-/Wochen-Schlüssel in Europe/Zurich (Rotation folgt der lokalen Zeit).
const dayFmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Zurich', year: 'numeric', month: '2-digit', day: '2-digit',
})
function dayKey(d) { return dayFmt.format(d) } // YYYY-MM-DD

function weekKey(d) {
  const [y, mo, day] = dayKey(d).split('-').map(Number)
  const dt = new Date(Date.UTC(y, mo - 1, day))
  const dow = (dt.getUTCDay() + 6) % 7 // Mo=0 … So=6
  dt.setUTCDate(dt.getUTCDate() - dow + 3) // Donnerstag der ISO-Woche
  const firstThu = new Date(Date.UTC(dt.getUTCFullYear(), 0, 4))
  const week = 1 + Math.round(((dt - firstThu) / 86400000 - 3 + ((firstThu.getUTCDay() + 6) % 7)) / 7)
  return `${dt.getUTCFullYear()}-W${String(week).padStart(2, '0')}`
}

// Alle Backups (neueste zuerst) mit Metadaten.
function listBackups() {
  let names
  try { names = fs.readdirSync(BACKUP_DIR) } catch { return [] }
  const out = []
  for (const name of names) {
    const m = FILE_RE.exec(name)
    if (!m) continue
    const full = path.join(BACKUP_DIR, name)
    let size = 0
    try { size = fs.statSync(full).size } catch { continue }
    out.push({ file: name, path: full, ts: parseFileTs(m), reason: m[5] || null, size })
  }
  out.sort((a, b) => b.ts - a.ts)
  return out
}

// 14 tägliche + 8 wöchentliche behalten, Rest löschen. Gibt behaltene/gelöschte
// Dateinamen zurück.
function rotateBackups() {
  const all = listBackups() // neueste zuerst
  const keep = new Set()

  // Täglich: jüngstes Backup je Tag, für die 14 jüngsten Tage mit Backup.
  const newestPerDay = new Map()
  for (const b of all) { const k = dayKey(b.ts); if (!newestPerDay.has(k)) newestPerDay.set(k, b) }
  const dailyDays = [...newestPerDay.keys()].sort().reverse().slice(0, DAILY_KEEP)
  const dailyDaySet = new Set(dailyDays)
  for (const k of dailyDays) keep.add(newestPerDay.get(k).file)

  // Wöchentlich: aus den Backups, deren Tag NICHT schon täglich behalten wird,
  // je ISO-Woche das jüngste, für die 8 jüngsten solcher Wochen.
  const newestPerWeek = new Map()
  for (const b of all) {
    if (dailyDaySet.has(dayKey(b.ts))) continue
    const k = weekKey(b.ts); if (!newestPerWeek.has(k)) newestPerWeek.set(k, b)
  }
  const weeklyWeeks = [...newestPerWeek.keys()].sort().reverse().slice(0, WEEKLY_KEEP)
  for (const k of weeklyWeeks) keep.add(newestPerWeek.get(k).file)

  const deleted = []
  for (const b of all) {
    if (keep.has(b.file)) continue
    try { fs.unlinkSync(b.path); deleted.push(b.file) } catch { /* best effort */ }
  }
  return { kept: [...keep], deleted }
}

// Erstellt eine gzip-Kopie der aktuellen db.json und rotiert danach.
// Gibt null zurück, wenn (noch) keine db.json existiert.
function createBackup({ reason = 'auto', now = new Date() } = {}) {
  if (!fs.existsSync(DB_PATH)) return null
  fs.mkdirSync(BACKUP_DIR, { recursive: true })
  const raw = fs.readFileSync(DB_PATH)
  const gz = zlib.gzipSync(raw)
  const safeReason = String(reason).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 20) || 'auto'
  const file = `db-${tsForFile(now)}-${safeReason}.json.gz`
  const dest = path.join(BACKUP_DIR, file)
  const tmp = `${dest}.tmp`
  fs.writeFileSync(tmp, gz)
  fs.renameSync(tmp, dest)
  const rotated = rotateBackups()
  return { file, path: dest, size: gz.length, reason: safeReason, rotated }
}

// Pre-Backfill-Hook: vor einem ECHTEN (--write) Backfill automatisch sichern.
// Im Dry-Run (write=false) passiert bewusst nichts. Zentral gehalten, damit
// JEDER Backfill-Einstieg (SIHF-Sync + NL-Detail-Backfill) dieselbe Sicherung
// bekommt - so läuft auf Produktion (Render) vor jedem Schreib-Backfill
// garantiert erst ein Backup. Gibt die Backup-Info bzw. null zurück.
function preBackfillBackup({ write = false, reason = 'backfill', log = () => {} } = {}) {
  if (!write) return null
  const info = createBackup({ reason })
  if (info) log(`[BACKUP] Pre-Backfill: ${info.file} (${info.size} B)`)
  else log('[BACKUP] Pre-Backfill: keine db.json vorhanden - übersprungen.')
  return info
}

// Kompakter Status fürs Admin-Dashboard: Anzahl + Alter/Grösse des jüngsten.
function latestBackupInfo() {
  const all = listBackups()
  if (!all.length) return { count: 0, latest: null }
  const l = all[0]
  return {
    count: all.length,
    latest: {
      file: l.file,
      createdAt: l.ts.toISOString(),
      reason: l.reason,
      size: l.size,
      ageSec: Math.max(0, Math.round((Date.now() - l.ts.getTime()) / 1000)),
    },
  }
}

// Stellt ein Backup wieder her. dryRun=true schreibt NICHT, sondern liefert nur
// die Zusammenfassung (Alter, Grösse, Zählwerte). Ohne file wird das jüngste
// Backup genommen. Vor dem echten Überschreiben wird der aktuelle Stand als
// 'prerestore'-Backup gesichert.
function restoreBackup({ file = null, dryRun = false } = {}) {
  const all = listBackups()
  let b
  if (file) {
    const base = path.basename(file) // Pfad-Traversal ausschliessen
    b = all.find((x) => x.file === base)
    if (!b) throw new Error(`Backup nicht gefunden: ${base}`)
  } else {
    b = all[0]
    if (!b) throw new Error('Kein Backup vorhanden.')
  }
  const gz = fs.readFileSync(b.path)
  const raw = zlib.gunzipSync(gz)
  let parsed
  try { parsed = JSON.parse(raw.toString('utf-8')) } catch (e) {
    throw new Error('Backup ist kein gültiges JSON: ' + e.message)
  }
  const summary = {
    file: b.file,
    createdAt: b.ts.toISOString(),
    ageSec: Math.max(0, Math.round((Date.now() - b.ts.getTime()) / 1000)),
    compressedSize: gz.length,
    size: raw.length,
    counts: {
      teams: (parsed.teams || []).length,
      players: (parsed.players || []).length,
      games: (parsed.games || []).length,
    },
    dryRun: Boolean(dryRun),
  }
  if (dryRun) return summary
  const safety = createBackup({ reason: 'prerestore' })
  const tmp = `${DB_PATH}.restore.tmp`
  fs.writeFileSync(tmp, raw)
  fs.renameSync(tmp, DB_PATH)
  summary.safetyBackup = safety ? safety.file : null
  return summary
}

module.exports = {
  createBackup, preBackfillBackup, rotateBackups, listBackups, latestBackupInfo, restoreBackup,
  BACKUP_DIR, DB_PATH, DAILY_KEEP, WEEKLY_KEEP,
  _internal: { dayKey, weekKey, tsForFile, parseFileTs, FILE_RE },
}
