# Agent je Karte

Jede Karte folgt zunächst dem Agenten ihrer Spalte. Unter **Agent** in der Karte steht, was gerade gilt und woher es kommt, zum Beispiel „Folgt Umsetzung · Codex · High“.

**Agent festlegen** speichert für diese eine Karte einen Agenten, auf Wunsch mit Modell und Denkstufe. Er begleitet die Karte über alle Spalten und bleibt nach einem Neustart erhalten. Die Karte nennt dann, welche Zuweisung er ersetzt. **Nach Spalte** nimmt die Wahl zurück. Darunter lässt sich weiterhin ein anderer Agent nur für den nächsten Lauf wählen.

Modell und Denkstufe wählst du mit denselben Feldern wie in einer Spalte. Ein leeres Modell nimmt das aus dem Agentenprofil. Codex, Claude Code und Antigravity CLI nehmen eine Denkstufe an, Ultra gibt es nur bei Codex. Kennt die lokale Codex-Liste das Modell, stehen nur seine Stufen zur Wahl, und eine andere lässt sich nicht neu speichern. Sonst bleibt die Wahl offen und ein Hinweis sagt, dass sie nicht bestätigt ist. Eine schon gespeicherte Kombination bleibt.

## Was die Wahl auslöst

Nichts von selbst. Festlegen, Umbenennen, Sortieren und Importieren starten keinen Agenten. Nur eine Spalte mit **Start beim Verschieben** startet einen, und dann höchstens einmal je Eintritt. Ein laufender Agent bleibt, die Wahl gilt ab dem nächsten Lauf.

Beim Verschieben zeigt das Board, welchen Agenten der Zielspalte die feste Wahl ersetzt, und bietet den Weg zurück an.

## Was Vorrang hat

1. Ein Agent, den du nur für diesen Lauf wählst.
2. Ein Workflow-Schritt mit eigenem Agenten, eigenem Modell oder eigener Denkstufe, jede unabhängige Prüfung und jeder Schritt eines bestätigten Plans.
3. Der feste Agent der Karte.
4. Der Agent der Spalte.

Ein Workflow-Schritt, der nur den Agenten seiner Spalte wiederholt, gilt nicht als eigener Schritt. Dort arbeitet der feste Agent der Karte, auch in der Warteschlange. Deren Startprüfung nennt ihn neben der Karte.

Niemand prüft seine eigene Arbeit: Ist der feste Agent zugleich der unabhängige Prüfer des Ablaufs, hält der Ablauf vor dem Start an und nennt den Grund.

## Wenn der Agent fehlt

Ist der feste Agent abgeschaltet oder nicht mehr eingerichtet, startet kein anderer an seiner Stelle. Die Karte und ein angehaltener Ablauf nennen den Grund. Ein Verschieben, das ihn starten würde, wird zurückgenommen.

## Grenzen

Die Wahl liegt nur auf diesem Gerät und gehört nicht zum Projektexport. In Teamprojekten folgen Karten weiter ihrer Spalte.
