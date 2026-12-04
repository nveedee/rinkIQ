// ---------------------------------------------------------------------------
// Tests für den Varianten-Motor (variantEngine.js) + Datensatz-Loader.
// Node-eigener Test-Runner, keine neue Abhängigkeit.
//
// Aufruf: node --test server/scripts/backtesting/variantEngine.test.js
// ---------------------------------------------------------------------------

import baseTest from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

import { loadCurrentSeasonGames, resolveCurrentSeasonPrior } from './loadCurrentSeason.js'
import { runVariant } from './variantEngine.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DB_PATH = path.join(__dirname, '..', '..', 'data', 'db.json')
const HAVE_DB = fs.existsSync(DB_PATH)
const test = HAVE_DB ? baseTest : baseTest.skip

function currentDataset() {
  const { games, teams, players, settings } = loadCurrentSeasonGames()
  const { initialRatings } = resolveCurrentSeasonPrior(teams, players, settings)
  return { label: 'cur', games, gamesBySeason: [games], teams, initialRatings, settings }
}

test('db.json bleibt unverändert (Evaluation liest nur)', () => {
  const before = fs.readFileSync(DB_PATH, 'utf8')
  const ds = currentDataset()
  runVariant(ds, {})
  assert.equal(fs.readFileSync(DB_PATH, 'utf8'), before)
})

test('Determinismus: gleiche Config -> gleiche Prognosen', () => {
  const ds = currentDataset()
  const a = runVariant(ds, {})
  const b = runVariant(ds, {})
  for (const g of ds.games) assert.deepEqual(a.get(g.id), b.get(g.id), `abweichend bei ${g.id}`)
})

test('Wahrscheinlichkeiten endlich und in [0,1]', () => {
  const ds = currentDataset()
  for (const cfg of [{}, { recal: { lambda: 0.5, minN: 60 } }, { otShrink: 0.3 }, { homeAdvantage: 40 }]) {
    const res = runVariant(ds, cfg)
    for (const g of ds.games) {
      const r = res.get(g.id)
      if (!r || r.pHome == null) continue
      assert.ok(Number.isFinite(r.pHome) && r.pHome >= 0 && r.pHome <= 1, `pHome ${r.pHome} (${g.id}, cfg=${JSON.stringify(cfg)})`)
    }
  }
})

test('LEAKAGE: Mutation eines späteren Spiels ändert frühe Prognose NICHT (auch mit Recalibration)', () => {
  const ds = currentDataset()
  const early = ds.games[3]
  const lateIdx = Math.floor(ds.games.length * 0.7)
  const late = ds.games[lateIdx]
  assert.ok(late.dt > early.dt)

  for (const cfg of [{}, { recal: { lambda: 0.7, minN: 40 } }]) {
    const baseEarly = runVariant(ds, cfg).get(early.id)
    const mutGames = ds.games.map((g) => ({ ...g }))
    mutGames[lateIdx] = { ...mutGames[lateIdx], homeGoals: mutGames[lateIdx].awayGoals + 4, awayGoals: 0, decision: 'REG', sogAllowedHome: mutGames[lateIdx].sogAllowedHome + 20, sogAllowedAway: 0 }
    const mutDs = { ...ds, games: mutGames, gamesBySeason: [mutGames] }
    const mutEarly = runVariant(mutDs, cfg).get(early.id)
    assert.deepEqual(mutEarly, baseEarly, `LEAKAGE mit cfg=${JSON.stringify(cfg)}`)
  }
})

test('Recalibration greift erst ab Mindest-n (davor identisch zur Baseline)', () => {
  const ds = currentDataset()
  const base = runVariant(ds, {})
  const recal = runVariant(ds, { recal: { lambda: 1, minN: 1000 } }) // nie erreicht
  for (const g of ds.games) assert.deepEqual(recal.get(g.id).pHome, base.get(g.id).pHome, `${g.id}`)
})
