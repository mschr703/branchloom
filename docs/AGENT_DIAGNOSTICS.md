# Agenten auswählen und einrichten

Unter **Agenten → Deine Agenten für Gespräche** zeigt jede Zeile, welcher Agent antwortet. Mit **Agent wählen** und **Speichern** änderst du die Zuordnung direkt. Das startet keinen Auftrag. Für freie Ideen, Designgespräche und die Workflow-Planung unterstützt Branchloom derzeit aktive Codex-Agenten. Die Rolle im Profil beschreibt den Agenten. Sie weist ihm keine Aufgabe zu.

Der **Workflow-Standard** gilt auf diesem Gerät projektübergreifend, auch für Projektfragen und Aufgabenklärung. Die Zeile nennt auch Modell und Denkstufe, wenn sie dort festgelegt sind. Beim Agentenwechsel entfallen alte Modell- und Aufwandsvorgaben. Für Ideen oder Design kannst du in einem Projekt einen anderen Agenten wählen. **Standard nutzen** stellt die Vererbung wieder her. In einem geteilten Projekt bleibt die Auswahl an dein Teamkonto auf diesem Gerät gebunden. Der Team-Manager ist getrennt davon eingerichtet.

## Programm installieren oder vorhandenen Pfad auswählen

Ein neues Gerät hat bereits Profile für Codex, Claude Code, Gemini CLI und Antigravity CLI. Öffne eine Karte oder **Agenten**. Die App sucht die eingetragenen Programme auf diesem Gerät, ohne sie zu starten. **Programm gefunden** bestätigt nur den Pfad. **Pfad erneut prüfen** aktualisiert das Ergebnis sofort. Für die vier Standardbefehle kann die App den letzten Pfadbefund bis zu 15 Sekunden wiederverwenden.

**Vorhandenen Pfad wählen** öffnet die Dateiauswahl. Prüfe den Programmpfad vor dem Speichern. Beim Wechsel des Anbieters aktualisiert die App den Standardbefehl. Eigene Angaben zu Pfad, Argumenten und Modell überprüfst du vor dem Wechsel. Änderungen an einem lokalen Profil gelten auch in anderen Projekten, die es verwenden.

## Ein Profil für die Aufgabe wählen

Für Karten sind alle vier Anbieter und eigene Programme möglich. Im lokalen Board gilt zunächst die gespeicherte Zuordnung der Spalte. Auf einer Teamkarte wählst du beim ersten Mal selbst ein Profil. Die App merkt sich die Entscheidung für dein Teamkonto und Projekt auf diesem Gerät. Fehlt das Programm später, bleibt die Auswahl erkennbar. Für Teamläufe und Workflow-Schritte benötigt ein eigenes Programm ein Argument mit `{prompt}`. Prüfe auch die Arbeitskopie und die Freigabe für den Agentenstart.

Für die **Planung** von Workflows ist Codex erforderlich. Die einzelnen Schritte können andere Profile verwenden. Mit aktiviertem **Design-Skill** benötigt auch das Designgespräch eine lokal verfügbare Standardinstallation von Codex und ein für die isolierte Prüfung geeignetes Profil. Eigene Startoptionen können diese Auswahl verhindern. Wähle dann unter **Agenten** ein passendes Profil für Design, ohne den allgemeinen Workflow-Standard zu ändern.

Unter Windows bietet **Installieren** für [Codex CLI](https://developers.openai.com/codex/cli/) und [Claude Code](https://code.claude.com/docs/en/overview) eine Installation über [Microsoft WinGet](https://learn.microsoft.com/en-us/windows/package-manager/winget/install) an. Der Bestätigungsdialog zeigt Anbieter, Quelle und Befehl für dein Windows-Konto. Die Aktion verwendet die genaue Paketkennung `OpenAI.Codex` oder `Anthropic.ClaudeCode` aus der Quelle `winget`. Bestehende Installationen werden nicht aktualisiert. Branchloom akzeptiert keine Lizenzbedingungen für dich. Fehlt WinGet, erfordert ein Paket eine weitere Bestätigung oder scheitert die Installation, folge der verlinkten Anleitung.

Für [Antigravity CLI](https://antigravity.google/docs/install/) und [Gemini CLI](https://geminicli.com/docs/get-started/) führt die Anleitung direkt zum Anbieter. Google [stellt Gemini CLI auf Antigravity um](https://geminicli.com/). Prüfe, welchen Zugang dein Konto unterstützt.

## Anmeldung und Prüfung

Öffne **Beim Anbieter anmelden** und führe den angegebenen Befehl in einem neuen Terminal aus. Melde dich direkt beim Anbieter an. Zugangsdaten gehören weder in den Profilnamen noch in die Argumente.

Der Befehl ist kurz, zum Beispiel `claude auth login`, wenn das Programm im Suchpfad steht. Sonst nennt er den vollen Pfad des gefundenen Programms. Manche Installationen tragen ihren Ordner unter Windows nicht in den Suchpfad ein, etwa `%USERPROFILE%\.local\bin` bei Claude Code. Auch bei einem npm-Paket mit eigenem PowerShell-Skript nennt Branchloom den Pfad, weil Windows Skripte oft sperrt. Ein Befehl mit `&` am Anfang braucht PowerShell. **Kopieren** übernimmt ihn unverändert.

Nach einer erfolgreichen WinGet-Installation prüft Branchloom die Programme erneut. Nach einer manuellen Installation wählst du **Programme prüfen**. Bei einer bestätigten Version von Codex oder Claude prüft **Anmeldung prüfen** den Rückgabewert von [`codex login status`](https://developers.openai.com/codex/cli/reference/) oder [`claude auth status`](https://code.claude.com/docs/en/cli-reference). Der Vorgang läuft ohne Profilargumente in einem temporären Verzeichnis und liest keine Kontodaten aus der Programmausgabe. Nach zwölf Sekunden bricht die Prüfung ab. Prüfe bei anderen Programmen die Anmeldung in der jeweiligen CLI.

Eine gemeldete Anmeldung belegt keinen Zugriff auf ein bestimmtes Modell. Die Prüfung sendet keine Modellanfrage.

## Versionsprüfung

Mit **Agenten → Programme prüfen** fragst du die Versionen von Codex, Claude Code, Gemini CLI und [Antigravity CLI](ANTIGRAVITY_CLI.md) ab. Das Zeitlimit beträgt acht Sekunden, bei Antigravity 20 Sekunden. Pro Anbieter und identischem Befehl läuft `--version` einmal. Deaktivierte Profile werden übersprungen. Für eigene oder umbenannte Programme prüft die App nur den Pfad.

**CLI geprüft** bedeutet, dass die Versionsprüfung gelang. **CLI gefunden** bedeutet, dass der Programmpfad vorhanden ist, ohne das Programm auszuführen. **Programm nicht gefunden**, **Zeitlimit** und **Prüfung fehlgeschlagen** unterscheiden fehlende Dateien von einer hängenden oder gescheiterten Versionsprüfung.

Unter Windows wird ein unterstützter `codex.cmd`-Verweis der offiziellen WinGet-Installation vor der Prüfung eng auf die native Codex-EXE aufgelöst. Branchloom führt die Batch-Datei dabei nicht aus; abweichende oder manipulierte Batch-Inhalte bleiben gesperrt.

Diese Prüfung meldet sich nicht bei einem Konto an, testet keinen Modellzugang und beweist keinen erfolgreichen Agentenlauf. Ein wirklicher Lauf beginnt erst, wenn eine Karte oder ein Workflow ausdrücklich gestartet wird. Die UI zeigt keine ungefilterte Fehlerausgabe des geprüften Programms.

## Bisherige Aktionen aus echten Sitzungen

Unter **Agenten → Bisherige Aktionen** wählst du ein gespeichertes Profil. Branchloom zeigt für vier einzelne Schritte den letzten lokal gespeicherten Beleg oder **Offen**:

- **Start:** Ein Karten-Agent wurde als lokaler PTY-Prozess gestartet. Das bestätigt weder Anmeldung noch eine erfolgreiche Antwort.
- **Eingabe:** Eine manuelle Eingabe wurde an das laufende PTY geschrieben. Ob die CLI sie verstanden oder ans Modell gesendet hat, bleibt offen.
- **Stopp:** Nach einem ausdrücklichen Stopp wurde das Ende des PTY-Prozesses beobachtet. Ein bloßer Stoppklick ohne Prozessende wird nicht als Beleg gezeigt.
- **Resume:** Ein ausdrücklich gewählter Codex-Resume-Aufruf wurde als neuer PTY-Prozess gestartet. Ob das richtige Gespräch in der CLI erfolgreich geladen wurde, muss im Terminal geprüft werden. Andere Adapter haben derzeit keinen implementierten Resume-Pfad.

Die Tabelle führt nur Zeitpunkt und Sitzungskennung, keine Eingabetexte oder Terminalausgaben. Alte Sitzungen werden nicht rückwirkend als Beweis gedeutet. Ein geänderter Agententyp, Programmpfad, Modellwert oder Startargumente löschen die bisherigen Belege dieses Profils; während eines Laufs sind solche Änderungen gesperrt. Eine bloße Umbenennung erhält sie. **Erkennung erneut starten** liest die Belege neu. Diese Ansicht startet selbst keinen Agenten und erzeugt keine zusätzliche Modellanfrage. Für einen echten Modell-/Resume-Test ist weiterhin ein bewusst gestarteter Kartenlauf nötig.

## Profil löschen

**Bearbeiten → Profil löschen** nimmt ein Profil aus allen Listen. Frühere Läufe behalten Namen und Verlauf. Wird das Profil noch gebraucht, bleibt es bestehen und Branchloom nennt jede Stelle: einen laufenden Agenten, eine Spalte oder einen Workflow, jeweils mit Projekt. Unter **Gelöschte Profile** holst du es unverändert zurück.
