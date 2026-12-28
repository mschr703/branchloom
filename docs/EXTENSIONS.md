# Erweiterungen

**Projektoptionen → Erweiterungen** zeigt in einem breiten Fenster, was Branchloom ergänzt. Auf schmalen Fenstern liegt der Eintrag in den Schnelleinstellungen oben rechts.

Links steht oben, was installiert ist, und darunter die Bibliothek, aus der du etwas aussuchst.

| Installiert | Bedeutung |
| --- | --- |
| **Für alle im Projekt** | gilt bei jedem, der im Teamprojekt mitarbeitet |
| **Nur für mich** | gilt nur auf diesem Gerät, die anderen sehen es nicht |

Ohne Team gibt es nur **In diesem Projekt**. Darunter stehen deine [eigenen Bausteine](BUILDING_BLOCKS.md), die du in jedes Projekt mitnehmen kannst.

| Bibliothek | Inhalt |
| --- | --- |
| **Skills** | Anleitungen, die Claude Code und Codex bei einer passenden Aufgabe lesen |
| **Plugins** | Funktionen von Branchloom, die einen eigenen Zugriff brauchen |
| **Rollen** | feste Aufträge für einen Agenten |
| **Prüffragen** | Fragen, auf die Fachagenten achten |

## Skills

Die Bibliothek ist nach Bereichen geordnet: Design, Sicherheit, Qualität, Code und Roblox. **Pakete** fassen Skills zusammen, die zusammen passen. Beim Anlegen eines Projekts schlägt das [Startpaket](STARTER_PACK.md) passende vor. Unter **Aus GitHub** stehen bekannte Sammlungen. Dort gibst du auch die Adresse eines beliebigen öffentlichen Repositorys ein.

Vor dem Installieren zeigt Branchloom:

- Quelle und Lizenz
- die feste Fassung, die sich nicht von selbst ändert
- jeden Text, den die Agenten lesen
- welche Dateien wegbleiben, zum Beispiel Programme und Bilder

Danach wählst du **Für alle im Projekt** oder **Nur für mich**. Für alle legen Owner und Admins fest. Ein Skill für alle gilt sofort bei jedem Mitglied, ohne Klick. Jedes Gerät lädt den Text selbst von der Quelle und vergleicht ihn mit der Prüfsumme aus dem Projekt. Weicht er ab, wird nichts installiert.

Hat ein Skill keine Lizenz, die das Weitergeben erlaubt, installierst du ihn nur für dich. Verbietet sie das Kopieren, lädt Branchloom ihn nicht.

**Neue Fassung** erscheint, wenn die Bibliothek einen neueren Text hat. Branchloom tauscht ihn nie von selbst aus. Du siehst zuerst, was sich ändert, und bestätigst dann. **Zurückgezogen** heißt: Diese Fassung ist gesperrt, Agenten bekommen sie nicht mehr.

### So bekommen Agenten die Skills

Beim Start legt Branchloom die Texte in einen eigenen Ordner auf dem Gerät, außerhalb des Projekts. Der Startauftrag nennt nur Name, kurze Beschreibung und Ort. Den ganzen Text liest der Agent erst, wenn er zur Aufgabe passt. Claude Code darf dort lesen, aber nichts ändern. Vor jedem Start stellt Branchloom die geprüften Texte wieder her.

Ein Skill ist nur eine Anleitung. Er ändert weder die Aufgabe noch die Rechte des Agenten. Programme daraus lädt und startet Branchloom nicht. Trotzdem steuert der Text, was ein Agent tut: Lies ihn, bevor du ihn für alle freigibst.

Die Vorschau **Das bekommt der Agent** nennt die Skills ebenfalls. Andere Agenten als Claude Code und Codex bekommen sie nicht.

### Woher die Bibliothek kommt

Branchloom bringt einen Grundkatalog mit. Mit Internet liest die App dazu den Katalog aus [branchloom-plugins](https://github.com/mschr703/branchloom-plugins). So erscheinen neue Skills ohne neue App. Fehlen Internet oder Katalog, gilt der letzte bekannte Stand.

Der Katalog nennt nur Quelle, feste Fassung und Prüfsumme. Programmcode kommt nie daraus. Ein älterer Katalog ersetzt keinen neueren.

Vor einer Veröffentlichung übernimmt `node scripts/update-skill-catalog.mjs <library.json>` den aktuellen Stand als Grundkatalog.

## Plugins

Plugins sind fest in der App eingebaut und haben feste Zugriffe. Fremde Plugins lassen sich nicht installieren.

**Studio Models** zeigt Modelle in den Ergebnissen. Wenn du auf diesem Gerät auch [ein Spiel in Roblox Studio auswählst](ROBLOX_STUDIO.md#einrichten), stehen dir drei weitere Aktionen zur Verfügung.

- In der [Feedback-Runde](FEEDBACK_ROUND.md) kannst du auf Klick die Konsole lesen und ein Bild aus dem laufenden Testspiel holen.
- Beim Speichern eines [Bausteins](BUILDING_BLOCKS.md) kannst du die Auswahl aus dem Studio-Explorer übernehmen.
- In [Erstellen](CREATIONS.md#einen-sound-bei-roblox-finden) und auf Karten kannst du nach Roblox-Sounds suchen und Links hinzufügen.

Die Installation bei einem anderen Teammitglied genügt dafür nicht. Wenn du das Plugin ausschaltest oder entfernst, bleiben gespeicherte Inhalte und die Spielzuordnung erhalten. Die Aktionen verschwinden auch, wenn der Katalog die Version zurückzieht oder eine neue Freigabe verlangt. Die Rechte für Agentenläufe in Studio stellst du getrennt ein.

**Für alle im Projekt** macht ein Plugin zur Pflicht. Trotzdem erlaubt es jeder auf seinem eigenen Gerät selbst. Wer das noch nicht getan hat, kann hier keine Agenten starten. Lesen, Karten bearbeiten und chatten geht weiter. Zur Wahl stehen **Zulassen und installieren** oder **Team verlassen**.

Owner und Admins sehen beim Plugin, wer noch fehlt. Mit **Pflicht zurücknehmen** arbeiten alle sofort weiter. Den Owner selbst betrifft das nie. Verlangt ein Projekt eine neuere Version, müssen alle neu bestätigen.

## Rollen und Prüffragen

Branchloom bringt fertige Inhalte mit:

- **Rollen:** Nutzertester und Prüfer.
- **Prüffragen:** Design, Datenschutz und Sicherheit, Qualität und Architektur. In einem Teamprojekt stehen dort nur Design sowie Datenschutz und Sicherheit, weil der Manager nur diese beiden nutzt. Kann der Manager auf diesem Gerät nicht laufen, bleibt Design für das Designgespräch.

**Einrichten** öffnet unter **Agenten** das passende Formular, schon ausgefüllt. Erst wenn du dort bestätigst, gilt es. Was das Projekt schon nutzt, steht nur noch einmal in der Liste. Eigene Rollen und Prüffragen legst du am Ende ihrer Rubrik an. Jeder Agent kann in einem Projekt nur eine Rolle haben.

Im Teamprojekt teilen Owner und Admins den Text einer Rolle oder von Prüffragen mit allen. Jedes Mitglied übernimmt ihn dann selbst, für eine Rolle mit einem eigenen freien Agenten. Weicht der eigene Stand ab, übernimmst du mit **Angleichen** den des Projekts. **Überspringen** gilt nur auf diesem Gerät und nur, bis jemand den Eintrag ändert. Eine Zahl an **Erweiterungen** sagt, wie viele Einträge du einrichten kannst.

Prüffragen wirken im Team beim Manager. Andere Mitglieder sehen sie, richten sie aber nicht ein.

## Was geteilt wird

Nur die Beschreibung: bei Skills Quelle, Fassung, Lizenz und Prüfsumme, bei Plugins Name und Version, bei Rollen Name, Auftrag und Einsatz, bei Prüffragen die Fragen und ihre Herkunft. Bei Pflicht-Plugins merkt sich der Teamserver, wer sie erlaubt hat. Agenten, Modelle, Prüfbelege, Anmeldungen und Dateien bleiben auf dem Gerät. Texte mit Dateipfaden, E-Mail-Adressen oder Zugangsdaten nimmt die Liste nicht an.

Betrachter lesen nur. Ein archiviertes Projekt zeigt die Liste, ändert sie aber nicht. **Für alle entfernen** löscht den Eintrag aus dem Projekt. Skills gelten dann bei niemandem mehr. Wer ein Plugin, eine Rolle oder Prüffragen schon nutzt, behält sie.

## Grenzen

- Ohne geöffnetes Projekt lässt sich die Bibliothek nur ansehen.
- Höchstens 40 Skills je Projekt und Gerät, dazu höchstens 40 Einträge für alle.
- Die gemeinsame Liste braucht einen Teamserver ab dieser Version. Ein älterer sagt das unter **Für alle im Projekt**, alles andere bleibt wie bisher.
- Kennt deine App ein Plugin im Projekt noch nicht, steht dort **Braucht eine neuere App**.
- GitHub begrenzt Anfragen ohne Anmeldung. Ist die Grenze erreicht, sagt die Bibliothek das.
- Ein Skill kann ein Programm auf dem Computer brauchen. Branchloom nennt es und verlinkt den Hersteller, installiert es aber nicht.
