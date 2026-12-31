# Git-Vorgaben je Repository

Unter **Einstellungen → Git** legst du fest, wie Branchloom mit einem Repository arbeitet. Die Vorgaben gelten für dieses Repository auf diesem Gerät, auch für weitere Projekte im selben Repository. Sie werden nicht mit dem Team geteilt und nicht aus Teamdaten oder Projektdateien übernommen. Liegt später ein anderes Repository am selben Ort, beginnt es ohne Vorgaben.

## Basisbranch

Ohne Auswahl folgt Branchloom dem Branch, der im Projektordner offen ist. Mit einer Auswahl gilt:

- Neue Arbeitsordner von Karten starten beim Stand dieses Branches. Der Karten-Branch bekommt keinen Zielbranch für einen Push.
- **Alles seit dem Basisbranch** in [Diff und Kommentare](DIFF_REVIEW.md), die Prüfung auf Überschneidungen und das Aktualisieren einer Karte beziehen sich auf diesen Branch.
- Vorhandene Arbeitsordner und der Projektordner bleiben, wie sie sind.
- Übernommen wird weiterhin nur in den Branch, der im Projektordner offen ist.

Gibt es den gewählten Branch nicht mehr, startet kein neuer Arbeitsordner. Branchloom weicht nicht still auf einen anderen Branch aus.

Antwortet Git beim Start nicht innerhalb von zehn Sekunden, startet die Karte nicht und nennt diesen Grund. Sie arbeitet dann weder im Projektordner noch von einem anderen Stand aus. Versuch es gleich noch einmal. Die [Warteschlange](QUEUE.md#wenn-git-nicht-rechtzeitig-antwortet) tut das von selbst.

## Übernommenes automatisch hochladen

Der Schalter steht unter **Einstellungen → Git**, im Teamprojekt beim Owner unter **Team → Gemeinsamer Projektstand**. Außerdem fragt Branchloom nach dem ersten **Übernehmen** einmal danach. Er ist aus, bis du ihn einschaltest, gilt für dieses Repository auf diesem Gerät und lässt sich jederzeit ausschalten.

- Branchloom nennt vorher Adresse und Branch. Das Ziel ist dasselbe wie bei `git push` im Projektordner. Gibt es kein eindeutiges Ziel, lässt sich der Schalter nicht einschalten.
- Kann jeder das Repository ohne Anmeldung lesen, warnt Branchloom davor. Das prüft es mit einem Abruf ohne Konto bei der Adresse des Repositories. Kommt keine klare Antwort, steht auch das da.
- Hochgeladen werden nur Commits, die du übernommen hast. Liegen im Branch eigene Commits davor, hält Branchloom an, nennt ihre Zahl und wartet auf **Alles hochladen**. Eigene Commits, die nach dem Übernehmen kamen, bleiben auf dem Gerät. Tags und andere Branches gehen nie mit.
- Branchloom überschreibt nichts. Liegt am Ziel etwas Neueres, bleibt alles, wie es ist, und du holst es zuerst selbst.
- Ohne Verbindung, oder wenn Git auf diesem Computer nicht rechtzeitig antwortet, versucht Branchloom es von selbst wieder, erst nach einer Minute, dann immer seltener, höchstens eine Stunde später. Es läuft nur, solange die App offen ist. **Nochmal versuchen** startet sofort.
- Wechselt der Projektordner den Branch oder die Adresse, fragt Branchloom neu, bevor es dorthin hochlädt.
- Hat das Repository einen eigenen Hook `pre-push`, startet er nur mit deinem Klick auf **Prüfen und hochladen**. Der Hook von Git LFS läuft mit.
- Branchloom nutzt die Anmeldung, die Git auf dem Gerät schon hat, und fragt nie selbst nach einem Kennwort.

Agenten auf Karten können weiterhin nichts hochladen.

## Eigener Arbeitsordner für neue Karten

Mit der Vorgabe arbeitet der erste Lauf einer Karte in einem eigenen Ordner. Das gilt für den Start an der Karte und für Spalten, die beim Verschieben starten. Eine Karte, die schon gelaufen ist, behält ihre bisherige Art. Auch ohne die Vorgabe arbeitet sie in ihrem eigenen Ordner weiter, solange dort Arbeit liegt, die noch nicht im Projekt ist. Ordner und Basisbranch lassen sich [je Karte](CARD_WORKSPACE.md) anders wählen.

## Zusätzliche Dateien für neue Arbeitsordner

Git bringt ignorierte Dateien nicht in einen neuen Arbeitsordner mit, zum Beispiel installierte Pakete oder lokale Einstellungen. Unter **Hinzufügen** stehen die Dateien und Ordner, die Git im Projektordner ignoriert. Branchloom wählt von sich aus nichts davon aus. Vor dem Hinzufügen zeigt es die Dateien, ihre Größe und Namen, die auf Zugangsdaten hindeuten.

| Art | Was eine neue Karte bekommt |
| --- | --- |
| **Kopieren** | Eine eigene Kopie vom Stand beim ersten Start. Änderungen bleiben in der Karte. Bis 200 Dateien und 20 MB. |
| **Verknüpfen** | Den Ordner des Projekts selbst. Ändert oder löscht ein Agent dort etwas, gilt das sofort im Projektordner und in allen verknüpften Karten. |

**Verknüpfungen unter Windows:** Git folgt dort einer Verknüpfung wie einem normalen Ordner. `git worktree remove` würde deshalb auch die Dateien im Projektordner löschen. Branchloom sperrt den Arbeitsordner mit `git worktree lock`, bevor es den ersten Ordner verknüpft. Gelingt die Sperre nicht, verknüpft es nichts. Eine Sperre, die du selbst gesetzt hast, bleibt unverändert. Nach `git worktree unlock` und mit doppeltem `--force` schützt die Sperre nicht mehr. Entferne einen solchen Arbeitsordner erst, wenn die Verknüpfungen darin weg sind, zum Beispiel mit `cmd /c rmdir <Verknüpfung>`. Kopieren hat dieses Risiko nicht. Den neuen Stand des Basisbranches kann eine Karte trotzdem übernehmen. Nur wenn du den Arbeitsordner selbst gesperrt hast, machst du das selbst mit Git.

Vorhandene Arbeitsordner ändern sich nicht. Eine Datei, die im Arbeitsordner schon da ist, wird nicht überschrieben. Fehlt ein gewählter Eintrag im Projektordner, startet die Karte ohne ihn. Ist er unsicher geworden, zum Beispiel durch eine Verknüpfung nach außen, stoppt der Start mit einer Meldung. Branchloom folgt keinen Verknüpfungen und nimmt nichts außerhalb des Repositories, keine `.git`-Daten und nichts, was Git als neue Datei melden würde.

Unveränderte Kopien und Verknüpfungen gelten nicht als Arbeit der Karte. Eine geänderte Kopie gilt als Arbeit und verhindert das Aufräumen.

Unter Linux und macOS lässt sich ein Ordner nur verknüpfen, wenn die Regel in `.gitignore` nicht mit `/` endet. Git behandelt die Verknüpfung dort als Datei.

## Eigene Skripte

Ein Vorbereitungsskript läuft einmal in einem neuen Arbeitsordner, bevor der erste Agent darin startet, zum Beispiel `npm ci`. Ein Stoppskript läuft im Arbeitsordner, bevor du ihn von Hand entfernst, zum Beispiel `docker compose down`. Beide gelten für ein Repository auf diesem Gerät und kommen nie aus einem Team oder aus einer Datei des Repositories.

**Freigabe.** Jede Zeile ist ein Befehl. **Fassung prüfen** zeigt alle Befehle und jede Datei des Repositories, die der Text nennt. Bei `npm`, `npx`, `pnpm`, `yarn` und `bun` gehört der Abschnitt `scripts` aus `package.json` dazu, bei `make` das `Makefile`. Die Freigabe gilt genau für diesen Text und diese Inhalte. Ist eine der Dateien in einer Karte anders, startet dort nichts. Die Git-Vorgaben nennen dann Karte und Datei und zeigen die neue Fassung zur Prüfung.

Nicht geprüft werden Dateien, die eine genannte Datei selbst aufruft, von Git ignorierte Dateien und Programme außerhalb des Repositories. Eine Freigabe ist deshalb keine Abschottung. Das Skript läuft mit deinen Rechten.

**Start.** Das Vorbereitungsskript startet nur, wenn du die Karte selbst mit eigenem Arbeitsordner startest. Warteschlange, Abläufe, Automatik und Teammitglieder starten kein Skript. Der Ordner, den sie anlegen, gilt danach als benutzt und wird nicht nachträglich vorbereitet. Vorhandene Arbeitsordner bleiben, wie sie sind.

**Fehler und Abbruch.** Schlägt ein Befehl fehl, folgt keiner mehr, der Agent startet nicht und die Meldung zeigt das Ende der Ausgabe. Der nächste Start führt das Skript von vorn aus. Solange es läuft, nennt die Karte unter **Agent starten** den laufenden Befehl. **Skript beenden** bricht es ab. Nach 15 Minuten oder beim Schließen der App beendet Branchloom den Befehl samt seinen Unterprozessen. Scheitert ein Stoppskript, bleibt der Ordner. Danach lässt er sich auch **ohne Stoppskript entfernen**.

Solange es ein Stoppskript gibt, entfernt das automatische Aufräumen in diesem Repository keine Ordner. Eine abgeschlossene Karte kann aus dem Team kommen und darf hier kein Skript auslösen.

## Arbeitsordner aufräumen

**Ordner prüfen** sieht jeden Arbeitsordner des Projekts durch und nennt für jeden einen Grund, warum er bleiben muss, oder dass er weg kann. Weg kann ein Ordner nur, wenn

- alle Commits im Branch des Projektordners oder im Basisbranch angekommen sind,
- es keine offenen, neuen oder ignorierten eigenen Dateien gibt, auch keine, die Git nur übersehen soll (`assume-unchanged`, `skip-worktree`),
- keine Verknüpfung darin liegt, die weder von Branchloom noch aus dem Repository stammt,
- kein Lauf, Terminal, Testserver oder Ablauf ihn noch braucht und das Ende früherer Läufe belegt ist,
- kein Git-Vorgang offen und der Ordner nicht von Hand gesperrt ist.

Vor dem Entfernen nennt Branchloom Ordner und Branch und prüft alles noch einmal. Hat sich etwas geändert, bleibt der Ordner. Stehen dem Entfernen nur noch Dateien im Weg, die Git ignoriert, etwa `node_modules/`, nennt die Nachfrage jede davon und löscht sie nur nach Zustimmung zu genau dieser Liste. Bei mehr als 50 Namen bleibt der Ordner. Entfernt wird nur der Ordner. Der Branch, alle Läufe und Ergebnisse bleiben. Startet die Karte später wieder, legt Branchloom den Ordner mit demselben Branch neu an.

Verknüpfte Ordner des Projekts werden nur gelöst, nie gelöscht. Git für Windows löscht mit `git worktree remove` auch durch eine Verknüpfung hindurch. Deshalb löst Branchloom zuerst jede Verknüpfung einzeln und prüft, dass sie weg ist. Erst dann hebt es seine Sperre auf, löscht die Dateien selbst und lässt Git den leeren Eintrag vergessen. Klappt ein Schritt vor dem Löschen nicht, kommt der Ordner samt Verknüpfungen und Sperre zurück.

Auf Wunsch räumt Branchloom einmal pro Stunde selbst auf, solange die App offen ist. Dann gilt dieselbe Prüfung und zusätzlich:

- Die Karte ist abgeschlossen, archiviert oder liegt in einer Spalte wie „Done“ oder „Erledigt“.
- Der Ordner ruht seit einem Tag.
- Es liegen keine ignorierten eigenen Dateien darin.
- Alle Commits sind nach dem letzten Abrufen oder Hochladen auch auf einem Server. In einem Repository ohne Server entfernt Branchloom daher nichts von selbst.

Entfernte Ordner stehen mit Datum in den Vorgaben. Voreingestellt ist das Aufräumen von Hand.

## Automatisch abrufen

Auf Wunsch ruft Branchloom alle 5, 15 oder 60 Minuten neue Commits ab, solange die App offen ist. **Jetzt abrufen** geht jederzeit. Der Abruf schreibt nur die Branches des Servers unter `refs/remotes`. Er ändert keine Datei, keinen eigenen Branch und keinen Tag, löscht nichts, führt nichts zusammen und startet keine Hooks des Repositories.

Branchloom fragt dabei nicht nach Zugangsdaten und öffnet kein Fenster. Eigene SSH-Befehle bleiben gültig und laufen ohne Rückfragen. Ein unbekanntes Programm für die Anmeldung startet beim automatischen Abruf nicht, die Auswahlhilfe des portablen Git (`helper-selector`) nie. Dauert ein Abruf länger als 90 Sekunden oder schließt du die App, beendet Branchloom ihn samt seinen Hilfsprogrammen. Verlangt der Server eine Anmeldung, steht das in den Vorgaben. Dann einmal `git fetch` im Terminal ausführen und dort anmelden. Nach einem Fehler wartet Branchloom jedes Mal doppelt so lange, höchstens sechs Stunden. Der letzte erfolgreiche Abruf bleibt sichtbar.

Bei mehreren Servern gilt der Server des Basisbranches, sonst `origin`. Ist beides nicht eindeutig, ruft Branchloom nichts ab und sagt das.

## Pull Requests

Zwei Schalter gelten für den [Stand eines Pull Requests an der Karte](PULL_REQUEST_STATE.md): ob Branchloom ihn alle zwei Minuten selbst erneuert, und ob es zusätzlich zeigt, dass für dein Konto eine Ausnahme möglich ist. Beide sind aus. An den Regeln auf GitHub ändern sie nichts.

## Prüfung

`npx vitest run tests/main/git-defaults.test.ts tests/main/git-fetch.test.ts tests/renderer/project-git-defaults.test.tsx tests/main/worktree-extras.test.ts tests/renderer/project-folder-extras.test.tsx tests/main/worktree-removal.test.ts tests/renderer/project-card-folders.test.tsx tests/main/card-scripts.test.ts tests/renderer/project-card-scripts.test.tsx tests/renderer/card-script-run.test.tsx` verwendet künstliche lokale Repositories ohne Netzwerk und ohne echtes Konto.
