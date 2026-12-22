# Git-Vorgaben je Repository

Unter **Einstellungen → Projekt → Git-Vorgaben** legst du fest, wie Branchloom mit einem Repository arbeitet. Die Vorgaben gelten für dieses Repository auf diesem Gerät, auch für weitere Projekte im selben Repository. Sie werden nicht mit dem Team geteilt und nicht aus Teamdaten oder Projektdateien übernommen. Liegt später ein anderes Repository am selben Ort, beginnt es ohne Vorgaben.

## Basisbranch

Ohne Auswahl folgt Branchloom dem Branch, der im Projektordner offen ist. Mit einer Auswahl gilt:

- Neue Arbeitsordner von Karten starten beim Stand dieses Branches. Der Karten-Branch bekommt keinen Zielbranch für einen Push.
- **Alles seit dem Basisbranch** in [Diff und Kommentare](DIFF_REVIEW.md), die Prüfung auf Überschneidungen und das Aktualisieren einer Karte beziehen sich auf diesen Branch.
- Vorhandene Arbeitsordner und der Projektordner bleiben, wie sie sind.
- Übernommen wird weiterhin nur in den Branch, der im Projektordner offen ist.

Gibt es den gewählten Branch nicht mehr, startet kein neuer Arbeitsordner. Branchloom weicht nicht still auf einen anderen Branch aus.

## Eigener Arbeitsordner für neue Karten

Die Vorgabe schaltet beim ersten Lauf einer Karte **Isolierten Git-Worktree verwenden** ein. Eine Karte, die schon gelaufen ist, behält ihre bisherige Art. Bei jedem Start lässt sich das ändern.

## Automatisch abrufen

Auf Wunsch ruft Branchloom alle 5, 15 oder 60 Minuten neue Commits ab, solange die App offen ist. **Jetzt abrufen** geht jederzeit. Der Abruf schreibt nur die Branches des Servers unter `refs/remotes`. Er ändert keine Datei, keinen eigenen Branch und keinen Tag, löscht nichts, führt nichts zusammen und startet keine Hooks des Repositories.

Branchloom fragt dabei nicht nach Zugangsdaten. Verlangt der Server eine Anmeldung, steht das in den Vorgaben. Dann einmal `git fetch` im Terminal ausführen und dort anmelden. Nach einem Fehler wartet Branchloom jedes Mal doppelt so lange, höchstens sechs Stunden. Der letzte erfolgreiche Abruf bleibt sichtbar.

Bei mehreren Servern gilt der Server des Basisbranches, sonst `origin`. Ist beides nicht eindeutig, ruft Branchloom nichts ab und sagt das.

## Prüfung

`npx vitest run tests/main/git-defaults.test.ts tests/main/git-fetch.test.ts tests/renderer/project-git-defaults.test.tsx tests/renderer/use-own-folder.test.tsx` verwendet künstliche lokale Repositories ohne Netzwerk und ohne echtes Konto.
