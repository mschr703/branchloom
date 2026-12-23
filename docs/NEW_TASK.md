# Neue Aufgabe

**Neue Karte** oben rechts öffnet im eigenen Board und im Team-Board dasselbe Fenster. Das Projekt steht fest, die Spalte ist die gefilterte oder die erste passende. Auf einer Spalte im eigenen Board gibt es weiterhin die schnelle Zeile nur für den Titel. **Mehr angeben** nimmt Titel und Spalte in das Fenster mit.

- **Titel** ist die einzige Pflichtangabe.
- **Beschreibung** hat eine **Vorschau**. Überschriften, Listen, Aufgabenkästchen, Zitate, Code und Fettes werden gestaltet, alles andere bleibt Text. Links werden nicht geöffnet und HTML wird nicht ausgeführt. Die Karte zeigt die Beschreibung genauso.
- **Priorität** und im eigenen Board auch **Labels** werden zusammen mit der Karte gespeichert.
- **Ausführung** ist zugeklappt. Eine reine Planungskarte braucht weder Repository noch eingerichteten Agenten. Anlegen startet keinen Agenten.

Escape oder das Kreuz schließt nur das Fenster. Der Entwurf bleibt je Projekt erhalten, bis die Aufgabe angelegt, der Entwurf verworfen oder die App beendet wird. **Strg+Enter** legt an, oder das Kürzel, das unter **Einstellungen › Tastenkürzel** zum Senden gewählt ist.

## Dateien

Im eigenen Board lassen sich Dateien auswählen, in das Fenster ziehen oder als Bild aus der Zwischenablage einfügen, höchstens 20 je Karte. Es sind [Verknüpfungen auf diesem Gerät](ATTACHMENTS.md), das Fenster sagt das vor dem Anlegen. Ausgewählte Dateien bleiben, wo sie sind. Nur ein eingefügtes Bild hat noch keine Datei und wird deshalb unter `card-images` im Datenordner der App gespeichert (PNG, JPEG, GIF oder WebP bis 10 MB). Es wird gelöscht, wenn keine Karte mehr darauf verweist.

An Teamaufgaben lassen sich noch keine Dateien anhängen. Wer dort eine Datei ablegt, bekommt das gesagt, und es wird nichts übertragen.

## Im Team

Anlegen dürfen weiterhin nur Owner und Projekt-Admins. Titel und Priorität sieht das ganze Projektteam. Die Beschreibung lesen nur Mitglieder, die im Projekt Agenten starten dürfen, und nur wer sie lesen darf, kann sie beim Anlegen schreiben. Text, der wie ein Zugang aussieht, wird schon auf dem eigenen Gerät abgelehnt.

Antwortet der Teamserver nicht, bleibt die Anlage samt Beschreibung und Priorität verschlüsselt auf dem Gerät vorgemerkt. **Anlage prüfen** legt sie nicht doppelt an. Lehnt der Server ab, stehen alle Eingaben wieder im Fenster. Ein älterer Teamserver nimmt nur Titel und Spalte an, das Fenster zeigt dann auch nur diese Felder.

`POST /v1/projects/:projectId/cards` nimmt dafür `details` mit `description` und `priority` an, höchstens 96 KB je Anfrage. Das Board meldet `supportsCardDetails`.
