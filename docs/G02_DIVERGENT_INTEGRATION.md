# Mehrere Karten gleichzeitig übernehmen

Arbeiten mehrere Agenten zugleich, starten ihre Karten vom selben Projektstand. Die erste lässt sich direkt übernehmen. Bei jeder weiteren ist das Projekt inzwischen weiter als die Karte. Branchloom führt dann beide Stände selbst zusammen, in einem eigenen Ordner und nie im Projekt.

## Ablauf

1. **Übernehmen** an der Karte oder unter [Ergebnisse](RESULTS.md). Braucht es eine Zusammenführung, legt Branchloom dafür einen Ordner mit eigenem Branch am aktuellen Projektstand an, holt die Karte dazu und speichert das Ergebnis dort als Commit.
2. Die Leiste sagt, dass seitdem Neues dazukam. Darunter steht, was zusammen herauskommt: der Vergleich des Ergebnisses mit dem aktuellen Projektstand.
3. Der eingestellte npm-Test läuft auf genau diesem Ergebnis. **Abbrechen** stoppt ihn. Ist noch kein Skript eingestellt, die `package.json` nennt aber eines namens `test`, fragt die Leiste einmal danach. Ein vorhandener Test muss bestehen. Hat das Projekt keinen, geht es [ohne Test](#ohne-automatischen-test) weiter.
4. **Geprüft, jetzt übernehmen** bestätigt Vergleich und Test in einem Klick und schreibt per `git merge --ff-only` ins Projekt.

Jede Karte geht für sich. Eine Karte mit Konflikt oder rotem Test hält keine andere auf. Nur während Git gerade schreibt, wartet die nächste kurz.

Der Commit trägt deine Git-Identität. Ist keine eingerichtet, steht dort Branchloom.

## Ohne automatischen Test

Viele Projekte haben keinen Test, der sich auf Knopfdruck starten lässt, etwa Spiele ohne `package.json`. Ihre zusammengeführten Ergebnisse lassen sich trotzdem übernehmen. Die Leiste warnt dann, dass niemand geprüft hat, ob beide Stände zusammen laufen. **Ordner öffnen** führt zum fertigen Ergebnis, damit du es vorher ausprobieren kannst. **Ohne Test übernehmen** ist die eigene Bestätigung dafür. Sie gilt nur für diese Karte und diesen Stand. Sind mehrere Karten fertig, bestätigst du sie [auf einmal](RESULTS.md#mehrere-karten-auf-einmal).

- Nennt die `package.json` nur andere Skripte, macht **Test eintragen** eines davon zum Test des Projekts.
- Ist ein Test eingestellt oder für diesen Stand schon einer durchgefallen, gibt es diesen Weg nicht.
- Von selbst übernimmt Branchloom nichts ohne Test. Für eingereichte Ergebnisse von Mitgliedern ist er immer nötig, auch ohne Zusammenführen. Hat das Projekt keinen, geht es nur mit derselben eigenen Bestätigung. Nimmt ein Ergebnis das Skript `test` aus der `package.json`, zählt weiter der Test des Projekts.

## Konflikt

Ändern Karte und Projekt dieselben Stellen, nennt die Leiste die Dateien. Gelöst wird im Ordner der Karte: Branchloom beginnt dort das Zusammenführen und sichert am Ende den Commit. Dazwischen müssen nur Dateien bearbeitet werden. Kein Agent braucht dafür Rechte für Git.

- **Vom Agenten lösen lassen** legt einen Auftrag als Entwurf ins Feld der Karte. Du schickst ihn selbst ab.
- **Selbst lösen** nennt die Dateien. **Ordner öffnen**, die markierten Stellen bearbeiten, speichern und **Gelöst, weiter** klicken. Steht dort noch eine Konfliktstelle, sagt die Leiste das sofort. Git-Befehle braucht es nicht.

Danach zeigt die Leiste, was aus beiden Ständen geworden ist, und **Übernehmen** geht den üblichen Weg mit Vergleich, Test und Bestätigung. Stehen noch Konfliktstellen in einer Datei, sagt die Leiste das und lässt nichts durch, auch wenn der Agent sich fertig gemeldet hat.

Manche Dateien kann Git nicht zusammenführen, etwa Bilder oder eine Datei, die eine Seite gelöscht hat. Die Leiste nennt sie und sagt, wessen Fassung gerade gilt. Soll die andere gelten, tausch die Datei im Ordner aus.

Kein Agent startet von selbst, und Branchloom hält bei jeder Konfliktstelle an, bis jemand sie gelöst hat.

## Abbruch, Neustart und neue Stände

- Bis zur Bestätigung bleibt das Projekt unverändert, bei jedem Abbruch und auch nach einem Absturz.
- **Abbrechen** entfernt den Ordner samt Branch, wenn darin nur steht, was Git selbst aus beiden Commits macht. Hat dort jemand etwas geändert, bleibt beides liegen.
- Bleibt ein solcher Ordner liegen, nach dem Abbrechen oder nach der Übernahme, steht er danach unter der Leiste der Karte. Sind darin nur Dateien, die Git ignoriert, etwa `node_modules` oder `.env`, nennt sie die Zeile und bietet **Ordner löschen** mit einer zweiten Bestätigung an. Verknüpfungen im Ordner verschwinden dabei, ihr Ziel bleibt. Hat jemand darin gearbeitet, lässt er sich dort nur öffnen.
- Der Versuch steht in der lokalen SQLite-Datei. Nach einem Neustart macht derselbe Klick dort weiter, wo es stehen blieb. Ein zweiter Ordner für dieselbe Karte entsteht nicht.
- Kommt vor der Bestätigung im Projekt oder an der Karte ein Commit dazu, gelten Bestätigung und Test nicht mehr. Der nächste Klick auf **Übernehmen** nimmt den neuen Stand dazu und behält, was du schon gelöst hast.
- **Zusammenführen abbrechen** bringt den Ordner der Karte auf ihren letzten Commit zurück. Hat schon jemand darin gearbeitet, fragt die Leiste vorher. Das bis dahin Gelöste bleibt in Git unter `refs/branchloom/stopped-merges/<Karten-ID>` liegen, dort steht immer der letzte Abbruch. Hat ein Agent im Ordner der Karte einen anderen Ordner verknüpft, verschwindet beim Zusammenführen und beim Abbrechen nur die Verknüpfung. Die Dateien dahinter bleiben, wie sie sind. Dasselbe gilt für **Worktree aktualisieren** und für den eigenen Ordner, in dem Branchloom eine Karte mit dem Projekt zusammenführt. Lässt sich eine Verknüpfung nicht lösen, ändert Branchloom nichts und sagt es.
- Wird die App mitten im Lösen geschlossen, macht die Karte danach an derselben Stelle weiter. Hatte Git erst einen Teil geschrieben, räumt Branchloom ihn beim nächsten Start weg, und die Karte ist wie vorher.
- Passt ein Ordner nicht mehr, etwa weil ein Commit aus der Karte oder dem Projekt verschwunden ist, bietet die Leiste **Neu zusammenführen** an.
- Nach der Übernahme verschwinden Ordner und Branch, sofern nichts anderes darin liegt. Was unter Windows gerade noch offen ist, räumt der nächste Start weg. Der Branch der Karte bleibt.

## Was vor dem Schreiben geprüft wird

Die Bestätigung gilt für Ergebniscommit, Zielcommit und Kartenstand. Der Ergebniscommit muss beide Stände enthalten, sein Ordner sauber sein, und er darf keine [offene oder ignorierte Datei im Projektordner](INTEGRATION_QUEUE.md#offene-dateien-im-projektordner) überschreiben. Unmittelbar vor `git merge --ff-only` prüft der Hauptprozess Belege, Karte, beide Commits, Zielbranch und offene Dateien erneut. Git-Hooks des Projekts laufen bei diesen Schritten nicht.

Sehr große Änderungen zeigt der Vergleich nur teilweise. Welche Dateien fehlen, steht mit Namen darüber, und **Ordner öffnen** führt zu ihnen.

Die [projektweite Automatik](INTEGRATION_QUEUE.md) führt selbst keine Stände zusammen. Eine so zusammengeführte Karte übernimmt sie erst, wenn ein Mensch den Vergleich bestätigt hat.

## Klickpfad prüfen

`npm run smoke:g02` übernimmt zwei synthetische Karten vom selben Ausgangsstand nacheinander, bricht die zweite einmal ab und prüft, dass davon nichts übrig bleibt. `npm run smoke:g02-staged` stellt nach, dass die App mitten im Zusammenführen geschlossen wurde, und geht mit einem Klick weiter. Beide benutzen erfundene Git-Projekte.
