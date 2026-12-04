import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fmtDate, fmtTime, fmtDateTime } from './dateFormat.js'

test('BUG-08: formatiert immer in Europe/Zurich, unabhängig von der Betrachter-Zeitzone', () => {
  // Winter (CET, +01:00): 18:45 UTC -> 19:45 Zürich
  assert.equal(fmtTime('2026-12-01T18:45:00Z', { hour: '2-digit', minute: '2-digit' }), '19:45')
  // Sommer (CEST, +02:00): 17:45 UTC -> 19:45 Zürich
  assert.equal(fmtTime('2026-07-01T17:45:00Z', { hour: '2-digit', minute: '2-digit' }), '19:45')
  // Datum kurz vor Mitternacht UTC fällt in Zürich schon auf den Folgetag.
  assert.equal(fmtDate('2026-12-01T23:30:00Z', { day: '2-digit', month: '2-digit' }), '02.12.')
})

test('BUG-08: akzeptiert Date-Objekte und liefert Fallback für ungültige Werte', () => {
  assert.equal(fmtDate(new Date('2026-10-01T12:00:00Z'), { day: '2-digit', month: '2-digit' }), '01.10.')
  assert.equal(fmtDate(null), '–')
  assert.equal(fmtDate('kein-datum'), '–')
  assert.equal(fmtDateTime(undefined, {}, ''), '')
})
