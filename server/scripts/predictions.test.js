import { test } from 'node:test'
import assert from 'node:assert/strict'
import { gameKickoffInstant, ensurePredictionSnapshots } from './predictions.js'

test('BUG-07: gameKickoffInstant rechnet Europe/Zurich DST-korrekt in UTC', () => {
  // September: CEST (+02:00) -> 19:45 Zürich = 17:45 UTC
  assert.equal(gameKickoffInstant({ date: '2026-09-01', time: '19:45' }).toISOString(), '2026-09-01T17:45:00.000Z')
  // Dezember: CET (+01:00) -> 19:45 Zürich = 18:45 UTC
  assert.equal(gameKickoffInstant({ date: '2026-12-01', time: '19:45' }).toISOString(), '2026-12-01T18:45:00.000Z')
  assert.equal(gameKickoffInstant({ date: null }), null)
  assert.equal(gameKickoffInstant({ date: '2026-12-01' }).toISOString(), '2026-11-30T23:00:00.000Z') // ohne time -> 00:00 Zürich
})

test('BUG-07: ensurePredictionSnapshots schreibt KEINEN Snapshot nach dem Anpfiff', () => {
  const db = {
    teams: [{ id: 'A', name: 'A' }, { id: 'B', name: 'B' }],
    players: [], settings: {}, predictions: [],
    games: [
      // Anpfiff bereits vorbei, aber Status noch 'scheduled' (verzögerter Sync).
      { id: 'past', status: 'scheduled', homeTeamId: 'A', awayTeamId: 'B', date: '2026-10-01', time: '19:45' },
      // Zukünftiges Spiel -> Snapshot erlaubt.
      { id: 'future', status: 'scheduled', homeTeamId: 'B', awayTeamId: 'A', date: '2027-03-01', time: '19:45' },
    ],
  }
  const res = ensurePredictionSnapshots(db, { now: new Date('2026-12-04T12:00:00Z') })
  assert.equal(res.created, 1)
  assert.equal(res.skippedAfterKickoff, 1)
  assert.deepEqual(db.predictions.map((p) => p.gameId), ['future'])
})

test('BUG-07: ein bereits eingefrorener Snapshot wird nach Anpfiff NICHT mehr aufgefrischt', () => {
  const frozen = { gameId: 'past', homeWinProbability: 0.55, createdAt: '2026-09-30T10:00:00.000Z', updatedAt: '2026-09-30T10:00:00.000Z' }
  const db = {
    teams: [{ id: 'A', name: 'A' }, { id: 'B', name: 'B' }],
    players: [], settings: {}, predictions: [frozen],
    games: [{ id: 'past', status: 'scheduled', homeTeamId: 'A', awayTeamId: 'B', date: '2026-10-01', time: '19:45' }],
  }
  const res = ensurePredictionSnapshots(db, { now: new Date('2026-12-04T12:00:00Z') })
  assert.equal(res.updated, 0)
  assert.equal(res.skippedAfterKickoff, 1)
  assert.equal(db.predictions[0].homeWinProbability, 0.55) // unverändert eingefroren
})
