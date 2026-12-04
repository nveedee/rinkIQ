'use strict'
// ============================================================================
// Restore-CLI für db.json-Backups (siehe server/backup.cjs).
//
//   node server/scripts/restore-backup.cjs --list
//       Listet alle Backups (Alter, Grösse, Grund) auf.
//
//   node server/scripts/restore-backup.cjs [--file <name>]
//       DRY-RUN (Default, sicher): zeigt das zu restaurierende Backup und was es
//       enthält, schreibt NICHTS. Ohne --file das jüngste Backup.
//
//   node server/scripts/restore-backup.cjs --write [--file <name>]
//       Stellt das Backup tatsächlich wieder her. Vorher wird der aktuelle
//       db.json-Stand automatisch als 'prerestore'-Backup gesichert.
//
// PERSIST_DIR wird wie überall aus der Umgebung aufgelöst.
// ============================================================================
const backup = require('../backup.cjs')

function fmtSize(bytes) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function fmtAge(sec) {
  if (sec < 60) return `${sec}s`
  if (sec < 3600) return `${Math.round(sec / 60)} Min.`
  if (sec < 86400) return `${(sec / 3600).toFixed(1)} h`
  return `${(sec / 86400).toFixed(1)} Tage`
}

function main() {
  const args = process.argv.slice(2)
  const write = args.includes('--write')
  const list = args.includes('--list')
  const fileIdx = args.indexOf('--file')
  const file = fileIdx >= 0 ? args[fileIdx + 1] : null

  if (list) {
    const all = backup.listBackups()
    if (!all.length) { console.log('Keine Backups vorhanden in', backup.BACKUP_DIR); return }
    console.log(`${all.length} Backup(s) in ${backup.BACKUP_DIR}:`)
    const now = Date.now()
    for (const b of all) {
      const age = Math.max(0, Math.round((now - b.ts.getTime()) / 1000))
      console.log(`  ${b.file}  ·  ${fmtSize(b.size)}  ·  vor ${fmtAge(age)}${b.reason ? `  ·  ${b.reason}` : ''}`)
    }
    return
  }

  try {
    const res = backup.restoreBackup({ file, dryRun: !write })
    console.log(write ? '[RESTORE] Wiederhergestellt:' : '[RESTORE] DRY-RUN (es wird NICHTS geschrieben):')
    console.log(`  Backup:      ${res.file}`)
    console.log(`  Erstellt:    ${res.createdAt}  (vor ${fmtAge(res.ageSec)})`)
    console.log(`  Grösse:      ${fmtSize(res.compressedSize)} gzip -> ${fmtSize(res.size)} JSON`)
    console.log(`  Inhalt:      ${res.counts.teams} Teams · ${res.counts.players} Spieler · ${res.counts.games} Spiele`)
    if (write) console.log(`  Sicherung des vorherigen Stands: ${res.safetyBackup || '(keine – db.json fehlte)'}`)
    else console.log('  -> Mit --write tatsächlich wiederherstellen.')
  } catch (e) {
    console.error('[RESTORE] Fehler:', e.message)
    process.exitCode = 1
  }
}

if (require.main === module) main()
module.exports = { main }
