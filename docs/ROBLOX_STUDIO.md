# Roblox Studio

Codex und Claude Code können von einer Karte aus in Roblox Studio arbeiten. Sie können Skripte lesen und ändern, Teile bauen, das Testspiel starten und den Bildschirm sowie die Ausgabe prüfen. Dafür reicht der [MCP-Server von Roblox Studio](https://create.roblox.com/docs/studio/mcp). Rojo ist optional.

## Einrichten

1. Öffne dein Spiel in Roblox Studio. Es muss schon einmal gespeichert sein, bei Roblox oder als Datei auf dem Computer. Sonst gibt es keine Fassung zum Zurückholen.
2. Schalte in Studio unter **Assistent → „…“ → Einstellungen → MCP-Server** den Punkt **Studio als MCP-Server aktivieren** ein. Auf Englisch heißt er **Enable Studio as MCP server**.
3. Wähle in Branchloom unter **Einstellungen → Rechte → Roblox Studio** das Spiel für dieses Projekt. In einem Teamprojekt steht die Auswahl unter **Agenten**.

4. Für eine getrennte Testfassung klicke auf **Entwicklungskopie erstellen** und wähle deine gespeicherte lokale Datei. Öffne die neue Kopie in Studio und wähle genau dieses Fenster in Branchloom aus. Im Team brauchst du zum Bearbeiten eine eigene Entwicklungskopie. Änderungen an ihr gelangen nicht automatisch ins gemeinsame Spiel.
5. Erlaube den Zugriff für den gewünschten Agenten. Für Codex aktiviere **Codex darf dieses Spiel bearbeiten**. Claude Code braucht **Dateien und Befehle** unter [Claude Code in automatischen Läufen](WORKFLOW_STEPS.md#rechte-von-claude-code). Die Freigaben gelten getrennt pro Projekt und Gerät.

Die Einstellung erscheint nur, wenn Roblox Studio auf dem Computer installiert ist. Wenn du eine lokale Datei in einem anderen Studio-Fenster öffnest, wähle das neue Fenster erneut aus.

Ist das Projekt erkennbar ein Roblox-Spiel und noch kein Spiel gewählt, [weist der Manager einmal darauf hin](PROJECT_CHAT.md#pointing-out-a-missing-setting). Er schaltet nichts selbst ein.

## Was beim Start passiert

- **Persönliche Codex-Verbindungen.** Ohne Studio-Freigabe schaltet Branchloom beim Start einer Karte mit der üblichen Codex-CLI den Eintrag `Roblox_Studio` und Verbindungen über `StudioMCP` oder `Roblox/mcp.bat` für diesen Lauf ab. Deine Codex-Einstellungen bleiben erhalten. Kann Codex seine MCP-Server nicht auflisten, startet die Karte nicht. Eigene Startprogramme und anders benannte Vermittlungsdienste kann Branchloom so nicht zuverlässig erkennen.
- **Nacheinander.** Es gibt ein Studio, also arbeitet immer nur eine Karte darin. Die anderen zeigen **Wartet auf Roblox Studio**. An der Karte lässt sich unter den Startoptionen **In Roblox Studio arbeiten** ausschalten, dann läuft sie neben anderen und ändert nichts im Spiel.
- **Nur dieses Spiel.** Branchloom legt das Spiel fest, der Agent kann kein anderes ansprechen. Ist es nicht offen, zweimal offen oder läuft gerade das Testspiel, wartet die Karte in der Warteschlange. Ein direkter Start nennt den Grund.
- **Vorher speichern.** Vor der ersten Änderung speichert Branchloom eine Fassung mit dem Titel der Karte und danach noch eine. Liegt das Spiel bei Roblox, geht es in Studio über den Versionsverlauf zurück. Liegt es als Datei auf dem Computer, schreibt Studio in diese Datei, und Branchloom legt von der Fassung vor der Karte eine Kopie an, höchstens 20 je Projekt. Wo sie liegt, steht im Bericht. Gelingt das Speichern nicht, ändert der Agent nichts.
- **Selbst testen.** Der Startauftrag bittet den Agenten, das Testspiel zu starten, die Ausgabe zu lesen, Fehler zu beheben und das Testspiel zu beenden.
- **Beim Wechsel des Spielmodus.** Meldet Studio für die lokale Kopie kurz nur den Fensternamen und die ID, fragt Branchloom die Fensterliste erneut ab. Erst wenn Fenster, Datei und Modus zweimal übereinstimmen und die Freigabe noch gilt, geht es weiter. Bei unklarem Ausgang prüfe in Studio, ob das Spiel noch läuft. Beende es gegebenenfalls und kontrolliere vor dem Speichern die geöffnete Datei.
- **Bericht.** Am Ende des Verlaufs steht, welche Skripte im Editor geändert wurden, ob der Agent sonst im Spiel gearbeitet hat, wie oft getestet wurde und ob der Stand danach gespeichert ist.
- **Vorher und nachher.** Sieht sich der Agent das Spiel an, behält Branchloom sein letztes Bild vor der ersten Änderung und sein letztes danach, auf diesem Computer und höchstens 80 Bilder je Projekt. Sie stehen klein [am Ergebnis und an der Karte](RESULTS.md#vorher-und-nachher). Macht der Agent kein Bild, gibt es keins.

## Fehler aus dem Testspiel als Karten

Aktiviere auf diesem Gerät unter [Erweiterungen](EXTENSIONS.md#plugins) das Plugin **Studio Models** und [wähle das Spiel für dieses Projekt](#einrichten). Klicke oben auf das Symbol mit den Tonwellen. Unter **Roblox Studio** kannst du **Fehler und Bild aus Testspiel holen** wählen. Erst dann fragt Branchloom die Konsole ab. Gibt es keine Fehler, siehst du einen Hinweis und es entsteht kein Entwurf.

- **Ein Entwurf je Fehler.** Er nennt das Skript, die ganze Meldung und den Weg dorthin. Kam ein Fehler öfter, steht die Zahl dabei. Erst **Karten anlegen** legt etwas an, und kein Agent startet dadurch, außer du wählst selbst eine Spalte, die Agenten startet.
- **Ein Bild vom Testspiel.** Es entsteht nur bei deinem Klick und zeigt das Spiel in diesem Moment, nicht im Moment des Fehlers. Du kannst es bei jedem Entwurf entfernen. Läuft das Testspiel nicht mehr, gibt es kein Bild.
- **Keine zweite Karte.** Steht der Fehler schon in einer offenen Karte, zeigt Branchloom diese unter **Schon geplant**. Kommt er wieder, obwohl die Karte erledigt ist, gibt es einen neuen Entwurf. Auf einem Teamboard erkennt Branchloom vorhandene Karten nur am Titel.
- **Zusammen mit einer [Feedback-Runde](FEEDBACK_ROUND.md).** In der Durchsicht kannst du mit derselben Aktion weitere Fehler zu dem holen, was du gesagt hast. Bereits gespeicherte Entwürfe und Bilder bleiben nach dem Entfernen von Studio Models verfügbar.

Im Spiel ändert sich dabei nichts. Solange eine Karte in Studio arbeitet, geht es nicht, denn dann gehört das Testspiel ihrem Agenten. Startest du später einen Agenten an der Karte, bekommt er Meldung und Bild.

Studio kennzeichnet Fehler in seiner Ausgabe nicht. Branchloom erkennt sie am Weg dorthin, den Studio unter die Meldung schreibt, oder am Skript davor. Eine eigene Warnung mit `warn` wird deshalb meist keine Karte, ein endloses Warten mit `WaitForChild` schon. Fehler von Plugins zählen nicht. Auf einmal kommen höchstens 20 Entwürfe, den Rest holst du danach.

## Was gesperrt bleibt

Branchloom gibt eine feste Liste von Werkzeugen weiter. Nicht dabei sind Veröffentlichen, Hochladen, das Öffnen und Schließen von Spielen und Rechte des Roblox-Kontos. Neue Werkzeuge einer späteren Studio-Version bleiben zu, bis Branchloom sie kennt. Andere MCP-Server aus der eigenen Claude-Konfiguration sind in diesem Lauf nicht verbunden.

`execute_luau` führt Code mit den Rechten eines Studio-Plugins aus. Auf Teamkarten prüft Claude Code deshalb jeden Aufruf einzeln. Diese Prüfung ist ein Modell und keine Sandbox.

## Grenzen

- Die Studio-Verbindung gilt für freigegebene Kartenläufe mit Schreibzugriff. Reine Leseprüfungen und interaktive Terminals erhalten sie nicht.
- Änderungen im Spiel stehen nicht im Git-Vergleich der Karte. Sie erscheinen in Studio und im Bericht des Laufs.
- [**Zurücknehmen**](INTEGRATION_QUEUE.md#zurücknehmen) an einer Karte ändert nur Dateien im Projektordner, nicht das Spiel in Studio.
- Einzelne Karten lassen sich im Spiel nicht getrennt zurücknehmen, wenn nach ihnen schon andere im Spiel gearbeitet haben. Versionsverlauf und Kopie stellen immer das ganze Spiel wieder her.
- Schließt jemand Studio während eines Laufs, sagt der Agent das im Abschlussbericht. Nach einem Neustart von Branchloom beginnt die Karte neu.
- Das Holen der Fehler ist mit nachgebauten Antworten geprüft, die einer Aufzeichnung aus Roblox Studio folgen, noch nicht mit einem laufenden Studio.
