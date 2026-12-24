# Befehlsterminal

Du öffnest das Terminal über den Knopf **Projekt-Terminal** oben rechts. Läuft im gewählten Projekt eines, trägt der Knopf einen Punkt und heißt „Projekt-Terminal, läuft“.

Im Bereich **Projekt-Terminal** wählst du **Windows PowerShell** oder **Eingabeaufforderung (cmd)**, den **Arbeitsordner** und klickst **Terminal starten**. Welche Shell zuerst ausgewählt ist, legst du unter [Einstellungen → Terminal](SETTINGS.md#terminal) fest, dort auch Schrift und Farben. Standard ist der Projektordner. Bereits gespeicherte Karten-Worktrees stehen ebenfalls zur Auswahl; die App prüft Karte, Git-Repository, Branch und tatsächlichen Worktree-Pfad beim Start erneut. Ein fehlender oder veränderter Worktree wird nicht still neu angelegt. Ein laufender Agent auf derselben Karte sperrt den Start im Worktree. Der ausgewählte Pfad wird mit dem Terminalverlauf gespeichert und angezeigt.

Du gibst Befehle im interaktiven Terminal ein; die App führt beim Öffnen des Bereichs keinen Befehl aus. **Stoppen** beendet die laufende Shell. Pro Projekt kann höchstens ein Befehlsterminal gleichzeitig laufen. Während eine Projektwarteschlange läuft, musst du diese zuerst pausieren.

Ein laufendes Terminal bleibt erhalten, wenn du die Ansicht oder das Projekt wechselst. Beim Zurückkehren siehst du auch die Ausgabe aus der Zwischenzeit. Alte Abfragen aus dieser Ausgabe beantwortet das Terminal nicht noch einmal, damit nichts in die laufende Shell getippt wird.

Tab gehört in einem laufenden Terminal der Shell. Mit **F6** (änderbar unter [Tastenkürzel](SHORTCUTS.md)) verlässt du es und landest auf dem Bedienelement direkt davor, meist **Stoppen**. Programme im Terminal erhalten diese Taste deshalb nicht. In einem beendeten Terminal führt Tab wie gewohnt weiter. Hast du eine Taste zum [Diktieren](VOICE.md#im-terminal) festgelegt, gehört auch sie Branchloom. Diktierter Text kommt erst nach deiner Bestätigung an und nie mit Enter.

Die letzten 30 Terminals sind im Bereich auswählbar. Ihre Ausgabe wird im lokalen App-Datenordner in SQLite auf die letzten 100.000 Zeichen begrenzt. Ein App-Neustart markiert einen damals laufenden Terminalprozess als fehlgeschlagen und startet ihn nicht erneut. Für einen neuen Prozess musst du erneut **Terminal starten** wählen.

Die Shell läuft mit deinen Windows-Rechten. Sie kann daher Dateien ändern und Programme oder Netzverbindungen starten. PowerShell wird ohne Profil und mit einer festen Argumentliste geöffnet; Projektpfade werden als Arbeitsverzeichnis übergeben und nicht in eine Shell-Zeile eingesetzt. Terminalausgabe kann vertrauliche Daten enthalten und gehört nicht in öffentliche Git-Commits.

Dies ist eine lokale Windows-Stufe: keine SSH-/WSL-Sitzungen, keine automatische Wiederaufnahme eines Shell-Prozesses und keine gemeinsame Zusammenführung mit Agentenverläufen. Die History speichert Ausgabe und Status, aber keinen vollständigen Satz eingegebener Befehle als getrennte Datensätze.

## Terminal in einem Teamprojekt

Ein Teamprojekt nutzt deine lokale Arbeitskopie. Vor dem Start bestätigst du den Ordner. Du brauchst die Freigabe „Agenten starten“. Auf einem Gerät kann nur ein Teamterminal laufen. Öffnest du das Terminal in einem anderen Teamprojekt, nennt die Seite das Projekt mit der laufenden Sitzung und bietet **Zum Projekt** und **Stoppen** an.

Die Sitzung läuft beim Wechsel der Ansicht oder des Projekts weiter. Sie endet mit **Stoppen**, beim Neuladen des Fensters, beim Schließen der App und in diesen Fällen:

- **Sofort**, wenn du dich abmeldest, das Konto wechselst oder deine Anmeldung für dieses Team abläuft oder ersetzt wird. Eine neue Rolle oder ein neuer Name beendet sie nicht.
- **Nach etwa drei Sekunden**, wenn dir jemand die Freigabe „Agenten starten“ entzieht oder dich aus dem Projekt oder dem Team entfernt. So oft fragt die App den Server.
- **Nach spätestens zehn Sekunden**, wenn der Server nicht mehr antwortet.

Branchloom beendet dabei die Shell und löscht die Ausgabe aus dem Fenster. Ein anderes Konto sieht sie auch dann nicht, wenn es dasselbe Projekt öffnet. Den Grund zeigt die Seite einmal beim nächsten Öffnen. Die Ausgabe bleibt nur im Arbeitsspeicher, begrenzt auf die letzten 100.000 Zeichen. Branchloom speichert sie nicht und teilt sie nicht im Team.
