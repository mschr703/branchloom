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

## Zusätzliche Dateien für neue Arbeitsordner

Git bringt ignorierte Dateien nicht in einen neuen Arbeitsordner mit, zum Beispiel installierte Pakete oder lokale Einstellungen. Unter **Hinzufügen** stehen die Dateien und Ordner, die Git im Projektordner ignoriert. Branchloom wählt von sich aus nichts davon aus. Vor dem Hinzufügen zeigt es die Dateien, ihre Größe und Namen, die auf Zugangsdaten hindeuten.

| Art | Was eine neue Karte bekommt |
| --- | --- |
| **Kopieren** | Eine eigene Kopie vom Stand beim ersten Start. Änderungen bleiben in der Karte. Bis 200 Dateien und 20 MB. |
| **Verknüpfen** | Den Ordner des Projekts selbst. Ändert oder löscht ein Agent dort etwas, gilt das sofort im Projektordner und in allen verknüpften Karten. |

**Verknüpfungen unter Windows:** Git folgt dort einer Verknüpfung wie einem normalen Ordner. `git worktree remove` würde deshalb auch die Dateien im Projektordner löschen. Branchloom sperrt den Arbeitsordner mit `git worktree lock`, bevor es den ersten Ordner verknüpft. Gelingt die Sperre nicht, verknüpft es nichts. Eine Sperre, die du selbst gesetzt hast, bleibt unverändert. Nach `git worktree unlock` und mit doppeltem `--force` schützt die Sperre nicht mehr. Entferne einen solchen Arbeitsordner erst, wenn die Verknüpfungen darin weg sind, zum Beispiel mit `cmd /c rmdir <Verknüpfung>`. Kopieren hat dieses Risiko nicht. Eine Karte mit gesperrtem Arbeitsordner kannst du nur selbst mit Git auf den neuen Stand des Basisbranches bringen.

Vorhandene Arbeitsordner ändern sich nicht. Eine Datei, die im Arbeitsordner schon da ist, wird nicht überschrieben. Fehlt ein gewählter Eintrag im Projektordner, startet die Karte ohne ihn. Ist er unsicher geworden, zum Beispiel durch eine Verknüpfung nach außen, stoppt der Start mit einer Meldung. Branchloom folgt keinen Verknüpfungen und nimmt nichts außerhalb des Repositories, keine `.git`-Daten und nichts, was Git als neue Datei melden würde.

Unveränderte Kopien und Verknüpfungen gelten nicht als Arbeit der Karte. Eine geänderte Kopie gilt als Arbeit und verhindert das Aufräumen.

Unter Linux und macOS lässt sich ein Ordner nur verknüpfen, wenn die Regel in `.gitignore` nicht mit `/` endet. Git behandelt die Verknüpfung dort als Datei.

## Automatisch abrufen

Auf Wunsch ruft Branchloom alle 5, 15 oder 60 Minuten neue Commits ab, solange die App offen ist. **Jetzt abrufen** geht jederzeit. Der Abruf schreibt nur die Branches des Servers unter `refs/remotes`. Er ändert keine Datei, keinen eigenen Branch und keinen Tag, löscht nichts, führt nichts zusammen und startet keine Hooks des Repositories.

Branchloom fragt dabei nicht nach Zugangsdaten und öffnet kein Fenster. Eigene SSH-Befehle bleiben gültig und laufen ohne Rückfragen. Ein unbekanntes Programm für die Anmeldung startet beim automatischen Abruf nicht, die Auswahlhilfe des portablen Git (`helper-selector`) nie. Dauert ein Abruf länger als 90 Sekunden oder schließt du die App, beendet Branchloom ihn samt seinen Hilfsprogrammen. Verlangt der Server eine Anmeldung, steht das in den Vorgaben. Dann einmal `git fetch` im Terminal ausführen und dort anmelden. Nach einem Fehler wartet Branchloom jedes Mal doppelt so lange, höchstens sechs Stunden. Der letzte erfolgreiche Abruf bleibt sichtbar.

Bei mehreren Servern gilt der Server des Basisbranches, sonst `origin`. Ist beides nicht eindeutig, ruft Branchloom nichts ab und sagt das.

## Prüfung

`npx vitest run tests/main/git-defaults.test.ts tests/main/git-fetch.test.ts tests/renderer/project-git-defaults.test.tsx tests/renderer/use-own-folder.test.tsx tests/main/worktree-extras.test.ts tests/renderer/project-folder-extras.test.tsx` verwendet künstliche lokale Repositories ohne Netzwerk und ohne echtes Konto.
