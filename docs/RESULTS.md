# Ergebnisse

**Ergebnisse** in der Seitenleiste zeigt, was Agenten in diesem Projekt fertiggestellt haben und was damit noch zu tun ist. Die Seite hat vier Reiter: **Karten**, **Projektstand**, **Agenten** und **Prüfungen**. **3D-Modelle** kommt dazu, wenn das Projekt Modelle hat oder die Erweiterung für 3D eingeschaltet ist.

## Karten

Oben steht in einem Satz, was heute fertig geworden ist und wie viel auf dich wartet. Darunter stehen drei Zahlen: **Heute fertig**, **Läuft gerade** und **Braucht dich**. Ein Klick auf eine Zahl zeigt nur diese Karten, ein zweiter wieder alles.

- **Braucht dich:** offene Fragen von Agenten, fertige Arbeit, die noch nicht im Projekt ist, und Läufe, die abgebrochen sind. Fragen stehen vorn. Hat dein Agent im [Team-Chat](TEAM_SYNC.md) eine Frage gestellt und deshalb aufgehört, steht die Frage hier und nicht „fertig“.
- **Läuft gerade:** woran Agenten arbeiten und seit wann. Ein Lauf, der am Nutzungslimit wartet und danach von selbst weitergeht, steht mit der Uhrzeit auch hier.
- **Heute fertig:** was übernommen, direkt im Projekt oder im Roblox-Spiel erledigt oder von einem Menschen als erledigt markiert wurde, mit Uhrzeit.
- **Hängt bei anderen** gibt es nur im Team: abgebrochene Läufe von Agenten anderer Mitglieder und Läufe, die auf eine Antwort im Team-Chat warten.

**Gestern**, **Diese Woche** und **Auch ältere** blicken zurück und zeigen nur, was fertig wurde. Grundlage sind die letzten 200 Läufe des Projekts. Eine Woche beginnt am Montag, Tage zählen nach der Uhr dieses Geräts. Im Team lässt sich nach Person filtern.

### Nach einer Pause

Warst du mindestens zwei Stunden nicht in diesem Projekt, steht bei deiner Rückkehr unten rechts ein kleiner Bericht: was seit dem letzten Mal **fertig** wurde, was **hängt** und was **auf dich wartet**, zum Beispiel „Neu seit gestern, 22:10 Uhr“. Er kommt auch nach einem Neustart der App. Gibt es nichts Neues, erscheint nichts.

- Jede Zeile führt an ihre Stelle: zum Ergebnis, zur Frage oder zur Karte. **Alle Ergebnisse ansehen** öffnet diese Seite mit dem zusätzlichen Zeitraum **Seit dem letzten Mal**.
- Je Gruppe stehen höchstens drei Zeilen da, die Zahl daneben zählt alle.
- Was inzwischen erledigt ist, verschwindet von selbst. Mit dem Kreuz schließt du den Bericht.
- Er entsteht aus den gespeicherten Läufen, Übernahmen und Entscheidungen. Kein Agent wird gefragt, er kostet keine Tokens.
- Anwesend bist du, wenn du Maus oder Tastatur im Projekt benutzt. Nur dieser Zeitpunkt wird gemerkt, je Projekt und nur auf diesem Gerät.
- Im Team nennt er nur Karten, die du sehen darfst. Hängt der Agent eines anderen Mitglieds, steht der Name dabei. Was auf andere wartet, steht nicht darin.

### Woher die Sätze kommen

Statt des Kartentitels steht vorn ein Satz für Menschen, die nicht programmieren, etwa „Spieler können jetzt im Shop Hüte kaufen“. Den Satz, bis zu drei Neuerungen und **Noch offen** schreibt der Agent am Ende seines Laufs in seine [Übergabe](RUN_HANDOFF.md). Branchloom sortiert sie nur und erfindet nichts dazu:

- Ohne Übergabe, oder wenn die erste Zeile eine Aufzählung ist oder Namen aus dem Code enthält, bleibt der Titel der Karte stehen. Das gilt auch für ältere Läufe.
- Nach einem Abbruch steht dort nur, was offen ist. Eine frühere Erfolgsmeldung wird nicht wiederholt.
- Titel und Beschreibung der Karte ändern sich dadurch nie.

**2 von 3 Punkten belegt** zählt, für wie viele Punkte der Karte der Agent am Ende eine Stelle genannt hat, die Branchloom [wirklich gefunden hat](CARD_ACCEPTANCE.md#was-der-agent-am-ende-zeigt). Im geöffneten Ergebnis stehen die Punkte einzeln unter **Fertig, wenn**.

**Test bestanden** oder **Test nicht bestanden** steht nur da, wenn nach dem Lauf ein Test lief und er noch zum jetzigen Stand der Arbeit gehört. Es zählt auch ein Test, den du später von Hand startest, und der Test vor dem Übernehmen. Endet ein Test, während die Seite offen ist, ändert sie sich nach wenigen Sekunden von selbst. Hat sich die Karte seit dem Test geändert, steht das unter **Details** bei den Prüfungen. **Im Browser geprüft, keine Fehler** braucht einen verknüpften Prüfbericht. Schätzungen in Prozent gibt es nicht.

### Vorher und nachher

Gibt es zu einer Karte echte Bilder, stehen sie klein am Rand: unter **Ergebnisse** und in der geöffneten Karte. Ein Klick zeigt sie groß, mit Uhrzeit und Herkunft. Branchloom macht dafür kein Bild von selbst, sondern nimmt, was schon da ist:

- **Nachher** ist ein Bild seit dem Start des letzten Laufs: aus der Browser-QA, ein Bild, das sich der Agent in [Roblox Studio](ROBLOX_STUDIO.md) angesehen hat, oder der Screenshot, den die Designvorgaben verlangen.
- **Vorher** muss dazu passen: dieselbe Seite in derselben Größe, dieselbe Ansicht im Spiel oder ein früherer Screenshot derselben Art. Fehlt das, steht dort dein letztes Bild vom Testen, das du vor dem Lauf an diese Karte gehängt hast.
- Ohne passendes Bild von vorher steht das neue allein da. Ohne ein Bild seit dem Lauf steht nichts da.

Dieselbe Ansicht heißt nicht derselbe Blickwinkel. Der Agent kann im Spiel an einer anderen Stelle gestanden haben. Bilder bleiben auf dem Gerät, das sie gemacht hat, auch in einem Teamprojekt.

### Erklär mir das

**Erklär mir das** sagt in einfachen Worten, was der Agent gemacht hat und warum. Der Knopf steht an den Karten, die auf dich warten, und bei jedem geöffneten Ergebnis, auch bei einem abgebrochenen Lauf.

- Erst der Klick fragt einen Agenten. Das verbraucht einmal Tokens und zählt unter [Verlauf und Nutzung](ACTIVITY.md#manager-und-hintergrund) als **Erklärungen**. Danach bleibt der Text auf diesem Gerät gespeichert, auch nach einem Neustart.
- Der Agent bekommt den Auftrag der Karte, deine Nachrichten an sie, den Bericht, die Änderungen und den gespeicherten Schluss eines Roblox-Tests. Er hat keine Werkzeuge und ändert nichts. Text mit erkannten Zugangsdaten bleibt weg.
- Jeder Satz muss sich auf eine dieser Quellen stützen, sonst nimmt Branchloom die Antwort nicht an. Unter dem Text steht, woraus er geschrieben ist. Ob ein Satz die Quelle richtig wiedergibt, kann Branchloom nicht prüfen.
- Hat niemand einen Grund aufgeschrieben, steht das da. Ohne Bericht und ohne Änderungen fragt Branchloom keinen Agenten.
- Es erklärt der Agent aus den Workflow-Einstellungen, sonst der erste eingeschaltete mit Claude Code oder Codex. Ist dessen Nutzungslimit erreicht, kannst du einen anderen wählen.
- **Abbrechen** stoppt den Agenten. Es bleibt kein halber Text stehen.

Im Team schreibt jeder seine Erklärung mit dem eigenen Agenten. Sie bleibt auf dem eigenen Gerät. Zum Lauf eines anderen Mitglieds liest der Agent nur, was du auch selbst sehen darfst.

### Eine Karte ansehen

**Ansehen** öffnet die Karte mit Bildern, allen Neuerungen und dem, was offen ist. **Zurück** führt an dieselbe Stelle. **Ändern lassen** öffnet den Chat des Laufs neben der Seite. Von selbst öffnet sich der Chat nicht.

Alles zu Git und Code steht unter **Details**: Änderung, Bericht des Agenten, Commits, geänderte Dateien und Zeilen, Dauer, Befehle, Kosten, Prüfungen und der Vergleich mit einem früheren Lauf. Branchloom merkt sich auf diesem Gerät, ob du **Details** offen haben möchtest. Kosten stehen dabei als **vom Programm gemeldet** oder **geschätzt nach Listenpreis**, siehe [Verlauf und Nutzung](ACTIVITY.md). Der Bericht ist die Aussage des Agenten und kein Prüfbeleg. Fehlt ein Wert, bleibt er weg. Ohne gespeicherten Bericht steht das da.

Berichte gibt es bei automatischen Läufen mit Codex und Claude Code. Von Claude Code speichert Branchloom sie erst seit dieser Fassung, ältere Läufe haben keinen.

### 3D-Vorschau vor der Übernahme

Öffne unter **Ergebnisse** die fertige Karte. Wähle bei mehreren Dateien die gewünschte aus. Bei GLB und glTF klickst du auf **3D-Vorschau**. Bei HTML und JSON wählst du **Auf 3D-Daten prüfen**. Wenn Branchloom ein Modell erkennt, erscheint es direkt in der Karte. Ziehe am Modell, um es zu drehen. Mit **Modelle** wechselst du zwischen verfügbaren Posen. Schließen und erneutes Öffnen liest den aktuellen Entwurf neu.

Branchloom zeigt eine Momentaufnahme der Arbeitskopie. Dabei starten weder das Spiel noch Skripte oder ein Agent. Die Ansicht übernimmt keine Änderungen. Im Team kannst du auf diesem Weg nur den eigenen Entwurf auf dem Gerät ansehen, auf dem der Agent gearbeitet hat.

Die Ansicht unterstützt eigenständige GLB- und glTF-Dateien sowie einfache Quader aus JSON. Aus einer HTML-Datei kann sie eine eingebettete Liste solcher Quader lesen, wenn der einzige Skriptblock mit `const frames =` und einer reinen JSON-Liste beginnt. Die Seite selbst wird nicht geöffnet. Interaktive Inhalte und Spielabläufe sind so nicht prüfbar. Fehlen passende Daten, kannst du über **Ändern lassen** um ein Standbild bitten.

### Alle Karten als Liste

**Alle Karten als Liste** zeigt links jede Karte mit ihrem letzten beendeten Lauf, der neueste oben, und rechts die Einzelheiten. In einem schmalen Fenster öffnet ein Klick die Einzelheiten. Mit den Pfeiltasten geht es durch die Liste. **Zu prüfen**, **Nicht fertig** und **Erledigt** lassen sich einzeln zeigen.

Der Zustand folgt nur aus gespeicherten Belegen:

| Zustand in der Liste | Beleg |
| --- | --- |
| Zu prüfen | Der Lauf ist fertig und hat Dateien geändert, die noch nicht übernommen sind |
| Zur Übernahme vorgemerkt, Bereit zur Übernahme, Übernahme blockiert, Wird übernommen | Eintrag in der [Integrationswarteschlange](INTEGRATION_QUEUE.md) |
| Prüfung mit Fehlern | Der letzte Prüfbericht zu diesem Lauf nennt Fehler |
| Fehlgeschlagen, Gestoppt | Ende des Laufs, auch am Nutzungslimit |
| Im Projekt | Git bestätigt die Übernahme |
| Im Projektordner | Der Lauf hat direkt im Projektordner gearbeitet, es gibt nichts zu übernehmen |
| Im Spiel | Der Lauf hat keine Datei geändert, aber laut seinem Protokoll das Spiel in [Roblox Studio](ROBLOX_STUDIO.md) |
| Karte erledigt, Nichts geändert, Beendet | Der Lauf ist zu Ende, und es liegt nichts zur Prüfung bereit |

## Änderung ansehen

Solange die Karte ihren eigenen Ordner hat und noch nicht übernommen ist, zeigt **Änderung ansehen** unter **Details** den gewohnten [Vergleich mit Kommentaren](DIFF_REVIEW.md). Nach der Übernahme oder ohne diesen Ordner liest Branchloom die Commits zwischen Start und Ende des Laufs aus dem Git-Verlauf. Dieser Vergleich ist nur zum Lesen. War im selben Ordner auch andere Arbeit oder blieben Dateien ohne Commit, steht das darüber. Findet Git die Commits nicht mehr, gibt es keinen Vergleich.

## Als Baustein speichern

An einer erledigten Karte speichert **Als Baustein speichern** ihre Dateien für andere Projekte. Vorher siehst du jede Datei und was draußen bleibt. Mehr unter [Eigene Bausteine](BUILDING_BLOCKS.md).

## Übernehmen

**Übernehmen** erscheint bei einer Karte mit eigenem Ordner auf diesem Gerät, deren Änderung noch nicht im Projekt ist. Nach einem nicht bestandenen Test steht der Knopf erst hinter **Ansehen**. Das gilt auch im selbst gehosteten Teamprojekt. Ein Commit ist dafür nicht nötig: Hat der Agent keinen gemacht, [macht ihn Branchloom](INTEGRATION_QUEUE.md#arbeit-ohne-commit) auf dem Branch der Karte.

1. Git prüft den Stand sofort. Die ganze Änderung steht darunter, hinter **Code ansehen** oder gleich offen, wenn **Details** offen ist. Ausgeblendete Dateien müssen vorher geladen sein.
2. Kam im Projekt seitdem Neues dazu, führt Branchloom beide Stände [in einem eigenen Ordner](G02_DIVERGENT_INTEGRATION.md) zusammen und zeigt das gemeinsame Ergebnis.
3. Verlangt das Projekt einen Test, läuft er jetzt. Ohne bestandenen Test geht es nicht weiter.
4. **Geprüft, jetzt übernehmen** führt die Übernahme aus. Die Frage davor nennt den Zielbranch, wenn er nicht `main` oder `master` heißt.

Danach lädt Branchloom das Übernommene von selbst hoch, zum Beispiel zu GitHub, wenn du das [eingeschaltet](GIT_DEFAULTS.md#übernommenes-automatisch-hochladen) hast. Darunter steht, ob es angekommen ist oder was fehlt.

Es ist dieselbe Leiste mit denselben Regeln wie [an der Karte](INTEGRATION_QUEUE.md). Bei einem Konflikt legt **Vom Agenten lösen lassen** den Auftrag als Entwurf auf die Karte und öffnet sie, auch im selbst gehosteten Teamprojekt. **Abbrechen** nimmt die Karte wieder aus der Reihe. Mehrere fertige Karten kannst du nacheinander übernehmen, ohne auf eine hängende zu warten.

### Mehrere Karten auf einmal

Wähle unter **Ergebnisse** die Aktion **Mehrere Karten übernehmen** oder öffne im Reiter **Prüfungen** den Bereich **Karten gemeinsam testen oder übernehmen**. Kontrolliere die Auswahl von zwei bis 20 Karten. Ab drei verfügbaren Karten kannst du **Alle auswählen** verwenden.

Sind noch Änderungen offen, sichert **Karten speichern und vergleichen** die Beiträge in den einzelnen Arbeitskopien. Sonst wählst du **Änderungen ansehen**. Prüfe den Zielzweig und die gemeinsame Änderung.

- **Nur testen** prüft die Auswahl in einer getrennten Kopie. Bei Erfolg speichert Branchloom den Bericht und die verfügbaren statischen Seiten. Der Projektzweig bleibt unverändert.
- **Testen und automatisch übernehmen** startet den Test auch nach einer erfolgreichen Probe erneut. Bei Erfolg übernimmt Branchloom die Auswahl direkt. Dieser Klick ist die Freigabe. Dafür müssen die anderen Agenten des Projekts fertig sein.
- **Ohne Test**, etwa bei einem Roblox-Spiel, bestätigst du einmal mit **Ohne Test übernehmen**. Die Karten kommen dann einzeln nacheinander ins Projekt, auch während andere Agenten weiterarbeiten. Ob sie zusammen laufen, hat niemand geprüft. **Nach dieser Karte anhalten** beendet die Reihe.

Ohne Test hält Branchloom bei der ersten Karte an, die dich braucht, zum Beispiel wenn sie dieselbe Stelle ändert wie das Projekt oder dort inzwischen etwas Neues liegt. Was schon übernommen ist, bleibt, und die übrigen Karten liegen weiter bereit.

Nach einer Unterbrechung wählst du die übrigen Karten erneut aus und prüfst die neue Vorschau. Eine bloße Vormerkung reicht dafür aus. Bei einem Konflikt oder einer begonnenen Einzelprüfung öffnest du die Karte und gehst zu **Änderungen**. Dort kannst du die Prüfung fortsetzen. Dieser Schritt kann auch nötig sein, wenn die App während der Übernahme geschlossen wurde und der Ausgang noch unklar ist.

### Zurücknehmen

Bei einer Karte, die du hier übernommen hast, steht **Zurücknehmen**. Branchloom zeigt, was verschwindet, und nimmt es mit einem Klick [wieder aus dem Projekt](INTEGRATION_QUEUE.md#zurücknehmen). Danach ist die Karte wieder offen, und **Doch wieder übernehmen** bringt die Änderung zurück. Im Cloud-Projekt öffnet der Knopf das Ergebnis an der Karte, dort geht es weiter.

## Projektstand, Agenten und Prüfungen

- **Projektstand** zeigt den aktuellen Commit und, wenn es eine gibt, die statische Vorschau dazu.
- **Agenten** zeigt, wer gerade arbeitet und was zuletzt gemeldet wurde.
- **Prüfungen** zeigt gespeicherte Aufnahmen aus der Browser-QA, Übernahmen der letzten sieben Tage aus Git und laufende Vorschauen einzelner Karten.

## Im Teamprojekt

Die Seite zeigt Karten, die das Mitglied sehen darf, mit den gemeldeten Läufen aller Mitglieder. Sätze und Berichte aus Läufen anderer lesen nur Mitglieder, die im Projekt Agenten starten dürfen, und nur zum letzten Lauf einer Karte. In der Übersicht holt Branchloom sie für die zwölf neuesten Karten, für jede andere beim Öffnen. Ohne dieses Recht steht dort der Kartentitel. Commits, Vergleiche, Tests und Bilder bleiben auf dem Gerät, auf dem der Agent lief. Was ein Mitglied geschickt hat, steht beim Owner unter **Braucht dich**, bis er entschieden hat. **Übernehmen** führt zur Karte, dort stehen Vergleich und Test. Nach **Nicht übernehmen** steht das auch hier.
