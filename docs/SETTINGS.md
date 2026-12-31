# Einstellungen finden und zuordnen

Über den Rubriken der Einstellungen steht ein Suchfeld. Es findet Namen und Alltagswörter, etwa „Nachtmodus“ für das Design oder „Gastlink“ für das Teilen des Projektboards. Gesucht wird in der Sprache der Oberfläche und zusätzlich mit englischen Begriffen. Die Sprachauswahl lässt sich in jeder der fünf Sprachen mit dem Wort für „Sprache“ finden.

- Pfeiltasten wählen einen Treffer, Enter öffnet ihn, Escape leert die Suche.
- Ein Treffer in den Einstellungen öffnet die Rubrik und setzt den Fokus auf den Schalter. Ein Treffer mit Pfeil führt ins Board, zu den Agenten, zum Team oder zum Konto.
- Es erscheinen nur Einstellungen, die es im geöffneten Projekt gibt.

## Rubriken

Links stehen die Rubriken mit ihrem Symbol, in schmalen Fenstern als Auswahlliste. Jedes Thema einer Rubrik hat eine eigene Fläche mit einem Symbol davor.

| Gruppe | Rubriken |
| --- | --- |
| Projekt | Rechte · Browserzugriff · Prüfungen · Git · Prompts · Agenten · Workflows · Teilen & Team. In einem gemeinsamen Projekt sind Teilen & Team, Prompts, Agenten, Prüfungen und Workflows verfügbar. |
| Dieses Gerät | Darstellung & Sprache · Board · Agentenläufe · Änderungen · Terminal · Mitteilungen · Tastenkürzel · Spracheingabe |
| Branchloom | Info |

**Mein Konto** darunter öffnet Profil und Teams.

## Für wen gilt eine Änderung?

| Angabe | Bedeutung |
| --- | --- |
| Dieses Gerät | Alle Projekte in dieser Installation |
| Dieses Projekt auf diesem Gerät | Nur dieses Projekt, mit seinem Ordnerpfad. Der Pfad bleibt lokal. |
| Gemeinsam im Team | Alle Mitglieder des Teamprojekts |
| Mein Konto | Dein Profil und deine Teams |

Eine Auswahl und ein Schalter gelten sofort. **Speichern** steht nur dort, wo du etwas eintippst, und beim Prüfer, weil Modell und Denkstufe dazugehören.

## Rechte

**Codex in Workflows** legt fest, was neue Codex-Schritte in Workflows und der Warteschlange dürfen. Im **Projektmodus** prüft Codex jede Aktion selbst und bleibt in seiner Sandbox. **Voller Zugriff** beginnt erst, wenn du die Warnung gelesen und zugestimmt hast. Der Weg zurück ist ein Klick. Eine laufende Warteschlange muss vorher pausiert sein. **Claude Code in automatischen Läufen** legt fest, ob es dort nur Dateien ändert oder auch Befehle ausführt, zum Beispiel Tests. In eigenen Projekten sind Befehle erlaubt, in Teamprojekten erst nach deiner Wahl, und nur auf diesem Computer. In einem gemeinsamen Projekt steht das unter **Agenten**. Was andere Agenten dürfen, steht in ihrem Profil. Einzelheiten beschreibt [Workflow-Schritte](WORKFLOW_STEPS.md). **Roblox Studio** erscheint darunter, wenn es installiert ist, und wählt das [Spiel, in dem Karten arbeiten](ROBLOX_STUDIO.md).

## Prüfungen

- Wähle für **Designprüfung** und **Testprüfung** jeweils Profil, Modell und Denkstufe. Bei „Wie bei der Designprüfung“ folgt die Testprüfung auch späteren Änderungen am Designprofil. Deine Wahl gilt für dieses Projekt auf deinem Gerät. [So funktionieren die Prüfungen](DESIGN_CHECK.md).
- Im lokalen Projekt lässt sich unter **Test nach der Arbeit** ein Testbefehl freigeben. **Für beide Prüfungen** erscheint, sobald jemand prüft.
- **Nach einem einzelnen Codex-Lauf** verschiebt eine Karte in die gewählte Spalte. Das geschieht nur, wenn der Lauf belegt beendet ist, einen Commit oder geänderte Dateien hinterlassen hat und die Karte seitdem unverändert ist. Spalten mit automatischem Start, die letzte Spalte und Abschluss-Spalten wie „Fertig“ stehen nicht zur Wahl, die Karte wird dadurch also nie abgeschlossen. Eine Regel der Spalte geht vor. Wurde die gewählte Spalte gelöscht, bleibt die Karte stehen und die Rubrik sagt es.

## Git

Basisbranch, eigener Arbeitsordner, Abrufen, Pull Requests, zusätzliche Dateien, eigene Skripte und das Aufräumen, siehe [Git-Vorgaben](GIT_DEFAULTS.md).

## Prompts

Zeigt deine Prompts und im Team die gemeinsamen. **Prompts verwalten** öffnet die Bibliothek. Dieselben Prompts stehen im Board und in der Kopfzeile bereit, siehe [Projektprompts](TEAM_PROMPTS.md). In einem gemeinsamen Projekt bleibt ein Prompt, den du gerade schreibst, auch dann offen, wenn der Teamserver kurz nicht antwortet.

## Agenten

Ein Schalter je Profil legt fest, ob es bei neuen Läufen und in Workflows zur Wahl steht. Alles Weitere, auch das [Löschen eines Profils](AGENT_DIAGNOSTICS.md#profil-löschen), steht unter **Agenten öffnen**.

## Agentenläufe

**Gleichzeitig arbeiten** enthält die eigene Obergrenze und **Computer wach halten, solange Agenten arbeiten**. Denselben Schalter bietet Branchloom auch vor dem Start der Automatik an. **Wenn ein Agent wartet** enthält die Pause bei offener Frage, das Weiterarbeiten nach dem Nutzungslimit und den Sprung zu offenen Fragen. **Vor dem Start nachfragen** lässt den Manager Karten lesen, die fast nichts sagen, siehe [Rückfragen vor dem Start](START_QUESTIONS.md). Einzelheiten beschreibt [Läufe auf diesem Gerät](DEVICE_RUNS.md).

## Änderungen

Darstellung, Falten, Umbruch, Leerraum und Dateiliste beim Vergleich von Dateien. Es sind dieselben Werte wie die Schalter über dem [Vergleich](DIFF_REVIEW.md#darstellung).

## Terminal

Farben, Schriftgröße, Schriftart und Cursor gelten sofort für alle Terminals dieses Geräts, auch für die der Agenten. Zur Wahl stehen nur Schriften, die hier installiert sind. Bei hellen Farben dunkelt das Terminal schlecht lesbare Töne ab. Dazu kommen die Zahl der Zeilen zum Zurückblättern und die Shell, die beim Start eines [Befehlsterminals](COMMAND_TERMINAL.md) zuerst ausgewählt ist. **Zurücksetzen** stellt den Anfangszustand her.

## Mitteilungen

Was die Glocke zeigt, Hinweise und Töne bei Ereignissen, ruhige Zeiten und Erinnerungen, siehe [Mitteilungen](NOTIFICATIONS.md). Das Zahnrad in der Glocke führt hierher.

## Board

Hier stehen Spaltenbreite, leere Spalten und die Leisten rund um das Board. Einzelheiten beschreibt [Boardgröße](BOARD_SIZE.md).

## Tastenkürzel

Die Rubrik **Tastenkürzel** zeigt alle Kürzel auf diesem Gerät und lässt dich sie ändern. Bereiche, Konflikte und gesperrte Tasten beschreibt [Tastenkürzel](SHORTCUTS.md).

## Spracheingabe

Die Rubrik **Spracheingabe** enthält die [Sprachmodelle](VOICE.md#einmal-ein-sprachmodell-laden), die Taste zum Diktieren, das Mikrofon, den Nachlauf und die [Diktatsprache](VOICE.md#diktatsprache). Diese ist von der Sprache der Oberfläche getrennt. Wie das Diktat abläuft, beschreibt [Lokale Spracheingabe](VOICE.md#mit-gehaltener-taste-diktieren).

## Info

- **Branchloom** nennt die installierte Version und sagt, wenn es eine neuere gibt.
- **Hilfe** öffnet die Anleitung, die Seite zum Melden von Fehlern und Discord im Standardbrowser. Geöffnet werden nur diese festen Adressen, ohne Angaben über dich oder dein Projekt.
- **Wo deine Arbeit liegt** sagt, was auf diesem Computer bleibt und was beim Team liegt.
- **Lizenz** führt zum Lizenztext und zur Liste der verwendeten Software.

## Workflow-Regeln

In einem lokalen Projekt zeigt **Workflows** die Regeln, die auch im Board gelten: Zustand und eingeschaltete Zusatzregeln der Warteschlange sowie Agent, Startart, Modell und Denkstufe jeder Spalte. Beim Modell steht, ob es aus der Spalte oder dem Agentenprofil kommt. Die Rubrik ändert nichts. Spaltenregeln änderst du über den Stift im Board, Warteschlange und Abläufe unter **Workflows**.
