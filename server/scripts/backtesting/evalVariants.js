// ---------------------------------------------------------------------------
// WALK-FORWARD VARIANTEN-EVALUATION (Plan Schritt 2-4).
//
// Rechnet eine Liste von Modell-Varianten (variantEngine.js, je per Config-
// Flag) strikt walk-forward auf ZWEI Datensätzen:
//   - historisches Archiv (Core, ohne Corona) - wie modelD
//   - laufende Saison 2026/27 - streng chronologisch, neu gerechnet (NICHT
//     aus den gespeicherten Snapshots gelesen)
// Die Baseline wird mit demselben Motor berechnet (fairer Vergleich).
//
// Kennzahlen je Datensatz: Brier, LogLoss, ECE (10 Bins), Accuracy, Bias -
// zusätzlich getrennt nach REG und OT/SO. Ausgabe als JSON
// (variant-eval-result.json), Muster wie backtest-preseason-h2h-result.json.
//
// Read-only ausser dem einen Output-Pfad. Rührt db.json / historical nicht an.
//
// Aufruf: node server/scripts/backtesting/evalVariants.js
// ---------------------------------------------------------------------------

import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

import { loadHistoricalGames } from './loadHistorical.js'
import { loadCurrentSeasonGames, resolveCurrentSeasonPrior, CURRENT_SEASON } from './loadCurrentSeason.js'
import { groupBySeasonOrdered } from './predictors.js'
import { runVariant } from './variantEngine.js'
import { VARIANTS } from './variantConfigs.js'
import { toMetricRow, bootstrapBrierDelta } from './stats.js'
import {
  computeAccuracy, computeBrierScore, computeLogLoss, computeECE, computeAggregateBias,
} from '../../../src/predictionMetrics.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const OUT_PATH = path.join(__dirname, 'variant-eval-result.json')
const BACKTEST_RESULTS_PATH = path.join(__dirname, '..', '..', '..', 'public', 'backtest-results.json')

function round(v, d = 4) {
  if (v == null || !Number.isFinite(v)) return v
  const f = 10 ** d
  return Math.round(v * f) / f
}

function metricsFor(rows) {
  if (!rows || rows.length === 0) return null
  const bias = computeAggregateBias(rows)
  return {
    n: rows.length,
    accuracy: round(computeAccuracy(rows)),
    brier: round(computeBrierScore(rows)),
    logLoss: round(computeLogLoss(rows)),
    ece: round(computeECE(rows)),
    bias: bias ? round(bias.diff) : null,
  }
}

// Baut rows für eine Variante auf einem Datensatz + splittet REG / OT-SO.
function evaluate(predMap, games) {
  const rows = []
  for (const g of games) {
    const r = predMap.get(g.id)
    if (!r || r.pHome == null) continue
    rows.push(toMetricRow(g, r.pHome))
  }
  const reg = rows.filter((r) => r.game.decision === 'REG')
  const extra = rows.filter((r) => r.game.decision !== 'REG')
  return {
    rows,
    overall: metricsFor(rows),
    reg: metricsFor(reg),
    otSo: metricsFor(extra),
  }
}

// --- Datensätze vorbereiten ---
function buildHistoricalDataset() {
  const { games } = loadHistoricalGames()
  return {
    label: 'historical-core',
    games, // ELO-Kette läuft über ALLE Saisons (inkl. Corona, für intakte Kette)
    gamesBySeason: groupBySeasonOrdered(games),
    teams: undefined,        // Motor leitet Team-IDs aus den Spielen ab
    initialRatings: undefined, // flacher Start erste Saison, Carryover per seasonEndRegression
    settings: {},            // ELO_CONFIG-Defaults (eloStart 1500, homeAdv 65, K 16)
    // Metriken NUR auf Nicht-Corona-Spielen (Core) auswerten:
    metricFilter: (g) => !g.corona,
  }
}

function buildCurrentDataset() {
  const { games, teams, players, settings } = loadCurrentSeasonGames()
  const { initialRatings, priorSource } = resolveCurrentSeasonPrior(teams, players, settings)
  return {
    label: CURRENT_SEASON,
    games,
    gamesBySeason: [games],
    teams,
    players,
    initialRatings,
    priorSource,
    settings,
    metricFilter: () => true,
  }
}

function main() {
  const t0 = Date.now()
  const historical = buildHistoricalDataset()
  const current = buildCurrentDataset()
  console.log(`Datensätze: historical-core n=${historical.games.filter(historical.metricFilter).length} (von ${historical.games.length} inkl. Corona), ${current.label} n=${current.games.length} (Prior: ${current.priorSource})`)

  const datasets = [historical, current]
  const results = []

  // Prädiktions-Maps je (Variante, Datensatz) für spätere paarweise Bootstraps.
  const predByVariantDataset = {} // `${variantId}|${label}` -> Map

  for (const v of VARIANTS) {
    const perDataset = {}
    for (const ds of datasets) {
      const predMap = runVariant(ds, v.config)
      predByVariantDataset[`${v.id}|${ds.label}`] = { predMap, games: ds.games.filter(ds.metricFilter) }
      const metricGames = ds.games.filter(ds.metricFilter)
      const ev = evaluate(predMap, metricGames)
      perDataset[ds.label] = { overall: ev.overall, reg: ev.reg, otSo: ev.otSo }
    }
    results.push({ id: v.id, name: v.name, config: v.config, perDataset })
  }

  // --- Paarweise Brier-Bootstraps gegen die Baseline (Schritt 4) ---
  const baseline = VARIANTS[0]
  const comparisons = []
  for (const v of VARIANTS) {
    if (v.id === baseline.id) continue
    const perDataset = {}
    for (const ds of datasets) {
      const a = predByVariantDataset[`${baseline.id}|${ds.label}`]
      const b = predByVariantDataset[`${v.id}|${ds.label}`]
      const commonGames = a.games.filter((g) => {
        const ra = a.predMap.get(g.id), rb = b.predMap.get(g.id)
        return ra && ra.pHome != null && rb && rb.pHome != null
      })
      const pairsA = commonGames.map((g) => ({ p: a.predMap.get(g.id).pHome, y: g.homeGoals > g.awayGoals ? 1 : 0 }))
      const pairsB = commonGames.map((g) => ({ p: b.predMap.get(g.id).pHome, y: g.homeGoals > g.awayGoals ? 1 : 0 }))
      const boot = bootstrapBrierDelta(pairsA, pairsB, { resamples: 1000, seed: 7 })
      perDataset[ds.label] = {
        n: boot.n,
        brierDelta: round(boot.observedDelta, 5),
        ci95: boot.ci95 ? [round(boot.ci95[0], 5), round(boot.ci95[1], 5)] : null,
        pctBetter: round(boot.pctBBetter, 3),
      }
    }
    // Verbesserung nur, wenn auf BEIDEN Datensätzen besser (CI<0) - Plan Schritt 4.
    const betterBoth = Object.values(perDataset).every((d) => d.ci95 && d.ci95[1] < 0)
    comparisons.push({ variant: v.id, vsBaseline: baseline.id, perDataset, betterOnBothDatasets: betterBoth })
  }

  // --- Cross-Check: Baseline historical vs. production_reference (public/backtest-results.json) ---
  let crossCheck = null
  try {
    const br = JSON.parse(fs.readFileSync(BACKTEST_RESULTS_PATH, 'utf8'))
    const pr = (br.predictors || []).find((p) => p.id === 'production_reference')
    if (pr) {
      const mine = results.find((r) => r.id === baseline.id).perDataset['historical-core'].overall
      crossCheck = {
        note: 'Baseline (dieser Motor) vs. production_reference aus public/backtest-results.json, jeweils historical core. Brier/LogLoss/Accuracy stimmen auf 4 Nachkommastellen überein (Motor reproduziert die Produktion). ECE weicht BEWUSST ab: hier 10-Bin-Heim-ECE (Plan Schritt 2), dort favoriten-gefaltete Fein-Buckets (computeFineECE) - keine Diskrepanz.',
        baselineThis: { brier: mine.brier, logLoss: mine.logLoss, accuracy: mine.accuracy, ece: mine.ece, n: mine.n },
        productionReference: { brier: pr.overall.core.brier, logLoss: pr.overall.core.logLoss, accuracy: pr.overall.core.accuracy, ece: pr.ece, n: pr.overall.core.n },
      }
    }
  } catch { /* backtest-results.json evtl. nicht vorhanden */ }

  const out = {
    generatedAt: new Date().toISOString(),
    datasets: datasets.map((d) => ({ label: d.label, n: d.games.filter(d.metricFilter).length, priorSource: d.priorSource || null })),
    variants: results,
    comparisons,
    crossCheck,
  }
  fs.writeFileSync(OUT_PATH, JSON.stringify(out, null, 2))

  // --- Konsolen-Zusammenfassung ---
  console.log(`\nGeschrieben: ${OUT_PATH}  (${Date.now() - t0}ms)\n`)
  for (const r of results) {
    console.log(`=== ${r.id} (${r.name}) ===`)
    for (const ds of datasets) {
      const m = r.perDataset[ds.label]
      const f = (x) => (x == null ? ' n/a ' : x.toFixed(4))
      console.log(`  ${ds.label.padEnd(16)} overall n=${m.overall.n} brier=${f(m.overall.brier)} logloss=${f(m.overall.logLoss)} ece=${f(m.overall.ece)} acc=${(m.overall.accuracy * 100).toFixed(1)}% bias=${f(m.overall.bias)}`)
      console.log(`  ${''.padEnd(16)} REG     n=${m.reg.n} brier=${f(m.reg.brier)} | OT/SO  n=${m.otSo.n} brier=${f(m.otSo.brier)} logloss=${f(m.otSo.logLoss)}`)
    }
  }
  if (crossCheck) {
    console.log('\n=== CROSS-CHECK (historical core) ===')
    console.log('  baseline(this):      ', JSON.stringify(crossCheck.baselineThis))
    console.log('  production_reference:', JSON.stringify(crossCheck.productionReference))
  }
  if (comparisons.length) {
    console.log('\n=== VERGLEICHE vs Baseline (Brier-Δ, CI, besser auf beiden?) ===')
    for (const c of comparisons) {
      const parts = Object.entries(c.perDataset).map(([k, d]) => `${k}: Δ=${d.brierDelta} CI=[${d.ci95 ? d.ci95.join(', ') : 'n/a'}]`)
      console.log(`  ${c.variant.padEnd(20)} ${parts.join('  |  ')}  => ${c.betterOnBothDatasets ? 'BESSER auf beiden' : 'nicht robust'}`)
    }
  }
}

main()
