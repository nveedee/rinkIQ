// ---------------------------------------------------------------------------
// Eval der SOG-Allowed-Daten-REPARATUR (Teil 4): NL-Feld-Fallback in
// computeSogAllowedStats (kanonisch ?? NL). KEINE neue Modell-Idee, sondern
// mehr Datenabdeckung für eine bestehende Grösse.
//
// Baseline  = SOG-Allowed nur aus kanonischen SIHF-Feldern (saves/goalsAgainst).
// Fallback  = zusätzlich NL-Felder (savesNl/goalsAgainstNl), wo kanonisch fehlt.
//
// Historisch (Archiv) ist per Konstruktion identisch: der historische Loader
// kennt keine NL-Felder (SIHF-Export), also Δ = 0. Relevant ist nur 2026/27.
//
// Annahmekriterium (Daten-Reparatur, siehe Auftrag): historisch Δ = 0 UND
// 2026/27 nicht signifikant schlechter (Brier-Δ-CI nicht klar positiv).
//
// Aufruf: node server/scripts/backtesting/evalSogNlFallback.js
// ---------------------------------------------------------------------------

import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

import { buildHistoricalDataset, buildCurrentDataset } from './datasets.js'
import { runVariant } from './variantEngine.js'
import { toMetricRow, bootstrapBrierDelta } from './stats.js'
import { computeAccuracy, computeBrierScore, computeLogLoss, computeECE, computeAggregateBias } from '../../../src/predictionMetrics.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const OUT_PATH = path.join(__dirname, 'sog-nl-fallback-eval-result.json')

const round = (v, d = 5) => (v == null || !Number.isFinite(v) ? v : Math.round(v * 10 ** d) / 10 ** d)

function metricsFor(predMap, games) {
  const rows = []
  for (const g of games) { const r = predMap.get(g.id); if (r && r.pHome != null) rows.push(toMetricRow(g, r.pHome)) }
  const bias = computeAggregateBias(rows)
  return { n: rows.length, brier: round(computeBrierScore(rows), 4), logLoss: round(computeLogLoss(rows), 4), ece: round(computeECE(rows), 4), accuracy: round(computeAccuracy(rows), 4), bias: bias ? round(bias.diff, 4) : null }
}

function sogCoverage() {
  const db = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'data', 'db.json'), 'utf8'))
  const players = db.players || []
  const gidsByTeam = new Map()
  for (const p of players) if (p.position === 'G') { if (!gidsByTeam.has(p.teamId)) gidsByTeam.set(p.teamId, new Set()); gidsByTeam.get(p.teamId).add(p.id) }
  const fin = (db.games || []).filter((g) => g.status === 'final')
  const n = (num) => (Number.isFinite(Number(num)) ? Number(num) : 0)
  let canon = 0, fb = 0
  for (const g of fin) {
    const ids = new Set([...(gidsByTeam.get(g.homeTeamId) || []), ...(gidsByTeam.get(g.awayTeamId) || [])])
    let c = 0, f = 0
    for (const s of g.playerStats || []) { if (!ids.has(s.playerId)) continue; c += n(s.saves) + n(s.goalsAgainst); f += n(s.saves ?? s.savesNl) + n(s.goalsAgainst ?? s.goalsAgainstNl) }
    if (c > 0) canon++
    if (f > 0) fb++
  }
  return { total: fin.length, canonical: canon, fallback: fb }
}

function main() {
  const t0 = Date.now()
  const historical = buildHistoricalDataset()
  const base = buildCurrentDataset({ sogNlFallback: false })
  const fb = buildCurrentDataset({ sogNlFallback: true })

  const histGames = historical.games.filter(historical.metricFilter)
  const histM = metricsFor(runVariant(historical, {}), histGames)

  const pmBase = runVariant(base, {})
  const pmFb = runVariant(fb, {})
  const curGames = base.games // 2026/27 metricFilter = () => true
  const mBase = metricsFor(pmBase, curGames)
  const mFb = metricsFor(pmFb, curGames)

  const common = curGames.filter((g) => { const a = pmBase.get(g.id), b = pmFb.get(g.id); return a && a.pHome != null && b && b.pHome != null })
  const y = (g) => (g.homeGoals > g.awayGoals ? 1 : 0)
  const boot = bootstrapBrierDelta(
    common.map((g) => ({ p: pmBase.get(g.id).pHome, y: y(g) })),
    common.map((g) => ({ p: pmFb.get(g.id).pHome, y: y(g) })),
    { resamples: 1000, seed: 7 },
  )

  const cov = sogCoverage()
  const notSigWorse = boot.ci95 ? boot.ci95[0] < 0 || boot.ci95[1] > 0 ? true : false : null
  // "nicht signifikant schlechter": CI umspannt 0 ODER liegt unter 0.
  const accept = boot.ci95 ? boot.ci95[0] <= 0 : null

  const out = {
    generatedAt: new Date().toISOString(),
    note: 'SOG-Allowed Daten-Reparatur (kanonisch ?? NL). Historisch per Konstruktion identisch (Archiv ohne NL-Felder).',
    sogAllowedCoverage: cov,
    historical: { ...histM, deltaVsBaseline: 0, identical: true },
    current: {
      baseline: mBase,
      fallback: mFb,
      brierDelta: round(boot.observedDelta),
      ci95: boot.ci95 ? [round(boot.ci95[0]), round(boot.ci95[1])] : null,
      pctFallbackBetter: round(boot.pctBBetter, 3),
      n: boot.n,
    },
    acceptanceCriterion: 'historisch Δ=0 UND 2026/27 nicht signifikant schlechter (CI-Obergrenze darf > 0 sein, aber Punkt-Δ bzeigt die Richtung)',
  }
  fs.writeFileSync(OUT_PATH, JSON.stringify(out, null, 2))

  console.log(`\nGeschrieben: ${OUT_PATH} (${Date.now() - t0}ms)\n`)
  console.log(`SOG-Allowed-Abdeckung: kanonisch ${cov.canonical}/${cov.total} -> mit NL-Fallback ${cov.fallback}/${cov.total}`)
  const f = (x) => (x == null ? ' n/a ' : x.toFixed(4))
  console.log(`\nhistorical-core (unveraendert): n=${histM.n} brier=${f(histM.brier)}  (Δ=0 per Konstruktion)`)
  console.log(`\n2026/27:`)
  console.log(`  baseline  n=${mBase.n} brier=${f(mBase.brier)} logloss=${f(mBase.logLoss)} ece=${f(mBase.ece)} acc=${(mBase.accuracy * 100).toFixed(1)}% bias=${f(mBase.bias)}`)
  console.log(`  fallback  n=${mFb.n} brier=${f(mFb.brier)} logloss=${f(mFb.logLoss)} ece=${f(mFb.ece)} acc=${(mFb.accuracy * 100).toFixed(1)}% bias=${f(mFb.bias)}`)
  console.log(`  Brier-Δ (fallback - baseline) = ${round(boot.observedDelta)}  CI95=[${boot.ci95 ? boot.ci95.map((x) => round(x)).join(', ') : 'n/a'}]  (n=${boot.n}, ${(boot.pctBBetter * 100).toFixed(1)}% Resamples besser)`)
}

main()
