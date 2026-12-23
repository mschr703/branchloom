# Designprüfung einer fertigen Karte

Hat ein Agent seine Karte fertig, liest Branchloom in Git, was sie wirklich geändert hat, und sagt, ob sich eine Designprüfung lohnt. Ein Wort im Titel oder in der Beschreibung entscheidet das nicht. Mit **Jetzt prüfen** sieht dann ein anderer Agent die Änderung an. Von selbst startet nichts, und am Repository wird nichts geändert.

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
| Kleine Änderung | Nur die Zahlen |
| Größere Änderung | Die Karte schlägt eine Designprüfung vor |
| Prüfer für Design vorgemerkt oder Label „Design“ | Eine Prüfung steht an |
| „Hier nicht nötig“ an der Karte | Kein Vorschlag, bis es zurückgenommen wird |
| Vorschläge im Projekt ausgeschaltet | Kein Vorschlag. Mit vorgemerktem Prüfer lässt sich die Prüfung weiter starten |

## Der Prüflauf

Prüfen können Codex und Claude Code, sofern ihr Profil unter **Agenten** keine eigenen Startoptionen hat. Wer prüft, mit welchem Modell und welcher Denkstufe, steht in den Projekteinstellungen unter **Designprüfung**. Ohne Wahl fragt die Karte beim ersten Start.

Der Prüfer beginnt neu und bekommt nur:

- Titel, Beschreibung und Abnahmekriterien der Karte und den letzten Bericht des Agenten,
- die Gestaltungsregeln des Projekts,
- die Änderung an den Designdateien, höchstens 100.000 Zeichen. Lange Dateien werden gekürzt, von anderen Dateien nur die Namen genannt,
- bis zu drei vorhandene Bilder der Seite.

Gespräche, andere Karten und übriger Code gehen nicht mit. Dateien, in denen Zugangsdaten oder private Pfade stehen könnten, werden zurückgehalten. Unter **Was der Prüfer bekommen hat** steht das Ergebnis Datei für Datei.

Er läuft in einem leeren Ordner ohne Werkzeuge, liest die Unterlagen über die Standardeingabe und kann weder Dateien öffnen noch etwas ändern. Versucht er doch ein Werkzeug, bricht Branchloom ab. Nach fünf Minuten ist Schluss.

| Urteil | Bedeutung |
| --- | --- |
| Passt | Dem Prüfer ist nichts aufgefallen |
| Nachbessern | Höchstens fünf Punkte, möglichst mit der Datei |
| Konnte ich nicht prüfen | Mit Grund, zum Beispiel fehlendes Bild |

Das Urteil ist ein Rat. Es gibt keine Karte frei, und auf dem Board trägt es keinen Haken. Ändert sich das Design danach, steht das am Ergebnis. Je Karte bleiben die letzten zehn Prüfungen gespeichert.

Ein Prüflauf belegt einen Platz unter der Obergrenze dieses Geräts und steht in der Liste der laufenden Agenten. Er ist kein Lauf der Karte, eine Freigabe bleibt also gültig. Beginnt neue Arbeit an der Karte, wird sie archiviert oder das Projekt angehalten, endet die Prüfung ohne Urteil. Das gilt auch, wenn Branchloom beendet wird.

Alles bleibt auf diesem Gerät. Teamkarten zeigen die Prüfung noch nicht.

## Im Code

`src/shared/design-surface.ts` enthält die Regeln, `src/main/finished-work.ts` liest Git, und `src/main/design-check.ts` führt beides zusammen. `src/main/design-review-material.ts` stellt die Unterlagen zusammen, `src/main/design-review-cli.ts` ruft das Programm auf und prüft die Antwort, `src/main/design-reviews.ts` hält Platz, Stopp und Ergebnis.

Die Tests arbeiten mit nachgebauten Programmen. Claude Code braucht eine Version mit `--safe-mode`, ältere enden mit „Der Prüfer hat nicht geantwortet“.
