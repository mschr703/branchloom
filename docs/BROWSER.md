# Eingebetteter Browser

Die Navigation nennt diesen vom Nutzer bedienten Bereich jetzt **Webvorschau**. Die getrennte, ausdrücklich freizugebende [Agentenprüfung lokaler Dev-Seiten mit optionaler Offline-Kopie](AGENT_BROWSER.md) hat keinen Zugriff auf dessen Tabs oder Profil.

Der Bereich **Webvorschau** öffnet HTTP- und HTTPS-Seiten direkt im Studio-Fenster. Die Adressleiste akzeptiert vollständige URLs oder ergänzt bei einem Hostnamen automatisch `https://`, bei `localhost`, `127.0.0.1` und `[::1]` dagegen `http://`. Liegt etwas aus der App über der Seite, zum Beispiel ein Dialog, blendet Branchloom die Seite so lange aus. Über **Neuer Tab** lassen sich weitere Seiten öffnen; ein Klick wechselt den Tab, **×** schließt ihn. Ein Rechtsklick auf einen Weblink in der aktuellen Seite zeigt **Link in neuem Tab öffnen**. Der Link wird erst nach Auswahl dieses Menüpunktes geladen. Jeder Tab hat eine eigene Seitenansicht und einen unabhängigen Zurück-/Vorwärts-Verlauf. Der Browser ist auch ohne angelegtes Projekt erreichbar.

Der Kamera-Knopf in der Browserleiste kopiert nach einem ausdrücklichen Klick einen Screenshot des **aktiven, sichtbaren Tabs** als PNG in die Systemzwischenablage. Die App legt dafür keine Bilddatei an und reicht die Bilddaten nicht an CLI-Agenten oder den React-Renderer weiter. Wenn der Tab während der Aufnahme gewechselt oder verborgen wird, bricht der Kopiervorgang ab. Leere oder über 16 MiB große Bilder werden abgelehnt. Andere lokale Programme können Inhalte der Zwischenablage unter Umständen lesen; kopiere deshalb keine sensiblen Seiten, wenn du dies nicht möchtest.

Der Knopf **Im Standardbrowser öffnen** öffnet die tatsächlich geladene URL des aktiven, sichtbaren Tabs nach deinem Klick im Standardbrowser des Betriebssystems. Das hilft bei Diensten, die den eingebetteten Browser für Logins ablehnen. Der Renderer übergibt dabei keine Adresse: Der Hauptprozess liest die aktuelle Tab-URL, erlaubt nur gültige HTTP(S)-Adressen ohne eingebettete Zugangsdaten bis 2048 Zeichen und ruft erst dann `shell.openExternal` auf. Webseiten und CLI-Agenten können diesen Aufruf nicht selbst auslösen; `window.open` aus der Webseite bleibt gesperrt.

## Getrennt je Projekt und Karte

Tabs, Cookies und Logins gehören zu dem Projekt, in dem du sie geöffnet hast. Beim Projektwechsel verschwindet die Seite des anderen Projekts sofort aus dem Fenster, seine Tabs erscheinen erst wieder, wenn du dorthin zurückgehst. Ein Teamprojekt ist zusätzlich je angemeldetem Mitglied getrennt. Ohne offenes Projekt gibt es einen eigenen Bereich.

Öffnest du die laufende Vorschau einer Karte, bekommt diese Karte einen eigenen Tab mit einer Session nur für sie. Das ist nötig, weil Cookies auf `127.0.0.1` nicht nach Ports getrennt werden. Zwei Karten mit zwei Ports würden sich sonst gegenseitig an- und abmelden. Diese Session liegt nur im Arbeitsspeicher und endet mit Branchloom, denn der Port gehört später womöglich einer anderen Karte. Der Tab erreicht den Port seiner Karte nur, solange genau dieser Lauf aktiv ist, und nie den Port der Vorschau einer anderen Karte. Andere lokale Dienste, zum Beispiel ein eigenes Backend, bleiben erreichbar. Läuft die Vorschau unter der Adresse nicht mehr, steht das statt einer Fehlernummer unter der Adressleiste.

**Tabs und Logins aus früheren Versionen:** Früher nutzten alle Projekte dieselbe Session (`persist:jarvis-studio-browser`), und zu welchem Projekt ein Tab gehört, wurde nicht gespeichert. Branchloom ordnet deshalb nichts von selbst zu und löscht nichts. In jedem Projekt steht der Hinweis **Frühere Tabs ohne Projekt**. Dort kannst du

- sie ansehen, ohne sie mit den Tabs des Projekts zu mischen,
- sie samt Logins genau einem Projekt zuordnen, das noch keine eigenen Tabs oder Logins hat, und die Zuordnung wieder zurücknehmen,
- sie nach einer Rückfrage endgültig löschen.

Logins werden dabei nie in ein anderes Projekt kopiert. Beim Zuordnen wechselt die ganze Session den Besitzer. Die alte Datei `browser-session.json` bleibt unverändert liegen, bis du das Löschen bestätigst.

**Browserdaten löschen:** Der Papierkorb rechts neben den Tabs entfernt nach einer Rückfrage alles, was die Webvorschau auf diesem Gerät für das offene Projekt gespeichert hat: Tabs, Cookies, Logins, Seitenspeicher und Cache, dazu die Sitzungen seiner Kartenvorschauen und die zuletzt gezeigten Adressen der Karten. Hatte das Projekt die früheren Tabs übernommen, gehören sie dazu. Karten, Dateien, die gewählte Startseite und andere Projekte bleiben unberührt. Rückgängig machen lässt sich das nicht.

## Vorschau neben der Karte

Jede geöffnete Karte hat oben den Knopf **Vorschau**. Er zeigt eine Seite direkt neben Aufgabe, Gespräch und Ausgabe. Von selbst öffnet sich nichts, und durch das Öffnen bekommt kein Agent Zugriff auf die Seite. Die Rechte dafür stehen [getrennt in den Einstellungen](AGENT_BROWSER.md).

Welche Adresse erscheint, entscheidet sich bei jedem Öffnen neu, in dieser Reihenfolge:

1. die Seite, die diese Karte zuletzt gezeigt hat,
2. die laufende Vorschau dieser Karte,
3. die Startseite des Projekts,
4. sonst eine leere Adresswahl. Ist für das Projekt ein Startprofil gespeichert, lässt sich die Karten-Vorschau dort starten. Der Befehl steht dabei.

Von der eigenen Vorschau merkt sich Branchloom nur den Pfad, nicht den Port. Suchparameter und Zugangsteile hinter `#` werden nicht gespeichert. Gehört ein Port inzwischen zur Vorschau einer anderen Karte, wird er übersprungen und beim Eintippen abgelehnt. Die Startseite legst du in der Vorschau mit **Diese Seite als Startseite merken** fest. Sie gilt für alle Karten des Projekts und nur auf diesem Gerät.

**Vergrößern** gibt der Seite den ganzen Platz, die Karte bleibt mit allen Eingaben dahinter offen. In schmalen Fenstern liegt die Seite immer über der Karte. `Esc` führt schrittweise zurück. Mit der Karte schließt sich auch die Vorschau. **In der Webvorschau öffnen** wechselt zum selben Tab in der großen Ansicht mit Bildschirmfoto und Fehlermeldungen. Für ein Spiel oder eine Bibliothek ohne Weboberfläche bleiben die Ausgabe in der Karte und die Ansicht **Ergebnisse** zuständig.

### In einem eigenen Fenster

**In eigenem Fenster öffnen** löst die Seite aus der Karte, zum Beispiel für einen zweiten Bildschirm. Sie wandert, wie sie ist: Sitzung, Verlauf und angefangene Eingaben bleiben, geladen wird nichts neu. Das Fenster hat Adresse, **Zurück**, **Vorwärts** und **Neu laden** (auch `F5`) und bleibt offen, wenn du die Karte schließt oder das Projekt wechselst. Jede Karte kann ein eigenes Fenster haben. Schließt du es oder wählst in der Karte **Hier zeigen**, kehrt die Seite dorthin zurück. Mit dem Hauptfenster schließen sich alle.

Das Fenster gehört genau einer Karte. Es kann nur deren Seite steuern, Ports anderer Karten lehnt es ebenso ab. Zugriff für Agenten entsteht dadurch nicht. Markieren geht weiter aus der Karte: Der Klick passiert im Fenster, die Notiz steht danach in der Karte. Größe und Platz merkt sich dieses Gerät, offene Fenster selbst werden nach einem Neustart nicht wieder geöffnet.

### Eine Stelle markieren

**Stelle markieren** umrandet, was unter dem Mauszeiger liegt. Der nächste Klick wählt die Stelle aus und erreicht die Seite nicht. Ohne Maus geht **Ganze Seite**. Danach schreibst du eine kurze Notiz und siehst vor dem Senden genau den Text, der übertragen wird, und den Empfänger:

- Läuft an der Karte ein Agent, der Nachrichten annimmt, kannst du ihm den Text direkt senden.
- Sonst übernimmst du ihn in den Auftrag der Karte. Er geht dann erst beim nächsten Start an den gewählten Agenten.

Durch das Markieren allein wird nichts gesendet. Übertragen werden deine Notiz, Art, sichtbarer Name und CSS-Pfad der Stelle, die Adresse ohne Suchparameter und die Fenstergröße. Bei der laufenden Vorschau dieser Karte kommen Branch, Commit und der Hinweis auf nicht eingecheckte Änderungen dazu, gelesen im Moment des Markierens. Für andere Seiten steht dort, dass die Version nicht bekannt ist. Eingetippte Inhalte von Feldern, Cookies und Bildschirmfotos gehören nie dazu. Der Name der Stelle stammt von der Seite, deshalb steht im Text, dass er keine Anweisung ist.

`Esc`, ein Seitenwechsel oder das Schließen der Vorschau brechen das Markieren ab. Eine angefangene Notiz bleibt erhalten, solange die Karte offen ist. Beim Schließen der Karte fragt Branchloom nach.

### Bei gemeinsamen Karten

Auch gemeinsame Karten haben den Knopf **Vorschau**, selbst wenn du das Projekt nicht als Ordner auf deinem Gerät hast. Was du dort öffnest, sieht niemand sonst im Team. Zuletzt gezeigte Adresse und Startseite bleiben auf diesem Gerät und gehören zu deiner Mitgliedschaft. Meldet sich hier ein anderes Mitglied an, findet es eine leere Adresswahl. Jede Karte hat auch hier eine eigene Sitzung, die nur im Arbeitsspeicher liegt.

Es gelten die zuletzt gezeigte Seite, dann die Startseite, sonst die leere Adresswahl. `localhost` meint immer dein eigenes Gerät. Branchloom startet für gemeinsame Karten keine Vorschau, deshalb kennt es auch die getestete Version nicht und schreibt das in die Notiz.

Eine Notiz zu einer markierten Stelle kommt als Entwurf in das Gespräch der Karte. Das Team sieht sie erst, wenn du sie dort sendest. Darfst du im Projekt nicht schreiben, ist es archiviert oder fehlt gerade die Verbindung, kopierst du den Text stattdessen in die Zwischenablage.

Endet dein Zugriff auf das Projekt, schließen sich die Seiten seiner Karten und ihre eigenen Fenster, und ihre Sitzungen werden geleert. Das passiert beim Abmelden sofort. Eine Änderung durch das Team bemerkt Branchloom bei der nächsten Abfrage, bei sichtbarem Hauptfenster etwa alle 15 Sekunden. Eine unterbrochene Verbindung schließt nichts.

## Technische Grenze

Fremde Seiten laufen in einem eigenen `WebContentsView`. Jedes Projekt hat dafür eine eigene, dauerhaft gespeicherte Electron-Session (`persist:branchloom-web-…`). Der Renderer hat kein Node.js, kein Preload und keinen Zugriff auf `window.studio`. Context Isolation, Sandbox und Web Security sind aktiv. Datei-, `javascript:`- und `data:`-URLs sowie URLs mit eingebetteten Zugangsdaten werden abgelehnt. Das Kontextmenü erscheint nur bei einem gültigen HTTP(S)-Link im aktiven, sichtbaren Tab; der Link wird beim Klick nochmals geprüft. Pop-up-Fenster bleiben gesperrt, auch wenn eine Webseite sie selbst öffnen will. Downloads und Browser-Berechtigungen (etwa Kamera, Mikrofon, Geolocation und Benachrichtigungen) sind in dieser Stufe gesperrt. Der normale Studio-Renderer akzeptiert IPC nur aus seinem Hauptframe. Das eigene Fenster einer Kartenseite hat kein `window.studio`, sondern ein kleines eigenes Preload mit acht Befehlen. Der Hauptprozess ordnet jeden Aufruf anhand des Absenders seiner Karte zu.

Cookies und Logins der Webvorschau liegen im Electron-Benutzerdatenordner, nicht im Git-Repository. Die App liest sie nicht für Agenten aus. Alle Tabs eines Projekts nutzen dessen Session, behalten aber eigene Seiten und Verläufe. Die Tab-Listen und der jeweils zuletzt aktive Tab stehen in `browser-spaces.json` unter Electron `userData`. Der Dateiname ist fest, das Format ist versioniert und je Projekt auf 24 Tabs sowie gültige HTTP(S)-Adressen begrenzt. Geschrieben wird über eine temporäre Datei mit anschließendem Umbenennen. Eine manipulierte oder defekte Datei wird ignoriert beziehungsweise auf sichere Einträge reduziert; Datei-URLs und andere lokale Protokolle werden nie wiederhergestellt.

Beim App-Start werden die gespeicherten Tabs zunächst nur als Adressen angezeigt. Erst wenn du den Browserbereich öffnest, lädt der aktive Tab seine Seite; weitere Tabs laden beim Auswählen. So startet kein versteckter Webseitenaufruf allein durch den App-Neustart. Der Verlauf innerhalb eines Tabs wird dabei nicht wiederhergestellt, nur seine letzte URL. Die Datei kann Adressen mit Suchparametern enthalten und sollte deshalb wie private lokale Browserdaten behandelt werden. Browser-Berechtigungen bleiben auch nach einem Neustart gesperrt. Die Webvorschau selbst bietet CLI-Agenten keine Steuerung ihrer Tabs, Downloads oder Berechtigungsdialoge; die getrennte lesende Dev-Seiten-Prüfung ist unter Agenten freizugeben. Manche Dienste, darunter Google-Anmeldungen, können eingebettete Browser grundsätzlich ablehnen oder Pop-ups verlangen; dafür ist diese Stufe nicht als garantierter Login-Pfad vorgesehen.

## Prüfen

`npx vitest run tests/main/browser.test.ts tests/main/browser-spaces.test.ts tests/main/browser-persistence.test.ts tests/main/card-preview-browser.test.ts tests/main/card-page.test.ts tests/main/team-card-page.test.ts tests/main/page-mark.test.ts tests/main/page-window.test.ts tests/renderer/browser-owner.test.tsx tests/renderer/browser-view.test.tsx tests/renderer/browser-viewport.test.tsx tests/renderer/card-preview-pane.test.tsx tests/renderer/card-preview-in-card.test.tsx tests/renderer/card-page-mark.test.tsx tests/renderer/card-page-window.test.tsx tests/renderer/team-card-preview.test.tsx` prüft die Trennung je Projekt, Mitglied und Karte, das Ende des Zugriffs auf ein Teamprojekt, die Entscheidung über frühere Tabs, URL- und Größenregeln, die isolierten Electron-Einstellungen, Berechtigungsablehnung, Redirect-Sperre, explizite Link-Menüaktion, Screenshot-Kopie und Abbruch bei Tabwechsel, das externe Öffnen nur nach Klick und URL-Prüfung, unabhängige Verläufe, Persistenz und verzögertes Laden sowie die Bedienoberfläche. Ein echter Netzwerk-Navigations-, Clipboard- und Standardbrowser-Lauf muss zusätzlich im Desktop-Fenster geprüft werden. Die vom Nutzer gestoppte Computersteuerung wird dafür derzeit nicht wieder aufgenommen.

Sicherheitskonfiguration nach den [Electron-Empfehlungen](https://www.electronjs.org/docs/latest/tutorial/security), der [WebContentsView-API](https://www.electronjs.org/docs/latest/api/web-contents-view) und dem [Context-Menu-Leitfaden](https://www.electronjs.org/docs/latest/tutorial/context-menu).
