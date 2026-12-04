import { useEffect, useState, useCallback } from 'react'
import { fmtDateTime } from '../../dateFormat.js'
import { api } from '../../api.js'
import { useData } from '../../DataContext.jsx'
import { toast } from '../../components/ui.jsx'

// ---------------------------------------------------------------------------
// Systemstatus & Datenverwaltung (Admin): detaillierter Sync-Status beider
// Datenquellen inkl. Fehler, Laufzeitinfos, Projektions-Snapshot und manuelle
// Sync-Auslöser. Rein administrativ - serverseitig geschützt (requireAuth).
// ---------------------------------------------------------------------------
function fmt(iso) {
  if (!iso) return '–'
  return fmtDateTime(iso, { dateStyle: 'medium', timeStyle: 'short' })
}

function fmtSize(bytes) {
  if (bytes == null) return '–'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function fmtAge(sec) {
  if (sec == null) return '–'
  if (sec < 60) return `vor ${sec}s`
  if (sec < 3600) return `vor ${Math.round(sec / 60)} Min.`
  if (sec < 86400) return `vor ${(sec / 3600).toFixed(1)} h`
  return `vor ${(sec / 86400).toFixed(1)} Tagen`
}

export default function SystemStatus() {
  const { refresh } = useData()
  const [sys, setSys] = useState(null)
  const [err, setErr] = useState(null)
  const [busy, setBusy] = useState(null) // 'nl' | 'sihf' | null

  const load = useCallback(() => {
    api.getAdminSystem().then((s) => { setSys(s); setErr(null) }).catch((e) => setErr(e.message))
  }, [])

  useEffect(() => { load() }, [load])

  const runNl = async () => {
    setBusy('nl')
    try {
      const res = await api.runNlSync()
      toast(`NL-Sync abgeschlossen${res?.updated != null ? `: ${res.updated} Änderungen` : ''}`)
      await refresh(); load()
    } catch (e) { toast(e.message || 'NL-Sync fehlgeschlagen', true) } finally { setBusy(null) }
  }
  const runSihf = async () => {
    setBusy('sihf')
    try {
      const res = await api.runSync()
      toast(`SIHF-Sync abgeschlossen${res?.updated != null ? `: ${res.updated} Spiele` : ''}`)
      await refresh(); load()
    } catch (e) { toast(e.message || 'SIHF-Sync fehlgeschlagen', true) } finally { setBusy(null) }
  }

  const rt = sys?.runtime

  return (
    <section>
      <h1>Systemstatus & Datenverwaltung</h1>
      {err && <div className="card card-pad bad" style={{ marginBottom: 16 }}>Status nicht verfügbar: {err}</div>}

      <div className="card card-pad" style={{ marginBottom: 16 }}>
        <h2 style={{ marginTop: 0 }}>National-League-API</h2>
        <div className="row" style={{ justifyContent: 'space-between' }}><span className="muted">Letzter Lauf</span><span>{fmt(sys?.sync?.nl?.lastRunAt)}</span></div>
        <div className="row" style={{ justifyContent: 'space-between', marginTop: 4 }}><span className="muted">Letzter Erfolg</span><span>{fmt(sys?.sync?.nl?.lastSuccessAt)}</span></div>
        {sys?.sync?.nl?.lastError && <div className="bad" style={{ marginTop: 6 }}>Letzter Fehler: {sys.sync.nl.lastError}</div>}
        <button className="btn mt" onClick={runNl} disabled={busy} style={{ marginTop: 10 }}>{busy === 'nl' ? 'Synchronisiert…' : 'NL jetzt synchronisieren'}</button>
      </div>

      <div className="card card-pad" style={{ marginBottom: 16 }}>
        <h2 style={{ marginTop: 0 }}>SIHF</h2>
        <div className="row" style={{ justifyContent: 'space-between' }}><span className="muted">Auto-Sync</span><span>{sys?.sync?.sihf?.autoSyncEnabled ? `aktiv${sys.sync.sihf.probe?.source ? ` (${sys.sync.sihf.probe.source})` : ''}` : 'aus (403-Sperre)'}</span></div>
        {sys?.sync?.sihf?.probe && (
          <div className="row" style={{ justifyContent: 'space-between', marginTop: 4 }}><span className="muted">Letzter Test-Request</span><span>{sys.sync.sihf.probe.lastProbeAt ? `${fmt(sys.sync.sihf.probe.lastProbeAt)} · ${sys.sync.sihf.probe.reachable ? 'erreichbar' : `gesperrt (${sys.sync.sihf.probe.lastStatus ?? 'Fehler'})`}` : 'noch keiner'}</span></div>
        )}
        <div className="row" style={{ justifyContent: 'space-between', marginTop: 4 }}><span className="muted">Letzter Lauf</span><span>{fmt(sys?.sync?.sihf?.lastRunAt)}</span></div>
        <div className="row" style={{ justifyContent: 'space-between', marginTop: 4 }}><span className="muted">Letzter Erfolg</span><span>{fmt(sys?.sync?.sihf?.lastSuccessAt)}</span></div>
        {sys?.sync?.sihf?.lastError && <div className="bad" style={{ marginTop: 6 }}>Letzter Fehler: {sys.sync.sihf.lastError}</div>}
        {sys?.sync?.sihf?.healthWarning && <div className="bad" style={{ marginTop: 6 }}>Gesundheitswarnung: {sys.sync.sihf.healthWarning}</div>}
        {sys?.sync?.sihf?.detailRequests != null && <div className="muted" style={{ marginTop: 6, fontSize: 12 }}>
          Detail-Requests: {sys.sync.sihf.detailRequests} · Fehler: {sys.sync.sihf.detailFailures} · Fehlerquote: {Math.round((sys.sync.sihf.detailFailureRate || 0) * 1000) / 10}%
        </div>}
        <button className="btn mt" onClick={runSihf} disabled={busy} style={{ marginTop: 10 }}>{busy === 'sihf' ? 'Synchronisiert…' : 'SIHF jetzt synchronisieren'}</button>
      </div>

      <div className="card card-pad" style={{ marginBottom: 16 }}>
        <h2 style={{ marginTop: 0 }}>Season-Projektion (Snapshot für Public Edition)</h2>
        {sys?.projectionSnapshot ? (
          <>
            <div className="row" style={{ justifyContent: 'space-between' }}><span className="muted">Berechnet am</span><span>{fmt(sys.projectionSnapshot.computedAt)}</span></div>
            {sys.projectionSnapshot.projectionVersion != null && (
              <div className="row" style={{ justifyContent: 'space-between', marginTop: 4 }}><span className="muted">Projektions-Version</span><span>v{sys.projectionSnapshot.projectionVersion}</span></div>
            )}
            <div className="row" style={{ justifyContent: 'space-between', marginTop: 4 }}><span className="muted">Simulationsläufe</span><span>{sys.projectionSnapshot.runs?.toLocaleString('de-CH')}</span></div>
            <div className="row" style={{ justifyContent: 'space-between', marginTop: 4 }}><span className="muted">Offene Spiele</span><span>{sys.projectionSnapshot.scheduledCount}</span></div>
          </>
        ) : <div className="muted">Noch kein Snapshot berechnet (läuft nach dem nächsten Sync automatisch).</div>}
      </div>

      <div className="card card-pad" style={{ marginBottom: 16 }}>
        <h2 style={{ marginTop: 0 }}>Backups (db.json)</h2>
        {sys?.backups?.latest ? (
          <>
            <div className="row" style={{ justifyContent: 'space-between' }}><span className="muted">Letztes Backup</span><span>{fmt(sys.backups.latest.createdAt)} ({fmtAge(sys.backups.latest.ageSec)})</span></div>
            <div className="row" style={{ justifyContent: 'space-between', marginTop: 4 }}><span className="muted">Grösse (gzip)</span><span>{fmtSize(sys.backups.latest.size)}</span></div>
            <div className="row" style={{ justifyContent: 'space-between', marginTop: 4 }}><span className="muted">Anzahl aufbewahrt</span><span>{sys.backups.count} (14 täglich + 8 wöchentlich)</span></div>
            <div className="row" style={{ justifyContent: 'space-between', marginTop: 4 }}><span className="muted">Off-Site (GitHub)</span><span>{sys.backups.offsite ? 'aktiv' : 'aus'}</span></div>
            {sys.backups.latest.reason && <div className="muted" style={{ marginTop: 6, fontSize: 12 }}>Auslöser: {sys.backups.latest.reason} · {sys.backups.latest.file}</div>}
            {sys.backups.latest.ageSec > 36 * 3600 && <div className="bad" style={{ marginTop: 6 }}>Achtung: Letztes Backup älter als 36 h.</div>}
          </>
        ) : <div className="muted">Noch kein Backup vorhanden (läuft automatisch kurz nach dem Serverstart und danach täglich).</div>}
      </div>

      <div className="card card-pad">
        <h2 style={{ marginTop: 0 }}>Laufzeit</h2>
        <div className="row" style={{ justifyContent: 'space-between' }}><span className="muted">Umgebung</span><span>{rt?.nodeEnv || '–'}</span></div>
        <div className="row" style={{ justifyContent: 'space-between', marginTop: 4 }}><span className="muted">Uptime</span><span>{rt ? `${Math.floor(rt.uptimeSec / 3600)}h ${Math.floor((rt.uptimeSec % 3600) / 60)}m` : '–'}</span></div>
      </div>
    </section>
  )
}
