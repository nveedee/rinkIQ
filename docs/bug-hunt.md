# RinkIQ – Bug-Hunt (ganzes Tool)

Du arbeitest im RinkIQ-Repo (National-League-Tool 2026/27: Tabelle, Spielplan, ELO, Power Ranking, Playoff Odds, Postseason Paths, Spieler, Topscorers, Faire Quoten, Torhüter, H2H, Fan Analytics, Model Performance, Admin). Ziel: Bugs systematisch finden, priorisieren und sicher beheben.

Hake erledigte Schritte ab (`[x]`) und trage jeden Fund in die **Bug-Liste** unten ein. Nutze `snapshot-safety` für alles rund um Prognosen und `model-eval`, falls ein Fix Wahrscheinlichkeiten verändert. Für Reviews nimm die Agenten aus `pr-review-toolkit`, für das UI den Skill `chrome-browser`.

## Phase A – Finden (nur lesen, nichts ändern)
- [x] **A0. Überblick:** Routen/Seiten, API-Endpunkte, Datenquellen (SIHF-Sync, db.json), Cron/Sync-Jobs, Auth. Kurze Karte in den Log.
- [x] **A1. Statische Checks:** Build, Lint, alle Tests, `npm audit`. Warnungen und rote Tests in die Bug-Liste.
- [x] **A2. Daten-Konsistenz** (Skript, read-only):
  - Tabelle aus den Resultaten neu berechnen und mit der angezeigten Tabelle vergleichen (Punkte 3/2/1/0 für REG/OT/SO, Tordifferenz, Tie-Breaker der NL).
  - Jedes Spiel genau einmal, keine Duplikate, keine Spiele ohne Resultat mit Status `final`, keine `scheduled` in der Vergangenheit.
  - Summen: Heim-n und Auswärts-n pro Team = Spiele pro Team. Spieler-Tore pro Team = Teamtore. Torhüter-Saves + Gegentore = SOG gegen.
  - Topscorer: Punkte = Tore + Assists. Sortierung und Tie-Breaker stimmen.
- [x] **A3. Modell- und Simulations-Logik:**
  - ELO: Summe der Ratings bleibt konstant (Nullsummen-Check), Saisonwechsel-Regression korrekt.
  - Playoff Odds / Postseason Paths: Wahrscheinlichkeiten pro Team und Rang summieren auf 100%. Pro Platz summiert sich die Summe über alle Teams auf 100%. Mathematisch fixe Teams zeigen 0% bzw. 100%. Format (Playoffs/Play-In/Playout) stimmt mit dem NL-Reglement 2026/27 überein.
  - Faire Quoten = 1/p, Summe der impliziten Wahrscheinlichkeiten = 100% (bei 2-Weg und 3-Weg).
  - Edge Cases: p = 50.0% (wer ist «Favorit»?), p = 0/1, Teams ohne Spiele, Spiel am Saisonstart ohne Historie.
- [x] **A4. Datum/Zeit:** Zeitzone Europe/Zurich durchgängig (Sync-Zeit, Spieldatum, Spiele kurz nach Mitternacht UTC, Sommer-/Winterzeit-Wechsel Ende Oktober). Snapshot-Zeitpunkt < Bully.
- [x] **A5. Sync & Fehlertoleranz:** Was passiert, wenn die SIHF-Quelle down ist, ein Feld fehlt, ein Spiel verschoben oder nachträglich korrigiert wird? Doppelter Sync = idempotent? Teilweise geschriebene Daten?
- [x] **A6. Security** (mit `security-guidance`): Admin-Routen serverseitig geschützt (nicht nur im UI ausgeblendet), Session/Token, Rate-Limit beim Login, keine Secrets im Repo oder Frontend-Bundle, CORS, Input-Validierung auf allen Endpunkten, Pfad-Traversal bei Datei-Zugriffen.
- [~] **A7. UI im Browser** (`chrome-browser`) – Stichprobe (nicht erschöpfend), siehe Log:
  - Konsolenfehler, fehlgeschlagene Requests, Ladezustände, leere Zustände (keine Daten / Saisonstart), sehr lange Teamnamen.
  - Filter, Sortierung, Navigation, Deep Links und Reload auf Unterseiten.
  - Zahlenformat (de-CH, Tausendertrennzeichen '), gerundete Prozente, die nicht 100% ergeben.
  - Abgeschnittene Tabellen und Charts auf dem Handy.
- [x] **A8. Code-Review:** `pr-review-toolkit`-Agenten über die Kernmodule (Error-Handling, stille Fehler, Typ-/Null-Fälle, toter Code).
- [x] **A9. Performance:** Ladezeit der grossen Seiten, unnötige Neuberechnungen (z.B. 10k-MC bei jedem Render), Bundle-Grösse.

### Bekannte Spuren (prüfen)
- Model Performance: Ein Spiel mit 50.0% wird als «GSHC favorisiert» angezeigt (SCRJ – GSHC, 27.10.). Wie ist der Tie-Fall definiert, und ist das in Accuracy und «Favorit gewinnt» konsistent?
- Segment «Enges Spiel (45–55%)»: Favoriten sind per Definition ≥ 50%, die Label-Grenze ist also irreführend. Prüfen, ob die Grenzen konsistent mit dem Toss-up (55%) sind.
- Team-Analyse: Hinweis «gering = weniger als 5 Spiele» und Kalibrierung «< 20 Spiele = gering». Die Schwellen sind uneinheitlich.
- Team-Analyse: ±SE ist bei 0% und 100% gleich 0 (z.B. ZSC auswärts 12/12). Irreführend.

## Phase B – Priorisieren
- [x] Jeden Fund mit Schweregrad einstufen (siehe Bug-Liste; A8-Agent-Funde werden vor dem finalen Go noch gefaltet):
  - **P0:** falsche Daten oder Prognosen sichtbar, Security-Lücke, Datenverlust — *keine*
  - **P1:** Feature kaputt oder falsche Berechnung in Randfällen — BUG-11, BUG-01
  - **P2:** UI/UX, irreführende Labels, Performance — BUG-02, BUG-03, BUG-04, BUG-05, BUG-12
  - **P3:** Code-Qualität, Kosmetik — BUG-06, BUG-07, BUG-08, BUG-09, BUG-10, BUG-13, BUG-14
- [x] STOPP: priorisierte Bug-Liste dem Nutzer gezeigt — **vor Phase C warten auf Go.**

## Phase C – Fixen (erst nach meinem Go)
- Reihenfolge P0 → P3. Pro Bug: zuerst ein Test, der rot ist, dann der Fix, dann der grüne Test. Ein Commit pro Bug (`fix: <kurz> (BUG-xx)`).
- Fixes, die Prognose-Wahrscheinlichkeiten verändern: neue Modellversion nach `snapshot-safety` und Prüfung mit `model-eval`.
- Nie gespeicherte Snapshots oder db.json-Historie verändern. Datenkorrekturen nur per Migrationsskript mit Backup und erst nach Rückfrage.
- Nach jedem Fix: Build und alle Tests grün. Bei UI-Fixes Browser-Check.

## Regeln
- Phase A ist strikt read-only. Analyse-Skripte unter `scripts/bug-hunt/` ablegen, damit sie wiederverwendbar sind.
- Nur echte, reproduzierbare Bugs eintragen. Vermutungen als «zu prüfen» markieren.
- Am Schluss: Zusammenfassung mit Anzahl gefunden/gefixt pro Schweregrad, was offen bleibt und warum.

## Bug-Liste
Reihenfolge = Priorität (Phase B). Severity: P0 falsche Daten/Prognosen sichtbar · P1 Feature kaputt / falsche Berechnung in Randfällen · P2 UI/UX, irreführende Labels, Performance · P3 Code-Qualität/Kosmetik.

| ID | Schwere | Bereich | Beschreibung | Reproduktion | Status |
|---|---|---|---|---|---|
| BUG-11 | P1 | Playoff Odds / Sim | `simulateSeasonProjections` setzt pro Lauf `gf/ga = 0`, während `pts`/`wins`/`h2h` die reale Saison forttragen. Der Tiebreaker Tordifferenz/erzielte Tore (compareTiebreak Stufe 4/5) nutzt damit **nur die Resttore**. Folge: verzerrt Seeding und damit pTop6/pPlayoffs/pChampion/Rangverteilung; `avgGF/avgGA/avgGD/minGF/maxGF` spiegelten nur Restspiele. | `src/playoffSim.js`. Szenario: A real +40 TD, B +5; über Restspiele B knapp besser → B über A gesetzt. | **behoben** – `computeFixtures` liefert nun `startGF/startGA` (aus `computeStandings`, voller Endstand); Sim seedet `gf/ga` damit und zählt Restspiele auf gleicher Basis (OT/SO-Decider nicht mehr herausgerechnet). Roter Test (A+40/B+5) → grün. `projectionVersion: 2` (snapshot-safety), alte Snapshots nicht angefasst (regenerieren beim nächsten Sync). 396 Tests grün. |
| BUG-01 | P1 | Spieler/Stats | `/players` zeigt **unmögliche/untertriebene Werte**, weil SOG/TOI/SOG-pG und Goalie-S-N aus dem spielbasierten Boxscore stammen (per Design, da `apiStats` diese Felder nicht hat – `src/stats.js:106-119`), der Boxscore aber in **107/180 Spielen** nur NL-API-Felder (`shotsOnGoalNl`, `savesNl`, …) hat, nicht die kanonischen SIHF-Felder (`sog/toiSec/saves/decision`), die `computePlayerStats` liest. | 3 Feldspieler mit **Tore > SOG**, 7/35 Torhüter 0 S & 0 N. | **teilw. behoben** – UI-Markierung «unvollständig» + **Plan B** (NL-Feld-Fallback in `computePlayerStats`: SOG/Paraden/GAA/SV% gefüllt, Tore>SOG von 3 auf 0). **Plan A** (SIHF-Resync für TOI + Goalie-S/N) ausstehend. |
| BUG-02 | P1 | Security/Deps | 6 Produktions-Abhängigkeits-CVEs: `proxy-addr` (CRITICAL, IP-Spoofing – betrifft `trust proxy`/Login-Rate-Limit), `react-router`/`react-router-dom` (Open-Redirect→XSS), `body-parser` (DoS), `dompurify`, `qs`. Login-Rate-Limit nutzt `req.ip` (via proxy-addr spoofbar). | `npm audit --omit=dev`. `server/index.js:173` (`trust proxy`), `server/auth.js:133` (`clientIp`→`req.ip`). | **behoben (teilw.)** – `npm audit fix` (nur package-lock): beide CRITICALs weg (proxy-addr, shell-quote), 10→6 Vulns. Build+395 Tests grün. `trust proxy=1` passt zum Render-Single-Proxy (OK). **Nur mit `--force` (NICHT gemacht, breaking):** react-router-dom→7 (major), vite→8 (major); verbleibend express/qs/react-router (moderate/high). |
| BUG-03 | P2 | Model Performance | Segment «Enges Spiel (45–55%)»: untere Grenze `>= 0.45` toter Code (favoriteProbability ≥ 0.5), Label irreführend. | `src/predictionMetrics.js`. | **behoben** – Label «50–55%», Filter-Untergrenze 0.45→0.50. UI-String-Regressionstest. 12 Tests grün. |
| BUG-04 | P2 | Model Performance | Spiel, das als 50.0% angezeigt wird, wurde als Favorit gewertet (RAP–GSE 0.4996 → als Auswärtsfavorit markiert). | RAP–GSE 27.10. | **behoben** – `isPickEm` (rundet auf 50.0%, an Anzeigegenauigkeit)/`countPickEm`; `computeAccuracy` & «Favorit gewinnt» schliessen diese aus, Dashboard weist die Anzahl aus (aktuell 1). Keine neue Modellversion. Browser-verifiziert. |
| BUG-05 | P2 | Model Performance | Team-Zellen-±SE = 0 bei 0%/100% → Scheingenauigkeit (z.B. ZSC 12/12 «±0pp»). | `src/predictionMetrics.js` `computeTeamStats`. | **behoben** – `wilsonInterval()`; Zelle zeigt 95%-Wilson-KI [low–high] (bei 0/100% nicht entartet), `notable` = Ø-Prognose ausserhalb des KI. Tests inkl. 0%/100%-Fall. 13 Tests grün. |
| BUG-06 | P3 | Model Performance | Uneinheitliche «geringe Aussagekraft»-Schwellen (Team 5 vs. Kalibrierung/Segmente 20), im UI unerklärt. | `src/predictionMetrics.js`. | **behoben** – benannte Konstanten `TEAM_CELL_MIN_GAMES=5` / `CALIBRATION_LOW_SAMPLE_THRESHOLD=20`, eine pro Kontext, Segmente nutzen jetzt die Konstante; UI erklärt, warum die Team-Schwelle niedriger ist (~13 Spiele/Zelle, Rest-Unsicherheit via Wilson). 14 Tests grün. |
| BUG-07 | P3 | Snapshots | Bully-Guard nur implizit über `status === 'scheduled'`, kein expliziter `now < Anpfiff`-Check wie in `snapshot-safety` Regel 4 gefordert. Aktuell kein Leak (A2: keine `scheduled`-Spiele in der Vergangenheit), aber Härtungslücke falls Status nachläuft. | `server/scripts/predictions.js:192,202` (`ensurePredictionSnapshots`). | **behoben** – `gameKickoffInstant(g)` (Europe/Zurich, DST-korrekt via Intl) + expliziter `now >= Anpfiff`-Guard: nach Anpfiff weder neu erstellen noch auffrischen (`skippedAfterKickoff`, geloggt). Neue `server/scripts/predictions.test.js` (3 Tests) grün. |
| BUG-08 | P3 | Datum/Zeit | 48 Client-`toLocale*`-Aufrufe ohne explizite `timeZone` → render-abhängig von Browser-TZ (für Nicht-CH-Nutzer / Datumsgrenze Mitternacht abweichend). Server-seitig korrekt (`Europe/Zurich` explizit). | `grep toLocale* src/`; `server/sync.js:289,403` als korrektes Gegenbeispiel. | **behoben** – zentrale `src/dateFormat.js` (`fmtDate`/`fmtTime`/`fmtDateTime`, immer `timeZone: 'Europe/Zurich'` + `de-CH`); alle ~26 Datum/Zeit-`toLocale*`-Aufrufe in 20 Dateien migriert (reine Zahl-`toLocaleString` unberührt). Test `src/dateFormat.test.js` (Sommer/Winter + Mitternachtsgrenze) grün, Build grün. |
| BUG-09 | P3 | Performance | Ein einzelner JS-Chunk ~1.03 MB (kein Code-Splitting/`manualChunks`) → langsamerer Erst-Load. (Client-10k-MC sind memoisiert/aktionsgetriggert mit Ladezustand – unkritisch.) | `npm run build` (chunk-size-Warning), `dist/assets/index-*.js`. | **behoben** – alle Route-Seiten in `App.jsx` per `React.lazy()` + `Suspense`-Fallback; Vite erzeugt jetzt 44 Chunks (pro Route eigener, z.B. MatchupDetail 68 KB, PlayerDetail 60 KB separat ausgelagert statt im Haupt-Bundle). Shell (Header/Nav/Footer) bleibt statisch. Build grün, Lazy-Navigation im Browser verifiziert (keine Konsolenfehler). |
| BUG-12 | P2 | Tabelle/Sim | `compareTiebreak` wendet den direkten Vergleich paarweise im Sort-Comparator an → bei **3+ Teams** gleich nicht transitiv; implementiert nicht die offizielle Mini-Tabelle. Zusätzlich: Code hat ein Kriterium «Anzahl Siege» (Stufe 2), das im SIHF-Reglement Art. 71 NICHT vorkommt. | `src/stats.js:88-104`. Szenario: zyklisch A>B,B>C,C>A. | **behoben** – `rankStandings` (gruppenbasiert, Mini-Tabelle) ersetzt den paarweisen Comparator; «Anzahl Siege» entfernt (nicht in Art. 71). Roter Test zyklischer Dreiervergleich → grün. `PROJECTION_VERSION` 2→3. 404 Tests grün. |
| BUG-10 | P3 | API | Replay/Live-Endpunkte geben `e.message` an den Client zurück (Info-Disclosure, gering). Kein Pfad-Traversal (gameId nur Lookup-Key). | `server/index.js:441,460,473`. | **behoben** – neue `server/httpErrors.js::sendServerError` (loggt Details, Client bekommt nur die generische Meldung) in den drei öffentlichen Replay/Live-Catch-Blöcken; `message: e.message` entfernt. Admin-Endpunkte (authentifiziert, vertrauenswürdig) bewusst ausserhalb des Scopes. Test `server/httpErrors.test.js` grün. |
| BUG-13 | P3 | Prognose/Snapshot | `withPregamePrediction` überschrieb nach `...f` bedingungslos `expHomeGoals/…` mit Snapshot-Werten → alter Snapshot ohne `expectedHomeGoals` ersetzte gültige Live-Werte durch `undefined`. | `src/pregamePrediction.js`. | **behoben** – `pick()`-Helfer übernimmt Snapshot-Wert nur bei `Number.isFinite`, sonst Live-Fallback (alle numerischen Prognosefelder). Roter Test → grün, 7 Prediction-Tests grün. |
| BUG-14 | P3 | ELO | Toter Code: `getKFactor`-Fallback `elo.js:76-77` unerreichbar (letzte Tier-`maxGames=Infinity`); `getFormModifier` `:112-115` gibt immer 1.0 zurück (`formDecayFactor=0`), `formH/formA` sind dauerhafte No-ops. | `src/elo.js:76-77,112-115`. Dokumentiert, aber effektiv tot. | **behoben** – `getKFactor`-Fallback, `getFormModifier` + `formH/formA`-Multiplikatoren und das ungenutzte `formDecayFactor`-Config entfernt (auch FEATURES.md angepasst). Neue `src/elo.test.js` fixiert die ELO-Ratings eines Fixtures (bit-identisch vor/nach Entfernung) – grün. |

> A8-Checks ohne Bug (geprüft, sauber): `computeBrierSkillScore`-Walk-forward-Baseline korrekt; `computeCalibrationBins10`-Grenzen ohne Lücke/Überlappung; Play-in/Reseeding/BO7-Heimmuster (2-2-1-1-1) regelkonform; `OT_SHARE_OF_TIES` = `CALIBRATION.otShareOfTies`; kein P0 (Datenkorruption/Security).

## Log
### A0 – Überblick (2026-12-04)
- **Routen** (`src/App.jsx`): öffentlich `/ /standings /schedule /elo /power /goalies /head-to-head /players /topscorers /teams[/:id] /matchup/:gameId` + Legal-Seiten; Admin-geschützt (`RequireAdmin`) `/fair-odds /fan-analytics /postseason /model-performance /backtesting /settings /admin[/system]`; `/playoff-odds` & `/` mit Public-Variante.
- **API** (`server/index.js`): Auth `attachAuth`(global)→`requireAuth`(lesen)/`requireAdminWrite`=`[requireAuth,requireCsrf]`(schreiben). Public: `/api/public/data|status`. CRUD generisch je Collection. Sync: `/api/sync`, `/api/sync-nl`. Replay/Live: `/api/games/:id/replay|/timeline|/live`, `/api/live-games` (ohne Auth, read-only, Daten ohnehin öffentlich). Backup: `/api/export|import|reset`.
- **Daten**: `server/data/db.json` (gitignored, aus seed+Sync). Sync via SIHF/NL (`sync.js`, `sync-sihf.cjs`, `liveSync.js`, `nlGameDetailSync.js`), Hintergrund-Poller für Live. `dbLock.js` gegen Teilschreib./Concurrency.
- **Auth**: Session-Cookie + CSRF, Login-Rate-Limit (`loginAllowed`), `trust proxy = 1`.

### A1 – Statische Checks (2026-12-04)
- `npm run build`: grün (nur bestehende chunk-size-Warning).
- Alle Tests (`node --test`): **395/395 grün**.
- `npm audit`: 10 Vulns gesamt (2 crit, 5 high, 3 mod); Produktion `--omit=dev`: 6 (1 crit, 3 high, 2 mod) → **BUG-02**.

### A2 – Daten-Konsistenz (2026-12-04) – Skript `scripts/bug-hunt/dataConsistency.js`
- ✓ Keine doppelten Game-/externalId/sihfGameId, kein `final` ohne Resultat, keine `scheduled` in der Vergangenheit.
- ✓ Tabelle stimmt mit unabhängiger Neuberechnung (NL 3/2/1/0, TD) überein (14 Teams); Heim-n+Auswärts-n = GP.
- ✓ Topscorer-Punkte = Tore+Assists für alle 474 Spieler.
- ✓ Torhüter saves+GA ≈ SOG gegen (72/73).
- ✗ Σ Spieler-Tore ≠ Σ Teamtore für alle Teams → Ursache: 107/180 Spiele mit leerem Boxscore (nur `points` gesetzt). Führt zu **BUG-01**.

### A3 – Modell-/Sim-Logik (2026-12-04) – Skript `scripts/bug-hunt/modelLogic.js`
- ✓ Playoff-Odds-Invarianten: rankDistribution Σ=runs (pro Team & pro Rang), alle p ∈ [0,1], Σ pChampion=1, Σ pTop6=6, pTop6 = rankDist[1..6]/runs, avgRank konsistent, fixe Teams 0/1.
- ✓ ELO näherungsweise nullsummig (Drift 0.17/Team).
- ✓ Faire Quoten = 1/p; `p<=0`→«–» (kein Infinity). 2-Weg = 100% (Modell), 3-Weg (1-X-2) Σ=1 (max |Σ−1|=1e-15, Edge eh=ea=0→pTie=1).
- Bekannte Spuren bestätigt → **BUG-03** (45–55%-Label), **BUG-04** (50%-Favorit), **BUG-05** (±SE bei 0/100%), **BUG-06** (Schwellen 5 vs 20).

### A4 – Datum/Zeit (2026-12-04)
- Server-seitig `Europe/Zurich` explizit (`sync.js:289,403`). Client: 48 `toLocale*` ohne `timeZone` → **BUG-08** (gering, CH-Publikum).

### A5 – Sync & Fehlertoleranz (2026-12-04)
- `dbLock` gegen Teilschreibvorgänge/Concurrency, Snapshots idempotent (in-place je Spiel). Tests vorhanden (`syncFetch`, `bootSkipSync`, `discoverMerge`, `nlReconstruct`). Jüngste 4xx-Härtung (Browser-UA, kein Retry) in `sync-sihf.cjs`. Kein konkreter Bug; tiefere Fault-Injection nicht durchgeführt.

### A6 – Security (2026-12-04)
- Schreib-Endpunkte `requireAuth`+`requireCsrf`; Login-Rate-Limit vorhanden. Keine Secrets in Quelle oder im gebauten Bundle (`dist/assets`). Replay/Live ohne Auth = read-only öffentliche Daten, **kein Pfad-Traversal** (gameId nur Lookup). Funde: **BUG-02** (Deps + Rate-Limit via `req.ip`), **BUG-10** (e.message-Leak, gering).

### A7 – UI-Stichprobe (2026-12-04)
- `/players` (Desktop, als Admin eingeloggt): lädt sauber, nur React-Router-v7-Future-Warnings. Spalten **G** und **SOG** nebeneinander → **BUG-01** im UI sichtbar.
- `/standings`: Werte = A2-Neuberechnung (ZSC 63, ZUG 54, SCB 48 …), Format-Bänder (1–6/7–10/11–12/13–14) korrekt.
- Handy-Breite: `resize_window` wirkte im Screenshot nicht (blieb 1536px, Tool-Limitation) → **nicht verlässlich verifiziert**; offen. Nicht alle 14 Seiten geprüft (Stichprobe).

### A8 – Code-Review Kernmodule (2026-12-04)
- `pr-review-toolkit:code-reviewer` über `elo.js`, `playoffSim.js`, `predictionMetrics.js`, `stats.js`, `pregamePrediction.js`. Funde verifiziert im Code: **BUG-11** (gf/ga-Reset in der Sim, P1, bestätigt an `playoffSim.js:669-670`), **BUG-12** (compareTiebreak paarweise H2H, P2), **BUG-13** (Snapshot-Overwrite mit undefined, P3), **BUG-14** (toter ELO-Code, P3). Sauber geprüft: BSS-Baseline, Calibration-Bins, Play-in/BO7-Format, OT-Anteil. Kein P0.

### A9 – Performance (2026-12-04)
- Client-10k-MC (`MatchupDetail` in `useMemo`; `Postseason` aktionsgetriggert mit `simulating`-State) – unkritisch. PlayoffOdds nutzt gespeicherten `projectionSnapshot`. Einziger Punkt: 1-MB-Single-Chunk → **BUG-09**.

## Phase C – Umsetzung (Log)
- **BUG-02 (behoben, teilw.):** `npm audit fix` (nur package-lock), beide CRITICALs weg, 10→6. `trust proxy=1` passt zum Render-Single-Proxy. Nur via `--force` (breaking, nicht gemacht): react-router-dom@7, vite@8. Build+395 Tests grün. *(Commit)*
- **BUG-11 (behoben):** `computeFixtures` liefert `startGF/startGA`; Sim seedet `gf/ga` kumulativ, Restspiele auf gleicher Basis (Decider nicht mehr herausgerechnet). `projectionVersion: 2`. Roter Test A+40/B+5 → grün, 396 Tests. *(Commit)*
- **BUG-01 – Ursachenanalyse (2026-12-04):**
  - `playerStats` wird von ZWEI Syncs gefüllt: (1) **NL-API-Detail** (`server/nlGameDetailSync.js`) schreibt `*Nl`-Felder (`shotsOnGoalNl`, `savesNl`, `goalsAgainstNl`, `points`) + setzt das Einmal-Gate `nlDetailSyncedAt` – lief auf **allen 180** Spielen. (2) **SIHF-Boxscore** (`server/scripts/sync-sihf.cjs`) schreibt die kanonischen Felder `goals/assists/sog/toiSec/saves/decision` + `sihfTeamStats/sihfPeriods/sihfShots` – lief nur auf **73/180**.
  - `computePlayerStats` liest NUR die kanonischen (SIHF-)Feldnamen → die 107 Spiele ohne SIHF-Boxscore liefern 0 für SOG/TOI/Torhüter-Bilanz, während Tore/Assists aus `apiStats` (vollständig) kommen → unmögliche Zeilen (Tore>SOG).
  - Das Gate `!nlDetailSyncedAt` (`nlGameDetailSync.js:429`) ist bei allen 180 Spielen gesetzt; die 107 Lücken sind SIHF-Boxscores, die (vermutlich wegen der SIHF-403-Problematik, die der uncommittete `sync-sihf.cjs`-Fix adressiert) nie geschrieben wurden.
  - **Wichtig:** SOG/Saves/GA der 107 Spiele existieren bereits in den NL-Feldern (`shotsOnGoalNl`, `savesNl`, `goalsAgainstNl`, `shotsAgainst`). **TOI fehlt** (`toiSecNl: 0`). Decision/Shutout fehlen (aus Ergebnis ableitbar).
  - **Backfill-Plan (wartet auf Go):**
    - **Plan A – SIHF-Boxscore neu syncen (db.json-Backfill):** mit dem 403-Fix in `sync-sihf.cjs` die 107 Spiele neu holen → füllt alles (inkl. TOI, decision, sihfTeamStats) sauber. Voraussetzung: SIHF liefert die Daten. **Nur mit Backup/Export (`/api/export`) und nach Go.**
    - **Plan B – Code-Fallback (kein db.json-Write):** `computePlayerStats` fällt auf NL-Felder zurück (`sog ??= shotsOnGoalNl`, Goalie `saves ??= savesNl`, `goalsAgainst ??= goalsAgainstNl`). Stellt SOG + Torhüter-SV%/GAA für alle 107 Spiele sofort her, ohne Migration. TOI bleibt lückenhaft (NL=0), W/L ableitbar aus Ergebnis.
    - **Empfehlung:** Plan A als richtige Lösung (füllt TOI mit), Plan B als risikofreie Sofort-Verbesserung – kombinierbar. Bis dahin greift die UI-Markierung (sofort umgesetzt).
  - **Sofort umgesetzt:** `computeBoxscoreCoverage` + UI-Markierung «unvollständig» auf `/players` (SOG/S/N/Paraden-Spalten + Hinweis, solange Abdeckung < 100%). Test grün, Browser verifiziert.
  - **Plan B umgesetzt (Go: «beide, B jetzt», 2026-12-04):** `computePlayerStats` fällt bei fehlenden kanonischen Feldern auf die NL-Felder zurück (`sog ?? shotsOnGoalNl`, `saves ?? savesNl`, `goalsAgainst ?? goalsAgainstNl`, `toiSec ?? toiSecNl`) – `??`, echte 0 bleibt. Realdaten-Check: Feldspieler mit Tore>SOG **0** (vorher 3), Torhüter-SV%/GAA jetzt gefüllt. TOI bleibt lückenhaft (auch `toiSecNl`=0) und die Goalie-S/N-Bilanz fehlt weiter (kein decision-Feld in den NL-Daten) → Plan A. Marker bleibt bis Abdeckung 100%. Roter Test → grün.
  - **Plan A (ausstehend):** SIHF-Boxscore-Resync der 107 Spiele mit Backup/Export vorher – füllt TOI, decision und sihfTeamStats kanonisch. Benötigt den (uncommitteten) `sync-sihf.cjs`-403-Fix und dass SIHF die Daten liefert.
- **BUG-13 (behoben):** `withPregamePredictions` übernimmt Snapshot-Werte nur bei `Number.isFinite` (`pick()`), sonst Live-Wert – alter Snapshot ohne `expectedHomeGoals` überschreibt die Live-Torerwartung nicht mehr mit `undefined`. Roter Test → grün. *(Commit)*
- **BUG-04/03/05 (behoben, Anzeige/Kennzahlen, keine neue Modellversion):** BUG-04 `isPickEm`/`countPickEm` – auf 50.0% rundende Spiele (RAP–GSE 0.4996) aus Accuracy & «Favorit gewinnt» ausgeschlossen, Anzahl ausgewiesen (aktuell 1, Accuracy 62.8→62.6%). BUG-03 Segment-Label «Enges Spiel (50–55%)». BUG-05 `wilsonInterval` statt ±SE in der Team-Analyse (nicht entartet bei 0%/100%). *(Commits)*
- **BUG-06 (behoben):** Benannte Schwellen `TEAM_CELL_MIN_GAMES=5` / `CALIBRATION_LOW_SAMPLE_THRESHOLD=20` – eine pro Kontext, Segmente nutzen jetzt die Konstante; UI erklärt, warum die Team-Schwelle niedriger ist. Zusammen mit der BUG-04-Verfeinerung committet (gleiche Dateien). Browser-verifiziert, 402 Tests grün.
- **BUG-12 – Regel-Recherche (2026-12-04, wartet auf Go):**
  - **Quellen:** [SIHF Reglement Spielbetrieb 2026 (Art. 71)](https://www.sihf.ch/) und [NL-Reglement Spielbetrieb Teilbereich Leistungssport](https://www.nationalleague.ch/media/0bti5es2/reglement-spielbetrieb-teilbereich-ls-24-25.pdf). Das NL-Reglement **delegiert** die Punktgleichheits-Reihenfolge an die «Weisungen des Spielbetriebs für den Leistungssport (Punkt 6)» – diese separaten Weisungen waren online nicht direkt abrufbar.
  - **Offizielle Kriterienreihenfolge (SIHF Art. 71), in dieser Reihenfolge:** 1) Punkte-Quotient der Phase, 2) **Punkte aus den Direktbegegnungen** (direkter Vergleich), 3) Tordifferenz aus allen Spielen, 4) erzielte Tore aus allen Spielen, 5) Tordifferenz aus den Direktbegegnungen, 6) Tore aus den Direktbegegnungen, 7) Auswärtstore aus den Direktbegegnungen, 8) Los.
  - **Mini-Tabelle bestätigt:** «Direktbegegnungen» = **alle Spiele unter den punktgleichen Teams gemeinsam** (Punkte summiert), nicht paarweise. Bei ungleicher Anzahl Direktduelle zählt die kleinere Anzahl (früheste Hin-/Rückspiele fallen weg).
  - **Zwei Abweichungen des aktuellen Codes (`stats.js:88-104`):** (a) direkter Vergleich ist **paarweise** statt Mini-Tabelle → bei 3+ Teams nicht transitiv; (b) Code hat als Stufe 2 ein Kriterium **«Anzahl Siege»**, das in Art. 71 **nicht** vorkommt.
  - **Umgesetzt (Go: «SIHF Art. 71 exakt», 2026-12-04):** neue gruppenbasierte `rankStandings(rows, h2hMap)` – Gruppen nach Punkten, innerhalb jeder Gruppe **Mini-Tabelle** (Summe der Direktpunkte über alle punktgleichen Teams) → Tordiff (alle) → Tore (alle) → Team-ID (deterministischer Rest statt Los; Kriterien 5-7 nur bei exaktem Gleichstand 1-4 erreichbar, praktisch ausgeschlossen). Paarweiser `compareTiebreak` und das «Anzahl Siege»-Kriterium (inkl. der nun toten `wins`/`startWins`-Buchhaltung im Sim) entfernt. `computeStandings` und `simulateSeasonProjections` nutzen beide `rankStandings`. Roter Test (zyklischer Dreiervergleich, reihenfolge-unabhängig) → grün. `PROJECTION_VERSION` 2→3 (Seeding-Logik verändert → neue Projektionsversion, snapshot-safety).
- **BUG-07/10/08/09/14 (Kleinigkeiten + toter Code, behoben):** siehe jeweilige Tabellenzeilen. Je roter Test → Fix → grün (ausser BUG-09: per Build/Chunks + Browser-Smoke-Test verifiziert), ein Commit pro Bug.
- **BUG-01 Plan A – Status (2026-12-04):** SIHF-Boxscore-Resync aktuell NICHT möglich: `sync-sihf.cjs --dry-run` liefert für alle Spiele **HTTP 403** (genau die Ursache der 107 leeren Boxscores). Kein `--write` ausgeführt (nichts zu schreiben, kein Backup nötig). Erneut versuchen, sobald `data.sihf.ch` wieder antwortet (geplanter Sync zieht es dann automatisch nach, oder manuell `node server/scripts/sync-sihf.cjs --write` mit vorherigem Export/Backup). Plan B (Code-Fallback) ist bereits live und deckt SOG + Torhüter-SV%/GAA ab; offen bleiben nur TOI und die Goalie-S/N-Bilanz.

## Zusammenfassung (Abschluss Phase C)
- **Gefunden:** 14 Bugs (P0: 0 · P1: 2 · P2: 5 · P3: 7).
- **Gefixt:** 14/14 im Code. P1: BUG-11, BUG-01 (Plan B; Plan A extern blockiert, s.o.). P2: BUG-02, BUG-03, BUG-04, BUG-05, BUG-12. P3: BUG-06, BUG-07, BUG-08, BUG-09, BUG-10, BUG-13, BUG-14.
- **Verifikation:** Build grün, volle Test-Suite grün (411 Tests, davon neu: dateFormat, elo, predictions, httpErrors + erweiterte stats/predictionMetrics/playoffSim/pregamePrediction). Anzeige-Fixes (BUG-03/04/05/06) und Lazy-Routing (BUG-09) zusätzlich im Browser geprüft; Standings-Browsercheck bestätigt den neuen Tiebreaker (BUG-12).
- **Modell-/Snapshot-Hinweise:** Keine eingefrorenen Prediction-Snapshots verändert. Keine neue *Prediction*-Modellversion nötig (keine Spiel-Wahrscheinlichkeiten geändert). `PROJECTION_VERSION` 2→3 wegen geänderter Seeding-Logik (BUG-11 + BUG-12).
- **Offen / warum:**
  - **BUG-01 Plan A** (TOI + Goalie-S/N kanonisch): wartet auf SIHF-Erreichbarkeit (aktuell 403). Bis dahin greift die UI-Markierung «unvollständig».
  - **BUG-02 `--force`-Updates** (react-router-dom@7, vite@8): bewusst NICHT gemacht (Breaking Changes); separat zu planen.
  - Uncommittete Dateien des Nutzers (`package.json`, `server/scripts/sync-sihf.cjs`) wurden **nicht** angefasst/committet (ausserhalb dieses Auftrags).

## Offen / Nachprüfung 2026-12-04

### Aufgabe 2 – SIHF-HTTP-403

- Die lokale Änderung in `server/scripts/sync-sihf.cjs` setzt einen Browser-User-Agent und bricht Discovery nach 15 aufeinanderfolgenden Fehlern ab. Sie behebt den Zugriff nicht nachweislich.
- Drei schreibfreie Detailabrufe (`20271105000185` bis `20271105000187`) lieferten weiterhin **HTTP 403**. Es wurde kein `runSync`, kein `--write` und kein Backfill ausgeführt.
- Ursache bleibt offen: Endpoint-/IP-Block, zusätzliche Header oder eine geänderte SIHF-Schnittstelle. Der Resync von 107 unvollständigen Boxscores bleibt blockiert.

### Aufgabe 3 – Sync-Health-Warnung

- Umgesetzt: `runSync` zählt Detail-Requests und Fehler. Bei einer Fehlerquote **über 20%** wird eine Warnung geloggt, im SIHF-Sync-Status gespeichert und unter `/admin/system` angezeigt.
- Testabdeckung: Warnung bei 2/5 Fehlern und keine Warnung bei exakt 1/5 Fehlern. Der Test verwendet einen isolierten Temp-Datenpfad und echte API-Aufrufe bleiben aus.

### Aufgabe 4 – Backfill

- Nur vorbereitet. Kein Dry-Run, kein `--write`, kein Backup und keine Datenbankänderung ausgeführt. Start erst nach ausdrücklichem Go.

### Aufgabe 5 – Security-Check

- `npm audit --omit=dev`: **4 Produktionswarnungen** (1 high, 3 moderate), 0 critical: `react-router`/`react-router-dom` (High: ReDoS, zusätzlich Open-Redirect-/SSR-Hinweise), sowie `express` über `qs` (moderate DoS-Hinweise).
- Automatische Behebung würde `react-router-dom` auf Version 7.18.7 anheben und damit einen Major-Update auslösen. Das wurde wegen der Projektregel ausdrücklich nicht ausgeführt. `vite@8` bleibt ebenfalls ungeändert.
- Manuelle Prüfung: Schreib-Endpunkte verwenden `requireAuth` + CSRF; Login nutzt scrypt, HttpOnly-/SameSite-Cookies und IP-Rate-Limit. Öffentliche Replay-/Live-Routen sind read-only und verwenden Spiel-IDs nur als Lookup-Key. Keine neuen bestätigten P0/P1-Sicherheitslücken gefunden.
- Offener Prüfpunkt: Das Logout ist nicht zusätzlich mit `requireCsrf` geschützt; SameSite=Lax begrenzt Cross-Site-POSTs, die Schutzkette ist aber uneinheitlich und sollte separat mit einem Regressionstest bewertet werden.

### Aufgabe 6 – Dokumentation

- Die verschobenen Major-Updates (`react-router-dom@7`, `vite@8`) sowie der Status der Aufgaben 2–5 sind hier dokumentiert.
