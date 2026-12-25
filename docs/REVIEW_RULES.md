# Projektregeln

Regeln entstehen aus deinen Kommentaren in Reviews oder aus dem [Startpaket](STARTER_PACK.md).

1. Einen Planvorschlag oder eine Karte mit Code-Diff öffnen und einen konkreten Kommentar speichern.
2. Am Kommentar **Als Projektregel übernehmen** klicken. Branchloom übernimmt den gespeicherten Kommentartext mit Planzeile beziehungsweise Dateipfad und Diff-Zeile als Quelle. Der Klick startet keinen Agenten. Danach steht am Kommentar, dass er eine Projektregel ist.
3. Unter **Workflows → Projektregeln** die Regel lesen, bearbeiten, für künftige Planung und Kartenstarts deaktivieren oder nach zweitem Klick entfernen. Die Regeln liegen je Projekt in der lokalen SQLite-Datenbank und bleiben nach einem Neustart erhalten.
4. Bei einer neuen **Ablauf vorschlagen**-Anfrage erhält der Planer, der nur lesen darf, nur aktivierte Regeln dieses Projekts. Höchstens zehn Regeln und insgesamt 4.000 Zeichen werden in Reihenfolge der letzten Bearbeitung mit Quellen-IDs übergeben. Im Formular wird dieser Datenzugriff angezeigt.

5. Auch jeder neue [Kartenstart](CARD_CONTEXT.md#was-der-agent-beim-start-bekommt) und der unabhängige Review-Schritt bekommen aktivierte Regeln mit, höchstens zehn und zusammen 2.000 Zeichen, die zuletzt bearbeiteten zuerst. Sind es mehr, nennt der Auftrag die Zahl der fehlenden. Im Kartenfenster lassen sie sich für einen Start abwählen.

6. In einem Teamprojekt bekommen auch Agenten der Mitglieder die aktivierten Regeln, mit denselben Grenzen. Lesen können sie nur Mitglieder, die im Projekt Agenten starten dürfen, in der Vorschau vor dem Start. Woher eine Regel stammt, geht nicht mit. Eine Regel mit erkannten Zugangsdaten oder privaten Pfaden bleibt auf diesem Gerät. Wer eine Regel nicht teilen will, schaltet **Bei Planung und Start nutzen** aus.

7. Liegt das Projekt bei einem gehosteten Teamserver, verwaltet dieser die Regeln. Beim [Teilen des Projekts](TEAM_SYNC.md#rules-paths-and-reports-in-a-hosted-project) gehen die aktivierten Regeln einmal mit, wenn der Owner das nicht abwählt. Danach stehen sie im Teamprojekt unter **Workflows → Projektregeln**. Mitglieder, die dort Agenten starten dürfen, sehen die eingeschalteten Regeln. Ändern kann sie nur der Owner, höchstens 30 mit je 2.000 Zeichen. Agenten bekommen die ersten zehn eingeschalteten, die zuletzt hinzugefügten stehen oben. Hat jemand die Liste inzwischen geändert, speichert Branchloom nichts und bietet den aktuellen Stand an. Die Regeln in der lokalen Sicherung des Projekts ändern sich dadurch nicht mehr.

Regeln sind durch den Nutzer bestätigter Projektkontext. Sie ändern keine CLI-Berechtigungen und werden nicht an bereits laufende Agenten gesendet. Ein Kommentar aus einem anderen Projekt lässt sich nicht übernehmen. Der Kommentar bleibt unverändert, wenn die Regel später bearbeitet oder entfernt wird. Diff- oder Plan-Kommentare werden nicht automatisch zu Regeln. Regeln aus dem Startpaket haben keinen Kommentar als Quelle, an ihnen steht **Startpaket**.

Eine automatische Wiederholungserkennung ist offen. Ein älterer Teamserver nimmt Regeln noch nicht auf, sie bleiben dann auf dem Gerät des Owners. Die Regeln sind nicht Teil des reduzierten Projektpakets; für eine vollständige Sicherung muss der lokale Branchloom-Datenordner gesichert werden.
