# Rückfragen vor dem Start

Fehlt auf einer Karte etwas, das nur du entscheiden kannst, fragt der Manager, bevor ein Agent beginnt. Höchstens zwei kurze Fragen, jede mit zwei bis vier Antworten zum Antippen und **Etwas anderes …** für eigene Worte. **Trotzdem starten** geht immer.

## Woher die Fragen kommen

Die meisten Fragen entstehen nebenbei, wenn der Manager ohnehin an einer Karte arbeitet. Sie kosten keinen eigenen Aufruf:

- beim [Ziel](PROJECT_CHAT.md#telling-the-manager-a-goal), höchstens zwei für den ganzen Entwurf,
- beim Kartenvorschlag im Gespräch mit dem Manager,
- bei [vorgeschlagenen Kriterien](CARD_ACCEPTANCE.md#kriterien-vorschlagen-lassen).

Im Entwurf kannst du sie gleich beantworten. Was offen bleibt, steht danach an der Karte.

Nur bei einer Karte, die fast nichts sagt, etwa „Shop bauen“ ohne Beschreibung, liest der Manager sie nach deinem Klick auf **Agent starten**. Ob eine Karte so wenig sagt, zählt Branchloom selbst an ihren Wörtern, ohne ein Modell. Kriterien, Anhänge, Bilder, Kontextbezüge, Notizen vom Whiteboard oder ein früherer Lauf machen sie klar genug. Hast du auf diesem Gerät keinen Manager gewählt, liest sie der Agent, den du starten willst, sofern es Codex oder Claude Code ist. Neben dem Knopf steht vorher, wer sie liest. Fehlt nichts Wichtiges, startet der Agent von selbst. Das Ergebnis gilt, bis sich Titel oder Beschreibung ändern, ein zweiter Klick kostet also nichts mehr.

Er bekommt dafür diese Karte, ihr Ziel, den Namen des Projekts, die [Projektregeln](REVIEW_RULES.md), bis zu 40 Titel anderer Karten und die passenden [Entscheidungen von dir](DECISION_INBOX.md#eigene-entscheidungen). Was dort schon steht, soll er nicht fragen.

## Antworten

Die letzte Antwort startet den Agenten, wenn du vorher auf **Agent starten** oder im Team-Chat auf **Starten** geklickt hast. Sonst speichert ein Tipp nur die Antwort. Sie steht in der Karte unter **Vor dem Start geklärt**, übersteht einen Neustart und lässt sich mit **Ändern** ersetzen. Der Agent bekommt sie im [Startauftrag](CARD_CONTEXT.md#was-der-agent-beim-start-bekommt), auch bei jedem späteren Lauf.

Solange der Manager liest, kannst du in einen anderen Reiter der Karte schauen. Der Start gilt weiter. Seine Frage steht dann unter **Agent**, bei einer lokalen Karte auch unter **Details**.

Startest du ohne Antwort, geht die Frage mit. Der Agent nimmt dann den ersten Vorschlag und sagt dir am Ende, dass er das angenommen hat.

Karten mit offenen Fragen tragen am Board ein Fragezeichen mit der Zahl. Im Fenster **Automatik** stehen die Fragen der nächsten Karten beisammen. Die [Warteschlange](QUEUE.md) und Workflows warten nicht darauf und rufen den Manager auch nicht: Automatische Starts fragen nie.

## Wenn es nicht klappt

- Antwortet der Manager nicht oder unbrauchbar, startet der Agent einfach.
- **Abbrechen** beendet das Lesen, und kein Agent startet. Schließt du nur die Karte, startet er, denn das hattest du verlangt.
- Sieht der Text der Karte nach Zugangsdaten aus, bekommt der Manager ihn nicht.
- Hast du für diesen Start einen eigenen Text geschrieben, liest er die Karte nicht vorher.
- Unter **Einstellungen → Agentenläufe** schaltet **Vor dem Start nachfragen** das Lesen nach dem Klick ab. Fragen, die nebenbei entstanden sind, bleiben an ihrer Karte.

## Im Team

- **Teamkarte:** Sagt sie fast nichts, liest sie dein eigener Manager nach deinem Klick, mit deinem Konto. Das gilt auch für **Starten** im Team-Chat: Gibt es eine Frage, öffnet sich die Karte, sonst startet der Agent gleich. Frage und Antwort bleiben auf deinem Gerät, nur dein Agent bekommt sie. Startet jemand anderes die Karte, wird diese Person selbst gefragt.
- **Was der Manager dafür sieht:** die Karte, die Projektregeln, die passenden [Entscheidungen des Teams](DECISION_INBOX.md#entscheidungen-des-teams) und bis zu 40 Titel anderer Karten, aber keine Namen. Beschreibungen liest er nur, wenn du sie selbst lesen darfst.
- **Ziel im Team-Chat:** Fragen zum [Zielentwurf](TEAM_SYNC.md#telling-the-team-manager-a-goal) stehen für alle im Chat. Owner und Admins tippen eine Antwort an, sie steht danach in der Beschreibung der neuen Karte.
- **Entscheidungen des Teams:** Eine Antwort gilt nur für ihre Karte und wird nicht von selbst eine Entscheidung für alle.

## Grenzen

Fragen und Antworten an einer Karte liegen nur auf deinem Gerät. Ob eine Antwort umgesetzt wurde, prüft Branchloom nicht. Mit Fragen, die ein Agent [während der Arbeit](AGENT_QUESTIONS.md) stellt, hat das nichts zu tun.
