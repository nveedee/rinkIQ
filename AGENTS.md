# AGENTS.md – NL Tracker / RinkIQ (Übergabe an Codex)

Privater Analytics-Tracker für die Schweizer National League 2026/27. React 18 + Vite im Frontend, Node/Express mit `server/data/db.json` im Backend. Funktionsumfang steht in `README.md` und `FEATURES.md`. Antworte auf Deutsch (Schweizer Schreibweise, «ss» statt «ß»).

## Befehle
- `npm install`, dann `npm run dev` (API :3001 + Vite :5173)
- `npm run build`, dann `npm test` (node:test, offline, aktuell 411 Tests). Beide müssen nach jeder Änderung grün sein.
- Backtest/Varianten: `node server/scripts/backtesting/evalVariants.js`, `tuneVariants.js`

## Harte Regeln (nicht verhandelbar)
Die ausführlichen Regeln stehen in `.claude/skills/*/SKILL.md`. Lies sie vor der jeweiligen Arbeit und halte dich daran:
- **`.claude/skills/snapshot-safety/SKILL.md`**: Gespeicherte Prognose-Snapshots und `projectionSnapshot`s nie überschreiben, neu berechnen oder löschen. Jede Änderung, die Wahrscheinlichkeiten verändert, bekommt eine neue Version (aktuell `PROJECTION_VERSION = 3`).
- **`.claude/skills/model-eval/SKILL.md`**: Modelländerungen nur mit Walk-Forward auf historischen Daten UND auf 2026/27, mit gepaartem Bootstrap-CI. Übernahme nur, wenn auf beiden Datensätzen besser. Kein Lookahead.
- **`.claude/skills/model-health/SKILL.md`**: Ablauf für den Modellbericht (`docs/model-health/YYYY-MM-DD.md`). Live und rekonstruierte Snapshots immer getrennt ausweisen.
- `db.json` nie direkt verändern. Datenkorrekturen nur per Skript, mit Backup und erst nach Rückfrage bei mir.
- Ein Commit pro abgeschlossener Aufgabe, Bugfixes mit rotem Test → Fix → grünem Test. Nicht force-pushen.
- Keine Major-Updates (react-router-dom@7, vite@8) ohne Auftrag.

## Stand (2026-12-04)
- Modell geprüft: kein Leak in den rekonstruierten Snapshots. 5 Varianten (recal, kBoost, teamHomeAdv, adaptiveGoals, otShrink) getestet, keine besser → **Produktivmodell unverändert**. Details: `docs/model-improvement-plan.md`.
- Bug-Hunt abgeschlossen: BUG-01 bis BUG-14 gefixt. Details: `docs/bug-hunt.md`.
- Dashboard: Live/Rekonstruiert-Filter, BSS-KPI, Toss-up < 55%, Wilson-Intervalle in der Team-Analyse.
- Tiebreaker nach SIHF Art. 71 (Mini-Tabelle, ohne «Anzahl Siege»).
- Uncommittete Änderungen von mir in `server/scripts/sync-sihf.cjs` und `package.json`. Nicht ungefragt verwerfen.

## Offene Aufgaben (in dieser Reihenfolge)
1. **Git-Stand prüfen:** `git status` und `git log origin/main..HEAD`. Falls Commits nicht gepusht sind: pushen.
2. **SIHF-Sync HTTP 403 (wichtigste Aufgabe):** Der SIHF-Detail-Sync liefert für alle Spiele 403. Deshalb bekommen neue Spiele leere Boxscores (TOI, Torhüter W/L/SO fehlen). Aktuell gibt es einen Fallback auf die NL-Felder.
   - Zuerst den Diff von `sync-sihf.cjs` und `package.json` ansehen. Behebt er das 403? Dry-Run mit 2–3 Spielen, **ohne `--write`**.
   - Wenn ja: als eigenen Commit `fix(sync): SIHF 403` einchecken.
   - Wenn nein: Ursache eingrenzen (Header/User-Agent, Rate-Limit, IP-Block, geänderter Endpoint) und mir berichten. Nichts in `db.json` schreiben.
3. **Sync-Health-Warnung:** Wenn in einem Sync-Lauf mehr als 20% der Detail-Requests fehlschlagen, eine Warnung ins Log schreiben, im Sync-Status speichern und im Admin-System-Dashboard (`/admin/system`) sichtbar anzeigen. Mit Test.
4. **Backfill (erst nach meinem Go):** Sobald SIHF wieder antwortet: Resync der 107 Spiele mit leerem Boxscore. Vorher ein Backup von `db.json`, zuerst ein Dry-Run, Ergebnis zeigen, dann auf mein Go warten.
5. **Security-Check der heutigen Commits** (der letzte automatische Review scheiterte an HTTP 429): `npm audit --omit=dev` und ein manuelles Review der Auth-, Sync- und API-Änderungen. Funde in `docs/bug-hunt.md` unter «Offen» eintragen.
6. **Doku:** `docs/bug-hunt.md` → Abschnitt «Offen» mit den verschobenen Major-Updates (react-router-dom@7, vite@8) und dem Status von Aufgabe 2–5 ergänzen. Im README Tiebreaker-Regel (SIHF Art. 71) und `/model-health` kurz erwähnen.

## Wenn du unsicher bist
Lieber anhalten und fragen als raten. Besonders bei allem, was `db.json`, Snapshots, Auth oder die Modellwahrscheinlichkeiten betrifft.
