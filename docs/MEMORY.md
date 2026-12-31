# Projektwissen und Memory-Notizen

## Netz des Projekts

**Memory** beginnt mit einem Netz aus allen Aufgaben, Agentenläufen und Notizen. Kleine Punkte sind Aufgaben, noch kleinere sind Läufe, Quadrate sind Notizen. Größere Punkte sind das, was Karten verbindet: Labels, Bereiche und auf Wunsch Spalten. Ein hohler Punkt ist ein fehlgeschlagener oder gestoppter Lauf. Jede durchgezogene Linie steht für etwas Gespeichertes:

- Die Karte trägt dieses Label oder gehört zu diesem Bereich. Ein Label, das nur eine Karte hat, verbindet nichts und steht deshalb nur in den Details.
- Eine Karte wartet auf eine andere.
- Ein Lauf gehört zu seiner Aufgabe, eine Notiz entstand aus einem Lauf, eine Notiz verweist auf eine andere.

Zeigst du auf einen Punkt, bleiben er und seine direkten Nachbarn hell und der Rest tritt zurück. Ein Klick auf eine Aufgabe, einen Lauf oder eine Notiz zeigt rechts, was dazu gespeichert ist, und seine Verbindungen. Von dort öffnest du sie. **Von hier erkunden** beschränkt das Netz auf die Umgebung des Punkts. Ein Klick auf ein Label hebt alles hervor, was daran hängt. Punkte lassen sich ziehen, **Alles zeigen** legt sie zurück.

- **Suchen oder fragen** hebt passende Punkte hervor. Bei einer ganzen Frage zählen die Wörter, die etwas über das Thema sagen. Andere Formen eines Worts und eine kurze eingebaute Liste verwandter Wörter zählen mit: „Geld“ findet auch Karten über Münzen, „Telefon“ auch Karten über das Handy. Ein seltenes Wort wiegt deutlich mehr als eines, das überall steht. Unter dem Titel siehst du die passende Stelle, und **weitere** zeigt mehr Treffer. Dafür läuft kein Modell. **Manager fragen** legt die Frage als Entwurf in den Chat mit dem Projektmanager. Du schickst sie selbst ab.
- **Anzeigen** legt fest, was die Karten verbindet, und filtert nach Art, Zeitraum und Ergebnis der Läufe. Haben weniger als die Hälfte der Karten ein gemeinsames Label oder einen gemeinsamen Bereich, kommen die Spalten von selbst dazu. Eine Aufgabe bleibt sichtbar, solange einer ihrer Läufe passt. Archivierte Karten sind anfangs ausgeblendet.
- **Darstellung** färbt nach Gruppe, Art, Agent oder Ergebnis und schaltet Beschriftungen. Diese Wahl gilt für das Projekt auf diesem Gerät, die Farbe eines Labels bleibt beim Filtern gleich.
- **Gemeinsame Wörter** und **Ähnliche Wörter** sind nur gestrichelte Hinweise und anfangs aus. Ein gemeinsames Wort ist nur mit Karten verbunden, in denen es wirklich steht. Branchloom berechnet das auf dem Gerät und fragt dafür kein Modell.

Mausrad und Plus oder Minus zoomen, Ziehen verschiebt. Mit der Tastatur wechseln die Pfeiltasten den Punkt, Eingabe öffnet ihn, Escape schließt die Details und 0 zeigt wieder alles.

Verbundene Punkte liegen näher beieinander, sonst sagt der Platz nichts aus. Dasselbe Projekt ergibt beim Öffnen immer dasselbe Netz. Ändert sich etwas, während du es ansiehst, rücken die Punkte nur nach und dein Ausschnitt bleibt stehen. Aus der Ferne stehen nur die Namen der Labels und Mitglieder da, beim Heranzoomen kommen die der Karten dazu.

## Netz im Teamprojekt

Auf einem beigetretenen Gerät zeigt **Memory** dasselbe Netz aus dem geladenen Teamboard. Ringe mit Anfangsbuchstaben sind Mitglieder. Dazu kommen diese Linien:

- Ein Mitglied ist für die Karte zuständig oder hat dort einen Agenten gestartet. Die Details sagen, was von beidem zutrifft.
- Eine Karte teilt mit einer anderen eine Absprache oder entstand aus der Prüfung ihres Ergebnisses.

Das Teamboard nennt den laufenden und den letzten Lauf jeder Karte und die neuesten des Projekts. Private Notizen, Beschreibungen und der Text von Läufen fehlen, denn sie bleiben auf ihren Geräten. Die Absprachen selbst stehen daneben unter **Absprachen**.

## Team-Memory für zusammengehörige Karten

Öffne im Teamprojekt **Memory → Team-Memory** oder direkt den Abschnitt **Team-Memory** in einer Karte. Auf einem beigetretenen Gerät stehen sie unter **Memory → Absprachen**. Die Suche findet Titel und Kartenkennungen im geladenen Board. Karten mit offenen Fragen stehen zuerst.

1. Wähle als Projekt-Admin oder Eigentümer mit Planfreigabe **Karten verbinden**. Wähle zwei bis acht Karten aus demselben Projekt. Vorschläge orientieren sich am Planungsbereich und an gemeinsamen Begriffen im Titel.
2. Halte die Zuständigkeiten und das gemeinsame Datenformat fest. Zum Beispiel übernimmt das Inventar alle Änderungen am Bestand. Der Shop fragt die Menge über `itemId` ab. Bestätige die Absprache. Eine Karte gehört gleichzeitig zu höchstens einer Gruppe.
3. Startet eure Agenten wie gewohnt auf den jeweiligen Karten. Jeder neue Lauf erhält die Absprache, die beteiligten Kartentitel und einen begrenzten Auszug der Meldungen. Offene Fragen anderer Karten haben Vorrang. Der Abschnitt **Agentenabstimmung** zeigt gespeicherte Fragen, Antworten und Hinweise samt Karte, Laufkennung und Zeitpunkt. **Zur Karte** öffnet die Aufgabe im normalen Board.

Die Agenten können den Verlauf lesen und Nachrichten hinterlassen. Eine Frage kann nur ein Lauf einer anderen beteiligten Karte beantworten. Ist gerade kein solcher Agent aktiv, bleibt die Frage bis zu einem späteren Lauf offen. Branchloom startet dafür keinen kostenpflichtigen Hilfslauf. Eine Antwort belegt den Austausch. Ob die Änderung zum vereinbarten Verhalten passt, muss ein Test oder eine Prüfung zeigen.

### Karten vom Team-Manager zuordnen lassen

Öffne **Memory → Team-Memory → Team-Manager**. Die Übersicht sucht beim Laden und Aktualisieren nach belegbaren Beziehungen im Projekt. Dazu gehören gespeicherte Abhängigkeiten, gemeinsame API-Verträge, Dateinamen, Endpunkte, technische Bezeichner und wechselseitige Verweise. Ein allgemeines Thema allein reicht nicht. Bereits verbundene, archivierte und abgeschlossene Karten bleiben außen vor. Die Übersicht zeigt bis zu acht Vorschläge und die 40 zuletzt bearbeiteten Absprachen.

Mit **KI-Vorschläge anfordern** kann der Eigentümer zusätzlich den eingestellten Manager nach inhaltlichen Zusammenhängen suchen lassen. Das kann Kosten verursachen. Die Anfrage verwendet bis zu 300 aktive, unverbundene Karten mit Kennungen, gefilterten Titeln, kurzen Planfeldern und gegebenenfalls Vertragsrevisionen. Umfangreiche Beschreibungen, private Notizen und Laufprotokolle bleiben außerhalb dieser Anfrage. Bei mehr Karten bleibt die lokale Erkennung verfügbar.

Öffne **Vorschlag prüfen**, ergänze die Zuständigkeiten und bestätige als Projekt-Admin oder Eigentümer mit Planfreigabe. Die Bestätigung startet keinen Agenten. Jedes Mitglied startet seinen Lauf mit den eigenen Rechten. Im **Verlauf** seht ihr die zugehörigen Rückfragen. Bei einem unbestätigten Start oder ausbleibenden Meldungen prüft zuerst das Gerät des Mitglieds.

### Wie prüft der Manager das Ergebnis?

- Pro Karte zählt der zuletzt gestartete Arbeitslauf der bestätigten Version. Eine neue Absprache braucht neue Läufe. Der Manager zeigt offene Fragen, fehlende Abrufe, abweichende Git-Ausgangsstände und Überschneidungen gemeldeter Dateipfade. Unvollständige Dateilisten und fehlende Belege bleiben ungeprüft.
- Für genau zwei Karten könnt ihr **Feldnamen in zwei JSON-Dateien prüfen** wählen. Tragt die relativen Pfade ein und bestimmt die Zuordnungskarte. Ein Shop könnte in `shop.json` mit `{"Bestand":"stock"}` den Namen eines Felds festlegen. Das Inventar liefert in `inventory.json` beispielsweise `[{"stock":7},{"stock":0}]`. Ein fehlendes Feld, `null` oder ein Wechsel von einer Zahl zu Text verhindert die Bestätigung.
- Verwendet saubere, isolierte Git-Arbeitskopien auf demselben Commit. Der Agent muss seine vereinbarte Datei in diesem Lauf ändern. Pro Datei gelten 256 KiB und höchstens 64 verschiedene Schlüssel. Die Prüfung erwartet flache JSON-Objekte. Das Mitgliedsgerät meldet zusätzlich zum Laufbericht einen Dateifingerabdruck und pro Absprache gehashte Feldnamen oder einen Fehlergrund. Der Abgleich bestätigt die gemeldete Struktur. Ein kompromittiertes Mitgliedsgerät könnte falsche Nachweise senden.
- Bei lokalen Karten mit eigenen sauberen Commits kann der Manager einen vorhandenen npm-Integrationstest am gemeinsamen Stand zuordnen. Führt den konfigurierten Test in der Integrationsvorschau auf einem Commit aus, der alle Beiträge enthält. Der Manager vergleicht die Git-Historie und die tatsächlichen Änderungen einschließlich Löschungen. Er zeigt den geprüften Commit und die Zeit, sofern die Zuordnung eindeutig ist. Ein neuer Versuch ersetzt den alten. Die Übersicht führt selbst keine Projektskripte aus.
- Ein erfolgreicher Feldabgleich bestätigt weder Spiellogik noch eine Veröffentlichung. Ein npm-Test deckt nur seine eigenen Prüffälle ab. Für ein Roblox-Projekt ist ein Spieltest in Studio weiterhin nötig.

### Wer wartet gerade auf wen?

In Kanban und Tabelle steht **Antwort ausstehend** auf der fragenden Karte. **Antwort möglich** bedeutet, dass ein Lauf dieser Karte eine fremde Frage beantworten kann. Gehen Fragen in beide Richtungen, zeigt die Karte die beiden Anzahlen getrennt. Öffne eine beteiligte Karte, um den Verlauf zu sehen. Offene Fragen und Antworten ohne belegten Abruf bleiben auch nach sechs neueren Meldungen sichtbar.

Bei einer Antwort unterscheidet Branchloom zwischen dem Speichern der Nachricht und dem Abruf durch den fragenden Lauf. Nur der vom Teamserver erfasste Lesezugriff dieses Laufs auf den gemeinsamen Verlauf zählt als Abruf. Wenn du selbst die Karte öffnest, bleibt der Abrufstatus unverändert. Der Zeitstempel sagt nichts darüber aus, ob der Agent die Antwort richtig verstanden und umgesetzt hat. Frühere Versionen haben keine Abrufe erfasst. Bei diesen Antworten bleibt offen, ob der fragende Lauf sie erhalten hat.

Endet der fragende Lauf vor dem Abruf, prüfe die Antwort und das Ergebnis zusammen. Beispiel: Der Shop fragt nach dem Inventarschlüssel, beendet aber seine Arbeit mit einer eigenen Annahme. Eine spätere Antwort des Inventar-Agenten kann den fertigen Shop nicht mehr ändern. Der betroffene Lauf bleibt für die automatische Freigabe gesperrt. Starte die Karte bei Bedarf mit der aktuellen Absprache erneut und prüfe das Zusammenspiel.

### Was beim Start und beim Abschluss passiert

- Codex bekommt pro Lauf die lokalen Werkzeuge `team_read` und `team_post`. Der Start verwendet eine [temporäre CLI-Konfiguration](https://developers.openai.com/codex/cli/reference/) und einen [Zugang aus der Prozessumgebung](https://developers.openai.com/codex/config-reference/). Andere unterstützte CLIs erhalten eine lokale HTTP-Anleitung. Die Freigaben der jeweiligen CLI gelten weiter. Ein unabhängiger Prüflauf erhält nur Lesekontext. Bei verknüpften Karten braucht Codex einen neuen Lauf mit aktueller Absprache.
- Live-Abfragen erfolgen durch den Agenten. Die Oberfläche lädt den ausgewählten Verlauf regelmäßig nach. Eine CLI ohne Werkzeugzugriff oder ein Modell, das keine Rückfrage stellt, kann keine Abstimmung garantieren. Ein Startbeleg zeigt die mitgegebene Quelle. Erst gespeicherte Meldungen belegen den Austausch.
- Offene Fragen sperren automatische Workflow-Abschlüsse, automatische Folgefreigaben und automatische Git-Integration. Ein Wechsel in die Spalte Review kann weiterhin auf einen zu prüfenden Einzelabschluss hinweisen. Nach einer Pause prüfe die Antworten und den Arbeitsstand vor dem bewussten Fortsetzen.
- Änderungen an Titel, Beschreibung, Planungsbereich oder nächstem Schritt sowie entfernte Karten machen eine Absprache überprüfungsbedürftig. Während aktiver Läufe ist die Gruppe gesperrt. Eine neue Bestätigung beginnt einen neuen Nachrichtenverlauf. **Gruppe trennen** löscht die Absprache und ihre Nachrichten für alle beteiligten Karten. Die Versionsbindung früherer lokaler Läufe bleibt erhalten.
- Ändert sich eine ausgewählte Karte oder kommt während der Bearbeitung eine Meldung hinzu, prüfe vor dem Speichern oder Trennen den aktuellen Stand. Die App bewahrt deinen Entwurf bei einem Versionskonflikt. Ein neuer Verlauf ersetzt die bisherigen Nachrichten der Gruppe.

### Weniger Wiederholungen bei Codex

Bei vollständigem Startkontext kann der Agent direkt fragen oder antworten. Branchloom kennzeichnet gekürzte Verläufe und weist den Agenten dann auf den vollständigen Abruf mit `team_read({})` hin. Dieser Abruf bleibt jederzeit möglich.

Mit `team_read({"after":0})` kann Codex zuerst die Beiträge anderer Läufe und anschließend mit dem zurückgegebenen Wert `next` nur die Änderungen abrufen. Unbeantwortete Fragen anderer Karten bleiben sichtbar. Ein unbekannter Lesestand führt zum vollständigen Verlauf. Nur der aktuelle Lauf kann seinen Lesestand verwenden.

Bei einer offenen eigenen Frage kann die Brücke innerhalb eines einzigen Werkzeugaufrufs kurz auf eine Antwort warten. Bei einer Gegenfrage kehrt sie direkt zurück. Sie beginnt höchstens neun weitere Abfragen innerhalb von 24 Sekunden. Eine laufende Netzwerkabfrage kann länger dauern. Bei Stopp, Verlust der Berechtigung oder geänderter Absprache endet die Wartefunktion. Es wird kein zusätzlicher Agent gestartet.

### Freigabe und Grenzen

Mitglieder mit Lesezugriff auf das Projekt können die Absprachen sehen. Die Gruppen begrenzen den Kontext der Agenten. Sie sind keine privaten Unterhaltungen. Der Teamzugang übergibt weder die persönliche Notizsammlung noch vollständige fremde Aufträge, lokale Zugangsdaten oder Terminalprotokolle. Teile nur projekttaugliche Inhalte. Die Erkennung bekannter Schlüsselformate und persönlicher Pfade ist begrenzt.

Pro Version passen bis zu 1.200 Zeichen in die Absprache und bis zu 20 Meldungen mit jeweils höchstens 480 Zeichen in den Verlauf. Für jede offene Frage bleibt ein Antwortplatz reserviert. Aktualisiere Teamserver und Clients gemeinsam. Ältere Clients können auf einem aktualisierten Teamserver keine verknüpfte Karte ohne die zugehörige Absprache als Mitglied starten.

## Automatischer lokaler Projektindex

Beim Öffnen von **Memory** aktualisiert Branchloom einen projektbezogenen Wortindex in der lokalen App-Datenbank. Dafür ist keine manuelle Notiz und kein `[[...]]`-Verweis nötig. Der Index liest gespeicherte Board-Aufgaben einschließlich Priorität und Labels, abgeschlossene Agentenläufe mit gespeichertem Terminaltext, bis zu 120 Commits und begrenzte, getrackte Quelldateien vom verfügbaren Standard-Branch. Ein vorhandener lokaler `main`- oder `master`-Stand hat Vorrang vor einem Remote-Tracking-Stand, sodass lokale Commits ohne Push erfasst werden. **Index aktualisieren** liest Git erneut, auch wenn sich der Commit-Hash nicht geändert hat; ein unvollständiger Scan wird beim nächsten Öffnen ebenfalls wiederholt. Die Oberfläche nennt die wirklichen Quellenzahlen, den Stand und unvollständige oder fehlende Git-Quellen. Aufgaben und Agentenverläufe bleiben auch ohne Git suchbar. Antwortet Git auf einem ausgelasteten Rechner nicht rechtzeitig, bleibt der zuletzt gelesene Stand mit einem Hinweis stehen, auch im Projektchat. Beim nächsten Einlesen kommen nur die Änderungen dazu.

Die Wortsuche filtert nach Aufgaben, Agentenverläufen, Commits und Code. Ein Treffer nennt die Quelle, ihren Zeitpunkt und bei Code den Dateipfad sowie den gelesenen Commitstand. Ohne Suchwort steht bei einem Agentenlauf, was dabei herauskam: zuerst die Notiz des Agenten für den nächsten Lauf, sonst sein Abschlussbericht, sonst sein ausgegebener Text. Zeichen, die Branchloom nur für sich selbst liest, stehen dort nicht. Aufgaben und Agentenverläufe öffnen ihre gespeicherte Originalansicht. Bei Code zeigt Branchloom den indizierten Ausschnitt; die Arbeitsdatei kann seit dem Commit anders aussehen. Alles bleibt lokal. Die Suche startet keinen Agenten und sendet weder Code noch Verlauf an ein Modell.

Der Codeindex erfasst bis zu 1.024 geeignete getrackte Dateien einschließlich Lua und Luau, je Datei bis zu 64 KB und vier Textpassagen. Insgesamt gelten drei Millionen Zeichen. Testordner, Fixtures, Build-Ausgaben, Lockfiles, symbolische Links und typische Zugangsdatenpfade wie `.env` bleiben außen vor. Die Beziehungskarte zeigt weiterhin höchstens 180 Dateien. In der [Leseliste für eine Karte](CARD_CONTEXT.md#was-der-agent-beim-start-bekommt) können zusätzlich passende Testpfade stehen. Die Standardsuche verwendet FTS5 und funktioniert ohne Sprachmodell.

Beim nächsten Git-Stand vergleicht Branchloom Dateipfad und Git-Objekt-ID. Unveränderte Textpassagen bleiben im Wortindex. Fehlende Passagen liest Branchloom beim erneuten Scan nach. Der neue Stand, die geänderten Treffer und das Entfernen alter Pfade werden gemeinsam gespeichert. Wechselt die Basis währenddessen, versucht Branchloom die Prüfung einmal erneut. Eine spätere Antwort eines anderen Fensters darf einen neueren Scan nicht zurücksetzen. Bei einem bestehenden Index werden neu angelegte oder bearbeitete Karten beim Speichern nachgeführt. Entwürfe aus Arbeitsordnern gelangen nicht auf diesem Weg in den gemeinsamen Codeindex.

### Ähnliche Karten finden

In **Memory → Projektquellen → Beziehungen** kannst du für ein lokales Projekt ohne Teamverknüpfung die Suche erweitern. Ein Vergleich hilft etwa dann, wenn du nach „Kauf doppelt“ suchst und eine Karte „Doppelklick beim Bezahlen“ heißt.

1. Gib den Suchtext ein und öffne **Ähnliche Karten**. Die Vorschau zeigt bis zu 24 zuletzt aktualisierte aktive Karten. Archiv und Papierkorb bleiben außen vor.
2. Beim Öffnen fragt Branchloom die lokale Ollama-Instanz nach installierten Modellen und ihren Fähigkeiten. Suchtext und Karten bleiben dabei in Branchloom. Läuft Ollama nicht oder fehlt ein passendes Modell, steht dort, was zu tun ist, mit einem Link zur Seite von Ollama. Kommst du danach ins Fenster zurück, prüft Branchloom selbst noch einmal. Branchloom prüft bis zu 100 Einträge und bietet lokale GGUF-Modelle mit Embedding-Funktion an. Die Größe stammt aus der lokalen Modellliste. Eine Lizenz erscheint nur bei erkanntem Kürzel. Wähle ein Modell, das die Sprache der Karten unterstützt. **Auto** überlässt die Gerätewahl Ollama. **CPU** fordert die Verarbeitung ohne GPU an.
3. Prüfe Titel und Auszüge und markiere die Karten, die du vergleichen möchtest. Erkennt Branchloom im Titel oder Auszug einen möglichen Link, Pfad oder vertraulichen Text, zeigt die Vorschau bei der betroffenen Karte einen Hinweis anstelle des Auszugs. **Alle auswählen** erfasst nur die wählbaren Karten. Die Wortsuche bleibt auch für gesperrte Karten verfügbar. Erst **Mit Ollama vergleichen** übermittelt den Suchtext sowie diese Titel und Auszüge an den lokalen Dienst auf `127.0.0.1:11434`. Die App lädt kein Modell herunter. Bei fehlendem Modell oder Verbindungsfehler bleibt die Wortsuche verfügbar.
4. Bis zu fünf der gewählten Karten erscheinen nach Ähnlichkeit sortiert. **Quelle öffnen** zeigt die Karte. **Im Graphen zeigen** führt zur Fundstelle. Die Reihenfolge belegt keine Abhängigkeit und erzeugt keine Verbindung im Graphen. **Nur Wortsuche** verwirft die Rangfolge.

Branchloom prüft die freigegebenen Auszüge beim Vergleichen erneut. Änderungen können einen neuen Vergleich erfordern. Die Vektoren werden nur für den laufenden Vergleich berechnet. Es gibt keinen dauerhaften Vektorindex. Die Vorschau enthält keine Agentenverläufe, privaten Chats, Notizen oder Git-Dateien. Prüfe auch den Inhalt der Karten, bevor du ihn freigibst.

### Eine Antwort zu Fundstellen anfordern

Wähle **Lokal fragen** und markiere bis zu fünf Fundstellen. Hier können auch ausdrücklich ausgewählte Ausschnitte abgeschlossener Agentenläufe aus der Wortsuche einfließen. Beim Öffnen prüft Branchloom, welche lokalen Modelle Antworten erstellen können. Reine Suchmodelle erscheinen nur unter **Ähnliche Karten**. Fehlt ein Sprachmodell, kannst du weiter nach Wörtern suchen und Fundstellen öffnen.

Wähle Suchmodell und Antwortmodell getrennt aus. Erkennt Branchloom unter demselben Namen eine neue Modellversion, wähle sie vor dem nächsten Vergleich oder der nächsten Frage erneut aus.

**An Ollama senden** prüft die Auswahl erneut, bevor die lokale Instanz die Frage und die Auszüge erhält. Fehlt eine Quelle oder hat sie sich geändert, bleibt deine Frage zum Bearbeiten stehen. Prüfe die aktuellen Treffer und sende die Frage bei Bedarf erneut. Die nummerierten Quellen unter der Antwort führen zu den gewählten Fundstellen. Prüfe dort Aussagen über Entscheidungen oder Abhängigkeiten. **Stoppen** bricht die Anfrage ab. Eine verspätete Antwort wird verworfen.

Unter einer Antwort öffnet die Quellennummer die Karte oder den Lauf. **Im Graphen zeigen** wechselt in den zugehörigen Ausschnitt. Die App prüft die gewählten Fundstellen erneut, bevor sie eine Antwort zeigt oder einem Treffer folgt. Sie prüft auch beim Wechsel zurück ins Fenster. Hat sich ein Beleg geändert oder ist er weggefallen, blendet sie die betroffene Antwort aus. Das gilt auch, wenn du eine ausgewählte Karte während der Anfrage verschiebst oder wenn sich ihr Text außerhalb des sichtbaren Ausschnitts ändert. Das Modell erhält weiterhin nur die ausgewählten Auszüge. Wähle die Quellen dann neu aus. Eine erneute Prüfung startet kein Modell.

Liegt eine Karte im Papierkorb, erscheinen weder sie noch ihre Läufe in der Projektsuche. Nach dem Wiederherstellen sind sie wieder auffindbar. Archivierte Karten bleiben in der Wortsuche gekennzeichnet.

### Themen und Navigation

Im Bereich **Beziehungen** zeigt **Themenhinweise** bis zu drei andere aktive Karten mit demselben Planungsbereich oder Label. Unter dem Titel steht jeweils die Übereinstimmung. In einem Teamprojekt zählen nur freigegebene Labels. Die gestrichelte Abgrenzung trennt diese Hinweise von den gespeicherten Verbindungen. Das Öffnen eines Hinweises erzeugt keine Abhängigkeit.

Nach einem Sprung aus der Suche oder aus einem Themenhinweis führt **Zum vorigen Ausschnitt** zur früheren Auswahl mit ihren Filtern zurück. Bei gleichem Aufbau bleiben Zoom und Position erhalten. Ändert sich der Aufbau, richtet sich die Themenliste nach dem neuen Zoom. Eine ausgewählte Git-Datei bleibt im Ausschnitt, solange sie zum Filter passt und noch im selben Git-Stand enthalten ist. Ist eine Aufgabe auf eine andere Seite gerückt, folgt die Ansicht ihrer ID. Für die Navigation entlang gespeicherter Verbindungen gibt es weiterhin **Zurück zur Quelle**. Der Verlauf gehört zur offenen Projektansicht und wird beim Projektwechsel gelöscht.

### Arbeitsquellen filtern

Öffne **Filter** in der Ansicht **Arbeit** oder **Alle**. Der Zeitraum schließt beide gewählten Tage in deiner lokalen Zeitzone ein. Bei Aufgaben und Laufnotizen zählt die letzte Änderung, bei beendeten Läufen das Enddatum. Fehlt es, zählt der Beginn. Mit **Laufstatus** kannst du zum Beispiel nur fehlgeschlagene Läufe untersuchen. Die Filter gelten vor der Aufteilung in Seiten. Git-Quellen behalten ihren eigenen Dateifilter.

**Nur Aufgaben** blendet Läufe und angeheftete Bezüge aus. **Läufe** zeigt die zugehörigen Aufgaben mit an. **Laufnotizen** erhält den gespeicherten Bezug von der Notiz über den Lauf zur Aufgabe. So ist bei einer neuen Notiz auch ein älterer Lauf zu sehen. Für die Auswahl werden keine Agenten gestartet.

Beim Herauszoomen öffnet sich die Themenliste. Du kannst sie auch über **Themen** aufrufen. Sie gruppiert die gefilterten Aufgaben aller Seiten nach gemeinsamem Planungsbereich oder Label, sobald mindestens zwei aktive Aufgaben übereinstimmen. Eine Aufgabe kann in mehreren Gruppen vorkommen. Wähle eine Gruppe, um nur ihre Aufgaben zu sehen. Ist sie inzwischen weggefallen, kannst du die Themenauswahl aufheben.

**Ansicht zurücksetzen** bringt dich zur ersten Seite der Arbeitsansicht. Dabei werden Filter, Auswahl, Zoom und der Rückweg innerhalb des Graphen zurückgesetzt. Gespeicherte Quellen bleiben erhalten.

### Belegte Arbeitsbeziehungen

**Projektwissen → Beziehungen** zeigt eine lesende Karte aus gespeicherten Aufgaben und abgeschlossenen Agentenläufen mit Text. Eine Linie wird ausschließlich aus der gespeicherten `cardId` des Laufs gebildet. Zusätzlich liest die Ansicht ausdrücklich an den sichtbaren Karten gespeicherte Projektdatei- und Ordnerbezüge. Eine Linie zu einer Datei bedeutet nur, dass sie als Kartenkontext gespeichert wurde; sie behauptet keine Codeänderung. Dieselbe Datei erscheint als gemeinsamer Knoten, wenn mehrere sichtbare Aufgaben sie referenzieren. Fehlende Dateien bleiben als nicht verfügbar markiert; misslungene Quellenabfragen kennzeichnen die Karte als unvollständig. Ein Klick zeigt Quelle, Zeitpunkt und verknüpfte Aufgaben; ein Doppelklick oder **Quelle öffnen** führt zur Aufgabe beziehungsweise zum Lauf. Die Karte zeigt vier Aufgaben pro Ausschnitt, höchstens zwei jüngste Läufe und zwei jüngste Datei-/Ordnerbezüge pro Aufgabe und nennt ausgeblendete ältere Bezüge. Weitere Ausschnitte sind über die Pfeile erreichbar. Sie aktualisiert sich mit dem Projektstand, startet keinen Agenten und verändert weder Karten noch Whiteboard.

**Alle**, **Arbeit** und **Git-Quellen** schalten die sichtbaren Quellarten um. Die Karte nimmt zusätzlich den indexierten Git-Stand und bis zu acht getrackte Dateien auf; die Git-Ansicht zeigt bis zu zwölf Dateien. Ein Dateipfadfilter sucht innerhalb der tatsächlich indexierten Dateien. Ein Git-Pfeil bedeutet: Die angezeigte Codepassage stammt aus dem Baum dieses Commitstands. Er bedeutet **nicht**, dass genau dieser Commit die Datei geändert hat. Karten- und Git-Pfeile treffen sich nur bei einem ausdrücklich angehefteten, identischen Dateipfad. Auswahl zeigt den gespeicherten Code- oder Committext mit Hash und Frischehinweis. Die Quellenliste ist per Tab und Pfeiltasten bedienbar; der Canvas lässt sich zoomen und verschieben. **Netz** ordnet denselben begrenzten Quellausschnitt als kompakte, verschiebbare Beziehungskarte an; **Struktur** zeigt die ausführlicher beschrifteten Aufgaben-, Lauf- und Quellenreihen. Der Wechsel ändert keine Kante und behält Auswahl sowie Quellenliste. Die vollständige Commit-Historie und alle indexierten Codepassagen bleiben unter **Quellen durchsuchen** erreichbar. Die Position im Diagramm ist eine lesbare Anordnung, keine berechnete Themen- oder semantische Nähe. Das Whiteboard bleibt der editierbare Ort für geplante Architektur. Automatisch belegte Codeänderungen, semantische Beziehungen und Whiteboard-Boxen im gemeinsamen Graphen sind offen.

Beim Auswählen eines Knotens treten nur seine direkt belegten Verbindungen hervor. Der Inspector listet genau diese Nachbarn im sichtbaren Ausschnitt; ein Klick wählt den Nachbarn aus, der kleine Öffnen-Pfeil führt bei Aufgaben oder Läufen direkt zur Quelle. **Auswahl aufheben** zeigt wieder alle Verbindungen gleichwertig. Die Hervorhebung ändert weder Index noch gespeicherte Beziehungen. Ausgeblendete ältere Läufe und Karten auf anderen Seiten bleiben weiterhin ausdrücklich als Auslassung ausgewiesen.

Der Inspector benennt die Art eines belegten Bezugs: Aufgabe und gespeicherter Lauf, ausdrücklich angehefteter Kartenkontext oder Git-Baum und darin indizierte Datei. Ein Klick auf einen Bezug öffnet dessen Knoten; **Zurück zur vorherigen Quelle** führt durch die zuletzt besuchten Knoten desselben Ausschnitts. Ein Projekt-, Seiten-, Quellenfilter- oder Ebenenwechsel leert diesen kurzen Verlauf. Die Bezeichnungen beruhen auf gespeicherten IDs und Pfaden, nicht auf einer semantischen Deutung des Texts.

Eine aus **Aktivität → In Memory speichern** entstandene Notiz kann im Projektquellgraphen als kleiner Knoten neben ihrem gespeicherten Agentenlauf erscheinen. Der Notizkopf nennt die Sitzungs-ID; Branchloom verbindet nur dann, wenn dieser Lauf im gleichen Projekt und im aktuellen begrenzten Ausschnitt wirklich vorhanden ist. Pro Lauf erscheint die zuletzt bearbeitete passende Notiz, weitere werden gezählt. Klick im Inspector oder Doppelklick auf den Knoten öffnet die Notiz unter **Eigene Notizen**. Die gestrichelte Linie bedeutet lediglich „Notizkopf nennt diesen Lauf“: Der Notiztext ist editierbar und wird nicht als unveränderter oder geprüfter Laufbericht ausgegeben. Andere Notizen, ältere außerhalb des Ausschnitts liegende Läufe und Git-Quellnotizen sind noch nicht in diesen gemeinsamen Graphen aufgenommen.

Im **Netz** startet die Karte bei einer Aufgabe mit belegten Verbindungen und zeigt deren **Umgebung**. **1 Schritt** zeigt unmittelbar gespeicherte Nachbarn, **2 Schritte** nimmt deren belegte Nachbarn hinzu. Ein Klick auf einen Knoten richtet die Umgebung auf ihn aus. **Gesamtbild** zeigt wieder alle Quellen des aktuellen Ausschnitts. Ohne belegte Verbindungen zeigt die Karte alle isolierten Quellen. Die Quellenliste enthält auch Knoten außerhalb der fokussierten Umgebung; Pfeiltasten und Tab bleiben nutzbar. Bei vielen Nachbarn zeigt die Karte zunächst einen lesbaren Bereich um die gewählte Quelle; weitere Knoten sind durch Verschieben und Zoomen erreichbar. Positionen bedeuten nur Beziehungsschritte und keine thematische Ähnlichkeit. Der Inspector zeigt weiterhin die belegten direkten Bezüge der Quelle im aktuellen Seitenausschnitt.

Wenn Dateibezüge nach dem Öffnen geladen werden, richtet sich die Ansicht auf die hinzugekommenen Knoten neu aus. Eine von mehreren Aufgaben genutzte Datei steht zwischen den Aufgaben; mehrere Dateien derselben Reihe überdecken einander nicht.

Memory speichert Notizen pro Projekt in der lokalen SQLite-Datenbank der App. Der Projektordner bekommt keine Memory-Dateien. Notizen lassen sich mit `[[Notiztitel]]` verbinden; Klicks in der Vorschau und im Graph öffnen die verknüpfte Notiz.

## Schreiben und ansehen

1. Unter **Memory → Neue Notiz** Titel, Text und optionale Tags eingeben.
2. **Notiz speichern** wählen. Beim Öffnen einer gespeicherten Notiz erscheint die Vorschau.
3. **Bearbeiten** und **Vorschau** wechseln zwischen Editor und Ansicht. Die Vorschau unterstützt Überschriften, Listen, Zitate, Codeblöcke, Inline-Code, Fettdruck und Wiki-Links. Rohes HTML wird nur als Text angezeigt.
4. Notizen mit dem Schlagwort `entscheidung` sind [eigene Entscheidungen](DECISION_INBOX.md#eigene-entscheidungen). Du kannst das Schlagwort auch selbst vergeben.
5. Die Pfeile über einer Notiz springen durch den zuletzt besuchten Notizverlauf. Tags über der Liste filtern Notizen; die Suche berücksichtigt Titel, Text und Tags.

## Verknüpfungen erkunden

Liste, Graph und geöffnete Notiz stehen auf breiten Fenstern nebeneinander; bei schmalen Fenstern folgen sie untereinander. Der manuelle Notizgraph erscheint nur, wenn wirklich ein gespeicherter Verweis existiert. **Alle** zeigt dann bis zu 50 gespeicherte Notizen als Netz. Echte `[[Titel]]`- und gespeicherte ID-Verweise ziehen zusammengehörige Notizen näher zueinander; nicht verbundene Notizen bleiben sichtbar. Bei vielen Knoten erscheinen Titel beim Überfahren oder Tastaturfokus, damit die Fläche lesbar bleibt.

Wähle eine Notiz in der Liste oder im Graph: **Umgebung** rückt diese Notiz in die Mitte und zeigt bis zu 23 direkt verknüpfte Nachbarn. Die Anzeige nennt weitere ausgeblendete Nachbarn. Mit **Alle** kommst du zur Übersicht zurück. Im Notizgraph kannst du über einer freien Fläche mit dem Mauszeiger oder per Touch ziehen und mit dem Mausrad zoomen. Die drei Schaltflächen vergrößern, verkleinern und passen den Graphen wieder ein; sie sind auch per Tastatur erreichbar. Graphknoten sind per Tab und Enter/Leertaste erreichbar. Der Graph zeigt ausschließlich lokal gespeicherte Notizen und vorhandene Verweise; er indiziert keine fremden Dateien und erfindet keine Verbindungen. Automatische semantische Verknüpfungen sind noch offen.

## Git-Commit als Notizquelle

Bei einer gespeicherten Notiz kannst du unter **Git-Quelle → Commit auswählen** einen der letzten 20 Commits aus der aktuellen HEAD-Historie des registrierten Projekt-Repositories wählen. Erst **Quelle verknüpfen** speichert den vollständigen Commit-Hash, Betreff und Commit-Zeitpunkt in der lokalen SQLite-Datenbank. Die App prüft vor dem Speichern erneut, ob der Commit noch zu dieser Historie gehört. Pro Notiz ist eine Git-Quelle möglich; ein Ersatz und das Entfernen verlangen eine gesonderte Bestätigung.

Beim erneuten Öffnen oder über **Erneut prüfen** fragt Branchloom Git nochmals ab. Die Anzeige unterscheidet einen Commit in der aktuellen Historie, einen noch vorhandenen Commit außerhalb der aktuellen HEAD-Historie, einen fehlenden Commit, einen anderen kanonischen Repository-Pfad und einen gerade nicht prüfbaren Git-Zustand. Bei einer Neuinitialisierung am selben Pfad kann ein alter Hash als fehlend erscheinen. Der gespeicherte Betreff und Hash bleiben auch bei einer fehlenden Quelle sichtbar. Das Verknüpfen liest keine Dateiinhalte, startet keinen Agenten und verändert weder Repository noch Notiztext. Die Quellenbeziehung wird derzeit nicht automatisch an Agenten weitergereicht. Markdown-/Vault- und Projektpaket-Exporte enthalten die Git-Quelle noch nicht.

Für einen Commit in der aktuellen Historie vergleicht die App höchstens 200 damals berührte Dateipfade mit dem letzten Commit im gewählten Arbeitsverzeichnis. Sie meldet geänderte oder fehlende Dateien. Bei Merge-Commits und zu großen Pfadlisten ist kein Vergleich möglich. „Unverändert“ bezieht sich auf die gespeicherten Dateistände und Dateimodi. Lokale Änderungen und die Aussage der Notiz bleiben ungeprüft.

Öffne in der Karte **Agent → Memory**, um eine Notiz für einen einzelnen Lauf auszuwählen. Bei Git-Quellen siehst du den Quellcommit und den Vergleichsstand des Projektordners oder des Karten-Worktrees. Für einen neuen Worktree zeigt die Vorschau den geplanten Ausgangsstand. Sie legt kein Arbeitsverzeichnis an. Bei geänderten Dateien, fehlenden Belegen oder einem Commit außerhalb des aktuellen Verlaufs kannst du den Auszug bewusst als historischen Hinweis auswählen. Wenn das Repository gewechselt hat oder der Startstand unklar ist, bleibt diese Quelle gesperrt.

**Genauer Zusatz zum Auftrag** zeigt den ausgewählten Text mit kurzem Quellhash und Prüfergebnis. Die Prüfung fügt weder Dateiinhalte noch Commit-Nachrichten hinzu. Beim Start überprüft Branchloom die Auswahl erneut. Weicht der ermittelte Stand ab, wähle die Quelle nach Prüfung erneut aus. Auch ein neuer Commit ohne Änderung an den betroffenen Dateien erfordert eine neue Auswahl. Der Laufbeleg bewahrt Quellhash und Prüfergebnis vom Start. Frühere Belege bleiben ohne nachträglich ergänzte Angaben lesbar.

## Markdown austauschen

- Unter **Import & Export → Markdown importieren** öffnest du eine einzelne `.md`-Datei bis 500 KB als neuen, noch ungespeicherten Entwurf. Titel und Tags aus einem von Branchloom erzeugten Export werden erkannt. Der Import überschreibt keine vorhandene Notiz; erst **Notiz speichern** schreibt in die Datenbank.
- **.md** bei einer gespeicherten Notiz lädt sie als Markdown-Datei herunter. Der Dateiname wird für Windows bereinigt. Tags stehen als YAML-Frontmatter; der Titel ist die erste Überschrift. Die Datei kann in einem Markdown-Vault geöffnet werden.
- **Alle Notizen exportieren** öffnet eine Ordnerauswahl und legt darin einen neuen Unterordner `Jarvis-Memory-<Projekt>-<Zufall>` an. Jede gespeicherte Notiz des aktiven Projekts wird dort als `.md` geschrieben. Vorhandene Dateien im gewählten Ordner werden nicht angerührt; ein wiederholter Export erzeugt einen weiteren Unterordner. Gleichnamige oder unter Windows unzulässige Titel erhalten sichere Dateinamen. Nach Abschluss zeigt Memory den tatsächlichen Zielpfad an.
- **Vault-Ordner importieren** öffnet einen lokalen Ordner. Vor dem Speichern zeigt Branchloom alle gefundenen Markdown-Dateien, erkannte Titel/Tags, bereits vorhandene oder im Ordner doppelte Titel und nicht importierbare Dateien. Du kannst einzelne neue Notizen abwählen und startest den Import ausdrücklich. Der Import legt nur neue Notizen an; er überschreibt keine bestehenden. `[[Titel]]`-Links bleiben im Text und werden, soweit ein eindeutiger lokaler Titel vorhanden ist, auch als Verknüpfungen gespeichert. Dateien mit anderem Frontmatter bleiben als Text erhalten. Wenn sich eine Datei zwischen Vorschau und Import ändert, muss der Ordner neu ausgewählt werden.
- Der Ordnerimport durchläuft höchstens 8 Unterordnerebenen und 200 Markdown-Dateien mit insgesamt 8 MiB. Eine einzelne Datei über 500 KB wird in der Vorschau als nicht importierbar angezeigt. Versteckte Ordner und symbolische Links werden nicht durchlaufen. Der Import liest keine Anhänge, Bilder oder Dateien aus `.obsidian` und verändert den Quellordner nicht.
- Links auf Notiztitel bleiben im Markdown als `[[Titel]]` erhalten. Bei gleichnamigen Notizen kann ein Vault diese Links nicht eindeutig auflösen. Der Ordnerexport enthält nur Notizen, keine Anhänge, Agentenverläufe oder automatischen Live-Abgleich. Ein Abbruch der Ordnerauswahl schreibt nichts. Falls ein Dateisystemfehler einen Export unterbricht, bleibt der neu angelegte Teilordner zur manuellen Prüfung erhalten.

Wähle für persönliche Notizen einen privaten Ordner außerhalb öffentlich geteilter Git-Repositories. Import und Export erfolgen nur nach Klick und Ordnerwahl; Branchloom greift nicht automatisch auf andere Vaults zu. Ein Live-Abgleich findet nicht statt.

Die automatisch indizierten Quellen sind von den manuell geschriebenen Notizen getrennt. Die [Paritätsliste](PARITY.md) beschreibt weitere Ziele wie einen thematisch aus Agentengesprächen aufgebauten Graphen.
