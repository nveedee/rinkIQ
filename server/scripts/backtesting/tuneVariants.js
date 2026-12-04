// ---------------------------------------------------------------------------
// HYPERPARAMETER-TUNING (Plan Schritt 3) - wählt je Varianten-Familie die
// Config per Walk-Forward. Jede Variante ist intern bereits leak-frei
// walk-forward (fittet nur auf Vergangenheit); hier wird über ein Grid die
// Brier-Verbesserung ggü. Baseline auf BEIDEN Datensätzen gemessen.
//
// Entscheidungsregel (Plan Schritt 4): eine Einstellung ist nur dann ein
// Kandidat, wenn sie auf beiden Datensätzen den Brier senkt. Pro Familie wird
// die Einstellung mit der besten mittleren Verbesserung gewählt, die diese
// Bedingung erfüllt - sonst "keine" (Flag aus).
//
// Read-only. Aufruf: node server/scripts/backtesting/tuneVariants.js
// ---------------------------------------------------------------------------

import { buildHistoricalDataset, buildCurrentDataset } from './datasets.js'
import { runVariant } from './variantEngine.js'
import { computeBrierScore } from '../../../src/predictionMetrics.js'
import { toMetricRow } from './stats.js'

function brierOn(ds, config) {
  const pred = runVariant(ds, config)
  const rows = []
  for (const g of ds.games) {
    if (!ds.metricFilter(g)) continue
    const r = pred.get(g.id)
    if (!r || r.pHome == null) continue
    rows.push(toMetricRow(g, r.pHome))
  }
  return computeBrierScore(rows)
}

function grid(name, configs) {
  return { name, configs }
}

const FAMILIES = [
  grid('recal', [
    ...[0.25, 0.5, 0.75, 1.0].flatMap((lambda) =>
      [40, 60, 80].map((minN) => ({ label: `λ=${lambda},minN=${minN}`, config: { recal: { lambda, minN } } }))),
  ]),
  grid('otShrink', [0.2, 0.35, 0.5, 0.75, 1.0].map((s) => ({ label: `s=${s}`, config: { otShrink: s } }))),
  grid('adaptiveGoals', [5, 10, 20, 40].map((k) => ({ label: `k=${k}`, config: { adaptiveGoals: { k } } }))),
  grid('kBoost', [15, 20].flatMap((firstN) =>
    [1.5, 2.0, 2.5].map((factor) => ({ label: `N=${firstN},f=${factor}`, config: { kBoost: { firstN, factor } } })))),
  grid('teamHomeAdv', [20, 40, 80].map((k) => ({ label: `k=${k}`, config: { teamHomeAdv: { k } } }))),
]

function main() {
  const t0 = Date.now()
  const hist = buildHistoricalDataset()
  const cur = buildCurrentDataset()
  const baseH = brierOn(hist, {})
  const baseC = brierOn(cur, {})
  console.log(`Baseline Brier: historical-core=${baseH.toFixed(4)}  2026/27=${baseC.toFixed(4)}\n`)

  const chosen = {}
  for (const fam of FAMILIES) {
    console.log(`=== ${fam.name} ===`)
    let best = null
    for (const { label, config } of fam.configs) {
      const bH = brierOn(hist, config)
      const bC = brierOn(cur, config)
      const dH = bH - baseH, dC = bC - baseC
      const betterBoth = dH < 0 && dC < 0
      const avg = (dH + dC) / 2
      console.log(`  ${label.padEnd(16)} histΔ=${dH >= 0 ? '+' : ''}${dH.toFixed(4)}  curΔ=${dC >= 0 ? '+' : ''}${dC.toFixed(4)}  ${betterBoth ? 'beide↓' : ''}`)
      if (betterBoth && (!best || avg < best.avg)) best = { label, config, avg, dH, dC }
    }
    chosen[fam.name] = best
    console.log(`  -> gewählt: ${best ? `${best.label} (Ø Δ=${best.avg.toFixed(4)})` : 'KEINE (auf einem Datensatz nicht besser)'}\n`)
  }

  console.log('=== GEWÄHLTE CONFIGS (für variantConfigs.js) ===')
  for (const [fam, b] of Object.entries(chosen)) {
    console.log(`  ${fam.padEnd(16)} ${b ? JSON.stringify(b.config) : '— (deaktiviert)'}`)
  }
  console.log(`\nLaufzeit: ${((Date.now() - t0) / 1000).toFixed(1)}s`)
}

main()
