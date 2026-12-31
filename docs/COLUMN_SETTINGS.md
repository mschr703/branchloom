# Spalten und Agent-Einstellungen im Board

Der Stift im Spaltenkopf und **Alle Spalten** im Board-Menü öffnen dieselbe Ansicht. Links steht die sortierbare Liste, rechts stehen Name, Zweck, Symbol und Farbe der gewählten Spalte. Der Zweck ist ein Satz mit höchstens 160 Zeichen und erscheint im leeren Spaltenbereich sowie beim Zeigen auf den Namen. Wenn der Manager Karten einsortiert, liest er ihn zusammen mit dem Namen. Symbol und Farbe ergänzen den Namen, sie ersetzen ihn nicht.

Diese Angaben, die Reihenfolge und neue Spalten gelten erst nach **Änderungen prüfen** und **Übernehmen**. Der Vergleich nennt je Spalte den bisherigen und den neuen Wert. Abbrechen verändert nichts. Das ganze Board wird in einem Schritt gespeichert oder gar nicht. Hat jemand die Spalten inzwischen geändert, bleiben die eigenen Eingaben erhalten, und der Vergleich entsteht neu. Karten und Workflow-Schritte behalten ihre Spalten-ID. Umbenennen und Umordnen starten keinen Agenten. Läuft die Warteschlange, sind Reihenfolge und neue Spalten gesperrt.

In einem gemeinsamen Projekt sehen alle den Zweck. Ändern können ihn Owner und Projekt-Admins mit dem Recht zur Aufgabensteuerung. Der Teamserver prüft Rechte, den verglichenen Stand und alle Spalten zusammen. Auf älteren Teamservern bleibt das bisherige Blatt für Name und Farbe.

**Aufbau kopieren** merkt sich Namen, Zweck, Symbole, Farben und Reihenfolge auf diesem Gerät. In einem anderen Projekt fügt **Aufbau einfügen** sie als ungespeicherten Entwurf ein. Gleichnamige Spalten werden angepasst, fehlende ergänzt, keine wird entfernt. Karten, Agenten und Regeln gehören nicht dazu.

Die Einstellungen einer Spalte haben zwei Reiter. **Spalte** enthält Name, Aussehen und das Entfernen der Spalte. **Agent und Ablauf** gilt sofort, ohne Knopf zum Speichern: Agent, Modell, Denkstufe, [Regeln für Start und Rechte](PHASE_RULES.md) und gespeicherte Sitzungen der Karten, die gerade in dieser Spalte liegen. Die Sitzungszeilen öffnen die zugehörige Karte. Frühere Läufe einer inzwischen verschobenen Karte werden hier nicht mitgezählt.

Namen müssen im Projekt eindeutig sein, unabhängig von Groß-/Kleinschreibung. Zwei Spalten können ihre Namen in einem Schritt tauschen. Die **To Do**-Spalte lässt sich nur bei ausgeschalteter Warteschlange umbenennen. Soll die Queue später wieder laufen, muss eine Spalte mit dem Namen **To Do** vorhanden sein.

**Spalte entfernen** ist nur für eine wirklich leere Spalte ohne gespeicherten Workflow-Schritt verfügbar. Nach einem zweiten Klick auf **Spalte löschen** wird die Spalte entfernt und die übrige Reihenfolge lückenlos gespeichert. Aktive und archivierte Karten, Workflow-Referenzen und die letzte verbleibende Spalte verhindern das Löschen. Für **To Do** muss die Queue ausgeschaltet sein; eine spätere Queue-Aktivierung braucht wieder eine Spalte dieses Namens. Das Löschen startet keinen Agenten und entfernt keine Projektdateien.

Unter **Agent und Ablauf** stehen **Agent**, **Modell** und **Denkstufe**. Eine Auswahl gilt sofort, ein selbst getippter Modellname, sobald du das Feld verlässt. Die Einstellungen gelten auch dann, wenn beim Ankommen einer Karte nichts startet: Ein manueller Kartenlauf mit dem Spaltenagenten sowie ein Workflow-Schritt mit diesem Agenten benutzen die Spaltenwerte. Ob eine ankommende Karte einen Lauf startet, legen die [Regeln der Spalte](PHASE_RULES.md) fest. Ohne zugewiesenen Agenten lässt sich kein Start wählen.

Ein leeres Modell übernimmt das Modell aus dem Agentenprofil oder dessen CLI-Standard. Eine leere Denkstufe übernimmt den Standard der CLI. Die Spaltenwerte werden beim Start als eigene CLI-Argumente übergeben. Für Codex verwendet Studio `-m <Modell>` und `-c model_reasoning_effort="<Wert>"`; für Claude und [Antigravity](ANTIGRAVITY_CLI.md) `--model` und `--effort`, für Gemini `-m`. Bei einem eigenen CLI-Agenten gehören Modellargumente in dessen Agentenprofil. **Eine Denkstufe gibt es für Codex, Claude Code und Antigravity CLI.** Codex kennt `low`, `medium`, `high`, `xhigh`, `max` und `ultra` laut [Konfigurationsreferenz](https://developers.openai.com/codex/config-reference). [Claude Code](https://code.claude.com/docs/en/cli-reference) und [Antigravity](https://antigravity.google/docs/cli/commands/effort) kennen `low` bis `max`; `ultra` fehlt dort in der Auswahl und wird beim Speichern abgelehnt.

Der Regler zeigt die gewählte Denkstufe. Ziehe ihn mit der Maus, klicke auf den Namen einer Stufe oder wechsle mit den Pfeiltasten zwischen den angebotenen Stufen. Jede Stufe hat überall in Branchloom dieselbe Farbe, und daneben steht in Worten, was sie bedeutet, etwa „Gründlich“ bei High. Ohne eigene Auswahl zeigt der Regler einer Karte leise die Stufe, die sie von der Spalte übernimmt. **Pos1** und der Pfeil neben dem Regler stellen den Standard wieder her. Beim Wechsel zu einem Modell, das die bisherige Stufe nicht anbietet, setzt Branchloom die Auswahl zurück und zeigt den neuen Wert an.

- **Codex** meldet die Stufen je Modell auf diesem Gerät. Solange für das gewählte oder geerbte Modell keine Stufen vorliegen, lässt sich nur der Standard verwenden. Über **Erneut prüfen** kannst du die lokale Liste neu einlesen.
- **Claude Code** meldet das nicht. Fehlt die Stufe, nimmt es laut Dokumentation die nächste niedrigere.
- **Antigravity** meldet das hier nicht. Fehlt die Stufe, endet der Start mit einem Fehler.

Bereits gespeicherte Werte bleiben unverändert, auch wenn die lokale Codex-Liste sie nicht bestätigt.

Automatische Codex-Workflow-Schritte verwenden `codex exec --approve-for-me`. Die installierte CLI kombiniert diese Option nicht mit `--sandbox`. Studio entfernt deshalb ein gleichwertiges `--sandbox workspace-write` aus dem Agentenprofil nur für diesen Start; `read-only`, `danger-full-access` und Sandbox-Bypass werden für automatische Workflows abgelehnt. Interaktive Kartenläufe behalten ihre Profilargumente.

Eine einzelne Karte kann davon abweichen und einen [festen Agenten](CARD_AGENT.md) mit eigenem Modell und eigener Denkstufe behalten.

**Vorrangregel:** Ein explizit gewählter Karten- oder Workflow-Agent, der vom gespeicherten Spaltenagenten abweicht, benutzt sein Agentenprofil und seine CLI-Defaults. Spaltenmodell und -Effort gelten nur, wenn der tatsächlich gestartete Agent die ID des Spaltenagenten hat. Ein [explizites Modell oder Effort im Workflow-Schritt](WORKFLOW_STEPS.md) ersetzt anschließend nur den jeweiligen Wert. Der globale Workflow-Planer hat eigene Agent-/Modell-/Effort-Einstellungen und wird davon nicht geändert.

Bestehende Spalten erhalten bei der SQLite-Migration `NULL` für Modell und Effort; ihre bisherigen Agenten und Autostart-Werte bleiben erhalten. Ungültige Modellkennungen, Effort-Werte und nicht unterstützte Agentkombinationen werden beim Speichern abgewiesen.
