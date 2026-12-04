// ---------------------------------------------------------------------------
// Bug-Hunt Phase A2 - Daten-Konsistenz (READ-ONLY).
// Rechnet Tabelle/Summen unabhängig neu und vergleicht mit der produktiven
// Logik (src/stats.js). Rührt db.json NICHT an.
//
// Aufruf: node scripts/bug-hunt/dataConsistency.js
// ---------------------------------------------------------------------------
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { computeStandings, isFinalGame, computePlayerStats } from '../../src/stats.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const db = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'server', 'data', 'db.json'), 'utf8'))
const { teams, games, players } = db
const finals = games.filter(isFinalGame)
const findings = []
const ok = []
const add = (sev, msg) => findings.push(`[${sev}] ${msg}`)

// --- 1. Duplikate / Status-Integrität ---
const idCounts = {}
for (const g of games) idCounts[g.id] = (idCounts[g.id] || 0) + 1
const dupes = Object.entries(idCounts).filter(([, c]) => c > 1)
if (dupes.length) add('BUG', `Doppelte Game-IDs: ${dupes.map(([id, c]) => `${id}×${c}`).join(', ')}`)
else ok.push('Keine doppelten Game-IDs')

const finalNoResult = games.filter((g) => (g.status === 'final') && (g.homeGoals == null || g.awayGoals == null || !g.decision))
if (finalNoResult.length) add('BUG', `final ohne vollständiges Resultat: ${finalNoResult.length} (${finalNoResult.slice(0, 3).map((g) => g.id).join(', ')})`)
else ok.push('Kein final-Spiel ohne Resultat')

const today = new Date().toISOString().slice(0, 10)
const scheduledPast = games.filter((g) => g.status === 'scheduled' && g.date && g.date < today)
if (scheduledPast.length) add('CHECK', `scheduled in der Vergangenheit (< ${today}): ${scheduledPast.length} (${scheduledPast.slice(0, 5).map((g) => g.id + '@' + g.date).join(', ')})`)
else ok.push('Keine scheduled-Spiele in der Vergangenheit')

// doppelte externalId / sihfGameId
for (const key of ['externalId', 'sihfGameId']) {
  const c = {}
  for (const g of games) if (g[key] != null) c[g[key]] = (c[g[key]] || 0) + 1
  const d2 = Object.entries(c).filter(([, n]) => n > 1)
  if (d2.length) add('BUG', `Doppelte ${key}: ${d2.slice(0, 5).map(([k, n]) => `${k}×${n}`).join(', ')}`)
  else ok.push(`Keine doppelten ${key}`)
}

// --- 2. Tabelle: Punkte/Spiele pro Team ---
const standings = computeStandings(teams, finals)
// unabhängige Neuberechnung
const indep = {}
for (const t of teams) indep[t.id] = { gp: 0, w: 0, otw: 0, otl: 0, l: 0, gf: 0, ga: 0, pts: 0 }
for (const g of finals) {
  const h = indep[g.homeTeamId], a = indep[g.awayTeamId]
  if (!h || !a) { add('BUG', `Spiel ${g.id} referenziert unbekanntes Team`); continue }
  h.gp++; a.gp++; h.gf += g.homeGoals; h.ga += g.awayGoals; a.gf += g.awayGoals; a.ga += g.homeGoals
  const homeWon = g.homeGoals > g.awayGoals
  if (g.decision === 'REG') { if (homeWon) { h.w++; h.pts += 3; a.l++ } else { a.w++; a.pts += 3; h.l++ } }
  else { // OT/SO: Sieger 2, Verlierer 1
    if (homeWon) { h.otw++; h.pts += 2; a.otl++; a.pts += 1 } else { a.otw++; a.pts += 2; h.otl++; h.pts += 1 }
  }
}
let tableMismatch = 0
for (const row of standings) {
  const i = indep[row.team.id]
  if (!i) continue
  if (row.pts !== i.pts || row.gp !== i.gp || (row.gf - row.ga) !== (i.gf - i.ga)) {
    tableMismatch++
    add('BUG', `Tabelle ${row.team.id}: computeStandings pts=${row.pts} gp=${row.gp} diff=${row.gf - row.ga} vs unabhängig pts=${i.pts} gp=${i.gp} diff=${i.gf - i.ga}`)
  }
}
if (!tableMismatch) ok.push(`Tabelle stimmt mit unabhängiger Neuberechnung überein (${standings.length} Teams)`)

// Heim-n + Auswärts-n = Spiele pro Team
for (const t of teams) {
  const homeN = finals.filter((g) => g.homeTeamId === t.id).length
  const awayN = finals.filter((g) => g.awayTeamId === t.id).length
  const i = indep[t.id]
  if (homeN + awayN !== i.gp) add('BUG', `${t.id}: Heim(${homeN})+Auswärts(${awayN}) ≠ gp(${i.gp})`)
}
ok.push('Heim-n + Auswärts-n = Spiele pro Team geprüft')

// --- 3. Spieler-Tore pro Team = Teamtore ---
for (const t of teams) {
  let teamGoalsFromGames = 0
  let playerGoals = 0
  const goalieIds = new Set(players.filter((p) => p.teamId === t.id && p.position === 'G').map((p) => p.id))
  const teamPlayerIds = new Set(players.filter((p) => p.teamId === t.id).map((p) => p.id))
  for (const g of finals) {
    const isHome = g.homeTeamId === t.id, isAway = g.awayTeamId === t.id
    if (!isHome && !isAway) continue
    teamGoalsFromGames += isHome ? g.homeGoals : g.awayGoals
    for (const s of g.playerStats || []) {
      if (teamPlayerIds.has(s.playerId)) playerGoals += (Number(s.goals) || 0)
    }
    // Torhüter saves+GA = SOG gegen dieses Team (in diesem Spiel)
    let saPlus = 0
    for (const s of g.playerStats || []) if (goalieIds.has(s.playerId)) saPlus += (Number(s.saves) || 0) + (Number(s.goalsAgainst) || 0)
    void saPlus
  }
  if (playerGoals !== teamGoalsFromGames) {
    add('CHECK', `${t.id}: Σ Spieler-Tore (${playerGoals}) ≠ Σ Teamtore (${teamGoalsFromGames}) [Δ ${playerGoals - teamGoalsFromGames}]`)
  }
}
ok.push('Spieler-Tore vs Teamtore geprüft')

// Torhüter saves+GA konsistent mit sihfTeamStats SOG (wenn vorhanden)
let goalieSogChecked = 0, goalieSogMismatch = 0
for (const g of finals) {
  const ts = g.sihfTeamStats && g.sihfTeamStats['SOG Total']
  if (!ts) continue
  const homeGoalies = new Set(players.filter((p) => p.teamId === g.homeTeamId && p.position === 'G').map((p) => p.id))
  const awayGoalies = new Set(players.filter((p) => p.teamId === g.awayTeamId && p.position === 'G').map((p) => p.id))
  let hAllowed = 0, aAllowed = 0
  for (const s of g.playerStats || []) {
    if (homeGoalies.has(s.playerId)) hAllowed += (Number(s.saves) || 0) + (Number(s.goalsAgainst) || 0)
    if (awayGoalies.has(s.playerId)) aAllowed += (Number(s.saves) || 0) + (Number(s.goalsAgainst) || 0)
  }
  // home goalies' shots-against sollte = away team's SOG Total sein
  goalieSogChecked++
  if (hAllowed > 0 && Math.abs(hAllowed - Number(ts.away)) > 3) goalieSogMismatch++
}
if (goalieSogMismatch > goalieSogChecked * 0.2) add('CHECK', `Torhüter-SOG-gegen weicht in ${goalieSogMismatch}/${goalieSogChecked} Spielen >3 von sihfTeamStats ab`)
else ok.push(`Torhüter saves+GA ≈ SOG gegen (${goalieSogChecked - goalieSogMismatch}/${goalieSogChecked} konsistent)`)

// --- 4. Topscorer: Punkte = Tore + Assists ---
const pstats = computePlayerStats(players, finals)
let pointMismatch = 0
for (const p of pstats) {
  if (p.points != null && p.goals != null && p.assists != null && p.points !== p.goals + p.assists) {
    pointMismatch++
    if (pointMismatch <= 5) add('BUG', `Spieler ${p.id || p.name}: points(${p.points}) ≠ goals(${p.goals})+assists(${p.assists})`)
  }
}
if (!pointMismatch) ok.push(`Topscorer: Punkte = Tore+Assists für alle ${pstats.length} Spieler`)
// Sortierung absteigend nach Punkten
const topSorted = [...pstats].sort((a, b) => (b.points || 0) - (a.points || 0))
const top10 = topSorted.slice(0, 10).map((p) => `${p.name || p.id}:${p.points}`)

// --- Report ---
console.log('=== A2 DATEN-KONSISTENZ ===')
console.log(`finals=${finals.length} teams=${teams.length} players=${players.length}`)
console.log('\n--- OK ---'); ok.forEach((o) => console.log('  ✓', o))
console.log('\n--- FUNDE ---')
if (!findings.length) console.log('  (keine)')
else findings.forEach((f) => console.log('  ' + f))
console.log('\nTop-10 (Punkte):', top10.join(', '))
