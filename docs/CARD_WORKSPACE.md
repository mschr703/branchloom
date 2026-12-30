# Arbeitsumgebung je Karte

Unter **Agent** in der Karte steht, wo der nächste Lauf arbeitet und was das bedeutet, bevor etwas startet. Branchloom liest den aktuellen Branch und den Stand beim Öffnen neu. Bei einem neuen Repository ohne ersten Commit kann Branchloom schon den Branchnamen anzeigen. Der Startpunkt für einen eigenen Ordner fehlt dann noch.

| Arbeitsordner | Was passiert |
| --- | --- |
| Vorgabe | Es gelten die [Git-Vorgaben](GIT_DEFAULTS.md) des Repositories. In Klammern steht, was das gerade heißt. Liegt im eigenen Ordner der Karte Arbeit, die noch nicht im Projekt ist, geht es immer dort weiter. Sonst bleibt eine Karte, die schon gelaufen ist, bei ihrer letzten Art, wenn die Vorgabe eigene Ordner vorsieht. |
| Eigener Ordner | Der Agent bekommt einen [eigenen Git-Worktree](WORKTREES.md) mit eigenem Branch. Der Projektordner bleibt unberührt. |
| Projektordner | Der Agent ändert die Dateien direkt im Projektordner. Gleichzeitig kann dort keine zweite Karte arbeiten. |

Für einen neuen eigenen Ordner lässt sich ein anderer **Basisbranch** wählen. Dort startet der Branch der Karte, und damit vergleichen [Diff und Kommentare](DIFF_REVIEW.md), die Prüfung auf Überschneidungen, das Aktualisieren und das Aufräumen. Übernommen wird weiter nur in den Branch, der im Projektordner offen ist.

## Wo die Wahl gilt

- Beim Start an der Karte und in Spalten, die beim Verschieben starten. Der Dialog zum Verschieben nennt den Ordner, wenn die Karte ihn selbst gewählt hat.
- In einem Workflow oder einer Warteschlange für Schritte, die keinen eigenen Ordner verlangen. Hat die Karte **Eigener Ordner** gewählt, arbeiten auch diese Schritte dort. Ein Schritt mit eigenem Ordner behält ihn immer. Ein bestätigter Plan bleibt, wie er bestätigt wurde.
- Bearbeitet die Warteschlange [mehrere Karten gleichzeitig](QUEUE.md#mehrere-karten-gleichzeitig), bekommt jede einen eigenen Ordner. Hat die Karte **Projektordner** gewählt, arbeitet sie dort allein, sobald keine andere mehr läuft.
- Die Wahl startet nichts, legt nichts an und löscht nichts. Ein laufender Agent bleibt, wo er ist. Solange sie gespeichert wird, lässt sich an der Karte nichts starten. So arbeitet kein Lauf noch am alten Ort.

## Wenn es schon einen Ordner gibt

Dann bleibt dessen Basis. Wechselt die Karte in den Projektordner, bleibt der eigene Ordner erhalten und wird nicht benutzt.

Gibt es den Basisbranch nicht mehr, startet kein neuer Ordner. Branchloom weicht nicht auf einen anderen Branch aus, sondern nennt den fehlenden. Ein vorhandener Ordner bleibt benutzbar und kann dann einen anderen Branch zum Vergleichen bekommen.

## Im Team

Der Arbeitsordner bleibt eine Wahl dieses Geräts. Der **Basisbranch** gehört in einem Teamprojekt zur Karte und gilt für alle.

- Er wird erst mit **Für alle festlegen** gespeichert und startet nichts. Dafür braucht es das Recht, Aufgaben zu verwalten. An der Karte steht, wer ihn festgelegt hat.
- Festgelegt wird der Stand, auf dem der Branch in diesem Moment steht. So startet die Karte auf jedem Gerät von denselben Dateien. Steht der Branch später woanders, bietet die Karte den neuen Stand an und bleibt bis dahin beim alten.
- Mitglieder wählen aus den Branches des Projektordners auf ihrem eigenen Gerät. Ohne Projektordner können sie nur zum Stand des Projekts zurück. Der Stand muss auch auf dem Gerät des Team-Owners liegen, sonst lehnt der Teamserver ab.
- Mit festgelegter Basis arbeitet jeder Lauf im eigenen Ordner, auch beim Owner. Fehlt der Stand auf einem Gerät, startet dort nichts, und die Karte nennt Branch und Commit.
- Während ein Lauf arbeitet und solange auf dem Gerät des Owners ein Arbeitsordner der Karte liegt, bleibt die Basis.
- Was vor dem Teilen auf diesem Gerät gewählt war, gilt im Team nicht. Die Karte bietet es an.

Eine Folgekarte kann erst auf dem Ergebnis einer Vorgängerkarte aufbauen, wenn beide vom selben Commit starten. Karten mit gemeinsamer Absprache starten immer gemeinsam vom Stand des Projekts und können keine eigene Basis haben. Nutzt das Projekt verbundene Repositories, gilt deren bestätigter Stand. Welches Repository eine Karte nutzt, wählt weiter die Person, die startet.

## Grenzen

Der Arbeitsordner gehört nicht zum Projektexport. Starts, die über das Team kommen, benutzen immer den eigenen Ordner. Ein Ergebnis von einer anderen Basis lässt sich erst übernehmen, wenn der Projektordner des Owners auf diesem Commit steht. Ohne Git-Repository gibt es nur den Projektordner.
