# Projektweit sicher anhalten

Mit **Sicher anhalten** in der oberen Leiste sperrst du neue Agentenstarts für das ausgewählte Projekt. Das gilt für manuelle Kartenstarts und Codex-Fortsetzungen, Spalten-Autostart, Übergaben, Workflow-Folgeschritte, neue Karten aus der To-Do-Queue und neue Mitgliederläufe auf anderen Geräten. Ein Start wird auch unmittelbar vor der dauerhaften Sitzungsreservierung erneut geprüft. Ausstehende automatische CLI-Startwiederholungen werden verworfen. Eine noch nicht beanspruchte Mitgliederreservierung läuft beim Pausieren sofort ab; ein verspäteter Claim kann daraus keinen CLI-Prozess starten.

Bereits laufende Agenten werden nicht beendet. Ihre Ausgabe, der Exit-Code und der Workflow-Fortschritt werden weiter gespeichert. Solange lokale Agenten, beanspruchte Mitgliederläufe, Integrationstests oder eine Integrationsübernahme laufen, steht **Anhalten angefordert** über der Arbeitsfläche. Die aufklappbare Liste nennt die noch gemeldete Arbeit und führt zur Karte. Bei einem Mitgliederlauf kann der Host nur dessen zuletzt bestätigten Zustand sehen; ein unterbrochenes Gerät erfordert den Abschlussbericht oder eine dokumentierte Owner-Auflösung. Erst wenn keine dieser Arbeiten mehr offen ist, erscheint **Projekt angehalten**. Die Anzeige aktualisiert sich bei Agentenereignissen und regelmäßig aus SQLite.

Eine aktive Queue wird sofort pausiert. Ihre bereits beanspruchte Karte und ihre Workflow-Historie bleiben erhalten. Ein laufender Workflow beendet den aktuellen Agentenschritt, startet aber keinen Nachfolger. Nach dem Ende bleibt der Workflow pausiert; der abgeschlossene Schritt ist weiterhin als Ergebnis sichtbar. Auch eine manuell bestätigte Integrationsübernahme oder ein neuer Integrationstest kann während der Projektsperre nicht beginnen. Eine bereits reservierte Übernahme bzw. ein laufender Test wird fertig verarbeitet und nicht zurückgerollt.

**Projekt fortsetzen** ist erst nach Ende der angezeigten Arbeit möglich. Der Klick entfernt die Projektsperre, startet jedoch weder Queue noch Workflow automatisch. Prüfe die Ergebnisse und setze den gewünschten Workflow und danach gegebenenfalls die Queue ausdrücklich fort. Eine einzelne Workflow- oder Queue-Pause bleibt ein eigener Bedienpfad; das Pausieren eines laufenden Workflows über dessen bestehende Schaltfläche stoppt weiterhin dessen Agenten.

Die Anforderung wird pro Projekt in der lokalen SQLite-Datenbank gespeichert. Nach einem App-Neustart werden zuvor laufende Agenten wie bisher als unterbrochen und zu prüfen markiert; es gibt keinen Replay. Verwaiste Integrationstests werden als unterbrochen markiert. Eine unklare Integrationsübernahme bleibt gesperrt, bis der echte Git-Zielstand überprüft werden kann. Die Projektsperre bleibt bis zum bewussten Fortsetzen aktiv. Andere Projekte bleiben bedienbar.

## Freigaben und gestoppte Sitzungen

Eine Projektpause macht offene Vorschauen für Arbeitsrunden ungültig. Auch nach sofortigem Fortsetzen brauchst du eine neue Vorschau. Markierst du eine Karte während ihrer Runde als erledigt und öffnest sie wieder, erlischt die bisherige Freigabe für diese Karte.

Nach **Stopp** bleibt das Projekt bei **Anhalten angefordert**, bis der lokale Prozess sein Ende gemeldet hat. In dieser Zeit bleiben neue Arbeitsrunden, ein neues Befehlsterminal sowie Archivierung und Änderungen der gemeinsamen Tabellenplanung für die belegte Karte gesperrt. Bereits bestätigte Änderungen können bei unveränderten Zugriffsrechten mit derselben Anfragekennung erneut quittiert werden.

Die laufende Stoppanforderung ist für Fenster und Datenbankverbindungen desselben App-Hauptprozesses zur selben Datenbank sichtbar. Ein anderer Betriebssystemprozess kennt die lokalen Prozessgriffe nicht. Nach einem Neustart bleibt ein fehlender Exit als unbestätigt vermerkt. Prüfe bei einem Absturz die tatsächlichen Prozesse und Änderungen, bevor du Arbeit wieder aufnimmst.

## Grenzen

Der Schalter ist ein Start-Gate für Branchloom und nimmt einem bereits laufenden CLI-Prozess keine Rechte weg. Eine Mitglieder-CLI läuft bei Netzverlust weiter; die Host-Pause kann sie nicht aus der Ferne anhalten. Er stoppt keine externen Prozesse, die außerhalb von Branchloom gestartet wurden, und ersetzt keine Prüfung möglicher Datei- oder Netzänderungen. [Einzeln wählbare Workflow-Haltepunkte](WORKFLOW_STEP_HALTPOINTS.md) sind zusätzlich verfügbar; sie betreffen nur den gewählten Workflow. Die projektweite Sperre gilt auch für den heutigen G02-Startpfad.
