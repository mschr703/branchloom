# Designprüfung einer fertigen Karte

Hat ein Agent seine Karte fertig, liest Branchloom in Git, was sie wirklich geändert hat, und sagt, ob sich eine Designprüfung lohnt. Ein Wort im Titel oder in der Beschreibung entscheidet das nicht. Von selbst startet nichts, und am Repository wird nichts geändert.

Der Hinweis steht im Fenster der Prüfer an der Karte unter **Änderung am Design**. Dort lässt sich der Prüfer vormerken oder die Prüfung für diese Karte abwählen.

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
| Größere Änderung | Die Karte schlägt vor, den Prüfer für Design vorzumerken |
| Prüfer für Design vorgemerkt oder Label „Design“ | Eine Prüfung steht an |
| „Hier nicht nötig“ an der Karte | Kein Vorschlag, bis es zurückgenommen wird |
| Vorschläge im Projekt ausgeschaltet | Nichts |

Die Einstellung liegt in den Projekteinstellungen unter **Designprüfung** und bleibt auf diesem Gerät. Teamkarten zeigen die Prüfung noch nicht.

`src/shared/design-surface.ts` enthält die Regeln, `src/main/finished-work.ts` liest Git, und `src/main/design-check.ts` führt beides zusammen.
