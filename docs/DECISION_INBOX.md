# Decision Inbox

Die Ansicht **Entscheidungen** startet mit offenen Prüfungen aus dem aktiven Projekt. Über **Alle Projekte** kann man ausdrücklich zur projektübergreifenden Liste wechseln; **Dieses Projekt** zeigt wieder die gewohnte Projektansicht. Pausen und Unterbrechungen der Projektansicht stammen aus gespeicherten Zuständen im Projekt-Snapshot:

Im aktiven Projekt stehen außerdem [Fragen laufender Kartenagenten](AGENT_QUESTIONS.md) mit Sitzung und Auftragsrevision. Zwei Fragen verschiedener Karten können nach bewusster Auswahl dieselbe Antwort erhalten. Terminalzustellung und inhaltliche Übernahme werden getrennt ausgewiesen. Die projektübergreifende Sammelansicht enthält diese Fragen noch nicht.

Hat ein Agent oder der Manager aus deiner Korrektur eine [Projektregel vorgeschlagen](REVIEW_RULES.md#vorschläge-aus-korrekturen), steht sie hier zum Übernehmen, Ändern oder Verwerfen. Hat der Manager in deiner Nachricht eine Entscheidung erkannt, steht sie hier zum [Merken](#eigene-entscheidungen). Solche Vorschläge halten nichts auf und zählen deshalb nicht in der Zahl an **Entscheidungen**.

Ist nirgends etwas offen, steht dort nur ein Block **Nichts zu entscheiden**. Agentenfragen, Prüfungen, Teamfreigaben und Widersprüche melden sich also nicht einzeln als leer. Lädt ein Teil noch oder scheitert er, behauptet die Seite nicht, dass nichts offen ist. Ein erledigter Eintrag verlässt die Liste, und die übrigen rücken nach.

- pausierte Workflows mit Grund **Freigabe**, **manueller Schritt**, **Review** oder **vom Nutzer pausiert**;
- eine pausierte To-Do-Warteschlange mit ihrem gespeicherten Pausengrund und, falls vorhanden, ihren begonnenen Karten.
- Karten, die die laufende Warteschlange [zur Seite gelegt hat](QUEUE.md#mehrere-karten-gleichzeitig), mit dem Grund. Dazu gehören fertige Karten, deren automatischer Test oder deren Browser-QA nicht bestanden ist. Ist der Lauf gescheitert oder unterbrochen, steht [**Noch einmal versuchen**](QUEUE.md#eine-karte-noch-einmal-versuchen) direkt am Eintrag.
- beim App-Neustart unterbrochene Karten-Agentensitzungen mit gespeicherter Ausgabe und noch offener Prüfung.
- Karten, deren selbst gestarteter Agent fertig ist und auf dich wartet, je Lauf einmal. Der Eintrag verschwindet, sobald du das Ergebnis übernimmst, die Karte abschließt oder ein neuer Lauf beginnt. **Alle Projekte**, die Glocke und **Ergebnisse** zählen dieselben Läufe. Nicht dabei sind Läufe, die in Roblox Studio oder direkt im Projektordner gearbeitet haben, denn dort ist die Arbeit schon an ihrem Platz. Wer von Hand mit Git zusammenführt, schließt die Karte danach selbst ab.

Im Team kommt dazu, was unter **Erstellen** aufgenommen wurde und noch auf ein **Passt** wartet, mit Bild, Karten und dem Namen dessen, der es gemacht hat. **Passt** und **Noch nicht** gibt es direkt am Eintrag, und nur, wer das sagen darf, sieht ihn. Auf dem Gerät, auf dem das Projekt liegt, nennen auch **Alle Projekte** und die Glocke diese Einträge und führen hierher. Mehr dazu unter [Immer erst prüfen](CREATIONS.md#immer-erst-prüfen).

Was ein Mitglied geschickt hat, sieht der Owner als **Fertige Ergebnisse**. **Ansehen** öffnet die Karte beim Vergleich, dort wird auch übernommen. Auf dem Gerät, auf dem das Projekt liegt, nennen auch **Alle Projekte** und die Glocke diese Ergebnisse. Mehr dazu unter [Ergebnis übernehmen](TEAM_MEMBER_HANDOFF.md#adopt-a-result).

Möchte ein Mitglied eigene Agenten starten und darf es noch nicht, fragt es auf der Teamseite oder an einer Karte mit **Freigabe anfragen**. Beim Owner steht die Anfrage dann unter **Anfragen**, mit **Freigeben** und **Nicht jetzt**. Das Mitglied sieht die Antwort an derselben Stelle, kann die Anfrage vorher zurückziehen und nach einem **Nicht jetzt** noch einmal fragen. Andere Mitglieder sehen Anfragen nicht. Die Glocke nennt sie auch dann, wenn das Team woanders liegt, dort nur für das geöffnete Projekt. Kennt ein älterer Teamserver Anfragen noch nicht, bereitet der Knopf wie bisher eine Nachricht im Teamchat vor.

## Alle lokalen Projekte

Der optionale Modus liest offene Quellen aller in dieser lokalen Branchloom-Datenbank registrierten Projekte: pausierte Workflows und Warteschlangen, noch nicht quittierte unterbrochene Agentensitzungen, Kommentare zu offenen Plänen oder aktiven Karten sowie fehlgeschlagene oder abgebrochene Karten-Browser-QA. Jeder Eintrag nennt den Projektnamen. **Quelle öffnen** wechselt zum zugehörigen Projekt und öffnet dort den konkreten Workflow, die Queue, Sitzung, den Plan, Diff-Kommentar oder QA-Bericht. Ein inzwischen gelöschtes Projekt oder eine entfernte Quelle kann nicht geöffnet werden.

Hat ein Workflow vor dem Agentenstart einen Fehler ausgelöst, nennt der projektübergreifende Eintrag den gespeicherten begrenzten Fehlertext. Die Workflow-Karte zeigt denselben Grund nach einem App-Neustart; die Inbox startet beim Öffnen keinen erneuten Versuch.

Suche und Grundfilter laufen über die gespeicherten Quellen aller Projekte. Die Datenbank liefert höchstens 100 Treffer pro Seite; ältere Treffer werden nur auf Klick geladen. Nach 10.000 Treffern wird die Liste begrenzt und bittet um eine engere Suche. **Als geprüft markieren** quittiert bei Kommentar und QA nur den jeweiligen Inbox-Eintrag unter dessen eigener Projekt-ID. Der Hauptprozess prüft diese Zuordnung erneut. Der Modus genehmigt keinen Schritt, startet keine Queue oder Agentensitzung und sendet keine Projektdaten nach außen. Solange die Ansicht geöffnet und das App-Dokument sichtbar ist, liest sie die erste Seite alle 15 Sekunden erneut; beim Wiederanzeigen prüft sie sofort. Suche und Grundfilter bleiben gesetzt. Nach dem Laden älterer Seiten bleiben diese für ruhiges Lesen stehen: Änderungen an der ersten Seite zeigen dann **Liste aktualisieren** statt die Position still zurückzusetzen. Änderungen ausschließlich auf älteren Seiten erkennt diese kurze Prüfung nicht.

Die Einträge sind eine lokal gespeicherte Übersicht, keine vollständige Aufgaben- oder Agentenfrage-Historie. Der aktive Projektmodus bleibt für ausführliche Kontextangaben zu Pausen und Unterbrechungen erhalten.

## Team-Planungsanträge im Quellstand nach v0.1.7

Neben den lokalen Einträgen liest **Alle Projekte** offene Whiteboard-Planungsanträge aus verbundenen Team-Koordinatoren. Nur Projekte, in denen der angemeldete Teamzugang aktuell `accept_plan` besitzt und Owner oder Projekt-Admin ist, erscheinen. Jeder Treffer nennt Projekt, Workspace-Kennung, Antragsteller und Entwurfsquelle; **Antrag prüfen** öffnet genau den gespeicherten Workspace, das Projekt und den Antrag im Team-Bereich. Die Inbox selbst bestätigt oder verwirft nichts. Rechte, Entwurf und Revision werden vor einer späteren Entscheidung erneut geprüft.

Diese Team-Abfrage ist bewusst begrenzt: höchstens zwölf gespeicherte Workspaces, vierzig Projekte, hundert angezeigte Anträge und drei gleichzeitige Koordinator-Anfragen. Ein kurzer Gesamtabbruch zeigt bereits geprüfte Ergebnisse und kennzeichnet fehlende oder nicht erreichbare Bereiche ausdrücklich. Eine manuelle Aktualisierung und eine Prüfung alle dreißig Sekunden bei sichtbarer App lesen die Rechte erneut; bei Verlust des Zugriffs verschwinden ältere Ergebnisse. Suche und Grundfilter verändern nur die angezeigte Liste. Team-Anträge liegen nicht als lokale `GlobalInboxItem`-Kopien vor und werden nicht durch **Als geprüft markieren** erledigt. Der Quellstand ist noch nicht im veröffentlichten v0.1.7-Installer; zwei physische Team-Geräte sind nicht abgenommen.

## Aktives Projekt

Zusätzlich liest die Ansicht gespeicherte Planzeilen- und Diff-Kommentare aus der lokalen Datenbank. Sie zeigt nur Kommentare zu einem **offenen** Plan oder einer **nicht archivierten** Karte des aktiven Projekts, solange sie in der Inbox nicht ausdrücklich als geprüft markiert wurden. Jeder Eintrag nennt Kommentar, Quelle und Zeit. **Plan öffnen** wählt den gespeicherten Plan unter Workflows aus und setzt den Tastaturfokus auf ihn. **Kommentar öffnen** führt zur betroffenen Karte, öffnet den Diff-Review-Bereich und fokussiert den gewählten Kommentar. Gespeicherte Kommentare bleiben auch ohne verfügbaren Worktree in der Review-Historie lesbar. Ein Diff-Kommentar kann sich auf einen älteren Stand beziehen.

Die Inbox lädt jeweils höchstens 100 passende Review- oder QA-Einträge, zeigt weitere Treffer an und lädt ältere auf Klick nach. Die Suche fragt die gespeicherte Quelle über alle offenen Einträge des aktiven Projekts ab, nicht nur über die erste Seite. Nach einer Quittierung beginnt die Liste wieder bei der ersten Seite; ältere Einträge bleiben über **Ältere Einträge laden** erreichbar. Offene Review- und QA-Quellen werden bei sichtbarer Ansicht alle 15 Sekunden und nach dem Wiederanzeigen erneut gelesen. Bei nachgeladenen älteren Seiten wird eine Änderung auf der ersten Seite angeboten, statt die Liste während des Lesens zu ersetzen. Pausen und Unterbrechungen werden weiterhin aus dem begrenzten Projekt-Snapshot gefiltert.

Fehlgeschlagene oder abgebrochene **lokale Karten-Browser-QA-Berichte** erscheinen in derselben begrenzten Liste, solange ihre Karte aktiv und der Bericht vorhanden ist. Ein Eintrag nennt Karte, Abschlusszeit, geprüfte Route, Status sowie Zahl und erste Meldung der gespeicherten Diagnosen oder die Abbruchnotiz. **Bericht öffnen** führt zur konkreten Karte, klappt genau diesen Bericht auf und setzt den Tastaturfokus darauf. Die Suche und **Ältere Einträge laden** umfassen auch diese Berichte. Erfolgreiche Prüfungen erscheinen nicht als offene Entscheidung. Das Löschen eines alten Berichts durch das 20er-Kartenlimit entfernt auch seinen Inbox-Eintrag und eine dazu gespeicherte Quittierung.

**Als geprüft markieren** speichert nur eine lokale Inbox-Quittierung. Originalkommentar und QA-Bericht bleiben erhalten; es wird kein Feedback an einen Agenten gesendet, kein Plan angenommen, kein Workflow freigegeben und keine Karte verschoben. Ein ersetzter oder übernommener Plan sowie eine archivierte Karte verlassen die offene Inbox automatisch. Ein erneutes Öffnen des ursprünglichen Plans, Reviews oder Kartenberichts zeigt die Quelle weiterhin. Automatische QA-Ausführung bleibt offen.

Bewusst übersprungene Queue-Workflows erscheinen nicht mehr als offene Freigabe. Laufende, fertige und ungestartete Workflows erzeugen ebenfalls keinen Inbox-Eintrag. Eine Ausnahme ist eine fertige Queue-Karte, deren Prüfung nicht bestanden ist. Ihr Eintrag entfällt, wenn du die Karte verschiebst, archivierst oder ihr Ergebnis übernimmst. Die Anzeige aktualisiert sich mit dem Projekt-Snapshot, auch nach einem Neustart.

**Zum Workflow** öffnet die betroffene Workflow-Karte; **Zum Board** führt zur Automatik am Board.

## Direkt entscheiden

Was an der Quelle ein einziger Klick ist, geht auch an der Zeile. Es sind dieselben Aufrufe mit denselben Prüfungen im Hauptprozess, und jeder Klick gilt für genau den Stand, der gerade zu sehen ist. Hat sich der Schritt oder die Karte inzwischen geändert, wird die Entscheidung abgelehnt und die Zeile bleibt stehen.

- **Schritt freigeben**, **Schritt abschließen**, **Fortsetzen** und **Schritt erneut starten** an einem pausierten Workflow. Hat ein unabhängiger Review nicht freigegeben, heißt der Knopf [**Nachbessern lassen**](QUEUE.md#wenn-der-review-nicht-freigibt). Vor einem Neustart steht in der Zeile, dass sich Arbeit oder externe Aktionen wiederholen können. Schritte aus einem Workflow-Plan gehören nicht dazu, weil dort zuerst Auftrag und Agentenprofil geprüft werden. Ist das Projekt pausiert, fehlt der Knopf ebenfalls.
- **Freigeben und starten** und **Freigeben und nach … verschieben** an einer Karte, deren [Spaltenregel](PHASE_RULES.md) eine Freigabe verlangt. Startet in der nächsten Spalte ein Agent, steht das dabei.
- **Jetzt fortsetzen** und **Nicht fortsetzen** nach dem Nutzungslimit.
- **Automatik fortsetzen** öffnet dasselbe Fenster wie am Board. Eingeschaltet wird sie erst nach der Prüfung darin.
- **Karte archivieren** an einer Karte, die der Manager angelegt hat, nach einer Rückfrage. In Teamprojekten geht das nur am Board.

Fertige Karten öffnet die Liste nur. Ob ihr Ergebnis ins Projekt kommt, entscheidest du an der Karte.

## Eigene Entscheidungen

Branchloom merkt sich, was du entschieden hast, wann und warum. Eine Entscheidung kommt auf drei Wegen dazu:

- **Entscheidung festhalten** speichert einen Satz und auf Wunsch den Grund. Ein angefangener Text bleibt stehen, wenn du die Seite wechselst.
- Entscheidest du etwas im [privaten Gespräch mit dem Manager](PROJECT_CHAT.md#remembering-a-decision), steht unter seiner Antwort **Als Entscheidung merken?** mit deinen eigenen Worten. **Merken** speichert sie, **Ändern** lässt dich den Satz vorher umschreiben, **Nicht merken** legt den Vorschlag weg. Bis dahin gilt er für keinen Agenten. Derselbe Vorschlag steht auch hier.
- Deine Antwort auf die [Frage eines Agenten](AGENT_QUESTIONS.md) zählt von selbst als Entscheidung zu ihrer Karte. Sie steht im Verlauf der Agentenfragen und nicht noch einmal in dieser Liste. Genauso zählt deine Antwort auf eine [Rückfrage vor dem Start](START_QUESTIONS.md), sie steht an der Karte.

Eine gemerkte Entscheidung ist eine gewöhnliche Notiz mit dem Schlagwort `entscheidung` in Memory. Ein Klick öffnet sie. Sie übersteht deshalb auch den Export und Import der Notizen.

**Ersetzen:** Passt eine frühere Entscheidung zum Thema, fragt das Formular **Ersetzt sie eine frühere?**. Nichts ist vorausgewählt. Die ersetzte Entscheidung bleibt unter **ersetzt** aufklappbar, mit Datum und der neueren, die an ihre Stelle trat. Ihre Notiz bekommt das Schlagwort `ersetzte entscheidung`, und die neue verweist auf sie. **Gilt wieder** holt sie zurück. Die neuere bleibt dann auch bestehen.

**Wer davon weiß:** Der Manager bekommt im privaten Gespräch deine geltenden Entscheidungen, auch beim Ausarbeiten einer Aufgabe, und fragt dasselbe nicht noch einmal. Ein Agent bekommt beim Start höchstens fünf, und nur solche, die [zu seiner Karte passen](CARD_CONTEXT.md#was-der-agent-beim-start-bekommt). Ersetzte bekommt keiner mehr.

Alles bleibt auf diesem Gerät. Ist ein Projekt mit einem Team geteilt, gelten dort nur die [Entscheidungen des Teams](#entscheidungen-des-teams). Was du vorher für dich festgehalten hast, bleibt in Memory. Der Manager und die Agenten bekommen es im Teamprojekt nicht, weil andere sehen können, was daraus wird.

### Wenn sich eine Vorgabe während der Arbeit ändert

Prüfe vor dem Merken, für welche Karten die Entscheidung gilt und welche frühere Vorgabe sie ersetzt. Eine Ersetzung übernimmt auch die Verknüpfungen der früheren Entscheidung.

| Nach dem Start geändert | Das Ergebnis des älteren Laufs |
|---|---|
| Eine Projektregel oder das bestätigte Design | wartet, bei allen Karten |
| Eine Projektregel [nur fürs Gespräch](REVIEW_RULES.md#wofür-eine-regel-gilt) | wartet nicht, vor der Übernahme steht ein Hinweis |
| Der Stil | wartet, bei allen Karten, für die er gilt |
| Eine Entscheidung zu dieser Karte oder zu einer, auf der sie aufbaut | wartet |
| Eine Entscheidung mit gleichem Schlagwort, einem Verweis oder mehreren gemeinsamen Wörtern | wartet |
| Eine Entscheidung, die mit der Karte nur ein einziges Wort gemeinsam hat | wartet nicht, vor der Übernahme steht ein Hinweis |
| Die Freigabe einer Quelle, mit der der Lauf gearbeitet hat | wartet, auch wenn du sie danach neu freigibst |

Alle anderen Karten gehen weiter. Ein gemeinsames Wort allein beweist nichts: „Die Lampen am Fenster sind gelb“ kann eine Karte „Kamera am Fenster“ betreffen, muss es aber nicht. Das entscheidest du beim Übernehmen. Formen eines Worts wie „Lampe“ und „Lampen“ zählen als eins, ein Wort von vielen Karten zählt mit. In einem geteilten Teamprojekt wartet das Ergebnis auch bei einem einzelnen Wort. Eine Regel, die du aus- und unverändert wieder einschaltest, ist keine Änderung, und ihr Platz in der Liste auch nicht. Neue oder archivierte Karten halten ein fertiges Ergebnis nur zurück, wenn dadurch eine Entscheidung mit mehreren gemeinsamen Wörtern zum ersten Mal passt. Der Agent hatte sie dann nicht bekommen.

An der Karte steht im Wortlaut, was neu ist, was geändert wurde und was nicht mehr gilt, bei einer Entscheidung auch, wofür sie gilt. Hast du den früheren Wortlaut gelöscht, steht nur da, dass etwas weggefallen ist. **Neuen Lauf vorbereiten** legt daraus einen Auftrag im Feld der Karte ab, gestartet wird er von Hand. Kommt etwas dazu, während du das Ergebnis ansiehst, wird nichts übernommen. Branchloom zeigt es dir und fragt neu.

Ein lokal gestarteter Agent kann geänderte Vorgaben über sein Fragewerkzeug vor der Arbeit und vor dem Abschluss abrufen. Dafür braucht er einen aktiven Kartenlauf mit Startpaket. Ausgelassene Entscheidungen bleiben draußen. Bei mehr als fünf verknüpften Entscheidungen, zu langen Inhalten oder möglichen Zugangsdaten liefert das Werkzeug keine Teilliste aus. Branchloom schreibt keine Anweisungen in ein laufendes Terminal. Eine Entscheidung mit nur einem gemeinsamen Wort bekommt der Agent als Hinweis, ohne darauf antworten zu müssen. An der Karte bleibt sie stehen, denn ein Abruf sagt nichts über das Ergebnis. Gilt sie später nicht mehr, erfahren es der Agent beim nächsten Abruf und du an der Karte. Bei mehr als fünf solchen Hinweisen sagt ihm Branchloom, dass du die übrigen prüfen sollst.

Im privaten Gespräch kann der Manager für bis zu zwölf betroffene Karten den letzten Stand nennen. Er unterscheidet einen ausstehenden Abruf, den Abruf selbst und die Antwort des Agenten. Eine offene Frage oder ein Hindernis bleibt offen. Ein fehlender Abruf sagt nichts darüber aus, ob ein Gerät online ist.

Wartet ein Ergebnis auf eine geänderte Vorgabe, geht es so weiter: Der laufende Agent kann die aktuelle Fassung nach Prüfung bestätigen. Ist der Lauf beendet, braucht die Karte einen neuen Arbeitslauf mit der aktuellen Vorgabe. Ein reiner Prüflauf genügt dafür nicht. Auch nach einer Bestätigung zählen für die Übernahme nur Prüfungen zum aktuellen Stand. Bei der ersten Aktualisierung eines älteren Projekts dient der dann bekannte Stand als Vergleich für spätere Änderungen. Frühere Abrufe kann Branchloom nicht belegen.

## Entscheidungen des Teams

In einem Teamprojekt steht hier, was fürs ganze Projekt entschieden ist, mit Grund, Name und Datum. Alle im Projekt sehen die Liste. Festhalten, ersetzen und zurücknehmen können nur Owner und Admins.

- **Entscheidung festhalten** schreibt eine Nachricht in den Team-Chat. Dort steht sie als **Entschieden**. Schreibt ein Owner oder Admin selbst `Entschieden: …` in **Allgemein**, zählt das genauso. Bei allen anderen bleibt es eine gewöhnliche Nachricht.
- [Liest der Manager im Team-Chat mit](TEAM_SYNC.md#the-manager-reads-along) und erkennt er in einer Nachricht eine Entscheidung, sieht nur der Owner darunter **Als Entscheidung merken?**, mit dem Namen und den genauen Worten der Person. Erst **Merken** hält sie fürs Team fest.
- Eine neuere Entscheidung ersetzt eine frühere wie oben. Im Chat ist die alte Nachricht dann durchgestrichen und nennt die neue. **Gilt nicht mehr** nimmt eine zurück, **Gilt wieder** kehrt das um. Auch das steht im Chat.

Der Manager bekommt sie im Team-Chat und im privaten Gespräch jedes Mitglieds. Agenten bekommen beim Start höchstens fünf, die zur Karte passen, egal wer den Lauf startet. Private Gespräche und Antworten an die eigenen Agenten werden nie von selbst zu einer Entscheidung des Teams.

Für einen Agenten auf einem anderen Gerät gelten weiter die eigenen Freigaben für einen Nachtrag. Branchloom sendet keine privaten Gesprächsinhalte an dieses Gerät. Ändert sich eine verknüpfte Teamentscheidung nach der Reservierung, braucht es für die Übernahme vom Mitglied einen neuen Lauf mit dem aktualisierten Stand.

Es zählt das Recht, das jemand beim Schreiben hatte. Verlässt ein Admin das Projekt, gelten seine Entscheidungen weiter. Ohne Verbindung zeigt die Seite, was dieses Gerät zuletzt gesehen hat. Ein älterer Teamserver liefert nur die letzten 100 Nachrichten. Dann kennt ein Gerät nur die Entscheidungen, die es darin gesehen hat.

Bei einer unterbrochenen Sitzung führen **Verlauf prüfen** und **Karte öffnen** zu den vorhandenen Quellen. **Prüfung abgeschlossen** erfordert eine ausdrückliche Bestätigung und quittiert nur diesen Hinweis. Die Sitzung bleibt fehlgeschlagen, ihr Verlauf bleibt erhalten und ein pausierter Workflow oder eine Queue bleibt pausiert. Die Datenbank liefert bis zu 100 offene Unterbrechungen je Projekt; weitere werden nach Quittierung der jüngeren sichtbar. Andere Fehler ohne App-Neustart erzeugen keinen Unterbrechungseintrag. [Genauer Ablauf](SESSION_RESUME.md).

Jeder Eintrag nennt den gespeicherten Pausgrund, den betroffenen Schritt, die Spalte, den zugewiesenen Agenten und bis zu drei betroffene Karten, soweit diese Daten noch vorhanden sind. Der Zeitstempel zeigt **die letzte gespeicherte Aktualisierung**, nicht den sicheren Beginn der Pause. Bei einer pausierten Queue mit aktivem Workflow gibt es neben dem Queue-Ziel einen Link zu diesem Workflow. Ab fünf Einträgen erscheinen eine Suche und ein Filter nach Pausart. Suche und Filter verändern keine gespeicherten Entscheidungen; bei weniger Einträgen bleiben sie sichtbar, solange eine Auswahl aktiv ist.

Agentenfragen ohne eine Meldung des Sitzungstools werden nicht aus freiem Terminaltext abgeleitet.

Prüfung am 23.11.2026: In einem isolierten Electron-Profil mit fünf synthetisch pausierten Workflows und einer angehaltenen Queue wurden sechs Einträge angezeigt. Der Filter **Prüfung**, eine Kartennamensuche, der Zustand ohne Treffer sowie die Navigation zum korrekten Workflow, zur Queue und von der Queue zum aktiven Workflow wurden sichtbar geprüft. Dabei wurde keine Freigabe und kein Agentenlauf ausgelöst. Der allgemeine View-Wechsel behält derzeit gelegentlich die vorige Scrollposition; die Inbox setzt diese Position noch nicht selbst zurück.
