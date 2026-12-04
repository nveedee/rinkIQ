'use strict'
// ============================================================================
// Off-Site-Backup in ein PRIVATES GitHub-Repo (GitHub Contents-API).
//
// Rein über Umgebungsvariablen konfiguriert - KEIN Secret im Code/Repo:
//   GITHUB_BACKUP_TOKEN   Fine-grained PAT, nur Ziel-Repo, Contents: Read&Write
//   GITHUB_BACKUP_REPO    "owner/name" des privaten Backup-Repos
//   GITHUB_BACKUP_BRANCH  optional, Default "main"
//   GITHUB_BACKUP_DIR     optional, Unterordner im Repo, Default "backups"
//   GITHUB_BACKUP_KEEP    optional, wie viele Backups im Repo behalten (Default 30)
//
// Ist Token oder Repo nicht gesetzt, ist Off-Site einfach AUS (kein Fehler).
// Der Token wird nie geloggt. Läuft auf dem Render-Free-Plan (nur ausgehendes
// HTTPS nötig). Nutzt das in Node 18+ eingebaute global fetch.
// ============================================================================
const fs = require('fs')

function cfg() {
  const token = process.env.GITHUB_BACKUP_TOKEN
  const repo = process.env.GITHUB_BACKUP_REPO
  if (!token || !repo) return null
  return {
    token,
    repo,
    branch: process.env.GITHUB_BACKUP_BRANCH || 'main',
    dir: (process.env.GITHUB_BACKUP_DIR || 'backups').replace(/^\/+|\/+$/g, ''),
    keep: Number(process.env.GITHUB_BACKUP_KEEP) || 30,
    apiBase: (process.env.GITHUB_API_BASE || 'https://api.github.com').replace(/\/+$/, ''),
  }
}

function isConfigured() { return cfg() != null }

function ghHeaders(c) {
  return {
    Authorization: `Bearer ${c.token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'nl-tracker-backup', // generisch, keine Nutzeridentität
    'Content-Type': 'application/json',
  }
}

async function ghFetch(c, url, opts = {}, { timeoutMs = 15000, fetchImpl = globalThis.fetch } = {}) {
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(new Error('Timeout')), timeoutMs)
  try {
    const res = await fetchImpl(url, { ...opts, headers: { ...ghHeaders(c), ...(opts.headers || {}) }, signal: ctrl.signal })
    const text = await res.text()
    let json = null
    try { json = text ? JSON.parse(text) : null } catch { /* leere/nicht-JSON-Antwort */ }
    return { status: res.status, ok: res.ok, json }
  } finally { clearTimeout(t) }
}

function contentsUrl(c, repoPath, query = '') {
  // Pfadsegmente einzeln enkodieren, '/' erhalten.
  const enc = repoPath.split('/').map(encodeURIComponent).join('/')
  return `${c.apiBase}/repos/${c.repo}/contents/${enc}${query}`
}

// Aus GitHub-Verzeichniseinträgen die zu löschenden Backups wählen: alle ausser
// den `keep` jüngsten. Dateiname ist sortierbar (UTC-Zeitstempel) -> neueste
// zuerst. Reine Funktion (ohne Netzwerk) für die Tests.
function selectForPrune(entries, keep) {
  const gz = (entries || []).filter((e) => e && e.type === 'file' && /\.json\.gz$/.test(e.name))
  gz.sort((a, b) => (a.name < b.name ? 1 : a.name > b.name ? -1 : 0)) // neueste zuerst
  return gz.slice(Math.max(0, keep))
}

async function prune(c, netOpts) {
  const list = await ghFetch(c, contentsUrl(c, c.dir, `?ref=${encodeURIComponent(c.branch)}`), {}, netOpts)
  if (list.status === 404 || !Array.isArray(list.json)) return []
  const deleted = []
  for (const e of selectForPrune(list.json, c.keep)) {
    const r = await ghFetch(c, contentsUrl(c, `${c.dir}/${e.name}`), {
      method: 'DELETE',
      body: JSON.stringify({ message: `prune: ${e.name}`, sha: e.sha, branch: c.branch }),
    }, netOpts)
    if (r.ok) deleted.push(e.name)
  }
  return deleted
}

// Lädt eine lokale Backup-Datei als neue Datei ins Repo (eindeutiger Name ->
// kein SHA/Update nötig) und prunt danach auf die jüngsten `keep`. Wirft bei
// einem PUT-Fehler; Prune-Fehler sind nicht fatal.
async function pushFile({ localPath, remoteName }, netOpts) {
  const c = cfg()
  if (!c) return { skipped: true, reason: 'not-configured' }
  const content = fs.readFileSync(localPath).toString('base64')
  const repoPath = `${c.dir}/${remoteName}`
  const put = await ghFetch(c, contentsUrl(c, repoPath), {
    method: 'PUT',
    body: JSON.stringify({ message: `backup: ${remoteName}`, content, branch: c.branch }),
  }, netOpts)
  if (!put.ok) throw new Error(`GitHub PUT ${put.status}${put.json && put.json.message ? ': ' + put.json.message : ''}`)
  let pruned = []
  try { pruned = await prune(c, netOpts) } catch { /* Prune best effort */ }
  return { ok: true, repoPath, pruned }
}

module.exports = { isConfigured, pushFile, prune, selectForPrune, _cfg: cfg }
