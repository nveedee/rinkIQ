import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

import {
  CALIBRATION_LOW_SAMPLE_THRESHOLD,
  computeCalibrationBins10,
  computeDrift,
  computeModelVersionBreakdown,
  computeGoalsEvaluation,
  computeBrierSkillScore,
  computeTeamStats,
  computeAccuracy,
  computeFavoriteWinRate,
  countPickEm,
  wilsonInterval,
  TEAM_CELL_MIN_GAMES,
} from './predictionMetrics.js'

test('BUG-06: getrennte, benannte Schwellen pro Kontext (Team 5, Aggregat 20)', () => {
  assert.equal(TEAM_CELL_MIN_GAMES, 5)
  assert.equal(CALIBRATION_LOW_SAMPLE_THRESHOLD, 20)
  // computeTeamStats nutzt standardmässig TEAM_CELL_MIN_GAMES
  const four = Array.from({ length: 4 }, () => homeRow(0.6, true))
  const five = Array.from({ length: 5 }, () => homeRow(0.6, true))
  assert.equal(computeTeamStats(four).A.home.lowSample, true)
  assert.equal(computeTeamStats(five).A.home.lowSample, false)
})

test('BUG-04: auf 50.0% rundende Spiele zählen nicht in Accuracy/Favoriten-Quote', () => {
  // row(0.4996) -> favoriteProbability 0.5004, rundet auf 50.0% -> pick'em
  const rows = [row(0.7, true), row(0.3, false), row(0.4996, true), row(0.5, false)]
  // 2 entschiedene Spiele, beide korrekt -> Accuracy 1.0 (die beiden ~50%-Spiele ausgeschlossen)
  assert.equal(computeAccuracy(rows), 1)
  assert.equal(computeFavoriteWinRate(rows), 1)
  assert.equal(countPickEm(rows), 2)
  // 0.5033 rundet auf 50.3% -> KEIN pick'em (bleibt gewertet)
  assert.equal(countPickEm([row(0.5033, true)]), 0)
  // nur 50%-Spiele -> keine definierte Favoriten-Quote
  assert.equal(computeAccuracy([row(0.5, true), row(0.5, false)]), null)
})

function homeRow(p, homeWon) {
  return { homeWon, prediction: { homeWinProbability: p, awayWinProbability: 1 - p }, game: { homeTeamId: 'A', awayTeamId: 'B', decision: 'REG' } }
}

function goalRow(eh, ea, ah, aa) {
  return { prediction: { expectedHomeGoals: eh, expectedAwayGoals: ea }, game: { homeGoals: ah, awayGoals: aa } }
}

function row(p, homeWon, modelVersion = 'v1') {
  return {
    homeWon,
    correct: (p >= 0.5) === homeWon,
    favoriteIsHome: p >= 0.5,
    favoriteProbability: Math.max(p, 1 - p),
    game: { decision: 'REG', date: '2026-09-01', time: '19:45' },
    prediction: { homeWinProbability: p, awayWinProbability: 1 - p, modelVersion },
  }
}

test('Calibration bins mark n=12 as a small sample', () => {
  const bins = computeCalibrationBins10(Array.from({ length: 12 }, () => row(0.45, true)))
  const bin = bins.find((item) => item.label === '40–50%')

  assert.equal(CALIBRATION_LOW_SAMPLE_THRESHOLD, 20)
  assert.equal(bin.count, 12)
  assert.equal(bin.lowSample, true)
})

test('drift reports ECE and signed aggregate bias as distinct metrics', () => {
  const rows = [row(0.4, true), row(0.6, false), row(0.7, true), row(0.8, true)]
  const drift = computeDrift(rows, 2)

  assert.equal(drift.first.n, 2)
  assert.equal(drift.first.aggregateBias, 0)
  assert.equal(drift.first.ece, 0.6)
  assert.equal(drift.last.n, 2)
  assert.equal(drift.last.aggregateBias, -0.25)
  assert.equal(drift.last.ece, 0.25)
  assert.equal('calibrationError' in drift.first, false)
})

test('goals evaluation computes MAE, bias and scoreline rates from stored expected goals', () => {
  // Spiel 1: erw. 3.0:2.0, real 3:2  -> MAE 0, exakt getroffen, Tendenz Heim richtig
  // Spiel 2: erw. 2.4:2.6, real 1:4  -> |2.4-1|=1.4 / |2.6-4|=1.4, Tendenz Auswärts richtig
  const rows = [goalRow(3.0, 2.0, 3, 2), goalRow(2.4, 2.6, 1, 4)]
  const g = computeGoalsEvaluation(rows)

  assert.equal(g.n, 2)
  assert.equal(g.maeHome, (0 + 1.4) / 2)
  assert.equal(g.maeAway, (0 + 1.4) / 2)
  assert.equal(g.maePerTeam, (0 + 0 + 1.4 + 1.4) / 4)
  // Gesamttore: Spiel1 |5-5|=0, Spiel2 |5-5|=0
  assert.equal(g.maeTotal, 0)
  assert.equal(g.biasTotal, 0)
  assert.equal(g.avgPredictedTotal, 5)
  assert.equal(g.avgActualTotal, 5)
  assert.equal(g.exactScoreRate, 0.5)        // nur Spiel 1 exakt
  assert.equal(g.totalWithin1Rate, 1)        // beide Gesamttore-Abweichung <= 1
  assert.equal(g.tendencyRate, 1)            // beide Tendenzen richtig (Heim bzw. Auswärts)
})

test('goals evaluation skips snapshots without stored expected goals and returns null when none', () => {
  assert.equal(computeGoalsEvaluation([]), null)
  assert.equal(computeGoalsEvaluation([{ prediction: {}, game: { homeGoals: 2, awayGoals: 1 } }]), null)
  const mixed = [goalRow(3, 2, 3, 2), { prediction: {}, game: { homeGoals: 1, awayGoals: 0 } }]
  assert.equal(computeGoalsEvaluation(mixed).n, 1)
})

test('model-version breakdown preserves separate sample counts and scores', () => {
  const rows = [row(0.7, true, 'v1'), row(0.6, false, 'v1'), row(0.4, true, 'v2')]
  const breakdown = computeModelVersionBreakdown(rows)

  assert.deepEqual(breakdown.map(({ modelVersion, n }) => [modelVersion, n]), [['v1', 2], ['v2', 1]])
  assert.equal(breakdown[0].accuracy, 0.5)
  assert.equal(breakdown[0].brier, 0.225)
  assert.equal(breakdown[0].logLoss, (-Math.log(0.7) - Math.log(0.4)) / 2)
  assert.equal(Number.isFinite(breakdown[0].ece), true)
})

test('performance UI uses distinct labels for ECE, aggregate bias, and snapshot versions', () => {
  const page = fs.readFileSync(new URL('./pages/ModelPerformance.jsx', import.meta.url), 'utf8')

  assert.match(page, /<th className="num">ECE<\/th><th className="num">Aggregierter Bias<\/th>/)
  assert.match(page, /Performance nach Snapshot-Version/)
  assert.match(page, /Bins mit weniger als \{CALIBRATION_LOW_SAMPLE_THRESHOLD\} Spielen/)
})

test('BUG-03: Segment-Label "Enges Spiel" nennt den realen Bereich 50–55% (nicht 45–55%)', () => {
  const page = fs.readFileSync(new URL('./pages/ModelPerformance.jsx', import.meta.url), 'utf8')
  assert.match(page, /Enges Spiel \(50–55%\)/)
  assert.doesNotMatch(page, /45–55%/)
})

test('computeBrierSkillScore: perfekte Prognosen -> BSS = 1', () => {
  const rows = [homeRow(1, true), homeRow(0, false), homeRow(1, true)]
  const r = computeBrierSkillScore(rows)
  assert.equal(r.modelBrier, 0)
  assert.ok(r.baselineBrier > 0)
  assert.equal(r.bss, 1)
})

test('computeBrierSkillScore: invertiertes Modell -> BSS < 0, leer -> null', () => {
  assert.equal(computeBrierSkillScore([]), null)
  const rows = [homeRow(0, true), homeRow(1, false), homeRow(0, true)]
  assert.ok(computeBrierSkillScore(rows).bss < 0)
})

test('computeTeamStats: Wilson-Intervall und notable-Flag pro Zelle', () => {
  // 6 Heimspiele Team A, Prognose 80% Heimsieg, aber nur 1/6 gewonnen.
  const rows = [true, false, false, false, false, false].map((w) => homeRow(0.8, w))
  const s = computeTeamStats(rows).A.home
  assert.equal(s.n, 6)
  assert.ok(Math.abs(s.actualRate - 1 / 6) < 1e-9)
  // Wilson-95%-Intervall für 1/6: ca. [0.030, 0.564]; Ø-Prognose 0.8 liegt darüber.
  const { low, high } = wilsonInterval(1, 6)
  assert.ok(Math.abs(s.ciLow - low) < 1e-9 && Math.abs(s.ciHigh - high) < 1e-9)
  assert.ok(s.ciLow > 0 && s.ciHigh < 1, 'Intervall ist nicht entartet')
  assert.equal(s.notable, true) // 0.8 liegt ausserhalb des Intervalls
})

test('BUG-05: Wilson-Intervall ist bei 0%/100% NICHT entartet (kein ±0)', () => {
  // ZSC-Fall: 12/12 auswärts gewonnen -> actualRate 100%, früher ±0pp.
  const perfect = Array.from({ length: 12 }, () => homeRow(0.7, true))
  const s = computeTeamStats(perfect).A.home
  assert.equal(s.actualRate, 1)
  assert.ok(s.ciLow < 1, 'untere Grenze < 100% statt entartetem ±0')
  assert.ok(s.ciHigh <= 1)
  // 0 Siege aus n: obere Grenze > 0
  const none = Array.from({ length: 12 }, () => homeRow(0.7, false))
  const s0 = computeTeamStats(none).A.home
  assert.equal(s0.actualRate, 0)
  assert.ok(s0.ciHigh > 0)
})

test('computeTeamStats: kleine, gut kalibrierte Zelle ist nicht notable', () => {
  const rows = [true, false].map((w) => homeRow(0.5, w)) // n=2 < minGames
  const s = computeTeamStats(rows).A.home
  assert.equal(s.lowSample, true)
  assert.equal(s.notable, false)
})
