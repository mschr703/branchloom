# Mehrere Karten gleichzeitig übernehmen

Arbeiten mehrere Agenten zugleich, starten ihre Karten vom selben Projektstand. Die erste lässt sich direkt übernehmen. Bei jeder weiteren ist das Projekt inzwischen weiter als die Karte. Branchloom führt dann beide Stände selbst zusammen, in einem eigenen Ordner und nie im Projekt.

## Ablauf

1. **Übernehmen** an der Karte oder unter [Ergebnisse](RESULTS.md). Braucht es eine Zusammenführung, legt Branchloom dafür einen Ordner mit eigenem Branch am aktuellen Projektstand an, holt die Karte dazu und speichert das Ergebnis dort als Commit.
2. Die Leiste sagt, dass seitdem Neues dazukam. Darunter steht, was zusammen herauskommt: der Vergleich des Ergebnisses mit dem aktuellen Projektstand.
3. Der eingestellte npm-Test läuft auf genau diesem Ergebnis. **Abbrechen** stoppt ihn. Ist noch kein Skript eingestellt, fragt die Leiste einmal danach. Für zusammengeführte Ergebnisse ist der Test Pflicht.
4. **Geprüft, jetzt übernehmen** bestätigt Vergleich und Test in einem Klick und schreibt per `git merge --ff-only` ins Projekt.

Jede Karte geht für sich. Eine Karte mit Konflikt oder rotem Test hält keine andere auf. Nur während Git gerade schreibt, wartet die nächste kurz.

Der Commit trägt deine Git-Identität. Ist keine eingerichtet, steht dort Branchloom.

## Konflikt

Ändern Karte und Projekt dieselben Stellen, nennt die Leiste die Dateien.

- **Vom Agenten lösen lassen** nimmt die Karte aus der Reihe und legt einen Auftrag als Entwurf ins Feld der Karte. Du schickst ihn selbst ab. Der Agent holt darin den Projektstand in den Kartenbranch. Dafür braucht er `git merge` und `git commit`. Claude Code darf das in einem automatischen Lauf nur, wenn das Projekt ihm [Befehle erlaubt](WORKFLOW_STEPS.md#rechte-von-claude-code).
- Wer selbst löst, nimmt **Ordner öffnen**, behebt die Konflikte dort, stagt die Dateien und klickt **Gelöst, weiter**. Committen kannst du selbst, sonst macht es Branchloom. Stehen noch Konfliktmarken in einer Datei oder ist etwas nicht gestagt, geht es nicht weiter.

Kein Agent startet von selbst, und Branchloom wählt nie eine der beiden Seiten aus.

## Abbruch, Neustart und neue Stände

- Bis zur Bestätigung bleibt das Projekt unverändert, bei jedem Abbruch und auch nach einem Absturz.
- **Abbrechen** entfernt den Ordner samt Branch, wenn darin nur steht, was Git selbst aus beiden Commits macht. Hat dort jemand etwas geändert, bleibt beides liegen.
- Der Versuch steht in der lokalen SQLite-Datei. Nach einem Neustart macht derselbe Klick dort weiter, wo es stehen blieb. Ein zweiter Ordner für dieselbe Karte entsteht nicht.
- Kommt vor der Bestätigung im Projekt oder an der Karte ein Commit dazu, gelten Bestätigung und Test nicht mehr. Der nächste Klick auf **Übernehmen** nimmt den neuen Stand dazu und behält, was du schon gelöst hast.
- Passt ein Ordner nicht mehr, etwa weil ein Commit aus der Karte oder dem Projekt verschwunden ist, bietet die Leiste **Neu zusammenführen** an.
- Nach der Übernahme verschwinden Ordner und Branch, sofern nichts anderes darin liegt. Was unter Windows gerade noch offen ist, räumt der nächste Start weg. Der Branch der Karte bleibt.

## Was vor dem Schreiben geprüft wird

Die Bestätigung gilt für Ergebniscommit, Zielcommit und Kartenstand. Der Ergebniscommit muss beide Stände enthalten, sein Ordner sauber sein, und keine neue Datei darf eine ignorierte Datei im Projekt überdecken. Unmittelbar vor `git merge --ff-only` prüft der Hauptprozess Belege, Karte, beide Commits, Zielbranch und Arbeitsbaum erneut. Git-Hooks des Projekts laufen bei diesen Schritten nicht.

Sehr große Änderungen zeigt der Vergleich nur teilweise. Welche Dateien fehlen, steht mit Namen darüber, und **Ordner öffnen** führt zu ihnen.

Die [projektweite Automatik](INTEGRATION_QUEUE.md) führt selbst keine Stände zusammen. Eine so zusammengeführte Karte übernimmt sie erst, wenn ein Mensch den Vergleich bestätigt hat.

## Klickpfad prüfen

`npm run smoke:g02` übernimmt zwei synthetische Karten vom selben Ausgangsstand nacheinander, bricht die zweite einmal ab und prüft, dass davon nichts übrig bleibt. `npm run smoke:g02-staged` stellt nach, dass die App mitten im Zusammenführen geschlossen wurde, und geht mit einem Klick weiter. Beide benutzen erfundene Git-Projekte.
