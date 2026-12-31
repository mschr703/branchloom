# Parallele Kartenläufe und Vorgänger

Öffne eine Karte im Board. Unter **Parallele Läufe** siehst du die belegten Plätze und die laufenden Karten des Projekts. Pro Projekt können ein bis fünf Agenten gleichzeitig laufen. Voreingestellt sind vier, auch in Projekten, für die du nie eine Zahl gewählt hast. Ein Kartenstart reserviert den Platz und die Karte in einer SQLite-Transaktion, bevor der PTY gestartet wird. Ein zweiter Start derselben Karte und ein direkter Start über dem Limit werden abgewiesen, ein Start im Kartenfenster kann [auf einen Platz warten](#starten-sobald-ein-platz-frei-ist). Workflow-Schritte und Warteschlangen warten stattdessen auf einen freien Platz. Das gilt jetzt auch für serielle Workflow-Schritte, die bei voller Projektgrenze früher mit einem Startfehler pausierten. Von Hand angehaltene Workflows bleiben angehalten. Zusätzlich kann eine [eigene Obergrenze für dieses Gerät](DEVICE_RUNS.md) gelten. Schlägt der PTY-Start fehl, wird die Reservierung als fehlgeschlagen beendet; nach Stop oder Prozessende ist der Platz frei. Beim App-Neustart werden alte laufende Sitzungen als unterbrochen markiert und **nicht** automatisch neu gestartet.

Für weitere gleichzeitige Kartenläufe braucht jede beteiligte Karte ihren **eigenen Ordner**. Du wählst ihn unter **Startoptionen → Arbeitsordner**. Steht die Karte noch auf **Projektordner**, während andere Agenten laufen, sagt sie das direkt unter dem Startknopf. **Eigenen Ordner benutzen** stellt sie mit einem Klick um, ohne den Agenten zu starten. Branchloom erstellt oder prüft einen eigenen Checkout pro Karte und zeigt dessen Pfad an der Sitzung. Ohne Git-Repository kann kein zweiter paralleler Lauf starten. Ein erster einzelner Lauf im Projektordner bleibt möglich. Die [To-do-Warteschlange](QUEUE.md#mehrere-karten-gleichzeitig) richtet sich nach demselben Limit und gibt bei mehreren Karten jeder einen eigenen Ordner.

Ein Workflow-Entwurf kann bei einem Agentenschritt **Karten parallel** aktivieren, nachdem **Karten-Worktree** gewählt wurde. Nur dann startet Branchloom unabhängige Karten desselben Schritts bis zur Projektkapazität nebeneinander. Karten mit ungeklärten Vorgängern warten, während andere Karten weiterlaufen; nach einem belegten Ergebnis wird erneut geprüft. Ergebnis, Sitzung und Worktree bleiben je Karte getrennt. Ein fehlgeschlagener Lauf pausiert den Workflow und startet keine weitere Karte. Bereits laufende unabhängige Agenten werden dabei nicht still beendet; der Nutzer kann den gesamten Workflow ausdrücklich pausieren. Ohne die Option bleiben vorhandene Routen seriell. Anders als die Warteschlange bearbeitet ein solcher Schritt nur die vorher gewählten Karten, und der nächste Schritt beginnt erst, wenn alle fertig sind.

## Starten, sobald ein Platz frei ist

Sind alle Plätze belegt, heißt der Startknopf der Karte **Starten, sobald ein Platz frei ist**. Nach dem Klick wartet die Karte, und der Agent startet von selbst mit genau dem Auftrag, der beim Klick dort stand. Das gilt für die Grenze des Projekts und für die [Obergrenze dieses Computers](DEVICE_RUNS.md).

- Dein Start kommt vor der nächsten neuen Karte der Warteschlange dran. Laufende Agenten beendet er nicht. Warten mehrere Starts, gilt die Reihenfolge der Klicks.
- Solange sie wartet, zeigt die Karte Agent, Modell und Auftrag dieses Starts, auch wenn du sie zwischendurch geschlossen hast.
- **Nicht mehr warten** nimmt den Start zurück, dein Auftrag steht danach wieder im Feld. Schließt du nur das Kartenfenster, wartet die Karte weiter.
- Hält die Karte noch etwas anderes auf, zum Beispiel ein offener Vorgänger, bleibt der Startknopf gesperrt.
- Eine Karte im Projektordner wartet nicht auf einen Platz neben anderen Agenten. Unter dem gesperrten Knopf steht, welche Karte den Projektordner gerade belegt, oder **Eigenen Ordner benutzen**.
- Vor dem Start gelten alle Prüfungen erneut. Scheitert er, nennt eine Meldung die Karte und den Grund, und der Platz ist wieder frei.
- Das Warten endet mit Branchloom. Nach einem Neustart startet nichts von selbst.

## Wartet auf

Jede Karte zeigt im Kartenfenster das Feld **Wartet auf**, auch wenn sie auf nichts wartet. Dieselbe Eingabe öffnet das Kartenmenü auf dem Board und in der Tabelle unter **Wartet auf …**. Suche eine Karte über ihren Titel und wähle sie mit der Maus oder mit Pfeiltasten und Eingabe. Jede Änderung wird sofort gespeichert. Mit dem Kreuz wartet die Karte nicht mehr darauf. Vorgänger aus einer Teilung, einer bestätigten Whiteboard-Linie oder einem offenen Workflow-Plan stehen mit in der Liste und werden dort geändert, wo sie festgelegt wurden. Unter dem Feld steht, welche Karten auf diese warten.

Bis zu acht Vorgänger sind möglich. Eine Karte, die selbst auf diese wartet, ist nicht wählbar und nennt den Grund. Zyklen, projektfremde Karten und Änderungen während eines laufenden Agenten auf der abhängigen Karte weist auch der Hauptprozess ab. Die Auswahl bleibt nach einem Neustart erhalten und erhöht bei einer echten Änderung die Inhaltsrevision der abhängigen Karte.

Auf dem Board und in der Tabelle steht an jeder wartenden Karte, was fehlt: die noch offene Karte, eine offene Freigabe oder **Frei, Vorgänger erledigt**. Die Zeile verschwindet, sobald die Karte selbst gelaufen, erledigt oder archiviert ist. Gesperrt ist nur der Start von Agenten. Verschieben und bearbeiten lässt sich eine wartende Karte weiterhin.

Der Manager legt keine Abhängigkeit selbst an. Seine Planung schlägt sie vor, gespeichert wird erst, was eine Person dort bestätigt. Dasselbe gilt für die Karten zu einem [Ziel](PROJECT_CHAT.md#telling-the-manager-a-goal), ihre Reihenfolge kommt mit dem Klick auf **Karten anlegen**. Danach lässt sie sich an der Karte wie jede andere entfernen.

## Wann eine Karte frei ist

Jeder Vorgänger wird vor dem Start einzeln geprüft. Die Karte darf starten, wenn für jeden Vorgänger eines davon vorliegt: ein belegtes Ergebnis, eine bewusste QA-Freigabe oder die Freigabe einer von Hand erledigten Karte.

Ein Vorgänger ist durch einen vollständig markierten Workflow-Schritt belegt, wenn sein letzter Lauf mit Exit-Code 0 endete und sich die Arbeit der Karte **seit dem Start** nicht geändert hat. [Was dazu zählt](#was-ein-ergebnis-ungültig-macht), steht weiter unten. Der Workflow-Schritt setzt die Fertigmarkierung nur nach seiner vorhandenen Ergebnisprüfung. Ein bloßes PTY-Ende oder eine manuelle Workflow-Bestätigung reicht hier nicht. Alternativ kann nach einem beendeten Vorgängerlauf ein aktueller bestandener Karten-QA-Bericht in der abhängigen Karte für diesen Vorgänger gewählt und mit einer mindestens zehn Zeichen langen Notiz ausdrücklich freigegeben werden. Auch dessen **Prüfstart** muss nach dem Ende des letzten Agentenlaufs liegen, und seitdem darf sich die Arbeit der Karte nicht geändert haben. Ein fehlgeschlagener oder älterer Bericht zählt nicht. Ändert sich ein Vorgänger oder läuft er erneut, wird genau seine Freigabe beim nächsten Start neu geprüft. Die Freigabe speichert keinen neuen Kartenstatus und startet keinen Agenten.

Eine Karte gilt als **von Hand erledigt**, wenn sie als erledigt markiert ist oder in einer Spalte für fertige Arbeit liegt, etwa **Erledigt** oder **Done**. Dahinter steht weder ein Lauf noch eine Prüfung. Deshalb gibt sie die nächste Karte nicht von selbst frei. Das Board fragt stattdessen einmal für alle Karten, die darauf warten. **Freigeben** lässt sie starten, **Später** blendet die Frage aus, bis sich die erledigte Karte ändert oder Branchloom neu startet. An der Karte selbst geht beides auch einzeln, und eine Freigabe lässt sich dort zurücknehmen. Kommt ein Ergebnis mit **Übernehmen** [ins Projekt](INTEGRATION_QUEUE.md#nach-dem-übernehmen), ist das zugleich diese Freigabe, und niemand wird mehr gefragt. Solange an der erledigten Karte noch ein Agent läuft oder in der Team-Absprache Fragen offen sind, ist keine Freigabe möglich.

Eine Freigabe gilt für genau das, was bestätigt wurde. Sie entfällt, wenn sich der Inhalt der erledigten Karte ändert, wenn sie wieder geöffnet wird oder erneut läuft und wenn die Verbindung entfernt und neu angelegt wird. Dann fragt Branchloom noch einmal. Die Freigabe selbst startet keinen Agenten. Läuft die Warteschlange, nimmt sie die Karte danach in ihrer Reihenfolge. Hat ein Workflow vor dieser Karte angehalten oder steht die Warteschlange, setzt du sie selbst fort.

Frei heißt noch nicht, dass der Code des Vorgängers schon im Arbeitsordner liegt. Fehlt er, fragt das Kartenfenster vor dem Start. Was der Agent von den Vorgängern erfährt, steht unter [Übergabe](RUN_HANDOFF.md#wenn-eine-andere-karte-darauf-aufbaut).

Wird eine Karte frei, meldet das Board das, auch wenn dazwischen eine andere Ansicht offen war. Zusätzlich lässt sich dafür ein [Hinweis oder Ton](NOTIFICATIONS.md) einschalten.

## Im Team

Dasselbe Feld steht an jeder Teamkarte und auf dem Gerät mit dem Projekt. Wer es ändern darf, öffnet es auch im Kartenmenü von Kanban und Tabelle. Alle Mitglieder sehen, worauf eine Karte wartet und was fehlt. Festlegen und freigeben dürfen Owner und Admins, die in diesem Projekt Aufgaben ändern und Pläne freigeben dürfen. Der Teamdienst prüft das bei jeder Änderung selbst.

Die Freigabe speichert der Teamdienst für alle. An der Karte steht, wer sie wann gegeben hat. Sie gilt für Titel, Beschreibung und Planung der erledigten Karte. Sortieren und Zuweisen ändern daran nichts, ein neuer Lauf, ein erneutes Öffnen oder ein geänderter Text schon. Wer die Karte aus einer Spalte für fertige Arbeit herauszieht, öffnet sie damit, auch nach rechts. Nicht freigeben lassen sich Schritte eines gemeinsamen Ablaufs, Referenzen, archivierte Karten und Karten mit laufendem Agenten. Dasselbe gilt, solange in der Absprache eine Frage offen ist, die Absprache nicht mehr passt oder sie einen Feldnachweis verlangt.

Wird eine Teamkarte frei, sagt das jedes offene Teamboard. Einen Hinweis oder Ton des Betriebssystems gibt es nur auf dem Gerät, auf dem das Projekt liegt.

Grenzen:

- Vorgänger lassen sich ändern, solange das Projekt aktiv ist, die Warteschlange steht und keine der beiden Karten gerade in Arbeit oder in einem laufenden oder angehaltenen Ablauf ist. Ohne Verbindung zeigt die Karte den letzten bekannten Stand.
- Ein sehr großes Board lädt nur einen Teil der Karten. Zur Auswahl stehen dann diese. Freigeben lässt sich nur eine erledigte Karte, die geladen ist.
- Ein Teamdienst ohne diese Funktion speichert weiter Vorgänger, aber keine Freigaben. Die Karte sagt das. Eine ältere App zeigt eine freigegebene Karte weiter als wartend und kann sie nicht starten.
- Der Erfolg, den das Gerät eines Mitglieds meldet, gibt die nächste Karte für Läufe der Mitglieder frei. Für einen Start auf dem Gerät mit dem Projekt zählt er nicht. Dort fragt Branchloom nach der Freigabe, sobald die Karte erledigt ist.
- In Projekten mit verbundenen Repositories startet das Gerät eines Mitglieds keine Karte mit Vorgängern. Daran ändert eine Freigabe nichts.

## Inhaltsrevision und Grenzen

Die Inhaltsrevision steigt bei tatsächlichen Änderungen von Titel, Beschreibung, nächstem Schritt, Priorität, Labels, Bereich, Wireframe-Pflicht und Abnahmekriterien samt Reihenfolge. Ein Befehl aus einer älteren Ansicht wird deshalb auch dann abgelehnt, wenn sich nur ein Label geändert hat. Ein reiner Spaltenwechsel, Positionswechsel auf dem Board oder erneutes Speichern unveränderter Felder lässt sie gleich. Bereits gespeicherte Läufe und QA-Berichte aus der Zeit vor dieser Revisionsprüfung bleiben im Verlauf sichtbar, können aber keine neue Vorgängerfreigabe belegen; dafür ist ein neuer Agentenlauf beziehungsweise eine neue QA-Prüfung nötig.

### Was ein Ergebnis ungültig macht

Ein Ergebnis gilt weiter, solange sich danach nicht die Arbeit selbst ändert. Dazu zählen Titel, Beschreibung, nächster Schritt, Wireframe-Pflicht, Abnahmekriterien, API-Vertrag, gewählte Komponenten, Entwicklungskonto und ein neuer Vorgänger. Labels, Priorität und Bereich sortieren die Karte nur. In einem lokalen Projekt gibt ein fertiger Lauf oder QA-Bericht die nächste Karte danach weiter frei. In einem gemeinsamen Projekt sperrt nach dem Lauf eines Mitglieds dagegen jede Bearbeitung des Vorgängers die nächste Karte wieder.

In einem lokalen Projekt lässt sich eine Karte auch sortieren oder auf einen anderen Termin legen, während ein Agent daran arbeitet. Ein übernommener Ablauf und eine Arbeitsrunde nehmen sein Ergebnis trotzdem an und starten ihn kein zweites Mal. Ändert sich dabei die Arbeit selbst, halten sie an.

Die UI zeigt eine Momentaufnahme und lädt die Startbedingungen regelmäßig nach; die Prüfung im Hauptprozess entscheidet unmittelbar vor jedem Start. Ein bestandener Browser-QA-Bericht belegt nur den begrenzten dort beschriebenen Browser-Test, keine vollständige fachliche Abnahme. Automatische Auswahl und Priorisierung über mehrere Workflows sowie Ressourcenlimits außer der Anzahl laufender Agenten sind offen. Bereits laufende ältere Projektordner-Sitzungen verhindern einen zweiten parallelen Lauf, bis sie enden.
