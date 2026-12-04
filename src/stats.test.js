// ---------------------------------------------------------------------------
// Tests für die reinen Formatierungs-Helfer in src/stats.js. Fokus:
// fmtSec()-Regressionstest für den "8:60"-Rundungsfehler (siehe Kommentar
// dort) - Ursache war, dass Minuten und Sekunden GETRENNT gerundet wurden
// (Math.floor(v/60) UND Math.round(v%60) je für sich), wodurch das
// Sekunden-Restglied auf 60 aufrunden konnte, statt in die nächste Minute
// überzulaufen.
// ---------------------------------------------------------------------------

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fmtSec, fmtPct, fmtNum, fmtChf, plusMinusStr, computeBoxscoreCoverage, rankStandings, buildHeadToHeadPointsMap, computeStandings, computePlayerStats } from './stats.js'

test('BUG-01 (Plan B): computePlayerStats fällt für SOG und Torhüter-Werte auf NL-Felder zurück', () => {
  const skater = { id: 's1', position: 'F' } // kein apiStats -> box-Quelle
  const goalie = { id: 'g1', position: 'G' }
  const games = [{
    status: 'final', homeTeamId: 'H', awayTeamId: 'A', homeGoals: 2, awayGoals: 3, decision: 'REG',
    playerStats: [
      { playerId: 's1', goals: 1, assists: 0, shotsOnGoalNl: 4 }, // nur NL-SOG, kein kanonisches sog
      { playerId: 'g1', savesNl: 28, goalsAgainstNl: 3 },          // nur NL-Goalie-Felder
    ],
  }]
  const res = computePlayerStats([skater, goalie], games)
  const s = res.find((r) => r.player.id === 's1')
  const g = res.find((r) => r.player.id === 'g1')
  assert.equal(s.sog, 4)                               // aus shotsOnGoalNl
  assert.equal(g.saves, 28)                            // aus savesNl
  assert.equal(g.goalsAgainst, 3)                      // aus goalsAgainstNl
  assert.equal(g.shotsAgainst, 31)                     // saves + GA
  assert.ok(Math.abs(g.savePct - 28 / 31) < 1e-9)

  // Kanonische Felder haben weiterhin Vorrang (NL nur als Fallback).
  const canon = computePlayerStats([skater], [{
    status: 'final', homeTeamId: 'H', awayTeamId: 'A', homeGoals: 1, awayGoals: 0, decision: 'REG',
    playerStats: [{ playerId: 's1', sog: 7, shotsOnGoalNl: 99 }],
  }])
  assert.equal(canon[0].sog, 7)
})

test('BUG-12: zyklischer Dreiervergleich wird transitiv per Mini-Tabelle gelöst (reihenfolge-unabhängig)', () => {
  // A schlägt B, B schlägt C, C schlägt A (je 3:0, Regulation) -> paarweiser
  // direkter Vergleich ist zyklisch (nicht transitiv). Alle drei: 3 Pkt,
  // Mini-Tabelle je 3, Tordifferenz je 0, Tore je 3 -> Rest = Team-ID.
  const games = [
    { status: 'final', homeTeamId: 'A', awayTeamId: 'B', homeGoals: 3, awayGoals: 0, decision: 'REG' },
    { status: 'final', homeTeamId: 'B', awayTeamId: 'C', homeGoals: 3, awayGoals: 0, decision: 'REG' },
    { status: 'final', homeTeamId: 'C', awayTeamId: 'A', homeGoals: 3, awayGoals: 0, decision: 'REG' },
  ]
  const h2h = buildHeadToHeadPointsMap(games)
  const rows = ['A', 'B', 'C'].map((id) => ({ id, pts: 3, gf: 3, ga: 3 }))

  const order1 = rankStandings(rows, h2h).map((r) => r.id)
  // Gleiche Eingabe in umgekehrter Reihenfolge MUSS dieselbe Rangliste liefern
  // (der alte paarweise Comparator war hier reihenfolge-abhängig = der Bug).
  const order2 = rankStandings([...rows].reverse(), h2h).map((r) => r.id)
  assert.deepEqual(order1, order2)
  assert.deepEqual(order1, ['A', 'B', 'C'])

  // Mini-Tabelle schlägt durch: A 6 (schlägt B & C), B 3 (schlägt C), C 0.
  const games2 = [
    { status: 'final', homeTeamId: 'A', awayTeamId: 'B', homeGoals: 2, awayGoals: 1, decision: 'REG' },
    { status: 'final', homeTeamId: 'A', awayTeamId: 'C', homeGoals: 2, awayGoals: 1, decision: 'REG' },
    { status: 'final', homeTeamId: 'B', awayTeamId: 'C', homeGoals: 2, awayGoals: 1, decision: 'REG' },
  ]
  const rows2 = ['A', 'B', 'C'].map((id) => ({ id, pts: 3, gf: 10, ga: 10 })) // gleiche Pkt & TD -> Mini-Tabelle entscheidet
  assert.deepEqual(rankStandings(rows2, buildHeadToHeadPointsMap(games2)).map((r) => r.id), ['A', 'B', 'C'])

  // Keine "Anzahl Siege"-Stufe mehr: gleiche Pkt, A mehr Siege, aber B hat den
  // direkten Vergleich -> B rankt vor A (Siege sind kein Kriterium in Art. 71).
  const games3 = [
    { status: 'final', homeTeamId: 'B', awayTeamId: 'A', homeGoals: 3, awayGoals: 0, decision: 'REG' }, // B gewinnt direkt
  ]
  // A: 1 Reg-Sieg + 1 OT-Sieg = 5 Pkt, 2 Siege; B: 1 Reg-Sieg (gegen A) + ... konstruiere Gleichstand auf 5 Pkt
  const rowsAB = [
    { id: 'A', pts: 5, gf: 12, ga: 8 },
    { id: 'B', pts: 5, gf: 10, ga: 9 },
  ]
  assert.deepEqual(rankStandings(rowsAB, buildHeadToHeadPointsMap(games3)).map((r) => r.id), ['B', 'A'])
})

test('computeBoxscoreCoverage: SOG/TOI via SIHF ODER NL; Torhüter-S/N nur SIHF', () => {
  const g = (id, ps) => ({ id, status: 'final', homeTeamId: 'H', awayTeamId: 'A', homeGoals: 2, awayGoals: 1, decision: 'REG', playerStats: ps })
  const sihf = g('1', [{ playerId: 'p1', sog: 3, decision: 'W' }])          // SIHF: SOG/TOI + S/N
  const nl = g('2', [{ playerId: 'p2', shotsOnGoalNl: 3, toiSecNl: 900, points: 1 }]) // NL: SOG/TOI, aber kein W/L
  const none = g('3', [{ playerId: 'p3', points: 1 }])                      // weder noch
  const scheduled = { id: '4', status: 'scheduled', playerStats: [] }

  const cov = computeBoxscoreCoverage([sihf, nl, none, scheduled])
  assert.equal(cov.total, 3)                 // nur final-Spiele
  assert.equal(cov.withBoxscore, 2)          // SIHF + NL zählen für SOG/TOI
  assert.equal(cov.complete, false)          // 'none' fehlt
  assert.equal(cov.decisionWith, 1)          // nur das SIHF-Spiel hat W/L
  assert.equal(cov.decisionComplete, false)

  const full = computeBoxscoreCoverage([sihf])
  assert.equal(full.complete, true)
  assert.equal(full.decisionComplete, true)

  const nlFull = computeBoxscoreCoverage([nl])
  assert.equal(nlFull.complete, true)        // NL deckt SOG/TOI ab
  assert.equal(nlFull.decisionComplete, false) // aber nicht die S/N-Bilanz

  assert.deepEqual(computeBoxscoreCoverage([]), { total: 0, withBoxscore: 0, complete: false, decisionWith: 0, decisionComplete: false })
})

test('fmtSec: rundet niemals auf ":60" hoch (Regressionstest für den 8:60-Bug)', () => {
  // v = 539.6s -> vorher: m=floor(8.993)=8, s=round(59.6)=60 -> "8:60" (Bug).
  // Korrekt: erst auf 540s runden -> 9:00.
  assert.equal(fmtSec(539.6), '9:00')
  // Weitere Werte knapp unter einer vollen Minute, die denselben Rundungsfehler auslösen würden.
  assert.equal(fmtSec(59.6), '1:00')
  assert.equal(fmtSec(119.5), '2:00')
  assert.equal(fmtSec(899.51), '15:00')
})

test('fmtSec: keine ":60"-Sekunden über einen breiten Wertebereich (0-1200s in 0.1er-Schritten)', () => {
  for (let v = 0; v <= 1200; v += 0.1) {
    const out = fmtSec(v)
    assert.ok(!/:60$/.test(out), `fmtSec(${v}) = "${out}" enthält ":60"`)
  }
})

test('fmtSec: normale, unkritische Werte weiterhin korrekt', () => {
  assert.equal(fmtSec(0), '0:00')
  assert.equal(fmtSec(65), '1:05')
  assert.equal(fmtSec(600), '10:00')
  assert.equal(fmtSec(null), '–')
})

test('fmtSec: Sekundenanteil immer zweistellig (Padding)', () => {
  assert.equal(fmtSec(61), '1:01')
  assert.equal(fmtSec(9), '0:09')
})

test('fmtPct/fmtNum/fmtChf/plusMinusStr: null-Werte liefern "–" statt NaN/undefined', () => {
  assert.equal(fmtPct(null), '–')
  assert.equal(fmtNum(null), '–')
  assert.equal(fmtChf(null), '–')
  assert.equal(fmtPct(0.5), '50.0%')
  assert.equal(fmtChf(1250000), '1’250’000')
  assert.equal(plusMinusStr(3), '+3')
  assert.equal(plusMinusStr(-2), '-2')
  assert.equal(plusMinusStr(0), '0')
})
