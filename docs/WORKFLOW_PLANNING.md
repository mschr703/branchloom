# Workflows planen

## Zwei vorhandene Karten verbinden

Öffne **Workflows → Vorhandene Karten verbinden**. Wähle unter **Zuerst** die Karte mit der Vorarbeit und unter **Danach** die wartende Karte. Bei gleichen Titeln hilft die kurze Kartennummer. Mit dem Doppelpfeil kannst du die Reihenfolge umkehren.

- **Verbinden** ergänzt genau diese Abhängigkeit. Die Karten behalten ihre Inhalte und Spalten. Vorhandene Vorgänger bleiben erhalten. Es startet kein Agent.
- **Schritte planen** öffnet beide Karten im Editor. Ergänze weitere Aufgaben oder lege pro Schritt eine Rolle und eine Spalte fest. **Vorlage speichern und prüfen** speichert den Ablauf und zeigt die ausgewählten Karten vor der Übernahme. Prüfe die Anzahl unter **Neue Karten**. Die Auswahl der konkreten Karten gilt für diese Übernahme. Wenn du die Vorlage später wiederverwendest, ordnest du die Karten neu zu.

Im Team brauchst du für Änderungen die Rechte zur Aufgabenverwaltung und Planfreigabe. Die Reihenfolge überträgt keinen Code zwischen Arbeitsverzeichnissen. Wenn der nächste lokale Schritt einen früheren Git-Stand braucht, prüfe zuerst, ob dessen Änderungen im Ziel angekommen sind.

## Vom Beispiel zum eigenen Ablauf

Wähle unter **Workflows** eine leere Vorlage oder einen Ausgangspunkt für ein Spiel, eine Website oder eine Fehlerkorrektur. Öffne **Neuer Workflow** im lokalen Projekt oder **Vorlage erstellen** im Team. Beim ersten Besuch zeigt **Beispiel anpassen** einen bearbeitbaren Entwurf ohne Kartenänderung. Bis zum Speichern kannst du alles ausprobieren und wieder verwerfen.

Beim Spiel legen die Beteiligten zuerst fest, welches Ereignis den Münzstand aktualisiert. Danach können Spiellogik und Anzeige parallel entstehen. Die gemeinsame Spielprobe wartet auf beide Aufgaben. Das Beispiel startet keinen Prozess. Es ist eine Vorlage für dein Projekt.

- Ziehe das Verbindungssymbol unter der ersten Aufgabe zur Folgeaufgabe. Mit der Tastatur kannst du das Symbol und danach das Ziel aktivieren. Escape bricht die Auswahl ab.
- Die Zielaufgabe zeigt ihre Vorgänger unter **Wartet auf**. Entferne dort das Häkchen, um eine Verbindung zu lösen. Der Editor verhindert Kreise.
- Ordne jeder Aufgabe eine Folge von Spalten zu. Die Anweisung eines Schritts gehört nur zu diesem Schritt. Eine geänderte Vorlage beeinflusst bereits übernommene Abläufe nicht.

## Mit einem Satz anfangen

Wähle **Leere Vorlage** und öffne den Editor. Wähle dort **Aus einem Satz planen**. Beschreibe das Ziel in bis zu 1.800 Zeichen, zum Beispiel „Kunden sollen Produkte suchen, filtern und die Auswahl auf dem Handy prüfen können.“ Erst **Plan vorschlagen** ruft das aktive Standardprofil deines Workflow-Agenten mit Codex oder Claude Code auf. Dabei können Kosten entstehen. Ohne eingerichtete CLI kannst du den Editor und die Beispiele weiterhin von Hand nutzen.

Der Agent bekommt dein Ziel, die Sprache und nummerierte Spaltennamen. Karten, Projektdaten, Dateien, private Ideen und Gespräche bleiben außerhalb der Anfrage. Der Aufruf läuft mit gesperrten Werkzeugen und ohne lokale Skills. Bei **Abbrechen** während der Planung bleibt dein Text erhalten. Eine verspätete Antwort wird verworfen.

Der Vorschlag enthält zwei bis acht Aufgaben mit jeweils bis zu vier Schritten. Der letzte manuelle Abnahmepunkt wartet auf alle Zweige. Wähle im Diagramm eine Aufgabe, um ihre Spalten, Anweisungen und Zuständigkeiten zu prüfen. Lokal ist ein passendes aktives Profil nur bei eindeutiger Zuordnung mit Freigabe vorgewählt. Bei mehreren oder fehlenden Treffern bleibt der Schritt manuell. Über der Vorschau kannst du für jede noch offene Rolle ein Profil wählen. Damit weist du alle dazugehörigen Schritte im Entwurf zu. Die abschließende Abnahme bleibt manuell. Aufklappen des Agentennamens zeigt gemeldete Eingabe- und Ausgabetokens des Modellaufrufs. Im Team enthalten die Schritte nur Rollen und Spalten ohne automatischen Start.

Mit **Ziel ändern** kommst du zur Eingabe zurück. **In Entwurf übernehmen** öffnet den bearbeitbaren Plan. Bis **Vorlage speichern** bleibt er ungespeichert und für andere Teammitglieder unsichtbar. Karten zuordnen und Arbeit starten sind separate Schritte.

## Vorlagen für lokale Projekte

Unter **Workflows → Neuer Workflow** bekommt jede Aufgabe eine eigene Abfolge von Spalten. Wähle im Diagramm eine Aufgabe aus und bearbeite rechts ihre Schritte. Die Pfeiltasten-Schaltflächen ändern die Schrittfolge. Derselbe Spaltenname darf mehrmals vorkommen. Ein Schritt kann eine eigene Anweisung enthalten. Ein manuell ausgeführter Schritt wartet auf deine Bestätigung. Bei einem Agentenschritt wählst du ein aktiviertes Profil mit seiner Rolle. Die Freigabe vor dem Start ist bei einer neuen Profilwahl eingeschaltet. Du kannst sie für diesen Schritt abwählen.

Mit **Folgeaufgabe** verbindest du die ausgewählte Aufgabe mit einer neuen. Wähle denselben Ausgangspunkt erneut für einen zweiten Zweig. Unter **Wartet auf** kannst du mehrere Vorgänger für eine gemeinsame Folgeaufgabe markieren. Zum Beispiel können nach dem Entwurf die Oberfläche und die Dokumentation getrennt entstehen. Für die Schlussprüfung wählst du beide als Vorgänger. Mit **Unabhängige Aufgabe** fügst du eine Aufgabe ohne Vorgänger hinzu.

1. **Vorlage speichern** legt den Plan im lokalen Projekt ab. Du kannst die Vorlage erneut bearbeiten oder mehrfach verwenden.
2. **Karten zuordnen** zeigt die Aufgaben, Spalten, Anweisungen und Freigaben zur Prüfung. Pro Aufgabe kannst du eine neue Karte anlegen lassen oder eine bestehende offene Karte desselben Projekts auswählen. Bereits laufende oder in offenen Workflows reservierte Karten sind ausgeschlossen. Vorhandene Karten behalten Text und Position. Neue Karten beginnen in „To Do“ oder, wenn diese Spalte fehlt, in der ersten Spalte.
3. **Als Entwürfe übernehmen** speichert alle Zuordnungen zusammen. Bei einer veralteten Vorlage, einem ungültigen Profil oder einer nicht mehr verfügbaren Karte wird die gesamte Übernahme abgebrochen. Prüfe dann die Vorlage und wähle die Karten erneut. Die Übernahme startet keinen Agenten.
4. Unter **Übernommene Abläufe** wählst du eine Aufgabe und klickst auf **Starten**. Die Aufgabe durchläuft ihre Route mit den angezeigten Freigaben und manuellen Zwischenstopps. Ein Agent erhält die Anweisung seines Schritts zusammen mit dem aktuellen Kartentext. Für die Folgeaufgabe müssen alle Vorgänger ihre gesamten Routen beendet haben. Starte die Folgeaufgabe anschließend ausdrücklich. Ein direkter lokaler Agentenstart auf ihrer Karte wartet ebenfalls auf diese Vorgänger.

Wenn die Karten bereits direkt verbunden sind, prüfe die angezeigte Reihenfolge und wähle **Diese Verbindungen für den Ablauf verwenden**. Bis die Folgeaufgabe abgeschlossen oder der Ablauf aufgelöst ist, muss der Vorgänger seine gesamte Route beenden. Die ursprüngliche Verbindung bleibt gespeichert und gilt danach wieder. Abhängigkeiten aus Teilkarten, Whiteboards und Teamplänen lassen sich auf diesem Weg nicht ersetzen.

Ändert sich nach dem Abschluss einer rein manuellen Aufgabe die Karte, warten ihre Folgeaufgaben. Unter **Übernommene Abläufe** kannst du beim Vorgänger oder einer betroffenen Folgeaufgabe **Aktuellen Kartenstand prüfen** wählen. Prüfe Inhalt und Abnahmekriterien, bevor du auf **Abschluss erneut bestätigen** klickst. Bei älteren Abläufen ohne gespeicherten Kartenstand ist die Prüfung ebenfalls nötig. Die Freigabe startet keine Folgeaufgabe.

Die Projektkapazität und die bestehenden Startprüfungen gelten weiterhin. Für gleichzeitige Agentenläufe braucht jede aktive Karte eine eigene Git-Arbeitskopie. Der Abschluss einer Aufgabe führt Änderungen aus getrennten Arbeitskopien nicht zusammen. Prüfe und integriere erforderliche Änderungen vor dem nächsten Start.

Pro Vorlage sind bis zu 30 Aufgaben möglich, pro Aufgabe bis zu 30 Schritte und acht direkte Vorgänger. Verzweigungen beschreiben getrennte Aufgaben. Es gibt keine automatische Auswahl eines Zweigs anhand einer Modellantwort. Die automatische Warteschlange nutzt weiterhin eigenständige Spaltenrouten. Vorlagenänderungen und das Löschen einer Vorlage betreffen bereits übernommene Abläufe nicht. Solange alle Aufgaben Entwürfe sind und die Warteschlange aus ist, kannst du **Entwürfe auflösen** wählen. Die Karten bleiben dabei auf dem Board. Vorlagen und Abhängigkeiten übernommener Abläufe liegen in der lokalen Datenbank und gehören nicht zum exportierten Projektpaket.

Bei einem Beispiel übernimmt Branchloom ein lokales Profil nur, wenn genau ein aktiviertes Profil zur Rolle passt. Der Start erfordert dann eine Freigabe. Bei mehreren passenden Profilen oder ohne Treffer beginnt der Schritt als manuell. Prüfe vor dem Speichern die Zuordnung unter **Wer übernimmt?**.

Eigene CLI-Profile brauchen in den Argumenten den Platzhalter `{prompt}`, damit sie den Auftrag im Einmalmodus erhalten. Bei einer geänderten Profil- oder Rechtezuordnung hält der Ablauf an. Prüfe den aktuellen Schritt, bestätige bei Bedarf die neue Zuordnung und starte ihn anschließend ausdrücklich. Eine ältere Vorlage ohne gespeicherten Vergleichswert musst du vor der Übernahme erneut speichern. Der Vergleich erfasst die Konfiguration in Branchloom, keine externen Kontowechsel oder Änderungen am Inhalt des installierten Programms.

## Lokale Arbeitsrunde starten

Unter **Übernommene Abläufe** kannst du für einen frischen Ablauf **Arbeitsrunde planen** wählen. Gib unter **Neue Starts bis** eine Endzeit innerhalb der nächsten 24 Stunden ein und lege die maximale Zahl an Startversuchen fest. Auch erfolglose Starts können einen Versuch verbrauchen. Das ist keine Preis- oder Tokenobergrenze.

1. Lege fest, ob unabhängige Zweige bei einer Blockade weiterlaufen dürfen. Markierte Agentenschritte kannst du für diese Runde vorab freigeben. Wähle **Umfang prüfen**. Prüfe Karten, Spalten, Arbeitskopien, Programme, Rechte, Startversuche und Endzeit. Wenn du eine Einstellung änderst, musst du den Umfang erneut prüfen.
2. **Diese Runde starten** beginnt mit den ausführbaren Schritten. Die Runde bearbeitet die Zweige nacheinander. Gemeinsame Folgeaufgaben warten auf belegte Ergebnisse aller Vorgänger. Änderungen in getrennten Arbeitsverzeichnissen müssen erst im Zielstand vorliegen.
3. **Weitere Starts stoppen** verhindert neue Aufträge. Laufende Programme können weiterarbeiten und Kosten verursachen. Zum Beenden eines einzelnen Prozesses verwende den Stopp in seiner Sitzung und warte auf den Exit-Beleg.

Übernimmst du während der Runde eine fertige Karte, geht es mit dem neuen Stand weiter. Ein anderer Commit oder ein Wechsel des Branches im Projektordner beendet die Runde. Label, Priorität, Bereich und Termin einer Karte kannst du währenddessen ändern. Ändert sich die Aufgabe selbst, hält die Runde an.

Die Freigabe erlischt bei Projektpause, Offline-Unterbrechung oder Neustart und am Nutzungslimit von Codex oder Claude Code. Die Runde führt keine automatischen Git-Übernahmen, Veröffentlichungen oder zusätzlichen Testskripte aus. Die lokale Warteschlange und eine Arbeitsrunde können im selben Projekt nicht gleichzeitig laufen.

Nach dem Ende der Runde findest du unter **Rundenergebnisse** die gespeicherten Ergebnisse. Bei mehreren Abläufen wählst du den gewünschten Eintrag unter **Übernommene Abläufe**. **Frühere Runde** wechselt zwischen Runden desselben Ablaufs.

Nach einem [gemeinsamen Test](RESULTS.md#mehrere-karten-auf-einmal) zeigt **Geprüfte Kopie dieser Runde** die getestete Fassung, wenn alle Beiträge aus dieser Runde stammen. **Git-Stand prüfen** vergleicht die aktuelle Arbeitskopie einer einzelnen Karte mit dem Projekt. Nach einer gemeinsamen Übernahme kann die Arbeitskopie zurückliegen, weil das Projekt inzwischen auch die Beiträge der anderen Karten enthält.

Endet die Runde am Nutzungslimit, nennt sie das Programm und, wenn es sie meldet, die Uhrzeit der Rücksetzung. Von selbst geht sie danach nicht weiter, auch wenn noch Zeit und Startversuche übrig sind. Bis zu dieser Uhrzeit beginnt in diesem Ablauf keine neue Runde mit demselben Programm. Angefangene Karten bleiben stehen, bis du sie selbst weiterführst.

**Rest prüfen** zeigt nach einem Neustart oder einer Offline-Unterbrechung die Aufgaben, die noch nicht begonnen haben. Nach einem Nutzungslimit gibt es das nur, wenn unabhängige Zweige weiterlaufen durften. Die bisherige Endzeit gilt weiter, und verbrauchte Startversuche sind abgezogen. Erst deine neue Freigabe startet etwas. In allen anderen Fällen planst du eine neue Arbeitsrunde.

## Offene Schritte eines begonnenen Ablaufs abbrechen

Unter **Übernommene Abläufe** kannst du **Ablauf beenden …** wählen, etwa wenn sich eine bereits bearbeitete Vorgängerkarte geändert hat. Schalte die Warteschlange aus, beende die Arbeitsrunde und warte, bis laufende Prozesse tatsächlich beendet sind. Prüfe für jede Karte, welche Schritte offen sind und welche Vorgängerbindungen entfallen. Haben sich Karten oder Fortschritt seit der Vorschau geändert, öffne sie erneut.

**Offene Schritte abbrechen** beendet die restlichen Aufgaben endgültig. Erledigte Aufgaben, Karten, andere Verknüpfungen, Dateien und der bisherige Verlauf bleiben erhalten. Die frei gewordenen Karten lassen sich erneut zuordnen. Freie Karten in **To Do** können beim nächsten Warteschlangenstart wieder an die Reihe kommen. Die Bestätigung selbst startet keinen Agenten.

## Einen Ablauf im Team verwenden

Wähle unter **Übernommene Abläufe** den Eintrag **Ablauf ansehen**. Bei einer wartenden Aufgabe nennt **Wartet auf** die noch offenen, sichtbaren Vorgängerkarten. Gehört eine davon zum selben Ablauf, kannst du ihren Titel wählen, um sie im Diagramm anzusehen. Über **Zur Karte** öffnest du die gemeinsame Karte. **Zurück zum Workflow** bringt dich zur selben Aufgabe, solange sie noch zu diesem Ablauf gehört. Bei ungespeicherten Eingaben kannst du auf der Karte bleiben. Die Navigation startet keinen Agenten.

Ein aktueller Teamserver stellt die gemeinsamen Vorlagen im selben Bereich bereit. Mitglieder mit Lesezugriff können einen Ablauf samt Schritten und Kartenzuordnung öffnen. Die Beschreibungen der Aufgaben sehen nur Mitglieder, die im Projekt Agenten starten dürfen, genau wie bei den Karten. Projekt-Admins mit Aufgabenverwaltung und Planfreigabe können ihn bearbeiten und übernehmen. Das Team sieht die Rollen. Profile und Zugänge bleiben auf dem jeweiligen Gerät.

1. Speichere die Vorlage. Ihre Texte sind für die Projektmitglieder sichtbar.
2. Wähle **Ablauf ansehen → Karten zuordnen**. Bestimme die Startspalte für neue Aufgaben. Für vorhandene Karten bleiben Titel, Beschreibung und Position erhalten. Jede Karte kann nur einmal im aktiven Plan zugeordnet sein.
3. **Karten und Ablauf übernehmen** erstellt alle neuen Karten und verknüpft die Vorgänger in einem Schritt. Bei einem Konflikt wird nichts teilweise übernommen. Fehlt die Antwort, verwende die angebotene Wiederholung. Sie nutzt dieselbe Anfragekennung.
4. Wähle eine Karte in der Grafik. Die Nummer verweist auf die tatsächliche Boardkarte. Bei fehlenden Ergebnissen oder Freigaben zeigt die Reihenfolge, welche Voraussetzung fehlt. Die Schrittwahl ist eine manuelle Spaltenaktion. Die Starts auf den Geräten der Mitglieder und die Ergebnisprüfung bleiben eigene Entscheidungen.
5. Während der Ablauf aktiv ist, bleiben seine Verbindungen geschützt und seine Karten außerhalb der lokalen Warteschlange. Ein Spaltenwechsel ändert den Kartenstand und kann einen erneuten Nachweis erforderlich machen.
6. Bei ausgeschalteter Warteschlange und freien Karten entfernt **Ablauf entfernen** die Ansicht. Karten und Abhängigkeiten bleiben bestehen. Prüfe bei Bedarf die Reihenfolge auf dem Board.

**Schritt als erledigt bestätigen** gilt für den ausgewählten Schritt und den angezeigten Kartenstand. Bei einer Agentenrolle brauchst du dafür einen erfolgreichen Lauf nach der Schrittwahl. Ein älterer Erfolg zählt auch dann nicht, wenn er zur selben Karte gehört. Für eine rein manuelle Aufgabe kann die Bestätigung durch einen Projekt-Admin die im Ablauf neu erzeugten Folgeaufgaben freigeben. Bereits vorher bestehende Abhängigkeiten und Prüfpflichten gelten weiter.

Wurde die Karte auf dem Board verschoben oder ihr Inhalt geändert, prüfe die Abweichung. **Schritte zurücksetzen** belässt die Karte in ihrer Spalte und verwirft den Schrittstand dieser Aufgabe. Abhängige Schritte brauchen eine neue Prüfung.

Für Teamvorlagen sind nur Spalten ohne automatischen Start zulässig. Eine Vorlage darf höchstens 192 KiB groß sein. Pro Projekt können bis zu 100 Vorlagen und übernommene Abläufe gemeinsam vorliegen. Bei einem älteren Server bleibt die bisherige Aufgabenplanung zugänglich.

## Workflow-Vorschlag mit Projektkontext

Unter **Workflows → Route mit einem Agenten entwerfen** wählst du einen aktiven Agenten mit Codex oder Claude Code, optional Modell und Denkstufe, und beschreibst das Ziel. Angeboten werden bei Codex die Stufen, die der lokale Katalog für dieses Modell nennt, bei Claude Code die festen Stufen des Programms, jeweils höchstens **Extra High**. Beim Wechsel des Agenten gelten wieder dessen Profilwerte. Die Seite erklärt die Route und trennt Planung, gespeicherten Entwurf und Ausführung. Die Datenfreigabe ist unter **Welche Projektdaten sieht der Agent?** aufklappbar. Erst ein Klick auf **Ablauf vorschlagen** ruft den Agenten auf. Der Aufruf erhält dein Ziel, den Projektnamen, die vorhandenen Spalten mit Namen, ID, Agentennamen und Autostart-Status, Titel und IDs von bis zu 300 aktiven Karten, die zum Ziel passenden zuerst, sowie die reguläre `README.md` aus dem Projektstamm, sofern sie höchstens 12.000 Byte groß und kein Symlink ist. Fehlt sie oder überschreitet sie das Limit, erhält das Modell nur einen Hinweis. Ein Kartentitel mit einem erkennbaren Zugangsschlüssel oder einem privaten Benutzerpfad bleibt hier. Andere Projektdateien, Kartenbeschreibungen und Agentenverläufe werden nicht mitgegeben.

Codex startet in einem temporären Arbeitsordner außerhalb des Projekts mit fester Read-only-Sandbox, ignorierter Nutzerkonfiguration, `--ephemeral` und einem Limit von 90 Sekunden, bei **Extra High** vier Minuten. Claude Code startet in einem ebensolchen Ordner mit denselben Fristen, ohne Werkzeuge, ohne deine Einstellungen und ohne gespeichertes Gespräch. Der Prompt geht über stdin. Damit hängt die Planung nicht davon ab, ob die Windows-Read-only-Sandbox dem CLI den Zugriff auf Projektdateien erlaubt. Das README wird als **nicht vertrauenswürdiger Projektinhalt** behandelt. Es gibt dem Modell Kontext, aber keine neuen Berechtigungen. Die Aufbewahrung beim Modellanbieter richtet sich nach dessen Dienst.

Der Vorschlag zeigt Karten und Spaltenroute zur Prüfung. **Vorschlag übernehmen** legt Karten und einen Workflow-Entwurf an; es startet noch keinen Agentenlauf. Der Planer ändert keine Projektdatei. Ein echter Codex-Test mit einem Marker, der nur im synthetischen README stand, prüft die Kontextübergabe. Claude Code ist bisher mit einem nachgebauten Programm geprüft. Andere CLI-Agenten brauchen einen eigenen geprüften lesenden Adapter.
