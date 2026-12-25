# Tastenkürzel

**Einstellungen › Tastenkürzel** zeigt alle Kürzel in einer Liste. Das Suchfeld findet Aktionen und Tasten, etwa „Karte“ oder „Strg K“. Alle Änderungen gelten nur auf diesem Gerät, für alle Projekte, und bleiben nach einem Neustart erhalten.

## Kürzel ändern

1. **Ändern** öffnet die Zeile, **Aufnehmen** wartet auf die Tasten. Während der Aufnahme löst Branchloom nichts anderes aus. Esc oder ein Klick daneben bricht ab, Tab führt weiter zum nächsten Bedienelement.
2. Vor dem Speichern prüft Branchloom die Kombination. Ist sie belegt oder ungeeignet, ändert sich nichts. Du siehst, wer sie benutzt, und bekommst bis zu zwei freie Vorschläge.
3. Jede Aktion kann ein Kürzel und eine Alternative haben. **Entfernen** nimmt sie weg, **Standard wiederherstellen** holt den Anfangswert zurück. Liegt der Anfangswert inzwischen auf einer anderen Aktion, bleibt alles, wie es ist, und Branchloom nennt sie.
4. **Alle zurücksetzen** lässt sich direkt danach rückgängig machen.

## Bereiche

Dieselbe Taste darf in Bereichen, die nie gleichzeitig zuhören, Verschiedenes tun.

| Bereich | Anfangs belegt | Erlaubt |
| --- | --- | --- |
| Überall | Projektsuche mit Strg+K, Bild in der [Feedback-Runde](FEEDBACK_ROUND.md) mit F4 | Mit Strg oder Alt, oder eine F-Taste |
| Auf dem Board | Karte verschieben mit M | Auch einzelne Buchstaben, aber nicht Enter, Leertaste und Pfeile |
| Beim Schreiben | Senden mit Strg+Enter | Mit Strg oder Alt, oder eine F-Taste. Zum Diktieren auch die mittlere Maustaste und die beiden seitlichen. |
| Im Terminal | Terminal verlassen mit F6 | F-Tasten oder Strg mit Umschalt. Alles andere gehört dem laufenden Programm. |
| Ansichten öffnen | Nichts | Wie „Überall“ |
| Auf dem Whiteboard | Notiz mit N, Text mit T, Spalte mit C, Liste mit K, Linie mit L, Verbinden mit V, Einpassen mit F, alle auswählen mit Strg+A, Rückgängig mit Strg+Z, Wiederholen mit Strg+Umschalt+Z oder Strg+Y, Übersicht mit ? | Auch einzelne Buchstaben, aber nicht Enter, Leertaste, Pfeile und Entf |

- Kürzel aus „Überall“ wirken auch beim Schreiben, aber nie in einem Terminal. In der Webvorschau erkennt Branchloom nur das Kürzel der Projektsuche, alle anderen Tasten bekommt die Webseite.
- Solange eine Eingabehilfe Zeichen zusammensetzt, etwa für Chinesisch oder Japanisch, löst kein Kürzel etwas aus. Zum Aufnehmen muss die direkte Eingabe aktiv sein.
- Auf kyrillischen Tastaturen zählt der Platz der Taste, auf lateinischen der aufgedruckte Buchstabe. AltGr und Strg mit Alt sind ausgeschlossen, weil Windows beides nicht unterscheidet.
- Auf dem Whiteboard gelten die Tasten, solange du auf der Fläche arbeitest, nie beim Schreiben in einer Box oder im Chat. Knöpfe und Hinweise nennen immer die Taste, die gerade gilt.
- Tasten von Windows, vom Fenstermenü und von der Textbearbeitung sind gesperrt, zum Beispiel Strg+C, Strg+Z, Strg+R und Alt+F4.
- **Diktieren** wirkt, solange du die Taste gedrückt hältst, und ist anfangs nicht belegt. Es wirkt als einziges Kürzel vom Schreiben auch in einem laufenden Terminal, das Programm darin bekommt die Taste dann nicht. Mehr dazu unter [Lokale Spracheingabe](VOICE.md#mit-gehaltener-taste-diktieren).
- Die Taste für ein **Bild in der Feedback-Runde** gilt am ganzen Computer, auch in anderen Programmen, aber nur während eine Runde läuft.
- Das Terminal behält immer mindestens ein Kürzel zum Verlassen. Sonst käme man mit der Tastatur nicht mehr heraus.

## Noch nicht einstellbar

- Strg+K zum Verknüpfen in einer Notiz ist fest. Es steht in der Liste und zählt bei der Konfliktprüfung mit. In seinem eigenen Textfeld gewinnt es gegen die Projektsuche.
- Auf dem Whiteboard beendet Esc immer Auswahl und Verbinden. Strg+V fügt dort immer ein Bild ein.
