# Stand eines Pull Requests an der Karte

Unter **Pull Request** zeigt eine Karte, was GitHub über ihren Pull Request sagt. Das ist nur eine Anzeige. Branchloom gibt nichts frei, ändert keine Regel und führt nichts zusammen. **Auf GitHub öffnen** führt zur Seite, auf der das geht.

Gelesen wird mit deiner Anmeldung in der GitHub CLI (`gh`). Branchloom fragt GitHub erst, wenn du **Stand abrufen** drückst, und speichert den Stand nicht. Nach einem Neustart oder einem Fehler steht dort kein alter Stand.

## Welcher Pull Request gemeint ist

Das Repository folgt dem Basisbranch der Karte, sonst dem der [Git-Vorgaben](GIT_DEFAULTS.md), sonst `origin`. Gesucht wird nach dem Branch der Karte unter den 120 zuletzt geänderten Pull Requests. Es zählen nur Branches aus Repositories, die im Projektordner als Server eingetragen sind. Ein gleichnamiger Branch aus einem fremden Fork wird nicht zugeordnet.

Mit **Pull Request zuordnen** wählst du selbst einen, mit seiner Nummer oder seiner Adresse, auch aus einem fremden Fork. Die Zuordnung gilt für diese Karte und dieses Repository auf diesem Gerät. Arbeitet die Karte später mit einem anderen Repository, gilt sie dort nicht.

## Was die Zeile oben sagt

Es steht immer das Erste da, was im Weg ist:

| Anzeige | Bedeutung |
| --- | --- |
| **Übernommen**, **Geschlossen** | Der Pull Request ist erledigt. |
| **Konflikt** | GitHub kann den Stand nicht zusammenführen. |
| **Prüfung fehlgeschlagen** | Eine verlangte Prüfung ist nicht bestanden. Verlangt das Repository keine, zählen alle. |
| **Änderungen gewünscht** | Jemand mit Zugriff auf das Repository hat das zuletzt so entschieden. |
| **Entwurf** | Noch nicht zur Prüfung freigegeben. |
| **Review fehlt** | Es fehlen nötige Zustimmungen, oder es hat noch niemand zugestimmt, auch wenn GitHub keine verlangt. |
| **Prüfung läuft**, **GitHub prüft noch** | Das Ergebnis steht noch aus. |
| **Hinter …** | Der Pull Request braucht erst den neuen Stand des Zielbranches. |
| **Von GitHub blockiert** | GitHub nennt den Grund nur auf der eigenen Seite, zum Beispiel offene Anmerkungen oder fehlende Codeowner. |
| **Bereit** | Zustimmung und Prüfungen liegen vor, und GitHub selbst sieht kein Hindernis. |

Darunter steht, ob der Arbeitsordner der Karte denselben Commit hat und ob dort noch Änderungen ohne Commit liegen.

## Ausnahmen

Unter **Einstellungen → Git** lässt sich **Zeigen, ob für mich eine Ausnahme möglich ist** einschalten. Oben steht weiter **Review fehlt**. Darunter steht, ob dein Konto die fehlende Zustimmung übergehen dürfte. Branchloom fragt das bei jedem Abruf neu und nur, wenn sonst nichts fehlt. Zeigt GitHub deinem Konto die Regeln nicht, steht das dort, statt dass Branchloom rät. Eine Ausnahme ersetzt kein Review.

## Automatisch erneuern

Mit **Stand automatisch erneuern** in denselben Einstellungen liest Branchloom den Stand alle zwei Minuten, solange die Karte offen und das Fenster sichtbar ist. Voreingestellt ist das aus.

## Prüfung

`npx vitest run tests/main/card-pull-request.test.ts tests/renderer/card-pull-request.test.tsx` verwendet künstliche Antworten von GitHub, ohne Netzwerk und ohne echtes Konto.
