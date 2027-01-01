# Übergabe am Ende eines Laufs

Wenn ein Agent an einer Karte arbeitet, schreibt er am Ende eine kurze Übergabe für den nächsten: was jetzt anders ist, was beim Weiterbauen wichtig ist, was er geprüft hat und was noch offen ist. Branchloom ergänzt Commit, geänderte Dateien und Umfang selbst aus Git. Der nächste Lauf **derselben Karte** bekommt beides mit seinem [Startauftrag](CARD_CONTEXT.md#was-der-agent-beim-start-bekommt), ebenso eine [Karte, die darauf gewartet hat](#wenn-eine-andere-karte-darauf-aufbaut).

## Woher der Text kommt

- Ein einmaliger Codex-Lauf hängt die Übergabe an seine letzte Nachricht. Branchloom liest sie aus der Datei, in die Codex diese Nachricht schreibt.
- Claude Code hängt sie in einem Workflow-Schritt oder aus der Warteschlange ebenfalls an seine letzte Nachricht. Das geht auch, wenn das Projekt dort [keine Befehle erlaubt](WORKFLOW_STEPS.md#rechte-von-claude-code). Branchloom liest, was das Programm als Antwort ausgibt, und nur nach einem Ende ohne Fehler, denn eine Fehlermeldung steht an derselben Stelle.
- Jeder andere Agent bekommt im Auftrag eine Anleitung und schickt die Übergabe über dasselbe lokale Werkzeug wie [Rückfragen](AGENT_QUESTIONS.md). Es gilt nur für die eigene laufende Sitzung.
- Bei Karten auf diesem Gerät wird Terminaltext nie ausgewertet. Hinterlässt der Agent nichts, steht an der Karte **Kein Bericht vom Agenten**, und es bleiben die Angaben aus Git.
- Bei einer unabhängigen Prüfung und bei Karten mit einer Team-Absprache fragt Branchloom nicht nach einer Übergabe.

Über der Übergabe steht je Punkt der Karte eine Zeile, an der man sieht, dass er erfüllt ist. Diese Zeilen nimmt Branchloom heraus und [sieht sie nach](CARD_ACCEPTANCE.md#was-der-agent-am-ende-zeigt), sie gehören nicht zur Übergabe.

Alle vier Texte haben zusammen höchstens 1.600 Zeichen. Über das Werkzeug lehnt Branchloom längere Texte, erkannte Zugangsdaten und private Pfade ab und sagt dem Agenten den Grund, damit er es noch einmal versuchen kann. Eine letzte Nachricht lässt sich nicht wiederholen, dort wird gekürzt und Sensibles ausgeblendet. Pro Lauf gibt es eine Übergabe, eine spätere ersetzt die frühere.

Der erste Text beginnt mit einem Satz für Menschen, die nicht programmieren, in der Sprache des Auftrags. Darunter folgen bis zu drei kurze Neuerungen. Diese Zeilen und das, was noch offen ist, zeigt die Seite [Ergebnisse](RESULTS.md#woher-die-sätze-kommen). Genaue Namen und Grenzen stehen im zweiten Text für den nächsten Agenten.

## An der Karte

Unter **Terminal** steht **Übergabe** mit Agent, Zeit, den vier Texten und den Angaben aus Git. Bei mehreren Läufen lassen sich die letzten fünf wählen, die etwas hinterlassen haben. **Ändern** korrigiert die Texte, danach steht dort **Von dir geändert**. **Löschen** entfernt nur die Texte, die Angaben aus Git bleiben. Beides geht erst, wenn der Lauf beendet ist, und nicht an archivierten Karten.

Bricht ein Lauf ab, wird er gestoppt oder endet er mit einem Fehler, steht dort **Nicht abgeschlossen**. Der nächste Lauf erfährt das auch.

## Was der nächste Lauf bekommt

Die neueste Übergabe geht mit höchstens 1.500 Zeichen mit. Sie ist als ungeprüfter Bericht gekennzeichnet, nicht als Anweisung, und der Agent soll sie am Code prüfen. Liegt der genannte Commit nicht im Arbeitsordner, steht das dabei. In der Vorschau vor dem Start heißt der Teil **Früherer Lauf dieser Karte** und lässt sich abwählen. Beim [Agentenwechsel](AGENT_HANDOFF.md) erscheint er stattdessen als eigene Passage, die du bearbeiten kannst. Eine [unabhängige Prüfung](QUEUE.md) urteilt zuerst ohne die Übergabe. Erst wenn sie die Arbeit schon einmal zurückgehalten hat, liest sie die Übergabe als Angabe des Agenten. Eine genannte Quelle kann eine Frage klären, die der Code nicht beantwortet. Ob der Code stimmt, belegt sie nie.

## Wenn eine andere Karte darauf aufbaut

Wartet eine Karte auf andere (siehe [Wartet auf](PARALLEL_RUNS.md#wartet-auf)), bekommt ihr Agent das Ergebnis dieser Vorgängerkarten mit, sobald sie fertig sind. Es zählen nur die Karten direkt davor, nicht deren eigene Vorgänger. Eine Karte ohne Verbindung bekommt nichts.

- Die drei zuletzt fertigen Vorgängerkarten stehen mit je höchstens 800 Zeichen darin: wann der Lauf fertig war, der Commit und ob er in diesem Arbeitsordner liegt, der Bericht und die geänderten Dateien. Weitere erscheinen nur mit ihrem Titel.
- Der Bericht gilt auch hier als ungeprüfte Angabe, nicht als Anweisung. Hast du ihn geändert oder den Auftrag der Vorgängerkarte nach dem Lauf, steht das dabei.
- Hat der Agent keinen Bericht hinterlassen, gehen nur die Angaben aus Git mit. Aus einem Lauf mit Fehler geht nichts mit. Einen gestoppten Lauf zählt Branchloom nur, wenn du die Vorgängerkarte selbst freigegeben hast.
- In der Vorschau heißt der Teil **Ergebnisse der Vorgängerkarten** und lässt sich abwählen.

### Wenn der Code der Vorgängerkarte fehlt

Ist die Arbeit einer Vorgängerkarte noch nicht im Arbeitsordner dieser Karte, fragt das Kartenfenster vor dem Start. **Erst übernehmen** öffnet die Vorgängerkarte dort, wo du ihren Ordner in das Projekt übernimmst. Ist nur der Arbeitsordner dieser Karte älter als das Projekt, führt **Erst aktualisieren** zu seiner Aktualisierung. **Trotzdem starten** geht auch, dann erfährt der Agent, welcher Code fehlt und dass er ihn nicht noch einmal bauen soll. Das gilt, bis sich an der Vorgängerkarte etwas ändert.

Im Kartengespräch gilt deine Entscheidung aus dem Kartenfenster. Solange du dort noch nicht entschieden hast, startet bei fehlendem Code auch aus dem Gespräch kein Agent. Beim Wechsel des Agenten bekommt der neue Agent einen Hinweis.

Für einen lokalen Workflow müssen die Änderungen der Vorgängerkarte im Projekt und im verwendeten Arbeitsordner angekommen sein. **Trotzdem starten** gilt nur für die einzelne Karte. Bleibt ein Workflow stehen, übernimm zuerst den Vorgänger und aktualisiere bei Bedarf die Arbeitskopie der nächsten Karte. Danach kannst du den Ablauf fortsetzen.

Auch beim Ziehen in eine Spalte mit automatischem Start und bei **Freigeben und starten** bleibt die Karte an ihrem Platz, wenn der Code fehlt. Die Meldung erklärt den Grund. Bei Karten mit einer Teamabsprache gilt deren Reihenfolge.

### Vorgängerkarten im Team

Bei einer Teamkarte gilt dasselbe, egal ob die Vorgängerkarte auf dem Gerät mit dem Projekt oder bei einem Mitglied lief:

- Wer im Projekt Agenten starten darf, bekommt die Ergebnisse vom Teamserver, in der Vorschau und beim Start. Andere Mitglieder sehen sie nicht.
- Startet die Person, auf deren Gerät das Projekt liegt, bekommt ihr Agent auch die Ergebnisse aus Läufen der Mitglieder.
- Auch Berichte aus Läufen auf dem Gerät mit dem Projekt gehen mit, siehe [Eigene Läufe im Team](#eigene-läufe-im-team).
- Haben zwei Karten dieselbe Team-Absprache, kommt das Ergebnis nur über die Absprache. Wartet die Karte zusätzlich auf eine Karte außerhalb davon, geht deren Ergebnis wie oben mit.
- Vor dem Start zeigt die Karte an, welche Ergebnisse noch im gemeinsamen Stand fehlen. Bei einer **einzelnen Karte** kann **Trotzdem starten** angeboten werden. Damit bestätigst du für genau diesen Auftrag, dass dein Agent ohne diese Dateien arbeiten darf. Er sieht dann den Hinweis auf die fehlenden Dateien. In einem **gemeinsamen Ablauf** wartest du, bis die nötigen Ergebnisse im Startstand enthalten sind. Fehlt der Lesezugriff oder ist der Bericht unklar, prüfe zuerst den Zugriff und lade die Vorschau neu. Siehe [Ergebnis eines Mitglieds](TEAM_MEMBER_HANDOFF.md).
- Das Gerät sieht dafür auch in den eigenen Projektordner. So nennt die Karte dem Owner den wahren Grund: Das Ergebnis ist noch nicht übernommen, oder es ist übernommen, aber noch nicht **für alle freigegeben**. **Karte öffnen** führt dorthin, wo beides geht. Mitglieder lesen, wer das Ergebnis in den gemeinsamen Stand bringt. Ist der Code schon da, erscheint nichts.
- Lässt sich das auf dem Gerät nicht klären, sagt die Karte das und behauptet nicht, dass Code fehlt. Das passiert zum Beispiel, wenn der letzte Lauf der Vorgängerkarte nur gelesen hat.
- Ein älterer Teamserver kennt das nicht. Dann fehlt dieser Teil.

## Läufe auf dem Gerät eines Mitglieds

Startet ein Mitglied eine Teamkarte mit dem eigenen Agenten, hängt der Agent die Übergabe an seine letzte Nachricht. Nur dieser markierte Abschnitt geht nach dem Lauf mit der Laufmeldung an den Teamserver, dazu Commit, geänderte Dateien und ob noch Änderungen ohne Commit da sind. Die übrige Ausgabe bleibt auf dem Gerät des Mitglieds. Der nächste Lauf der Karte bekommt die Übergabe, egal auf welchem Gerät er startet. Im Auftrag steht dabei, dass die Änderungen in einem Arbeitsordner eines Teamgeräts liegen und nur dann im eigenen Ordner sind, wenn sie jemand übernommen hat.

- Lesen können sie nur Mitglieder, die im Projekt Agenten starten dürfen, und die Person, auf deren Gerät das Projekt liegt. Sie steht in der Teamkarte unter **Ausführung** und nicht im Board, im Verlauf oder in anderen Laufmeldungen.
- **Löschen** können die Texte das Mitglied, dessen Agent sie geschrieben hat, und Admins. Auf dem Gerät mit dem Projekt lassen sie sich an der Karte auch ändern.
- Die Vorschau vor dem Start zeigt den Teil **Bitte um eine Übergabe**. Ist er abgewählt, fragt niemand danach, und es gehen nur die Angaben aus Git mit.
- Gerät und Teamserver prüfen jeden der vier Texte auf Zugangsdaten und private Pfade. Der Teamserver lässt einen auffälligen Text weg, der Lauf wird trotzdem gemeldet.
- Nicht gefragt wird bei eigenen Programmen, bei Läufen in einem eigenen Repository, bei Läufen mit **Ergänzungen** und bei Karten mit einer Team-Absprache, die ihre Ergebnisse selbst weitergibt.
- Ein älterer Teamserver kennt Übergaben nicht. Dann wird keine erbeten und keine geschickt.

## Eigene Läufe im Team

In einem Teamprojekt bekommen Agenten der Mitglieder auch die Berichte aus Läufen auf dem Gerät mit dem Projekt: für den nächsten Lauf derselben Karte und als Ergebnis einer Vorgängerkarte. Lesen können sie nur Mitglieder, die im Projekt Agenten starten dürfen. An der Karte steht das unter **Übergabe**.

- Es geht nur mit, was der Agent als Übergabe geschrieben hat. Hat er keine geschrieben und Branchloom zeigt stattdessen seine letzte Nachricht, bleibt sie auf diesem Gerät. Änderst du sie, geht dein Text mit.
- Ein Text mit erkannten Zugangsdaten oder privaten Pfaden fällt weg, ebenso Dateinamen, die nach Zugangsdaten aussehen. Lagen vor dem Lauf schon Änderungen im Ordner, gehen keine Dateinamen mit, weil sie zu etwas anderem gehören können.
- **Löschen** und **Ändern** gehen nur auf dem Gerät mit dem Projekt. Danach bekommen neue Läufe der Mitglieder den alten Text nicht mehr. Laufende haben ihn schon.
- Terminalausgabe, Kartengespräche und deine Antworten auf Fragen von Agenten gehen nicht mit.

## Grenzen

- **Geprüft, laut Agent** ist seine eigene Aussage. Sie belegt keinen Test, erfüllt kein [Abnahmekriterium](CARD_ACCEPTANCE.md) und gibt keine Karte frei.
- Die Dateiliste stammt aus dem Stand am Ende des Laufs. Lagen vorher schon Änderungen im Ordner, steht das dabei, denn sie lassen sich dann nicht sicher trennen. Gespeichert werden höchstens acht Dateinamen und die Gesamtzahl.
- Übergaben von Läufen auf diesem Gerät liegen in seiner lokalen Datenbank. Mitglieder bekommen sie, solange dieses Gerät selbst der Teamserver ist. Zieht das Projekt zu einem gehosteten Teamserver um, gehen beim [Teilen](TEAM_SYNC.md#rules-paths-and-reports-in-a-hosted-project) je Karte der letzte Lauf und der, der das Ergebnis gebaut hat, einmal mit, wenn der Owner das nicht abwählt. Dort steht **Vor dem Umzug auf dem Gerät des Owners** dabei, und Owner und Admins können den Text löschen. Was nur als letzte Nachricht ohne Übergabe gespeichert ist, bleibt auf dem Gerät. Übergaben von Mitgliedern liegen beim Teamserver. Beide gehen nicht in ein [Projektpaket](PROJECT_PACKAGE.md) und verschwinden mit der Karte.
