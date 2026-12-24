# Abnahmekriterien an Karten

Öffne eine Karte im Board. Unter **Abnahmekriterien** kannst du bis zu 30 konkrete Ergebnisse formulieren, ändern oder entfernen. Die Kriterien stehen im lokalen Branchloom-Datenordner und bleiben nach einem App-Neustart erhalten. Archivierte Karten zeigen sie weiterhin, lassen aber keine Änderung zu.

Ein Kriterium zeigt **Prüfverweis fehlt**, bis du eine gespeicherte Quelle derselben Karte zuordnest. Erstelle dazu bei Bedarf unter **Testen → Seite prüfen** einen Bericht oder unter **Diff und Kommentare** einen Review-Kommentar. Klicke danach bei den Kriterien **Quellen aktualisieren**, öffne **Kriterium und Verweise bearbeiten**, wähle die Quelle und beschreibe, welcher Teil des Ergebnisses dort geprüft oder besprochen wurde. Ein Kriterium kann bis zu zehn Verweise haben. Die Übersicht zählt Kriterien ohne noch verfügbare Prüfquelle.

## Kriterien vorschlagen lassen

Hat eine Karte noch keine Kriterien, bietet Branchloom **Kriterien vorschlagen lassen** an, auf der Karte und gesammelt für die nächsten zehn freien Karten aus To Do im Fenster **Automatik**. Der Agent, der auch im privaten Projektchat antwortet, liest dafür Titel und Beschreibung dieser Karten, sonst nichts aus dem Projekt. Sein Name steht neben dem Knopf. Eine Frage nimmt höchstens 20 Karten mit und zählt im Verbrauch unter Planung.

Der Vorschlag ist ein Entwurf. Er liegt neben der Karte, bleibt nach einem Neustart erhalten und geht an keinen Agenten. Erst **Kriterien übernehmen** schreibt die angehakten Punkte auf die Karten, alle zusammen oder keinen. Den Wortlaut kannst du vorher ändern. Sagt eine Karte nicht, was herauskommen soll, steht dort statt erfundener Punkte eine offene Frage. Änderst du Titel oder Beschreibung danach, steht das am Vorschlag.

Eine Karte, deren Text nach Zugangsdaten aussieht, bekommt der Agent nicht, und das Fenster nennt sie. Infokarten, archivierte Karten und Karten mit Kriterien bleiben außen vor. Eine unbrauchbare Antwort darf der Agent einmal verbessern, danach zeigt Branchloom einen Fehler und speichert nichts. Schließt du die App während der Frage, geht nur diese Frage verloren.

## Was der Manager gefunden hat

Schaut der Manager [regelmäßig nach](MANAGER_WATCH.md), steht an jedem Kriterium, was er zuletzt gefunden hat, mit Uhrzeit und wörtlicher Stelle. Hat seitdem ein Agent an der Karte gearbeitet oder ist das Kriterium neu formuliert, ist das gekennzeichnet oder fällt weg. Ein Prüfverweis entsteht dadurch nicht.

## Belege

Die Zuordnung ist bewusst manuell. Ein QA-Bericht mit dem Status „ohne erfasste Fehler“ prüft nur seinen Seitenaufruf und die begrenzten DOM-Hinweise; er bestätigt keine beliebige Interaktion. Ein Diff-Kommentar ist eine Review-Notiz, keine Testbestätigung. Branchloom markiert deshalb **kein** Kriterium allein wegen eines Verweises als erfüllt und gibt keinen Agentenlauf oder Merge frei. Fehlgeschlagene QA-Berichte bleiben als solche sichtbar. Wird ein älterer Bericht durch die begrenzte Berichtshistorie entfernt, zeigt die Karte den Verweis als fehlende Quelle und zählt das Kriterium wieder als Lücke.

Änderst du die Formulierung eines Kriteriums, bleiben frühere Verweise lesbar, zählen aber nicht mehr für die aktuelle Formulierung. Du kannst sie lösen und eine Quelle bewusst erneut zuordnen.

Beim [Kartenstart](CARD_CONTEXT.md#was-der-agent-beim-start-bekommt) bekommt der Agent alle Kriterien ungekürzt als „Done when“ und soll jeden Punkt vor dem Ende selbst prüfen und offene nennen. Auch der unabhängige Review-Schritt erhält sie. Seine Antwort ändert kein Kriterium. Ohne Kriterien startet die Karte trotzdem, das Kartenfenster zeigt nur einen Hinweis. Bei [Teamkarten](CARD_CONTEXT.md#teamkarten-auf-dem-gerät-eines-mitglieds) bekommt sie auch der Agent eines Mitglieds, das im Projekt Agenten starten darf.

Die Hauptprozessprüfung akzeptiert nur vorhandene QA-Berichte und Review-Kommentare derselben Karte. Textlängen, Anzahl, Archivstatus und doppelte Verweise werden geprüft. Der [Projektpaket-Export](PROJECT_PACKAGE.md) übernimmt die Kriterientexte; beim Import erhalten sie neue IDs und stehen wieder ohne Prüfverweise da, weil QA-Berichte und Review-Kommentare nicht im Paket liegen. Es gibt noch keine automatische Kriterienerkennung aus Agententext, keine Zuordnung zu Testbefehlen und keine Abnahmeentscheidung.
