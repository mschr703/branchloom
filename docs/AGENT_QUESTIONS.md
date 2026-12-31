# Gemeinsame Agentenfragen (F05, erster Teil)

Ein laufender Kartenagent kann eine konkrete Rückfrage über ein lokales Loopback-Werkzeug speichern. Branchloom bindet sie an **genau die aktive Sitzung und den Auftrag der Karte**, den dieser Agent gelesen hat. Label, Priorität und Bereich ordnen die Karte nur ein. Danach bleibt eine offene Frage beantwortbar, und der Agent kann weitere stellen. Ändert jemand dagegen Titel, Beschreibung, Kriterien oder den nächsten Schritt, kommt keine Antwort mehr an, weil sie zu einem anderen Auftrag gehört. Das Werkzeug ist nur über einen kurzlebigen Token dieser Sitzung erreichbar; Browser-Origin-Anfragen und andere Karten-IDs werden nicht akzeptiert. Es sendet keine Daten an einen externen Dienst. Der Agent erhält die URL und den Token über Umgebungsvariablen. Der Token gehört weder in den Kartenauftrag noch in ein Git-Repository.

Unter **Entscheidungen → Dieses Projekt → Agentenfragen** stehen die Originalfragen mit Karte, Agent, Auftragsrevision und Zustellstatus. Die sichtbare Ansicht liest neue Fragen alle 15 Sekunden erneut; **Aktualisieren** prüft sie sofort. Eine einzelne noch zustellbare Frage kann über **Antworten** ausgewählt und nach Prüfung ihrer Karte und Sitzung mit **Antwort senden** beantwortet werden. Für eine gemeinsame Antwort lassen sich weiterhin mindestens zwei Fragen verschiedener Karten auswählen. Vor dem Antworten bleiben alle Empfänger und Originalfragen sichtbar. **Einmal beantworten** speichert dieselbe Antwort mit einem gemeinsamen Beleg in der lokalen Datenbank und schreibt sie in die ursprünglichen, noch laufenden Terminals. Nicht ausgewählte Fragen bleiben unverändert.

Ein verdeckter Quell-Electron-Test führt diesen Klickpfad mit drei echten synthetischen CLI-Sitzungen aus: Er öffnet die Projekt-Inbox, übernimmt einen Wortlautvorschlag, wählt die dritte Karte wieder ab, beantwortet die übrigen zwei Fragen und prüft gespeicherten Antwortbeleg, sichtbare Zustellstatus und die Ausgabe beider empfangender CLI-Prozesse. Danach beantwortet er die zuvor ausgelassene dritte Frage einzeln und prüft deren eigene Zustellung. Ein separater Datenbank-Neustarttest liest Antwort, Nutzerquelle, Empfänger und Status erneut; der Electron-Test selbst startet den Prozess nicht neu.

### Fragen eines Laufs, der schon zu Ende ist

Läufe der [Automatik](QUEUE.md) arbeiten einen Schritt ab und enden dann. Sie können nicht auf eine Antwort warten. Der Agent erfährt das mit seinem Auftrag: Er stellt seine Frage, erledigt alles, was nicht von ihr abhängt, und lässt die Fertigmeldung weg, wenn die Karte ohne Antwort nicht fertig wird.

Eine solche Frage bleibt offen, solange der Schritt der Karte angehalten ist, kein neuerer Lauf an ihr begonnen hat und ihr Auftrag gleich geblieben ist. Beantworten lässt sie sich an zwei Stellen:

- in der Liste **Nicht fertig geworden** der Automatik mit **Antworten** direkt an der Karte,
- unter **Entscheidungen → Agentenfragen** wie jede andere Frage.

Branchloom speichert die Antwort und beginnt den angehaltenen Schritt noch einmal. Die Antwort steht ungekürzt im Auftrag dieses Laufs. In späteren Läufen steht sie dort noch in Kurzform. Hat derselbe Lauf mehrere Fragen gestellt, beginnt der neue erst nach der letzten Antwort. Kann die Karte gerade nicht starten, bleibt die Antwort mit dem Grund gespeichert und geht beim nächsten Start der Karte mit. Du kannst auch schon antworten, während der Lauf noch arbeitet. Die Antwort liegt dann bereit. Endet der Lauf ohne Fertigmeldung und sind alle seine Fragen beantwortet, macht die Karte von selbst weiter. Wird der Agent trotz seiner Frage fertig, bleibt es bei diesem einen Lauf.

Wer ohne Antwort weitermachen will, startet den Schritt im Ablauf der Karte neu. Die Frage gilt dann als erledigt.

### Ähnliche Fragen als Vorschlag

Bei mindestens zwei **aktuell zustellbaren** Fragen verschiedener Karten zeigt die Inbox optional einen Wortlautvorschlag. Die lokale, deterministische Prüfung verlangt mindestens drei gemeinsame Inhaltsbegriffe und eine hohe Wortüberlappung; Verneinung, Frageart (Möglichkeit oder Pflicht) und Zahlen müssen übereinstimmen. Der Vorschlag nennt die gemeinsamen Begriffe und zeigt alle betroffenen Originalfragen. Er ist ein Hinweis, keine semantische Gleichheitsprüfung: Geltungsbereich, Rollen und Folgen müssen vom Nutzer gelesen werden. Maximal drei Vorschläge mit je höchstens vier Karten erscheinen aus den 100 aktuell sichtbaren Fragen.

**Empfänger prüfen** übernimmt die vorgeschlagenen Fragen nur in die bestehende lokale Auswahl. Im Antwortbereich stehen die Karte, Revision und vollständige Frage für jeden Empfänger; **Abwählen** entfernt einzelne Fragen. Branchloom schreibt und speichert dadurch noch keine Antwort. Erst **Einmal beantworten** nutzt die unveränderte Backendprüfung für Kartenrevision, aktive Sitzung und Zustellung. Eine zwischenzeitlich veraltete Frage verschwindet bei Aktualisierung aus der Auswahl; beim Absenden blockiert das Backend sie zusätzlich. Fragen aus anderen Projekten, beantwortete Fragen und nicht mehr zustellbare Sitzungen werden nie vorgeschlagen.

Der Hauptprozess prüft beim Speichern und unmittelbar vor jeder Terminaleingabe, ob Sitzung, Karte und Auftrag noch passen. Eine geänderte oder beendete Sitzung sperrt die gemeinsame Antwort vorab. Wenn sich eine Sitzung erst nach der Speicherung ändert, sieht der Nutzer den getrennten Status **veraltet** oder **fehlgeschlagen**. Ein Neustart wiederholt keine vorbereitete oder möglicherweise schon geschriebene Antwort. Die Zustände **gespeichert**, **zugestellt** und **inhaltlich übernommen** sind verschieden: Eine erfolgreiche PTY-Schreiboperation belegt nur Zustellung, nicht das Verständnis oder die Anwendung durch den Agenten. Die Übernahme bleibt in diesem ersten Teil ausdrücklich **nicht belegt**.

## Grenzen

- Wortlautvorschläge erkennen keine Bedeutung, Synonyme, widersprüchliche Geschäftsregeln oder verdeckte Geltungsbereiche zuverlässig. Unterschiedliche Formulierungen können fehlen; zufällig ähnliche Fragen können erscheinen. Es gibt keine automatische Antwort oder Bündelung.
- Dasselbe Werkzeug nimmt auch die [Übergabe](RUN_HANDOFF.md) am Ende eines Laufs an. Sie erscheint an der Karte, nicht unter den Fragen.
- Nur Fragen, die der Agent tatsächlich über das lokale Werkzeug meldet, erscheinen. Freier Terminaltext wird nicht als Frage interpretiert.
- Neue Kartenläufe erhalten die Werkzeuganleitung im Auftrag. Beim gezielten Codex-Fortsetzen wird der Sitzungstoken neu vergeben, die Anleitung aber nicht automatisch als neue Nachricht wiederholt.
- Die projektweite Inbox enthält die Fragen des aktiven Projekts. Der Navigationszähler zählt Fragen, die noch an ihre genaue laufende Sitzung zugestellt werden können, Fragen eines Laufs, der [deswegen pausiert](DEVICE_RUNS.md#pause-bei-offener-frage) ist, und Fragen, mit denen ein Lauf der Automatik [geendet hat](#fragen-eines-laufs-der-schon-zu-ende-ist). Pausierte Läufe nehmen die Antwort nach **Fortsetzen** an. Die Sammelansicht aller Projekte bleibt für Fragen offen.
- Der Agent bestätigt noch keine inhaltliche Übernahme mit einem überprüfbaren Folgebeleg. Ein späterer Adapter kann dies ergänzen, ohne PTY-Zustellung fälschlich als Übernahme zu behandeln.
- Die Ansicht zeigt höchstens 100 aktuelle Fragen je Projekt; ältere Fragen bleiben in SQLite erhalten.
