# Erstellen

Manche Dinge macht kein Agent so, wie du sie haben willst: ein Icon, ein Bild, einen Sound, ein 3D-Modell. An der Karte sagst du, was fehlt und wer es macht. Der Agent arbeitet solange mit einem Platzhalter weiter und setzt das Echte ein, sobald es da ist.

Icons kann ein Agent für dich zeichnen, vier Vorschläge auf einmal. Das geht mit Codex und Claude Code. Einfache 3D-Modelle baut er auch, zuerst grob und dann ausgearbeitet. Bilder malt Codex, zwei Vorschläge auf einmal. Es sind mehrere, damit du vergleichst, bevor viel Arbeit in eine Richtung fließt. Weiter geht es nur mit dem Vorschlag, den du wählst. Das steht auch an den Vorschlägen selbst. Das alles kostet nur den Verbrauch deines eigenen Kontos. Sounds für Roblox-Spiele suchst du in der freien Sammlung von Roblox. Für alles andere wählst du eine fertige Datei.

## Was an einer Karte fehlt

An der Karte steht die Zeile **Material**. Mit dem Plus sagst du, was gebraucht wird, zum Beispiel ein Sound „Explosion“:

- **Mache ich selbst** merkt es unter **Fehlt noch** vor.
- **Zeichnen lassen** bei Icons, **Malen lassen** bei Bildern, **Bauen lassen** bei 3D-Modellen und Spielwelten und **Bei Roblox suchen** bei Sounds führen zu **Design**, **Erstellen**. Was du dort auswählst, hängst du mit einem Klick an die Karte.
- **Datei wählen** nimmt eine Datei von deinem Computer.

Der Agent darf trotzdem anfangen. Er baut einen einfachen Platzhalter ein und nennt am Ende die Stelle. Sie steht dann an der Karte. Soll er lieber warten, wähle **Agent wartet, bis es da ist** oder klicke später auf die Sanduhr. Solange startet die Karte nicht, auch nicht aus der Warteschlange.

Ist das Material da, sagt die Karte, dass es beim nächsten Lauf ins Projekt kommt. **Jetzt einbauen** führt zum Agenten der Karte, startet ihn aber nicht. Nach einem erfolgreichen Lauf verschwindet der Eintrag. Nennt der Agent denselben Platzhalter noch einmal, kommt er zurück.

Fehlt dem Agenten etwas, an das niemand gedacht hat, trägt er es selbst ein. Das ist seine Angabe, Branchloom prüft den Platzhalter nicht nach.

## Mehreres gleichzeitig

Sobald ein Agent angefangen hat, ist das Feld wieder frei. Du kannst also ein Icon zeichnen und daneben ein 3D-Modell bauen lassen. Auf einem Computer laufen bis zu vier Aufträge gleichzeitig, alle Projekte zusammengezählt. Dein Limit ist dann entsprechend schneller aufgebraucht.

Unter dem Feld hat jeder Auftrag seine eigene Zeile, der neueste steht oben. Ein Klick klappt ihn auf. Darin liegen die Vorschläge und alles, was du daran noch ändern lässt. Die Zeile sagt, wann es angefangen hat und seit wann es fertig ist. Hat Branchloom auf diesem Computer schon gemessen, wie lange so etwas dauert, steht dort auch, ob es gleich fertig sein müsste. Eine Prozentzahl gibt es nicht, denn die kennt niemand.

Klappt etwas nicht, steht der Grund bei dem Auftrag. **Noch einmal** startet ihn neu, **Anders beschreiben** holt deine Worte zurück ins Feld. Das gilt auch, wenn du solange woanders warst oder Branchloom geschlossen wurde, bevor der Agent fertig war. Brichst du einen Auftrag ab, stehen die Worte wieder im Feld, außer du schreibst dort schon an etwas anderem.

## Ein Icon zeichnen lassen

1. Öffne **Design** und dann **Erstellen**. Lass **Icon** ausgewählt und wähle beim ersten Mal, welcher Agent zeichnet.
2. Schreib, was du brauchst, zum Beispiel „Münze, golden“, und klicke auf **Icons zeichnen**.
3. Klicke einen Vorschlag an. Willst du etwas anders haben, schreib es in dasselbe Feld, zum Beispiel „dickerer Rand“, und klicke auf **Nachbessern**. Frühere Vorschläge findest du mit den Pfeilen wieder. Branchloom merkt sich die letzten 20 Runden.
4. **In die Sammlung** behält das Icon. Mit dem Pfeil daneben speicherst du es als PNG.

Der Agent bekommt deine Worte, den Projektnamen, den [Stil fürs Projekt](PROJECT_STYLE.md), freigegebene Designregeln und die zwei neuesten Icons der Sammlung, damit alles zusammenpasst. Beim Nachbessern kommen das Icon und ein Bild davon dazu. Er arbeitet ohne Werkzeuge und außerhalb des Projektordners. Er soll keine fremden Icons, Logos oder Figuren nachzeichnen. Das ist eine Anweisung an den Agenten, kein Filter. Prüfe das Ergebnis.

Icons sind SVG-Zeichnungen aus einfachen Formen. Skripte, Links, eingebettete Bilder und Schriften nimmt Branchloom nicht an.

## Ein Bild malen lassen

Für Szenen, Hintergründe, Figuren und alles, was zu viel für ein einfaches Icon ist. Du brauchst Codex mit einem ChatGPT-Abo ab Plus. Mit Claude Code geht es noch nicht.

1. Wähle unter **Erstellen** die Art **Bild** und beim ersten Mal, welcher Agent mit Codex malt.
2. Schreib, was du brauchst, zum Beispiel „Hafen am Abend“, und klicke auf **Bilder malen**. Du kannst solange etwas anderes anfangen, woanders weiterarbeiten oder mit **Abbrechen** aufhören.
3. Klicke einen Vorschlag an und schreib, was anders sein soll, zum Beispiel „mehr Nebel“. **Nachbessern** ändert nur dieses eine Bild. Der alte Vorschlag bleibt mit den Pfeilen erreichbar.
4. **In die Sammlung** behält das Bild. Mit dem Pfeil daneben speicherst du es als PNG.

Auch ein eigenes Bild aus der Sammlung kannst du anklicken und **Nachbessern** lassen.

Ein Bild verbraucht dein Codex-Limit deutlich schneller als Text, laut OpenAI im Schnitt drei- bis fünfmal so schnell. Extra bezahlt wird nichts: Branchloom gibt Codex dabei keine API-Schlüssel aus deiner Umgebung. Malt Codex kein Bild, zum Beispiel weil dein Limit erreicht ist, steht der Grund bei dem Auftrag.

Codex bekommt dasselbe wie beim Zeichnen von Icons, beim Nachbessern das Bild dazu. Es kann dabei keine Dateien deines Projekts lesen. Auch hier gilt: Es soll nichts von anderen nachmalen, das ist eine Anweisung und kein Filter. Prüfe das Ergebnis.

Vorschläge liegen auf deinem Computer, bis ihre Runde aus den letzten 20 herausfällt oder du sie löschst.

## Ein 3D-Modell bauen lassen

Für Möbel, Stände, Häuser, Bäume und kleine Orte aus einfachen Formen: Quader, Kugeln, Zylinder und Keile in glatten Farben. Das geht mit Codex und Claude Code. Blender oder ein anderes 3D-Programm brauchst du nicht.

1. Wähle unter **Erstellen** die Art **3D-Modell**. Ein Klick auf den Namen des Agenten bestimmt, wer baut, mit welchem Modell und mit welcher Denkstufe. Eine höhere Denkstufe verbraucht mehr und dauert länger. Diese Wahl gilt nur fürs Bauen in diesem Projekt.
2. Schreib, was du brauchst, zum Beispiel „Marktstand aus Holz“, und klicke auf **Modelle bauen**. Du bekommst drei grobe Fassungen aus wenigen Teilen. So siehst du früh, welche Richtung passt. Klicke sie an, ziehe mit der Maus, um sie zu drehen, und halte dich noch nicht an fehlenden Einzelheiten auf.
3. **Ausarbeiten** macht aus der groben Fassung die fertige. Was dabei im Feld steht, zum Beispiel „mit Fässern daneben“, berücksichtigt der Agent.
4. Willst du etwas anders haben, schreib es in dasselbe Feld, zum Beispiel „höheres Dach“, und klicke auf **Nachbessern**. Frühere Fassungen findest du mit den Pfeilen wieder.
5. **In die Sammlung** behält das Modell.

Dort speicherst du es als **GLB** für Blender, Unity, Godot und andere Programme oder als **RBXMX** für Roblox Studio. Die RBXMX-Datei besteht aus gewöhnlichen Roblox-Teilen. Du fügst sie in Studio ein und musst nichts hochladen. Eine Einheit ist ein Stud, eine Spielfigur ist etwa fünf Studs hoch.

Der Agent beschreibt nur Formen, Maße und Farben. Daraus baut Branchloom die Dateien selbst und führt nichts aus, was der Agent schreibt. Er bekommt dasselbe wie beim Zeichnen von Icons, nur ohne die Icons der Sammlung. Ab der zweiten Runde kommen das Modell und ein Bild von vorn und hinten dazu. Er soll keine Modelle, Figuren oder Gebäude aus anderen Spielen nachbauen. Das ist eine Anweisung und kein Filter. Prüfe das Ergebnis.

Texturen, Schrift, runde organische Formen, Knochen und Animationen gehen so nicht. Dafür nimmst du ein 3D-Programm und fügst die fertige Datei mit dem Plus hinzu.

## 3D-Modelle aus Karten

Baut ein Agent in einer Karte ein 3D-Modell, liegt es nach dem Lauf auch unter **Erstellen**, im Abschnitt **Aus Karten**. Dabei steht, aus welcher Karte es kommt. Du kannst es ansehen, drehen, in die Sammlung legen und nachbessern.

1. Öffne die Zeile und klicke auf **Nachbessern**. Schreib in das Feld, was anders sein soll, zum Beispiel „mit einer Statue oben drauf“.
2. Die neue Fassung erscheint daneben. Mit den Pfeilen findest du die frühere wieder.
3. **An die Karte hängen** gibt die neue Fassung an die Karte zurück, aus der das Modell kam. Ihr Agent bekommt sie beim nächsten Lauf.

An der Karte selbst stehen die Modelle unter **Material** bei **Vom Agenten gebaut**. Von dort kommst du direkt zu dem Modell in **Erstellen**.

Damit das geht, bittet Branchloom den Agenten beim Start, jedes fertige Modell zusätzlich aus einfachen Teilen zu beschreiben. Das passiert, wenn die Aufgabe von 3D spricht, wenn in **Erstellen** oder an den Karten des Projekts schon 3D-Modelle vorkommen, wenn ein Roblox-Spiel verbunden ist oder wenn das Projekt selbst in 3D ist, zum Beispiel mit three.js, Godot, Unity oder Rojo. Die Beschreibung liegt nur während des Laufs im Ordner `BranchloomModels` der Arbeitskopie. Git sieht ihn nicht, und danach ist er wieder weg. In Roblox Studio liest Branchloom die Teile aus dem Spiel, sobald der Agent ein Modell als fertig meldet. Das gilt auch, wenn ein Mitglied eine Teamkarte auf dem eigenen Gerät startet.

Was du siehst, ist diese Beschreibung und keine Kopie. Im Projekt kann das Modell feiner sein, etwa mit Texturen oder runden Formen. Darum ersetzt nichts das Original von selbst. Beschreibt ein Agent sein Modell nicht, erscheint hier auch keines. Aus einem Lauf kommen höchstens zwölf Modelle. Baut der Agent später an derselben Karte ein Modell mit demselben Namen anders, wird daraus die nächste Fassung. Ist die Karte nicht mehr auf dem Board, bleibt das Modell hier liegen, bis du es verwirfst. Branchloom behält die neuesten 40 Modelle aus Karten.

Kommen 3D-Modelle in deinem Projekt von Menschen, siehe [Immer erst prüfen](#immer-erst-prüfen), bittet Branchloom den Agenten nicht darum.

## Eine Spielwelt entwerfen

Wähle **Design → Erstellen → Spielwelt**. Beschreibe den Start, das Ziel und den Weg dazwischen. Ein Beispiel wäre „Vom Hafen führen zwei Wege zu einem Leuchtturm. Auf einem Weg liegt eine Brücke.“ Der für 3D-Modelle gewählte Bauagent entwirft zunächst mehrere Anordnungen aus einfachen Blöcken.

1. Wähle eine Variante und drehe die Vorschau. Mit **Ausarbeiten** ergänzt der Agent Details. Mit **Nachbessern** kannst du einzelne Wünsche ergänzen.
2. Nimm die gewünschte Fassung in die Sammlung oder hänge sie direkt an die Karte, die eine Spielwelt braucht. Eine Spielwelt und ein einzelnes Modell haben getrennte Platzhalter und Prüfregeln.
3. Für Roblox Studio exportierst du **RBXMX**, für andere Werkzeuge **GLB**. Der Entwurf enthält Geometrie. Teste in der Spielumgebung, ob sich die Wege tatsächlich begehen lassen. Beim Entwerfen wird kein Spiel in Studio verändert.

Aktualisiert in einem Team zuerst den Teamdienst und die Apps aller Beteiligten. Ältere Versionen erkennen Spielwelten und deren Prüfregeln noch nicht. Eigene GLB-Dateien fügst du weiterhin als 3D-Modell hinzu.

## Einen Sound bei Roblox finden

Für die Suche im Creator Store und das Hinzufügen von Roblox-Links brauchst du auf diesem Gerät das aktive Plugin [Studio Models](EXTENSIONS.md#plugins) und [ein zugeordnetes Spiel](ROBLOX_STUDIO.md#einrichten). Eine eigene Audiodatei kannst du unabhängig davon wählen. Gespeicherte Roblox-Links kannst du auch nach dem Entfernen des Plugins öffnen.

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

Mit **Neuer Ordner** ordnest du die Sammlung, auch Ordner in Ordnern. Links stehen die Ordner mit der Zahl ihrer Entwürfe, rechts liegt, was im offenen Ordner ist. Beides ist eine Fläche, damit du siehst, woher die Entwürfe kommen. Einen Entwurf ziehst du auf einen anderen Ordner oder verschiebst ihn im geöffneten Eintrag.

Ein Klick öffnet einen Eintrag. Dort änderst du den Namen, hängst ihn an Karten, speicherst ihn oder entfernst ihn. Icons, Bilder und gebaute Modelle kannst du nachbessern, Icons als PNG oder SVG speichern, Modelle als GLB oder RBXMX. Bis zu 200 Stück passen hinein. Entfernst du etwas, verschwindet es auch von den Karten. Was davon schon im Projekt liegt, bleibt dort.

Im geöffneten Eintrag kannst du genauer hinsehen:

- **Icons und Bilder** vergrößerst du bis auf das Achtfache und siehst sie auf hellem, dunklem und kariertem Grund.
- **Eigene Sounds** haben eine Zeitleiste. Du siehst, wie lang sie sind, und springst an jede Stelle.
- **Gebaute Modelle und eigene GLB-Dateien** kannst du drehen.

Eine Website prüfst du nicht hier, sondern im Design-Tab unter **Laufende App prüfen**. Dort zeigt [Drei Größen prüfen](DESIGN_INSPECTION.md) dieselbe Seite für Desktop, Tablet und Handy.

## Mehrere Fassungen

In der Sammlung steht immer die neueste Fassung. Die früheren findest du im geöffneten Eintrag unter **Fassungen**. Du kannst sie weiter ansehen, speichern und ins Projekt übernehmen.

Eine neue Fassung entsteht auf drei Wegen:

- **Nachbessern** lässt den Agenten daran weiterarbeiten. Gefällt dir das Ergebnis, klicke auf **Neue Fassung speichern**.
- **Eigene Datei als neue Fassung** nimmt eine Datei, die du in einem anderen Programm geändert hast. Sie muss von derselben Art sein.
- **Als neue Fassung übernehmen** macht aus einer Datei, die jemand direkt im Projekt geändert hat, die nächste Fassung.

Ein Name, den du vergeben hast, bleibt dabei. Hängt die bisherige Fassung an einer Karte, bleibt sie dort und steht so lange neben der neuen, bis du die Karte umhängst. Deine übrigen Entwürfe ändern sich nicht.

Hat inzwischen jemand anderes eine neuere Fassung gespeichert, sagt Branchloom das zuerst. Sieh sie dir an und klicke dann noch einmal. Entfernst du den Eintrag aus der Sammlung, gehen auch seine früheren Fassungen.

## Ins Projekt übernehmen

Eine Fassung kommt erst in deinen Projektordner, wenn du es sagst. Vorher zeigt Branchloom, was sich dort ändert.

1. Öffne den Eintrag und klicke auf **Ins Projekt übernehmen**.
2. Branchloom schlägt einen Ort vor: dort, wo schon eine frühere Fassung liegt, wo der Agent einer Karte einen Platzhalter genannt hat oder wo das Projekt ähnliche Dateien hat. Ordner und Dateiname kannst du ändern, bei Icons und gebauten Modellen auch das Dateiformat. Hat der Platzhalter schon eines dieser Formate, ist es vorgewählt, damit die Fassung an seine Stelle tritt.
3. Lies, was passiert. Eine neue Datei kommt dazu. Eine frühere Fassung, die niemand angefasst hat, wird aktualisiert. Liegt dort etwas anderes oder wurde die Datei im Projekt geändert, siehst du ihre Größe und ihr Datum, bei Bildern beide nebeneinander. Ersetzt wird sie nur mit **Ersetzen** und einer weiteren Bestätigung.
4. **In Git speichern** ist vorausgewählt und macht einen Commit mit genau dieser einen Datei auf dem Branch, der im Projektordner offen ist. Was du sonst geändert oder vorgemerkt hast, bleibt, wie es ist. Git-Hooks laufen dabei nicht. Agenten arbeiten mit dem Stand in Git. Ohne den Commit bekommen sie die Datei also nicht, und die nächste Karte eines Ablaufs startet erst, wenn du sie dort gespeichert hast. Ist das [automatische Hochladen](GIT_DEFAULTS.md#übernommenes-automatisch-hochladen) an, geht der Commit wie eine übernommene Karte von selbst hoch.

Die Datei liegt dann im Projekt, benutzt wird sie dort noch nicht. Häng die Fassung an eine Karte, dann baut der Agent sie ein.

Im Eintrag steht danach, wo die Datei liegt und ob sie noch so ist, wie du sie übernommen hast. **Wieder entfernen** nimmt sie heraus. Lag dort vorher eine andere Datei, bekommst du sie mit **Ursprüngliche Datei zurückholen** wieder, auch wenn seitdem mehrere Fassungen an ihre Stelle getreten sind. Hat jemand die übernommene Datei geändert, nimmt Branchloom sie nicht zurück. Deine ursprüngliche Datei geht trotzdem nicht verloren: Mit **Ursprüngliche Datei speichern** legst du sie an einen Ort deiner Wahl.

Hat Branchloom die Übernahme in Git gespeichert, nimmt es sie beim Entfernen oder Zurückholen auch dort mit einem weiteren Commit zurück. Das geht nicht, wenn sich dort seitdem etwas geändert hat oder deine ursprüngliche Datei noch nie in Git war. Dann bleibt die übernommene Fassung in Git, und Branchloom sagt es dir.

Branchloom übernimmt nichts, wenn sich zwischen Vorschau und Klick im Projektordner etwas geändert hat, wenn dort gerade ein Agent arbeitet oder wenn das Projekt angehalten ist. Deine ursprüngliche Datei kannst du auch bei angehaltenem Projekt zurückholen. Es tauscht eine übernommene Datei auch nie von selbst gegen eine neuere Fassung aus. Ein in Roblox Studio geöffnetes Spiel wird dabei nicht verändert. Sounds von Roblox haben keine Datei und lassen sich deshalb nicht übernehmen.

Welche Fassung wo liegt, merkt sich nur dieser Computer.

## Immer erst prüfen

Manches sollen Agenten auf Karten gar nicht erst selbst machen. Unter **Erstellen** stellst du bei **Immer erst prüfen** für Icons, Bilder, Sounds, 3D-Modelle und Spielwelten einzeln ein, dass sie von Menschen kommen. Am Anfang ist alles aus.

Ist eine Art eingeschaltet, sagt der Startauftrag dem Agenten, dass er davon nichts selbst macht, holt oder ändert. Er baut einen Platzhalter ein und nennt, was fehlt. Die Anweisung wirkt über den Materialabschnitt im Startauftrag.

Für eine einzelne Aufgabe kannst du an der Karte unter **Material → Platzhalter für diese Karte** den Auftrag ändern. **Projekt** übernimmt auch spätere Änderungen der Projektregel. **Nur Platzhalter** reserviert die Arbeit für dich. **Agent entscheidet** überlässt die Auswahl dem Agenten im Rahmen seiner Rechte. Die Wahl gilt ab dem nächsten Start. Im Team kann nur der Owner sie ändern. Bei älteren Teamservern fehlt dieser Schalter. Die Freigabe von Material in der Sammlung bleibt in allen drei Fällen bestehen.

Im Team stellt das nur der Owner ein. Er bestimmt auch, wer außer ihm **Passt** sagen darf. Nimmt jemand anderes etwas von dieser Art auf, steht es unter **Zu prüfen**, und an der Karte steht **Wartet auf „Passt“**. Ein Agent bekommt es erst nach dem **Passt**, und auch ins Projekt übernehmen lässt es sich erst dann. Bis dahin gilt es als fehlend, und eine Karte, deren Agent darauf warten soll, startet nicht.

Wer **Passt** sagen darf, findet alles Wartende auch auf der Seite **Entscheidungen**, dort gleich mit **Passt** und **Noch nicht**. Auf dem Computer, auf dem das Teamprojekt liegt, zählt es an diesem Eintrag in der Seitenleiste mit. Zu **Noch nicht** kannst du einen Satz schreiben, was anders sein soll. Wer es gemacht hat, liest ihn im Design-Tab und an der Karte, und bei **Nachbessern** steht er schon im Feld. Was daraus entsteht, heißt dann **Neue Fassung abgeben**: Es tritt an die Stelle der zurückgegebenen Fassung, auch an ihren Karten, und wartet selbst wieder auf ein **Passt**. Die alte steht danach unter **Fassungen**. Statt nachzubessern könnt ihr sie auch entfernen, dann gilt wieder als fehlend, wofür sie an der Karte hing.

Wartet eine neue Fassung von etwas, das schon freigegeben ist, bleibt die freigegebene so lange daneben stehen. Mit dem **Passt** tritt die neue an ihre Stelle, außer an Karten. Dort hängst du sie selbst um.

Was schon in der Sammlung liegt, wenn du eine Art einschaltest, muss niemand mehr prüfen. Schaltest du sie aus, wartet nichts mehr davon. Gezeichnete Icons und gebaute 3D-Modelle der anderen siehst du beim Prüfen so wie sie, das Modell kannst du drehen. Eigene Dateien und gemalte Bilder siehst du nur mit Name, Art und Größe, denn die Datei bleibt auf ihrem Computer.

## Was der Agent an der Karte bekommt

Beim Start legt Branchloom alles, was an der Karte hängt, in einen eigenen Ordner außerhalb des Projekts. Gezeichnete Icons liegen dort als SVG und als PNG mit 512 × 512 Pixeln, gebaute Modelle als GLB und als RBXMX. Der Startauftrag nennt Namen und Pfade und bittet den Agenten, die Dateien ins Projekt zu kopieren und unverändert zu verwenden. Er nennt auch, welchen Platzhalter eine Datei ersetzt und was noch fehlt. Hast du in einem eigenen Projekt schon eine Fassung davon übernommen, steht der Ort dabei, damit der Agent keine zweite Datei anlegt. Kann der Agent etwas nicht einbauen, zum Beispiel weil die Spiel-Engine zuerst einen Upload braucht, soll er am Ende sagen, was noch zu tun ist.

Der Teil **Material** lässt sich in der [Vorschau vor dem Start](CARD_CONTEXT.md#was-der-agent-beim-start-bekommt) abwählen. Kommt etwas dazu, während der Agent schon arbeitet, bekommt er es erst beim nächsten Start.

## Im Team

Die Sammlung und die Liste **Fehlt noch** gehören dem Projekt, alle Mitglieder sehen sie. Ändern kann sie, wer dort Agenten starten oder Karten verwalten darf. Umbenennen und aus der Sammlung entfernen können nur der Owner und wer es aufgenommen hat. Vorschläge bleiben auf dem Computer, auf dem sie entstanden sind. Das gilt auch für Modelle aus Karten: Sie liegen dort, wo der Agent gelaufen ist, und das Team sieht sie erst in der Sammlung. Jeder zeichnet, malt und baut mit seinem eigenen Agenten.

Gezeichnete Icons und gebaute 3D-Modelle bekommt jeder. Gemalte Bilder und eigene Dateien bleiben auf dem Computer, auf dem sie entstanden sind oder ausgewählt wurden, das Team sieht nur Name, Art und Größe. Startet jemand anderes die Karte, arbeitet der Agent dort weiter mit dem Platzhalter. Hat diese Person dieselbe Datei auch, wählt sie sie an der Karte oder in der Sammlung aus. Branchloom vergleicht den Inhalt und nimmt keine andere.

Antwortet der Teamserver beim Start einer Karte nicht, beginnt der Agent nicht. Sonst würde er ohne Material arbeiten, auf das er vielleicht warten soll.

**Ins Projekt übernehmen** legt die Datei im Team nur in deinen eigenen Projektordner, ohne Commit. Ins gemeinsame Projekt bringt sie der Agent einer Karte. Ordner, die Branchloom selbst für die Agenten pflegt, sind dafür gesperrt. Liegt das Teamprojekt auf deinem Computer, geht es wie in einem eigenen Projekt, und das Team bekommt die Datei, sobald du den Stand hochlädst.

Antwortet der Teamserver kurz nicht, bleibt offen, was du gerade schreibst. Die Seite dahinter ist gesperrt, bis dein Zugriff wieder bestätigt ist. Ein entzogener Zugriff oder ein anderes Teamkonto schließt alles sofort.

Zurückholen und speichern kannst du deine ursprüngliche Datei auch, während der Teamserver nicht antwortet oder wenn du in diesem Projekt nichts mehr ändern darfst.

Ein älterer Teamserver kennt die Sammlung noch nicht. Dann kannst du trotzdem zeichnen, malen und bauen lassen und das Ergebnis als Datei speichern. Mitglieder mit einer älteren App können die Sammlung nicht mehr öffnen, sobald ein gebautes 3D-Modell oder ein Sound von Roblox darin liegt. Mitglieder mit einer älteren App sehen nicht, dass eine Karte warten soll oder etwas noch zu prüfen ist, und können sie trotzdem starten. Ziehst du ein Projekt in ein Cloud-Projekt um, kommt die Sammlung nicht mit. Speichere vorher, was du brauchst.
