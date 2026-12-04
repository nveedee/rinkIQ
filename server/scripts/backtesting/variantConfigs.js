// ---------------------------------------------------------------------------
// VARIANTEN-REGISTRY für die Walk-Forward-Evaluation (evalVariants.js).
//
// VARIANTS[0] MUSS die Baseline sein (leere Config = produktive Pipeline) -
// alle Vergleiche laufen gegen sie.
//
// Die übrigen Einträge sind der BESTE Grid-Punkt jeder Varianten-Familie aus
// dem Walk-Forward-Tuning (tuneVariants.js, 2026-12-04). WICHTIG: KEINE dieser
// Varianten verbessert den Brier auf BEIDEN Datensätzen (historical-core UND
// 2026/27) - sie werden hier nur zur formalen Bootstrap-Bewertung (Schritt 4)
// mitgeführt und NICHT für die Produktion übernommen. Werte je Familie: der
// grid-beste (geringste mittlere Verschlechterung bzw. einziger mit
// historischem Minus-Delta bei kBoost).
// ---------------------------------------------------------------------------

export const VARIANTS = [
  {
    id: 'baseline',
    name: 'Produktion (ELO+Prior+SOG+Poisson+b2b)',
    config: {},
  },
  {
    id: 'recal',
    name: '3a Recalibration (bester Versuch λ=0.5, minN=60)',
    config: { recal: { lambda: 0.5, minN: 60 } },
  },
  {
    id: 'otShrink',
    name: '3e OT-Shrink (bester Versuch s=0.2)',
    config: { otShrink: 0.2 },
  },
  {
    id: 'adaptiveGoals',
    name: '3d Adaptive Tore (bester Versuch k=20)',
    config: { adaptiveGoals: { k: 20 } },
  },
  {
    id: 'kBoost',
    name: '3b ELO-K-Boost (bester Versuch N=15, f=1.5)',
    config: { kBoost: { firstN: 15, factor: 1.5 } },
  },
  {
    id: 'teamHomeAdv',
    name: '3c Teamspezifischer Heimvorteil (bester Versuch k=80)',
    config: { teamHomeAdv: { k: 80 } },
  },
  {
    id: 'combo',
    name: '3 Kombination (kBoost N=15 f=1.5 + adaptive Tore k=20, bester Versuch)',
    config: { kBoost: { firstN: 15, factor: 1.5 }, adaptiveGoals: { k: 20 } },
  },
  // --- Schritt B: Starttorhüter. Grid-bester Gewichtspunkt je Modus (Sweep
  // 2026-12-04). 'predicted' = leckfrei/deployfähig; 'oracle' = tatsächlicher
  // Starter (Lookahead, nur als Obergrenze). KEINE Produktivübernahme. ---
  {
    id: 'goaliePredicted',
    name: 'B Starttorhüter prognostiziert (leckfrei, w=6)',
    config: { goalieStarter: { weight: 6, mode: 'predicted' } },
  },
  {
    id: 'goalieOracle6',
    name: 'B Starttorhüter Oracle/Lookahead (w=6)',
    config: { goalieStarter: { weight: 6, mode: 'oracle' } },
  },
  {
    id: 'goalieOracle8',
    name: 'B Starttorhüter Oracle/Lookahead (w=8)',
    config: { goalieStarter: { weight: 8, mode: 'oracle' } },
  },
]
