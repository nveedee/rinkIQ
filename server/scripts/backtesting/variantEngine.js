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
  // K-Boost (Schritt 3b): höherer K in den ersten `firstN` Saisonspielen/Team.
  kBoost: null,                 // { firstN, factor } oder null
  // Teamspezifischer Heimvorteil (Schritt 3c): walk-forward gelernter
  // logit-Offset je Heimteam, Bayes-geshrinkt Richtung Liga (Offset 0).
  teamHomeAdv: null,            // { k } (Prior-Stärke in Spielen) oder null
  // Adaptive Tor-Erwartung (Schritt 3d): Liga-Torniveau = Mix hist/laufend.
  adaptiveGoals: null,          // { k } oder null
  // Starttorhüter (Schritt B): logit-Zuschlag aus (Starter-SV% − Team-Ø-SV%),
  // beide stark zur Liga-Mitte geshrinkt, strikt walk-forward.
  //   { weight, kGoalie, kTeam, mode: 'oracle'|'predicted', leaguePrior }
  // mode 'oracle' nutzt den TATSÄCHLICHEN Starter des Prognosespiels (Lookahead,
  // nur als Obergrenze), 'predicted' den letzten bekannten Starter des Teams
  // (leckfrei, deployfähig).
  goalieStarter: null,
}

// --- Starttorhüter-Stärke (Schritt B), walk-forward ---
// Starter eines Teams in einem Spiel = Torhüter mit der meisten Eiszeit; fehlt
// die (laufende Saison, TOI=0), der mit den meisten Schüssen (saves+ga).
function pickStarter(goalies) {
  if (!goalies || !goalies.length) return null
  return goalies.reduce((best, g) => {
    const s = g.sec || 0, bs = best.sec || 0
    if (s !== bs) return s > bs ? g : best
    return (g.saves + g.ga) > (best.saves + best.ga) ? g : best
  })
}

// Gibt Map(gameId -> logit-Shift) zurück. Globale, chronologische (leckfreie)
// Torhüter-/Team-/Liga-Historie; jede Prognose nutzt nur Spiele davor. Nach der
// Prognose wird mit dem TATSÄCHLICHEN Starter fortgeschrieben (auch im
// predicted-Modus - dort bestimmt nur die PROGNOSE den letzten Starter).
function computeGoalieAdj(gamesBySeason, opt) {
  const weight = opt.weight ?? 4
  const kGoalie = opt.kGoalie ?? 200
  const kTeam = opt.kTeam ?? 300
  const mode = opt.mode ?? 'predicted'
  const leaguePrior = opt.leaguePrior ?? 0.906
  const goalieStat = new Map() // key -> { saves, shots }
  const teamStat = new Map()   // teamId -> { saves, shots } (nur Starter-Linien)
  const lastStarter = new Map()// teamId -> goalieKey (für 'predicted')
  let leagueSaves = 0, leagueShots = 0
  const shrunkSv = (stat, k) => {
    const lg = leagueShots > 0 ? leagueSaves / leagueShots : leaguePrior
    const saves = stat ? stat.saves : 0
    const shots = stat ? stat.shots : 0
    return (saves + k * lg) / (shots + k)
  }
  const upd = (map, key, saves, shots) => {
    const s = map.get(key) || { saves: 0, shots: 0 }
    s.saves += saves; s.shots += shots; map.set(key, s)
  }
  const out = new Map()
  for (const seasonGames of gamesBySeason) {
    for (const g of seasonGames) {
      const actualHome = pickStarter(g.goaliesHome)
      const actualAway = pickStarter(g.goaliesAway)
      const predHomeKey = mode === 'oracle' ? (actualHome && actualHome.key) : lastStarter.get(g.homeTeamId)
      const predAwayKey = mode === 'oracle' ? (actualAway && actualAway.key) : lastStarter.get(g.awayTeamId)
      const teamSvHome = shrunkSv(teamStat.get(g.homeTeamId), kTeam)
      const teamSvAway = shrunkSv(teamStat.get(g.awayTeamId), kTeam)
      const deltaHome = predHomeKey && goalieStat.has(predHomeKey) ? shrunkSv(goalieStat.get(predHomeKey), kGoalie) - teamSvHome : 0
      const deltaAway = predAwayKey && goalieStat.has(predAwayKey) ? shrunkSv(goalieStat.get(predAwayKey), kGoalie) - teamSvAway : 0
      out.set(g.id, weight * (deltaHome - deltaAway))
      // Fortschreiben mit dem tatsächlichen Starter (nach der Prognose).
      if (actualHome) {
        const shots = actualHome.saves + actualHome.ga
        upd(goalieStat, actualHome.key, actualHome.saves, shots)
        upd(teamStat, g.homeTeamId, actualHome.saves, shots)
        leagueSaves += actualHome.saves; leagueShots += shots
        lastStarter.set(g.homeTeamId, actualHome.key)
      }
      if (actualAway) {
        const shots = actualAway.saves + actualAway.ga
        upd(goalieStat, actualAway.key, actualAway.saves, shots)
        upd(teamStat, g.awayTeamId, actualAway.saves, shots)
        leagueSaves += actualAway.saves; leagueShots += shots
        lastStarter.set(g.awayTeamId, actualAway.key)
      }
    }
  }
  return out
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

// --- Getreue ELO-Replik mit per-Saison-K-Boost (Schritt 3b) ---
// Repliziert src/elo.js::computeElo() Formel für Formel (dieselben
// ELO_CONFIG-Konstanten), fügt aber einen per-SAISON zurückgesetzten
// Spielzähler + optionalen K-Boost in den ersten `firstN` Saisonspielen eines
// Teams hinzu. OHNE kBoost identisch zu computeElo() (per Test gepinnt).
// Gibt dieselbe Pre-Game-Rating-Map zurück wie extractPreGameRatings().
function getKFactorTiers(gamesPlayed, baseK) {
  for (const { maxGames, kRatio } of ELO_CONFIG.kFactorByGames) {
    if (gamesPlayed <= maxGames) return baseK * kRatio
  }
  const last = ELO_CONFIG.kFactorByGames[ELO_CONFIG.kFactorByGames.length - 1]
  return baseK * last.kRatio
}
function resultScore(homeWon, decision) {
  const w = ELO_CONFIG.resultWeights
  if (decision === 'SO') return homeWon ? w.soWin : w.soLoss
  if (decision === 'OT') return homeWon ? w.otWin : w.otLoss
  return homeWon ? w.regulationWin : w.regulationLoss
}
function goalDiffMult(goalDiff) {
  if (goalDiff === 0) return 1.0
  return 1.0 + ELO_CONFIG.goalDiffFactor * (Math.log(Math.abs(goalDiff) + 1) - 1)
}
function computeEloVariantPreGame(teams, games, eloSettings, initialRatings, kBoost) {
  const start = eloSettings.eloStart ?? ELO_CONFIG.eloStart
  const homeAdv = eloSettings.eloHomeAdvantage ?? ELO_CONFIG.homeAdvantage
  const baseK = eloSettings.eloK ?? ELO_CONFIG.baseK
  const seasonRegression = eloSettings.eloSeasonEndRegression ?? ELO_CONFIG.seasonEndRegression
  const ratings = {}
  const cumGames = {}      // kumulativ (für K-Tiers, identisch computeElo)
  const seasonGames = {}   // pro Saison zurückgesetzt (nur für kBoost)
  teams.forEach((t) => { ratings[t.id] = initialRatings?.[t.id] ?? start; cumGames[t.id] = 0; seasonGames[t.id] = 0 })
  const sorted = [...games].sort((a, b) => ((a.date || '') < (b.date || '') ? -1 : (a.date || '') > (b.date || '') ? 1 : 0))
  const preGame = new Map()
  let currentSeason = null
  for (const g of sorted) {
    if (ratings[g.homeTeamId] == null || ratings[g.awayTeamId] == null) continue
    if (g.homeGoals == null || g.awayGoals == null || !g.decision) continue
    if (g.season != null) {
      if (currentSeason !== null && g.season !== currentSeason) {
        teams.forEach((t) => { ratings[t.id] = start + (ratings[t.id] - start) * (1 - seasonRegression); seasonGames[t.id] = 0 })
      }
      currentSeason = g.season
    }
    const rh = ratings[g.homeTeamId], ra = ratings[g.awayTeamId]
    preGame.set(g.id, { ratingHome: rh, ratingAway: ra })
    const homeWon = g.homeGoals > g.awayGoals
    const goalDiff = Math.abs(g.homeGoals - g.awayGoals)
    const scoreH = resultScore(homeWon, g.decision)
    const expH = 1 / (1 + Math.pow(10, (ra - (rh + homeAdv)) / 400))
    const gm = goalDiffMult(goalDiff)
    const boost = (teamId) => {
      if (!kBoost) return 1
      const sg = seasonGames[teamId]
      if (sg >= kBoost.firstN) return 1
      return 1 + (kBoost.factor - 1) * (1 - sg / kBoost.firstN)
    }
    const kH = getKFactorTiers(cumGames[g.homeTeamId], baseK) * boost(g.homeTeamId)
    const kA = getKFactorTiers(cumGames[g.awayTeamId], baseK) * boost(g.awayTeamId)
    ratings[g.homeTeamId] = rh + kH * gm * (scoreH - expH)
    ratings[g.awayTeamId] = ra + kA * gm * ((1 - scoreH) - (1 - expH))
    cumGames[g.homeTeamId]++; cumGames[g.awayTeamId]++
    seasonGames[g.homeTeamId]++; seasonGames[g.awayTeamId]++
  }
  return preGame
}

// --- Laufendes Liga-Torniveau pro Saison (Schritt 3d, adaptive Tore) ---
// Für jedes Spiel: gewichteter Mix aus historischem Niveau (5.58) und dem
// bis dahin in DERSELBEN Saison erzielten Schnitt, w = n/(n+k). Leak-frei
// (nur Spiele davor). Gibt Map(gameId -> blendedTotalGoalsPerGame).
function runningGoalTotals(gamesBySeason, histTotal, k) {
  const out = new Map()
  for (const seasonGames of gamesBySeason) {
    let sum = 0, n = 0
    for (const g of seasonGames) {
      const w = n / (n + k)
      out.set(g.id, (1 - w) * histTotal + w * (n > 0 ? sum / n : histTotal))
      sum += g.homeGoals + g.awayGoals
      n++
    }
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
function closedForm(pHomeRaw, cfg, totalOverride) {
  const supremacy = cfg.supremacySlope * (pHomeRaw - 0.5)
  const total = totalOverride ?? (cfg.leagueHomeGPG + cfg.leagueAwayGPG)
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
  // K-Boost (3b) nutzt die getreue ELO-Replik; sonst die produktive computeElo
  // (exakt). preGame = Map(gameId -> {ratingHome, ratingAway}).
  const preGame = cfg.kBoost
    ? computeEloVariantPreGame(teamObjs, games, eloSettings, initialRatings, cfg.kBoost)
    : extractPreGameRatings(computeElo(teamObjs, games, eloSettings, initialRatings), games)

  // SOG pro Saison (walk-forward) akkumulieren.
  const sogAdj = new Map()
  for (const seasonGames of gamesBySeason) {
    const snap = computeSogAdjForSeason(seasonGames, cfg.sogWeight)
    for (const [k, v] of snap) sogAdj.set(k, v)
  }

  // Adaptive Tore (3d): laufendes Liga-Torniveau pro Spiel.
  const goalTotals = cfg.adaptiveGoals
    ? runningGoalTotals(gamesBySeason, cfg.leagueHomeGPG + cfg.leagueAwayGPG, cfg.adaptiveGoals.k)
    : null

  const recalState = cfg.recal ? { xs: [], ys: [] } : null
  // Teamspezifischer Heimvorteil (3c): je Heimteam Historie {pBase, y}.
  const homeHist = cfg.teamHomeAdv ? new Map() : null
  // Starttorhüter (B): walk-forward logit-Shift je Spiel.
  const goalieAdj = cfg.goalieStarter ? computeGoalieAdj(gamesBySeason, cfg.goalieStarter) : null

  const out = new Map()
  for (const g of games) {
    const r = preGame.get(g.id)
    if (!r) { out.set(g.id, { pHome: null }); continue }
    const adj = sogAdj.get(g.id) || { home: 0, away: 0 }
    const rawLogistic = homeWinProbability(r.ratingHome + adj.home, r.ratingAway + adj.away, cfg.homeAdvantage)
    const cf = closedForm(rawLogistic, cfg, goalTotals ? goalTotals.get(g.id) : undefined)
    let pBase = applyRestAdjustment(cf.pHome, g, games, cfg.b2bPenalty)

    // Teamspezifischer Heimvorteil: gelernter logit-Offset, auf pBase.
    if (homeHist) pBase = applyTeamHomeAdv(pBase, homeHist.get(g.homeTeamId), cfg.teamHomeAdv.k)

    // Starttorhüter (B): logit-Shift aus (Starter − Team-Ø) SV%.
    if (goalieAdj) {
      const shift = goalieAdj.get(g.id) || 0
      if (shift) {
        const clp = Math.min(1 - 1e-6, Math.max(1e-6, pBase))
        pBase = 1 / (1 + Math.exp(-(Math.log(clp / (1 - clp)) + shift)))
      }
    }

    let pHome = pBase
    if (recalState) pHome = applyRecalibration(pHome, recalState, cfg.recal)

    out.set(g.id, { pHome, pExtra: cf.pTie, restAdjustment: computeRestAdjustment(g, games, cfg.b2bPenalty) })

    // NACH der Prognose: leak-frei die Trainingsmengen fortschreiben.
    const y = g.homeGoals > g.awayGoals ? 1 : 0
    if (recalState) {
      const clipped = Math.min(1 - 1e-6, Math.max(1e-6, pBase))
      recalState.xs.push(Math.log(clipped / (1 - clipped)))
      recalState.ys.push(y)
    }
    if (homeHist) {
      // pBaseVorHomeAdv rekonstruieren wäre teuer; wir speichern den Wert OHNE
      // Offset, indem wir cf.pHome+b2b (= pBase vor applyTeamHomeAdv) ablegen.
      const base0 = applyRestAdjustment(cf.pHome, g, games, cfg.b2bPenalty)
      if (!homeHist.has(g.homeTeamId)) homeHist.set(g.homeTeamId, { ps: [], ys: [] })
      const h = homeHist.get(g.homeTeamId)
      h.ps.push(Math.min(1 - 1e-6, Math.max(1e-6, base0)))
      h.ys.push(y)
    }
  }
  return out
}

// Teamspezifischer Heimvorteil: löst per 1D-Newton den logit-Offset δ, der die
// bisherigen Heimspiele des Teams kalibriert (Σ sigmoid(logit(pBase)+δ) ≈ Σy),
// shrinkt δ Richtung 0 (Liga-Mittel) mit Prior-Stärke k, wendet ihn an.
function applyTeamHomeAdv(pBase, hist, k) {
  if (!hist || hist.ps.length === 0) return pBase
  const n = hist.ps.length
  const logits = hist.ps.map((p) => Math.log(p / (1 - p)))
  const target = hist.ys.reduce((s, y) => s + y, 0)
  let delta = 0
  for (let it = 0; it < 30; it++) {
    let f = 0, df = 0
    for (const lp of logits) {
      const mu = 1 / (1 + Math.exp(-(lp + delta)))
      f += mu; df += mu * (1 - mu)
    }
    f -= target
    if (Math.abs(df) < 1e-9) break
    const step = f / df
    delta -= step
    if (Math.abs(step) < 1e-8) break
  }
  if (!Number.isFinite(delta)) return pBase
  const deltaEff = (n / (n + k)) * delta
  const lp = Math.log(pBase / (1 - pBase))
  return 1 / (1 + Math.exp(-(lp + deltaEff)))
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
