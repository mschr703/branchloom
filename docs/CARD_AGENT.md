# Agent je Karte

Jede Karte folgt zunächst dem Agenten ihrer Spalte. Unter **Agent** in der Karte steht, was gerade gilt und woher es kommt, zum Beispiel „Folgt Umsetzung · Codex · High“.

**Agent festlegen** speichert für diese eine Karte einen Agenten, auf Wunsch mit Modell und Denkstufe. Er begleitet die Karte über alle Spalten und bleibt nach einem Neustart erhalten. Die Karte nennt dann, welche Zuweisung er ersetzt. **Nach Spalte** nimmt die Wahl zurück. Darunter lässt sich weiterhin ein anderer Agent nur für den nächsten Lauf wählen.

Modell und Denkstufe wählst du mit denselben [Feldern wie in einer Spalte](COLUMN_SETTINGS.md). Ein leeres Modell nimmt das aus dem Agentenprofil. Codex, Claude Code und Antigravity CLI nehmen eine Denkstufe an. Ultra gibt es nur bei Codex. Für Codex bietet der Regler die Stufen an, die die lokale Liste für dieses Modell bestätigt. Eine schon gespeicherte Kombination bleibt sichtbar. Beim einzelnen Start zeigt der Regler an, ob die Stufe von der Karte oder der Spalte kommt. Zurücksetzen stellt dann diesen Wert wieder her.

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

## Im Team

In einem Teamprojekt gilt die feste Wahl für alle. Setzen und zurücknehmen darf sie, wer im Projekt Aufgaben verwalten darf. Solange auf der Karte ein Agent arbeitet, bleibt sie gesperrt. Haben zwei Personen gleichzeitig gewählt, gilt die erste Wahl, die zweite Person sieht den neuen Stand und entscheidet noch einmal.

Das Team sieht Programm, Modell, Denkstufe und wer gewählt hat. Profilname, Befehl und Ordner bleiben auf dem Gerät, zu dem sie gehören. Ein eigenes Programm lässt sich für eine Teamkarte nicht festlegen, weil andere es nicht einrichten können.

**Zuständig**, **Agent** und **Ausführendes Gerät** stehen getrennt an der Karte. Eine Wahl macht niemanden zuständig und reserviert kein Gerät.

- **Auf dem Gerät des Team-Owners** startet erst etwas, wenn der Owner den Agenten an der Karte freigibt. Wählt jemand anderes neu, ist wieder eine Freigabe nötig. Bis dahin lässt sich die Karte nicht in eine Spalte verschieben, die dort sofort einen Agenten startet.
- **Auf dem eigenen Gerät** startet ein Mitglied mit dem eigenen Profil für dieses Programm. Modell und Denkstufe kommen von der Karte. Passen mehrere Profile, wählt die Person eines. Fehlt eines, lässt es sich dort einrichten. Ein anderes Programm geht nur als bewusste Wahl für diese Karte, und die Karte sagt vorher, dass es abweicht.
- **Eine Spalte** empfiehlt Mitgliedern ihren Agenten nur. Eine eigene Auswahl bleibt.

Am Lauf steht für alle das Programm, das wirklich gestartet ist, mit Modell und Denkstufe. Ältere Apps melden das nicht, dann nennt der Lauf nur die Person.

Wurde ein Agent festgelegt, bevor das Projekt geteilt war, gilt diese Wahl im Team nicht. Die Karte bietet dem Owner an, sie für alle festzulegen.

## Grenzen

Außerhalb eines Teams liegt die Wahl nur auf diesem Gerät. Zum Projektexport gehört sie nie. Ein Teamserver ohne Unterstützung für feste Agenten zeigt weder das Bedienfeld noch die Wahl.
