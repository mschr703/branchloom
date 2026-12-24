# Ergebnisse

**Ergebnisse** in der Seitenleiste zeigt, was Agenten in diesem Projekt fertiggestellt haben und was damit noch zu tun ist. Die Seite hat vier Reiter: **Karten**, **Projektstand**, **Agenten** und **Prüfungen**. **3D-Modelle** kommt dazu, wenn das Projekt Modelle hat oder die Erweiterung für 3D eingeschaltet ist.

## Karten

Links steht jede Karte mit ihrem letzten beendeten Lauf, der neueste oben. Rechts stehen die Einzelheiten zur gewählten Karte. In einem schmalen Fenster öffnet ein Klick die Einzelheiten, **Alle Ergebnisse** führt zurück. Mit den Pfeiltasten geht es durch die Liste.

Der Zustand folgt nur aus gespeicherten Belegen:

| Zustand | Beleg |
| --- | --- |
| Zu prüfen | Der Lauf ist fertig und hat Dateien geändert, die noch nicht übernommen sind |
| Zur Übernahme vorgemerkt, Bereit zur Übernahme, Übernahme blockiert, Wird übernommen | Eintrag in der [Integrationswarteschlange](INTEGRATION_QUEUE.md) |
| Prüfung mit Fehlern | Der letzte Prüfbericht zu diesem Lauf nennt Fehler |
| Fehlgeschlagen, Gestoppt | Ende des Laufs |
| Im Projekt | Git bestätigt die Übernahme |
| Im Projektordner | Der Lauf hat direkt im Projektordner gearbeitet, es gibt nichts zu übernehmen |
| Karte erledigt, Nichts geändert, Beendet | Der Lauf ist zu Ende, und es liegt nichts zur Prüfung bereit |

Darüber lassen sich **Zu prüfen**, **Nicht fertig** und **Erledigt** einzeln zeigen.

Die Einzelheiten zeigen den Abschlussbericht des Agenten, die Commits aus dem Lauf, geänderte Dateien und Zeilen, die Zahl der Befehle und Prüfungen. Kosten stehen dabei als **vom Programm gemeldet** oder **geschätzt nach Listenpreis**, siehe [Verlauf und Nutzung](ACTIVITY.md). Der Bericht ist die Aussage des Agenten und kein Prüfbeleg. Fehlt ein Wert, bleibt er weg. Ohne gespeicherten Bericht steht das da.

Berichte gibt es bei automatischen Läufen mit Codex und Claude Code. Von Claude Code speichert Branchloom sie erst seit dieser Fassung, ältere Läufe haben keinen.

## Änderung ansehen

Solange die Karte ihren eigenen Ordner hat und noch nicht übernommen ist, zeigt **Änderung ansehen** den gewohnten [Vergleich mit Kommentaren](DIFF_REVIEW.md). Nach der Übernahme oder ohne diesen Ordner liest Branchloom die Commits zwischen Start und Ende des Laufs aus dem Git-Verlauf. Dieser Vergleich ist nur zum Lesen. War im selben Ordner auch andere Arbeit oder blieben Dateien ohne Commit, steht das darüber. Findet Git die Commits nicht mehr, gibt es keinen Vergleich.

## Übernehmen

**Übernehmen** erscheint bei einer Karte mit eigenem Ordner auf diesem Gerät, deren Änderung noch nicht im Projekt ist. Das gilt auch im selbst gehosteten Teamprojekt. Ein Commit ist dafür nicht nötig: Hat der Agent keinen gemacht, [macht ihn Branchloom](INTEGRATION_QUEUE.md#arbeit-ohne-commit) auf dem Branch der Karte.

1. Die ganze Änderung wird gezeigt, und Git prüft den Stand sofort. Ausgeblendete Dateien müssen vorher geladen sein.
2. Kam im Projekt seitdem Neues dazu, führt Branchloom beide Stände [in einem eigenen Ordner](G02_DIVERGENT_INTEGRATION.md) zusammen und zeigt das gemeinsame Ergebnis.
3. Verlangt das Projekt einen Test, läuft er jetzt. Ohne bestandenen Test geht es nicht weiter.
4. **Geprüft, jetzt übernehmen** nennt den Zielbranch und führt die Übernahme aus.

Es ist dieselbe Leiste mit denselben Regeln wie [an der Karte](INTEGRATION_QUEUE.md). Bei einem Konflikt legt **Vom Agenten lösen lassen** den Auftrag als Entwurf auf die Karte und öffnet sie, auch im selbst gehosteten Teamprojekt. **Abbrechen** nimmt die Karte wieder aus der Reihe. Mehrere fertige Karten kannst du nacheinander übernehmen, ohne auf eine hängende zu warten.

**Änderung wünschen** öffnet den Chat des Laufs neben der Seite. Von selbst öffnet sich der Chat nicht.

## Projektstand, Agenten und Prüfungen

- **Projektstand** zeigt den aktuellen Commit und, wenn es eine gibt, die statische Vorschau dazu.
- **Agenten** zeigt, wer gerade arbeitet und was zuletzt gemeldet wurde.
- **Prüfungen** zeigt gespeicherte Aufnahmen aus der Browser-QA, Übernahmen der letzten sieben Tage aus Git und laufende Vorschauen einzelner Karten.

## Im Teamprojekt

Die Liste zeigt Karten, die das Mitglied sehen darf, mit den gemeldeten Läufen aller Mitglieder. Berichte, Commits und Vergleiche aus Läufen anderer bleiben auf deren Gerät. Ein eingereichtes Ergebnis eines Mitglieds übernimmt der Gastgeber unter **Entscheidungen → Eingegangene Ergebnisse**.
