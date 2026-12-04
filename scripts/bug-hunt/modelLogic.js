// ---------------------------------------------------------------------------
// Bug-Hunt Phase A3 - Modell- & Simulations-Logik (READ-ONLY).
// Prüft format-unabhängige Invarianten der Playoff-Odds (projectionSnapshot)
// und die ELO-Nullsummen-/Drift-Eigenschaft. Rührt db.json NICHT an.
//
// Aufruf: node scripts/bug-hunt/modelLogic.js
// ---------------------------------------------------------------------------
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { computeElo, ELO_CONFIG } from '../../src/elo.js'
import { isFinalGame } from '../../src/stats.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const db = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'server', 'data', 'db.json'), 'utf8'))
const findings = []
const ok = []
const add = (sev, m) => findings.push(`[${sev}] ${m}`)
const approx = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps

// === Playoff-Odds =========================================================
const snap = db.projectionSnapshot
if (!snap || !snap.rows) {
  add('CHECK', 'Kein projectionSnapshot vorhanden')
} else {
  const { rows, runs } = snap
  const ranks = Object.keys(rows[0].rankDistribution).map(Number).sort((a, b) => a - b)
  // 1. pro Team: rankDistribution summiert auf runs
  for (const r of rows) {
    const sum = Object.values(r.rankDistribution).reduce((a, b) => a + b, 0)
    if (sum !== runs) add('BUG', `${r.teamId}: Σ rankDistribution=${sum} ≠ runs=${runs}`)
  }
  // 2. pro Rang: Σ über Teams == runs (jeder Sim-Lauf vergibt jeden Rang genau einmal)
  for (const rank of ranks) {
    const s = rows.reduce((a, r) => a + (r.rankDistribution[rank] || 0), 0)
    if (s !== runs) add('BUG', `Rang ${rank}: Σ über Teams=${s} ≠ runs=${runs}`)
  }
  // 3. alle Wahrscheinlichkeiten in [0,1]
  const pFields = ['pChampion', 'pTop6', 'pPlayoffs', 'pPlayIn', 'pPlayout1314', 'pLigaQualifikation']
  for (const r of rows) for (const f of pFields) {
    if (r[f] < -1e-9 || r[f] > 1 + 1e-9) add('BUG', `${r.teamId}.${f}=${r[f]} ausserhalb [0,1]`)
  }
  // 4. Σ pChampion über Teams == 1 (genau ein Meister pro Lauf)
  const champSum = rows.reduce((a, r) => a + r.pChampion, 0)
  if (!approx(champSum, 1, 2e-3)) add('BUG', `Σ pChampion=${champSum.toFixed(4)} ≠ 1`)
  else ok.push(`Σ pChampion = ${champSum.toFixed(4)} ≈ 1`)
  // 5. Σ pTop6 == 6 und pTop6 konsistent mit rankDistribution[1..6]
  const top6Sum = rows.reduce((a, r) => a + r.pTop6, 0)
  if (!approx(top6Sum, 6, 2e-3)) add('BUG', `Σ pTop6=${top6Sum.toFixed(4)} ≠ 6`)
  else ok.push(`Σ pTop6 = ${top6Sum.toFixed(4)} ≈ 6`)
  let top6mismatch = 0
  for (const r of rows) {
    const derived = [1, 2, 3, 4, 5, 6].reduce((a, k) => a + (r.rankDistribution[k] || 0), 0) / runs
    if (!approx(derived, r.pTop6, 2e-3)) { top6mismatch++; if (top6mismatch <= 3) add('BUG', `${r.teamId}: pTop6=${r.pTop6} ≠ rankDist[1..6]/runs=${derived.toFixed(4)}`) }
  }
  if (!top6mismatch) ok.push('pTop6 stimmt mit rankDistribution[1..6] überein')
  // 6. avgRank == Σ r*rankDist[r]/runs
  let avgRankMismatch = 0
  for (const r of rows) {
    const d = ranks.reduce((a, k) => a + k * (r.rankDistribution[k] || 0), 0) / runs
    if (!approx(d, r.avgRank, 5e-3)) { avgRankMismatch++; if (avgRankMismatch <= 3) add('CHECK', `${r.teamId}: avgRank=${r.avgRank} ≠ berechnet ${d.toFixed(4)}`) }
  }
  if (!avgRankMismatch) ok.push('avgRank stimmt mit rankDistribution überein')
  // 7. mathematisch fixe Teams: pTop6 ∈ {0,1} exakt wenn rankDist nur in/ausserhalb 1..6
  for (const r of rows) {
    const inTop6 = [1, 2, 3, 4, 5, 6].reduce((a, k) => a + (r.rankDistribution[k] || 0), 0)
    if ((inTop6 === runs && r.pTop6 !== 1) || (inTop6 === 0 && r.pTop6 !== 0)) add('BUG', `${r.teamId}: fix, aber pTop6=${r.pTop6}`)
  }
  ok.push(`Playoff-Odds Invarianten geprüft (${rows.length} Teams, runs=${runs}, Ränge ${ranks[0]}–${ranks[ranks.length - 1]})`)
}

// === ELO Nullsumme / Drift ================================================
const finals = db.games.filter(isFinalGame)
const settings = db.settings || {}
const { ratings } = computeElo(db.teams, finals, settings) // { ratings: {teamId: number}, history, ranking }
const ratingVals = Object.values(ratings)
const startRating = ELO_CONFIG.eloStart ?? 1500
const totalStart = db.teams.length * startRating
const totalNow = ratingVals.reduce((a, b) => a + (Number(b) || 0), 0)
const drift = totalNow - totalStart
const driftPerTeam = drift / db.teams.length
console.log('=== A3 MODELL-LOGIK ===')
console.log(`ELO: Teams=${db.teams.length} startRating=${startRating} ΣstartRating=${totalStart} Σaktuell=${totalNow.toFixed(1)} Drift=${drift.toFixed(2)} (${driftPerTeam.toFixed(3)}/Team)`)
if (Math.abs(driftPerTeam) > 5) add('CHECK', `ELO-Gesamtsumme driftet ${driftPerTeam.toFixed(2)}/Team vom Startwert weg (asymmetrisches K oder Regression?)`)
else ok.push(`ELO-Drift gering (${driftPerTeam.toFixed(3)}/Team) – näherungsweise nullsummig`)

console.log('\n--- OK ---'); ok.forEach((o) => console.log('  ✓', o))
console.log('\n--- FUNDE ---')
if (!findings.length) console.log('  (keine)')
else findings.forEach((f) => console.log('  ' + f))
