// ---------------------------------------------------------------------------
// Lädt die laufende Saison 2026/27 aus server/data/db.json und normalisiert
// sie EXAKT in dasselbe Spiele-Schema wie loadHistorical.js, damit derselbe
// Walk-Forward-Evaluationsmotor (variantEngine.js) auf beiden Datensätzen
// identisch rechnen kann.
//
// Read-only: db.json wird nur gelesen, nie geschrieben. Die gespeicherten
// Prediction-Snapshots (db.predictions) werden hier BEWUSST IGNORIERT - die
// Varianten werden walk-forward neu gerechnet, nicht aus Snapshots gelesen
// (siehe Plan Schritt 2).
//
// SOG-Allowed: identische Definition wie src/playoffSim.js::computeSogAllowedStats
// und loadHistorical.js - Summe (saves + goalsAgainst) über die Torhüter-
// Einträge (players[].position === 'G') des jeweiligen Teams in
// game.playerStats. Damit sind historischer Archiv-Datensatz und laufende
// Saison 1:1 vergleichbar.
// ---------------------------------------------------------------------------

import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { computeMarketValuePrior, DEFAULT_PRIOR_SPREAD } from '../../../src/marketValuePrior.js'
import { computePreseasonRatings } from '../../../src/preseasonElo.js'
import { ELO_CONFIG } from '../../../src/elo.js'
import { isFinalGame } from '../../../src/stats.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DB_PATH = path.join(__dirname, '..', '..', 'data', 'db.json')
const PRESEASON_PATH = path.join(__dirname, '..', '..', '..', 'public', 'preseason-elo.json')

const CURRENT_SEASON = '2026/27'

function num(v) {
  const n = parseFloat(v)
  return Number.isFinite(n) ? n : 0
}

// Summe zugelassener Schüsse eines Teams in einem Spiel = (saves+goalsAgainst)
// über alle Torhüter-Einträge dieses Teams (Torhüter = players[].position 'G').
function sumGoalieShotsAgainst(game, goalieIdsOfTeam, sogNlFallback = false) {
  let s = 0
  for (const st of game.playerStats || []) {
    if (!goalieIdsOfTeam.has(st.playerId)) continue
    // sogNlFallback spiegelt die Produktions-Reparatur (src/playoffSim.js::
    // computeSogAllowedStats): kanonisch zuerst, NL-Felder als Fallback.
    const saves = sogNlFallback ? (st.saves ?? st.savesNl) : st.saves
    const ga = sogNlFallback ? (st.goalsAgainst ?? st.goalsAgainstNl) : st.goalsAgainst
    s += num(saves) + num(ga)
  }
  return s
}

// Torhüter-Einzeldaten eines Teams in einem Spiel -> { key, saves, ga, sec }
// (key = playerId). TOI fehlt in der laufenden Saison oft (BUG-01), daher
// bestimmt der Motor den Starter notfalls über die Anzahl Schüsse (saves+ga).
function goaliesOfTeam(game, goalieIdsOfTeam) {
  const out = []
  for (const st of game.playerStats || []) {
    if (!goalieIdsOfTeam.has(st.playerId)) continue
    const saves = num(st.saves), ga = num(st.goalsAgainst)
    const sec = num(st.toiSec) || num(st.toiSecNl)
    if (saves + ga > 0 || sec > 0) out.push({ key: st.playerId, saves, ga, sec })
  }
  return out
}

// Lädt die laufende Saison. Gibt dasselbe geformte Spiele-Array zurück wie
// loadHistoricalGames() (finals only, chronologisch) plus die zusätzlichen
// Kontext-Objekte, die der Motor für den produktiven Prior braucht
// (teams/players/settings + die Start-ELO-Prior-Optionen).
export function loadCurrentSeasonGames({ sogNlFallback = false } = {}) {
  const db = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'))
  const teams = db.teams || []
  const players = db.players || []
  const settings = db.settings || {}

  // Torhüter je Team einmal vorab indexieren.
  const goalieIdsByTeam = new Map()
  for (const t of teams) goalieIdsByTeam.set(t.id, new Set())
  for (const p of players) {
    if (p.position === 'G' && goalieIdsByTeam.has(p.teamId)) goalieIdsByTeam.get(p.teamId).add(p.id)
  }

  const games = []
  for (const g of db.games || []) {
    if (!isFinalGame(g)) continue
    games.push({
      id: g.id,
      season: CURRENT_SEASON,
      corona: false,
      date: g.date,
      dt: g.date + (g.time || ''),
      homeTeamId: g.homeTeamId,
      awayTeamId: g.awayTeamId,
      homeGoals: g.homeGoals,
      awayGoals: g.awayGoals,
      decision: g.decision, // REG | OT | SO
      sogAllowedHome: sumGoalieShotsAgainst(g, goalieIdsByTeam.get(g.homeTeamId) || new Set(), sogNlFallback),
      sogAllowedAway: sumGoalieShotsAgainst(g, goalieIdsByTeam.get(g.awayTeamId) || new Set(), sogNlFallback),
      goaliesHome: goaliesOfTeam(g, goalieIdsByTeam.get(g.homeTeamId) || new Set()),
      goaliesAway: goaliesOfTeam(g, goalieIdsByTeam.get(g.awayTeamId) || new Set()),
    })
  }
  games.sort((a, b) => (a.dt < b.dt ? -1 : a.dt > b.dt ? 1 : 0))
  games.forEach((g, i) => { g.__idx = i })

  return { games, teams, players, settings }
}

// Reproduziert resolvePrior() aus server/scripts/predictions.js: Marktwert-
// Prior (wenn aktiviert und Daten vorhanden), sonst historisches Pre-Season-
// ELO-Archiv, sonst flach. So startet der Evaluationsmotor die laufende Saison
// mit EXAKT demselben Start-ELO wie die produktive Pipeline (+mvprior).
export function resolveCurrentSeasonPrior(teams, players, settings) {
  const eloStart = settings.eloStart ?? ELO_CONFIG.eloStart
  const useMarketValue = settings.marketValuePriorEnabled !== false
  const marketPrior = useMarketValue
    ? computeMarketValuePrior(teams, players, eloStart, settings.priorSpread ?? DEFAULT_PRIOR_SPREAD)
    : null
  let historical = null
  try {
    historical = computePreseasonRatings(JSON.parse(fs.readFileSync(PRESEASON_PATH, 'utf8')), eloStart)
  } catch { historical = null }
  const initialRatings = marketPrior || historical
  const priorSource = marketPrior ? 'marketValue' : (historical ? 'historicalArchive' : 'flat')
  return { initialRatings, priorSource }
}

export { CURRENT_SEASON }
