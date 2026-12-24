# Boardgröße

**Einstellungen › Board** oder im Board **Weitere Aktionen › Boardgröße**. Alles gilt nur auf diesem Gerät, dort für alle Boards, und bleibt nach einem Neustart. Die gemeinsamen Spalten ändern sich nie: Zwei Personen können dasselbe Teamboard verschieden breit sehen. Nach einem Update sieht das Board aus wie vorher, bis jemand etwas ändert.

## Spaltenbreite

- Vier Breiten für alle Spalten: schmal, normal, breit und sehr breit.
- Eine einzelne Spalte ändert man am rechten Rand ihres Kopfes. Ziehen, oder mit der Tastatur ← und →. Doppelklick oder Entf stellt die gemeinsame Breite wieder her, Esc bricht das Ziehen ab.
- Die Einstellungen nennen, wie viele Spalten eine eigene Breite haben, und setzen sie gemeinsam zurück. **Alles zurücksetzen** stellt den Anfangszustand her.
- Auf kleinen Fenstern bis 600 Pixel ist eine Spalte nie breiter als das Fenster. Dort gibt es keinen Rand zum Ziehen.

Gespeichert werden höchstens 300 eigene Breiten. Danach entfällt die älteste.

## Leere Spalten schmal zeigen

Anfangs aus. Eine Spalte ist leer, wenn wirklich keine Karte darin liegt. Blendet nur eine Suche oder ein Filter die Karten aus, bleibt sie breit. Zeigt ein Teamboard nur einen Teil der Karten, wird keine Spalte schmal, weil Branchloom nicht weiß, ob sie leer ist.

Ein Klick öffnet die Spalte mit allen Knöpfen. **Wieder schmal zeigen** schließt sie. Beim Ziehen einer Karte öffnet sich die Spalte unter dem Zeiger und bleibt offen, bis die Karte abgelegt ist. Auf einem ganz leeren Board bleibt die erste Spalte offen.

## Leisten und Kartentext

| Schalter | Ohne ihn |
| --- | --- |
| Laufende Agenten neben der Kartenzahl. Sie stehen im Kopf des Boards, deshalb bleibt das Board an seinem Platz, wenn ein Lauf beginnt oder endet. Bei wenig Platz bleibt nur die Zahl. | Ein Knopf oben rechts nennt laufende Agenten und offene Entscheidungen. Sein Menü öffnet jeden Lauf, dort lässt er sich stoppen, und die Entscheidungen. |
| Agentenläufe unter dem Board | Derselbe Knopf holt sie für diesen Besuch zurück. Gilt für lokale Boards, im Teamboard ist es schon ein schmaler Griff. |
| Kurzbeschreibung auf den Karten | Die ganze Beschreibung steht in der geöffneten Karte. |

## Geöffnete Karte und Terminal

Die linke Kante einer geöffneten Karte lässt sich ziehen, im lokalen Board und im Teamboard. Neben der Karte bleibt immer ein Streifen des Boards frei. Unter dem Projekt- und dem Teamterminal ändert ein Griff die Höhe. Beides geht auch mit den Pfeiltasten. Doppelklick oder Entf stellt die übliche Größe wieder her, **Alles zurücksetzen** ebenfalls.

## Fenster

Branchloom öffnet das Fenster dort, wo es zuletzt stand, mit derselben Größe und auch wieder maximiert. Fehlt der Bildschirm inzwischen oder wäre die Titelleiste nicht erreichbar, erscheint das Fenster in der Mitte des Hauptbildschirms. Das gilt auch, wenn ein Bildschirm bei laufender App getrennt wird. Das Fenster der statischen Projektvorschau merkt sich seinen eigenen Platz.

## Für die Entwicklung

- `src/renderer/board-size.ts` hält die Auswahl (`localStorage`, `branchloom:board-size`). Die gemeinsame Breite steht als `--column-width` am Wurzelelement, eine eigene an der Spalte.
- `ColumnFrame` ist in beiden Boards der äußere Rahmen einer Spalte. `BoardStatusLine` zeigt die laufenden Agenten in der Zeile der Kartenzahl und darf dort keine Höhe dazugeben, `BoardStatusMenu` ersetzt ausgeblendete Angaben.
- `SizeHandle` ist der gemeinsame Griff für Spalte, Karte und Terminal. Die Größe der beiden letzten steht als `--card-panel-width` und `--terminal-height` am Wurzelelement.
- `src/main/window-place.ts` merkt sich mehrere Fenster unter eigenen Namen in `window-places.json`. Testläufe mit `--studio-smoke` merken sich nichts.
