# Lokaler Browser für Kartenagenten

## Seiten lesen

Unter **Einstellungen → Browser-Automation** kann ein Projekt eine einzige Entwicklungsadresse wie `http://127.0.0.1:5173` freigeben. Aus **Agenten** und der manuellen **Webvorschau** führt ein Link zu dieser Einstellung. Agenten nutzen dafür einen eigenen, leeren Browser von Branchloom; Chrome, Edge und persönliche Profile sind nicht verbunden. Standardmäßig ist alles aus. Nur neu gestartete Kartenläufe des Projekts erhalten bei aktiviertem und erreichbarem lokalen Dienst einen zufälligen Token. Die Freigabe überlebt einen Neustart, der Token nicht. Eine Änderung oder Sperre der Freigabe entzieht laufenden Sitzungen die Fähigkeit sofort.

Ein Agent kann einen Pfad unter dem gespeicherten Ursprung öffnen und Seitentitel sowie bis zu 12.000 Zeichen sichtbaren Text lesen. Pro Kartenlauf sind höchstens 20 Aufrufe möglich, nur einer gleichzeitig; jede Seite hat 15 Sekunden Ladezeit. Die CLI bekommt Endpunkt und Token nur als Prozess-Umgebungsvariablen. Der Startauftrag erklärt die Bedienung ohne Token. Die App kann nicht erzwingen, dass ein Modell den Aufruf tatsächlich macht, und andere CLI-Sandboxen können lokalen HTTP-Zugriff sperren.

Jede Prüfung verwendet eine neue nicht persistente Electron-Sitzung. Sie teilt keine Cookies, Logins, Tabs oder Profile mit der menschlichen **Webvorschau**. Nur GET/HEAD an den exakt freigegebenen `127.0.0.1`-Ursprung sind erlaubt. POST, andere Domains, Pop-ups, Downloads und Browser-Berechtigungen sind gesperrt. Der Seitenleser klickt nicht, füllt nichts aus und sendet nichts. Mehr geht nur mit den einzelnen Rechten im nächsten Abschnitt. Eine eigene lokale Seite kann bereits bei GET einen Seiteneffekt auslösen; freigegeben werden sollte deshalb nur ein vertrauenswürdiger Dev-Server. Ausgelesener Seiteninhalt gilt als unvertrauenswürdige Quelle.

Die UI zeigt klar, ob eine Änderung nur vorbereitet oder gespeichert ist. Ein nicht verfügbarer Dienst macht die gespeicherte Freigabe nicht wirksam. Fehlende Seiten und Entzug während des Ladens melden Fehler statt eines angeblich erfolgreichen Ergebnisses. Beim Codex-Resume wird der Token erneut vergeben, aber die Bedienanleitung nicht automatisch als neue Nachricht wiederholt.

## Schritte einzeln erlauben

Lesen ist die Grundlage. Darüber hinaus schaltest du jedes Recht für sich ein. Alles ist aus, bis du es ankreuzt und speicherst, und gilt nur für dieses Projekt und genau diese Adresse.

| Recht | Was der Agent damit kann |
|---|---|
| Lesen | Eine Seite der Adresse frisch öffnen und Titel, sichtbaren Text und Bedienelemente sehen. |
| Zu anderen Seiten gehen | In derselben offenen Seite zu einem anderen Pfad wechseln, auch über Links und Formulare. |
| Neu laden | Die offene Seite noch einmal laden. |
| Klicken | Ein sichtbares Element anklicken. Die Seite darf dabei Daten an diesen lokalen Server senden. |
| Felder ausfüllen | Den Inhalt eines Feldes ersetzen oder eine Option wählen. Auch dabei darf die Seite Daten an den lokalen Server senden. |
| Weitere Adressen | Die Seite darf zusätzlich von genau genannten Adressen laden. Leer heißt nur lokal. Daten sendet sie nie an Adressen außerhalb dieses Geräts. |

Eigenes JavaScript kann ein Agent nicht ausführen, dafür gibt es keinen Schalter. Passwort- und Dateifelder sieht er nur dem Namen nach, ihr Inhalt wird nicht gelesen und sie lassen sich weder anklicken noch ausfüllen.

Die Seite darf nicht mehr als der Agent. Führt ein Klick ohne das Recht „Zu anderen Seiten gehen“ auf eine andere Seite, bleibt die alte stehen und der Agent erfährt, dass der Wechsel gesperrt ist. Neue Fenster, Downloads, Dialoge und Browser-Berechtigungen sind immer gesperrt. Wechselt eine Seite ihren Inhalt nur per Skript, ohne zu laden, gehört das zum Klick.

**Wann Rechte enden:**

- Eine andere Adresse oder ein anderer Port schaltet alles wieder aus. Die alten Rechte kommen auch mit der alten Adresse nicht zurück.
- Ohne Lesen gilt keines der anderen Rechte, und sie bleiben aus, wenn du Lesen später wieder erlaubst.
- Jedes Speichern beendet den Zugriff laufender Agenten sofort und schließt ihre Seite. Neu gestartete Kartenläufe bekommen die neuen Rechte.
- Gehört der Port inzwischen zur Vorschau einer anderen Karte, bleibt er gesperrt, auch beim Lesen.
- War die Adresse die Vorschau dieser Karte, endet der Zugriff mit ihr, auch mitten im Lauf. Ein Neustart der Vorschau bekommt meist einen neuen Port, den du dann neu freigibst. Was später unter der alten Adresse antwortet, erreicht dieser Lauf nicht mehr.

Jeder Lauf hat höchstens eine offene Seite mit einer neuen Sitzung im Arbeitsspeicher. Sie schließt mit dem Lauf und nach fünf Minuten ohne Schritt. Auf dem Gerät können fünf solche Seiten gleichzeitig offen sein, also so viele, wie in einem Projekt höchstens Karten parallel laufen. Pro Lauf sind 60 Schritte möglich, einer nach dem anderen.

An der Karte zeigt **Browserschritte des Agenten** im Reiter **Testen** unter der Vorschau, was der Agent im neuesten Lauf wirklich getan hat und was gesperrt war. Die Liste schreibt Branchloom selbst. Eingegebener Text steht nicht darin, nur seine Länge. Gespeichert werden die letzten 500 Schritte auf diesem Gerät.

### Für Entwickler

Der Agent sendet `POST` an `$BRANCHLOOM_AGENT_BROWSER_URL/step` mit einem JSON-Objekt: `open` und `navigate` mit `path`, `reload`, `click` mit `state` und `element`, `type` zusätzlich mit `text`. Jede Antwort enthält Titel, Text, `state` und nummerierte `elements`. Eine Nummer gilt nur zusammen mit dem neuesten `state`. `blocked` nennt, was die Seite wollte und nicht durfte. Ein nicht erlaubter Schritt endet mit 403, ein veralteter oder unmöglicher mit 409.

## Offline-Kopie gemeinsam bedienen

Diese optionale Bedienung beschränkt sich unter Windows auf eine eigens gestartete lokale Kartenvorschau. Der Agent kann eine Seite weiterblättern oder einen Abschnitt aufklappen lassen. Du siehst jeden Vorschlag und erlaubst ihn einzeln. Für diese Sitzung bleibt der normale Seitenleser ausgeschaltet. Weder der Desktop noch persönliche Browserprofile, Dev-Konten oder Anmeldedaten gehören zur Freigabe.

1. Starte die Kartenvorschau über die Karte und warte, bis sie bereit ist. Gib in den Browser-Einstellungen genau ihren Ursprung `http://127.0.0.1:Port` frei. Verwende nur ein eigenes Projekt ohne private Inhalte. Schon ein lokaler GET kann beim Server eine Aktion auslösen.
2. Speichere die Karte, wähle ein unverändertes Standardprofil und aktiviere den Karten-Worktree. Wähle **Nur die Offline-Kopie mit dem Agenten bedienen** und prüfe die Adresse vor dem direkten Start. Bei abgewiesener Auswahl ist der Start gesperrt. Warteschlangen, Teamprojekte, eigene Programme, abweichende Profilargumente und wiederaufgenommene Sitzungen sind für diesen Weg ausgeschlossen.
3. Öffne **Vorschau mit dem Agenten bedienen** bei der Kartenvorschau und lade die Offline-Kopie. Branchloom prüft die Zugehörigkeit des lokalen Servers vor und nach dem Abruf. Einmalig lädt es den HTML-Einstieg `/` ohne Cookies oder Weiterleitungen. Die vereinfachte Ansicht bildet Text und native Aufklappabschnitte neu. Skripte, Seitenstile, aktive Links und fremde Ressourcen bleiben außen vor. Seiten mit Formularen, Anmeldungen oder eingebetteten Dokumenten sind ungeeignet. JavaScript-Anwendungen können leer bleiben.
4. Prüfe die Liste und wähle **Für diesen Lauf freigeben**. Die CLI darf die Abschnittsnamen und Zustände sowie die Position abrufen. Das Bild und der übrige Seitentext bleiben lokal. Jeder Schritt erfordert **Einmal erlauben**. Die sichtbaren Abschnitte werden vor dem Aufklappen erneut geprüft. Bei **Selbst übernehmen** verfällt ein offener Vorschlag. Der Agent erhält währenddessen keinen Seitenstand und kann die Kopie nicht bedienen. Der übrige CLI-Prozess läuft weiter.
5. Blättere oder öffne Abschnitte und gib die Kopie mit einer kurzen Notiz zurück. Die CLI der ursprünglichen Sitzung muss Notiz und Zustand einmalig abholen und die Rückgabe mit der zugehörigen Quittung bestätigen. Ein anderer Lauf desselben Profils darf sie nicht erhalten. Der Beleg unterscheidet bereit, abgeholt, bestätigt, abgebrochen und abgelaufen. Eine Bestätigung belegt den Empfang durch den lokalen Client. Was das Modell verarbeitet hat, lässt sich daraus nicht ableiten.

Die Bedienung ist auf acht Vorschläge je Kopie, fünf Minuten und 160 Protokollaufrufe je Lauf begrenzt. Ohne offene Ansicht endet die Freigabe. Schließen, Entzug, Beenden der Vorschau, Wechsel der Kartenversion oder des Profils und Sitzungsende sperren die Kopie. Nach einem Neustart bleibt nur der lokale Beleg mit Zeit, Karte, Sitzung, Position, geöffneten Abschnittsnummern und Prüfsummen. Der Beleg speichert weder Notiztext noch Bild, HTML oder Token. Ein CLI-Anbieter kann empfangene Texte in seinem eigenen Verlauf aufzeichnen. Ein CLI-Profil mit gesperrtem Loopback-Zugriff kann die Notiz nicht abholen.

### Schritte in der Offline-Kopie vorführen

Nach **Selbst übernehmen** kannst du **Vorführung beginnen** wählen. Erst ab diesem Klick merkt sich die Kopie bis zu fünf deiner Schritte. Blättere oder öffne und schließe sichtbare Abschnitte mit den angebotenen Schaltflächen. Die Liste zeigt die Reihenfolge, die Abschnittsnummern und die Positionen. Mit **Schritte verwerfen** löschst du die Folge und bleibst an der aktuellen Stelle.

**In der Kopie nachspielen** stellt die anfängliche Scrollposition und die aufgeklappten Abschnitte in genau dieser Kopie wieder her und wiederholt die Schritte einmal. Dabei wird die Seite kein zweites Mal geladen. Branchloom vergleicht unter anderem die Position, die Höhe der Seite sowie die sichtbaren und geöffneten Abschnitte vor und nach jedem Schritt. Bei einer Abweichung bricht die Prüfung ab und die Kopie schließt sich. Eine Übereinstimmung belegt nur den Verlauf in der vereinfachten Kopie. Für einen Test der laufenden Anwendung gibt es die getrennte [Fehlerprüfung an der Karte](BUG_REPLAY.md).

Nach erfolgreichem Nachspielen ergänzt **Schritte in die Notiz übernehmen** auf Wunsch eine nummerierte Kurzfassung ohne Abschnittsnamen. Eine zu lange Notiz bleibt unverändert. Du kannst den Text vor der Rückgabe bearbeiten. **Vorführung beenden** entfernt die Liste, bereits eingefügter Text bleibt im Entwurf. Erst **Mit Notiz zurückgeben** stellt die sichtbare Notiz und den freigegebenen Seitenstand im selben Lauf bereit. Die Schrittfolge selbst bleibt flüchtig und wird weder dem Agenten als Steuerbefehl angeboten noch im Beleg gespeichert.

### Prüfen

`npx vitest run --maxWorkers=1 tests/main/agent-preview.test.ts tests/renderer/agent-preview.test.tsx tests/main/agent-browser.test.ts tests/renderer/agent-browser-settings.test.tsx` prüft die getrennten Berechtigungen, den lokalen Rückkanal, SQLite-Belege und die Bedienelemente. Nach dem Hauptprozess-Build verwendet `npx electron scripts/smoke-agent-preview.cjs` ein verstecktes Testfenster mit synthetischer Seite und temporärem Profil. Der Test umfasst keine Anmeldung oder echte Modellnutzung.

## Nachweis und Grenzen

`npx vitest run tests/main/agent-browser.test.ts tests/renderer/agent-browser-settings.test.tsx tests/renderer/browser-view.test.tsx` prüft Ursprung/Pfad, gesperrten Standard, Persistenz, HTTP-Grenzen, Entzug, einen echten synthetischen Node-CLI-Aufruf und die UI-Texte. Ein zusätzlicher echter Electron-Lauf mit synthetischem lokalen HTTP-Server las Titel/Text und blockierte einen von der Seite gestarteten POST. Der allgemeine Quell-Electron-Smoke bestand. Die einzelnen Rechte prüfen `tests/main/agent-browser-rights.test.ts`, `tests/main/agent-browser-steps.test.ts`, `tests/renderer/agent-browser-rights.test.tsx` und `tests/renderer/agent-browser-step-list.test.tsx`. Nach dem Hauptprozess-Build bedient `npx electron scripts/smoke-agent-steps.cjs` eine künstliche Seite in echtem Electron, ohne ein Fenster zu zeigen. Ein echter Modellaufruf an einem bestehenden Dev-Projekt und eine verpackte Windows-App sind für diese Erweiterung noch nicht separat geprüft.
