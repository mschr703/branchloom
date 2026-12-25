# Was ist neu

Nach einem Update zeigt Branchloom einmal ein Fenster mit höchstens fünf Neuerungen, je ein Bild und ein kurzer Text. Die Version steht links oben neben dem Namen. Ein Klick darauf öffnet das Fenster wieder, ebenso **Einstellungen > Info > Was ist neu**.

Text und Bilder sind Teil der App. Beim Öffnen fragt Branchloom keinen Agenten und lädt nichts, es kostet also keine Tokens.

## Wann es von selbst aufgeht

| Lage | Fenster |
| --- | --- |
| Erster Start nach dem Update | geht auf |
| Geschlossen | kommt nicht wieder |
| App beendet, ohne es zu schließen | geht beim nächsten Start noch einmal auf |
| Neues Profil, noch nie benutzt | bleibt zu |
| Kleines Update ohne eigene Neuerungen | bleibt zu |
| Neuerungen für eine Version, die noch kommt | bleibt zu, bis `package.json` diese Version nennt |

Jedes Profil merkt sich die zuletzt gezeigte Version in seiner Datenbank unter `release_news_seen`.

## Für eine neue Version schreiben

1. In `src/renderer/whats-new/notes.ts` `version` auf die Version des Releases setzen und die alten Punkte durch die neuen ersetzen. Es bleiben nur die Neuerungen der letzten Version in der App.
2. Höchstens fünf Punkte, das Wichtigste zuerst. Titel bis 45 Zeichen, Text bis 190 Zeichen, in allen fünf Sprachen. Schreib, was man damit tun kann, und nenne Knöpfe so, wie sie in der jeweiligen Sprache heißen. Was erst später geht, gehört nicht hinein.
3. Je Punkt vier Bilder nach `src/renderer/whats-new/pictures/` legen: `<id>-de-light.webp`, `<id>-de-dark.webp`, `<id>-en-light.webp` und `<id>-en-dark.webp`. Die anderen Sprachen zeigen die englischen. Bilder früherer Punkte löschen.
4. `npx vitest run tests/renderer/whats-new-notes.test.ts` prüft Anzahl, Länge, Sprachen und Bilder.

Bringt eine Version nichts, was man sehen muss, bleibt die Datei, wie sie ist.

## Bilder

Echte Aufnahmen der App, 1320 × 825 Pixel, WebP, unter 80 KB. Ein Ausschnitt, auf dem man die Neuerung sofort erkennt, ist besser als das ganze Fenster.

Die Bilder sind öffentlich. Darauf gehören nur erfundene Projekte, Namen und Texte aus einem eigenen, leeren Profil (`BRANCHLOOM_DEV_USER_DATA`). Keine echten Projekte, keine Konten, keine Pfade und nichts, was an ein echtes Projekt erinnert.
