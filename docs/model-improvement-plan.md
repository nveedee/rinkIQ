# RinkIQ – Modell-Verbesserungsplan

Du arbeitest im RinkIQ-Repo (National-League-Prognosetool, Saison 2026/27). Ziel: das Prognosemodell anhand der Auswertung der ersten 180 Saisonspiele verbessern, ohne Datenleck und ohne die bestehenden Snapshots zu verändern. Nutze für jede Modelländerung den Skill `model-eval` und für alles rund um Snapshots und Versionen `snapshot-safety`.

Hake erledigte Schritte hier direkt ab (`[x]`) und notiere unter «Log» die gewählten Config-Werte und Ergebnisse.

## Ausgangslage (Health-Report 2026-12-04, n=180)
- Gesamt: Accuracy 62.8%, Brier 0.2207, LogLoss 0.6321, ECE 0.052. Backtest-Referenz (modelD): 61.2% / 0.2318 / 0.6558. BSS +0.130 gegen die laufende Heimquote.
- **92/180 Snapshots sind rekonstruiert (nicht live eingefroren).** Die Zahlen oben sind erst belastbar, wenn Schritt 0 erledigt ist.
- Trend: Der Brier fällt von 0.237 (Spiele 1–30) auf 0.210 (151–180), die durchschnittliche Favoritenwahrscheinlichkeit steigt von 58% auf 62.5%.
- Kalibrierung: Platt-Steigung b=1.57, CI [0.87, 2.35]. Die Steigung ist also noch nicht signifikant ≠ 1. Hinweis auf zu vorsichtige Prognosen (65–75%-Bins treffen 82–86%), aber unbestätigt.
- ZSC auswärts 12/12 bei Ø 64.6% Prognose. Nach Holm ist keine Team-Zelle signifikant (kleinstes p = 0.32).
- Tore: Erwartet 5.75, real 6.05 (Bias -0.30). Die Tor-Kalibrierung ist bewusst statisch (goal-calibration-static-by-design).
- OT/SO: Accuracy 54.3%, Brier 0.244. REG: 64.8% / 0.215.
- Version +b2b: nur n=28, mit dem Rest nicht vergleichbar.

## Vorgehen
- [x] **0. Leak-Check rekonstruierte Snapshots (Pflicht zuerst):**
   - Rekonstruktionslogik finden: Welche Daten (ELO-Stand, Pre-Season-ELO, SOG-Allowed, mvprior, b2b) nutzt sie mit welchem Stichtag? Strikt Datum < Spieldatum?
   - Live und rekonstruiert getrennt auswerten (n, Brier, LogLoss, ECE, Accuracy, Bootstrap-CI der Differenz).
   - Ergebnis im Health-Report ergänzen. Im `model-health`-Skill festhalten, dass live und rekonstruiert künftig immer getrennt ausgewiesen werden.
   - Falls ein Leak gefunden wird: STOPP, mir berichten, nichts weiter ändern.
- [x] **1. Repo erkunden:** Modellpipeline (ELO, Pre-Season-ELO, SOG-Allowed, MC-10k-Simulation, mvprior, b2b), Snapshot-/Versionslogik, server/scripts/backtest-*. Fasse kurz zusammen, wo was liegt, bevor du etwas änderst.
- [x] **2. Walk-Forward-Evaluationsskript** bauen (oder das bestehende erweitern), das Varianten gegeneinander rechnet:
   - auf historischen SIHF-Saisons (wie modelD)
   - auf 2026/27, streng chronologisch. Die Varianten werden selbst walk-forward neu berechnet und nicht aus den Snapshots gelesen. Die Baseline wird gleich berechnet, damit der Vergleich fair ist.
   - Kennzahlen: Brier, LogLoss, ECE (10 Bins), Accuracy, Bias, getrennt nach REG/OT-SO, Ausgabe als JSON wie backtest-preseason-h2h-result.json
- [x] **3. Varianten**, einzeln und kombiniert, jede per Config-Flag ein- und ausschaltbar:
   - [x] a) **Recalibration:** rollierender Platt-/Temperature-Fit auf logit(p_home), nur auf vergangenen Spielen gefittet, mit Mindest-n (z.B. 60) und Shrinkage der Steigung Richtung 1 (b_eff = 1 + λ·(b−1)). λ und Mindest-n per Walk-Forward wählen. λ=0 (keine Recalibration) ist ein gültiges Ergebnis.
   - [x] b) **ELO-Konvergenz:** höherer K-Faktor in den ersten N Saisonspielen pro Team (N=15–20, danach linear auf den Basis-K), optional Margin-of-Victory-Multiplikator. Prüfen, ob es einen Deckel oder eine Regression gibt, die Topteams bremst.
   - [x] c) **Teamspezifischer Heimvorteil:** Liga-Heimvorteil + Team-Offset, mit starker Bayes-Shrinkage Richtung Liga-Mittel (Prior aus historischen Saisons).
   - [x] d) **Adaptive Tor-Erwartung:** Nur als Variante hinter einem Flag testen. Die statische Kalibrierung ist eine bewusste Designentscheidung und bleibt Default, ausser die Variante ist auf beiden Datensätzen klar besser (CI ohne 0). Liga-Torniveau = Mix aus historisch (5.58) und laufender Saison, w = n_games/(n_games + k), k per Walk-Forward.
   - [x] e) **OT-Wahrscheinlichkeit:** P(OT) explizit aus der Simulation ausgeben und auswerten (Brier auf das OT-Ereignis). Siegwahrscheinlichkeiten in OT/SO Richtung 50% ziehen, falls das walk-forward besser abschneidet.
- [x] **4. Ergebnis-Tabelle:** Baseline gegen jede Variante gegen die beste Kombination, historisch und 2026/27 getrennt, Bootstrap-CI (1000 Resamples, gepaart) für die Brier-Differenz. Eine Verbesserung gilt nur, wenn sie auf beiden Datensätzen besser ist.
- [x] **5. Neue Modellversion** — **ENTFÄLLT: keine Variante besser auf beiden Datensätzen** (Schritt 4). Keine neue Produktivversion, src/ unverändert. Nur dokumentiert.
- [x] **6. Shadow-Mode** — **ENTFÄLLT (keine neue Version):** ohne neue Modellversion gibt es nichts parallel zu schatten.
- [x] **7. Dashboard:**
   - [x] Spiele mit Favorit unter 55% als «Toss-up» statt «X favorisiert» anzeigen
   - [x] Brier Skill Score gegen die laufende Heimquote als KPI
   - [x] Team-Analyse: Standardfehler bzw. Aussagekraft pro Zelle
   - [x] Live vs. rekonstruiert getrennt ausweisen (bzw. Filter)

## Regeln
- Kein Lookahead: Jede Prognose nutzt nur Daten mit Spieldatum < Prognosespiel.
- Hyperparameter nur über Walk-Forward wählen.
- Bestehende Tests müssen grün bleiben. Für Recalibration, adaptive Tore und K-Schedule Unit-Tests ergänzen.
- Nach jedem abgeschlossenen Schritt committen.
- Am Schluss: kurze Zusammenfassung mit Ergebnis-Tabelle, was übernommen wurde und was nicht (mit Begründung) und welche Config-Werte gewählt wurden.

## Log
<!-- Hier Ergebnisse und gewählte Config-Werte pro Schritt eintragen -->

### Schritt 0 – Leak-Check rekonstruierte Snapshots (2026-12-04)
- **Kein Leak.** Rekonstruktion (`rebuildFinalGameSnapshots`, server/scripts/predictions.js) setzt das Zielspiel auf `status:'scheduled'`; ELO/SOG/Power/Standings filtern strikt über `isFinalGame` (status === 'final') und schliessen es aus → nur Spiele mit Datum < Spieldatum fliessen ein. Einzige Anachronie: Saison-Start-Marktwert-Prior nutzt aktuelle Marktwerte (resultat-frei, identisch zum Live-Modell).
- Empirisch (getrennt): rekonstruiert n=92 Brier 0.2289 / live n=88 Brier 0.2120; Diff −0.0169, 95%-CI [−0.049, +0.016] (enthält 0). Split ist temporal (früh vs. spät), rekonstruiert ist schlechter statt besser → bestätigt kein Leak.
- Ergebnis in docs/model-health/2026-12-04.md ergänzt (Abschnitt „Datenintegrität & Leak-Check"). Regel im `model-health`-Skill ergänzt: live vs. rekonstruiert künftig immer getrennt ausweisen.
- STOPP-Bedingung nicht ausgelöst → weiter mit Schritt 1.

### Schritt 1 – Repo-Erkundung (2026-12-04)
- **ELO:** src/elo.js (`computeElo`, `ELO_CONFIG`: eloStart 1500, baseK 16, homeAdvantage 65, seasonEndRegression 0.25, dynamischer K `kFactorByGames` auf kumulative Spiele). `homeWinProbability()` Logistik.
- **Pre-Season-ELO:** src/preseasonElo.js + public/preseason-elo.json (Carryover, 25% Regression).
- **Marktwert-Prior:** src/marketValuePrior.js (Spread ±120, aktuelle Marktwerte, nur Startwert).
- **Sim/Tore:** src/playoffSim.js (`computeFixtures`, `CALIBRATION` Heim 3.0496/Auswärts 2.5309, supremacySlope 4, SOG-Adj weight 0.15, `simulateGameResult` 10k-MC). **b2b:** src/restDays.js (±0.04).
- **Snapshots/Versionen:** server/scripts/predictions.js (`ensurePredictionSnapshots` live, `rebuildFinalGameSnapshots` walk-forward, `buildModelVersion`).
- **Backtest-Harness:** server/scripts/backtesting/ (`run.js`→public/backtest-results.json, `predictors.js` v0/v1/v2/v2_sog/v3/production_reference walk-forward, `stats.js` Bootstrap/ECE, `loadHistorical.js` 9 Saisons, `modelVersions.js`). **Lücke:** läuft nur auf Archiv, nicht auf 2026/27, kein REG/OT-SO-Split → Schritt 2.

### Schritt 2 – Walk-Forward-Evaluationsmotor (2026-12-04)
- Neue Dateien (nur additiv, predictors.js/run.js/src unberührt → alle 11 bestehenden Backtest-Tests grün):
  - `server/scripts/backtesting/loadCurrentSeason.js` – normalisiert db.json-Finals ins Archiv-Schema (goalie-basiertes SOG-Allowed, `resolveCurrentSeasonPrior` = mvprior wie Produktion).
  - `variantEngine.js` – EIN config-getriebener, leak-freier Walk-Forward-Prädiktor für beide Datensätze (Baseline-Config = Produktion; Hooks für recal/otShrink/adaptive Tore/Heimvorteil/K-Schedule scaffolded).
  - `variantConfigs.js` – VARIANTS-Registry (VARIANTS[0]=Baseline).
  - `evalVariants.js` – Runner: Metriken Brier/LogLoss/ECE(10-Bin)/Accuracy/Bias overall + REG/OT-SO-Split, paired Brier-Bootstrap, Cross-Check vs production_reference → `variant-eval-result.json`.
  - `stats.js`: `bootstrapBrierDelta()` ergänzt (gepaart, für Schritt 4).
  - `variantEngine.test.js` – Determinismus, [0,1], Leak-Test (auch mit Recalibration), read-only db.json. Lauf: `node --test server/scripts/backtesting/variantEngine.test.js` (5/5 grün; wird auch vom bloßen `npm test` erfasst). package.json bewusst nicht angefasst (hat eine fremde, uncommittete Änderung).
- **Validierung:** Baseline reproduziert `production_reference` auf historical-core exakt (Brier 0.2317, LogLoss 0.6555, Acc 61.37%, n=2620) → kein Duplikations-Drift. ECE weicht bewusst ab (10-Bin vs. Fein-Buckets).
- **Baseline-Zahlen:** historical-core Brier 0.2317 / 2026/27 Brier 0.2199 (walk-forward neu, nicht aus Snapshots; deckt sich mit Health-Report 0.2207). REG-Brier 0.2236/0.2131, OT-SO-Brier 0.2627/0.2483 (Extra-Time ≈ Münzwurf).

### Schritt 3 – Varianten + Walk-Forward-Tuning (2026-12-04)
- Alle 5 Varianten als Config-Flags in `variantEngine.js` implementiert: (a) recal (Platt+Shrinkage), (b) kBoost (per-Saison-K via getreuer ELO-Replik, per Test == computeElo bei firstN=0), (c) teamHomeAdv (walk-forward logit-Offset je Heimteam, Bayes-Shrinkage), (d) adaptiveGoals (hist/laufend-Mix), (e) otShrink (OT/SO Richtung 0.5). Unit-Tests ergänzt (recal/adaptive/kBoost/ELO-Replik/Leak) → 8/8 grün.
- **Tuning (`tuneVariants.js`, Grid, Brier-Δ vs Baseline auf beiden Datensätzen):**

  | Familie | bester Grid-Punkt | histΔ | 2026/27-Δ | besser auf beiden? |
  |---|---|---|---|---|
  | recal | λ=0.5, minN=60 | +0.0004 | +0.0004 | nein |
  | otShrink | s=0.2 | +0.0001 | +0.0005 | nein |
  | adaptiveGoals | k=20 | −0.00003 | +0.0004 | nein |
  | kBoost | N=15, f=1.5 | **−0.0002** | +0.0005 | nein |
  | teamHomeAdv | k=80 | +0.0011 | +0.0058 | nein |

- **Ergebnis: KEINE Variante senkt den Brier auf beiden Datensätzen.** recal/otShrink/teamHomeAdv verschlechtern beide; adaptiveGoals ≈ 0 (statische Kalibrierung bestätigt); kBoost minimal besser historisch, aber schlechter 2026/27. Deckt sich mit Health-Report (Modell gesund, Abweichungen Rauschen) und dem Design-Entscheid [[goal-calibration-static-by-design]]. Beste Kombination = Baseline (keine Änderung). Best-Versuch-Configs bleiben in `variantConfigs.js` nur für die formale Bootstrap-Bewertung (Schritt 4).

### Schritt 4 – Ergebnis-Tabelle + paired Brier-Bootstrap (2026-12-04)
Baseline-Brier: historical-core **0.2317**, 2026/27 **0.2199**. ΔBrier vs Baseline (negativ = besser), paired Bootstrap 1000 Resamples, 95%-CI je Datensatz (Volltabelle inkl. REG/OT-SO in `variant-eval-result.json`):

| Variante | hist Δ | hist CI95 | 2026/27 Δ | 2026/27 CI95 | besser auf beiden? |
|---|---|---|---|---|---|
| recal | +0.00045 | [−0.0001, +0.0010] | +0.00042 | [−0.0035, +0.0047] | nein |
| otShrink | +0.00006 | [−0.0001, +0.0002] | +0.00055 | [−0.0002, +0.0012] | nein |
| adaptiveGoals | −0.00002 | [−0.0001, +0.0001] | +0.00044 | [−0.0002, +0.0010] | nein |
| kBoost | −0.00018 | [−0.0005, +0.0001] | +0.00045 | [−0.0006, +0.0015] | nein |
| teamHomeAdv | +0.00114 | **[+0.0003, +0.0020]** | +0.00577 | [−0.0004, +0.0126] | nein (hist. signifikant schlechter) |
| combo (kBoost+adaptiveGoals) | −0.00020 | [−0.0005, +0.0001] | +0.00083 | **[+0.00003, +0.0016]** | nein (2026/27 signifikant schlechter) |

- **Keine Variante ist robust besser** (kein CI schliesst 0 auf der besseren Seite auf beiden Datensätzen aus). Die einzigen CI, die 0 ausschliessen, zeigen eine **Verschlechterung** (teamHomeAdv historisch, combo 2026/27). recal treibt zudem die 2026/27-ECE auf 0.10 (überfittet die verrauschte Steigung 1.57).
- **Entscheidung:** Baseline bleibt. Schritt 5 ⇒ **keine neue Produktivversion**, nur dokumentieren.
- **Halt vor Schritt 5** (so vereinbart: Durchlaufen bis Varianten-Ergebnis). Schritte 5–7 (neue Version/Shadow/Dashboard) offen.

### Schritt 5 – Neue Modellversion (2026-12-04) – ENTFÄLLT
Keine Variante besteht das Beide-Datensätze-Kriterium (Schritt 4). Daher **keine neue Produktivversion**, kein neuer Versionsstring, **src/ unverändert** (snapshot-safety Regel 2: nur Änderungen, die Wahrscheinlichkeiten verändern, bekommen eine neue Version – hier bleibt alles beim Alten). Die Best-Versuch-Configs bleiben in `variantConfigs.js` für eine spätere Re-Evaluation mit mehr Spielen.

### Schritt 6 – Shadow-Mode (2026-12-04) – ENTFÄLLT
Ohne neue Modellversion gibt es nichts parallel zur Produktivversion zu speichern/vergleichen. Falls künftig eine Variante besteht: Shadow-Mode dann über `ensurePredictionSnapshots` (zweiter Versionsstring) + Dashboard-Sektion „Shadow-Vergleich" nachziehen.

### Schritt 7 – Dashboard (2026-12-04) – UMGESETZT
Vier Punkte in `src/pages/ModelPerformance.jsx` (+ Helfer in `src/predictionMetrics.js`, Tests in `src/predictionMetrics.test.js`):
1. **Toss-up < 55%:** Favorit unter `TOSSUP_THRESHOLD=0.55` wird in der Spiel-für-Spiel-Tabelle als „Toss-up" statt „X favorisiert" gezeigt.
2. **BSS-KPI:** `computeBrierSkillScore(rows)` (walk-forward laufende Heimquote als Referenz, Prior 0.5) als KPI-Kachel + Referenz-Brier. Zeigt +0.130 (Referenz 0.2535).
3. **Team-Zellen-Aussagekraft:** `computeTeamStats` gibt je Zelle `se=√(p(1−p)/n)` und `notable` (|Prog−Ist|>2 SE, n≥5, unkorrigiert) zurück; „tats."-Spalte zeigt ±SE, ⚠︎-Markierung mit Holm-Hinweis. (Keine Zelle aktuell notable – konsistent mit Health-Report.)
4. **Live/Rekonstruiert-Filter:** Chip-Filter (Alle/Live/Rekonstruiert) mit n, filtert alle 2026/27-Kennzahlen; Caveat-Hinweis (Leak-Check + Früh-/Spätsaison-Konfundierung). Live-Split reproduziert die Step-0-Zahlen (n=88, Brier 0.2120, Acc 64.8%).
- **Verifiziert:** `npm run build` grün; Browser-Check aller vier Punkte inkl. Filter-Interaktion (keine Konsolenfehler ausser React-Router-v7-Future-Warnings); Tests predictionMetrics 10/10, variantEngine 8/8, test:backtest 11/11.
- Hinweis: Diese Commits enthalten auch die bereits vorher uncommittete „Tor-Prognose"-Sektion (computeGoalsEvaluation) in denselben Dateien.

## Gesamtzusammenfassung
**Ausgangsfrage:** Modell anhand der ersten 180 Saisonspiele verbessern, leak-frei, ohne Snapshot-Änderung.

**Ergebnis-Tabelle (ΔBrier vs. Baseline, Walk-Forward, paired Bootstrap 1000):**

| Variante | hist-core Δ | 2026/27 Δ | übernommen? |
|---|---|---|---|
| Baseline (Produktion) | — (0.2317) | — (0.2199) | — |
| 3a recal (λ=0.5, minN=60) | +0.0004 | +0.0004 | nein |
| 3e otShrink (s=0.2) | +0.0001 | +0.0006 | nein |
| 3d adaptive Tore (k=20) | −0.00002 | +0.0004 | nein |
| 3b kBoost (N=15, f=1.5) | −0.0002 | +0.0005 | nein |
| 3c teamHomeAdv (k=80) | +0.0011 (CI schliesst 0 aus → schlechter) | +0.0058 | nein |
| Kombination kBoost+adaptive | −0.0002 | +0.0008 (CI schliesst 0 aus → schlechter) | nein |

**Was übernommen wurde:** Keine Modelländerung. Begründung: Keine Variante senkt den Brier robust auf **beiden** Datensätzen (kein CI schliesst 0 auf der besseren Seite auf beiden aus); die einzigen signifikanten Effekte sind Verschlechterungen. Das deckt sich mit dem Health-Report (Modell gesund) und dem Design-Entscheid [[goal-calibration-static-by-design]]. Die Platt-Steigung 1.57 (CI [0.87, 2.35] enthält 1) ist noch Rauschen – recal verschlechtert die Kalibrierung sogar (2026/27-ECE 0.05→0.10).

**Übernommen (Infrastruktur/Dashboard, keine Modelländerung):**
- Leak-freier config-getriebener Walk-Forward-Evaluationsmotor für beide Datensätze (`variantEngine.js`, `evalVariants.js`, `tuneVariants.js`, `loadCurrentSeason.js`, `datasets.js`) + Tests.
- Health-Report um den Leak-Check ergänzt; `model-health`-Skill: live/rekonstruiert künftig getrennt.
- Dashboard Schritt 7 (Toss-up, BSS-KPI, Team-SE, Live/Rekonstruiert-Filter).

**Gewählte Config-Werte:** keine (Baseline bleibt). Best-Versuch-Grid-Punkte dokumentiert in `variantConfigs.js` / Schritt 3-Log für eine spätere Re-Evaluation, sobald mehr Live-Spiele vorliegen (v.a. zur Steigung 1.57).

**Offen / Empfehlung:** Nach weiteren ~30–50 Live-Spielen erneut `tuneVariants.js` laufen lassen; falls dann eine Variante robust besteht, Schritte 5–6 (neue Version + Shadow-Mode) nachziehen.
 