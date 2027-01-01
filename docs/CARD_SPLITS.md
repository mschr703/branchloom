# Teilkarten aus einer Karte planen

Öffne eine Board-Karte und wähle unter **Teilkarten** den Knopf **Teilkarten planen**. Du kannst zwei bis acht Teilkarten mit Titel, Beschreibung und einem Vorgänger aus den vorherigen Entwurfszeilen bearbeiten. Die Quelle ist die geöffnete Karte. Nach **Vorschau prüfen** zeigt Branchloom Zielspalte, Titel, Beschreibungen und Abhängigkeiten; bis dahin wird keine Karte gespeichert. Erst **Diese Teilkarten anlegen** übernimmt alle Karten und ihre Links gemeinsam in die lokale Datenbank. Die neue Liste unter der Quellkarte öffnet jede Teilkarte. Auf einer Teilkarte führen Links zur Quellkarte und gegebenenfalls zum Vorgänger.

Die Zielspalte muss manuell sein. Eine Spalte mit automatischem Agentenstart ist ausgeschlossen. Bei eingeschalteter oder pausierter To-Do-Warteschlange wird außerdem die To-Do-Spalte ausgeschlossen. Der Hauptprozess wiederholt diese Prüfung beim Bestätigungsklick. Dadurch startet die Übernahme selbst keinen Agenten. Werden die neuen Karten später in eine aktive Queue gebracht oder wird ein Agent von Hand gestartet, gelten die normalen Einstellungen.

Die Vorschau berücksichtigt den Inhalt der Karte, die Zielspalte, die Warteschlange, vorhandene Teilkarten und den Entwurf. Im lokalen Projekt gehören auch direkte Verbindungen zu anderen Karten dazu. Hat sich etwas geändert, prüfe die Vorschau erneut. Scheitert das Speichern, legt Branchloom keine der neuen Karten an. Insgesamt sind bis zu 30 Teilkarten pro Ausgangskarte möglich.

## Was wartet worauf?

Angenommen, die Karte „Brücke bauen“ wartet auf „Flusslauf festlegen“. Danach soll eine Probefahrt stattfinden. Wenn du die Brücke in „Pfeiler“ und „Fahrbahn“ aufteilst, gilt im lokalen Projekt folgende Reihenfolge.

1. Zuerst muss der Flusslauf feststehen. Erst danach kann die Arbeit an den Pfeilern beginnen.
2. Wartet die Fahrbahn auf die Pfeiler, folgt sie als Nächstes. Sind beide Teile unabhängig, können sie parallel laufen.
3. Die Probefahrt wartet auf den letzten Teil jedes Zweigs. Bei paralleler Arbeit braucht sie also beide Ergebnisse.

Das gilt auch, wenn du einen Teil weiter aufteilst. Die [Automatik](QUEUE.md) überspringt die Ausgangskarte. Ein erledigter Vorgänger braucht weiterhin den [passenden Nachweis](PARALLEL_RUNS.md). Die Freigabe für eine Ausgangskarte gilt nicht automatisch für deren Teile. Änderst du einen direkt benötigten Teil, prüfe sein Ergebnis erneut.

Lass alle erforderlichen Teile aktiv. Bei einer teilweise archivierten Gruppe kann die nächste Karte gesperrt bleiben. Sind alle Teile archiviert, gelten wieder die ursprünglichen Verbindungen. Ist die Ausgangskarte an einen Ablauf oder eine Pflichtprüfung gebunden, kläre das vor dem Aufteilen. Läuft bereits ein Teil oder liegt sein Ergebnis vor, lässt sich an der Ausgangskarte keine neue Voraussetzung mehr hinzufügen. Plane die zusätzliche Arbeit dann auf einer eigenen Karte. Eine Aufteilung, die einen Kreis oder mehr als acht direkte Voraussetzungen erzeugen würde, wird abgelehnt.

Die Teilung gehört zum lokalen Projekt. Das [Projektpaket ab Version 3](PROJECT_PACKAGE.md) übernimmt gespeicherte Startbedingungen zwischen Teilkarten als normale Kartenverbindungen. Die ursprüngliche Zuordnung zur Hauptkarte und die Teilungshistorie bleiben im Ausgangsprojekt.
