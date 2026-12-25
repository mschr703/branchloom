# Abnahmekriterien an Karten

Öffne eine Karte im Board. Unter **Fertig, wenn …** steht, woran man erkennt, dass sie fertig ist. Du kannst bis zu 30 konkrete Ergebnisse eintragen, mit dem Stift ändern oder entfernen. Die Zahl steht in der Überschrift und mit einem Listenzeichen auf der Karte im Board. Hat eine Karte Kriterien, ist der Abschnitt gleich aufgeklappt. Die Kriterien stehen im lokalen Branchloom-Datenordner und bleiben nach einem App-Neustart erhalten. Archivierte Karten zeigen sie weiterhin, lassen aber keine Änderung zu.

## Kriterien vorschlagen lassen

Hat eine Karte noch keine Kriterien, bietet Branchloom **Kriterien vorschlagen lassen** an, auf der Karte und gesammelt für die nächsten zehn freien Karten aus To Do im Fenster **Automatik**. Der Agent, der auch im privaten Projektchat antwortet, liest dafür Titel und Beschreibung dieser Karten, sonst nichts aus dem Projekt. Sein Name steht neben dem Knopf. Eine Frage nimmt höchstens 20 Karten mit und zählt im Verbrauch unter Planung.

Der Vorschlag ist ein Entwurf. Er liegt neben der Karte, bleibt nach einem Neustart erhalten und geht an keinen Agenten. Erst **Kriterien übernehmen** schreibt die angehakten Punkte auf die Karten, alle zusammen oder keinen. Den Wortlaut kannst du vorher ändern. Sagt eine Karte nicht, was herauskommen soll, steht dort statt erfundener Punkte eine offene Frage. Änderst du Titel oder Beschreibung danach, steht das am Vorschlag.

Eine Karte, deren Text nach Zugangsdaten aussieht, bekommt der Agent nicht, und das Fenster nennt sie. Infokarten, archivierte Karten und Karten mit Kriterien bleiben außen vor. Eine unbrauchbare Antwort darf der Agent einmal verbessern, danach zeigt Branchloom einen Fehler und speichert nichts. Schließt du die App während der Frage, geht nur diese Frage verloren.

## Was der Manager gefunden hat

Schaut der Manager [regelmäßig nach](MANAGER_WATCH.md), steht an jedem Kriterium, was er zuletzt gefunden hat, mit Uhrzeit und wörtlicher Stelle. Ein Haken steht nur an einem Kriterium, das er belegen konnte. Hat seitdem ein Agent an der Karte gearbeitet, fällt der Haken weg und der Hinweis nennt es. Ist das Kriterium neu formuliert, verschwindet beides. Ein eigener Beleg entsteht dadurch nicht.

## Belege

Belege sind freiwillig. Als Beleg zählt ein gespeicherter Bericht unter **Testen → Seite prüfen** oder ein Kommentar an einer Änderung, beide von derselben Karte. Öffne am Kriterium den Stift, wähle unter **Beleg** die Quelle und schreibe dazu, was sie zeigt. Neue Berichte und Kommentare stehen dort von selbst zur Wahl. Ein Kriterium kann bis zu zehn Belege haben.

Die Zuordnung ist bewusst manuell. „Seite geprüft, keine Fehler erfasst“ prüft nur den Seitenaufruf und die begrenzten DOM-Hinweise, es bestätigt keine beliebige Interaktion. Ein Kommentar ist eine Notiz, keine Testbestätigung. Branchloom hakt deshalb **kein** Kriterium allein wegen eines Belegs ab und gibt keinen Agentenlauf oder Merge frei. Berichte mit Fehlern bleiben als solche sichtbar. Wird ein älterer Bericht durch die begrenzte Berichtshistorie entfernt, steht am Kriterium „Beleg nicht mehr gespeichert“.

Änderst du die Formulierung eines Kriteriums, bleiben frühere Belege lesbar und tragen den Hinweis „Gehört zur früheren Formulierung“. Du kannst sie entfernen und eine Quelle bewusst erneut zuordnen.

Beim [Kartenstart](CARD_CONTEXT.md#was-der-agent-beim-start-bekommt) bekommt der Agent alle Kriterien ungekürzt als „Done when“ und soll jeden Punkt vor dem Ende selbst prüfen und offene nennen. Auch der unabhängige Review-Schritt erhält sie. Seine Antwort ändert kein Kriterium. Ohne Kriterien startet die Karte trotzdem, das Kartenfenster zeigt nur einen Hinweis. Bei [Teamkarten](CARD_CONTEXT.md#teamkarten-auf-dem-gerät-eines-mitglieds) bekommt sie auch der Agent eines Mitglieds, das im Projekt Agenten starten darf.

Die Hauptprozessprüfung akzeptiert nur vorhandene QA-Berichte und Review-Kommentare derselben Karte. Textlängen, Anzahl, Archivstatus und doppelte Belege werden geprüft. Der [Projektpaket-Export](PROJECT_PACKAGE.md) übernimmt die Kriterientexte; beim Import erhalten sie neue IDs und stehen wieder ohne Belege da, weil QA-Berichte und Review-Kommentare nicht im Paket liegen. Es gibt noch keine automatische Kriterienerkennung aus Agententext, keine Zuordnung zu Testbefehlen und keine Abnahmeentscheidung.
