# Startpaket für neue Projekte

Ein leeres Projekt braucht oft dieselben Dinge: ein paar erste Karten, Regeln für die Agenten, sinnvolle Einstellungen und passende [Skills](EXTENSIONS.md#skills). Das Startpaket schlägt sie vor. Nichts davon gilt, bevor du es übernimmst.

## Öffnen

Nach dem Anlegen eines Projekts öffnet sich das Fenster von selbst. Später findest du es in der ersten Spalte, solange das Board leer ist (**Startpaket ansehen**), und immer im Menü des Boards (**Startpaket**).

Wähle zuerst, was du baust:

| Auswahl | Vorgeschlagen werden |
| --- | --- |
| **Webseite** | Karten von den Seiten bis zum Veröffentlichen, Regeln zu schmalen Bildschirmen, echten Texten und Bedienung mit der Tastatur |
| **App oder Programm** | Karten vom wichtigsten Ablauf bis zur ersten Version, Regeln zu Paketen, Tests und Fehlermeldungen |
| **Roblox-Spiel** | Karten vom Kern des Spiels bis zum Test zu zweit, Regeln zu Server, Geräten und Spielständen, dazu dein offenes Spiel in Roblox Studio |
| **Etwas anderes** | Vier Karten und vier Regeln, die zu jedem Projekt passen, zum Beispiel zu einem Handbuch |

## Durchsehen und übernehmen

Unter **Worum geht es?** schreibst du einen Satz zum Ziel. Er wird die erste Regel des Projekts, jeder Agent bekommt ihn.

- **Erste Karten:** Titel und Beschreibung lassen sich ändern. **Jede Karte wartet auf die Karten davor** legt fest, dass eine Karte erst drankommt, wenn die vorigen fertig sind. Spalten, die von selbst einen Agenten starten, stehen nicht zur Wahl. Durch das Startpaket startet also kein Agent.
- **Einstellungen:** kurze Erklärungen in den Spalten und ein eigener [Arbeitsordner](WORKTREES.md) für jede Karte. **Test nach jeder Arbeit** und **Ein Agent prüft das Aussehen** sind nicht angehakt, weil danach etwas von selbst läuft. Das Fenster zeigt den genauen Testbefehl.
- **Regeln:** Sie stehen danach unter **Workflows → Projektregeln** mit der Herkunft **Startpaket** und lassen sich dort ändern, abschalten und entfernen. Siehe [Projektregeln](REVIEW_RULES.md).
- **Skills:** Ein Klick auf den Namen zeigt den ganzen Text mit Herkunft und Lizenz. Bei **Etwas anderes** ist keiner angehakt.

**Übernehmen** speichert zuerst Einstellungen, Regeln und Skills und legt dann die Karten an. Was es im Projekt schon gibt, trägt **Schon da** und kommt nicht doppelt. Hat das Projekt schon Karten oder Dateien, sind die ersten Karten nicht angehakt.

Schließt du das Fenster vorher, bleiben Auswahl und Änderungen auf diesem Computer, bis du sie übernimmst.

## Wenn etwas nicht klappt

Klappt nur ein Teil, bleibt das Fenster offen. Der Grund steht bei dem Teil, der fehlt, und **Rest übernehmen** holt nur diesen nach. Ohne Internet lassen sich neue Skills nicht laden, alles andere geht trotzdem.

Karten in einem eigenen Projekt entstehen alle zusammen oder gar nicht. In einem Cloud-Projekt gehen sie einzeln zum Teamserver. Bricht die Verbindung dabei ab oder schließt sich die App, öffnet sich das Fenster beim nächsten Mal von selbst. **Rest anlegen** ergänzt nur, was noch fehlt, **Rest nicht anlegen** lässt es dabei.

## Im Cloud-Projekt

Vor jeder neuen Karte aus dem Startpaket, einem bestätigten Aufgabenplan oder einem [Baustein](BUILDING_BLOCKS.md#im-team) prüft die App, ob in der Zielspalte ein Agent von selbst starten würde. Der Teamserver prüft das beim Speichern noch einmal. Läuft inzwischen die Warteschlange für **To Do**, hält die Übernahme an. Nach dem Pausieren kannst du den Rest anlegen.

Unterstützt ein älterer Teamserver diese sichere Übernahme noch nicht, fordert die App zum Serverupdate auf. Danach kannst du die Übernahme fortsetzen. Bereits angelegte Karten bleiben erhalten. Normale Karten kannst du weiterhin direkt auf dem Board anlegen.

Den Knopf auf dem Board sehen Owner und Admins, die im Projekt Karten anlegen dürfen. Das Fenster sagt bei jedem Teil, was davon nicht geht.

| Teil | Wer ihn übernehmen kann |
| --- | --- |
| Karten | wer im Projekt Pläne annehmen und Agenten starten darf |
| Regeln | der Team-Owner, sie gelten für alle |
| Erklärungen in den Spalten | wer im Projekt Pläne annehmen und Aufgaben verwalten darf |
| Skills | wahlweise **Für alle im Projekt** oder **Nur für mich** |

Arbeitsordner, Tests und Roblox Studio stellt jedes Mitglied für seinen Computer selbst ein. Im Startpaket eines Cloud-Projekts fehlen sie deshalb.

## Grenzen

- Die Vorschläge sind feste Texte in fünf Sprachen. Kein Agent schreibt sie, und sie verbrauchen kein Kontingent.
- Der eigene Arbeitsordner braucht ein Git-Repository mit mindestens einem Commit. Branchloom richtet Git nicht für dich ein.
- Roblox Studio muss offen sein, damit du dein Spiel wählen kannst. Mehr dazu steht unter [Roblox Studio](ROBLOX_STUDIO.md).
- Programme installiert das Startpaket nicht.
- Geprüft ist der Ablauf unter Linux mit nachgebautem GitHub, Teamserver auf demselben Computer und nachgebautem Roblox Studio. Windows und das echte Studio sind noch nicht geprüft.
