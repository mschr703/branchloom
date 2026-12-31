# Projektregeln

Regeln entstehen aus deinen Kommentaren in Reviews, aus dem [Startpaket](STARTER_PACK.md) oder daraus, dass du einen Agenten oder den Manager [korrigierst](#vorschläge-aus-korrekturen).

1. Einen Planvorschlag oder eine Karte mit Code-Diff öffnen und einen konkreten Kommentar speichern.
2. Am Kommentar **Als Projektregel übernehmen** klicken und sagen, [wofür die Regel gilt](#wofür-eine-regel-gilt). Branchloom übernimmt den gespeicherten Kommentartext mit Planzeile beziehungsweise Dateipfad und Diff-Zeile als Quelle. Der Klick startet keinen Agenten. Danach steht am Kommentar, dass er eine Projektregel ist.
3. Unter **Workflows → Projektregeln** die Regel lesen, bearbeiten, umstellen, wofür sie gilt, für künftige Planung und Kartenstarts deaktivieren oder nach zweitem Klick entfernen. Die Regeln liegen je Projekt in der lokalen SQLite-Datenbank und bleiben nach einem Neustart erhalten.
4. Bei einer neuen **Ablauf vorschlagen**-Anfrage erhält der Planer, der nur lesen darf, nur aktivierte Regeln dieses Projekts. Höchstens zehn Regeln und insgesamt 4.000 Zeichen werden in Reihenfolge der letzten Bearbeitung mit Quellen-IDs übergeben. Im Formular wird dieser Datenzugriff angezeigt.

5. Auch jeder neue [Kartenstart](CARD_CONTEXT.md#was-der-agent-beim-start-bekommt) und der unabhängige Review-Schritt bekommen alle aktivierten Regeln mit. Sie lassen sich für einen einzelnen Start nicht abwählen. Passt der Auftrag trotz gekürzter Zusatzinformationen nicht in die verfügbare Länge, zeigt die Vorschau den Überschuss. Der Start wartet, bis der ganze Auftrag passt.

6. In einem Teamprojekt bekommen auch Agenten der Mitglieder die aktivierten Regeln, mit denselben Grenzen. Lesen können sie nur Mitglieder, die im Projekt Agenten starten dürfen, in der Vorschau vor dem Start. Woher eine Regel stammt, geht nicht mit. Eine Regel mit erkannten Zugangsdaten oder privaten Pfaden bleibt auf diesem Gerät. Wer eine Regel nicht teilen will, schaltet **Bei Planung und Start nutzen** aus.

7. Liegt das Projekt bei einem gehosteten Teamserver, verwaltet dieser die Regeln. Beim [Teilen des Projekts](TEAM_SYNC.md#rules-paths-and-reports-in-a-hosted-project) gehen die aktivierten Regeln einmal mit, wenn der Owner das nicht abwählt. Danach stehen sie im Teamprojekt unter **Workflows → Projektregeln**. Mitglieder, die dort Agenten starten dürfen, sehen die eingeschalteten Regeln. Ändern kann sie nur der Owner, höchstens 30 mit je 2.000 Zeichen. Beim Kartenstart gehen alle eingeschalteten Regeln mit. Die zuletzt hinzugefügten stehen oben. Hat jemand die Liste inzwischen geändert, speichert Branchloom nichts und bietet den aktuellen Stand an. Die Regeln in der lokalen Sicherung des Projekts ändern sich dadurch nicht mehr.

Regeln sind durch den Nutzer bestätigter Projektkontext. Sie ändern keine CLI-Berechtigungen und werden nicht an bereits laufende Agenten gesendet. Ein Kommentar aus einem anderen Projekt lässt sich nicht übernehmen. Der Kommentar bleibt unverändert, wenn die Regel später bearbeitet oder entfernt wird. Diff- oder Plan-Kommentare werden nicht automatisch zu Regeln. Regeln aus dem Startpaket haben keinen Kommentar als Quelle, an ihnen steht **Startpaket**.

## Wofür eine Regel gilt

Beim Übernehmen fragt Branchloom, wofür die Regel gilt:

- **Für das Ergebnis** ist vorgewählt. Kommt die Regel dazu, ändert sie sich oder fällt sie weg, wartet jedes fertige Ergebnis, das noch nicht übernommen ist, auf [einen neuen Lauf](DECISION_INBOX.md#wenn-sich-eine-vorgabe-während-der-arbeit-ändert).
- **Nur wie der Agent mit mir schreibt** passt zu Sätzen wie „Antworte auf Deutsch“. Fertige Ergebnisse bleiben frei, auch für die automatische Übernahme. Übernimmst du von Hand, steht die Änderung vorher als Hinweis an der Karte. Ein laufender Agent erfährt sie beim nächsten Abruf und muss nicht darauf antworten.

Branchloom rät nicht, was gemeint ist, denn „Antworte auf Deutsch“ und „Alle Texte im Spiel auf Deutsch“ klingen fast gleich. Meinst du beides, wähle **Für das Ergebnis**. Beim Start bekommen Agenten beide Arten gleich. Regeln aus dem Startpaket und alle, die es vor dieser Frage gab, gelten für das Ergebnis, bis du sie umstellst.

In einem Projekt, das mit einem Team geteilt ist, gilt jede Regel für das Ergebnis, und Branchloom fragt nicht. Stammt ein Ergebnis noch aus einer älteren Version, die Regeln nur gemeinsam festhielt, wartet es auch dann, wenn du eine Gesprächsregel, die der Lauf schon hatte, danach änderst, ausschaltest oder entfernst.

## Vorschläge aus Korrekturen

Sagst du einem Agenten, was dir an seiner Arbeit nicht passt, kann Branchloom daraus eine kurze Regel fürs ganze Projekt vorschlagen, zum Beispiel „Preise stehen immer in Euro“. Darunter stehen deine eigenen Worte, auf denen sie beruht.

Ein Vorschlag kann entstehen aus

- einer Nachricht an der Karte oder dem Text, mit dem du einen weiteren Lauf startest,
- einem Kommentar zu den Änderungen,
- dem Grund, den du beim Ändern des Auftrags nennst,
- einer Nachricht an den Manager im privaten Projektgespräch.

Eine Regel sagt, wie gearbeitet wird. Was du über das Projekt selbst entscheidest, merkt sich Branchloom als [Entscheidung](DECISION_INBOX.md#eigene-entscheidungen).

Antworten auf Fragen von Agenten zählen nicht dazu, und ein erster Lauf auch nicht, denn dort gibt es noch nichts zu korrigieren.

Ein Vorschlag ist nur ein Entwurf. Du sagst, [wofür er gelten soll](#wofür-eine-regel-gilt). **Übernehmen** macht ihn dann zur Projektregel, **Ändern** lässt dich den Satz vorher umschreiben, **Verwerfen** legt ihn weg, und er kommt nicht wieder. Er steht dort, wo du gerade bist: an der Karte im Reiter **Agent**, unter der Antwort des Managers, unter **Entscheidungen** und bei den Projektregeln. Dort zählt er nicht als offene Entscheidung, weil er nichts aufhält. Übernommene Regeln tragen **Aus deiner Korrektur** und deine Worte als Herkunft. Ab dann bekommen sie neue Agenten beim Start und der Manager im privaten Gespräch. Im Gespräch sind es bis zu zehn Regeln mit zusammen 2.000 Zeichen.

Dafür startet kein eigener Lauf und keine eigene Anfrage. Ein Lauf, der mit einer Korrektur beginnt, bekommt eine Bitte von wenigen Sätzen mit, in einem Gespräch mit Claude Code nur einmal. Der Manager nennt die Regel in der Antwort, die er ohnehin gibt. In der Vorschau vor dem Start steht dieser Teil als **Bitte um Regelvorschläge**.

Branchloom glaubt dem Agenten nicht einfach. Stehen die genannten Worte nicht wörtlich in deinem Text, gibt es keinen Vorschlag. Dasselbe gilt für Regeln, die es schon gibt, und für Texte, die nach Zugangsdaten oder privaten Pfaden aussehen. Ein Lauf oder eine Antwort bringt höchstens zwei Vorschläge. Je Projekt bleiben höchstens zehn offen, der älteste weicht. In einem Terminal liest Branchloom nicht mit. Dort kann ein Agent die Regel über dasselbe lokale Werkzeug melden wie [Rückfragen](AGENT_QUESTIONS.md).

Vorschläge liegen nur auf diesem Gerät. In einem Projekt, das mit einem Team geteilt ist, entstehen auf diesem Weg keine.

In einem gehosteten Teamprojekt entstehen sie im Team-Chat, sobald der Manager dort [mitliest](TEAM_SYNC.md#the-manager-reads-along). Korrigiert jemand ihn oder einen Agenten, steht der Vorschlag unter seiner Antwort, dazu unter **Entscheidungen** und bei den Projektregeln, mit dem Namen der Person und ihren Worten. Nur der Owner sieht ihn, auf seinem Gerät. Erst wenn er ihn übernimmt, speichert der Teamserver die Regel für die Agenten aller. Private Gespräche mit dem Manager im Teamprojekt ergeben keine Vorschläge.

Branchloom erkennt nicht, ob sich zwei verschieden formulierte Regeln widersprechen oder dasselbe meinen. Ein älterer Teamserver nimmt Regeln noch nicht auf, sie bleiben dann auf dem Gerät des Owners. Die Regeln sind nicht Teil des reduzierten Projektpakets; für eine vollständige Sicherung muss der lokale Branchloom-Datenordner gesichert werden.
