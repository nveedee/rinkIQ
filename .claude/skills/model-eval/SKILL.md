---
name: model-eval
description: Use when changing anything in the RinkIQ prediction model (ELO, pre-season ELO, SOG, MC simulation, calibration, goal expectation, b2b) or when asked whether a model change is better. Runs a leak-free walk-forward evaluation and compares against the production model.
---

# Modell-Evaluation (RinkIQ)

## Pflicht bei jeder Modelländerung
1. Baseline = aktuelles Produktivmodell. Immer gegen die Baseline vergleichen, nie nur absolute Werte nennen.
2. Walk-Forward, streng chronologisch: Jede Prognose nutzt nur Spiele mit Datum < Prognosespiel. Hyperparameter nur in-fold wählen.
3. Auf zwei Datensätzen auswerten:
   - Historische SIHF-Saisons 2017/18–2025/26 (ohne 2019/20, 2020/21)
   - Laufende Saison 2026/27
4. Kennzahlen: Brier (Hauptmetrik), LogLoss, ECE (10 Bins), Accuracy, Heim-Bias in pp, getrennt nach REG und OT/SO. Bei Tor-Änderungen zusätzlich MAE pro Team und Bias der Gesamttore.
5. Signifikanz: Bootstrap-CI (1000 Resamples, gepaart auf denselben Spielen) für die Brier-Differenz.
6. Annahmeregel: Eine Änderung gilt nur dann als Verbesserung, wenn die Brier-Differenz auf beiden Datensätzen < 0 ist und das CI auf der Saison 2026/27 nicht klar positiv ist.

## Output
Ergebnis-Tabelle: Variante | n | Brier | Δ vs. Baseline [95%-CI] | LogLoss | ECE | Accuracy, getrennt historisch und 2026/27. Dazu 2–3 Sätze Fazit, ob übernehmen oder nicht. Die Ergebnisse als JSON unter server/scripts/ ablegen, im Format von backtest-preseason-h2h-result.json.

## Verboten
- Auf dem kompletten Datensatz fitten und dann darauf auswerten
- Versionen mit unterschiedlichen Spielstichproben als «besser/schlechter» bezeichnen
- Kleine Bins (n<20) oder Team-Zellen (n<15) interpretieren, ohne die Unsicherheit zu nennen
