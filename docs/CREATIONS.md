# Erstellen

Du beschreibst ein Icon, ein Agent zeichnet vier Vorschläge. Was dir gefällt, kommt in die Sammlung des Projekts. Hängst du es an eine Karte, bekommt der Agent dort die fertigen Dateien. Das geht mit Codex und Claude Code und kostet nur den Verbrauch deines eigenen Kontos. Bilder, Sounds und 3D-Modelle gibt es hier noch nicht.

## Ein Icon zeichnen lassen

1. Öffne **Design** und dann **Erstellen**. Wähle beim ersten Mal, welcher Agent zeichnet.
2. Schreib, was du brauchst, zum Beispiel „Münze, golden“, und klicke auf **Icons zeichnen**.
3. Klicke einen Vorschlag an. Willst du etwas anders haben, schreib es in dasselbe Feld, zum Beispiel „dickerer Rand“, und klicke auf **Nachbessern**. Frühere Vorschläge findest du mit den Pfeilen wieder. Branchloom merkt sich die letzten 20 Runden.
4. **In die Sammlung** behält das Icon. Mit dem Pfeil daneben speicherst du es als PNG.

Kommt keine brauchbare Zeichnung zurück oder brichst du ab, stehen deine Worte wieder im Feld.

Der Agent bekommt deine Worte, den Projektnamen, den [Stil fürs Projekt](PROJECT_STYLE.md), freigegebene Designregeln und die zwei neuesten Icons der Sammlung, damit alles zusammenpasst. Beim Nachbessern kommen das Icon und ein Bild davon dazu. Er arbeitet ohne Werkzeuge und außerhalb des Projektordners. Er soll keine fremden Icons, Logos oder Figuren nachzeichnen. Das ist eine Anweisung an den Agenten, kein Filter. Prüfe das Ergebnis.

Icons sind SVG-Zeichnungen aus einfachen Formen. Skripte, Links, eingebettete Bilder und Schriften nimmt Branchloom nicht an.

## Die Sammlung

Ein Klick auf ein Icon öffnet es. Dort änderst du den Namen, hängst es an Karten, besserst es nach, speicherst es als PNG oder SVG oder entfernst es. Bis zu 200 Icons passen hinein. Entfernst du eines, verschwindet es auch von den Karten. Dateien, die ein Agent schon ins Projekt kopiert hat, bleiben dort.

## Was der Agent an der Karte bekommt

An der Karte steht die Zeile **Icons**. Beim Start legt Branchloom jedes angehängte Icon als SVG und als PNG mit 512 × 512 Pixeln in einen eigenen Ordner außerhalb des Projekts. Der Startauftrag nennt Namen und Pfade und bittet den Agenten, die Dateien ins Projekt zu kopieren und unverändert zu verwenden. Kann er sie nicht einbauen, zum Beispiel weil die Spiel-Engine zuerst einen Upload braucht, soll er am Ende sagen, was noch fehlt.

Der Teil **Icons aus der Sammlung** lässt sich in der [Vorschau vor dem Start](CARD_CONTEXT.md#was-der-agent-beim-start-bekommt) abwählen. Hängst du ein Icon an, während der Agent schon arbeitet, bekommt er es erst beim nächsten Start.

## Im Team

Die Sammlung gehört dem Projekt, alle Mitglieder sehen sie. Icons aufnehmen und an Karten hängen kann, wer dort Agenten starten oder Karten verwalten darf. Umbenennen und entfernen können es nur der Owner und wer es aufgenommen hat. Vorschläge bleiben auf dem Computer, auf dem sie entstanden sind. Jeder zeichnet mit seinem eigenen Agenten.

Ein älterer Teamserver kennt die Sammlung noch nicht. Dann kannst du trotzdem zeichnen und das Icon als Datei speichern. Ziehst du ein Projekt in ein Cloud-Projekt um, kommt die Sammlung nicht mit. Speichere vorher, was du brauchst.
