# Lokale Spracheingabe

Branchloom nimmt im Fenster einen kurzen Clip auf und erkennt ihn auf diesem Gerät. Die Erkennung läuft in einem eigenen Prozess neben der App. Sie braucht kein Internet, kein Konto und keine weitere Installation, nur einmal ein Sprachmodell. Die Aufnahme wird nicht als Datei gespeichert und verlässt das Gerät nicht.

## Einmal ein Sprachmodell laden

Unter **Einstellungen > Spracheingabe > Spracherkennung** stehen drei Modelle. Branchloom lädt nichts von allein. Vor dem Klick auf **Laden** siehst du Größe, Speicherbedarf, Sprachen, Lizenz, Quelle und den freien Platz auf dem Laufwerk.

| | Leicht | Ausgewogen | Chinesisch |
| --- | --- | --- | --- |
| Modell | Whisper base von OpenAI | Parakeet TDT 0.6B v3 von NVIDIA | [X-ASR zh-en](https://github.com/Gilgamesh-J/X-ASR) |
| Sprachen | Deutsch, Englisch, Französisch, Chinesisch, Russisch | Deutsch, Englisch, Französisch, Russisch | Chinesisch, Englisch |
| Download | 208 MB | 488 MB | 136 MB |
| Auf dem Gerät | 161 MB | 672 MB | 175 MB |
| Arbeitsspeicher bei kurzen Aufnahmen | etwa 450 MB | etwa 960 MB | etwa 400 MB |
| Arbeitsspeicher bei einer vollen Minute | etwa 800 MB | etwa 1,6 GB | etwa 600 MB |
| Text schon beim Sprechen | nein | ja | ja |
| Lizenz | MIT | CC BY 4.0 | Apache 2.0 |

Die Modelle bietet das Projekt [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) umgewandelt und verkleinert an. Geladen werden sie aus dessen Veröffentlichungen auf GitHub.

- **Abbrechen** löscht den angefangenen Download. Bricht die Verbindung ab oder schließt du die App, bleibt er liegen, und **Weiter laden** setzt ihn dort fort.
- Nach dem Laden prüft Branchloom Größe und Prüfsumme des Archivs und jeder Datei. Passt etwas nicht, wird es gelöscht und nicht benutzt. Fehlt später eine Datei oder hat sie eine falsche Größe, sagt Branchloom das beim nächsten Start.
- Sind **Leicht** und **Ausgewogen** geladen, wählst du, welches benutzt wird. **Chinesisch** übernimmt von selbst, sobald es geladen ist und die Diktatsprache Chinesisch ist. Für die anderen Sprachen gilt weiter deine Wahl. Kann das gewählte Modell die Diktatsprache nicht, nimmt Branchloom ein anderes geladenes. Gibt es keines, sagt es das, bevor das Mikrofon angeht.
- **Entfernen** löscht nur dieses Modell.
- Die Modelle liegen unter `%LOCALAPPDATA%\JarvisStudio\speech-models`, außerhalb der App. Ein Update von Branchloom lässt sie liegen. Einen anderen Ordner gibst du mit der Umgebungsvariable `BRANCHLOOM_SPEECH_MODELS` und einem absoluten Pfad an.

Das Modell bleibt nach einem Diktat zwei Minuten im Arbeitsspeicher, damit das nächste schneller geht. Danach beendet Branchloom den Prozess.

Dasselbe Modell schreibt in einer [Feedback-Runde](FEEDBACK_ROUND.md) mit, während du deine App benutzt.

### Wie gut die Modelle erkennen

Gemessen unter Linux mit zehn Sätzen je Sprache aus zwei **künstlichen Stimmen**, für Chinesisch aus einer. Das zeigt den Unterschied zwischen den Modellen, nicht die Güte mit echten Menschen, echtem Mikrofon oder Nebengeräuschen.

| Falsche Wörter | Deutsch (244) | Englisch (258) | Französisch (260) | Russisch (200) | Chinesisch (181 Zeichen) |
| --- | --- | --- | --- | --- | --- |
| Leicht | 43 | 9 | 36 | 38 | 26 |
| Ausgewogen | 11 | 3 | 7 | 15 | nicht möglich |
| Chinesisch | nicht möglich | 5 | nicht möglich | nicht möglich | 11 |

Leicht schreibt Chinesisch oft in Langzeichen und fast ohne Satzzeichen. Das ist hier nicht als Fehler gezählt. Auch bei zwölf Aufnahmen mit echten Menschen, die den Modellen beiliegen, las sich der Text von **Chinesisch** deutlich besser. Gezählt wurde dort nicht.

Einen Modus „Beste Qualität“ gibt es nicht. Geprüft wurde dafür Whisper large v3 turbo (564 MB). Es machte in den vier Sprachen von Ausgewogen zusammen 29 statt 36 Fehler auf 962 Wörter, ließ aber öfter Satzzeichen und Großschreibung weg und rechnete achtmal so lange, etwa so lange wie die Aufnahme selbst. Das ist kein belegter Gewinn.

Zahlen schreiben Ausgewogen und Chinesisch oft als Wörter. Namen und Fachbegriffe erkennen beide unsicher. Lies den Text deshalb, bevor du ihn verwendest.

## Mit gehaltener Taste diktieren

Unter **Einstellungen > Spracheingabe** legst du eine Taste, eine Tastenkombination oder eine Maustaste zum Diktieren fest. Anfangs ist keine belegt, bis dahin reagiert Branchloom auf nichts. Die Taste gehört zu den [Tastenkürzeln](SHORTCUTS.md) und wird wie sie auf Konflikte geprüft.

1. Klicke in ein Textfeld, etwa in einer Karte, einer Notiz oder einem Gespräch.
2. Halte die Taste gedrückt und sprich. Eine Anzeige am Fensterrand nennt das Mikrofon, die Zeit und die Grenze von 60 Sekunden.
3. Lass los. Der erkannte Text steht an der Schreibmarke. Markierter Text bleibt stehen, und Strg+Z nimmt das Diktat zurück.

Branchloom fügt nur Text ein. Es drückt nie Enter und startet keinen Agenten. Gesendet wird nur in Chats, die du selbst dafür ausgewählt hast.

- **Abbrechen** oder Esc verwirft die Aufnahme oder die laufende Erkennung. Ein sehr kurzer Druck nimmt nichts auf.
- Wechselst du das Feld oder das Fenster, endet die Aufnahme. Was du bis dahin gesagt hast, wird erkannt. Ist das Feld danach nicht mehr aktiv, bleibt der Text in der Anzeige stehen. Dort kannst du ihn ändern, in das jetzige Feld einsetzen, kopieren oder verwerfen. Dasselbe gilt, wenn der Text nicht mehr in das Feld passt.
- Sperrst du den Computer oder geht er schlafen, verwirft Branchloom Aufnahme und Erkennung.
- In Passwort- und Schlüsselfeldern startet keine Aufnahme.
- Es läuft immer nur eine Aufnahme. Das Mikrofon ist nur an, solange die Anzeige „Aufnahme läuft“ zeigt.

In derselben Rubrik wählst du das Mikrofon und den Nachlauf. So lange hört das Mikrofon nach dem Loslassen noch zu, anfangs 0,25 Sekunden. Fehlt das gewählte Mikrofon, sagt Branchloom das und nimmt nicht stillschweigend ein anderes. Unter **Ausprobieren** kannst du alles testen, dieser Text wird nicht gespeichert. Alle Angaben gelten für dieses Gerät.

### Text schon beim Sprechen

Mit **Ausgewogen** zeigt die Anzeige am Fensterrand schon beim Sprechen, was Branchloom versteht. Dieser Text ist vorläufig und kann sich noch ändern. In dein Feld kommt nur der fertige Text, einmal und erst nach dem Loslassen. Was du selbst geschrieben hast, ändert Branchloom dabei nie.

- Der erste Text erscheint nach etwa einer Sekunde. Muss Branchloom das Modell erst öffnen, dauert es drei bis vier Sekunden.
- Auch **Chinesisch** kann das. **Leicht** ist dafür zu langsam, dort kommt der Text nach dem Loslassen.
- Braucht ein Gerät zu lange, hört Branchloom für diese Aufnahme damit auf und sagt **Der Text kommt nach dem Loslassen.**
- Die Aufnahme bleibt auch dafür nur im Arbeitsspeicher.

Gemessen unter Linux mit zwei Rechenkernen und künstlicher Stimme: fertiger Text etwa eine Sekunde nach dem Loslassen bei sechs Sekunden Sprache, drei Sekunden bei 23 und siebeneinhalb Sekunden bei einer vollen Minute. Der fertige Text entsteht bewusst aus der ganzen Aufnahme. Aus einzelnen Stücken zusammengesetzt wäre er schneller da, hatte aber im Vergleich mehr Fehler (Englisch 26 statt 16 von 520 Wörtern).

### Nach dem Diktat senden

Unter **Einstellungen > Spracheingabe > Nach dem Diktat senden** kannst du das private Projektgespräch, den Teamchat oder beide auswählen. Anfangs ist nichts ausgewählt, die Wahl gilt nur auf diesem Gerät.

1. Diktiere in das leere Nachrichtenfeld und lass die Taste los.
2. Der Text steht im Feld, die Anzeige sagt drei Sekunden lang **Wird gleich gesendet**.
3. Tust du nichts, sendet Branchloom die Nachricht, so als hättest du den Knopf zum Senden gedrückt.

**Nicht senden**, Esc, jede andere Taste, jeder Klick und jeder Wechsel des Feldes oder Fensters hält das an. Der Text bleibt dann im Feld und du sendest selbst.

Branchloom sendet nicht von selbst, wenn

- im Feld schon etwas Getipptes stand,
- die Aufnahme an der Grenze von 60 Sekunden oder durch einen Wechsel endete oder das Mikrofon ausfiel,
- der Text ein Befehl für die Warteschlange ist oder das Feld einem Agenten, einem Terminal, einer Karte oder einer Freigabe gehört,
- der Chat gerade nichts annimmt. Dann sagt Branchloom, dass nichts gesendet wurde.

### Im Terminal

Die Taste funktioniert auch, wenn du in einem laufenden Terminal schreibst, im Projekt-Terminal, im Terminal eines Agenten und im Terminal eines Teamprojekts. Dort wird der Text **nie von selbst eingesetzt**, denn ein falsch verstandener Befehl kann Schaden anrichten.

1. Nach dem Loslassen steht der Text zur Prüfung in der Anzeige. Du kannst ihn ändern.
2. Erst **In „…“ einsetzen** schreibt ihn in das genannte Terminal.
3. Enter drückst du selbst.

Zeilenumbrüche und Steuerzeichen werden vorher zu Leerzeichen, damit keine Zeile von selbst startet. Programme, die auf einzelne Tasten warten, etwa auf „y“ oder „n“, sehen den eingesetzten Text aber sofort. Ob ein Programm im Terminal gerade nach einem Passwort fragt, kann Branchloom nicht erkennen. Diktiere dort keins. Endet das Terminal vorher, bleibt der Text in der Anzeige stehen. In einem Terminal, das nur Ausgabe zeigt, nimmt die Taste nichts auf.

## Mit einem Knopf aufnehmen

In einer Karte und unter **Design** gibt es zusätzlich Knöpfe zum Aufnehmen. Erlaube den Zugriff auf das Mikrofon, starte die Aufnahme, sprich und beende sie. Der Text erscheint zur Prüfung im Eingabefeld. Eine laufende Aufnahme kannst du auch verwerfen. Ein leerer oder unverständlicher Clip führt zu einem sichtbaren Fehler. Aufnahmen enden nach 60 Sekunden, Clips über 8 MiB werden abgelehnt, und eine Erkennung hat ein Zeitlimit von zwei Minuten.

## Diktatsprache

Unter **Einstellungen > Spracheingabe** wählst du Deutsch, English, Français, 简体中文 oder Русский. Die Wahl gilt für alle Projekte auf diesem Gerät und ab der nächsten Aufnahme. Sie ist unabhängig von der Sprache der Oberfläche. Ohne eigene Wahl bleibt es bei Deutsch. Branchloom übersetzt nichts. **Leicht** bekommt die Sprache fest vorgegeben. **Ausgewogen** erkennt sie selbst, die Wahl entscheidet dort nur, ob das Modell passt. Für Chinesisch brauchst du **Leicht**.

Sprichst du mehrere dieser Sprachen, schalte **Sprache automatisch erkennen** ein. Anfangs ist es aus. **Leicht** hört dann die Sprache jeder Aufnahme heraus. Die gewählte Diktatsprache gilt weiter, wenn du weniger als eine Sekunde sprichst oder das Modell eine Sprache zu hören glaubt, die Branchloom nicht anbietet. Innerhalb einer Aufnahme solltest du bei einer Sprache bleiben. Ist Chinesisch als Diktatsprache gewählt und das Modell **Chinesisch** geladen, versteht Branchloom nur Chinesisch und Englisch, auch mit diesem Schalter.

Der Grund für die Grenze sind 255 kurze Aufnahmen mit **künstlicher Stimme** in allen fünf Sprachen. Ab einer Sekunde hörte das Modell 196 von 199 Mal die richtige Sprache, darunter 49 von 56 Mal. Aus „Ja, bitte“ wurde dort „Yeah, Peter“. Die drei Fehler ab einer Sekunde waren Sprachen außerhalb der Auswahl. Mit der Einrichtung über Python gilt immer die gewählte Diktatsprache.

Unter **Design** kannst du nach der Auswahl eines gespeicherten lokalen Elements **Wunsch als Karte vorbereiten** öffnen. Die Aufnahme startet erst mit **Wunsch aufnehmen**. Nach **Aufnahme beenden** erscheint die lokale Transkription in einem bearbeitbaren Feld; alternativ kannst du den Wunsch direkt eintippen. Erst der Klick auf **Karte mit Beleg speichern** speichert eine Board-Karte und den zuvor geprüften Design-Beleg. Mikrofonablehnung, leere Aufnahme und fehlendes Modell zeigen einen Fehler; ein ungespeicherter Entwurf kann verworfen werden. Das Aufnehmen allein startet keinen Agenten.

## Grenzen

- Eine Taste außerhalb von Branchloom und Sprachausgabe gibt es noch nicht.
- Sie verwendet bewusst kein Cloud-Transkriptionsangebot und sendet keine Aufnahme an einen API-Anbieter. Die allgemeine Agent-CLI kann eigene Netzkommunikation ausführen; das ist von diesem Sprachpfad getrennt.
- Offen sind Prüfungen mit echter Stimme, echtem Mikrofon und unter Windows.

## Frühere Einrichtung mit Python

Vor den ladbaren Modellen lief die Erkennung über Python 3.13 und Faster-Whisper. Wer das eingerichtet hat, muss nichts tun: Branchloom benutzt es weiter, solange kein passendes Modell geladen ist, und zeigt das in den Einstellungen an. Dafür muss auch das Python dieser Einrichtung noch da sein, also `.venv` neben der App oder `JARVIS_STUDIO_PYTHON`. Liegt nur noch das alte Modell auf dem Computer, lädst du einmal ein neues. Für eine neue Einrichtung ist Python nicht nötig.

Aus dem Quellcode richtet `.\scripts\setup-voice.ps1` diesen Weg weiterhin ein, im entpackten Windows-ZIP `.\resources\app\scripts\setup-voice.ps1`. Das Skript verlangt Python 3.13, erstellt bei Bedarf `.venv`, installiert `faster-whisper==1.2.1` und `av==18.1.0` und lädt das Modell nur, wenn es fehlt. Es liegt unter `%LOCALAPPDATA%\JarvisStudio\voice-models`. Mit `-Python` und `-ModelDirectory` wählst du eine andere Python-Installation oder einen anderen Ordner. Der Ordner muss absolut und außerhalb des Repositories liegen. Das Skript setzt `JARVIS_STUDIO_PYTHON` und `JARVIS_STUDIO_WHISPER_MODEL_DIR` für die aktuelle PowerShell und zeigt die Befehle für später an. Ein erneutes Entpacken des ZIP kann die `.venv` überschreiben, das Modell bleibt.

## Tests

`npm test -- tests/voice` prüft Download, Fortsetzen, Prüfsummen, Entpacken, Eingabegrenzen, Abbruch und Sperren mit künstlichen Daten sowie den Weg über Python. Die Tests zu Taste, Aufnahme, Einstellungen und Einfügen liegen in `tests/renderer` und verwenden ein künstliches Mikrofon. Mit geladenen Modellen und künstlicher Stimme läuft zusätzlich die echte Erkennung, wenn `BRANCHLOOM_TEST_SPEECH_MODELS` auf einen Ordner mit den Modellen und den Dateien `de.wav`, `ru.wav` und `zh.wav` zeigt.
