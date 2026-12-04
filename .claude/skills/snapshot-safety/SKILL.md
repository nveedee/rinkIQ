---
name: snapshot-safety
description: Use when touching prediction snapshots, model version strings, stored predictions, or the Model Performance dashboard in RinkIQ. Ensures frozen predictions stay immutable and versions stay comparable.
---

# Snapshot- und Versionsregeln (RinkIQ)

1. Gespeicherte Prognose-Snapshots sind eingefroren. Niemals nachträglich überschreiben, neu berechnen oder löschen, auch nicht bei Bugfixes. Ein Fix bekommt eine neue Version.
2. Jede Modelländerung, die Wahrscheinlichkeiten verändert, bekommt einen neuen Versionsstring. Bestehende Komponenten-Suffixe beibehalten und neue anhängen (z.B. `+recal`).
3. Ein neues Modell läuft zuerst im Shadow-Mode: Es wird parallel zur Produktivversion für dieselben Spiele gespeichert und markiert, damit der Vergleich kontrolliert ist.
4. Snapshots dürfen nur vor dem Bully gespeichert werden. Ein Speichern nach Spielbeginn wird abgelehnt und geloggt.
5. Bei Änderungen am Dashboard: Kennzahlen pro Version immer mit n anzeigen. Zellen mit wenig Daten als «geringe Aussagekraft» markieren.
6. Bevor eine Migration Prognose-Tabellen anfasst, zuerst ein Backup bzw. einen Export erstellen und im Plan erwähnen.
