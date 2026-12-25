# Aktivität und Agentenverläufe

Die Seite **Aktivität** zeigt den lokalen Stand des geöffneten Projekts: gespeicherte Agentenläufe, Workflows und Karten ohne Lauf. Art, Status und Suchbegriff filtern die Liste. **Zur Karte** und **Zum Workflow** öffnen die jeweilige Stelle.

Bei einem Agentenlauf öffnet **Verlauf ansehen** die gespeicherte Ausgabe dieser konkreten Sitzung, auch wenn die Karte inzwischen einen neueren Lauf hat. Der Dialog setzt den Tastaturfokus auf **Verlauf schließen**, hält Tab und Umschalt+Tab im Dialog und schließt mit Escape. Danach kehrt der Fokus zum Auslöser zurück; bei einem Quelllink aus einer anderen Ansicht zur Aktivitätssuche. Die Ansicht zeigt Beginn, Ende, Dauer, Status und Exit-Code. Terminal-Steuerzeichen werden für die Lesbarkeit entfernt. **Als Text speichern** lädt genau diesen Verlauf nach einem Klick als `.txt`-Datei herunter.

Bei einem automatischen Lauf mit Codex oder Claude Code zeigt der lesbare Verlauf beobachtete Befehle, Dateiänderungen, MCP-Aufrufe, Websuchen und Agentenkoordination mit Start oder Ergebnis. Fehlgeschlagene Dateiänderungen werden ausdrücklich als fehlgeschlagen angezeigt. Tool-Argumente und Ergebnisse erscheinen nicht als rohe JSON-Blöcke; die vollständige lokale Codex-Rohspur bleibt für die Diagnose getrennt gespeichert, bei Claude Code wird keine angelegt. Die Anzeige ist ein Ereignisprotokoll, kein Einblick in private Modellgedanken und kein Nachweis, dass eine externe Aktion erfolgreich war, wenn nur ihr Start vorliegt. Interaktive Sitzungen und andere CLI-Adapter behalten ihre jeweilige Terminalausgabe.

Ein beendeter Lauf lässt sich mit **In Memory speichern** ausdrücklich als lokale Notiz übernehmen. Die Notiz enthält Karte, Agent, Sitzungs-ID, Status, Zeiten und lesbare Ausgabe; sie öffnet sich anschließend in Memory. **Quellverlauf öffnen** führt von dieser Notiz zurück zum gespeicherten Lauf, sofern er im Projekt noch vorhanden ist. Ein zweiter Speichern-Klick öffnet die bereits vorhandene Notiz, sofern sie noch die Sitzungs-ID enthält. Bei sehr langen Ausgaben übernimmt die Notiz nur den letzten Teil und nennt die Kürzung; **Als Text speichern** bleibt für den ganzen gespeicherten Verlauf verfügbar. Laufende Sitzungen lassen sich erst nach ihrem Ende übernehmen. Es erfolgt keine automatische Übernahme und kein Modellaufruf.

Mit **Strg/⌘+K** durchsucht ein Suchbegriff ab zwei Zeichen auch die gespeicherten Ausgaben beendeter Agentenläufe im aktuellen Projekt. Die Treffer zeigen einen kurzen Auszug und öffnen die exakte Sitzung in **Aktivität**, selbst wenn sie älter als die 200 im normalen Snapshot angezeigten Läufe ist. Die Suche nutzt einen Volltextindex in derselben lokalen SQLite-Datei; sie schreibt keine Transkripte ins Projekt-Repository und startet keinen Agenten. Sie ist eine Stichwortsuche, keine semantische Suche oder automatische Memory-Notiz. Laufende Sitzungen werden erst nach ihrem Ende indiziert; pro Lauf bleiben weiterhin nur die letzten 200.000 Zeichen gespeichert.

Die Aktivitätsliste lädt derzeit höchstens die jüngsten 200 Sitzungen pro Projekt. Pro Sitzung bleiben die letzten 200.000 Zeichen Ausgabe erhalten. Der Export erfolgt bewusst durch den Nutzer und wird nicht automatisch ins Projekt-Repository geschrieben.

## Nutzung

**Nutzung** ist ein eigener Reiter neben **Übersicht**, **Aktivität** und **Meilensteine**. Er liest die lokalen Sitzungsmetadaten unabhängig von der 200er-Grenze oben. Oben wählst du **Dieses Projekt** oder **Alle Projekte** auf diesem Gerät und den Zeitraum: **Heute**, **7 Tage**, **30 Tage** oder **12 Wochen**. Lässt sich bei **Alle Projekte** ein Projekt nicht lesen, zeigt die Ansicht keine Teilsumme, sondern bietet einen neuen Versuch an.

Fünf Kacheln zeigen **Token**, **Listenpreis**, **Token pro Stunde**, **Läufe** und **Laufzeit**, jeweils mit einem kleinen Verlauf, der Änderung zum gleich langen Zeitraum davor und der Zahl der Läufe, die dahinterstehen. Verglichen wird bis zur gleichen Uhrzeit, damit ein Vormittag nicht gegen einen ganzen Tag steht. Ohne Messwert im Zeitraum davor steht dort nichts.

Eine Kachel bestimmt, was Verlauf und Aufschlüsselung darunter zeigen. Der Verlauf hat Balken je Stunde, Tag oder Woche. Jeder Lauf zählt zu dem Balken, in dem er gestartet ist. Ein Klick auf einen Balken filtert alles darunter, **Ganzen Zeitraum zeigen** hebt die Auswahl auf. Mit den Pfeiltasten, Pos1 und Ende wechselst du zwischen Balken mit Läufen. Eine schraffierte Stelle bedeutet, dass Läufe keinen Messwert haben. Eine gemessene Null ist nicht schraffiert.

Die Aufschlüsselung teilt dieselben Läufe nach **Modell**, **Agent**, **Karte**, **Denkstufe** oder **Workflow** auf, bei **Alle Projekte** auch nach **Projekt**. Die vier größten Gruppen haben eine eigene Farbe, der Rest ist grau. Eine Gruppe behält ihre Farbe, auch wenn du filterst. Ein Klick auf den Namen zeigt nur diese Gruppe, der Pfeil daneben öffnet Karte, Workflow oder die Läufe des Agenten.

**Filter** öffnet Auswahlfelder für Anbieter, Agent, Modell, Denkstufe, Karte, Workflow und Ergebnis. Die Filter gelten zusammen. Ein Feld erscheint nur, wenn es im Zeitraum mehr als einen Wert gibt; in Klammern steht die Zahl der Läufe. Anbieter, Modell und Denkstufe stammen aus dem Agentenprofil beim Start. Steht dort nur ein Kurzname wie „opus“, zählt der volle Modellname, den Claude Code am Anfang des Laufs meldet. **Nicht angegeben** heißt, dass weder Profil noch Programm ein Modell genannt haben.

### Token und Listenpreis

Token melden `codex exec --json` und `claude -p` am Ende eines automatischen Laufs. Bei Claude Code sind Unteragenten enthalten. Ein offenes Terminal, andere Agenten und Claude-Profile mit einem eigenen `--output-format` melden nichts. Bricht ein Lauf ab, bevor das Programm seine Summe meldet, bleibt er ohne Messwert. **Token pro Stunde** teilt die gemessenen Token durch die Laufzeit derselben Läufe; unter einer Minute gibt es keinen Stundenwert.

Der **Listenpreis** ist eine Schätzung in US-Dollar und keine Rechnung. Mit einem Abo zahlst du nicht pro Lauf. Claude Code nennt am Ende selbst einen geschätzten Betrag, dieser gilt dann. Sonst rechnet Branchloom die gemessenen Token mit den öffentlichen API-Preisen um, die in `src/shared/model-prices.ts` mit Datum und Quelle stehen. Zuschläge für sehr lange Anfragen fehlen darin. Ohne Messwert, ohne vollen Modellnamen oder ohne hinterlegten Preis bleibt der Betrag **Nicht erfasst**.

### Was in den Läufen passiert ist

**Neue Eingabe**, **Aus Cache gelesen**, **Eingabe ohne Cache-Angabe** und **Ausgabe** ergeben zusammen die Token. **In Cache geschrieben** ist ein Teil der neuen Eingabe und zählt nicht zusätzlich.

**Befehle**, **Werkzeugaufrufe**, **Dateiänderungen** und **Unteragenten** zählen, was Codex oder Claude Code in einem automatischen Lauf meldet. Jeder Aufruf zählt einmal, auch wenn eine Wiederholung ankommt; fehlgeschlagene Aufrufe zählen mit. Eine Dateiänderung ist ein Änderungsschritt und keine Zahl geänderter Dateien. Ging ein Ereignis verloren, etwa wegen einer zu langen Ausgabezeile, steht dort „mindestens“. Zusammenfassungen des Gesprächs meldet kein Programm, deshalb fehlen sie.

**Geänderte Dateien** und **Geänderte Zeilen** vergleichen bei jedem Lauf den Commit beim Start mit dem Stand des Ordners am Ende: Commits, offene Änderungen und neue Dateien. Eine Datei, die mehrere Läufe geändert haben, zählt einmal. Ihre Zeilen stehen dagegen bei jedem dieser Läufe, deshalb ist die Summe nicht die Änderung am ganzen Projekt. Ein Lauf zählt nicht mit, wenn der Vergleich auch andere Arbeit enthält: offene Änderungen vor dem Start, einen Merge während des Laufs oder einen zweiten Lauf im selben Ordner. Der Vergleich sagt nicht, wer eine Zeile geschrieben hat. Bilder, andere Binärdateien und neue Dateien über 2 MB zählen nur als Datei. Läufe ohne Git-Commit beim Start haben keinen Vergleich. Gespeichert werden Zahlen und kurze Kennzeichen, keine zusätzlichen Dateinamen und kein Inhalt.

**Durchschnittlich aktiv** ist ein beendeter automatischer Lauf vom Start bis zum Ende, ohne die Zeit, in der eine Frage an dich offen war. **Durchschnittlich auf Antwort gewartet** ist diese Wartezeit. Mehrere Fragen zur selben Zeit zählen als eine; ohne Antwort endet sie mit dem Lauf. Läufe in einem offenen Terminal zählen nur mit ihrer Wartezeit, denn dort ist nicht belegt, wann der Agent gearbeitet hat. War der Computer während eines Laufs im Ruhezustand, steckt diese Zeit mit darin.

### Läufe

Die Tabelle zeigt Start, Aufgabe, Ergebnis, Laufzeit, Token, Listenpreis, Schritte und Zeilen. Ein Klick auf eine Spalte sortiert, ein zweiter dreht die Reihenfolge um; Läufe ohne Messwert stehen immer am Ende. Unter der Aufgabe stehen Agent, Modell, Denkstufe und Startweg: direkt, Workflow oder Warteschlange. Ältere Sitzungen ohne eindeutigen Beleg bleiben **Startweg ungeklärt**. Der Name der Aufgabe öffnet die gespeicherte Ausgabe genau dieses Laufs, das Symbol daneben die Karte. „mit anderen Änderungen“ markiert einen Git-Vergleich, der oben nicht mitzählt. Ein erfolgreicher Lauf benötigt den Exit-Code 0; ein fehlender Exit-Code bleibt ungeklärt.

Die Laufzeit ist die Summe der belegten Zeitintervalle; parallele Läufe zählen parallel. Fehlt ein Ende, bleibt die Dauer unbekannt, auch nach einem Absturz. Bei mehr als 10.000 Läufen zeigt die Ansicht nur die neuesten 10.000, kennzeichnet die Zahlen als Teilmenge und schraffiert die Balken, die dadurch fehlen.

### Manager und Hintergrund

Hier stehen einzelne Fragen an ein Modell, die zu keinem Agentenlauf gehören: Antworten des Managers, Planung, Ideenraum, Whiteboard, Design, Prüfungen und [Erklärungen zu Ergebnissen](RESULTS.md#erklär-mir-das). Sie sind in keiner anderen Zahl enthalten. Der gewählte Balken gilt auch hier. Solange du Läufe filterst, blendet die Ansicht den Abschnitt aus, weil diese Fragen weder Karte noch Agent haben. Gezählt wird auf dem Gerät, auf dem der Aufruf lief, also auch dann, wenn dieses Gerät für ein Teammitglied antwortet. Das Team sieht diese Zahlen nicht. Gespeichert werden Zweck, Zeit, Dauer, Erfolg und Token für 170 Tage, keine Frage und keine Antwort. Aufrufe ohne Codex erscheinen hier nicht.

**So wird gezählt** am Ende nennt für jede Zahl, auf wie vielen Läufen sie beruht und was fehlt. Es werden nur Metadaten und keine Protokolltexte geladen. Eigene Befehle im Terminal, externe CLI-Läufe und nicht gespeicherte Vorgänge sind nicht enthalten.

### Nutzung im Team

Ist das Projekt mit einem Team verbunden, wählst du oben, wessen Läufe zählen. In einem Projekt auf diesem Gerät ist **Nur dieses Gerät** voreingestellt; die Ansicht fragt dann keine Läufe des Teams ab. In einem geteilten Projekt ohne eigenen Ordner beginnt sie mit **Alle im Team**. **Alle im Team** oder ein Name zeigt die Läufe, die Mitglieder dem Team gemeldet haben, mit Läufen und Laufzeit je Person und Karte.

Token, Listenpreis, Schritte, Zeilen, Agent und Modell anderer Mitglieder bleiben auf deren Geräten. In einem geteilten Projekt siehst du unter deinem eigenen Namen auch Token, Modell und Listenpreis der Läufe, die auf diesem Gerät liefen. Unter der Auswahl steht, für wen Läufe vorliegen, zum Beispiel „Läufe von 2 von 3 Mitgliedern“, dazu die Namen ohne gemeldeten Lauf. Das heißt nicht, dass jemand nicht gearbeitet hat. Reichen die geladenen Meldungen nicht bis zum Beginn des Zeitraums, holt **Ältere Meldungen laden** weitere. Ein Lauf ohne gemeldetes Ende, der sich nicht mehr meldet, und ein Lauf, den der Owner klären musste, stehen als **ungeklärt**. Der Name der Aufgabe öffnet bei einem Lauf auf diesem Gerät die gespeicherte Ausgabe, bei jedem anderen Lauf seine Meldungen im Teamchat der Karte.

## Projektverlauf im Team

Der **Projektverlauf** eines Teamprojekts zeigt gemeldete Agentenläufe auf Karten, die du sehen darfst. Mit **Ausgeführt von** wählst du die Person, deren Agent gearbeitet hat. Zeitachse, Meldungen und Zahlen zeigen dann nur ihre Läufe. Ein Stopp durch jemand anderen bleibt sichtbar, weil er zum Lauf gehört. Das Feld erscheint, sobald mehr als eine Person Läufe hat. **Filter zurücksetzen** zeigt wieder alles.

**Läufe nach Person** zählt je Person Läufe, Erfolge, Fehler, offene Läufe und die Laufzeit. Ein Klick auf den Namen setzt denselben Filter und listet die Läufe dieser Person mit Karte, Ergebnis und Laufzeit. **Alle Läufe zeigen** listet die Läufe aller Personen. Ein Klick auf eine Spalte sortiert die Liste, ein zweiter dreht die Reihenfolge um. **Meldungen** neben einem Lauf zeigt darunter genau die Meldungen dieses Laufs. Über der Tabelle steht, von wie vielen Mitgliedern Läufe vorliegen und wer keinen gemeldet hat. Der Zeitraum gilt auch hier, maßgeblich ist der gemeldete Start. Bei einer Suche, einem Statusfilter oder **Nur Git** blendet Branchloom die Zahlen aus, weil sie sich nicht auf die Treffer beziehen.

Die Laufzeit reicht vom gemeldeten Start bis zum gemeldeten Ende. Fehlt eines davon, steht dort **nicht erfasst**. Kennt die Ansicht nur für einen Teil der Läufe eine Zeit, nennt sie die Zahl, zum Beispiel „15 min aus 1 von 2 Läufen“. Gleichzeitige Läufe zählen einzeln. Reservierungen, die ohne gemeldeten Start endeten, zählen nicht als Lauf. Einen Lauf, den der Owner klären musste, zählt Branchloom weder als Erfolg noch als Fehler.

Zuerst lädt die Ansicht die letzten 100 Statuswechsel. **Ältere Meldungen laden** holt jeweils bis zu 100 weitere und bezieht sie in Zeitachse und Zahlen ein. Daneben steht, ab wann geladen ist. Läufe im eigenen lokalen Projekt und der Tokenverbrauch anderer Personen erscheinen hier nicht. Den Verbrauch deiner eigenen Läufe siehst du weiterhin nur auf deinem Gerät.
