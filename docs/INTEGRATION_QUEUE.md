# Integrationswarteschlange

## Der Weg an der Karte

Im Reiter **Änderungen** steht oben eine Leiste mit genau einem nächsten Schritt. Sie bleibt beim Scrollen stehen. Dieselbe Leiste zeigt [Ergebnisse](RESULTS.md) beim Übernehmen.

| Lage | Nächster Schritt |
|---|---|
| Fertige Karte | **Übernehmen** merkt sie vor und lässt Git den Stand prüfen. Fehlt noch ein Commit, macht ihn Branchloom |
| Der Vergleich zeigt nur einen Teil | **Alles zeigen** |
| Das Projekt verlangt einen Test | Er startet nach **Übernehmen** von selbst. **Abbrechen** stoppt ihn |
| Zusammengeführt, aber das Projekt hat keinen Test | [**Ohne Test übernehmen**](G02_DIVERGENT_INTEGRATION.md#ohne-automatischen-test) nach einer Warnung |
| Der letzte Lauf wurde gestoppt | [**Trotzdem übernehmen**](#nach-einem-gestoppten-lauf) nach einer Warnung, oder **Neuen Lauf vorbereiten** |
| Der letzte Lauf ist gescheitert | **Neuen Lauf vorbereiten** |
| Test nicht bestanden | **Vom Agenten beheben lassen** oder **Test wiederholen** |
| Alles belegt | **Geprüft, jetzt übernehmen** schreibt ins Projekt. Ist das Ziel nicht `main` oder `master`, steht der Branch dabei |
| Eine Datei lässt sich nicht mitnehmen | Die Leiste nennt sie, **Ordner öffnen** |
| Das Ergebnis würde [offene Dateien im Projektordner](#offene-dateien-im-projektordner) überschreiben | Die Dateien stehen darunter, **Projektordner öffnen** |
| Im Projekt kam seitdem Neues dazu | Branchloom führt beide Stände [in einem eigenen Ordner](G02_DIVERGENT_INTEGRATION.md) zusammen und zeigt das Ergebnis |
| Karte und Projekt ändern dieselben Stellen | **Vom Agenten lösen lassen** oder selbst im Ordner |
| Git schreibt gerade eine andere Karte | Kurz warten, dann **Erneut prüfen** |
| Seit dem Ansehen kam etwas dazu | **Angesehen, weiter** nach dem neuen Vergleich |

Das sind meist zwei Klicks, mit und ohne Test. Der zweite ist die Erklärung, die gezeigte Änderung geprüft zu haben, und die Freigabe. Er lässt sich erst nach einem Moment drücken, damit ein Doppelklick ihn nicht auslöst. Die Knöpfe für den Agenten legen nur einen Auftrag im Feld der Karte ab, gestartet wird er von Hand.

**Abbrechen** stoppt einen laufenden Test und nimmt die Karte wieder aus der Reihe. Das Projekt und der Ordner der Karte bleiben, wie sie sind. Ein Ordner für die Zusammenführung verschwindet nur, wenn niemand darin gearbeitet hat. Bestätigung und Testergebnis dieses Versuchs gelten danach nicht mehr. Das geht auch, während die Automatik läuft: Eine Karte, mit der sie fertig ist, wartet auf dich. Gesperrt ist es nur, solange die Übernahme schon schreibt oder die Automatik selbst noch an der Karte arbeitet, zum Beispiel an ihrem Test. Für **Vom Agenten lösen lassen** und **Selbst lösen** gilt dasselbe.

Jede Karte geht für sich. Eine, die nicht weiterkommt, hält die anderen nicht auf.

## Offene Dateien im Projektordner

Wer im Projektordner gerade an etwas anderem arbeitet, kann trotzdem übernehmen. Geänderte, vorgemerkte und neue Dateien bleiben genau, wie sie sind, solange das Ergebnis sie nicht berührt. Das gilt für jeden Weg: eine Karte, mehrere Karten zusammen, die Automatik und [Ergebnisse aus dem Team](TEAM_MEMBER_HANDOFF.md).

- **Überschneidung:** Ändert oder löscht das Ergebnis eine offene Datei, bleibt es gesperrt, und die Leiste nennt die Dateien. Dabei gelten Namen als gleich, die sich nur in Groß- und Kleinschreibung unterscheiden, und auch ein Ordner, wo das Ergebnis eine Datei braucht, oder umgekehrt. Dasselbe gilt für Dateien, die Git ignoriert, wenn das Ergebnis dort eine neue anlegt.
- **Test:** Er läuft in einer eigenen Kopie und sieht die offenen Dateien nicht. Liegen welche im Projektordner, sagt die Leiste das beim Ergebnis des Tests dazu.
- Kann Git mitten im Schreiben nicht weiter, vergleicht Branchloom den Branch und die einzelnen Änderungen erneut. Neuere vorgemerkte Versionen überspringt es. Beim Wiederherstellen überschreibt es keine inzwischen angelegte Datei. Bleiben Abweichungen übrig, nennt die Meldung die betroffenen Pfade.
- Einen Konflikt, der im Projektordner noch offen ist, etwa nach `git stash pop`, muss jemand zuerst lösen. Vorher bewegt Git keinen Branch.

Die Freigabe und der Test beziehen sich auch auf den lokalen Zielstand. Branchloom prüft die von Git gemeldeten offenen Dateien anhand von Pfad, Status, Dateikennung, Größe und Zeitstempeln sowie die vorgemerkten Git-Objekte. Eine weitere Speicherung kann eine neue Vorschau, Prüfung und Freigabe erfordern, selbst wenn Git weiterhin nur „geändert“ anzeigt. Auch ältere Belege ohne Bezug zur Vorschau müssen erneuert werden.

Git kann ungespeicherte Eingaben in externen Editoren nicht erkennen. Speichere sie vor einer Übernahme und halte die automatische Übernahme an, wenn ein anderes Programm dieselben Dateien gleichzeitig schreibt. Branchloom kann fremde Programme während eines Git-Befehls nicht sperren.

## Nach einem gestoppten Lauf

Wer an einer fertigen Karte noch einen Lauf startet und ihn stoppt, verliert ihren Stand nicht. **Übernehmen** geht weiter bis zur Bestätigung und sagt dort: „Der letzte Lauf wurde gestoppt.“ Ob die Arbeit fertig ist, kann dann nur ein Mensch sagen, deshalb heißt der Knopf **Trotzdem übernehmen**. Ein Projekt-Test läuft vorher wie immer. Fehlt für einen zusammengeführten Stand auch noch der Test, nennt die Leiste beides.

- Hat der letzte Lauf im Projektordner gearbeitet, statt im Ordner der Karte, sagt die Leiste das genauso. Übernommen wird nur, was im Ordner der Karte liegt. Von selbst passiert das nicht mehr, weil ein weiterer Lauf [dort weitergeht, wo die Arbeit liegt](CARD_WORKSPACE.md).
- Die Bestätigung gilt nur für das, was die Leiste gesagt hat. Kommt danach ein anderer Lauf dazu, fragt sie neu.
- Von selbst geht so ein Stand nie ins Projekt, auch nicht mit bestandenem Test und eingeschalteter Automatik.
- Offene Dateien eines gestoppten Laufs sichert Branchloom nur beim **Übernehmen**, also nach dem Blick auf den Vergleich, nicht beim Vormerken.
- Mehrere Karten zusammen übernehmen geht weiter nur mit erfolgreich beendeten Läufen.
- Ist der letzte Lauf im Ordner der Karte gescheitert, bleibt die Übernahme gesperrt, bis ein neuer Lauf erfolgreich endet.

## Nach dem Übernehmen

Mit dem Übernehmen ist die Karte fertig. Das gilt für jeden Weg, also auch für mehrere Karten zusammen und für die Automatik:

- **Spalte:** Die Karte geht in die Spalte für fertige Arbeit. Branchloom erkennt sie am Namen, etwa **Done**, **Erledigt** oder **Abgeschlossen**, sonst am Symbol „Fertig“. Hat das Board keine, nimmt Branchloom die letzte Spalte, solange dort kein Agent eingestellt ist und ihr Name nicht nach Arbeit, Ideen oder Ablage klingt. Passt auch die nicht, bleibt die Karte liegen und ist als erledigt markiert. Eine Karte, die schon weiter rechts liegt, bleibt dort.
- **Ablauf:** Ein offener oder pausierter Workflow der Karte ist beendet und sagt „Mit dem Übernehmen beendet“. Wartete er nur noch auf den Blick eines Menschen, gilt dieser Schritt als bestätigt. Nicht gelaufene Schritte bekommen keinen erfundenen Beleg. Arbeitet der Workflow an mehreren Karten, geht er mit den anderen weiter.
- **Wartende Karten:** Karten, die auf diese gewartet haben, sind frei. Läuft die Automatik, beginnt die nächste von selbst.
- **Zurückziehen:** Wer die Karte nach links zieht, öffnet sie wieder, und wartende Karten warten wieder. Der Code bleibt im Projekt. Heraus nimmt ihn nur [**Zurücknehmen**](#zurücknehmen).

Liegen bleibt eine Karte, an der gerade ein Agent arbeitet, die nach der Übernahme schon jemand verschoben oder neu gestartet hat, oder deren Spalte eine Pflichtprüfung verlangt, die noch fehlt. Die Übernahme selbst gilt trotzdem.

Beim ersten Start mit dieser Fassung holt Branchloom das für früher übernommene Karten nach, solange ihr Commit noch im Projekt ist. Karten, die auf sie warten, gibt es dabei nicht frei. So setzt ein Update nichts in Gang.

## Zurücknehmen

Gefällt dir etwas Übernommenes nicht, nimmt **Zurücknehmen** es wieder aus dem Projekt. Der Knopf steht an der Karte neben **Ins Projekt übernommen** und unter [Ergebnisse](RESULTS.md#zurücknehmen).

1. Branchloom zeigt kurz, welche Dateien verschwinden, wieder wie vorher werden oder zurückkommen. **Genaue Änderungen ansehen** zeigt jede Zeile.
2. **Zurücknehmen** macht einen neuen Commit, der genau diese Änderung umkehrt. Der Verlauf von Git bleibt, wie er ist. Deshalb geht es auch, wenn das Ergebnis schon hochgeladen oder für alle freigegeben ist. Alle anderen bekommen den neuen Stand auf demselben Weg wie jede Übernahme.
3. Die Karte ist wieder offen und steht in der Spalte, aus der sie kam. Eine Karte, die inzwischen jemand verschoben hat, bleibt liegen.

**Doch wieder übernehmen** bringt die Änderung zurück, auch wenn der Ordner der Karte schon weg ist. Arbeitet der Agent an der Karte weiter, gehört das Zurückgenommene wieder zu ihrer Arbeit und geht mit der nächsten Übernahme zusammen ins Projekt.

- **Test:** Kam seit der Übernahme Neues dazu und hat das Projekt einen Test, läuft er zuerst in einer eigenen Kopie ohne die Änderung. Besteht er nicht, bleibt alles, wie es ist, und du kannst dich mit **Trotzdem zurücknehmen** bewusst anders entscheiden. Ohne Test sagt Branchloom, dass niemand geprüft hat, ob danach noch alles läuft.
- **Späteres baut darauf auf:** Hat eine spätere Karte dieselben Stellen geändert oder war sie als Folgekarte geplant, hält Branchloom an und nennt sie. Nimm zuerst die spätere zurück. Gehört die Änderung zu keiner Karte, steht der Titel ihres Commits da.
- **Offene Dateien:** Eigene offene Dateien im Projektordner bleiben, wie sie sind. Müsste Git eine davon überschreiben, passiert nichts, und Branchloom nennt sie.
- **Mehrere Übernahmen einer Karte:** Zurück geht die letzte. Was davor kam, bleibt im Projekt, und das steht dabei.
- **Anderer Branch:** Es geht nur, solange im Projektordner der Branch offen ist, in den übernommen wurde.
- **Roblox:** Eine gespeicherte Spieldatei (`.rbxl` oder `.rbxlx`) geht als ganze Datei auf den Stand davor. Was ein Agent [direkt in Roblox Studio](ROBLOX_STUDIO.md) geändert hat, steht nicht in Git und bleibt im Spiel.
- **Abbruch:** Wird die App mittendrin beendet, sieht sie beim nächsten Start nach, ob Git fertig war, und trägt den Rest nach.

Nach einer Zusammenführung von Hand, bei der Git die Änderung nicht mehr wiederfindet, gibt es nichts zurückzunehmen.

## Arbeit ohne Commit

Claude Code committet in einem automatischen Lauf meist nicht: Mit [Nur Dateien](WORKFLOW_STEPS.md#rechte-von-claude-code) darf es das nicht, sonst bittet der Startauftrag nicht darum. Die Arbeit liegt danach offen im Ordner der Karte. **Übernehmen**, **Diese Karte vormerken**, der automatische Test nach einem Lauf, die Prüfung durch einen Agenten und die gemeinsame Vorschau mehrerer Karten sichern sie deshalb zuerst selbst als Commit.

- Der Commit liegt nur auf dem Branch der Karte. Er heißt wie die Karte und trägt deinen Namen aus Git. Ist dort keiner eingerichtet, steht Branchloom darin. Git-Hooks des Projekts laufen dabei nicht. Der Agent bekommt keine zusätzlichen Rechte.
- **Übernehmen** sichert genau das, was der Vergleich zeigt. Hat sich im Ordner etwas geändert, zeigt Branchloom erst den neuen Vergleich.
- Gesichert wird nach einem erfolgreich beendeten Lauf, [nach einem gestoppten](#nach-einem-gestoppten-lauf) nur mit dem Blick auf den Vergleich, und nie, solange dort ein Agent arbeitet, eine Konfliktstelle offen ist oder ein fremder Git-Vorgang läuft. Hat Branchloom dort [einen Konflikt zum Lösen geöffnet](G02_DIVERGENT_INTEGRATION.md#konflikt), schließt das Sichern ihn ab.
- Nicht mitgenommen werden ein eigenes Git-Projekt im Ordner, mehr als 500 neue Dateien auf einmal und Dateien, die nur auf dieses Gerät gehören. Die Leiste nennt den Grund.
- Kann eine neue Datei Zugangsdaten enthalten, etwa `.env`, steht das neben der Bestätigung. Ohne diesen Blick auf den Vergleich, also beim Vormerken und in der Automatik, sichert Branchloom eine solche Karte nicht.
- **Abbrechen** lässt den Commit auf dem Branch der Karte. Die Arbeit bleibt damit erhalten, das Projekt unverändert.

**Reihenfolge und Regeln** darunter gilt für das ganze Projekt: die Liste der vorgemerkten Karten, das Testskript, die Automatik und die Ergebnismappe.

## Wenn die Karte eine Prüfung verlangt

Steht bei den Prüfern der Karte **Vor Abschluss erforderlich**, sagt die Zeile in **Änderungen** vor dem Übernehmen, welche Prüfung fehlt und wer sie macht. **Prüfung öffnen** führt zu den Prüfern dieser Karte. Der Agent kann prüfen und etwas dazu sagen, freigeben muss ein Mensch. Ist alles freigegeben und das Fenster zu, geht das Übernehmen von selbst bis zur letzten Frage weiter.

Eine Freigabe gilt für genau die Arbeit, die dabei vorlag. Macht der Agent danach weiter, schickt ein Mitglied ein neueres Ergebnis oder legt Branchloom offene Dateien erst beim Übernehmen als Commit ab, braucht es eine neue. Ist das Projekt inzwischen weiter, gilt die Freigabe auch für den zusammengeführten Stand, solange Git beides allein zusammenbringt. Nach einem gelösten Konflikt oder einer Änderung von Hand gilt sie dort nicht mehr. Der Test des Projekts bleibt in jedem Fall nötig.

## Was geprüft wird

Eine Karte mit erfolgreich beendetem oder gestopptem letztem Agentenlauf in ihrem gespeicherten Git-Worktree und Änderungen gegenüber dem Projekt lässt sich vormerken. Offene Dateien werden dabei zum Commit. Die Liste speichert die Reihenfolge, den Zielbranch, Karteninhaltsrevision, Quell- und Ziel-Commit und den aktuellen Zustand in der lokalen SQLite-Datei. Sie gilt projektübergreifend für dasselbe Git-Repository und denselben Zielbranch. Unabhängige Agenten in anderen Karten-Worktrees dürfen weiterarbeiten; ein Agent auf der betroffenen Karte oder im Ziel-Checkout sperrt die Übernahme.

Mit **Übernehmen** und **Erneut prüfen** liest Branchloom die Worktree- und Zielbasis erneut. Die vorhandene Git-Prüfung sperrt offene Dateien im Ordner der Karte, laufende Git-Vorgänge und [offene Dateien im Projektordner](#offene-dateien-im-projektordner), die das Ergebnis überschreiben würde. Ist das Projekt inzwischen weiter als die Karte, führt Branchloom beide Stände nach dem Klick in einem eigenen Ordner zusammen. Der neueste gespeicherte fehlgeschlagene Browser-QA-Bericht sperrt ebenfalls. Ein grüner QA-Bericht belegt nur den begrenzten Browser-Test und nicht die fachliche Freigabe oder die vom Dev-Server ausgelieferte Commit-Version. Der Nutzer kann Abnahmekriterien, QA und Diff-Review in derselben Karte sichten. Ein bewusst konfiguriertes npm-Skript kann in einem isolierten Checkout geprüft werden. Die optionale [Projekt-Queue](QUEUE.md) darf dieses Skript nach einem abgeschlossenen Kartenlauf selbst prüfen; Standard bleibt manuell.

**Geprüft, jetzt übernehmen** speichert die Diff-Erklärung und gibt genau diesen Stand frei. Ist für das Projekt ein Test konfiguriert, muss er vorher für diesen Stand bestanden sein. Der Hauptprozess prüft Karteninhaltsrevision, den letzten Worktree-Lauf, den neuesten QA-Status, Quell- und Ziel-Commit sowie den Zielbranch erneut. Erst dann reserviert er den einzigen Integrationsplatz für diesen Repository-Zielbranch und benutzt den bestehenden `git merge --ff-only`-Weg. Nur eine Übernahme, die gerade schreibt, sperrt dieses Ziel. Wartende Karten sperren sich nicht gegenseitig. Worktrees, Branches und nicht übernommene Änderungen bleiben erhalten. Für auseinandergelaufene Stände gilt [Mehrere Karten gleichzeitig übernehmen](G02_DIVERGENT_INTEGRATION.md). Das Zusammenführen ist noch keine Freigabe oder Übernahme. Einen Agenten zum Konfliktlösen startet die App nie von selbst.

Die Reservierung und der Git-Ausgang bleiben gespeichert. Wenn Branchloom zwischen dem Git-Erfolg und der Datenbankquittung beendet wird, vergleicht die Liste beim nächsten Öffnen den Quell-Commit mit dem echten Ziel-HEAD. Ein belegter Vorfahr wird als übernommen markiert, ohne Git erneut auszuführen. Ist der Ausgang nicht sicher überprüfbar, bleibt der Platz gesperrt; der Nutzer muss Git prüfen. Die Quittung vermerkt, ob die Übernahme manuell oder per Projekt-Automatik erfolgte. PR-Ausgang und die vollständige gemeinsame Änderungsmappe aus E01 sind noch offen. Ein ursprünglicher Kartenlauf und sein Code können nachträglich auseinanderfallen; die Git-Vorschau zeigt den aktuellen committeten Umfang, aber noch keinen signierten Ergebnisbeleg pro Commit.

Die laufende Übernahme speichert außerdem die Prozess-ID. Eine zweite Branchloom-Instanz lässt den Integrationsplatz belegt, solange der ursprüngliche Prozess lebt; sie interpretiert den noch unveränderten Git-HEAD nicht als Fehlschlag. Nach einem tatsächlichen Prozessende prüft die Wiederherstellung den gespeicherten Zielbranch direkt. Das funktioniert auch, wenn der Karten-Worktree inzwischen fehlt oder der Ziel-Checkout auf einen anderen Branch gewechselt wurde. Kann Repository oder Zielbranch nicht sicher gelesen werden, bleibt der Platz gesperrt. Die Warteschlangenreihenfolge, Kartenrevision und letzten Lauf-/QA-Signale werden unmittelbar in der Schreibreservierung erneut geprüft.

## Test- und Review-Belege

Der manuelle Übernahmepfad verlangt jetzt eine ausdrückliche Diff-Bestätigung für den vorbereiteten Quell-Commit, Ziel-Commit und Kartenstand. Der Vergleich mit Kommentaren steht dabei direkt unter der Leiste und muss vollständig sichtbar sein. Die Bestätigung speichert die drei Fingerabdrücke und ihren Zeitpunkt; sie belegt eine menschliche Erklärung, keine automatische Codequalität. Ändert sich einer der Stände, ist sie veraltet und muss erneuert werden.

Optional kann im Kartendrawer pro Projekt ein einzelner npm-Skriptname aus `package.json` hinterlegt werden, beispielsweise `test`. Die Leiste nennt das Skript und sagt, dass es Code aus dem Projekt ausführt. **Übernehmen** führt genau dieses Skript mit drei Minuten Zeitlimit aus, **Abbrechen** beendet es. Ein Test, der für denselben Stand schon rot war, startet erst mit **Test wiederholen** neu. Branchloom erstellt dafür einen temporären, vom Karten-Worktree getrennten Git-Checkout des vorbereiteten Quell-Commits. Falls vorhanden, bekommt der Test eine eigene Kopie der lokalen Pakete aus `node_modules`. Verknüpfungen nach außen verhindern das Kopieren. Der Kindprozess erhält eine begrenzte Umgebung ohne Modellschlüssel. Der letzte begrenzte Ausgabeteil, Exit-Code, Fingerabdruck des Haupt- und der impliziten `pre`-/`post`-Skripte, Quell-/Ziel-Commit, Kartenrevision, Start und Ende bleiben lokal gespeichert. Ein Skript mit Fehler, Timeout, geändertem Checkout oder inzwischen veränderter Basis gilt nicht als bestanden. Ein nach App-Abbruch noch als laufend gespeicherter Test wird als unterbrochen angezeigt und nicht neu gestartet. Ein konfiguriertes Skript muss für den **aktuellen** Stand bestanden sein, bevor der manuelle Merge freigegeben wird. Ohne konfiguriertes Skript bleibt der manuelle Pfad möglich, verlangt aber weiterhin die Diff-Bestätigung.

Die unmittelbare SQLite-Schreibsperre umfasst nach der dauerhaften Platzreservierung auch die letzte Prüfung von Karte, QA und Test-/Review-Belegen sowie den synchronen Fast-Forward. Ein zweiter App-Prozess kann zwischen dieser Prüfung und dem Git-Schritt keinen dieser SQLite-Stände verändern. Bei einem Absturz während des Git-Schritts wird nur diese zweite Transaktion zurückgerollt; die frühere dauerhafte Reservierung bleibt zur Git-Rekonstruktion erhalten. Externe Git-Änderungen bleiben über den bestehenden Vorschautoken und `--ff-only` gesperrt.

## Projekt-Automatik einschalten

Der Standard ist **manuell**. Konfiguriere zuerst an einer Karte unter **Änderungen**, **Reihenfolge und Regeln** ein npm-Integrationstest-Skript. Aktiviere danach **Nach aktuellen Belegen automatisch übernehmen** und bestätige die projektweite Git-Schreibberechtigung. Diese Einstellung bleibt in der lokalen Datenbank auch nach App-Neustart erhalten und kann am selben Schalter wieder ausgeschaltet werden. Ein konfiguriertes Testskript lässt sich erst entfernen, wenn der Automatikmodus aus ist. Während eine Projekt-Queue läuft, darf die automatische Integration nicht neu aktiviert und ihr Testskript nicht geändert werden. Pausiere die Queue, ändere die Regel und prüfe die Startvorschau erneut. Eine bereits aktive Automatik kann auch während des Laufs ausgeschaltet werden; danach lassen sich ihre Testskripteinstellungen ändern. Das Ausschalten verhindert weitere automatische Entscheidungen, stoppt aber keinen bereits begonnenen Git-Schritt und macht ihn nicht rückgängig.

Für jede Karte bleiben **Übernehmen** und **Geprüft, jetzt übernehmen** bewusst einzeln. Ist das Projekt angehalten, zeigt die Leiste danach **Freigegeben** mit dem Grund, und Branchloom übernimmt die Karte später von selbst. Sind beide Belege für genau dieselbe vorbereitete Quell-/Zielrevision und Kartenrevision aktuell, versucht der Hauptprozess ungefähr alle zehn Sekunden den ältesten bereiten Eintrag je Repository und Zielbranch zu übernehmen. Einträge mit einem Hindernis überspringt er. Hält der Git-Stand eine Karte auf, prüft er sie frühestens nach einer Minute wieder, denn währenddessen wartet die ganze App. Bereitest du die Karte neu vor, ist sie sofort wieder dran. Er prüft Belege, Kartenstand, Git-Checkouts, den aktuellen Branch, Projektpause und Reihenfolge vor der dauerhaften Reservierung und unmittelbar vor `git merge --ff-only` erneut. Ein anderer Branch, nicht committete Änderungen, ein fehlgeschlagener Test oder ein laufender Git-Vorgang hält die Übernahme an. Nach Neustart verhindert die gespeicherte Reservierung/Quittung eine zweite Übernahme desselben Commits. Die Kartenansicht aktualisiert den Zustand im Automatikmodus regelmäßig; manuelle Einzelübernahme bleibt möglich.

Dieser Modus automatisiert standardmäßig **nur den letzten Integrationsschritt nach menschlicher Diff-Prüfung und aktuellem Test**. Hat der Nutzer zusätzlich die Queue-Browser-QA aktiviert, verlangt die automatische Übernahme für eine beanspruchte Queue-Karte den gespeicherten passenden QA-Übergangsbeleg zu genau dem jüngsten npm-Test, Karten-Commit, freigegebenen Vorschauprofil und letzten Browser-Bericht. Sie wartet, wenn der QA-Lauf noch offen, fehlgeschlagen oder inzwischen durch einen neueren Bericht ersetzt ist. Manuelle Integration bleibt eine gesonderte bewusste Entscheidung. Der getrennte Queue-Testschalter kann einen Testbeleg erzeugen. Ohne weitere Freigabe ersetzt er keine menschliche Diff-Prüfung. Ein gesonderter schreibgeschützter Codex-Reviewer kann in der zeitlich begrenzten Queue ein eigenes Urteil abgeben; auch dieses Urteil beweist keine semantische Korrektheit. Es gibt keine Git-Konfliktlösung, PR oder Push. Fehlende oder veraltete Belege lassen die Karte zur Nachprüfung liegen. Die Browser-QA speichert einen Checkout-Stand, beweist aber noch nicht, welchen Commit ein Dev-Server tatsächlich ausgeliefert hat; sie reicht allein für Übernahme nicht aus.

**Gesonderter Nachtlauf-Schalter:** Unter Workflows kann ein Projekt nach eigener Bestätigung lokale Queue-Ergebnisse ohne einzelne menschliche Diff-Prüfung übernehmen lassen. Dafür müssen der freigegebene automatische Queue-npm-Test und die obige Integrationsregel aktiv sein. Die gewählte Workflow-Route braucht als letzten Schritt ein **Review-Gate** mit einer separaten Codex-Agentenvoreinstellung und Karten-Worktree. Fehlt es in einer alten Route, weist die Startvorschau auf die notwendige Änderung des Entwurfs hin; ein über eine ältere API begonnener Lauf darf nicht automatisch integrieren. Jeder Queue-Start braucht eine Endzeit bis höchstens 24 Stunden. Der Reviewer läuft mit `--sandbox read-only`, ohne Projekt-Metadaten- oder Browser-Bridge, und meldet sein Urteil in einer gesonderten finalen Codex-Nachricht. Branchloom akzeptiert den Positivmarker nur zusammen mit sauberem und unverändertem Git-Stand, demselben Quell-/Ziel-Commitpaar und genau dem aktiven Queue-Start. Nur ein erfolgreich beendeter Workflow mit diesem Beleg, passendem npm-Test und freigegebenem Skript darf lokal integriert werden. Ist die optionale Browser-QA aktiv, muss ihr aktueller Beleg ebenfalls vorliegen und der verwaltete Server gestoppt sein. Pausieren, Ausschalten, Ablauf der Frist, ein anderer Queue-Start, ein Mitgliederergebnis oder ein divergierter Integrations-Worktree sperren die Ausnahme. Der Git-Schritt bleibt `--ff-only`; der Ergebnisbeleg nennt den unabhängigen Agentenreview und den fehlenden menschlichen Einzelreview. Das Modellurteil garantiert keine Codequalität. Der Schalter gibt keinen Push frei.

Bei der gesondert freigegebenen Queue-Übernahme **ohne menschlichen** Einzelreview prüft Branchloom zusätzlich den gebundenen Commit-Bereich mit `git diff --check`. Meldet Git einen Whitespace-Fehler oder kann es den Diff nicht prüfen, bleibt die Karte blockiert und der Zielbranch unverändert. Die Prüfung erfolgt vor der Übernahme erneut. Sie erkennt keine Logikfehler, Geheimnisse oder fehlenden Tests; der separate Agentenreview ist ein Urteil, kein Beweis.
Eine fehlende, abgelaufene oder ungültig gespeicherte Queue-Endzeit sperrt diese Ausnahme ebenfalls; dann bleibt die menschliche Diff-Freigabe nötig.

## Ergebnismappe prüfen und kopieren

Im Kartendrawer öffnet **Ergebnismappe** auf Wunsch eine kompakte Projektübersicht: übernommene und noch offene Queue-Karten, gespeicherter Quell- und Zielstand, manuelle oder automatische Freigaberegel, zugehörige Diff- und Testbelege sowie der gespeicherte Blocker. Der letzte gespeicherte Browser-QA-Bericht je Karte erscheint mit Status, Viewport und Screenshot-Verfügbarkeit. Seine Git-Beobachtung wird nur dann als passend zum vorgemerkten Quell-Commit bezeichnet, wenn der saubere Karten-Worktree während des QA-Laufs denselben HEAD hatte und Kartenrevision sowie Queue-Fingerabdruck noch übereinstimmen. Ein anderer oder nicht belegbarer Stand bleibt entsprechend gekennzeichnet. **Auch ein passender Checkout beweist nicht, welche Codeversion der Dev-Server ausgeliefert hat.** Für übernommene Karten prüft Branchloom beim Öffnen neu, ob ihr Quell-Commit noch Vorfahr des aktuellen Zielbranch-Commits ist. Ein später zurückgesetzter Branch wird als **nicht mehr im aktuellen Ziel** angezeigt; bei fehlendem Repository oder unklarer Prüfung steht **nicht prüfbar**. Die historische SQLite-Quittung wird dadurch nicht still überschrieben. Die Übersicht lässt sich erst nach bewusstem Klick als Markdown in die Zwischenablage kopieren; dabei werden Titel und Blocker als einzeiliger Text maskiert. Sie enthält höchstens die 200 neuesten Queue-Einträge und nennt die Zahl ausgelassener älterer Einträge. Sie ist ein lokaler Ergebnisbericht, keine signierte Attestation und keine öffentliche PR. Nur beim erneuten Vormerken einer bereits integrierten Karte mit neuem Quellstand oder geänderter Kartenrevision archiviert Branchloom den ersetzten Versuch atomar mit Review und allen gespeicherten npm-Testquittungen. Derselbe Quellstand und dieselbe Kartenrevision sind nur dann idempotent, wenn der frühere Übernahme-Commit noch im aktuellen Ziel enthalten ist; ein Zielbranch-Rücksprung ermöglicht erneute Vormerkung desselben Quellstands. Blockierte und noch laufende Queue-Einträge werden nicht archiviert. Die Ergebnismappe zeigt höchstens 200 frühere Versuche getrennt vom aktiven Queue-Stand; ältere werden gezählt. Browser-QA ist derzeit nicht an eine Integrationsversuchs-ID gebunden; historische Versuche zeigen daher ausdrücklich keinen zugeordneten QA-Bericht. Die Oberfläche und der Markdown-Export zeigen derzeit nur den jüngsten npm-Test je früherem Versuch; alle alten Testquittungen einschließlich begrenztem Ausgabeausschnitt bleiben im lokalen SQLite-Snapshot erhalten, sind aber dort noch nicht einzeln über die UI zu öffnen. Ein nachträglich zurückgesetzter Zielbranch darf bei identischer Quelle erneut vorgemerkt werden, weil der vorherige Übernahme-Commit nicht mehr im Ziel enthalten ist. Bei Mitglieder-Transfers bleibt zusätzlich die bestehende Bedingung bestehen, dass der Host-Zielbranch exakt auf der reservierten Transfer-Basis steht; ein identischer Transfer nach echter Übernahme wird vor einer neuen Vormerkung abgelehnt, nach einem Ziel-Rewind aber frisch geprüft. Bereits vor diesem Schritt gelöschte Versuche lassen sich nicht wiederherstellen.

## Lokalen Klickpfad prüfen

`npm run smoke:g02` baut die App und startet ein verborgenes Electron-Fenster mit einem isolierten synthetischen Git-Projekt. Der Lauf merkt zwei Boardkarten vor und geht mit der ersten den Weg der Leiste: Übernehmen, ein konfiguriertes `npm`-Skript im separaten Checkout, Bestätigung. Vor der Bestätigung darf es weder eine Diff-Erklärung noch eine Übernahme geben. Die zweite Karte ist danach auseinandergelaufen. Sie wird zusammengeführt, einmal mit **Abbrechen** verworfen und im zweiten Anlauf geprüft und übernommen. Kein Schritt darf dabei in einem eigenen Fenster nachfragen. Der Test verwendet weder reale Projekte noch Zugangsdaten.

Für die lokale UI-Abnahme gibt es `npm run smoke:g02-auto`. Der separate synthetische Electron-Lauf prüft den ausgeschalteten Standardschalter, die Testkonfiguration, das Warten auf die Bestätigung eines Menschen trotz bestandenem Test, die behaltene Freigabe während der Projektpause, den automatischen Fast-Forward danach und die gespeicherte Quittung in einer neu geöffneten SQLite-Instanz. Er verwendet ein temporäres Git-Repository und keine echten Projekte.

Der manuelle `smoke:g02`-Lauf öffnet nach der ersten Übernahme die Ergebnismappe und prüft die sichtbaren beiden Karten, den Git-Nachweis und die gespeicherten Review-/Testbelege. Der gezielte Backend-Test prüft außerdem den Stand nach App-Neustart und zeigt einen später zurückgesetzten Zielbranch als nicht mehr nachweisbar.
