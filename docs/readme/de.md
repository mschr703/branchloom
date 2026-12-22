<p align="center">
  <img src="../../src/renderer/assets/branchloom-mark.svg" width="60" alt="">
</p>
<h1 align="center">Branchloom</h1>
<p align="center"><strong>KI-Coding-Agenten-Orchestrierung und gemeinsame Projektplanung für Windows.</strong></p>
<p align="center">
  <a href="https://github.com/mschr703/branchloom/releases/latest"><strong>Für Windows herunterladen</strong></a> &nbsp;·&nbsp;
  <a href="https://gitbranchloom.com/de/">Website</a> &nbsp;·&nbsp;
  <a href="https://discord.gg/cFXXkQjUV6">Discord</a> &nbsp;·&nbsp;
  <a href="https://gitbranchloom.com/de/demo/">Interaktive Demo</a> &nbsp;·&nbsp;
  <a href="#start">Schnellstart</a> &nbsp;·&nbsp;
  <a href="#features">Funktionen</a> &nbsp;·&nbsp;
  <a href="#source">Aus dem Quellcode starten</a>
</p>
<p align="center">
  <a href="../../README.md">English</a> · <strong>Deutsch</strong> · <a href="fr.md">Français</a> · <a href="zh-CN.md">简体中文</a> · <a href="ru.md">Русский</a> · <a href="es.md">Español</a> · <a href="pt-BR.md">Português (Brasil)</a> · <a href="ja.md">日本語</a>
</p>

Skizziere eine Funktion auf dem Whiteboard und teile sie in Aufgaben auf. Lass zum Beispiel Codex CLI und Claude Code parallel an zwei Aufgaben arbeiten, jeweils in einem eigenen Git-Worktree. Prüfe die Änderungen vor der Übernahme. Du kannst allein in einem lokalen Ordner arbeiten oder jemanden auf dein Board einladen (Vorschau). Zum Planen brauchst du kein KI-Konto.

[![Eine Aufgabe in die Planung verschieben und in der Tabellenansicht von Branchloom nach ihrem Namen suchen](../assets/atlas-tasks.gif)](https://gitbranchloom.com/de/demo/)

*Die Aufnahmen zeigen Branchloom für Windows am Beispiel des Wanderführers Atlas. Die Aufgaben und Agentenprofile sind erfunden. [Board ansehen](../assets/atlas-board.png) · [Tabelle ansehen](../assets/atlas-table.png)*

[Branchloom-Demo im Browser ausprobieren](https://gitbranchloom.com/de/demo/) · [Doku durchsuchen](https://gitbranchloom.com/de/docs/)<br>
Die Simulation verwendet Beispieldaten und startet keine Agenten.

<a id="start"></a>
## Deine erste Aufgabe

1. **Projekt öffnen.** Lade `Branchloom-Setup-<version>.exe` aus dem [aktuellen Windows-Release](https://github.com/mschr703/branchloom/releases/latest) und öffne einen Ordner mit deinem Code. Für parallele Arbeit in getrennten Kopien brauchst du ein Git-Repository mit mindestens einem Commit.
2. **Board ausprobieren.** Wähle **Neue Aufgabe**, schreibe „Den lokalen Testbefehl dokumentieren“ und drücke die Eingabetaste. Wechsle zur **Tabelle** und gib derselben Karte einen nächsten Schritt, ein Datum oder eine Priorität.
3. **Agent einrichten.** Installiere die CLI separat und melde dich bei deinem Anbieter an. Er verwaltet dein Konto und legt Preise und Nutzungslimits fest. Prüfe unter **Agenten** die Einrichtung über die [Agentendiagnose](../AGENT_DIAGNOSTICS.md) und wähle für deine Aufgabe ein Profil. Unterstützt werden Codex CLI, Claude Code, Gemini CLI, Antigravity CLI (Vorschau) und eigene Befehle.
4. **Arbeitsort wählen.** Normalerweise arbeitet der Agent im Projektordner. Für eine getrennte Arbeitskopie aktivierst du vor dem Start einen [Git-Worktree](../WORKTREES.md). Sieh dir [Änderungen](../DIFF_REVIEW.md) und Testergebnisse vor der Übernahme an.

Das Installationsprogramm ist derzeit unsigniert. Die installierte App fragt vor einem Update nach. Portable Ausgaben und Quellcode aktualisierst du selbst. Die Aufnahmen zeigen den aktuellen Quellstand, der dem Installer voraus sein kann.

**App-Sprachen** · Deutsch, Englisch, Französisch, vereinfachtes Chinesisch und Russisch. Die Auswahl findest du in den Einstellungen. Einige Ansichten sind erst teilweise übersetzt und zeigen weiterhin deutsche Texte. Die zusätzlichen Sprachen oben gelten für die README.

## Eine Idee skizzieren

Der Wanderführer soll Karten auch ohne Netz anzeigen. Skizziere, was passiert, wenn jemand eine Route speichert, die Verbindung verliert und die Karte erneut öffnet. Verbinde die Schritte, ergänze Notizen und vergleiche den Plan mit dem Code. Du entscheidest, welche Teile des Entwurfs zu Aufgaben werden.

![Werkzeugpalette öffnen, die Route vergrößern und zum dunklen Design wechseln](../assets/atlas-canvas.gif)

[Standbild](../assets/atlas-whiteboard.png) · [Whiteboard](../WHITEBOARD.md) · [Workflows planen](../WORKFLOW_PLANNING.md)

## Gemeinsam arbeiten (Vorschau)

Ein Agent kann die Kartendaten vorbereiten, während ein zweiter die Offline-Ansicht entwickelt. Vereinbart eine Übergabe, lasst den zweiten Agenten nach dem Datenformat fragen und prüft beide Beiträge zusammen.

- **Projekt teilen.** Tritt einem gehosteten Projekt per Einladungscode bei. Zum Selbsthosten [verbinde deine Geräte über Tailscale](../TEAM_TAILNET_PREVIEW.md) und lass Branchloom auf dem Host geöffnet. Mitglieder sehen nur freigegebene Projekte.
- Importiere ein Trello-Board im Ideenraum. Wähle Karten aus, prüfe Titel und Beschreibungen und lass den Manager einen Plan vorschlagen. Erst nach deiner Freigabe kommen die Aufgaben ins Kanban.
- **Zusammen planen.** Sieh, wer gerade aktiv ist, besprecht eine Karte und schlagt eine Änderung zur Freigabe durch den Owner oder einen Projekt-Admin vor. Board, Gespräche und Entwürfe bleiben im Projekt.
- **Eigene Geräte einsetzen.** Jedes Mitglied kann die eigene Arbeitskopie und CLI verwenden. Agenten zu starten und Ergebnisse zu teilen erfordert getrennte Rechte.
- **Ergebnis prüfen.** Vergleicht Dateien, Revisionen und die gemeinsame Vorschau, sofern verfügbar. Übereinstimmende Datenfelder allein belegen noch keine funktionierende App.

Branchloom Cloud ist in der Beta. Premium kannst du bald buchen. Auf unserem [Discord](https://discord.gg/cFXXkQjUV6) gibt es Neuigkeiten und gelegentlich kostenlose Cloud-Testcodes.

[Team-Arbeitsbereich](../TEAM_SYNC.md) · [Übergaben](../TEAM_MEMBER_HANDOFF.md) · [Team-Review](../TEAM_REVIEW.md)

## Entscheidungen wiederfinden

Verknüpfe eine Notiz mit der Offline-Karte und dem passenden Git-Commit. Wird das Thema bei einer späteren Aufgabe wieder wichtig, kannst du den Verweisen folgen. Der Graph zeigt die Verbindungen zwischen den gespeicherten Notizen.

![Im dunklen Design zwischen verknüpften Notizen wechseln und die direkten Nachbarn anzeigen](../assets/atlas-notes.gif)

[Standbild](../assets/atlas-memory.png) · [Memory](../MEMORY.md) · [Projektgespräche](../PROJECT_CHAT.md)

<a id="features"></a>
## Weitere Funktionen

| Vorhaben | Werkzeuge |
| --- | --- |
| Anforderungen sammeln | [Ideenraum](../IDEAS.md), ausgewählte [Trello-Importe](../IMPORT.md), Anhänge und optionale [Spracheingabe](../VOICE.md). |
| Release planen | [Kalender](../CALENDAR.md), Meilensteine, Labels, Prioritäten, Teilaufgaben, Abhängigkeiten und [Mehrfachbearbeitung](../BULK_BOARD.md). |
| Unabhängige Änderungen umsetzen | [Parallele Läufe](../PARALLEL_RUNS.md), Entwicklungsumgebungen pro Karte, Projekt-Terminal und [Konfliktprüfung](../CONFLICT_RADAR.md). |
| Wiederkehrende Abläufe automatisieren | [Workflow-Schritte](../WORKFLOW_STEPS.md), zeitlich begrenzte [Warteschlangen](../QUEUE.md) und bewusste Freigaben. |
| Rückfragen beantworten | [Entscheidungen](../DECISION_INBOX.md), verknüpfte Fragen, [Auftragsänderungen](../TASK_REVISIONS.md) und Fortsetzen unterstützter Sitzungen. |
| Eine Oberfläche prüfen | [Wireframes](../CARD_WIREFRAME.md), [lokale Webvorschau](../BROWSER.md), Screenshots und [Fehlerwiedergabe](../BUG_REPLAY.md). |
| Änderungen nachvollziehen | [Aktivität](../ACTIVITY.md), gespeicherte [Sitzungsbelege](../SESSION_EVIDENCE.md), Git-Verlauf und [Integrationswarteschlange](../INTEGRATION_QUEUE.md). |
| Unterwegs nachsehen | Separate Nur-Lese-[iPhone-Vorschau](../MOBILE_IOS.md) (interne TestFlight-Vorschau; startet keine Agenten und bearbeitet keine Karten) für freigegebene Teaminformationen. |

## Speicherort und Zugriffe

Lokale Projektmetadaten liegen in SQLite. Der Agent nutzt die CLI-Rechte und das Anbieterkonto auf seinem Gerät. Geteilte Daten gehen an den Koordinator. Der Browserzugriff für Agenten ist zunächst aus und erfordert eine freigegebene lokale Adresse. [Sicher anhalten](../PROJECT_PAUSE.md) verhindert neue Starts an einem Prüfpunkt. Eine laufende Sitzung kannst du separat stoppen.

<a id="source"></a>
## Aus dem Quellcode starten

Du brauchst Windows 11, Node.js 24.15+ und Git. Für native Abhängigkeiten ohne geeignete Binärpakete können die Visual Studio C++ Build Tools nötig sein.

```powershell
git clone https://github.com/mschr703/branchloom.git
Set-Location branchloom
npm ci
npm run doctor
npm run dev
```

Der Entwicklungsbefehl startet Vite auf `127.0.0.1:5181` und öffnet Electron. Mit **Strg+C** beendest du ihn. Für einen Produktionsbuild nutze `npm run build` und anschließend `npm start`. Die [Agentendiagnose](../AGENT_DIAGNOSTICS.md) hilft bei der Programmsuche. Anmeldung und Guthaben verwaltest du beim Anbieter.

[Architektur](../ARCHITECTURE.md) · [Übersicht](../REPO_MAP.md) · [Mitwirken](../../CONTRIBUTING.md) · [Releases](../RELEASE.md)

Du nutzt Branchloom oder verfolgst die Entwicklung unter Windows? Ein Stern auf GitHub hilft dir, Releases im Blick zu behalten, und über [Issues](https://github.com/mschr703/branchloom/issues) freuen wir uns über sachliches Feedback und Fehlerberichte.

## Lizenz

Der aktuelle Quellcode steht unter [PolyForm Noncommercial 1.0.0](../../LICENSE). Kommerzielle Nutzung erfordert eine separate schriftliche Lizenz. Für ältere MIT-Veröffentlichungen gelten deren ursprüngliche Bedingungen. [Lizenzdetails](../COMMERCIAL_LICENSING.md)
