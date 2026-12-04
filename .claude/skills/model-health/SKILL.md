---
name: model-health
description: Use when the user asks how the RinkIQ model is doing, wants a model check/report after a matchday, types /model-health, or asks what to improve next in the prediction model. Analyses stored predictions vs. results and outputs a prioritized health report.
---

# Model Health Check (RinkIQ)

## Daten
- Alle abgeschlossenen Spiele der laufenden Saison mit eingefrorenem Snapshot laden: p_home, Version, Endstand, REG/OT/SO, erwartete Tore, **sowie das `reconstructed`-Flag**. Direkt aus der DB/API lesen, nicht aus dem UI.
- **Live vs. rekonstruiert immer getrennt ausweisen** (eigene Zeile/Spalte mit n), nie nur aggregiert: rekonstruierte Snapshots (`reconstructed: true`) wurden nachträglich walk-forward neu gebaut und sind nicht live vor dem Bully eingefroren. Beim Vergleich beachten, dass der Live/Rekonstruiert-Split meist auch ein Früh-/Spätsaison-Split ist (konfundiert).
- Den letzten Bericht unter docs/model-health/ laden (falls vorhanden), für den Vergleich.

## Analysen
1. **Gesamt + Verlauf:** Brier, LogLoss, ECE, Accuracy, Heim-Bias. Dazu Blöcke à 30 Spiele und rollierend über die letzten 50.
2. **Skill vs. Baseline:** Brier Skill Score gegen eine einfache Vergleichsprognose (immer die laufende Heimsiegquote tippen) und gegen 50/50.
3. **Kalibrierung:** 10 Bins. Dazu ein Platt-Fit auf logit(p_home), walk-forward. Steigung b > 1.15 → «zu vorsichtig», b < 0.85 → «zu selbstsicher». Mit 95%-CI per Bootstrap.
4. **Teams:** Heim und auswärts je Team: Ø Prognose vs. tatsächliche Siegquote. Nur melden, wenn der Binomialtest p < 0.05 ergibt (mit Holm-Korrektur über alle Zellen), immer mit n.
5. **Fehlprognosen:** die Top 5 nach LogLoss seit dem letzten Bericht, mit einem Satz zur möglichen Ursache (Goalie-Wechsel, B2B, Verletzungen, falls in den Daten).
6. **REG vs. OT/SO** und **Tore:** MAE und Bias, Liga-Torniveau der Saison vs. Kalibrierungswert.
7. **Versionen:** pro Version mit n. Nur dann als Vergleich bezeichnen, wenn es dieselben Spiele sind (Shadow-Mode).

## Alerts (oben im Bericht)
- ROT: Brier der letzten 50 > Backtest-Brier (0.2318) oder BSS < 0
- ORANGE: ECE der letzten 50 > 0.08, |Heim-Bias| > 5 pp, Kalibrierungs-Steigung ausserhalb von 0.85–1.15 (CI ohne 1)
- ORANGE: Team-Zelle signifikant nach Holm-Korrektur
- GELB: Tor-Bias |> 0.25| pro Spiel

## Output
Datei docs/model-health/YYYY-MM-DD.md mit diesem Aufbau:
1. TL;DR (3 Zeilen): Ist das Modell besser oder schlechter als beim letzten Bericht, und warum?
2. Alerts
3. Kennzahlen-Tabelle inkl. Δ zum letzten Bericht
4. Top 3 Massnahmen, sortiert nach erwartetem Brier-Gewinn, je mit konkretem Code-Ort und dem Hinweis, ob die Massnahme zuerst über den model-eval-Skill zu prüfen ist

Im Chat nur das TL;DR und die Alerts ausgeben.

## Regeln
- Keine Interpretation ohne n und Unsicherheit. Weniger als 20 Spiele = «geringe Aussagekraft».
- Nie Snapshots verändern, der Check liest nur.
- Mitten in der Saison sind Abweichungen oft reines Rauschen. Lieber «noch beobachten» schreiben als vorschnell eine Massnahme vorschlagen.
