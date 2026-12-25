# Erstellen

Manche Dinge macht kein Agent so, wie du sie haben willst: ein Icon, ein Bild, einen Sound, ein 3D-Modell. An der Karte sagst du, was fehlt und wer es macht. Der Agent arbeitet solange mit einem Platzhalter weiter und setzt das Echte ein, sobald es da ist.

Icons kann ein Agent für dich zeichnen, vier Vorschläge auf einmal. Das geht mit Codex und Claude Code. Bilder malt Codex, zwei Vorschläge auf einmal. Beides kostet nur den Verbrauch deines eigenen Kontos. Sounds für Roblox-Spiele suchst du in der freien Sammlung von Roblox. Andere Sounds und 3D-Modelle machst du selbst und wählst die fertige Datei.

## Was an einer Karte fehlt

An der Karte steht die Zeile **Material**. Mit dem Plus sagst du, was gebraucht wird, zum Beispiel ein Sound „Explosion“:

- **Mache ich selbst** merkt es unter **Fehlt noch** vor.
- **Zeichnen lassen** bei Icons, **Malen lassen** bei Bildern und **Bei Roblox suchen** bei Sounds führen zu **Design**, **Erstellen**. Was du dort auswählst, hängst du mit einem Klick an die Karte.
- **Datei wählen** nimmt eine Datei von deinem Computer.

Der Agent darf trotzdem anfangen. Er baut einen einfachen Platzhalter ein und nennt am Ende die Stelle. Sie steht dann an der Karte. Soll er lieber warten, wähle **Agent wartet, bis es da ist** oder klicke später auf die Sanduhr. Solange startet die Karte nicht, auch nicht aus der Warteschlange.

Ist das Material da, sagt die Karte, dass es beim nächsten Lauf ins Projekt kommt. **Jetzt einbauen** führt zum Agenten der Karte, startet ihn aber nicht. Nach einem erfolgreichen Lauf verschwindet der Eintrag. Nennt der Agent denselben Platzhalter noch einmal, kommt er zurück.

Fehlt dem Agenten etwas, an das niemand gedacht hat, trägt er es selbst ein. Das ist seine Angabe, Branchloom prüft den Platzhalter nicht nach.

## Ein Icon zeichnen lassen

1. Öffne **Design** und dann **Erstellen**. Lass **Icon** ausgewählt und wähle beim ersten Mal, welcher Agent zeichnet.
2. Schreib, was du brauchst, zum Beispiel „Münze, golden“, und klicke auf **Icons zeichnen**.
3. Klicke einen Vorschlag an. Willst du etwas anders haben, schreib es in dasselbe Feld, zum Beispiel „dickerer Rand“, und klicke auf **Nachbessern**. Frühere Vorschläge findest du mit den Pfeilen wieder. Branchloom merkt sich die letzten 20 Runden.
4. **In die Sammlung** behält das Icon. Mit dem Pfeil daneben speicherst du es als PNG.

Kommt keine brauchbare Zeichnung zurück oder brichst du ab, stehen deine Worte wieder im Feld.

Der Agent bekommt deine Worte, den Projektnamen, den [Stil fürs Projekt](PROJECT_STYLE.md), freigegebene Designregeln und die zwei neuesten Icons der Sammlung, damit alles zusammenpasst. Beim Nachbessern kommen das Icon und ein Bild davon dazu. Er arbeitet ohne Werkzeuge und außerhalb des Projektordners. Er soll keine fremden Icons, Logos oder Figuren nachzeichnen. Das ist eine Anweisung an den Agenten, kein Filter. Prüfe das Ergebnis.

Icons sind SVG-Zeichnungen aus einfachen Formen. Skripte, Links, eingebettete Bilder und Schriften nimmt Branchloom nicht an.

## Ein Bild malen lassen

Für Szenen, Hintergründe, Figuren und alles, was zu viel für ein einfaches Icon ist. Du brauchst Codex mit einem ChatGPT-Abo ab Plus. Mit Claude Code geht es noch nicht.

1. Wähle unter **Erstellen** die Art **Bild** und beim ersten Mal, welcher Agent mit Codex malt.
2. Schreib, was du brauchst, zum Beispiel „Hafen am Abend“, und klicke auf **Bilder malen**. Das dauert ein paar Minuten. Du kannst solange woanders weiterarbeiten oder mit **Abbrechen** aufhören.
3. Klicke einen Vorschlag an und schreib, was anders sein soll, zum Beispiel „mehr Nebel“. **Nachbessern** ändert nur dieses eine Bild. Der alte Vorschlag bleibt mit den Pfeilen erreichbar.
4. **In die Sammlung** behält das Bild. Mit dem Pfeil daneben speicherst du es als PNG.

Auch ein eigenes Bild aus der Sammlung kannst du anklicken und **Nachbessern** lassen.

Ein Bild verbraucht dein Codex-Limit deutlich schneller als Text, laut OpenAI im Schnitt drei- bis fünfmal so schnell. Extra bezahlt wird nichts: Branchloom gibt Codex dabei keine API-Schlüssel aus deiner Umgebung. Malt Codex kein Bild, zum Beispiel weil dein Limit erreicht ist, steht der Grund unter dem Feld.

Codex bekommt dasselbe wie beim Zeichnen von Icons, beim Nachbessern das Bild dazu. Es kann dabei keine Dateien deines Projekts lesen. Auch hier gilt: Es soll nichts von anderen nachmalen, das ist eine Anweisung und kein Filter. Prüfe das Ergebnis.

Vorschläge liegen auf deinem Computer, bis ihre Runde aus den letzten 20 herausfällt oder du sie löschst.

## Einen Sound bei Roblox finden

Der Creator Store von Roblox hat viele freie Geräusche und Musikstücke. Sie sind für Roblox-Spiele gedacht. Für alles andere nimm eine eigene Datei.

1. Wähle unter **Erstellen** die Art **Sound**, schreib zum Beispiel „Explosion“ und klicke auf **Bei Roblox suchen**. Dein Browser öffnet die Suche mit diesen Worten.
2. Hör dir dort Sounds an und kopiere die Adresse von dem, der passt.
3. Füge sie in Branchloom ein und klicke auf **In die Sammlung**. Kommst du von einer Karte, hängt der Sound gleich dort. Er heißt so, wie du ihn gesucht hast.

Der Sound bleibt bei Roblox, Branchloom merkt sich nur seine Nummer und lädt nichts herunter. Der Agent bekommt sie als `rbxassetid://…` und baut sie im Spiel ein. Zum Anhören öffnet Branchloom die Seite bei Roblox. Im Team hat jeder denselben Sound, ohne eine Datei zu wählen. Dafür brauchen alle eine App, die das schon kennt.

Branchloom prüft nicht, ob dein Spiel den Sound verwenden darf. Das siehst du auf der Seite bei Roblox und beim Testen in Studio.

## Die Sammlung

Neben den Vorschlägen steht, was im Projekt noch fehlt, und darunter die Sammlung. Mit dem Plus nimmst du eigene Dateien auf:

| Art | Dateien |
| --- | --- |
| Icon | SVG aus einfachen Formen |
| Bild | PNG, JPG, WebP |
| Sound | MP3, OGG, WAV, FLAC |
| 3D-Modell | GLB, FBX, OBJ, RBXM, RBXMX, BLEND |

Eine Datei darf bis zu 25 MB groß sein. Branchloom legt eine eigene Kopie an, deine Datei bleibt, wo sie ist.

Ein Klick öffnet einen Eintrag. Dort änderst du den Namen, hängst ihn an Karten, speicherst ihn oder entfernst ihn. Gezeichnete Icons und Bilder kannst du nachbessern, Icons als PNG oder SVG speichern. Bis zu 200 Stück passen hinein. Entfernst du etwas, verschwindet es auch von den Karten. Dateien, die ein Agent schon ins Projekt kopiert hat, bleiben dort.

## Immer erst prüfen

Manches sollen Agenten auf Karten gar nicht erst selbst machen. Unter **Erstellen** stellst du bei **Immer erst prüfen** für Icons, Bilder, Sounds und 3D-Modelle einzeln ein, dass sie von Menschen kommen. Am Anfang ist alles aus.

Ist eine Art eingeschaltet, sagt der Startauftrag jeder Karte dem Agenten, dass er davon nichts selbst macht, holt oder ändert. Er baut einen Platzhalter ein und nennt, was fehlt. Das ist eine Anweisung an den Agenten, keine Sperre.

Im Team stellt das nur der Owner ein. Er bestimmt auch, wer außer ihm **Passt** sagen darf. Nimmt jemand anderes etwas von dieser Art auf, steht es unter **Zu prüfen**, und an der Karte steht **Wartet auf „Passt“**. Ein Agent bekommt es erst nach dem **Passt**. Bis dahin gilt es als fehlend, und eine Karte, deren Agent darauf warten soll, startet nicht. Passt es nicht, entfernt es der Owner oder wer es aufgenommen hat. Dann steht es wieder unter **Fehlt noch**.

Was schon in der Sammlung liegt, wenn du eine Art einschaltest, muss niemand mehr prüfen. Schaltest du sie aus, wartet nichts mehr davon. Eigene Dateien und gemalte Bilder der anderen siehst du beim Prüfen nur mit Name, Art und Größe, denn die Datei bleibt auf ihrem Computer.

## Was der Agent an der Karte bekommt

Beim Start legt Branchloom alles, was an der Karte hängt, in einen eigenen Ordner außerhalb des Projekts. Gezeichnete Icons liegen dort als SVG und als PNG mit 512 × 512 Pixeln. Der Startauftrag nennt Namen und Pfade und bittet den Agenten, die Dateien ins Projekt zu kopieren und unverändert zu verwenden. Er nennt auch, welchen Platzhalter eine Datei ersetzt und was noch fehlt. Kann der Agent etwas nicht einbauen, zum Beispiel weil die Spiel-Engine zuerst einen Upload braucht, soll er am Ende sagen, was noch zu tun ist.

Der Teil **Material** lässt sich in der [Vorschau vor dem Start](CARD_CONTEXT.md#was-der-agent-beim-start-bekommt) abwählen. Kommt etwas dazu, während der Agent schon arbeitet, bekommt er es erst beim nächsten Start.

## Im Team

Die Sammlung und die Liste **Fehlt noch** gehören dem Projekt, alle Mitglieder sehen sie. Ändern kann sie, wer dort Agenten starten oder Karten verwalten darf. Umbenennen und aus der Sammlung entfernen können nur der Owner und wer es aufgenommen hat. Vorschläge bleiben auf dem Computer, auf dem sie entstanden sind. Jeder zeichnet und malt mit seinem eigenen Agenten.

Gezeichnete Icons bekommt jeder. Gemalte Bilder und eigene Dateien bleiben auf dem Computer, auf dem sie entstanden sind oder ausgewählt wurden, das Team sieht nur Name, Art und Größe. Startet jemand anderes die Karte, arbeitet der Agent dort weiter mit dem Platzhalter. Hat diese Person dieselbe Datei auch, wählt sie sie an der Karte oder in der Sammlung aus. Branchloom vergleicht den Inhalt und nimmt keine andere.

Ein älterer Teamserver kennt die Sammlung noch nicht. Dann kannst du trotzdem zeichnen und malen lassen und das Ergebnis als Datei speichern. Mitglieder mit einer älteren App sehen nicht, dass eine Karte warten soll oder etwas noch zu prüfen ist, und können sie trotzdem starten. Ziehst du ein Projekt in ein Cloud-Projekt um, kommt die Sammlung nicht mit. Speichere vorher, was du brauchst.
