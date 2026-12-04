// ---------------------------------------------------------------------------
// Gemeinsame Datensatz-Aufbereitung für die Varianten-Evaluation
// (evalVariants.js) und das Hyperparameter-Tuning (tuneVariants.js).
//
// Zwei Datensätze, beide ins selbe Schema normalisiert:
//   - historical-core: 9 Archiv-Saisons (ELO-Kette über ALLE Saisons inkl.
//     Corona für intakte Kette; Metriken aber NUR auf Nicht-Corona).
//   - 2026/27: laufende Saison, Prior wie Produktion (mvprior).
// ---------------------------------------------------------------------------

import { loadHistoricalGames } from './loadHistorical.js'
import { loadCurrentSeasonGames, resolveCurrentSeasonPrior, CURRENT_SEASON } from './loadCurrentSeason.js'
import { groupBySeasonOrdered } from './predictors.js'

export function buildHistoricalDataset() {
  const { games } = loadHistoricalGames()
  return {
    label: 'historical-core',
    games,
    gamesBySeason: groupBySeasonOrdered(games),
    teams: undefined,
    initialRatings: undefined,
    settings: {},
    metricFilter: (g) => !g.corona,
  }
}

export function buildCurrentDataset({ sogNlFallback = false } = {}) {
  const { games, teams, players, settings } = loadCurrentSeasonGames({ sogNlFallback })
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
