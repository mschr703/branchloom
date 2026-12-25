# An einer Karte weiterschreiben

Hat Claude Code an einer Karte gearbeitet, steht im Reiter **Agent** seine Antwort und darunter ein Schreibfeld. Was du dort schreibst, geht in dasselbe Gespräch. Claude Code weiß also noch, was der Auftrag war, was es gelesen und was es geändert hat. Eingabe sendet, Umschalt und Eingabe beginnt eine neue Zeile. Dasselbe Gespräch öffnet **Kartengespräch** neben dem Board.

Das geht auf eigenen Karten auf diesem Gerät, auch nach einem Neustart der App und nachdem eine Warteschlange oder ein Workflow mit der Karte fertig ist. Geteilte Karten haben ihren eigenen Weg, einem Agenten zu antworten.

## Was mitgeht

- Deine Nachricht, bis 4.000 Zeichen. Zugangsdaten werden erkannt und nicht gesendet.
- Hat sich die Karte seit dem letzten Mal geändert, etwa Beschreibung, Abnahmekriterien oder Regeln, gehen die geänderten Teile noch einmal mit. Was wegfiel, wird genannt.
- Hast du die Arbeitskopie der Karte auf einen neueren Stand des Projekts gebracht, steht auch das dabei.
- Einmal je Gespräch die Bitte, aus deiner Korrektur [eine Regel fürs Projekt](REVIEW_RULES.md#vorschläge-aus-korrekturen) vorzuschlagen.

## Rechte und Sperren

Jede Nachricht ist ein neuer Lauf und wird geprüft wie **Agent starten**: mit den [Rechten von Claude Code](WORKFLOW_STEPS.md#rechte-von-claude-code), die jetzt gelten, dem Zugriff der Spalte, der Zahl gleichzeitiger Läufe, einem angehaltenen Projekt und [Roblox Studio](ROBLOX_STUDIO.md). Claude Code läuft mit dem Konto, mit dem es auf diesem Gerät angemeldet ist. Haben sich Rechte oder Ordner geändert, während du geschrieben hast, fragt Branchloom vor dem Senden nach.

Solange eine Warteschlange oder ein Workflow an der Karte arbeitet, lässt sich hier nichts senden. Prüft danach ein anderer Agent das Ergebnis, erreicht deine Nachricht trotzdem den, der gearbeitet hat.

## Während Claude Code arbeitet

Deine Nachricht wartet und geht von selbst raus, sobald der Lauf fertig ist. **Zurückholen** bringt sie ins Feld zurück. Stoppst du den Lauf, scheitert er oder wird die App vorher geschlossen, startet nichts von selbst. Dann steht **Nicht gesendet** daran.

War die App zu, bevor der Lauf fertig war, steht dort **Unterbrochen**. Du kannst trotzdem weiterschreiben. Claude Code erfährt davon und soll zuerst nachsehen, was schon fertig ist. Der Eintrag unter [Entscheidungen](DECISION_INBOX.md) ist mit deiner Nachricht erledigt.

## Was Prüfer und Nachbesserung davon wissen

Deine gesendeten Nachrichten gehören zum Auftrag der Karte. Schreibst du „Ja, passe den Test an“, obwohl die Beschreibung etwas anderes sagt, gilt die Nachricht. Das wissen die [Prüfer](DESIGN_CHECK.md#der-prüflauf), der Manager beim Nachschauen, die Nachbesserung und jeder weitere Schritt eines Workflows.

- Es gehen nur Nachrichten mit, die der Agent bekommen hat. Was noch wartet, was du zurückgeholt hast und was der Agent geantwortet hat, geht nicht mit.
- Änderst du danach Titel oder Beschreibung oder fängst neu an, gilt wieder die Karte. Die Nachricht ist dann als älter gekennzeichnet.
- Hast du den Lauf zu einer Nachricht gestoppt, steht das dabei.
- Zusammen gehen bis zu 8.000 Zeichen mit, die neuesten zuerst.

## Wenn das Gespräch fehlt

Claude Code speichert seine Gespräche in seinem eigenen Ordner auf diesem Gerät und löscht alte nach einiger Zeit. Fehlt das Gespräch, sagt Branchloom das am Schreibfeld. Claude Code bekommt dann den ganzen [Auftrag der Karte](CARD_CONTEXT.md#was-der-agent-beim-start-bekommt) und deine letzten Nachrichten und liest den Stand der Dateien neu. Das gilt auch, wenn das Agentenprofil Gespräche nicht speichert.

**Neu anfangen** startet jederzeit einen Lauf ohne das frühere Gespräch und ohne deine früheren Nachrichten.

## Grenzen

- Läufe, die mit einer früheren Version oder im Terminal begonnen haben, lassen sich nicht im selben Gespräch fortsetzen.
- Codex beginnt bei einer Folgenachricht weiter neu und bekommt die Karte und deine letzten Nachrichten.
