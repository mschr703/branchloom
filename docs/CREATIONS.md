# Erstellen

Manche Dinge macht kein Agent so, wie du sie haben willst: ein Icon, ein Bild, einen Sound, ein 3D-Modell. An der Karte sagst du, was fehlt und wer es macht. Der Agent arbeitet solange mit einem Platzhalter weiter und setzt das Echte ein, sobald es da ist.

Icons kann ein Agent für dich zeichnen, vier Vorschläge auf einmal. Das geht mit Codex und Claude Code und kostet nur den Verbrauch deines eigenen Kontos. Bilder, Sounds und 3D-Modelle machst du selbst und wählst die fertige Datei.

## Was an einer Karte fehlt

An der Karte steht die Zeile **Material**. Mit dem Plus sagst du, was gebraucht wird, zum Beispiel ein Sound „Explosion“:

- **Mache ich selbst** merkt es unter **Fehlt noch** vor.
- **Zeichnen lassen** führt bei Icons zu **Design**, **Erstellen**. Was du dort auswählst, hängst du mit einem Klick an die Karte.
- **Datei wählen** nimmt eine Datei von deinem Computer.

Der Agent darf trotzdem anfangen. Er baut einen einfachen Platzhalter ein und nennt am Ende die Stelle. Sie steht dann an der Karte. Soll er lieber warten, wähle **Agent wartet, bis es da ist** oder klicke später auf die Sanduhr. Solange startet die Karte nicht, auch nicht aus der Warteschlange.

Ist das Material da, sagt die Karte, dass es beim nächsten Lauf ins Projekt kommt. **Jetzt einbauen** führt zum Agenten der Karte, startet ihn aber nicht. Nach einem erfolgreichen Lauf verschwindet der Eintrag. Nennt der Agent denselben Platzhalter noch einmal, kommt er zurück.

Fehlt dem Agenten etwas, an das niemand gedacht hat, trägt er es selbst ein. Das ist seine Angabe, Branchloom prüft den Platzhalter nicht nach.

## Ein Icon zeichnen lassen

1. Öffne **Design** und dann **Erstellen**. Wähle beim ersten Mal, welcher Agent zeichnet.
2. Schreib, was du brauchst, zum Beispiel „Münze, golden“, und klicke auf **Icons zeichnen**.
3. Klicke einen Vorschlag an. Willst du etwas anders haben, schreib es in dasselbe Feld, zum Beispiel „dickerer Rand“, und klicke auf **Nachbessern**. Frühere Vorschläge findest du mit den Pfeilen wieder. Branchloom merkt sich die letzten 20 Runden.
4. **In die Sammlung** behält das Icon. Mit dem Pfeil daneben speicherst du es als PNG.

Kommt keine brauchbare Zeichnung zurück oder brichst du ab, stehen deine Worte wieder im Feld.

Der Agent bekommt deine Worte, den Projektnamen, den [Stil fürs Projekt](PROJECT_STYLE.md), freigegebene Designregeln und die zwei neuesten Icons der Sammlung, damit alles zusammenpasst. Beim Nachbessern kommen das Icon und ein Bild davon dazu. Er arbeitet ohne Werkzeuge und außerhalb des Projektordners. Er soll keine fremden Icons, Logos oder Figuren nachzeichnen. Das ist eine Anweisung an den Agenten, kein Filter. Prüfe das Ergebnis.

Icons sind SVG-Zeichnungen aus einfachen Formen. Skripte, Links, eingebettete Bilder und Schriften nimmt Branchloom nicht an.

## Die Sammlung

Neben den Vorschlägen steht, was im Projekt noch fehlt, und darunter die Sammlung. Mit dem Plus nimmst du eigene Dateien auf:

| Art | Dateien |
| --- | --- |
| Icon | SVG aus einfachen Formen |
| Bild | PNG, JPG, WebP |
| Sound | MP3, OGG, WAV, FLAC |
| 3D-Modell | GLB, FBX, OBJ, RBXM, RBXMX, BLEND |

Eine Datei darf bis zu 25 MB groß sein. Branchloom legt eine eigene Kopie an, deine Datei bleibt, wo sie ist.

Ein Klick öffnet einen Eintrag. Dort änderst du den Namen, hängst ihn an Karten, speicherst ihn oder entfernst ihn. Gezeichnete Icons kannst du nachbessern und als PNG oder SVG speichern. Bis zu 200 Stück passen hinein. Entfernst du etwas, verschwindet es auch von den Karten. Dateien, die ein Agent schon ins Projekt kopiert hat, bleiben dort.

## Was der Agent an der Karte bekommt

Beim Start legt Branchloom alles, was an der Karte hängt, in einen eigenen Ordner außerhalb des Projekts. Gezeichnete Icons liegen dort als SVG und als PNG mit 512 × 512 Pixeln. Der Startauftrag nennt Namen und Pfade und bittet den Agenten, die Dateien ins Projekt zu kopieren und unverändert zu verwenden. Er nennt auch, welchen Platzhalter eine Datei ersetzt und was noch fehlt. Kann der Agent etwas nicht einbauen, zum Beispiel weil die Spiel-Engine zuerst einen Upload braucht, soll er am Ende sagen, was noch zu tun ist.

Der Teil **Material** lässt sich in der [Vorschau vor dem Start](CARD_CONTEXT.md#was-der-agent-beim-start-bekommt) abwählen. Kommt etwas dazu, während der Agent schon arbeitet, bekommt er es erst beim nächsten Start.

## Im Team

Die Sammlung und die Liste **Fehlt noch** gehören dem Projekt, alle Mitglieder sehen sie. Ändern kann sie, wer dort Agenten starten oder Karten verwalten darf. Umbenennen und aus der Sammlung entfernen können nur der Owner und wer es aufgenommen hat. Vorschläge bleiben auf dem Computer, auf dem sie entstanden sind. Jeder zeichnet mit seinem eigenen Agenten.

Gezeichnete Icons bekommt jeder. Eigene Dateien bleiben auf dem Computer, auf dem sie ausgewählt wurden, das Team sieht nur Name, Art und Größe. Startet jemand anderes die Karte, arbeitet der Agent dort weiter mit dem Platzhalter. Hat diese Person dieselbe Datei auch, wählt sie sie an der Karte oder in der Sammlung aus. Branchloom vergleicht den Inhalt und nimmt keine andere.

Ein älterer Teamserver kennt die Sammlung noch nicht. Dann kannst du trotzdem zeichnen und das Icon als Datei speichern. Mitglieder mit einer älteren App sehen nicht, dass eine Karte warten soll, und können sie trotzdem starten. Ziehst du ein Projekt in ein Cloud-Projekt um, kommt die Sammlung nicht mit. Speichere vorher, was du brauchst.
