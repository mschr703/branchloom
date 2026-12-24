# Diff und Review-Kommentare

In einer Karte mit Git-Worktree öffnet **Diff und Kommentare** eine lokale, lesende Vorschau. Der Aufruf führt keine Shell, keinen externen Diff-Treiber und keine Textkonvertierung aus. Eigene Git-Einstellungen für Pfadvorsätze, Leerzeilen oder Zusammenfassung von Abschnitten ändern die Vorschau nicht.

## Womit verglichen wird

| Auswahl | Vergleich |
| --- | --- |
| **Alles seit dem Basisbranch** | Vom gemeinsamen Git-Ausgangspunkt bis zum jetzigen Stand der Karte, mit und ohne Commit. Nur dieser Vergleich zählt für die Übernahme. Er ist bei jedem Öffnen der Karte voreingestellt. |
| **Noch nicht committet** | Vom letzten Commit bis zum jetzigen Stand im Arbeitsordner. |
| **Letzter Commit** | Nur der letzte Commit des Karten-Branches. |

Unter der Auswahl steht immer, von welchem Stand der Vergleich ausgeht. Die beiden kleineren Vergleiche sagen dazu, dass sie nur einen Teil der Arbeit zeigen. Neue Dateien stehen mit ihrem Inhalt dabei, auch wenn Git sie noch nicht kennt. Am Ordner der Karte und an Git ändert das nichts. Was in `.gitignore` steht, bleibt weg. Ein eigenes Git-Projekt im Ordner der Karte lässt sich nicht vergleichen. Bei mehr als 500 neuen Dateien zeigt der Vergleich nur die schon bekannten, denn meist fehlt dann ein Ordner wie `node_modules` in `.gitignore`. In beiden Fällen steht darüber, wie viele fehlen und wie sie heißen, höchstens 50 Namen.

## Darstellung

- Alte und neue Fassung stehen **Nebeneinander** oder gemeinsam **Im Text**, sobald genug Platz ist. In der Karte und in schmalen Fenstern bleibt es bei einer Spalte. **Groß öffnen** zeigt den Vergleich im ganzen Fenster.
- **Leerraum ausblenden** lässt Änderungen weg, die nur Leerzeichen, Tabs oder Einrückung betreffen. Branchloom nennt, wie viele geänderte Zeilen dadurch fehlen, und kann sie wieder zeigen. Unveränderte Zeilen stehen dann auf beiden Seiten in der neuen Fassung.
- **Unverändertes falten** fasst gleiche Stellen zusammen. Jede gefaltete Stelle nennt die Zahl der Zeilen, sobald sie bekannt ist, und lässt sich einzeln öffnen.
- **Zeilen umbrechen** zeigt lange Zeilen vollständig. Ohne Umbruch bewegt eine Leiste am Ende der Datei beide Spalten zusammen.
- Die Dateiliste steht flach oder nach Ordnern. Sie sortiert nach Name, Status, Größe der Änderung (meiste geänderte Zeilen zuerst) oder Dateiendung.

Dieselben Einstellungen stehen unter **Einstellungen → Änderungen**. Sie gelten für dieses Gerät und bleiben nach einem Neustart erhalten. Sie ändern nichts an Git, am Projekt oder für andere Teammitglieder.

## Ergebnisse aus dem Team

Unter **Entscheidungen → Eingegangene Ergebnisse** zeigt **Isoliert prüfen** die Änderungen eines Teammitglieds in derselben Ansicht mit denselben Einstellungen. Zur Auswahl stehen **Alles aus diesem Ergebnis** und, bei mehreren Commits, **Letzter Commit**. Der Vergleich ist nur zum Lesen, Kommentare gibt es dort nicht.

**Diff geprüft bestätigen** geht nur, solange alle Änderungen des Ergebnisses zu sehen sind. Zeigt die Ansicht nur den letzten Commit oder fehlen Zeilen, weil Leerraum ausgeblendet ist, sagt Branchloom das und bietet **Alle Änderungen zeigen** an. Vor jedem Lesen prüft der Hauptprozess das Ergebnis und seinen Review-Checkout erneut. Wurde dort etwas geändert, gibt es keinen Vergleich und keine Bestätigung.

## Grenzen

Der Vergleich zeigt auf einmal höchstens 256 KiB Text und 1.200 Zeilen. Ist die Änderung größer, stehen die kurzen Dateien offen da, und bei den langen steht **Zeilen zeigen** mit ihrer Zahl. Übernehmen geht auch, ohne jede davon zu öffnen, etwa bei einer `package-lock.json`. Über 5.000 Zeilen je Datei zeigt nur Git oder der Ordner der Karte. Bei mehr als 1.000 Dateien gibt es keinen Vergleich, nur eine Meldung. Für Ergebnisse aus dem Team liegt diese Grenze bei 60 Dateien, 1.200 Zeilen und 256 KiB, weil dort immer alles zu sehen sein muss. Unveränderte Stellen lassen sich bis zu 5.000 Zeilen je Datei und 12.000 Zeilen insgesamt öffnen. Binärdateien erscheinen nur mit Hinweis. Ungewöhnliche Pfade, die sich nicht eindeutig zuordnen lassen, erfordern ein manuelles Git-Review.

## Kommentare

Eine Zeile oder ihre Zeilennummer anklicken, einen Kommentar eingeben und **Kommentar speichern** wählen. Der Kommentar liegt in Branchlooms SQLite-Datenbank außerhalb des Projekt-Repositories; er wird nicht automatisch an einen Agenten, GitHub oder einen anderen Dienst gesendet. Vor dem Speichern berechnet der Hauptprozess den Diff erneut und weist eine veraltete Vorschau zurück. Kommentare tragen den Fingerabdruck des Diff-Textes und der Git-Commits sowie Datei, Seite und Zeile. Kommentare aus einem anderen Vergleich oder einem älteren Git-Stand stehen getrennt darunter. Das ist noch keine stabile semantische Zuordnung über Rebase oder Umbenennung hinweg.

**Aktualisieren** liest Diff und Kommentare erneut. Eine geänderte Vorschau wird sichtbar markiert. Bis zu 200 Kommentare pro Karte sind möglich; der Text ist auf 2.000 Zeichen begrenzt. Es gibt keine Kommentarantworten, automatischen Agenten-Rückkanal, Inline-Editierung oder GitHub-PR-Synchronisation. Der bestehende Fast-Forward-Merge ist davon unabhängig und behält seine eigenen Prüfungen und Bestätigung.

## Prüfung

`npx vitest run tests/main/diff-review.test.ts tests/main/card-diff-views.test.ts tests/renderer/diff-view-model.test.ts tests/renderer/review-diff-panel.test.tsx tests/main/team-member-review-diff.test.ts tests/renderer/team-member-review-inbox.test.tsx` prüft Vergleich, Darstellung und Fehlerfälle mit künstlichen Git-Repositories. Zusätzlich wurde eine künstliche Karte in der Desktop-App mit eigenem Profil geöffnet: große und schmale Ansicht, hell und dunkel, Kommentar, Neustart, fremde Änderung am Arbeitsordner und fehlender Arbeitsordner. Echte Projektdaten wurden dabei nicht verwendet.
