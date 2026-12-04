// ---------------------------------------------------------------------------
// VARIANTEN-MOTOR - EIN konfigurierbarer, strikt leak-freier Walk-Forward-
// Prädiktor, der auf BEIDEN Datensätzen identisch läuft (historisches Archiv
// via loadHistorical.js UND laufende Saison via loadCurrentSeason.js).
//
// Baseline-Config (alle Flags aus) reproduziert die produktive Pipeline
// (server/scripts/predictions.js / src/playoffSim.js::computeFixtures):
//   ELO (+ Pre-Season-/Marktwert-Prior über initialRatings) + SOG-Allowed
//   -> geschlossene Poisson/Skellam-Siegwahrscheinlichkeit + Ruhetage/b2b.
// Das entspricht dem Prädiktor `production_reference` aus predictors.js, nur
// konfigurierbar statt fest verdrahtet.
//
// PRODUCTION SAFETY: src/elo.js / src/restDays.js werden UNVERÄNDERT
// importiert. Die SOG-Allowed-Formel und die Poisson/Toreerwartung sind - wie
// in predictors.js und mit identischen Konstanten - dupliziert, damit die
// Varianten (adaptive Tore, OT-Shrink, Heimvorteil) einzelne Bausteine
// parametrisieren können, ohne playoffSim.js anzufassen.
// ---------------------------------------------------------------------------

import { computeElo, homeWinProbability, ELO_CONFIG } from '../../../src/elo.js'
import { computeRestAdjustment, applyRestAdjustment, DEFAULT_BACK_TO_BACK_PENALTY } from '../../../src/restDays.js'

// --- Konstanten, identisch zu src/playoffSim.js / predictors.js ---
const SOG_ADJUSTMENT = { weight: 0.15, minGamesFullConfidence: 10, maxZScore: 2.5 }
const LOGIT_TO_ELO = 400 / Math.LN10
const BASE_CALIBRATION = { leagueHomeGPG: 3.0496, leagueAwayGPG: 2.5309, supremacySlope: 4 }
const GOAL_TRUNCATION = 30

// Baseline-Konfiguration: reproduziert exakt die Produktion. Jede Variante
// überschreibt einzelne Felder (siehe Schritt 3).
export const BASELINE_CONFIG = {
  homeAdvantage: null,          // null => ELO_CONFIG.homeAdvantage (bzw. settings)
  sogWeight: SOG_ADJUSTMENT.weight,
  b2bPenalty: null,             // null => settings/Default
  // Tor-Kalibrierung (adaptive Tore, Schritt 3d): statisch per Default.
  leagueHomeGPG: BASE_CALIBRATION.leagueHomeGPG,
  leagueAwayGPG: BASE_CALIBRATION.leagueAwayGPG,
  supremacySlope: BASE_CALIBRATION.supremacySlope,
  // OT-Shrink (Schritt 3e): Siegwahrscheinlichkeit im OT/SO Richtung 0.5
  // ziehen. 0 = aus (Produktion), 1 = voller 50/50-Münzwurf.
  otShrink: 0,
  // Recalibration (Schritt 3a): walk-forward Platt/Temperature auf logit(p).
  recal: null,                  // { lambda, minN } oder null
  // K-Schedule-Boost (Schritt 3b): per-Saison-Spiele K-Override.
  kSchedule: null,              // siehe Schritt 3
}

// --- Walk-Forward Pre-Game-ELO (identische Technik wie predictors.js) ---
// rating - delta = der von computeElo() intern VOR dem Spiel verwendete Wert.
function extractPreGameRatings(eloResult, games) {
  const byKey = new Map()
  for (const [teamId, hist] of Object.entries(eloResult.history)) {
    for (const h of hist) {
      if (h.gameId == null) continue
      byKey.set(`${teamId}|${h.gameId}`, h)
    }
  }
  const out = new Map()
  for (const g of games) {
    const h = byKey.get(`${g.homeTeamId}|${g.id}`)
    const a = byKey.get(`${g.awayTeamId}|${g.id}`)
    if (!h || !a) continue
    out.set(g.id, { ratingHome: h.rating - h.delta, ratingAway: a.rating - a.delta })
  }
  return out
}

// SOG-Allowed-Adjustierung, pro Saison leak-frei akkumuliert (nur Spiele < N).
function computeSogAdjForSeason(seasonGames, weight) {
  const out = new Map()
  const statByTeam = new Map()
  for (const g of seasonGames) {
    const withData = [...statByTeam.entries()]
      .filter(([, s]) => s.gp > 0)
      .map(([id, s]) => ({ id, perGame: s.sogAgainst / s.gp, gp: s.gp }))
    let adjHome = 0, adjAway = 0
    if (withData.length >= 2) {
      const mean = withData.reduce((s, x) => s + x.perGame, 0) / withData.length
      const variance = withData.reduce((s, x) => s + (x.perGame - mean) ** 2, 0) / withData.length
      const std = Math.sqrt(variance)
      if (std > 0) {
        const adjFor = (id) => {
          const x = withData.find((w) => w.id === id)
          if (!x) return 0
          const rawZ = (mean - x.perGame) / std
          const z = Math.max(-SOG_ADJUSTMENT.maxZScore, Math.min(SOG_ADJUSTMENT.maxZScore, rawZ))
          const confidence = Math.min(1, x.gp / SOG_ADJUSTMENT.minGamesFullConfidence)
          return weight * z * confidence * LOGIT_TO_ELO
        }
        adjHome = adjFor(g.homeTeamId)
        adjAway = adjFor(g.awayTeamId)
      }
    }
    out.set(g.id, { home: adjHome, away: adjAway })
    const hs = statByTeam.get(g.homeTeamId) || { gp: 0, sogAgainst: 0 }
    hs.gp++; hs.sogAgainst += g.sogAllowedHome; statByTeam.set(g.homeTeamId, hs)
    const as = statByTeam.get(g.awayTeamId) || { gp: 0, sogAgainst: 0 }
    as.gp++; as.sogAgainst += g.sogAllowedAway; statByTeam.set(g.awayTeamId, as)
  }
  return out
}

function poissonPmfTable(lambda, n) {
  const table = new Array(n + 1)
  table[0] = Math.exp(-lambda)
  for (let k = 1; k <= n; k++) table[k] = table[k - 1] * (lambda / k)
  return table
}

// Geschlossene Poisson/Skellam-Siegwahrscheinlichkeit + P(nach 60 min
// unentschieden) - mit konfigurierbarer Tor-Kalibrierung (adaptive Tore) und
// OT-Shrink. Gibt { pHome, pTie } zurück (pTie = Anteil Spiele, die in die
// Verlängerung gehen; vor OT-Shrink).
function closedForm(pHomeRaw, cfg) {
  const supremacy = cfg.supremacySlope * (pHomeRaw - 0.5)
  const total = cfg.leagueHomeGPG + cfg.leagueAwayGPG
  const expHome = Math.max(0.2, total / 2 + supremacy / 2)
  const expAway = Math.max(0.2, total / 2 - supremacy / 2)
  const pmfH = poissonPmfTable(expHome, GOAL_TRUNCATION)
  const pmfA = poissonPmfTable(expAway, GOAL_TRUNCATION)
  let pHomeReg = 0, pTie = 0
  for (let h = 0; h <= GOAL_TRUNCATION; h++) {
    for (let a = 0; a <= GOAL_TRUNCATION; a++) {
      const p = pmfH[h] * pmfA[a]
      if (h > a) pHomeReg += p
      else if (h === a) pTie += p
    }
  }
  // Produktion: der OT/SO-Ausgang folgt derselben pHomeRaw. OT-Shrink zieht
  // diesen Münzwurf Richtung 0.5.
  const otHomeShare = 0.5 * cfg.otShrink + pHomeRaw * (1 - cfg.otShrink)
  return { pHome: pHomeReg + pTie * otHomeShare, pTie, expHome, expAway }
}

// Resolve-Hilfen für null-Defaults.
function resolveCfg(config, settings) {
  const cfg = { ...BASELINE_CONFIG, ...(config || {}) }
  if (cfg.homeAdvantage == null) cfg.homeAdvantage = settings?.eloHomeAdvantage ?? ELO_CONFIG.homeAdvantage
  if (cfg.b2bPenalty == null) cfg.b2bPenalty = settings?.backToBackPenalty ?? DEFAULT_BACK_TO_BACK_PENALTY
  return cfg
}

// Haupt-Einstieg. `dataset` = { games, gamesBySeason, teams, initialRatings,
// settings }. Gibt Map(gameId -> { pHome, pExtra }) zurück (pExtra = P(OT/SO),
// für die OT-Ereignis-Auswertung in Schritt 3e / der Metrik REG vs OT/SO).
export function runVariant(dataset, config) {
  const { games, gamesBySeason, teams, initialRatings, settings } = dataset
  const cfg = resolveCfg(config, settings)

  const eloSettings = {
    eloStart: settings?.eloStart ?? ELO_CONFIG.eloStart,
    eloHomeAdvantage: cfg.homeAdvantage,
    eloK: settings?.eloK ?? ELO_CONFIG.baseK,
  }
  const teamObjs = teams || [...new Set(games.flatMap((g) => [g.homeTeamId, g.awayTeamId]))].map((id) => ({ id }))
  const eloResult = computeElo(teamObjs, games, eloSettings, initialRatings)
  const preGame = extractPreGameRatings(eloResult, games)

  // SOG pro Saison (walk-forward) akkumulieren.
  const sogAdj = new Map()
  for (const seasonGames of gamesBySeason) {
    const snap = computeSogAdjForSeason(seasonGames, cfg.sogWeight)
    for (const [k, v] of snap) sogAdj.set(k, v)
  }

  // Optionale walk-forward Recalibration: sammelt (logit(p), y) der bereits
  // bewerteten Spiele und fittet Platt, bevor das nächste Spiel skaliert wird.
  const recalState = cfg.recal ? { xs: [], ys: [] } : null

  const out = new Map()
  for (const g of games) {
    const r = preGame.get(g.id)
    if (!r) { out.set(g.id, { pHome: null }); continue }
    const adj = sogAdj.get(g.id) || { home: 0, away: 0 }
    const rawLogistic = homeWinProbability(r.ratingHome + adj.home, r.ratingAway + adj.away, cfg.homeAdvantage)
    const cf = closedForm(rawLogistic, cfg)
    let pHome = applyRestAdjustment(cf.pHome, g, games, cfg.b2bPenalty)

    if (recalState) {
      pHome = applyRecalibration(pHome, recalState, cfg.recal)
    }

    out.set(g.id, { pHome, pExtra: cf.pTie, restAdjustment: computeRestAdjustment(g, games, cfg.b2bPenalty) })

    // NACH der Prognose: Spiel ins Recal-Trainingsset aufnehmen (leak-frei).
    if (recalState) {
      const clipped = Math.min(1 - 1e-6, Math.max(1e-6, applyRestAdjustment(cf.pHome, g, games, cfg.b2bPenalty)))
      recalState.xs.push(Math.log(clipped / (1 - clipped)))
      recalState.ys.push(g.homeGoals > g.awayGoals ? 1 : 0)
    }
  }
  return out
}

// --- Walk-forward Platt-Recalibration (Schritt 3a) ---
// Fittet a + b*logit(p) per IRLS auf die bisher gesehenen Spiele (Mindest-n),
// schrumpft die Steigung Richtung 1 (b_eff = 1 + lambda*(b-1)), wendet sie auf
// das aktuelle logit(p) an. Unter Mindest-n: unverändert zurückgeben.
function applyRecalibration(pHome, state, recal) {
  const { lambda, minN } = recal
  if (state.xs.length < (minN ?? 60)) return pHome
  const fit = logisticFit(state.xs, state.ys)
  if (!fit) return pHome
  const bEff = 1 + lambda * (fit.b - 1)
  const clipped = Math.min(1 - 1e-6, Math.max(1e-6, pHome))
  const lp = Math.log(clipped / (1 - clipped))
  const eta = fit.a + bEff * lp
  return 1 / (1 + Math.exp(-eta))
}

function logisticFit(xs, ys) {
  let a = 0, b = 1
  for (let it = 0; it < 50; it++) {
    let g0 = 0, g1 = 0, h00 = 0, h01 = 0, h11 = 0
    for (let i = 0; i < xs.length; i++) {
      const eta = a + b * xs[i]
      const mu = 1 / (1 + Math.exp(-eta))
      const w = Math.max(mu * (1 - mu), 1e-9)
      const res = ys[i] - mu
      g0 += res; g1 += res * xs[i]
      h00 += w; h01 += w * xs[i]; h11 += w * xs[i] * xs[i]
    }
    const det = h00 * h11 - h01 * h01
    if (Math.abs(det) < 1e-12) return null
    const da = (h11 * g0 - h01 * g1) / det
    const db = (-h01 * g0 + h00 * g1) / det
    a += da; b += db
    if (Math.abs(da) < 1e-8 && Math.abs(db) < 1e-8) break
  }
  return Number.isFinite(a) && Number.isFinite(b) ? { a, b } : null
}

export { closedForm, extractPreGameRatings }
