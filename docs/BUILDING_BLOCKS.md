# Eigene Bausteine

Ist etwas richtig gut geworden, zum Beispiel ein Shop, eine Anmeldung oder ein Türsystem, speicherst du es als Baustein. In jedem anderen Projekt schreibst du dann auf eine Karte „Nimm meinen Shop“, und der Agent baut ihn ein und passt ihn an.

Bausteine liegen nur auf diesem Gerät. Branchloom schickt sie an keinen Server und teilt sie mit niemandem. Der Agent, der einen Baustein einbauen soll, liest ihn so wie die Dateien deines Projekts.

## Speichern

- An einem fertigen Ergebnis unter **Ergebnisse**: **Als Baustein speichern**. Name und Dateien der Karte stehen schon da.
- Unter **Projektoptionen → Erweiterungen → Bausteine**: **Neuer Baustein**. Dort wählst du selbst Dateien oder einen Ordner aus.

Bevor etwas gespeichert wird, siehst du jede Datei. Ein Klick darauf zeigt ihren Inhalt, und genau dieser Inhalt wird gespeichert.

| Im Fenster | Bedeutung |
| --- | --- |
| Dateien mit Haken | Sie kommen in den Baustein. Neue Dateien der Karte sind schon angehakt. |
| **Nur geändert** | Diese Dateien gab es schon vor der Karte. Meist steht darin auch anderes aus dem Projekt, deshalb hakst du sie selbst an. |
| **Bleibt draußen** | Dateien, die nie mitkommen: Zugangsdaten, Schlüssel, Datenbanken, Programme und zu große Dateien. |

Ein Baustein fasst höchstens 300 Dateien und 20 MB, eine Datei höchstens 5 MB. Gibt es den Namen schon, fragt Branchloom, bevor es etwas ersetzt.

## Zugangsdaten

Findet Branchloom in einer Datei einen Schlüssel, ein Passwort oder einen persönlichen Pfad, ersetzt es die Stelle durch `[removed]` und nennt die Zeile. Dateien, die üblicherweise Zugangsdaten enthalten, zum Beispiel `.env`, bleiben ganz draußen. Beides lässt sich nicht abschalten.

Erkannt werden bekannte Muster, keine beliebigen Geheimnisse. Sieh die Dateien deshalb selbst kurz durch. Vor allem in Bilder und gespeicherte Spiele kann Branchloom nicht hineinsehen.

Der Agent erfährt, was `[removed]` heißt. Er soll den Wert aus einer Einstellung lesen, die du ausfüllst, und ihn nicht erfinden.

## Einbauen

- **Auf einer Karte:** Schreib „Nimm meinen Shop“ in Titel oder Beschreibung. Das geht auch auf Englisch, Französisch, Chinesisch und Russisch. Unter der Beschreibung steht dann, welchen Baustein der Agent bekommt, und mit × nimmst du ihn wieder weg.
- **Mit einem Klick:** **Erweiterungen → Bausteine → Einbauen**. Du sagst, was hier anders sein soll, und Branchloom legt eine Karte an. Der Agent startet erst, wenn du ihn startest.

Kommt der Name nur vor, etwa in „Shop schneller machen“, fragt die Karte nach: **Meint die Karte deinen Baustein?** Eine Karte bekommt höchstens fünf Bausteine. Vor dem Start zeigt [Was der Agent bekommt](CARD_CONTEXT.md) auch die Bausteine.

Der Agent liest den Baustein in einem eigenen Ordner außerhalb des Projekts und kopiert, was passt. Bausteine lesen nur Codex und Claude Code. Andere Agenten starten ohne sie, und die Karte sagt das vorher.

## Im Team

Beim Anlegen einer Karte über **Einbauen** gilt dieselbe [Prüfung der Zielspalte wie beim Startpaket](STARTER_PACK.md#im-cloud-projekt).

Auf einer Teamkarte gilt ein Baustein nur für Läufe auf deinem eigenen Gerät. Auch wenn die Karte „Nimm meinen Shop“ sagt, fragt Branchloom dort immer zuerst, denn den Text kann jemand anderes geschrieben haben. Der Teamserver erfährt nicht, dass es den Baustein gibt. Was der Agent damit baut, gehört danach wie jedes Ergebnis zum Teamprojekt.

## Roblox

Für **Auswahl aus Roblox Studio holen** brauchst du auf diesem Gerät das aktive Plugin [Studio Models](EXTENSIONS.md#plugins) und [ein zugeordnetes Spiel](ROBLOX_STUDIO.md#einrichten). Der Knopf übernimmt alles, was du dort im Explorer markiert hast. Jedes Skript wird eine Textdatei, dazu kommen eine Übersicht und die Objekte mit ihren Eigenschaften. Texte in Objekten und Attributen werden ebenfalls auf Zugangsdaten geprüft.

Beim Einbauen legt der Agent die Objekte in einen Ordner in **ServerStorage**. Dort läuft noch nichts. Von da setzt er sie an ihren Platz. Gibt Studio die Objekte nicht heraus, enthält der Baustein die Skripte und die Übersicht, und der Agent baut den Rest danach neu.

## Ändern und löschen

Unter **Erweiterungen → Bausteine** öffnet ein Klick auf den Namen die Dateien. Dort änderst du Name und Beschreibung oder löschst den Baustein. Was schon in ein Projekt eingebaut ist, bleibt dort.
