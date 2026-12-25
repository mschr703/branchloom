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

- **Codex** startet mit `--sandbox read-only --ask-for-approval never`. Schalter des Profils für mehr Rechte entfallen für diesen Lauf. Eigene MCP-Server aus der persönlichen Codex-Konfiguration, verbundene Apps und Plugins sind für diesen Lauf abgeschaltet, denn sie arbeiten außerhalb der Sandbox. Die Konfiguration selbst ändert Branchloom nie. Nennt Codex seine Server nicht, startet nichts. Workflow-Schritte und andere Einzelläufe laden die persönliche Konfiguration hier gar nicht.
- **Claude Code** bekommt nur Werkzeuge zum Lesen, Suchen und Nachfragen. Werkzeuge aus MCP-Servern sind gesperrt.
- **Gemini CLI, Antigravity CLI und eigene Befehle** starten in dieser Spalte nicht, weil Branchloom ihnen das Schreiben nicht sicher verbieten kann. Die Karte nennt den Grund.

## Vorschau

Unter den Regeln zeigt eine **Beispielkarte**, was passiert, wenn die **Karte ankommt**, der **Agent fertig** ist und die **Karte weitergeht**: welcher Agent mit welchem Modell, welcher Denkstufe und in welchem Ordner starten würde, was den Start gerade verhindert, wohin die Karte nach dem Lauf geht und welche Pflichtprüfungen noch fehlen. Die Vorschau benutzt dieselben Prüfungen wie ein echter Start und ändert nichts. Hat die Karte einen [festen Agenten](CARD_AGENT.md) oder einen eigenen [Arbeitsordner](CARD_WORKSPACE.md), steht das dabei.

## Wie es danach weitergeht

Ein beendeter Zug allein gilt nicht als fertige Arbeit. Was danach mit der Karte passiert, legt diese Auswahl fest:

| Wie es danach weitergeht | Was passiert |
| --- | --- |
| Wie im Projekt eingestellt | Es gilt die Prüfspalte des Projekts. Das ist die Vorgabe. |
| Karte bleibt, ich verschiebe sie | Die Karte bleibt nach jedem Lauf hier, auch wenn das Projekt eine Prüfspalte hat. |
| Nach belegter Änderung von selbst weiter | Nach einem direkten Einzellauf mit Codex, der sauber endet und eine neue Änderung in Git hinterlässt, geht die Karte in die **nächste Spalte**. In allen anderen Fällen bleibt sie hier. |
| Nur mit meiner Freigabe weiter | Nach rechts geht die Karte nur, wenn du sie freigibst. Zurück geht sie immer frei. |

Nach einem Lauf geht eine Karte nie von selbst in die letzte Spalte, in eine Spalte namens „Fertig“ oder ähnlich und nie in eine Spalte, die sofort einen Agenten startet. So entsteht keine Kette von Läufen. Fertig ist sie erst, wenn ihr Ergebnis [übernommen](INTEGRATION_QUEUE.md#nach-dem-übernehmen) ist. Ändert sich die Regel oder die Karte während des Laufs, bleibt die Karte liegen.

Bei **Nur mit meiner Freigabe weiter** lehnt Branchloom bloßes Ziehen, die Sammelleiste und den Spaltenwechsel in der Karte ab. Freigeben kannst du an der Karte mit **Freigeben und nach … verschieben** oder über **Verschieben** im Kartenmenü, dort auch in eine andere Spalte. Die Freigabe gilt genau für den Stand, den du siehst: Hat sich die Karte seitdem geändert, lief inzwischen ein weiterer Lauf oder arbeitet gerade ein Agent, wird sie abgelehnt. Startet die nächste Spalte sofort einen Agenten, steht das vor der Freigabe dabei. Endet ein Lauf ohne Fehler, zeigt die Karte **wartet auf Freigabe**.

Ein Workflow hält vor dem Schritt an, der eine Karte aus so einer Spalte weiterführen würde, und fragt mit seiner üblichen Freigabe. Vorschau und Warteschlange zählen den Schritt als Freigabe. Eine ausdrückliche Vorabfreigabe beim Start einer Arbeitsrunde oder einer Warteschlange mit Endzeit gilt auch hier.

## Im Board

Im Spaltenkopf zeigt ein Schloss, dass hier deine Freigabe nötig ist, ein Pfeil, dass Karten von selbst weitergehen, und ein Auge, dass Agenten hier nur lesen. Beim Zeigen darauf stehen alle Regeln der Spalte. Das Startzeichen für den sofortigen Start bleibt daneben sichtbar.

## Im Team

In einem Teamprojekt gelten die Regeln einer Spalte für alle. Jeder sieht sie im Spaltenkopf, in den Einstellungen der Spalte und an der Karte. Ändern können sie nur der Owner und Admins, die Karten verwalten dürfen. Dabei steht, wer sie zuletzt festgelegt hat. Name, Farbe und Regeln einer Spalte haben einen gemeinsamen Stand: Hat inzwischen jemand anderes etwas daran geändert, wird die eigene Änderung abgelehnt und das Board neu geladen.

| Regel | Was im Team gilt |
| --- | --- |
| **Start anbieten** | Die Karte zeigt **wartet auf Start**. Der Owner gibt den Start in seiner App für sein Gerät frei. Ein Mitglied, das Agenten starten darf, startet auf dem eigenen Gerät. Der erste Start beendet das Warten für alle. |
| **Agent sofort starten** | Der Agent startet auf dem Gerät des Owners. Nur der Owner kann das einschalten, in seiner App. |
| **Nur lesen** | Gilt auf jedem Gerät. Ein Mitglied kann hier nur mit Codex oder Claude Code starten. Folgestarts und Reparaturläufe gehen in so einer Spalte nicht. Aufheben kann die Regel nur der Owner in seiner App. |
| **Nach belegter Änderung von selbst weiter** | Gilt nach einem erfolgreichen Lauf eines Mitglieds, der eine neue Änderung hinterlässt. Der Bericht des Laufs nennt die Spalte, in die die Karte ging. Auf dem Gerät des Owners gilt weiter nur ein Einzellauf mit Codex. |
| **Nur mit Freigabe weiter** | Freigeben kann, wer Karten verwalten darf, an der Karte oder über **Verschieben**. Die Sammelauswahl verschiebt solche Karten nicht. Die Freigabe gilt nur für den Lauf, den man gesehen hat. |

Verliert die Person, die **von selbst weiter** eingestellt hat, ihre Rechte, ruht dieses Weitergehen. Die Karten bleiben liegen, bis jemand mit Rechten **Regel weiter gelten lassen** wählt.

Mit einem Teamserver in der Cloud läuft kein Gerät für alle. Dort gibt es keinen sofortigen Start. Owner und Admins legen dafür unter **Agent dieser Spalte** Programm, Modell und Denkstufe fest. Das ist auf jedem Gerät als Vorschlag eingestellt und startet nichts. Dort können sie **Nur lesen** auch wieder aufheben.

Ein älterer Teamserver kennt die Regeln nicht. Dann zeigt das Board keine an. Eine ältere App bekommt für eine Spalte mit **Nur lesen** keinen Start und kann keine Karte aus einer Spalte mit Freigabe weiterschieben.

## Entscheidungen

Karten, die auf eine Freigabe zum Start oder zum Weitergehen warten, stehen auch unter **Entscheidungen**, im Projekt und über alle Projekte. Im Projekt gibst du sie [direkt dort](DECISION_INBOX.md#direkt-entscheiden) oder in der Karte frei. Die Liste über alle Projekte öffnet die Karte.

## Grenzen

- Die Regeln eines eigenen Projekts liegen auf diesem Gerät. Sie bleiben beim Umbenennen und Umsortieren an ihrer Spalte. Beides startet nichts. **Aufbau kopieren** nimmt sie nicht mit.
- Wird die nächste Spalte gelöscht oder nach links sortiert, bleibt die Karte bei **von selbst weiter** liegen. Eine Freigabe schlägt dann die nächste Spalte rechts vor.
- Nutzt eine laufende Warteschlange die Spalte, muss sie vor einer Änderung pausieren. Nach einer Änderung verlangt der nächste Start der Warteschlange eine neue Bestätigung.
- Im Team startet niemand einen Agenten auf dem Gerät einer anderen Person. Auch eine Freigabe gibt keine Rechte an fremden Profilen oder Abos.
- **Agentenzüge** und die Leiste am Board nennen ein automatisches Weitergehen im Team bisher nur, wenn es in die Prüfspalte führt. In allen anderen Fällen steht es im Bericht des Laufs an der Karte.
- Referenzen, archivierte und abgeschlossene Karten warten nie auf einen Start.
