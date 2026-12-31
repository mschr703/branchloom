# Labels

Jedes Projekt hat eine eigene Liste von Labels. Ein Label hat einen Namen, eine Farbe und eine bleibende ID. Die Farbe steht nie allein, der Name steht immer daneben. Die Priorität einer Karte ist davon unabhängig.

## An der Karte

Im Reiter **Details** einer Karte und im Formular **Neue Karte** sucht das Feld **Labels** beim Tippen in der Liste des Projekts. Mehrere Labels lassen sich nacheinander wählen und wieder entfernen, auch nur mit der Tastatur. Gibt es den Namen noch nicht, bietet das Feld an, ihn mit einer Farbe anzulegen. Eine Karte trägt höchstens 12 Labels, ein Name hat höchstens 32 Zeichen und kein Komma. Ein Projekt hat höchstens 200 Labels.

## Alle Labels

Im Menü des Boards zeigt **Alle Labels**, auf wie vielen Karten ein Label steht. Karten im Archiv und im Papierkorb zählen mit und werden getrennt genannt.

- **Umbenennen** behält die Zuordnung. Alle Karten zeigen danach den neuen Namen.
- **Löschen** nennt vorher die Zahl der betroffenen Karten. Es entfernt nur die Zuordnung, die Karten bleiben.
- Hat sich das Label oder die Zahl der Karten inzwischen geändert, wird nichts gespeichert. Die Ansicht zeigt den neuen Stand.

Labels gehören zum geprüften Inhalt einer Karte. Nach dem Umbenennen oder Löschen gelten Prüfungen und Freigaben an den betroffenen Karten deshalb als veraltet. Der Dialog sagt das vorher. Ein fertiges oder übernommenes Ergebnis bleibt trotzdem fertig. In einem lokalen Projekt dürfen Karten, die darauf warten, deshalb weiter beginnen. Ausgenommen sind Karten mit einer Pflichtprüfung und Schritte, die ein Mensch von Hand bestätigt hat. Beide brauchen danach eine neue Bestätigung. Eine andere Farbe ändert daran nichts. Arbeitet gerade ein Teammitglied an einer der Karten, bleibt alles unverändert.

## Mehrere Karten

Unter **Karten auswählen → Weitere Aktion → Labels …** bekommen alle ausgewählten Karten in einem Schritt Labels dazu oder verlieren sie. Trägt nur ein Teil der Auswahl ein Label, steht dort zum Beispiel „2 von 5“. Hätte eine Karte danach mehr als 12 Labels, ändert sich keine.

## Aus Trello

Der direkte Import ins Board übernimmt benannte Labels mit ihrer Farbe. Helle und dunkle Varianten bekommen die Grundfarbe, Schwarz bleibt ohne Farbe.

Heißt ein Trello-Label wie ein Label im Projekt oder wie ein anderes Label desselben Boards, zeigt die Vorschau beide unter **Gleichnamige Labels**. Dort entscheidest du je Label, ob es zusammengeführt wird oder unter eigenem Namen dazukommt. Beim Zusammenführen gelten Name und Farbe aus dem Projekt. Kommt nach der Vorschau ein gleichnamiges Label dazu, wird nichts importiert und die Vorschau fragt erneut.

## Im Team

Labels sind zuerst privat. Das Team sieht weder ihren Namen noch, dass es sie gibt.

- **Freigeben:** Wer das Projekt hostet, öffnet **Alle Labels**, bearbeitet ein Label und wählt **Für alle im Teamprojekt sichtbar**. Danach sehen alle mit Zugriff auf das Projekt den Namen, die Farbe und die Karten mit diesem Label. Die Freigabe gilt je Label und lässt sich dort wieder zurücknehmen. Namen mit geschütztem Text, zum Beispiel Zugangsdaten, lassen sich nicht freigeben.
- **Zuweisen und anlegen:** Das dürfen alle, die im Projekt Aufgaben verwalten dürfen, direkt an der Teamkarte und im Formular **Neue Karte**. Im Team angelegte Labels sind sofort freigegeben.
- **Umbenennen, Farbe ändern und löschen:** Das dürfen Owner und Projekt-Admins. Sie sehen auch, wie viele Karten im Archiv oder Papierkorb betroffen sind.
- **Nur ansehen:** Alle anderen sehen Labels, Liste und Filter ohne Bedienung.

Der Server prüft bei jeder Änderung Rechte und Stand. War jemand schneller, bleibt alles unverändert und die Ansicht zeigt den neuen Stand. Private Labels einer Karte bleiben erhalten, wenn das Team ihre freigegebenen Labels ändert. Heißt ein neues Teamlabel wie ein privates, lehnt der Server den Namen ab, ohne den Grund zu nennen.

Fällt ein Label weg, während jemand eine neue Karte ausfüllt, nimmt das Formular es heraus und sagt das. Titel und Beschreibung bleiben stehen, eine Karte entsteht erst nach dem nächsten Klick. Ältere Teamserver kennen Labels noch nicht. Dann fehlen die Felder.

## Speicherung

Die Karte selbst speichert die Namen. Die Liste des Projekts ergänzt ID, Farbe, Freigabe und Stand. Beim ersten Start übernimmt Branchloom alle Namen, die schon auf Karten stehen, ohne Farbe. Ein Projektpaket enthält die Labels mit Namen und Farbe. Freigaben fürs Team nimmt es nicht mit.
