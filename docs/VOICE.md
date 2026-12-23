# Lokale Spracheingabe

Branchloom nimmt im Fenster einen kurzen Audioclip auf und gibt ihn über Electron IPC an einen lokalen Python-Prozess. Dieser liest die Bytes aus `stdin`, transkribiert mit Faster-Whisper auf der CPU und gibt nur den Text zurück. Die Aufnahme wird von diesem Pfad nicht als Datei gespeichert. Modell und Bibliothek müssen einmalig eingerichtet werden; ein laufender Modellaufruf lädt nichts aus dem Netz (`local_files_only=True`).

## Einrichtung unter Windows

PowerShell im Repository-Ordner öffnen:

```powershell
.\scripts\setup-voice.ps1
npm run dev
```

Das Skript verlangt Python 3.13, erstellt bei Bedarf `.venv`, installiert die gepinnten Versionen `faster-whisper==1.2.1` und `av==18.1.0` und prüft das Whisper-base-Modell zunächst vollständig offline. Nur wenn es fehlt, lädt es das Modell nach. Ein erneuter Lauf verwendet die vorhandene Installation. Der einmalige Download braucht Internet; danach funktionieren Transkriptionen offline. Das Modell liegt unter `%LOCALAPPDATA%\JarvisStudio\voice-models`, außerhalb des Git-Repositories. Eine vorhandene `.venv` mit falscher Python-Version wird nicht automatisch gelöscht.

Für eine andere Python-Installation oder einen anderen Modellordner:

```powershell
.\scripts\setup-voice.ps1 -Python 'C:\Pfad\zu\python.exe' -ModelDirectory 'D:\MeineModelle\JarvisStudio'
```

Der Modellpfad muss absolut und außerhalb des Repositories liegen. Das Skript setzt `JARVIS_STUDIO_PYTHON` und `JARVIS_STUDIO_WHISPER_MODEL_DIR` für die aktuelle PowerShell und gibt die beiden Befehle für ein späteres Terminal aus. Es liest und speichert keine API-Schlüssel.

### Portables Windows-ZIP

Entpacke das ZIP in einen Ordner, in den du schreiben kannst. Öffne PowerShell im Ordner mit `Branchloom.exe` und führe `.\resources\app\scripts\setup-voice.ps1` aus. Das Skript liegt im Paket unter `resources/app/scripts`; seine `.venv` entsteht unter `resources/app/.venv`. Das gepackte Branchloom findet diese Python-Umgebung und den Modellordner beim nächsten Start auch dann, wenn du die EXE aus dem Explorer öffnest. Ein erneutes Entpacken in denselben Ordner kann die lokale `.venv` überschreiben; das Modell bleibt im lokalen App-Datenordner.

## Mit gehaltener Taste diktieren

Unter **Einstellungen > Spracheingabe** legst du eine Taste, eine Tastenkombination oder eine Maustaste zum Diktieren fest. Anfangs ist keine belegt, bis dahin reagiert Branchloom auf nichts. Die Taste gehört zu den [Tastenkürzeln](SHORTCUTS.md) und wird wie sie auf Konflikte geprüft.

1. Klicke in ein Textfeld, etwa in einer Karte, einer Notiz oder einem Gespräch.
2. Halte die Taste gedrückt und sprich. Eine Anzeige am Fensterrand nennt das Mikrofon, die Zeit und die Grenze von 60 Sekunden.
3. Lass los. Der erkannte Text steht an der Schreibmarke. Markierter Text bleibt stehen, und Strg+Z nimmt das Diktat zurück.

Branchloom fügt nur Text ein. Es drückt nie Enter, sendet nichts und startet keinen Agenten.

- **Abbrechen** oder Esc verwirft die Aufnahme oder die laufende Erkennung. Ein sehr kurzer Druck nimmt nichts auf.
- Wechselst du das Feld oder das Fenster, endet die Aufnahme. Was du bis dahin gesagt hast, wird erkannt. Ist das Feld danach nicht mehr aktiv, bleibt der Text in der Anzeige stehen. Dort kannst du ihn ändern, in das jetzige Feld einsetzen, kopieren oder verwerfen. Dasselbe gilt, wenn der Text nicht mehr in das Feld passt.
- Sperrst du den Computer oder geht er schlafen, verwirft Branchloom Aufnahme und Erkennung.
- In Passwort- und Schlüsselfeldern startet keine Aufnahme. In einem Terminal gehört die Taste dem laufenden Programm.
- Es läuft immer nur eine Aufnahme. Das Mikrofon ist nur an, solange die Anzeige „Aufnahme läuft“ zeigt.

In derselben Rubrik wählst du das Mikrofon und den Nachlauf. So lange hört das Mikrofon nach dem Loslassen noch zu, anfangs 0,25 Sekunden. Fehlt das gewählte Mikrofon, sagt Branchloom das und nimmt nicht stillschweigend ein anderes. Unter **Ausprobieren** kannst du alles testen, dieser Text wird nicht gespeichert. Alle Angaben gelten für dieses Gerät.

## Mit einem Knopf aufnehmen

In einer Karte und unter **Design** gibt es zusätzlich Knöpfe zum Aufnehmen. Erlaube den Zugriff auf das Mikrofon, starte die Aufnahme, sprich und beende sie. Der Text erscheint zur Prüfung im Eingabefeld. Eine laufende Aufnahme kannst du auch verwerfen. Ein leerer oder unverständlicher Clip führt zu einem sichtbaren Fehler. Aufnahmen enden nach 60 Sekunden, Clips über 8 MiB werden abgelehnt, und der Python-Prozess hat ein Zeitlimit von zwei Minuten.

## Diktatsprache

Unter **Einstellungen > Spracheingabe** wählst du Deutsch, English, Français, 简体中文 oder Русский. Die Wahl gilt für alle Projekte auf diesem Gerät und ab der nächsten Aufnahme. Sie ist unabhängig von der Sprache der Oberfläche. Ohne eigene Wahl bleibt es bei Deutsch. Branchloom gibt die Sprache fest an das lokale Modell weiter und übersetzt nichts. Das eingerichtete Whisper-base-Modell ist mehrsprachig, ein weiterer Download ist nicht nötig. Wie gut es eine Sprache erkennt, hängt von Aufnahme und Sprache ab. Lies den Text deshalb, bevor du ihn verwendest.

Unter **Design** kannst du nach der Auswahl eines gespeicherten lokalen Elements **Wunsch als Karte vorbereiten** öffnen. Die Aufnahme startet erst mit **Wunsch aufnehmen**. Nach **Aufnahme beenden** erscheint die lokale Transkription in einem bearbeitbaren Feld; alternativ kannst du den Wunsch direkt eintippen. Erst der Klick auf **Karte mit Beleg speichern** speichert eine Board-Karte und den zuvor geprüften Design-Beleg. Mikrofonablehnung, leere Aufnahme und fehlendes Modell zeigen einen Fehler; ein ungespeicherter Entwurf kann verworfen werden. Das Aufnehmen allein startet keinen Agenten.

## Grenzen

- Der Text entsteht nach dem Ende der Aufnahme. Text schon beim Sprechen, Diktat im Terminal, eine Taste außerhalb von Branchloom und Sprachausgabe gibt es noch nicht.
- Sie verwendet bewusst kein Cloud-Transkriptionsangebot und sendet keine Aufnahme an einen API-Anbieter. Die allgemeine Agent-CLI kann eigene Netzkommunikation ausführen; das ist von diesem Sprachpfad getrennt.
- Für einen verteilbaren Installer muss die Python-Laufzeit samt Modell-Einrichtung noch als optionales Paket integriert werden. Der Quellcode-Start funktioniert mit obigen Schritten.

Tests: `npm test -- tests/voice` prüft Eingabegrenzen, Prozessargumente ohne Shell, Offline-Modellmodus, Abbruch und Sperren, fehlendes Modell sowie PowerShell-Syntax und frühe Setup-Fehler. Die Tests zu Taste, Aufnahme und Einfügen liegen in `tests/renderer` und verwenden ein künstliches Mikrofon. Ein echter Mikrofon-zu-Text-Test auf einem frischen Laptop ist zusätzlich nötig.
