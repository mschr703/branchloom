# Projektregeln aus Reviews

1. Einen Planvorschlag oder eine Karte mit Code-Diff öffnen und einen konkreten Kommentar speichern.
2. Am Kommentar **Als Projektregel übernehmen** klicken. Branchloom übernimmt den gespeicherten Kommentartext mit Planzeile beziehungsweise Dateipfad und Diff-Zeile als Quelle. Der Klick startet keinen Agenten.
3. Unter **Workflows → Projektregeln aus Reviews** die Regel lesen, bearbeiten, für künftige Planung und Kartenstarts deaktivieren oder nach zweitem Klick entfernen. Die Regeln liegen je Projekt in der lokalen SQLite-Datenbank und bleiben nach einem Neustart erhalten.
4. Bei einer neuen **Ablauf vorschlagen**-Anfrage erhält der lesende Codex-Planer nur aktivierte Regeln dieses Projekts. Höchstens zehn Regeln und insgesamt 4.000 Zeichen werden in Reihenfolge der letzten Bearbeitung mit Quellen-IDs übergeben. Im Formular wird dieser Datenzugriff angezeigt.

5. Auch jeder neue [Kartenstart](CARD_CONTEXT.md#was-der-agent-beim-start-bekommt) und der unabhängige Review-Schritt bekommen aktivierte Regeln mit, höchstens zehn und zusammen 2.000 Zeichen, die zuletzt bearbeiteten zuerst. Sind es mehr, nennt der Auftrag die Zahl der fehlenden. Im Kartenfenster lassen sie sich für einen Start abwählen.

6. In einem Teamprojekt, das dieses Gerät selbst bereitstellt, bekommen auch Agenten der Mitglieder die aktivierten Regeln, mit denselben Grenzen. Lesen können sie nur Mitglieder, die im Projekt Agenten starten dürfen, in der Vorschau vor dem Start. Woher eine Regel stammt, geht nicht mit. Eine Regel mit erkannten Zugangsdaten oder privaten Pfaden bleibt auf diesem Gerät. Wer eine Regel nicht teilen will, schaltet **Bei Planung und Start nutzen** aus.

Regeln sind durch den Nutzer bestätigter Projektkontext. Sie ändern keine CLI-Berechtigungen und werden nicht an bereits laufende Agenten gesendet. Ein Kommentar aus einem anderen Projekt lässt sich nicht übernehmen. Der Kommentar bleibt unverändert, wenn die Regel später bearbeitet oder entfernt wird. Diff- oder Plan-Kommentare werden nicht automatisch zu Regeln.

Eine automatische Wiederholungserkennung ist offen. Läuft das Team über einen Cloud-Dienst, gehen die Regeln noch nicht an Mitglieder. Die Regeln sind nicht Teil des reduzierten Projektpakets; für eine vollständige Sicherung muss der lokale Branchloom-Datenordner gesichert werden.
