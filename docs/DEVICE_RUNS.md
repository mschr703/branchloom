# Läufe auf diesem Gerät

**Läufe auf diesem Gerät** zeigt laufende, wartende und pausierte Aufträge aller lokalen Projekte. Der Einstieg steht unten in der Seitenleiste, im schmalen Fenster unter **Schnelleinstellungen**. Jeder Eintrag führt direkt zu seinem Lauf, seiner Route, seiner Warteschlange oder zur offenen Frage des Agenten. Angezeigt werden nur gespeicherte Zustände, keine geschätzten Fortschritte.

## Eigene Obergrenze

**Höchstens gleichzeitig** begrenzt die Agentenläufe dieses Computers auf 1 bis 16. Ohne Auswahl gilt nur die Einstellung des Projekts. Die Grenze liegt in der lokalen Datenbank, bleibt nach einem Neustart erhalten und wird nicht auf andere Geräte oder Teammitglieder übertragen. Sie ist kein Tariflimit eines Anbieters. Die Einstellung steht auch unter **Einstellungen → Agentenläufe**.

- Es gilt immer der kleinere Wert aus Gerät und Projekt. Die Übersicht nennt je Projekt den wirksamen Wert und woher er kommt. Die [To-do-Warteschlange](QUEUE.md#mehrere-karten-gleichzeitig) hält so viele Karten am Laufen, wie das Projekt erlaubt, und wartet, wenn dieser Computer keinen Platz mehr hat.
- Eine niedrigere Zahl bricht keinen laufenden Agenten ab. Neue Arbeit wartet, bis genug Plätze frei sind.
- Ein angeforderter Stopp belegt seinen Platz bis zum tatsächlichen Prozessende.
- Teamläufe dieses Computers zählen mit. Liegt ihre Karte nicht auf diesem Gerät, nennt die Übersicht keinen Titel. Gespräche mit dem Projektmanager und Planungsentwürfe zählen nicht mit. Eine lokale Prüfung der Datentypen ohne Agenten belegt keinen Platz.

## Warten

Workflow-Schritte und Warteschlangen, denen nur ein freier Platz fehlt, warten in der Reihenfolge ihrer Anmeldung. Die Karte bleibt dabei in ihrer Spalte und es entsteht kein Fehler. Sobald ein Platz frei wird, startet der nächste passende Auftrag, auch aus einem anderen Projekt. Ist nur das eigene Projekt voll, hält das die anderen Projekte nicht auf. Das gilt auch für einen Schritt, der seine Karten nacheinander bearbeitet: Bei voller Projektgrenze endete er früher mit einem Startfehler und einer Pause, jetzt wartet er und startet von selbst. Einen Workflow, den du selbst angehalten oder dessen Lauf du gestoppt hast, startet ein freier Platz nicht wieder. Vor dem Start gelten alle Prüfungen erneut. Hat sich eine geprüfte Karte währenddessen geändert, pausiert der Schritt zur neuen Prüfung.

Startest du selbst einen Agenten an einer Karte, während alle Plätze belegt sind, kannst du [auf den nächsten freien Platz warten](PARALLEL_RUNS.md#starten-sobald-ein-platz-frei-ist). Dein Start kommt dann vor den wartenden Workflow-Schritten und Warteschlangen dran. Der Autostart eines Teams, das auf diesem Computer liegt, wird bei voller Grenze mit dem Grund abgelehnt und nicht vorgemerkt.

Nach einem Neustart läuft nichts von selbst weiter. Wartende Routen sind dann pausiert und brauchen eine bewusste Fortsetzung. Die einzige Ausnahme sind Gespräche, die [am Nutzungslimit](#nach-dem-nutzungslimit-weiterarbeiten) warten.

## Branchloom schließen

Agenten enden zusammen mit Branchloom. Läuft beim Schließen des Fensters noch einer, fragt Branchloom deshalb nach und nennt ihre Zahl. Teamläufe und Prüfer zählen mit, ein Testlauf ohne Agenten nicht. **Beenden und schließen** beendet zuerst die Teamläufe und gibt ihre Karten im Team frei. Das dauert höchstens zehn Sekunden, was bis dahin nicht gemeldet ist, holt der nächste Start nach. Was die Agenten schon geändert haben, bleibt in ihren Ordnern. Ohne laufenden Agenten schließt Branchloom ohne Frage.

Antwortet die Oberfläche nicht, fragt nach drei Sekunden ein Fenster des Betriebssystems. Beim Herunterfahren und Abmelden fragt Branchloom nicht.

## Computer wach halten

**Computer wach halten, solange Agenten arbeiten** ist ausgeschaltet, bis du es wählst. Den Schalter findest du unter **Einstellungen → Agentenläufe** und noch einmal in **Projektlauf prüfen**, dem letzten Schritt vor dem Start der [Automatik](QUEUE.md). Er gilt sofort und für alle Projekte auf diesem Computer. Der Bildschirm darf ausgehen.

- Solange auf diesem Gerät ein Agent läuft, geht der Computer nicht von selbst in den Ruhezustand.
- Dasselbe gilt, solange ein Lauf auf das Ende seines Nutzungslimits wartet und danach [von selbst weitergeht](#nach-dem-nutzungslimit-weiterarbeiten). Entscheidest du selbst, wie es weitergeht, hält dieser Lauf den Computer nicht wach.
- Danach bleibt der Computer noch eine Viertelstunde wach. In dieser Zeit testet die Automatik die fertige Karte und bereitet die nächste vor. Dann gilt wieder das Verhalten des Betriebssystems.

Zuklappen, der Netzschalter und ein leerer Akku lassen sich damit nicht verhindern. Auf Akku kann Windows einen Laptop auch bei eingeschaltetem Schalter schlafen legen.

## Pause bei offener Frage

**Bei offener Frage pausieren** ist ausgeschaltet, bis du eine Zeit von 1 bis 240 Minuten wählst. Die Auswahl gilt nur für diesen Computer. Branchloom prüft drei Dinge getrennt und zeigt sie in der Übersicht: die letzte Ausgabe, die Zeit der offenen Frage und den geplanten Pausenzeitpunkt.

- Pausiert wird nur, wenn der Agent eine [Frage gemeldet](AGENT_QUESTIONS.md) hat, sie noch beantwortet werden kann und danach so lange keine Ausgabe kam. Jede Ausgabe beginnt die Zeit neu. Stille ohne Frage, zum Beispiel bei einem langen Test, ist nie ein Grund.
- Vorher muss feststehen, dass sich genau dieses Gespräch fortsetzen lässt. Das ist heute nur bei interaktiven Codex-Läufen möglich. Branchloom liest dafür die Kopfzeile der lokalen Codex-Aufzeichnungen und verlangt genau ein passendes Gespräch in diesem Ordner.
- In allen anderen Fällen läuft der Agent weiter und die Übersicht nennt den Grund: anderer Agent, Einzellauf, laufender Workflow oder laufende Warteschlange, Team-Absprache, geänderte Karte oder geänderter Arbeitsordner, nicht gesendeter Text im Terminal oder ein nicht eindeutiges Gespräch.
- Die Pause beendet den Prozess des Agenten. Seine offenen Hintergrundbefehle enden dabei wie bei einem Stopp. Der Platz wird erst nach dem bestätigten Prozessende frei.

Ein pausierter Lauf gilt weder als fertig noch als fehlgeschlagen. Er bleibt auch nach einem Neustart in der Übersicht, an der Karte und unter den offenen Agentenfragen stehen. **Fortsetzen** öffnet dasselbe Gespräch in einer neuen Sitzung und stellt die Frage dort wieder zur Antwort bereit. Das zählt als neuer Lauf und braucht einen freien Platz. **Nicht fortsetzen** an der Karte beendet die Pause ohne neuen Lauf. Von selbst geht nichts weiter.

## Nach dem Nutzungslimit weiterarbeiten

**Automatisch fortsetzen** ist eingeschaltet, bis du es in dieser Übersicht oder unter **App & Projekt** ausschaltest. Die Auswahl gilt nur für diesen Computer. Beim ersten laufenden Agenten mit Codex oder Claude Code weist Branchloom einmal darauf hin.

Erreicht ein interaktiver Codex-Lauf sein Nutzungslimit, beendet Branchloom den wartenden Prozess, speichert das Gespräch und gibt den Platz frei. Die Karte zeigt dann zum Beispiel **Geht um 15:45 Uhr weiter**. Der Hinweis unten rechts nennt dieselbe Zeit und führt mit **Karte öffnen** dorthin. Zu dieser Zeit, eine Minute nach dem Ende des Limits, öffnet Branchloom dasselbe Gespräch in einer neuen Sitzung. Codex bekommt nur einen kurzen Satz, dass es weitergeht. Der Auftrag wird nicht neu gesendet. Rechte, Modell und Denkstufe kommen aus dem Gespräch und werden nicht erweitert.

Ein interaktiver Lauf mit Claude Code wartet selbst. Ab Version 2.1.234 macht Claude Code nach dem Limit in seinem offenen Terminal weiter, und Branchloom lässt diesen Lauf in Ruhe. Das regelt Claude Code mit seiner eigenen Einstellung `autoContinueAtUsageLimit`, nicht dieser Schalter. Endet das Terminal oder Branchloom vorher, ist auch das Warten vorbei.

- **Jetzt fortsetzen** beginnt sofort. **Nicht fortsetzen** beendet das Warten ohne neuen Lauf. Das Gespräch eines interaktiven Laufs bleibt an der Karte und lässt sich später von Hand fortsetzen.
- Der Computer und Branchloom müssen zu dieser Zeit an sein, dabei hilft [Computer wach halten](#computer-wach-halten). War die App geschlossen oder hat der Computer geschlafen, geht ein überfälliges Gespräch erst zwei Minuten nach dem Öffnen oder Aufwachen weiter. So bleibt Zeit zum Abbrechen.
- Höchstens drei Fortsetzungen folgen von selbst aufeinander. Danach fragt Branchloom.
- Branchloom fragt auch beim Wochenlimit, wenn der Anbieter keine Uhrzeit nennt, wenn ein Guthaben aufgebraucht ist, wenn die Karte inzwischen verschoben oder geändert wurde und wenn das Fortsetzen nicht klappt. Diese Entscheidungen stehen auch in den Benachrichtigungen.
- Die Fortsetzung zählt als neuer Lauf. Ist kein Platz frei, wartet sie auf den nächsten.
- Startet jemand die Karte vorher neu oder archiviert sie, entfällt die geplante Fortsetzung.

### Workflows und Warteschlange

Ein Schritt mit Codex oder Claude Code in einem Workflow oder in der Warteschlange geht genauso weiter: im selben Gespräch und mit demselben kurzen Satz. Der Workflow pausiert bis dahin und zeigt die Uhrzeit. Die Karte bleibt in der Warteschlange und gibt ihren Platz so lange ab. Neue Karten mit demselben Anbieter beginnen erst nach dem Limit, andere laufen weiter. Warten nur noch Karten am Limit, hält die Warteschlange mit ihnen an und geht danach mit ihnen weiter. Eine geplante Fortsetzung gilt nicht als Fehler und steht nicht unter Entscheidungen.

- Eine [Arbeitsrunde](WORKFLOW_PLANNING.md#lokale-arbeitsrunde-starten) wartet nicht. Sie endet am Limit und geht danach nicht von selbst weiter.
- Damit ein Schritt weitergehen kann, behält das Programm sein Gespräch auf diesem Computer. Ist das automatische Fortsetzen ausgeschaltet, setzt Branchloom keines davon fort, und Codex speichert für neue Schritte keines.
- Claude Code nennt Limit und Uhrzeit am Ende seines Laufs. Branchloom merkt sich dazu die Kennung des Gesprächs und ruft danach `claude --resume <ID> -p` mit denselben Rechten, demselben Modell und derselben Denkstufe auf. Das geht nicht mit `--no-session-persistence` oder `--output-format text` im Profil. Gibt das Profil selbst ein Gespräch vor, zum Beispiel mit `--session-id` oder `--continue`, startet der Schritt gar nicht, und Branchloom nennt die Option, die du entfernen musst.
- Hat sich die Beschreibung geändert und du setzt den Schritt fort, bekommt dasselbe Gespräch den neuen Auftrag vollständig. Hat sich der Arbeitsordner geändert, beginnt ein neues Gespräch.
- Endet die Warteschlange vor dem Ende des Limits oder sollte sie ihren Agenten zur Endzeit stoppen, fragt Branchloom. Hast du den Ablauf oder die Warteschlange inzwischen selbst angehalten, bleibt es dabei.
- Nach **Nicht fortsetzen** beginnt **Schritt erneut starten** ein neues Gespräch mit dem ganzen Auftrag.
- Bei Codex umfasst der Verbrauch der Fortsetzung das ganze Gespräch. Der Lauf, der am Limit endete, zeigt keinen eigenen, weil Codex dafür keinen meldet. Claude Code meldet jeden Lauf einzeln.

### Was noch nicht von selbst weitergeht

Branchloom liest Limit und Uhrzeit nur aus der lokalen Codex-Aufzeichnung dieses Laufs oder aus der Ausgabe von Claude Code und fragt kein Konto ab. Ein interaktiver Codex-Lauf muss dafür mindestens zehn Sekunden still sein, und sein Gespräch muss wie bei der Pause eindeutig feststehen. Andere Agenten, Karten mit Team-Absprache, unabhängige Reviews, Nacharbeitsrunden, Schritte einer Arbeitsrunde und einzelne Läufe aus einem Gespräch setzt Branchloom nach einem Limit nicht von selbst fort. Für sie gilt weiter, was die CLI meldet.

## Übrig nach dem Lauf

Stürzt die App ab oder wird sie hart beendet, kann ein Agent ohne sie weiterlaufen. Branchloom merkt sich deshalb beim Start eines Laufs die Prozess-ID, das Programm und die Startzeit. Nach dem App-Start und nach jedem Laufende vergleicht es diese Angaben mit den Prozessen des Computers. Gelesen werden nur Nummer, Elternprozess, Startzeit und Programm. Aufrufzeilen werden nicht gespeichert.

- **Agentenprozess läuft noch** steht nur dort, wo Prozess-ID, Startzeit und Programm zusammenpassen und das Laufende nicht schon bestätigt ist. Diesen Prozess kannst du mit **Beenden** und einer zweiten Bestätigung schließen. Direkt davor prüft Branchloom ihn erneut, damit eine inzwischen neu vergebene Prozess-ID nichts anderes trifft. Bis dahin startet die Karte keinen neuen Agenten.
- **Gehört möglicherweise zu diesem Lauf** nennt alles andere: Server, Terminals und Befehle, die der Agent gestartet hat, oder einen Prozess, dessen Programm nicht passt. Branchloom beendet sie nicht. Beim Beenden des Agenten bleiben sie ebenfalls stehen.
- Codex- und Claude-Sitzungen, die du selbst außerhalb von Branchloom geöffnet hast, werden weder gezeigt noch beendet, auch nicht im selben Projektordner. Dasselbe gilt für den gemeinsamen Hintergrunddienst von Codex.

Übriggebliebene Prozesse zählen nicht zur Obergrenze dieses Geräts. Ist der Agent selbst schon beendet, nennt Branchloom nur Prozesse, die nachweislich zu seiner Laufzeit entstanden sind. Nicht jedes System bewahrt diese Angabe auf. Dann fehlt der Hinweis. Eine leere Liste ist also kein Beweis, dass kein Server mehr läuft.

## Zu offenen Fragen springen

**Automatisch hinspringen** unter **App & Projekt**, Bereich **App**, ist ebenfalls ausgeschaltet. Eingeschaltet wechselt Branchloom zu einer neu gemeldeten Frage, die ein laufender Agent noch annehmen kann. Es springt nicht, solange ein Eingabefeld den Fokus hat, ein Dialog offen ist oder du in den letzten Sekunden getippt, geklickt oder gescrollt hast. Ungespeicherte Arbeit bleibt stehen, ohne Nachfrage. Jede Frage löst höchstens einen Wechsel aus, und die nächste folgt erst, wenn die gezeigte erledigt ist. Das Fenster drängt sich nicht vor andere Programme.
