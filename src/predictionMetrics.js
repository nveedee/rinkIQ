// ---------------------------------------------------------------------------
// Prediction Tracking & Model Performance - reine Auswertungsfunktionen
// (kein React, keine neue Prognoseformel). Werten ausschliesslich bereits
// gespeicherte, unveränderliche Pre-Game Prediction Snapshots
// (db.predictions[], siehe server/scripts/predictions.js) gegen die
// tatsächlichen Spielergebnisse (db.games[]) aus.
//
// Leak-frei per Konstruktion: die hier verwendeten Wahrscheinlichkeiten
// stammen 1:1 aus dem beim Sync eingefrorenen Snapshot - diese Datei
// berechnet nichts aus dem heutigen ELO/Power Ranking neu. Ein Spiel ohne
// vorherigen Snapshot wird sauber ausgeschlossen (kein Crash, keine
// erfundene Prediction).
//
// OT/SO: der tatsächliche Sieger ergibt sich immer aus homeGoals/awayGoals
// (SIHF liefert das entscheidende OT/SO-Tor bereits im Endstand) - keine
// Sonderbehandlung nötig, "wer mehr Tore hat, hat gewonnen" gilt unabhängig
// von REG/OT/SO.
// ---------------------------------------------------------------------------

import { isFinalGame } from './stats.js'

const EPS = 1e-10

// Buckets nach der vom Modell favorisierten Wahrscheinlichkeit
// (max(homeWinProbability, awayWinProbability)), nicht nach Heim-/
// Auswärts-Perspektive - so lässt sich prüfen, ob z.B. "70-75%-Favoriten"
// über alle Spiele hinweg wirklich ~70-75% ihrer Spiele gewinnen.
export const CALIBRATION_BUCKETS = [
  { lo: 0.50, hi: 0.55, label: '50–55%' },
  { lo: 0.55, hi: 0.60, label: '55–60%' },
  { lo: 0.60, hi: 0.65, label: '60–65%' },
  { lo: 0.65, hi: 0.70, label: '65–70%' },
  { lo: 0.70, hi: 0.75, label: '70–75%' },
  { lo: 0.75, hi: 0.80, label: '75–80%' },
  { lo: 0.80, hi: 1.0001, label: '80%+' },
]

// Verknüpft jeden Prediction-Snapshot mit seinem (falls vorhandenen,
// tatsächlich beendeten) Spielergebnis. Spiele ohne Snapshot oder Snapshots
// zu noch nicht beendeten Spielen werden nicht in die Auswertung
// aufgenommen. Chronologisch sortiert (für Zeitverlauf/Checkpoints).
export function joinPredictionsWithResults(predictions, games) {
  const gameById = new Map((games || []).map((g) => [g.id, g]))
  const rows = []
  for (const p of predictions || []) {
    const g = gameById.get(p.gameId)
    if (!g || !isFinalGame(g)) continue
    if (p.homeWinProbability == null || p.awayWinProbability == null) continue

    const homeWon = g.homeGoals > g.awayGoals
    const favoriteIsHome = p.homeWinProbability >= p.awayWinProbability
    const favoriteProbability = Math.max(p.homeWinProbability, p.awayWinProbability)
    const correct = favoriteIsHome === homeWon

    rows.push({ prediction: p, game: g, homeWon, favoriteIsHome, favoriteProbability, correct })
  }
  rows.sort((a, b) => {
    const da = a.game.date + (a.game.time || '')
    const db_ = b.game.date + (b.game.time || '')
    return da < db_ ? -1 : da > db_ ? 1 : 0
  })
  return rows
}

// Ein Spiel, dessen Favoriten-Wahrscheinlichkeit auf die angezeigten 50.0%
// rundet, hat praktisch keinen Favoriten - es als (Heim- oder Auswärts-)Tipp
// zu werten wäre willkürlich (z.B. RAP–GSE 0.4996, angezeigt als 50.0%, aber
// als Auswärtsfavorit markiert). Solche "pick'em"-Spiele werden aus Accuracy/
// Favoriten-Trefferquote ausgeschlossen und separat ausgewiesen (BUG-04).
// Schwelle an der Anzeigegenauigkeit (1 Nachkommastelle) ausgerichtet.
export function isPickEm(r) {
  return !!r && r.favoriteProbability != null && Math.round(r.favoriteProbability * 1000) === 500
}

export function countPickEm(rows) {
  return (rows || []).filter(isPickEm).length
}

export function computeAccuracy(rows) {
  if (!rows || rows.length === 0) return null
  const decided = rows.filter((r) => !isPickEm(r))
  if (decided.length === 0) return null
  return decided.filter((r) => r.correct).length / decided.length
}

// Standard binärer Brier Score: Mittelwert von (p_home - tatsächlicherHeimsieg)².
export function computeBrierScore(rows) {
  if (!rows || rows.length === 0) return null
  const sum = rows.reduce((s, r) => {
    const actual = r.homeWon ? 1 : 0
    const p = r.prediction.homeWinProbability
    return s + (p - actual) ** 2
  }, 0)
  return sum / rows.length
}

// Standard Log Loss mit Epsilon-Clipping (verhindert -Infinity bei p nahe 0/1).
export function computeLogLoss(rows) {
  if (!rows || rows.length === 0) return null
  const sum = rows.reduce((s, r) => {
    const actual = r.homeWon ? 1 : 0
    const p = Math.min(1 - EPS, Math.max(EPS, r.prediction.homeWinProbability))
    return s - (actual * Math.log(p) + (1 - actual) * Math.log(1 - p))
  }, 0)
  return sum / rows.length
}

// Anteil Spiele, in denen der vom Modell favorisierte Team gewonnen hat -
// inhaltlich identisch zu computeAccuracy(), hier nur unter dem im Auftrag
// verwendeten Namen für die "Model-vs-Result"-Darstellung.
export function computeFavoriteWinRate(rows) {
  return computeAccuracy(rows)
}

// Upset = Team mit der NIEDRIGEREN Modellwahrscheinlichkeit gewinnt -
// exaktes Komplement der Favoriten-Trefferquote.
export function computeUpsetRate(rows) {
  const acc = computeAccuracy(rows)
  return acc == null ? null : 1 - acc
}

export function computeCalibration(rows) {
  return CALIBRATION_BUCKETS.map((b) => {
    const inBucket = (rows || []).filter((r) => r.favoriteProbability >= b.lo && r.favoriteProbability < b.hi)
    const hits = inBucket.filter((r) => r.correct).length
    return {
      ...b,
      count: inBucket.length,
      actualRate: inBucket.length > 0 ? hits / inBucket.length : null,
    }
  })
}

// Kumulative Kennzahlen NACH den ersten n ausgewerteten Spielen (chronologisch),
// nur für Checkpoints, die tatsächlich erreicht wurden.
export function computeCheckpoints(rows, checkpoints = [25, 50, 100, 200]) {
  return checkpoints
    .filter((n) => n <= (rows ? rows.length : 0))
    .map((n) => {
      const subset = rows.slice(0, n)
      return { n, accuracy: computeAccuracy(subset), brier: computeBrierScore(subset), logLoss: computeLogLoss(subset) }
    })
}

// Kumulativer Verlauf für ein einfaches Liniendiagramm: Accuracy/Brier/LogLoss
// nach jedem einzelnen ausgewerteten Spiel (n=1..Anzahl).
export function computeCumulativeSeries(rows) {
  const out = []
  let correct = 0
  let brierSum = 0
  let logLossSum = 0
  for (let i = 0; i < (rows ? rows.length : 0); i++) {
    const r = rows[i]
    const actual = r.homeWon ? 1 : 0
    const p = r.prediction.homeWinProbability
    if (r.correct) correct++
    brierSum += (p - actual) ** 2
    const pClipped = Math.min(1 - EPS, Math.max(EPS, p))
    logLossSum -= (actual * Math.log(pClipped) + (1 - actual) * Math.log(1 - pClipped))
    const n = i + 1
    out.push({ n, accuracy: correct / n, brier: brierSum / n, logLoss: logLossSum / n })
  }
  return out
}

// ---------------------------------------------------------------------------
// Erweiterung: Real-Season Model Evaluation (zusätzlich zu den obigen,
// bereits produktiv genutzten Grundfunktionen - rein additiv, nichts oben
// wurde verändert). Weiterhin: ausschliesslich die gespeicherten Snapshot-
// Werte, keine Neuberechnung mit heutigen Modelldaten.
// ---------------------------------------------------------------------------

// Mean Absolute Error der vorhergesagten Heim-Wahrscheinlichkeit gegen den
// tatsächlichen Heimsieg-Indikator (0/1).
export function computeMAE(rows) {
  if (!rows || rows.length === 0) return null
  const sum = rows.reduce((s, r) => s + Math.abs(r.prediction.homeWinProbability - (r.homeWon ? 1 : 0)), 0)
  return sum / rows.length
}

// Durchschnittliche vorhergesagte Heim-Wahrscheinlichkeit vs. tatsächliche
// Heimsieg-Rate - einfachster aggregierter Bias-Check (systematisch zu
// hoch/tief?), unabhängig von der feineren Bin-Calibration weiter unten.
export function computeAggregateBias(rows) {
  if (!rows || rows.length === 0) return null
  const avgPredicted = rows.reduce((s, r) => s + r.prediction.homeWinProbability, 0) / rows.length
  const actualRate = rows.reduce((s, r) => s + (r.homeWon ? 1 : 0), 0) / rows.length
  return { avgPredicted, actualRate, diff: avgPredicted - actualRate }
}

// Tor-/Endstand-Auswertung: vergleicht die beim Snapshot eingefrorenen
// erwarteten Tore (expectedHomeGoals/expectedAwayGoals, Ø aus der 10k-MC-Sim)
// gegen den tatsächlichen Endstand (homeGoals/awayGoals). Rein aus den
// gespeicherten Snapshot-Werten, keine Neu-Simulation (leak-frei wie der Rest
// dieser Datei). Snapshots ohne gespeicherte Erwartungstore (ältere Snapshots)
// werden sauber übersprungen; gibt null zurück, wenn keiner auswertbar ist.
//
// Hinweis zum "exakten Endstand": verglichen wird der GERUNDETE Erwartungswert
// (Ø Tore), nicht der wahrscheinlichste Einzel-Endstand aus der Scoreline-
// Matrix - letzterer bräuchte die rohen Einzelläufe, die der Snapshot bewusst
// nicht speichert. Die Quote ist daher ein konservativer Näherungswert und
// unterschätzt die bestmögliche Einzel-Tipp-Trefferquote eher.
export function computeGoalsEvaluation(rows) {
  const valid = (rows || []).filter((r) => {
    const p = r.prediction
    return Number.isFinite(p?.expectedHomeGoals) && Number.isFinite(p?.expectedAwayGoals)
      && Number.isFinite(r.game?.homeGoals) && Number.isFinite(r.game?.awayGoals)
  })
  const n = valid.length
  if (n === 0) return null
  let sumAbsHome = 0, sumAbsAway = 0, sumAbsTotal = 0
  let sumBiasHome = 0, sumBiasAway = 0
  let predTotal = 0, actualTotal = 0
  let exact = 0, totalWithin1 = 0, tendency = 0
  for (const r of valid) {
    const eh = r.prediction.expectedHomeGoals, ea = r.prediction.expectedAwayGoals
    const ah = r.game.homeGoals, aa = r.game.awayGoals
    sumAbsHome += Math.abs(eh - ah)
    sumAbsAway += Math.abs(ea - aa)
    sumAbsTotal += Math.abs((eh + ea) - (ah + aa))
    sumBiasHome += eh - ah
    sumBiasAway += ea - aa
    predTotal += eh + ea
    actualTotal += ah + aa
    if (Math.round(eh) === ah && Math.round(ea) === aa) exact++
    if (Math.abs((eh + ea) - (ah + aa)) <= 1) totalWithin1++
    const pm = Math.sign(eh - ea), am = Math.sign(ah - aa)
    if (pm !== 0 && pm === am) tendency++
  }
  return {
    n,
    maeHome: sumAbsHome / n,
    maeAway: sumAbsAway / n,
    maePerTeam: (sumAbsHome + sumAbsAway) / (2 * n),
    maeTotal: sumAbsTotal / n,
    biasHome: sumBiasHome / n,
    biasAway: sumBiasAway / n,
    biasTotal: (predTotal - actualTotal) / n,
    avgPredictedTotal: predTotal / n,
    avgActualTotal: actualTotal / n,
    exactScoreRate: exact / n,
    totalWithin1Rate: totalWithin1 / n,
    tendencyRate: tendency / n,
  }
}

// Brier Skill Score gegen eine einfache Referenzprognose: "immer die bis dahin
// beobachtete laufende Heimsiegquote tippen" (walk-forward, Prior 0.5 vor dem
// ersten Spiel - vor dem ersten Spiel ist keine Quote bekannt). BSS = 1 -
// Brier(Modell)/Brier(Referenz): > 0 = besser als die naive Heimquoten-
// Prognose, < 0 = schlechter, 0 = gleich gut. Setzt chronologisch sortierte
// rows voraus (joinPredictionsWithResults liefert sie so).
export function computeBrierSkillScore(rows) {
  if (!rows || rows.length === 0) return null
  let homeWins = 0, baselineSq = 0, modelSq = 0
  for (let i = 0; i < rows.length; i++) {
    const y = rows[i].homeWon ? 1 : 0
    const base = i === 0 ? 0.5 : homeWins / i
    baselineSq += (base - y) ** 2
    modelSq += (rows[i].prediction.homeWinProbability - y) ** 2
    homeWins += y
  }
  const baselineBrier = baselineSq / rows.length
  const modelBrier = modelSq / rows.length
  return { bss: baselineBrier > 0 ? 1 - modelBrier / baselineBrier : null, baselineBrier, modelBrier, n: rows.length }
}

function metricsForSubset(rows) {
  if (!rows || rows.length === 0) return null
  return {
    n: rows.length,
    accuracy: computeAccuracy(rows),
    brier: computeBrierScore(rows),
    logLoss: computeLogLoss(rows),
  }
}

// OT/SO separat vs. reguläre Spiele - derselbe tatsächliche-Sieger-Logik
// (homeGoals/awayGoals) gilt für beide, hier nur nach `decision` aufgeteilt,
// um zu sehen ob das Modell bei Verlängerungs-/Penalty-Spielen anders
// abschneidet (die per Definition näher am Münzwurf liegen).
export function computeOtSoBreakdown(rows) {
  const reg = (rows || []).filter((r) => r.game.decision === 'REG')
  const otso = (rows || []).filter((r) => r.game.decision === 'OT' || r.game.decision === 'SO')
  const ot = (rows || []).filter((r) => r.game.decision === 'OT')
  const so = (rows || []).filter((r) => r.game.decision === 'SO')
  return {
    reg: metricsForSubset(reg),
    otso: metricsForSubset(otso),
    ot: metricsForSubset(ot),
    so: metricsForSubset(so),
  }
}

// 10 Bins über den VOLLEN 0-100%-Bereich der rohen Heim-Wahrscheinlichkeit
// (klassisches Reliability-Diagram-Bucketing, ein Datenpunkt pro Spiel:
// (homeWinProbability, homeWon) - NICHT nach Favorit gefaltet, im
// Unterschied zu computeCalibration() oben, das absichtlich für die
// einfachere "Favorit"-Sicht beibehalten wird).
export const CALIBRATION_BINS_10 = Array.from({ length: 10 }, (_, i) => ({
  lo: i / 10, hi: (i + 1) / 10, label: `${i * 10}–${(i + 1) * 10}%`,
}))
// Schwellen für "geringe Aussagekraft", EINE pro Kontext und im UI erklärt
// (BUG-06). Sie unterscheiden sich bewusst:
//  - Aggregierte Buckets (Kalibrierungs-Bins, Stärke-Segmente) bündeln viele
//    Spiele; unter 20 ist die beobachtete Quote zu verrauscht.
//  - Team-Zellen (Heim/Auswärts je Team) haben pro Saison nur ~13 Spiele; eine
//    20er-Schwelle würde jede Zelle als "gering" markieren. Daher niedriger (5),
//    zusätzlich mit Wilson-KI (BUG-05), das die Rest-Unsicherheit mitführt.
export const CALIBRATION_LOW_SAMPLE_THRESHOLD = 20
export const TEAM_CELL_MIN_GAMES = 5

export function computeCalibrationBins10(rows) {
  return CALIBRATION_BINS_10.map((b) => {
    const inBin = (rows || []).filter((r) => {
      const p = r.prediction.homeWinProbability
      return p >= b.lo && (b.hi === 1 ? p <= b.hi : p < b.hi)
    })
    const n = inBin.length
    if (n === 0) return { ...b, count: 0, avgPredicted: null, actualRate: null, diff: null, lowSample: true }
    const avgPredicted = inBin.reduce((s, r) => s + r.prediction.homeWinProbability, 0) / n
    const actualRate = inBin.reduce((s, r) => s + (r.homeWon ? 1 : 0), 0) / n
    return { ...b, count: n, avgPredicted, actualRate, diff: avgPredicted - actualRate, lowSample: n < CALIBRATION_LOW_SAMPLE_THRESHOLD }
  })
}

// Expected Calibration Error: gewichtete Summe der absoluten Differenz
// zwischen Ø-Prediction und tatsächlicher Rate über die Bins, gewichtet mit
// dem Anteil jedes Bins an der Gesamtzahl (Standard-ECE-Formel):
//   ECE = Σ_bins (n_bin / N) · |avgPredicted_bin - actualRate_bin|
export function computeECE(rows, bins = null) {
  const total = rows ? rows.length : 0
  if (total === 0) return null
  const b = bins || computeCalibrationBins10(rows)
  const sum = b.reduce((s, bin) => (bin.count > 0 ? s + (bin.count / total) * Math.abs(bin.diff) : s), 0)
  return sum
}

// Keep the all-version aggregate intact while also exposing metrics for each
// immutable snapshot version. This is descriptive only; versions are not
// treated as a controlled experiment because their game samples may differ.
export function computeModelVersionBreakdown(rows) {
  const grouped = new Map()
  for (const row of rows || []) {
    const version = row.prediction.modelVersion || 'Unbekannte Version'
    if (!grouped.has(version)) grouped.set(version, [])
    grouped.get(version).push(row)
  }
  return [...grouped.entries()].map(([modelVersion, subset]) => {
    const bins = computeCalibrationBins10(subset)
    return {
      modelVersion,
      n: subset.length,
      accuracy: computeAccuracy(subset),
      brier: computeBrierScore(subset),
      logLoss: computeLogLoss(subset),
      ece: computeECE(subset, bins),
    }
  }).sort((a, b) => b.n - a.n || a.modelVersion.localeCompare(b.modelVersion))
}

// Gleitender Durchschnitt über die letzten `window` Spiele (chronologisch),
// zusätzlich zur bestehenden kumulativen Serie (computeCumulativeSeries).
export function computeRollingSeries(rows, window = 25) {
  const out = []
  for (let i = 0; i < (rows ? rows.length : 0); i++) {
    const start = Math.max(0, i - window + 1)
    const subset = rows.slice(start, i + 1)
    out.push({ n: i + 1, accuracy: computeAccuracy(subset), brier: computeBrierScore(subset), logLoss: computeLogLoss(subset) })
  }
  return out
}

// Segment-Analyse: (A/B) Heim- vs. Auswärtsfavorit, (C-F) Favoriten-Stärke-
// Stufen anhand der gefalteten Favoriten-Wahrscheinlichkeit. accuracy/brier/
// logLoss werden weiterhin aus der Heim-Perspektive berechnet (Standard,
// ordnungsunabhängig) - nur die Teilmengen unterscheiden sich.
export function computeSegments(rows) {
  const r = rows || []
  const homeFavorite = r.filter((x) => x.favoriteIsHome)
  const awayFavorite = r.filter((x) => !x.favoriteIsHome)
  // favoriteProbability ist gefaltet (max(p,1-p)) und damit immer >= 0.5 - die
  // untere Grenze ist 0.50, nicht 0.45 (BUG-03: irreführendes Label behoben).
  const closeGames = r.filter((x) => x.favoriteProbability >= 0.50 && x.favoriteProbability < 0.55)
  const lightFavorites = r.filter((x) => x.favoriteProbability >= 0.55 && x.favoriteProbability < 0.65)
  const clearFavorites = r.filter((x) => x.favoriteProbability >= 0.65 && x.favoriteProbability < 0.80)
  const veryClearFavorites = r.filter((x) => x.favoriteProbability >= 0.80)
  const withFavRate = (subset) => {
    const m = metricsForSubset(subset)
    return m ? { ...m, favoriteWinRate: computeFavoriteWinRate(subset) } : null
  }
  return {
    homeFavorite: withFavRate(homeFavorite),
    awayFavorite: withFavRate(awayFavorite),
    closeGames: withFavRate(closeGames),
    lightFavorites: withFavRate(lightFavorites),
    clearFavorites: withFavRate(clearFavorites),
    veryClearFavorites: withFavRate(veryClearFavorites),
  }
}

// Wilson-Score-Intervall für einen Anteil (k Erfolge aus n), Default 95%
// (z = 1.96). Robust bei kleinem n und bei p = 0 oder 1 (im Gegensatz zum
// Normalapprox-SE, der dort fälschlich 0 wird). Gibt {low, high} in [0,1].
export function wilsonInterval(k, n, z = 1.96) {
  if (!n || n <= 0) return { low: 0, high: 1 }
  const p = k / n
  const z2 = z * z
  const denom = 1 + z2 / n
  const center = (p + z2 / (2 * n)) / denom
  const half = (z / denom) * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))
  return { low: Math.max(0, center - half), high: Math.min(1, center + half) }
}

// Team-Analyse: pro Team getrennt Heim/Auswärts, jeweils aus der Sicht
// DIESES Teams (eigene Sieg-Wahrscheinlichkeit vs. eigener tatsächlicher
// Sieg) - bewusst nicht einfach die Heim-Perspektive wiederverwendet, da ein
// Team abwechselnd Heim und Auswärts ist.
export function computeTeamStats(rows, minGames = TEAM_CELL_MIN_GAMES) {
  const byTeam = new Map()
  const ensure = (teamId) => {
    if (!byTeam.has(teamId)) byTeam.set(teamId, { home: [], away: [] })
    return byTeam.get(teamId)
  }
  for (const r of rows || []) {
    ensure(r.game.homeTeamId).home.push({ p: r.prediction.homeWinProbability, won: r.homeWon })
    ensure(r.game.awayTeamId).away.push({ p: r.prediction.awayWinProbability, won: !r.homeWon })
  }
  const summarize = (entries) => {
    if (!entries || entries.length === 0) return null
    const n = entries.length
    const correct = entries.filter((e) => (e.p >= 0.5) === e.won).length
    const brier = entries.reduce((s, e) => s + (e.p - (e.won ? 1 : 0)) ** 2, 0) / n
    const avgPredicted = entries.reduce((s, e) => s + e.p, 0) / n
    const wins = entries.reduce((s, e) => s + (e.won ? 1 : 0), 0)
    const actualRate = wins / n
    // Wilson-Score-Intervall (95%) für die beobachtete Siegquote statt eines
    // symmetrischen ±SE (BUG-05): bei n klein oder p nahe 0/1 ist das Wilson-
    // Intervall deutlich ehrlicher (es wird bei 0%/100% NICHT zu ±0, sondern
    // bleibt breit). `notable` markiert Zellen, deren Ø-Prognose AUSSERHALB des
    // Intervalls liegt UND n >= minGames (einzelner, unkorrigierter Hinweis -
    // KEIN multiple-comparison-korrigierter Signifikanztest).
    const { low: ciLow, high: ciHigh } = wilsonInterval(wins, n)
    const notable = n >= minGames && (avgPredicted < ciLow || avgPredicted > ciHigh)
    return { n, accuracy: correct / n, brier, avgPredicted, actualRate, ciLow, ciHigh, notable, lowSample: n < minGames }
  }
  const out = {}
  for (const [teamId, v] of byTeam) out[teamId] = { home: summarize(v.home), away: summarize(v.away) }
  return out
}

// Grösste Fehlprognosen: NICHT naiv "Prozentpunkte-Abstand vom Favoriten",
// sondern korrekt anhand des tatsächlichen Brier-Beitrags ((p-y)²) und der
// LogLoss-Penalty (-log(p_korrekt)) der tatsächlich eingetroffenen Seite.
export function computeBiggestMisses(rows, n = 10) {
  return [...(rows || [])]
    .map((r) => {
      const actual = r.homeWon ? 1 : 0
      const p = r.prediction.homeWinProbability
      const brierContribution = (p - actual) ** 2
      const pCorrectSide = Math.min(1 - EPS, Math.max(EPS, r.homeWon ? p : 1 - p))
      const logLossPenalty = -Math.log(pCorrectSide)
      return { ...r, brierContribution, logLossPenalty }
    })
    .sort((a, b) => b.logLossPenalty - a.logLossPenalty)
    .slice(0, n)
}

// Model Drift: erste vs. letzte `window` ausgewertete Spiele (chronologisch).
// Nur sinnvoll interpretierbar ab minTotal Spielen (Aufrufer prüft das).
export function computeDrift(rows, window = 25) {
  if (!rows || rows.length < window * 2) return null
  const first = rows.slice(0, window)
  const last = rows.slice(-window)
  const summarize = (subset) => {
    const bias = computeAggregateBias(subset)
    const bins = computeCalibrationBins10(subset)
    return {
      ...metricsForSubset(subset),
      ece: computeECE(subset, bins),
      aggregateBias: bias ? bias.diff : null,
    }
  }
  return { first: summarize(first), last: summarize(last) }
}
