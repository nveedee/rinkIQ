// ---------------------------------------------------------------------------
// VARIANTEN-REGISTRY für die Walk-Forward-Evaluation (evalVariants.js).
//
// Jede Variante ist nur eine Config für variantEngine.js (siehe
// BASELINE_CONFIG dort). VARIANTS[0] MUSS die Baseline sein (leere Config =
// produktive Pipeline) - alle Vergleiche in evalVariants.js laufen gegen sie.
//
// Schritt 3 füllt diese Liste mit den einzelnen Varianten (a-e) und der besten
// Kombination. Jede ist per Flag ein-/ausschaltbar, indem sie hier (ent-)
// kommentiert bzw. ihre Config-Felder gesetzt werden.
// ---------------------------------------------------------------------------

export const VARIANTS = [
  {
    id: 'baseline',
    name: 'Produktion (ELO+Prior+SOG+Poisson+b2b)',
    config: {}, // leer => BASELINE_CONFIG => reproduziert die Produktion
  },
  // Schritt 3: Varianten hier anhängen, z.B.
  // { id: 'recal', name: 'Recalibration', config: { recal: { lambda: 0.5, minN: 60 } } },
  // { id: 'homeadv', name: 'Teamspezifischer Heimvorteil', config: { ... } },
  // ...
]
