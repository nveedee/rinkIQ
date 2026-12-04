import { test } from 'node:test'
import assert from 'node:assert/strict'
import { computeElo } from './elo.js'

// BUG-14: Beim Entfernen des toten Codes (unerreichbarer getKFactor-Fallback,
// immer-neutraler getFormModifier bei formDecayFactor=0) müssen die berechneten
// ELO-Werte BIT-IDENTISCH bleiben. Diese Erwartungswerte wurden mit dem Code
// VOR der Entfernung aufgezeichnet; der Test fixiert sie.
const g = (id, date, h, a, hg, ag, decision) => ({ id, date, homeTeamId: h, awayTeamId: a, homeGoals: hg, awayGoals: ag, decision, status: 'final' })

test('BUG-14: computeElo liefert nach Entfernen des toten Codes identische Ratings', () => {
  const teams = [{ id: 'A' }, { id: 'B' }, { id: 'C' }]
  const games = [
    g('1', '2026-09-01', 'A', 'B', 4, 1, 'REG'),
    g('2', '2026-09-03', 'B', 'C', 2, 3, 'OT'),
    g('3', '2026-09-05', 'C', 'A', 1, 0, 'SO'),
    g('4', '2026-09-07', 'A', 'C', 5, 2, 'REG'),
    g('5', '2026-09-09', 'B', 'A', 3, 2, 'OT'),
    g('6', '2026-09-11', 'C', 'B', 4, 0, 'REG'),
  ]
  const { ratings } = computeElo(teams, games, {})
  assert.equal(ratings.A.toFixed(10), '1519.6673697749')
  assert.equal(ratings.B.toFixed(10), '1474.8790144393')
  assert.equal(ratings.C.toFixed(10), '1505.4536157858')
})
