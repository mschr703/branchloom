# Prüfungen einer fertigen Karte

Hat ein Agent seine Karte fertig, liest Branchloom in Git, was sie wirklich geändert hat, und sagt, ob sich eine Designprüfung lohnt. Ein Wort im Titel oder in der Beschreibung entscheidet das nicht. Ist gewählt, wer prüft, sieht nach größerer Arbeit ein anderer Agent die Änderung von selbst an, sonst nach einem Klick auf **Jetzt prüfen**. Der Prüfer ändert am Repository nichts. Genauso liest auf Wunsch jemand mit, wenn der Test des Projekts fehlschlägt oder neuer Code keinen hat. Das steht unter **Testprüfung**.

Beides steht im Fenster der Prüfer an der Karte unter **Änderung am Design**. Dort lässt sich die Prüfung für diese Karte auch abwählen.

In der Karte stehen alle Prüfungen in der Zeile **Prüfer**: die vorgemerkten Prüfer, die **Fachprüfung** und die **Bildprüfung** eines Screenshots aus der Browser-QA. Auf dem Board öffnet der Knopf **Prüfer** neben dem Filter die Leiste, aus der sich Prüfer auf Karten ziehen lassen.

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

1. Der Agent ist fertig, und in seinem Ablauf folgt kein weiterer Agent. Zuerst läuft der Test, in der Warteschlange auch die Browser-QA. Scheitern sie, gibt es keine Designprüfung.
2. Ist die Testprüfung dran, sucht sie die Ursache eines roten Tests oder nennt fehlende Tests.
3. Die Designprüfung bekommt den nächsten freien Platz, noch vor neuen Karten. Jede Prüfung zählt wie jeder andere Agent.
4. Was die Prüfungen gefunden haben, geht zusammen an den Agenten, der die Karte gebaut hat. Das ist ein neuer Lauf mit der ganzen Aufgabe. Danach läuft der Test noch einmal.
5. Der Prüfer fürs Design sieht nach, ob genau seine Punkte erledigt sind. Mehr als eine solche Runde startet nie von selbst, egal welche Prüfung sie ausgelöst hat.

Karten, die auf das Ergebnis warten, beginnen erst danach. Das Design einer Karte wird nur einmal von selbst geprüft, außer bei „nach jeder Änderung“, und nie zweimal mit demselben Stand. Höchstens zehn Prüfungen am Tag starten von selbst, beide Arten zusammen. Die Zahl lässt sich im Projekt ändern. Ein Klick geht immer.

Bei „Erst fragen“ bleiben die Punkte an der Karte stehen, bis jemand **Nachbessern lassen** wählt. So ist es auch, wenn die Warteschlange ohne Prüfung übernehmen darf, wenn eine Prüfung von Hand gestartet wurde oder wenn fremde Arbeit im selben Ordner liegt.

Hält jemand die Warteschlange an, enden Prüfung und Nachbessern mit ihr. Die Prüfung beginnt beim Fortsetzen neu, das Nachbessern nicht. Scheitert das Nachbessern, legt die Warteschlange die Karte mit diesem Grund zur Seite. Nach einem Neustart von Branchloom startet nichts nach, die Karte bietet dann den Knopf an. Während einer freigegebenen Arbeitsrunde startet ebenfalls nichts von selbst.

## Test nach der Arbeit

Hat das Projekt in seiner `package.json` einen Testbefehl, kann er nach jeder Arbeit am Code von selbst laufen, auch bei einzeln gestarteten Karten. Ein Modell ist nicht beteiligt. Von Hand startet ihn **Test starten** oben im Reiter **Testen** der Karte. Dort lässt sich vor dem ersten Test auch der Befehl wählen. Es ist derselbe wie für die Warteschlange und das Übernehmen. Von selbst läuft er damit noch nicht. Das wird unter **Einstellungen → Prüfungen → Test nach der Arbeit** freigegeben, dort steht alles, was npm dabei ausführt. Ändert sich der Befehl, läuft er bis zu einer neuen Freigabe nicht mehr von selbst. Hat jemand denselben Befehl schon für die Warteschlange freigegeben, gilt das hier auch, bis er hier ausgeschaltet wird.

Der Test läuft in einer Kopie der Karte, mit allem, was noch nicht committet ist, und mit den installierten Paketen der Karte oder des Projekts. Was er in der Kopie schreibt, verschwindet mit ihr. Von der übrigen Festplatte trennt sie ihn nicht, er kann dort dasselbe wie ein von Hand gestarteter Test. Nach zehn Minuten wird er beendet und gilt als fehlgeschlagen. Er belegt einen Platz wie ein Agent.

| Ergebnis | Folge |
| --- | --- |
| Bestanden | Die Designprüfung folgt, wenn sie gewollt ist |
| Fehlgeschlagen | Das Board zeigt „Test fehlgeschlagen“ an der Karte, bis ein neuer Lauf beginnt, der Test besteht oder jemand die Karte freigibt oder abschließt. Die Ausgabe steht in der Karte. Ist jemand für die Testprüfung gewählt, sucht er die Ursache. Sonst startet nichts von selbst, und in der Warteschlange wird die Karte mit diesem Grund zur Seite gelegt |
| Von Hand gestoppt | Es startet nichts von selbst |
| Ohne Ergebnis, weil die Karte den Testbefehl selbst geändert hat oder sich keine Kopie anlegen ließ | Der Grund steht an der Karte, die Designprüfung folgt trotzdem |

Wurden nur Texte, Bilder, Töne, Schriften oder 3D-Modelle geändert, läuft kein Test. Testet die Warteschlange ihre Karten schon selbst, läuft er für diese Karten nicht ein zweites Mal. Je Karte bleiben die letzten zehn Ergebnisse gespeichert.

## Testprüfung

Unter **Einstellungen → Prüfungen** kannst du dasselbe Profil mit unterschiedlichen Modellen und Denkstufen für Design und Tests einsetzen. Wähle dafür das Profil in beiden Feldern ausdrücklich aus. Wählst du stattdessen **Wie bei der Designprüfung**, übernimmt die Testprüfung die dortigen Vorgaben. Ist ein separat gewähltes Profil nicht mehr verfügbar, wähle einen Ersatz.

Ein Modell startet hier nur, wenn es etwas zu lesen gibt:

| Fall | Ergebnis |
| --- | --- |
| Der Test ist fehlgeschlagen | Der Prüfer liest Ausgabe und Änderung und sucht die Ursache. Kommt der Fehler nicht aus dieser Karte, sagt er das, und es folgt nichts |
| Mindestens 40 neue Codezeilen, keine Testdatei berührt, und das Projekt hat Tests | Er nennt Verhalten, das kein Test abdeckt |
| Prüfer „Funktion“ auf der Karte | Er liest die Tests nach jeder Änderung am Code |
| Alles andere | Nichts |

Wann er von selbst startet, steht unter **Einstellungen → Prüfungen → Test nach der Arbeit**: bei Fehlschlag oder viel neuem Code ohne Test, nur bei Fehlschlag oder gar nicht. „Aus“ gilt auch für Karten mit dem Prüfer „Funktion“, ein Klick geht dann weiterhin. Wer die Tests prüft, lässt sich eigens wählen. Ohne Wahl ist es der Prüfer fürs Design.

Ein roter Test wird zuerst behoben. Die Designprüfung wartet, bis er besteht. Fehlende Tests warten dagegen auf die Designprüfung, damit ein einziger Lauf beides nachbessert. Schlägt der Test danach noch einmal fehl, bleibt die Karte mit der Ausgabe stehen.

In der Warteschlange gilt dasselbe für ihren eigenen Test: Sie legt eine Karte erst zur Seite, wenn auch das Nachbessern nicht geholfen hat.

## Bilder der Seite

Hat das Projekt eine **Karten-Vorschau**, kann Branchloom die Seite vor der Prüfung selbst aufrufen. Das ist am Anfang aus, denn dabei läuft der Code der Karte auf diesem Gerät. Freigegeben wird es unter **Einstellungen → Prüfungen → Designprüfung**, zusammen mit genau dem Befehl, der dort steht. Ändert jemand Befehl, Prüfpfad oder Erkennungstext, wird bis zu einer neuen Freigabe keine Seite aufgerufen.

Branchloom startet die Vorschau im Arbeitsordner der Karte, nimmt die Seite in 1280 × 800, 768 × 1024 und 390 × 844 auf und beendet die Vorschau wieder. Lief sie schon, bleibt sie offen. Ein Modell ist nicht beteiligt. Der Prüfer bekommt diese neuen Bilder, und an der Karte stehen sie unter der Änderung. Dort zeigt ein Klick eines davon größer. Es sind nur Bilder von nach der letzten Arbeit zu sehen.

Karten ohne eigenen Arbeitsordner bekommen keine Bilder, weil im Projektordner auch andere Arbeit liegen kann. Startet die Vorschau nicht oder fehlt eine Größe, prüft der Prüfer mit dem, was da ist, und der Grund steht am Ergebnis. Gibt es weder eine geänderte Designdatei noch ein Bild, wird niemand gefragt.

## Der Prüflauf

Prüfen können Codex und Claude Code, sofern ihr Profil unter **Agenten** keine eigenen Startoptionen hat. Wer prüft, mit welchem Modell und welcher Denkstufe, steht unter **Einstellungen → Prüfungen → Designprüfung**. Ohne Wahl fragt die Karte beim ersten Start.

Jeder Prüfer beginnt neu und bekommt Titel, Beschreibung und Abnahmekriterien der Karte, [deine Nachrichten an der Karte](CARD_CONVERSATION.md#was-prüfer-und-nachbesserung-davon-wissen) und den letzten Bericht des Agenten. Dazu kommt nur, was zu seiner Prüfung gehört:

| Designprüfung | Testprüfung |
| --- | --- |
| Die Gestaltungsregeln des Projekts | Befehl, Ergebnis und bei einem roten Test das Ende der Ausgabe |
| Die Änderung an den Designdateien, von anderen Dateien nur die Namen | Die Änderung am Code. Bei einem roten Test auch andere Dateien, wenn die Ausgabe sie nennt |
| Bis zu drei Bilder der Seite, neue oder schon vorhandene | Die Namen der vorhandenen Testdateien, wenn Tests fehlen könnten |

Eine Änderung geht mit höchstens 100.000 Zeichen mit, lange Dateien werden gekürzt. Andere Gespräche, andere Karten und übriger Code gehen nicht mit. Dateien und Ausgaben, in denen Zugangsdaten stehen könnten, werden zurückgehalten, ebenso Dateien mit privaten Pfaden. In der Ausgabe werden Ordner dieses Geräts gekürzt. Unter **Was der Prüfer bekommen hat** steht das Ergebnis Datei für Datei.

Er läuft in einem leeren Ordner ohne Werkzeuge, liest die Unterlagen über die Standardeingabe und kann weder Dateien öffnen noch etwas ändern. Versucht er doch ein Werkzeug, bricht Branchloom ab. Nach fünf Minuten ist Schluss.

| Designprüfung | Roter Test | Tests einer Änderung | Folge |
| --- | --- | --- | --- |
| Passt | Liegt nicht an dieser Karte | Tests reichen aus | Nichts |
| Nachbessern | Ursache gefunden | Tests fehlen | Höchstens fünf Punkte, möglichst mit der Datei |
| Konnte ich nicht prüfen | Ursache unklar | Konnte ich nicht prüfen | Der Grund steht dabei |

Das Urteil ist ein Rat. Es gibt keine Karte frei, und auf dem Board trägt es keinen Haken. Ändert sich danach, was geprüft wurde, steht das am Ergebnis. Je Karte bleiben die letzten zehn Prüfungen gespeichert.

Ein Prüflauf belegt einen Platz im Projekt und auf diesem Gerät und steht in der Liste der laufenden Agenten. Er ist kein Lauf der Karte, eine Freigabe bleibt also gültig. Beginnt neue Arbeit an der Karte, wird sie archiviert oder das Projekt angehalten, endet die Prüfung ohne Urteil. Das gilt auch, wenn Branchloom beendet wird.

Unterlagen, Bilder und Ausgaben bleiben auf diesem Gerät. In einem geteilten Projekt sieht das Team das Urteil, siehe unten.

## Auf Teamkarten

Auch die Arbeit an einer Teamkarte lässt sich prüfen. Das geht nur auf dem Gerät, dessen Agent zuletzt an ihr gearbeitet hat, denn nur dort liegt der Arbeitsordner. Der Knopf steht im Fenster **Prüfer** der Karte, sobald dieser Lauf fertig ist. Ein vorgemerkter Prüfer ist dafür nicht nötig. Wer prüft, wählt jedes Mitglied für sein eigenes Gerät, und die Prüfung läuft mit dessen Konto.

Der Prüfer bekommt dieselben Unterlagen wie bei einer eigenen Karte, mit vier Unterschieden: Nachrichten an der Karte gehen nicht mit, der npm-Test läuft nicht von selbst, die Seite wird nicht in drei Größen aufgerufen, und statt der eigenen Projekteinstellungen gelten die üblichen Regeln für Designdateien. Hat der Agent ein Bild gespeichert, geht es mit.

Das Gerät meldet dem Teamserver nur das Ergebnis: Urteil, Begründung und Punkte, das Programm mit Modell und wie viele Dateien und Bilder der Prüfer hatte. Dateien, Bilder und der Name des Profils bleiben dort. Dateien, die ein Mitglied auch sonst nicht teilen kann, werden im Ergebnis nicht genannt.

| Wer | Sieht |
| --- | --- |
| Mitglieder, die im Projekt Agenten starten und den Code lesen dürfen | Alles, was gemeldet wurde |
| Alle anderen Mitglieder des Projekts | Urteil und Zahl der Punkte. Begründung und Punkte können aus der Beschreibung oder dem Code stammen |

Hat ein Mitglied mit einem eigenen Repository gearbeitet, bekommt niemand den Wortlaut. Prüfungen, die der Owner auf seinem Gerät macht, sieht das Team nach denselben Regeln.

Es zählt immer nur der letzte Lauf der Karte. Startet jemand einen neuen, wird das Projekt angehalten oder verliert das Mitglied sein Recht, endet die Prüfung ohne Urteil. Fehlt nur kurz die Verbindung, läuft sie weiter, und das Ergebnis geht später zum Team. Bis dahin steht das am Ergebnis. Meldet sich ein Gerät drei Minuten nicht, gilt seine Prüfung für die anderen als abgebrochen.

Der Teamserver muss Prüfungen auf Teamkarten kennen. Bei einem älteren sieht das Fenster aus wie bisher.

### Was von selbst startet

Ist ein Lauf fertig und sein Bericht beim Team angekommen, folgt auf demselben Gerät dasselbe wie bei einer eigenen Karte: Fehlen Tests, schaut der Prüfer zuerst darauf, dann auf das Design. Danach bekommt der Agent, der die Arbeit gemacht hat, die Punkte einmal zurück, und nach einer Änderung am Design folgt ein zweiter Blick. Mehr als eine Runde gibt es nicht von selbst. Läuft auf dem Gerät schon die eingestellte Zahl von Agenten, wartet der nächste Schritt auf einen freien Platz, und das steht an der Karte.

Unter **Einstellungen → Prüfungen** wählt jedes Mitglied die Prüfer, die Modelle und die Denkstufen für das eigene Gerät und dieses Projekt. Im Teamboard kannst du die Profile auch unter **Prüfer → Profile auf diesem Gerät** wechseln. Den Zeitpunkt änderst du in den Einstellungen oder an der Karte unter **Was von selbst startet**. Ein Start setzt die Erlaubnis zum Starten von Agenten voraus. Ohne gewählten Prüfer startet nichts von selbst. Mit einem Prüfer gilt am Anfang „größere Designarbeit“ und „einmal nachbessern“, höchstens zehn Prüfungen am Tag.

Von Hand geht beides weiterhin. **Alle Punkte nachbessern lassen** gibt die offenen Punkte an den Agenten zurück, und **Agent stoppen** beendet diesen Lauf.

In diesen Fällen startet nichts von selbst:

- Branchloom wurde seit dem Lauf neu gestartet, oder das Projekt ist angehalten.
- Der Lauf war ein Schritt eines Ablaufs.
- Inzwischen hat jemand an der Karte weitergearbeitet.

Geprüft, aber nicht nachgebessert wird, wenn auf dem Hauptzweig neue Arbeit dazukam. Ein Lauf im Team beginnt immer auf dem gemeinsamen Stand, und die bisherige Arbeit passt dann nicht mehr sicher darauf. Wer auf **Alle Punkte nachbessern lassen** klickt, liest dort, dass der Agent an der Karte neu gestartet werden muss.

Ein Nachbesserungslauf ist ein gewöhnlicher Lauf der Karte mit denselben Rechten und Prüfungen des Teamservers. Er beginnt in einem neuen Arbeitsordner, in dem die bisherige Arbeit schon liegt. Schlägt er fehl, nachdem er etwas am Design geändert hat, gelten die alten Punkte nicht mehr, und die Karte braucht eine neue Prüfung.

## Im Code

`src/shared/design-surface.ts` enthält die Regeln, `src/main/finished-work.ts` liest Git, und `src/main/design-check.ts` führt beides zusammen. `src/main/design-review-material.ts` und `src/main/test-review-material.ts` stellen die Unterlagen zusammen, `src/main/design-review-cli.ts` ruft das Programm auf und prüft die Antwort, `src/main/design-reviews.ts` hält Platz, Stopp und Ergebnis. `src/main/page-pictures.ts` startet die Vorschau und nimmt die Bilder mit der Browserprüfung aus `src/main/card-qa.ts` auf. `src/main/design-automation.ts` entscheidet, was von selbst folgt. `src/main/pending-reviews.ts` sagt anderen Karten, dass sie noch warten. `src/main/team-run-reviews.ts` prüft Teamkarten auf dem Gerät des Mitglieds, `src/main/team-review-automation.ts` entscheidet dort, was von selbst folgt, `src/main/team-rework.ts` legt die bisherige Arbeit in den neuen Ordner, und `src/main/team-card-reviews.ts` nimmt das Ergebnis auf dem Teamserver an und zeigt jedem nur, was er lesen darf. `src/main/card-tests.ts` führt den Test aus, `src/main/card-test-copy.ts` legt die Kopie dafür an und räumt sie weg.

Die Tests arbeiten mit nachgebauten Programmen. Claude Code braucht eine Version mit `--safe-mode`, ältere enden mit „Der Prüfer hat nicht geantwortet“.
