# Projektpaket sichern und importieren

**Projekt sichern** schreibt das aktive Projekt in eine neue JSON-Datei. Die App überschreibt keine vorhandene Datei. Das Paket enthält Spalten und ihre Farben, Karten mit Beschreibungen, Prioritäten, Labels, Archivstatus und Abnahmekriterien, Memory-Notizen sowie die lokale Workflow-Planung.

Die Datei ist **unverschlüsselt**. Prüfe vor dem Weitergeben auch Freitext in Karten, Kriterien, Notizen und Schrittaufträgen. Inhalte, die du dort selbst eingetragen hast, können persönliche Daten oder Zugangsdaten enthalten.

## Als neues Projekt übernehmen

1. Wähle unter **Projektaktionen** den Eintrag **Branchloom-Paket (.json) importieren** und die gespeicherte Datei. Die Vorschau zeigt die Anzahl der Spalten, Karten, Notizen und Workflows. Bei Version 3 stehen dort auch die Vorlagen und Kartenverbindungen.
2. Gib einen neuen Namen und einen bereits vorhandenen Codeordner an. Die App weist Ordner zurück, die bereits registriert sind. Der Import verändert weder den Ordnerinhalt noch ein bestehendes Projekt.
3. Prüfe unter **Workflows** die Reihenfolge der Karten und die Schrittaufträge. Ergänze fehlende Spalten, wähle für Agentenschritte ein lokales Profil oder stelle sie bewusst auf manuell um. Prüfe auch die gewünschte Arbeitskopie und speichere die Vorlage.
4. Prüfe die vorgeschlagenen Karten. Für bereits verbundene Karten bestätigst du zusätzlich die Übernahme der bestehenden Reihenfolge. Die Übernahme erstellt Entwürfe. Du entscheidest separat, wann du startest.

## Welche Verbindungen bleiben erhalten?

Version 3 speichert Vorlagen mit ihren Spalten, Rollen, Aufträgen, Verzweigungen und gemeinsamen Folgeschritten. Auch eine bereits übernommene Route bleibt als bearbeitbare Vorlage erhalten, wenn ihre ursprüngliche Vorlage inzwischen geändert oder gelöscht wurde. Aufgelöste Abläufe werden ausgelassen. Einzelne Workflows ohne Mehrkartenplan erscheinen als manuelle Entwürfe mit Freigabe vor jedem Schritt.

Offene Vorgängerbedingungen sowie direkte Kartenverbindungen werden im neuen Projekt als normale Kartenverbindungen angelegt. Das gilt auch für Startbedingungen aus einer Kartenteilung oder vom Whiteboard. Die Teilungshistorie und die Zeichnung bleiben im ursprünglichen Projekt. Für die abhängigen Karten brauchst du einen neuen Nachweis. Alte Freigaben, laufende Aufträge und Ergebnisse werden nicht übertragen.

Alle importierten Objekte erhalten neue IDs. Archivierte Karten bleiben archiviert. Referenzkarten kommen als normale Karten an und müssen dort bei Bedarf neu umgestellt werden. Abnahmekriterien behalten ihre Reihenfolge und beginnen ohne Prüfverweise. Spalten erhalten keine Agenten- oder Modellzuordnung. Autostart und Warteschlange bleiben aus.

## Vom lokalen Projekt ins Team

Mit **In Cloud-Projekt umwandeln** überträgst du die noch benötigten Vorgänger als Startbedingungen zwischen Karten. Die Vorschau zeigt dir die Reihenfolge. Im Team braucht die Folgekarte einen neuen Nachweis. Beende eine laufende Arbeitsrunde vor der Übernahme.

**Gespeicherte Vorlagen bleiben standardmäßig privat.** Wenn der Server die Übernahme unterstützt, kannst du einzelne Vorlagen vor dem Teilen öffnen. Prüfe den Namen, die Aufgaben mit Beschreibungen und Abhängigkeiten sowie jeden Schritt mit Spalte, Rolle und vollständiger Anweisung. Wähle **Vorlage mitnehmen** oder **Privat behalten**. Bis zur endgültigen Bestätigung kannst du die Auswahl ändern. Prüfe die Texte auch selbst auf vertrauliche Angaben. Die automatische Prüfung erkennt nur bekannte Muster.

Ausgewählte Vorlagen werden im selben Auftrag als Team-Entwürfe gespeichert. Rollen erfordern eine neue Freigabe. Profile, Arbeitskopien, Kartenbindungen, Ausführungsrechte und alte Ergebnisse bleiben lokal. Die Übernahme startet keinen Agenten. Eine fehlende Spalte oder ein Agentenschritt ohne übertragbare Rolle erfordert zuerst eine Korrektur der lokalen Vorlage. Für die Teamübernahme gelten höchstens 100 Vorlagen, 192 KiB pro Vorlage und 2 MiB für den gesamten Auftrag.

Bei Verbindungsfehlern prüft Branchloom die Bestätigung einschließlich der Vorlagenanzahl. Eine bestätigte Übernahme wird nicht erneut gesendet. Prüfe bei abweichender Reihenfolge die Verbindungen im Team vor dem ersten Start. Wenn ein unbestätigter Auftrag inzwischen von deiner lokalen Auswahl abweicht oder der Server Vorlagen nicht mehr unterstützt, stoppe zuerst die offene Übernahme.

## Grenzen

- Version 1 und 2 sind weiterhin lesbar. Beide enthalten keine Workflow-Vorlagen oder Kartenverbindungen. Prüfe die Reihenfolge und stelle fehlende Verbindungen vor dem Start wieder her. Version 1 enthält auch keine Abnahmekriterien.
- Ältere App-Versionen können Version 3 nicht lesen. Unbekannte Versionen, fehlende Kartenverweise, zyklische Abhängigkeiten, mehr als acht Vorgänger pro Karte und Dateien über 8 MiB werden abgewiesen.
- Für eine vollständige Sicherung brauchst du zusätzlich den Branchloom-Datenordner und deine Projektdateien. Das Paket enthält keine gespeicherten Zugangsdaten, lokalen Profile, Geräteeinstellungen, Sitzungsprotokolle, Browserdaten, Trello-Importhistorie, Git-Worktrees, Anhänge, QA-Berichte oder Review-Kommentare. Der absolute Projektpfad und die Dateien im Codeordner werden nicht übernommen.
