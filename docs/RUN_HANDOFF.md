# Übergabe am Ende eines Laufs

Wenn ein Agent an einer Karte arbeitet, schreibt er am Ende eine kurze Übergabe für den nächsten: was jetzt anders ist, was beim Weiterbauen wichtig ist, was er geprüft hat und was noch offen ist. Branchloom ergänzt Commit, geänderte Dateien und Umfang selbst aus Git. Der nächste Lauf **derselben Karte** bekommt beides mit seinem [Startauftrag](CARD_CONTEXT.md#was-der-agent-beim-start-bekommt), ebenso eine [Karte, die darauf gewartet hat](#wenn-eine-andere-karte-darauf-aufbaut).

## Woher der Text kommt

- Ein einmaliger Codex-Lauf hängt die Übergabe an seine letzte Nachricht. Branchloom liest sie aus der Datei, in die Codex diese Nachricht schreibt.
- Jeder andere Agent bekommt im Auftrag eine Anleitung und schickt die Übergabe über dasselbe lokale Werkzeug wie [Rückfragen](AGENT_QUESTIONS.md). Es gilt nur für die eigene laufende Sitzung.
- Terminaltext wird nie ausgewertet. Schickt der Agent nichts, steht an der Karte **Kein Bericht vom Agenten**, und es bleiben die Angaben aus Git.
- Bei einer unabhängigen Prüfung und bei Karten mit einer Team-Absprache fragt Branchloom nicht nach einer Übergabe.

Alle vier Texte haben zusammen höchstens 1.600 Zeichen. Über das Werkzeug lehnt Branchloom längere Texte, erkannte Zugangsdaten und private Pfade ab und sagt dem Agenten den Grund, damit er es noch einmal versuchen kann. Eine letzte Nachricht lässt sich nicht wiederholen, dort wird gekürzt und Sensibles ausgeblendet. Pro Lauf gibt es eine Übergabe, eine spätere ersetzt die frühere.

## An der Karte

Unter **Terminal** steht **Übergabe** mit Agent, Zeit, den vier Texten und den Angaben aus Git. Bei mehreren Läufen lassen sich die letzten fünf wählen, die etwas hinterlassen haben. **Ändern** korrigiert die Texte, danach steht dort **Von dir geändert**. **Löschen** entfernt nur die Texte, die Angaben aus Git bleiben. Beides geht erst, wenn der Lauf beendet ist, und nicht an archivierten Karten.

Bricht ein Lauf ab, wird er gestoppt oder endet er mit einem Fehler, steht dort **Nicht abgeschlossen**. Der nächste Lauf erfährt das auch.

## Was der nächste Lauf bekommt

Die neueste Übergabe geht mit höchstens 1.500 Zeichen mit. Sie ist als ungeprüfter Bericht gekennzeichnet, nicht als Anweisung, und der Agent soll sie am Code prüfen. Liegt der genannte Commit nicht im Arbeitsordner, steht das dabei. In der Vorschau vor dem Start heißt der Teil **Früherer Lauf dieser Karte** und lässt sich abwählen. Beim [Agentenwechsel](AGENT_HANDOFF.md) erscheint er stattdessen als eigene Passage, die du bearbeiten kannst. Eine unabhängige Prüfung bekommt ihn nicht.

## Wenn eine andere Karte darauf aufbaut

Wartet eine Karte auf andere (siehe [Wartet auf](PARALLEL_RUNS.md#wartet-auf)), bekommt ihr Agent das Ergebnis dieser Vorgängerkarten mit, sobald sie fertig sind. Es zählen nur die Karten direkt davor, nicht deren eigene Vorgänger. Eine Karte ohne Verbindung bekommt nichts.

- Die drei zuletzt fertigen Vorgängerkarten stehen mit je höchstens 800 Zeichen darin: wann der Lauf fertig war, der Commit und ob er in diesem Arbeitsordner liegt, der Bericht und die geänderten Dateien. Weitere erscheinen nur mit ihrem Titel.
- Der Bericht gilt auch hier als ungeprüfte Angabe, nicht als Anweisung. Hast du ihn geändert oder den Auftrag der Vorgängerkarte nach dem Lauf, steht das dabei.
- Hat der Agent keinen Bericht hinterlassen, gehen nur die Angaben aus Git mit. Aus einem Lauf mit Fehler geht nichts mit. Einen gestoppten Lauf zählt Branchloom nur, wenn du die Vorgängerkarte selbst freigegeben hast.
- In der Vorschau heißt der Teil **Ergebnisse der Vorgängerkarten** und lässt sich abwählen.

### Wenn der Code der Vorgängerkarte fehlt

Ist die Arbeit einer Vorgängerkarte noch nicht im Arbeitsordner dieser Karte, fragt das Kartenfenster vor dem Start. **Erst übernehmen** öffnet die Vorgängerkarte dort, wo du ihren Ordner in das Projekt übernimmst. Ist nur der Arbeitsordner dieser Karte älter als das Projekt, führt **Erst aktualisieren** zu seiner Aktualisierung. **Trotzdem starten** geht auch, dann erfährt der Agent, welcher Code fehlt und dass er ihn nicht noch einmal bauen soll. Das gilt, bis sich an der Vorgängerkarte etwas ändert.

Ziehst du die Karte in eine Spalte, die sofort startet, oder klickst du auf **Freigeben und starten**, startet in diesem Fall nichts, die Karte bleibt, wo sie ist, und eine Meldung nennt den Grund. Im Kartengespräch, bei einem Agentenwechsel und in einem Workflow fragt Branchloom nicht nach, der Agent erfährt es aber. Karten mit einer Team-Absprache sind ausgenommen, dort regelt die Absprache die Reihenfolge.

## Grenzen

- **Geprüft, laut Agent** ist seine eigene Aussage. Sie belegt keinen Test, erfüllt kein [Abnahmekriterium](CARD_ACCEPTANCE.md) und gibt keine Karte frei.
- Die Dateiliste stammt aus dem Stand am Ende des Laufs. Lagen vorher schon Änderungen im Ordner, steht das dabei, denn sie lassen sich dann nicht sicher trennen. Gespeichert werden höchstens acht Dateinamen und die Gesamtzahl.
- Übergaben bleiben in der lokalen Datenbank dieses Geräts. Sie gehen nicht in ein [Projektpaket](PROJECT_PACKAGE.md), nicht ins Team und verschwinden mit der Karte.
