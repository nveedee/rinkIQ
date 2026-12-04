// Off-Site-Backup: reine Logik (Prune-Auswahl, Konfig-Erkennung) + Request-
// Aufbau gegen einen gestubbten fetch. KEIN echter Netzwerkzugriff.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const offsite = require('./offsiteBackup.cjs')

function setEnv(env) {
  for (const k of ['GITHUB_BACKUP_TOKEN', 'GITHUB_BACKUP_REPO', 'GITHUB_BACKUP_BRANCH', 'GITHUB_BACKUP_DIR', 'GITHUB_BACKUP_KEEP', 'GITHUB_API_BASE']) delete process.env[k]
  Object.assign(process.env, env)
}

test('isConfigured: nur mit Token UND Repo', () => {
  setEnv({})
  assert.equal(offsite.isConfigured(), false)
  setEnv({ GITHUB_BACKUP_TOKEN: 'x' })
  assert.equal(offsite.isConfigured(), false)
  setEnv({ GITHUB_BACKUP_TOKEN: 'x', GITHUB_BACKUP_REPO: 'me/backups' })
  assert.equal(offsite.isConfigured(), true)
  setEnv({})
})

test('selectForPrune: behält die keep jüngsten (Name sortierbar), gibt Rest zurück', () => {
  const entries = [
    { type: 'file', name: 'db-2026-12-01T12-00-00Z-daily.json.gz', sha: '1' },
    { type: 'file', name: 'db-2026-12-03T12-00-00Z-daily.json.gz', sha: '3' },
    { type: 'file', name: 'db-2026-12-02T12-00-00Z-daily.json.gz', sha: '2' },
    { type: 'file', name: 'README.md', sha: 'r' }, // ignoriert
    { type: 'dir', name: 'sub', sha: 'd' }, // ignoriert
  ]
  const toDelete = offsite.selectForPrune(entries, 2)
  assert.deepEqual(toDelete.map((e) => e.name), ['db-2026-12-01T12-00-00Z-daily.json.gz'])
  assert.equal(offsite.selectForPrune(entries, 10).length, 0, 'keep >= Anzahl -> nichts löschen')
  assert.equal(offsite.selectForPrune([], 2).length, 0)
})

test('pushFile: PUT mit base64-Inhalt + Prune-DELETE der alten Datei', async () => {
  setEnv({ GITHUB_BACKUP_TOKEN: 'tok', GITHUB_BACKUP_REPO: 'me/backups', GITHUB_BACKUP_KEEP: '1', GITHUB_API_BASE: 'https://api.test' })
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'offsite-'))
  const local = path.join(tmp, 'db-2026-12-04T12-00-00Z-daily.json.gz')
  fs.writeFileSync(local, Buffer.from('HELLO'))

  const calls = []
  const fetchImpl = async (url, opts) => {
    calls.push({ url, method: opts.method || 'GET', body: opts.body })
    if ((opts.method || 'GET') === 'GET') {
      // Verzeichnislisting: zwei Dateien, keep=1 -> die ältere wird gelöscht
      return new Response(JSON.stringify([
        { type: 'file', name: 'db-2026-12-04T12-00-00Z-daily.json.gz', sha: 'new' },
        { type: 'file', name: 'db-2026-11-01T12-00-00Z-daily.json.gz', sha: 'old' },
      ]), { status: 200 })
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200 })
  }

  const res = await offsite.pushFile({ localPath: local, remoteName: 'db-2026-12-04T12-00-00Z-daily.json.gz' }, { fetchImpl })
  assert.equal(res.ok, true)

  const put = calls.find((c) => c.method === 'PUT')
  assert.ok(put, 'PUT wurde gesendet')
  assert.ok(put.url.endsWith('/repos/me/backups/contents/backups/db-2026-12-04T12-00-00Z-daily.json.gz'))
  const putBody = JSON.parse(put.body)
  assert.equal(Buffer.from(putBody.content, 'base64').toString('utf-8'), 'HELLO', 'Inhalt base64-kodiert')

  const del = calls.find((c) => c.method === 'DELETE')
  assert.ok(del && del.url.endsWith('db-2026-11-01T12-00-00Z-daily.json.gz'), 'alte Datei geprunt')
  assert.deepEqual(res.pruned, ['db-2026-11-01T12-00-00Z-daily.json.gz'])
  setEnv({})
})

test('pushFile: PUT-Fehler wirft', async () => {
  setEnv({ GITHUB_BACKUP_TOKEN: 'tok', GITHUB_BACKUP_REPO: 'me/backups', GITHUB_API_BASE: 'https://api.test' })
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'offsite-'))
  const local = path.join(tmp, 'x.json.gz')
  fs.writeFileSync(local, Buffer.from('x'))
  const fetchImpl = async () => new Response(JSON.stringify({ message: 'Bad credentials' }), { status: 401 })
  await assert.rejects(() => offsite.pushFile({ localPath: local, remoteName: 'x.json.gz' }, { fetchImpl }), /GitHub PUT 401/)
  setEnv({})
})

test('pushFile: ohne Konfig -> skipped', async () => {
  setEnv({})
  const res = await offsite.pushFile({ localPath: 'egal', remoteName: 'egal' })
  assert.deepEqual(res, { skipped: true, reason: 'not-configured' })
})
