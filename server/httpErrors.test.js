import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sendServerError } from './httpErrors.js'

function fakeRes() {
  const captured = {}
  return {
    captured,
    status(code) { captured.status = code; return this },
    json(body) { captured.body = body; return this },
  }
}

test('BUG-10: sendServerError gibt dem Client KEINE internen Fehlerdetails zurück', () => {
  const res = fakeRes()
  const logs = []
  const err = new Error('ENOENT: /srv/data/db.json kaputt, interner Pfad')

  sendServerError(res, 422, 'Historischer Replay für dieses Spiel nicht möglich', err, {
    tag: 'REPLAY', logger: (...a) => logs.push(a),
  })

  assert.equal(res.captured.status, 422)
  // Antwort enthält NUR die generische Meldung, kein message/stack/Pfad.
  assert.deepEqual(res.captured.body, { error: 'Historischer Replay für dieses Spiel nicht möglich' })
  assert.equal('message' in res.captured.body, false)
  assert.ok(!JSON.stringify(res.captured.body).includes('ENOENT'))
  assert.ok(!JSON.stringify(res.captured.body).includes('db.json'))

  // Die echten Details landen im Server-Log.
  assert.equal(logs.length, 1)
  assert.equal(logs[0][0], '[REPLAY]')
  assert.ok(String(logs[0][1]).includes('ENOENT'))
})
