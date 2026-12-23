# Arbeitsumgebung je Karte

Unter **Agent** in der Karte steht, wo der nächste Lauf arbeitet und was das bedeutet, bevor etwas startet.

| Arbeitsordner | Was passiert |
| --- | --- |
| Vorgabe | Es gelten die [Git-Vorgaben](GIT_DEFAULTS.md) des Repositories. In Klammern steht, was das gerade heißt. Eine Karte, die schon gelaufen ist, bleibt bei ihrer letzten Art, wenn die Vorgabe eigene Ordner vorsieht. |
| Eigener Ordner | Der Agent bekommt einen [eigenen Git-Worktree](WORKTREES.md) mit eigenem Branch. Der Projektordner bleibt unberührt. |
| Projektordner | Der Agent ändert die Dateien direkt im Projektordner. Gleichzeitig kann dort keine zweite Karte arbeiten. |

Für einen neuen eigenen Ordner lässt sich ein anderer **Basisbranch** wählen. Dort startet der Branch der Karte, und damit vergleichen [Diff und Kommentare](DIFF_REVIEW.md), die Prüfung auf Überschneidungen, das Aktualisieren und das Aufräumen. Übernommen wird weiter nur in den Branch, der im Projektordner offen ist.

## Wo die Wahl gilt

- Beim Start an der Karte und in Spalten, die beim Verschieben starten. Der Dialog zum Verschieben nennt den Ordner, wenn die Karte ihn selbst gewählt hat.
- In einem Workflow oder einer Warteschlange für Schritte, die keinen eigenen Ordner verlangen. Hat die Karte **Eigener Ordner** gewählt, arbeiten auch diese Schritte dort. Ein Schritt mit eigenem Ordner behält ihn immer. Ein bestätigter Plan bleibt, wie er bestätigt wurde.
- Die Wahl startet nichts, legt nichts an und löscht nichts. Ein laufender Agent bleibt, wo er ist.

## Wenn es schon einen Ordner gibt

Dann bleibt dessen Basis. Wechselt die Karte in den Projektordner, bleibt der eigene Ordner erhalten und wird nicht benutzt.

Gibt es den Basisbranch nicht mehr, startet kein neuer Ordner. Branchloom weicht nicht auf einen anderen Branch aus, sondern nennt den fehlenden. Ein vorhandener Ordner bleibt benutzbar und kann dann einen anderen Branch zum Vergleichen bekommen.

## Grenzen

Die Wahl liegt nur auf diesem Gerät und gehört nicht zum Projektexport. Starts, die über das Team kommen, benutzen immer den eigenen Ordner. Ohne Git-Repository gibt es nur den Projektordner.
