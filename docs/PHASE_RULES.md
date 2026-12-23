# Regeln je Spalte

Der Stift im Spaltenkopf öffnet die Spalte. Unter **Agent und Ablauf** legt **Regeln dieser Spalte** fest, was mit einer ankommenden Karte passiert und was ein Agent hier darf. Jede Auswahl gilt sofort und startet nichts, auch nicht für Karten, die schon in der Spalte liegen.

| Wenn eine Karte hier ankommt | Was passiert |
| --- | --- |
| Nichts starten | Die Karte wird nur einsortiert. Das ist die Vorgabe. |
| Start anbieten, ich gebe ihn frei | Die Karte zeigt **wartet auf Freigabe**. **Freigeben und starten** in der Karte startet einen Lauf. |
| Agent sofort starten | Der Agent startet beim Verschieben, wie bisher mit dem Häkchen für die Automatik. Bestehende Häkchen bleiben gesetzt. |

Eine Freigabe gilt für genau eine Ankunft. Ein zweiter Klick startet nichts. Wer die Karte weiterschiebt, selbst einen Lauf startet oder sie in einen laufenden Workflow nimmt, beendet das Warten. Nach einem Neustart wartet die Karte weiter.

## Rechte des Agenten

Mit **Nur lesen** kann ein Agent in dieser Spalte lesen und planen, aber keine Dateien ändern. Das gilt für jeden Lauf in der Spalte: von Hand, beim Verschieben, im Workflow, in der Warteschlange und beim Fortsetzen eines Codex-Gesprächs. Die Regel kann Rechte nur einschränken. Ein Agentenprofil, das selbst weniger erlaubt, bekommt dadurch nicht mehr.

- **Codex** startet mit `--sandbox read-only --ask-for-approval never`. Schalter des Profils für mehr Rechte entfallen für diesen Lauf.
- **Claude Code** bekommt nur Werkzeuge zum Lesen, Suchen und Nachfragen. Werkzeuge aus MCP-Servern sind gesperrt.
- **Gemini CLI, Antigravity CLI und eigene Befehle** starten in dieser Spalte nicht, weil Branchloom ihnen das Schreiben nicht sicher verbieten kann. Die Karte nennt den Grund.

Eigene MCP-Server aus der persönlichen Codex-Konfiguration schränkt die Regel nicht ein. Wer dort ein Werkzeug mit Schreibrechten eingetragen hat, muss es selbst abschalten.

## Vorschau

Unter den Regeln zeigt eine **Beispielkarte**, was bei **Eintritt**, **Ende eines Agentenzugs** und **Austritt** passiert: welcher Agent mit welchem Modell, welcher Denkstufe und in welchem Ordner starten würde, was den Start gerade verhindert, wohin die Karte nach dem Lauf geht und welche Pflichtprüfungen noch fehlen. Die Vorschau benutzt dieselben Prüfungen wie ein echter Start und ändert nichts. Hat die Karte einen [festen Agenten](CARD_AGENT.md) oder einen eigenen [Arbeitsordner](CARD_WORKSPACE.md), steht das dabei.

Ein beendeter Zug allein gilt nicht als fertige Arbeit. Ob eine Karte danach weitergeht, legt die Prüfspalte des Projekts fest.

## Grenzen

- Die Regeln liegen auf diesem Gerät und bleiben beim Umbenennen und Umsortieren an ihrer Spalte. Beides startet nichts. **Aufbau kopieren** nimmt sie nicht mit.
- Nutzt eine laufende Warteschlange die Spalte, muss sie vor einer Änderung pausieren. Nach einer Änderung verlangt der nächste Start der Warteschlange eine neue Bestätigung.
- In einem Teamprojekt gibt es **Start anbieten** noch nicht. **Nur lesen** gilt dort für Läufe auf diesem Gerät.
- Referenzen, archivierte und abgeschlossene Karten warten nie auf einen Start.
