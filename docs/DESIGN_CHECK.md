# Designprüfung einer fertigen Karte

Hat ein Agent seine Karte fertig, liest Branchloom in Git, was sie wirklich geändert hat, und sagt, ob sich eine Designprüfung lohnt. Ein Wort im Titel oder in der Beschreibung entscheidet das nicht. Ist gewählt, wer prüft, sieht nach größerer Arbeit ein anderer Agent die Änderung von selbst an, sonst nach einem Klick auf **Jetzt prüfen**. Der Prüfer ändert am Repository nichts.

Beides steht im Fenster der Prüfer an der Karte unter **Änderung am Design**. Dort lässt sich die Prüfung für diese Karte auch abwählen.

## Was gelesen wird

- Bei einer Karte mit eigenem Arbeitsordner zählt alles seit dem Punkt, an dem ihr Branch vom Basisbranch abgezweigt ist. Nach der Übernahme gilt der Stand beim ersten Lauf.
- Arbeitet die Karte im Projektordner, zählen ihre letzten Läufe in einer Reihe, bis zu ihrem eigenen letzten Commit, falls danach eine andere Karte weitergemacht hat. Die Karte sagt, wenn frühere Läufe nicht enthalten sind oder fremde Arbeit im selben Ordner nicht zu trennen ist.
- Commits, offene Änderungen und neue Dateien zählen. Verknüpfungen werden nicht verfolgt. Gibt Git keine klare Antwort, steht das an der Karte, und es kommt kein Vorschlag.

## Was als Design zählt

Stylesheets, Markup, Komponenten, Bilder, Schriften, 3D-Modelle und die Oberflächenformate gängiger Engines erkennt Branchloom an der Endung. Sprachen wie Lua oder C#, in denen Logik und Oberfläche gleich aussehen, zählen nur in Ordnern wie `ui` oder `screens`. Tests und erzeugte Ordner zählen nie. Ein Projekt kann Ordner, Endungen und Muster ergänzen oder ausnehmen. Sie werden wie Zeilen einer `.gitignore` gelesen, Ausnahmen gehen vor.

Arbeit gilt als größer, sobald sie beide Grenzen des Projekts erreicht, am Anfang drei Designdateien und 120 geänderte Zeilen. Ein neues 3D-Modell zählt immer als größer.

## Was daraus folgt

| Fall | Ergebnis |
| --- | --- |
| Keine Designdatei geändert | Nichts |
| Kleine Änderung | Kein Agent, nur die Zahlen. Startet die Prüfung sonst von selbst und ist die Vorschau freigegeben, auch Bilder der Seite |
| Größere Änderung | Die Prüfung startet von selbst. Bei „Nur vorschlagen“ oder ohne gewählten Prüfer steht an der Karte ein Vorschlag |
| Prüfer für Design vorgemerkt oder Label „Design“ | Die Prüfung startet von selbst, auch bei „Nur vorschlagen“ |
| „Hier nicht nötig“ an der Karte | Nichts, bis es zurückgenommen wird |
| Im Projekt auf „Aus“ | Nichts. Mit vorgemerktem Prüfer lässt sich die Prüfung weiter von Hand starten |

„Von selbst nach jeder Änderung am Design“ prüft auch kleine Änderungen.

## Von selbst

1. Der Agent ist fertig, und in seinem Ablauf folgt kein weiterer Agent. Zuerst läuft der Test, in der Warteschlange auch die Browser-QA. Scheitern sie, gibt es keine Prüfung.
2. Der Prüfer bekommt den nächsten freien Platz, noch vor neuen Karten. Er zählt wie jeder andere Agent.
3. Findet er etwas, gehen die Punkte an den Agenten, der die Karte gebaut hat. Das ist ein neuer Lauf mit der ganzen Aufgabe. Danach läuft der Test noch einmal.
4. Der Prüfer sieht nach, ob genau diese Punkte erledigt sind. Mehr als eine solche Runde startet nie von selbst.

Karten, die auf das Ergebnis warten, beginnen erst danach. Eine Karte wird nur einmal von selbst geprüft, außer bei „nach jeder Änderung“, und nie zweimal mit demselben Stand. Höchstens zehn Karten am Tag bekommen eine Prüfung von selbst, die Zahl lässt sich im Projekt ändern. Ein Klick geht immer.

Bei „Erst fragen“ bleiben die Punkte an der Karte stehen, bis jemand **Nachbessern lassen** wählt. So ist es auch, wenn die Warteschlange ohne Prüfung übernehmen darf, wenn eine Prüfung von Hand gestartet wurde oder wenn fremde Arbeit im selben Ordner liegt.

Hält jemand die Warteschlange an, enden Prüfung und Nachbessern mit ihr. Die Prüfung beginnt beim Fortsetzen neu, das Nachbessern nicht. Scheitert das Nachbessern, legt die Warteschlange die Karte mit diesem Grund zur Seite. Nach einem Neustart von Branchloom startet nichts nach, die Karte bietet dann den Knopf an. Während einer freigegebenen Arbeitsrunde startet ebenfalls nichts von selbst.

## Test nach der Arbeit

Hat das Projekt in seiner `package.json` einen Testbefehl, kann er nach jeder Arbeit am Code von selbst laufen, auch bei einzeln gestarteten Karten. Ein Modell ist nicht beteiligt. Gewählt und freigegeben wird er in den Projekteinstellungen unter **Test nach der Arbeit**, dort steht alles, was npm dabei ausführt. Ändert sich der Befehl, läuft er bis zu einer neuen Freigabe nicht mehr von selbst. Hat jemand denselben Befehl schon für die Warteschlange freigegeben, gilt das hier auch, bis er hier ausgeschaltet wird.

Der Test läuft in einer Kopie der Karte, mit allem, was noch nicht committet ist, und mit den installierten Paketen der Karte oder des Projekts. Was er in der Kopie schreibt, verschwindet mit ihr. Von der übrigen Festplatte trennt sie ihn nicht, er kann dort dasselbe wie ein von Hand gestarteter Test. Nach zehn Minuten wird er beendet und gilt als fehlgeschlagen. Er belegt einen Platz wie ein Agent.

| Ergebnis | Folge |
| --- | --- |
| Bestanden | Die Designprüfung folgt, wenn sie gewollt ist |
| Fehlgeschlagen | Die Ausgabe steht an der Karte, und es startet nichts von selbst. In der Warteschlange wird die Karte mit diesem Grund zur Seite gelegt |
| Von Hand gestoppt | Es startet nichts von selbst |
| Ohne Ergebnis, weil die Karte den Testbefehl selbst geändert hat oder sich keine Kopie anlegen ließ | Der Grund steht an der Karte, die Designprüfung folgt trotzdem |

Wurden nur Texte, Bilder, Töne, Schriften oder 3D-Modelle geändert, läuft kein Test. Testet die Warteschlange ihre Karten schon selbst, läuft er für diese Karten nicht ein zweites Mal. Von Hand startet ihn **Test starten** an der Karte. Je Karte bleiben die letzten zehn Ergebnisse gespeichert.

## Bilder der Seite

Hat das Projekt eine **Karten-Vorschau**, kann Branchloom die Seite vor der Prüfung selbst aufrufen. Das ist am Anfang aus, denn dabei läuft der Code der Karte auf diesem Gerät. Freigegeben wird es in den Projekteinstellungen unter **Designprüfung**, zusammen mit genau dem Befehl, der dort steht. Ändert jemand Befehl, Prüfpfad oder Erkennungstext, wird bis zu einer neuen Freigabe keine Seite aufgerufen.

Branchloom startet die Vorschau im Arbeitsordner der Karte, nimmt die Seite in 1280 × 800, 768 × 1024 und 390 × 844 auf und beendet die Vorschau wieder. Lief sie schon, bleibt sie offen. Ein Modell ist nicht beteiligt. Der Prüfer bekommt diese neuen Bilder, und an der Karte stehen sie unter der Änderung. Dort zeigt ein Klick eines davon größer. Es sind nur Bilder von nach der letzten Arbeit zu sehen.

Karten ohne eigenen Arbeitsordner bekommen keine Bilder, weil im Projektordner auch andere Arbeit liegen kann. Startet die Vorschau nicht oder fehlt eine Größe, prüft der Prüfer mit dem, was da ist, und der Grund steht am Ergebnis. Gibt es weder eine geänderte Designdatei noch ein Bild, wird niemand gefragt.

## Der Prüflauf

Prüfen können Codex und Claude Code, sofern ihr Profil unter **Agenten** keine eigenen Startoptionen hat. Wer prüft, mit welchem Modell und welcher Denkstufe, steht in den Projekteinstellungen unter **Designprüfung**. Ohne Wahl fragt die Karte beim ersten Start.

Der Prüfer beginnt neu und bekommt nur:

- Titel, Beschreibung und Abnahmekriterien der Karte und den letzten Bericht des Agenten,
- die Gestaltungsregeln des Projekts,
- die Änderung an den Designdateien, höchstens 100.000 Zeichen. Lange Dateien werden gekürzt, von anderen Dateien nur die Namen genannt,
- bis zu drei Bilder der Seite, neue oder schon vorhandene.

Gespräche, andere Karten und übriger Code gehen nicht mit. Dateien, in denen Zugangsdaten oder private Pfade stehen könnten, werden zurückgehalten. Unter **Was der Prüfer bekommen hat** steht das Ergebnis Datei für Datei.

Er läuft in einem leeren Ordner ohne Werkzeuge, liest die Unterlagen über die Standardeingabe und kann weder Dateien öffnen noch etwas ändern. Versucht er doch ein Werkzeug, bricht Branchloom ab. Nach fünf Minuten ist Schluss.

| Urteil | Bedeutung |
| --- | --- |
| Passt | Dem Prüfer ist nichts aufgefallen |
| Nachbessern | Höchstens fünf Punkte, möglichst mit der Datei |
| Konnte ich nicht prüfen | Mit Grund, zum Beispiel fehlendes Bild |

Das Urteil ist ein Rat. Es gibt keine Karte frei, und auf dem Board trägt es keinen Haken. Ändert sich das Design danach, steht das am Ergebnis. Je Karte bleiben die letzten zehn Prüfungen gespeichert.

Ein Prüflauf belegt einen Platz im Projekt und auf diesem Gerät und steht in der Liste der laufenden Agenten. Er ist kein Lauf der Karte, eine Freigabe bleibt also gültig. Beginnt neue Arbeit an der Karte, wird sie archiviert oder das Projekt angehalten, endet die Prüfung ohne Urteil. Das gilt auch, wenn Branchloom beendet wird.

Alles bleibt auf diesem Gerät. Teamkarten zeigen die Prüfung noch nicht.

## Im Code

`src/shared/design-surface.ts` enthält die Regeln, `src/main/finished-work.ts` liest Git, und `src/main/design-check.ts` führt beides zusammen. `src/main/design-review-material.ts` stellt die Unterlagen zusammen, `src/main/design-review-cli.ts` ruft das Programm auf und prüft die Antwort, `src/main/design-reviews.ts` hält Platz, Stopp und Ergebnis. `src/main/page-pictures.ts` startet die Vorschau und nimmt die Bilder mit der Browserprüfung aus `src/main/card-qa.ts` auf. `src/main/design-automation.ts` entscheidet, was von selbst folgt. `src/main/pending-reviews.ts` sagt anderen Karten, dass sie noch warten. `src/main/card-tests.ts` führt den Test aus, `src/main/card-test-copy.ts` legt die Kopie dafür an und räumt sie weg.

Die Tests arbeiten mit nachgebauten Programmen. Claude Code braucht eine Version mit `--safe-mode`, ältere enden mit „Der Prüfer hat nicht geantwortet“.
