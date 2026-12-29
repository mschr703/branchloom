# Abnahmekriterien an Karten

Öffne eine Karte im Board. Unter **Fertig, wenn …** steht, woran man erkennt, dass sie fertig ist. Du kannst bis zu 30 konkrete Ergebnisse eintragen, mit dem Stift ändern oder entfernen. Die Zahl steht in der Überschrift und mit einem Listenzeichen auf der Karte im Board. Hat eine Karte Kriterien, ist der Abschnitt gleich aufgeklappt. Die Kriterien stehen im lokalen Branchloom-Datenordner und bleiben nach einem App-Neustart erhalten. Archivierte Karten zeigen sie weiterhin, lassen aber keine Änderung zu.

## Kriterien vorschlagen lassen

Hat eine Karte noch keine Kriterien, bietet Branchloom **Kriterien vorschlagen lassen** an, auf der Karte und gesammelt für die nächsten zehn freien Karten aus To Do im Fenster **Automatik**. Der Agent, der auch im privaten Projektchat antwortet, liest dafür Titel und Beschreibung dieser Karten, sonst nichts aus dem Projekt. Sein Name steht neben dem Knopf. Eine Frage nimmt höchstens 20 Karten mit und zählt im Verbrauch unter Planung. Fehlt ihm etwas, das nur du entscheiden kannst, steht es an der Karte als [kurze Frage zum Antippen](START_QUESTIONS.md).

Der Vorschlag ist ein Entwurf. Er liegt neben der Karte, bleibt nach einem Neustart erhalten und geht an keinen Agenten. Erst **Kriterien übernehmen** schreibt die angehakten Punkte auf die Karten, alle zusammen oder keinen. Den Wortlaut kannst du vorher ändern. Sagt eine Karte nicht, was herauskommen soll, steht dort statt erfundener Punkte eine offene Frage. Änderst du Titel oder Beschreibung danach, steht das am Vorschlag.

Eine Karte, deren Text nach Zugangsdaten aussieht, bekommt der Agent nicht, und das Fenster nennt sie. Infokarten, archivierte Karten und Karten mit Kriterien bleiben außen vor. Eine unbrauchbare Antwort darf der Agent einmal verbessern, danach zeigt Branchloom einen Fehler und speichert nichts. Schließt du die App während der Frage, geht nur diese Frage verloren.

Karten, die der Manager zu einem [Ziel](PROJECT_CHAT.md#telling-the-manager-a-goal) vorschlägt, bringen ihre Punkte schon mit. Du siehst und änderst sie im Entwurf, bevor die Karten entstehen.

## Was der Agent am Ende zeigt

Der Agent soll am Ende seines Laufs zu jedem Kriterium eine überprüfbare Stelle nennen oder den Punkt offenlassen. Branchloom prüft die Angaben direkt.

| Stelle | Belegt, wenn |
| --- | --- |
| Datei | die genannte Zeile in der Änderung dieser Karte steht, nicht schon vorher im Projekt |
| Befehl | sein letzter Versuch in diesem Lauf ohne Fehler endete und die genannte Zeile ausgab |
| Bild | Branchloom für diese Karte ein Bild aus genau diesem Lauf gespeichert hat |
| Test im Spiel | in Roblox Studio in diesem Lauf wirklich ein Test lief |

Ein lokaler Auftrag schlägt einen Screenshot als Beleg nur mit der passenden Freigabe in den Designregeln und verfügbarer Bildablage vor. Eine Datei, die der Agent nur in einem temporären Ordner auf seinem Gerät abgelegt hat, kann Branchloom keinem Lauf zuordnen. In diesem Fall zeigt die Karte die Aussage des Agenten und den Hinweis auf das fehlende Bild getrennt an.

Fehlt ein Beleg, steht der Grund direkt unter dem Kriterium. Nennt der Agent einen Punkt selbst als offen oder sagt er nichts dazu, steht das ebenfalls da. Auf der Karte im Board steht dann statt der Anzahl zum Beispiel **2/3**, auf der Seite **Ergebnisse** „2 von 3 Punkten belegt“. Das sind gezählte Punkte, kein Fortschritt in Prozent.

Ein Beleg sagt, dass die Stelle da ist, nicht, dass sie gut ist. Er trägt deshalb ein anderes Zeichen als die Prüfung des Managers und erledigt keine Karte. Arbeitet danach wieder jemand an der Karte, bleibt der alte Beleg lesbar, zählt aber nicht mehr. Dasselbe gilt für ein Kriterium, das neu formuliert ist. Wird ein Lauf gestoppt oder bricht er ab, entsteht kein Beleg.

Hat die Karte keine Kriterien, nimmt sich der Agent vor der Arbeit ein bis vier Punkte vor und zeigt sie am Ende genauso. Sie bleiben ein Entwurf, bis du **Als Punkte der Karte übernehmen** drückst. Der nächste Lauf spricht über dieselben Punkte.

Gefragt wird nur bei Läufen auf eigenen Karten, deren letzte Nachricht Branchloom lesen kann, und bei Agenten mit dem Kartenzugang. In einem Terminal (Claude Code mit Gespräch) liest Branchloom den Text nie, dort steht bei Befehlen **Nicht nachgesehen**, und die Belege erscheinen, sobald der Lauf beendet ist. Läufe, die nur lesen, der unabhängige Review und Teamkarten, deren Agent nicht in den Team-Chat berichtet, sind ausgenommen. Text, der nach Zugangsdaten aussieht, wird nicht gespeichert.

### Bei Teamkarten im Team-Chat

Hat der Manager eine Karte im Team-Chat genannt und startet ein Mitglied dort oder an der Karte einen Agenten, geht es genauso. Die Punkte kommen von der Karte: ihre Kriterien, sonst die Zeilen unter **Fertig, wenn:** in der Beschreibung. Steht dort nichts, nimmt sich der Agent ein bis vier Punkte vor. Nachgesehen wird auf dem Gerät, auf dem er lief, denn nur dort liegen seine Dateien und Befehle.

Unter seinem Beitrag steht dann zum Beispiel **2 von 3 belegt**, darunter bis zu vier Punkte, die fehlenden zuerst. Welche Datei oder welcher Befehl es war, bleibt auf dem Gerät. Für den Beitrag gilt dieselbe Regel wie für die Worte des Agenten: Darf jemand im Chat sie nicht lesen oder sehen sie nach Zugangsdaten aus, steht beides nur auf dem eigenen Gerät. Hat der Agent eine Rückfrage, scheitert er oder wird er gestoppt, gibt es keinen Beleg. Ein Mitglied mit einer älteren Fassung der App sieht dieselben Zeilen als Text.

Der Manager bekommt diese Zahl mit und nennt im Chat, was noch fehlt. Er hakt nichts ab.

## Was der Manager gefunden hat

Schaut der Manager [regelmäßig nach](MANAGER_WATCH.md), steht an jedem Kriterium, was er zuletzt gefunden hat, mit Uhrzeit und wörtlicher Stelle. Ein Haken steht nur an einem Kriterium, das er belegen konnte. Hat seitdem ein Agent an der Karte gearbeitet, fällt der Haken weg und der Hinweis nennt es. Ist das Kriterium neu formuliert, verschwindet beides. Ein eigener Beleg entsteht dadurch nicht.

## Belege

Belege sind freiwillig. Als Beleg zählt ein gespeicherter Bericht unter **Testen → Seite prüfen** oder ein Kommentar an einer Änderung, beide von derselben Karte. Öffne am Kriterium den Stift, wähle unter **Beleg** die Quelle und schreibe dazu, was sie zeigt. Neue Berichte und Kommentare stehen dort von selbst zur Wahl. Ein Kriterium kann bis zu zehn Belege haben.

Die Zuordnung ist bewusst manuell. „Seite geprüft, keine Fehler erfasst“ prüft nur den Seitenaufruf und die begrenzten DOM-Hinweise, es bestätigt keine beliebige Interaktion. Ein Kommentar ist eine Notiz, keine Testbestätigung. Branchloom hakt deshalb **kein** Kriterium allein wegen eines Belegs ab und gibt keinen Agentenlauf oder Merge frei. Berichte mit Fehlern bleiben als solche sichtbar. Wird ein älterer Bericht durch die begrenzte Berichtshistorie entfernt, steht am Kriterium „Beleg nicht mehr gespeichert“.

Änderst du die Formulierung eines Kriteriums, bleiben frühere Belege lesbar und tragen den Hinweis „Gehört zur früheren Formulierung“. Du kannst sie entfernen und eine Quelle bewusst erneut zuordnen.

Beim [Kartenstart](CARD_CONTEXT.md#was-der-agent-beim-start-bekommt) bekommt der Agent alle Kriterien ungekürzt als „Done when“ und soll jeden Punkt vor dem Ende selbst prüfen und offene nennen. Auch der unabhängige Review-Schritt erhält sie. Seine Antwort ändert kein Kriterium. Ohne Kriterien startet die Karte trotzdem, der Agent nimmt sich dann selbst Punkte vor. Bei [Teamkarten](CARD_CONTEXT.md#teamkarten-auf-dem-gerät-eines-mitglieds) bekommt sie auch der Agent eines Mitglieds, das im Projekt Agenten starten darf.

Die Hauptprozessprüfung akzeptiert nur vorhandene QA-Berichte und Review-Kommentare derselben Karte. Textlängen, Anzahl, Archivstatus und doppelte Belege werden geprüft. Der [Projektpaket-Export](PROJECT_PACKAGE.md) übernimmt die Kriterientexte; beim Import erhalten sie neue IDs und stehen wieder ohne Belege da, weil QA-Berichte und Review-Kommentare nicht im Paket liegen. Eine Abnahme trifft Branchloom nicht, weder aus den Belegen des Agenten noch aus der Prüfung des Managers.
