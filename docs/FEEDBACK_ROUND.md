# Feedback-Runde

Du benutzt deine App oder testest dein Spiel, redest dabei und nimmst Bilder auf. Am Ende liegen daraus Entwürfe für Karten bereit, mit deinen Worten und den Bildern. Schon Geplantes bekommt keine zweite Karte.

## Eine Runde machen

1. Klicke oben auf das Symbol mit den Tonwellen und dann auf **Runde starten**. In einem schmalen Fenster steht **Feedback-Runde** in den Schnelleinstellungen. Beim ersten Mal brauchst du ein [Sprachmodell](VOICE.md#einmal-ein-sprachmodell-laden).
2. Eine kleine Leiste liegt über allen Fenstern. Ihre fünf Punkte bewegen sich, wenn das Mikrofon dich hört. Bleiben sie still, kommt kein Ton an. Steht dort **Schreibt nicht mit**, kommt dein Ton an, wird aber gerade nicht zu Text. Bilder gehen trotzdem. Halte dann kurz an und prüfe das [Sprachmodell](VOICE.md#einmal-ein-sprachmodell-laden). Du kannst die Leiste verschieben, sie merkt sich ihren Platz. Einen Klick darauf merkt dein Spiel nicht, es behält die Tastatur.
3. **F4** oder der Fotoknopf nimmt ein Bild von dem Bildschirm auf, auf dem der Mauszeiger steht. Ein Bild entsteht nie von selbst. Die Leiste ist nicht darauf.
4. Das Bild liegt drei Sekunden klein unten rechts. Klickst du darauf, öffnet es sich groß, und du kannst etwas einkreisen oder frei zeichnen. Reden geht dabei weiter. Enter behält die Zeichnung, Esc verwirft sie. Klickst du nicht, wird das Bild so gespeichert, wie es ist.
5. **Fertig** beendet die Runde. Eine Zeichnung, die noch offen ist, bleibt dabei erhalten. Branchloom kommt nach vorn und zeigt die Entwürfe.

Die Pause in der Leiste schaltet das Mikrofon ab. Bilder gehen auch dann. Eine Runde hat höchstens 60 Minuten Ton und 30 Bilder. Zur gleichen Zeit läuft nur eine.

Die Taste änderst du unter **Einstellungen > Tastenkürzel** bei **Bild in der Feedback-Runde**. Sie gilt am ganzen Computer, aber nur während einer Runde. Belegt ein anderes Programm sie schon, nennt die Leiste keine Taste. Der Fotoknopf geht immer.

## Aus dem Gesagten werden Karten

Vor dem Start wählst du, wer die Karten schreibt: ein Profil mit Codex CLI oder Claude Code, oder niemand. Der Agent bekommt den Text der Runde, verkleinerte Bilder, die Titel auf dem Board und offene Ideen aus dem Ideenraum. In einem Projekt auf diesem Gerät sieht er auch Anfänge der Beschreibungen. Er arbeitet ohne Werkzeuge und außerhalb des Projektordners. Er legt nichts an, er macht nur Vorschläge.

| Abschnitt | Was darin steht |
| --- | --- |
| Entwürfe | Titel, Beschreibung, deine genauen Worte und die Bilder. Alles lässt sich ändern, abwählen und jedes Bild entfernen. |
| Noch ohne Karte | Was der Agent keiner Karte zugeordnet hat. |
| Schon geplant | Die vorhandene Karte oder Idee und was du dazu gesagt hast. |
| Nicht als Karte | Worte, die kein Wunsch waren, etwa „Ich hole mir kurz einen Kaffee“. |
| Nicht an den Agenten gegeben | Sätze, die nach Zugangsdaten aussehen. |
| Alles, was du gesagt hast | Der ganze Text mit der Zeit. |

**Als Karte** macht aus einem Eintrag trotzdem einen Entwurf. Erst **Karten anlegen** legt etwas an. Kein Agent startet dadurch, außer du wählst selbst eine Spalte, die Agenten startet. Danach löscht Branchloom die Runde, auch was ohne Karte geblieben ist.

Klappt der Agent nicht, zum Beispiel am Nutzungslimit, bleibt die Runde liegen. Du kannst es noch einmal versuchen, einen anderen Agenten nehmen oder mit **Ohne Agent sortieren** Karten nach der Zeit der Bilder bilden. **Weiter aufnehmen** hängt an dieselbe Runde an.

Lies die Texte, bevor du anlegst. Das Sprachmodell verhört sich, vor allem bei Namen. Der Agent gleicht solche Stellen mit den Bildern und dem Board ab, sicher ist das nicht.

Mit dem auf diesem Gerät aktiven Plugin **Studio Models** und einem zugeordneten Spiel siehst du hier **Roblox Studio**. Vor der Runde oder in der Durchsicht kannst du [Fehler und Bild aus dem Testspiel holen](ROBLOX_STUDIO.md#fehler-aus-dem-testspiel-als-karten). Das Öffnen des Fensters liest keine Konsole und nimmt kein Bild auf. Wenn du das Plugin entfernst, bleiben deine Entwürfe und Bilder erhalten.

## Was der Agent an der Karte bekommt

Die Karte zeigt die Bilder unter **Bilder vom Testen**. Startest du dort einen Agenten, bekommt er sie mit deiner Zeichnung und dem, was du dazu gesagt hast. In der [Vorschau vor dem Start](CARD_CONTEXT.md#was-der-agent-beim-start-bekommt) heißt der Teil genauso und lässt sich abwählen. Claude Code darf die Bilder lesen, aber nicht ändern. In einem Projekt auf diesem Gerät bekommt ein Lauf, der nur prüft, sie nicht.

## Im Cloud-Projekt

Die Karten entstehen für alle, mit deinen Worten in der Beschreibung. **Die Bilder bleiben auf deinem Computer.** Andere Mitglieder sehen sie nicht, und nur ein Agent, den du hier startest, bekommt sie.

Karten mit Beschreibung legen Owner und Admins an, die Pläne annehmen und Agenten starten dürfen. Wer das nicht darf, erfährt es vor der Runde. Spalten, die Agenten starten, stehen nicht zur Wahl. Bricht die Verbindung beim Anlegen ab, legt **Rest anlegen** nur an, was noch fehlt.

## Was gespeichert wird

- **Ton:** nie als Datei. Aus der Stimme wird auf diesem Computer Text.
- **Text und Bilder der Runde:** auf diesem Computer, bis du Karten anlegst oder die Runde verwirfst. Die Bilder liegen unter `feedback-pictures` im Datenordner der App.
- **Bilder an Karten:** dort, bis du sie entfernst oder die Karte endgültig löschst.

Schließt sich Branchloom mitten in der Runde, sind Text und Bilder bis dahin noch da. Was gerade erst gesagt wurde, kann fehlen. Sperrst du den Computer oder geht er schlafen, hält die Runde an und geht erst auf deinen Klick weiter.

## Grenzen

- Ein Spiel im exklusiven Vollbild kann die Leiste verdecken. Im Fenster oder im randlosen Vollbild liegt sie darüber.
- Ein Bild zeigt den ganzen Bildschirm, also auch andere Fenster darauf. Entferne es in der Durchsicht, wenn etwas darauf ist, das kein Agent sehen soll. Vorher hat es der gewählte Agent schon gelesen. Mit **Niemand, nur nach Zeit sortieren** geht nichts an einen Agenten.
- Geprüft ist der Ablauf unter Linux mit künstlicher Stimme und einem nachgebauten Agenten. Ein echtes Mikrofon neben einem laufenden Spiel und Windows sind noch nicht geprüft.
