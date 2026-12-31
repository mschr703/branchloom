# Letting the manager check regularly

A run that ended says nothing about whether the result is right. In a project on this device the manager can look every few hours, compare finished cards with what they ask for and say in the chat what is missing. As far as you allow it, it also creates cards for what is missing and sends agents back to work. It never deletes a card, takes a result into the project or uploads anything.

## Turning it on

Write what you want into the private project chat, for example “Schau alle 3 Stunden, ob alles richtig gelaufen ist”. Branchloom recognizes the rhythm with fixed words and opens a form with your sentence instead of asking the agent. **Regelmäßig nachschauen** above the chat opens the same form. Nothing starts before **Einschalten**. A sentence that was meant as a question can be sent as an ordinary message.

The form holds what the manager should look for, how often it looks (every hour up to once a day), [what it may do by itself](#what-it-may-do) and whether a [notification](NOTIFICATIONS.md) appears when something is wrong. It names the agent that will read the cards. This is the agent of the chat. **Nur jetzt nachschauen** looks once without an order.

An order runs for seven days. Then the manager asks whether to go on. It also asks after three failed looks in a row, and when another agent answers in the chat now.

## What it may do

| Level | New cards | Finished card with something missing | Failed run |
| --- | --- | --- | --- |
| **Nur berichten** | none | reports | reports |
| **Karten anlegen, Start nach Klick** (preselected) | creates them, an agent starts after your click | its agent corrects it once | starts once more |
| **Völlig autonom** | creates and starts them | its agent corrects it up to three times | starts once more |

The model only names what is missing and drafts new cards. Whether something may start follows from fixed rules:

- **New cards** go into the first column with their criteria, marked **Vom Manager** and with the card on which the manager noticed the problem. At most three in one look and five a day. A card that exists already is not created again, and a card of the manager leads to no further cards. What is missing on a card goes back to that card and does not become a new one.
- **A new card waits** until you press **Starten** in the report or on the card. Starting an agent on it yourself or moving it counts as your decision too. Until then no [queue](QUEUE.md) takes it. If the queue is running, the button reads **Freigeben** and the queue takes the card in its turn.
- **Völlig autonom starts a new card only in a folder of its own.** Without a commit in the project, or if the queue takes over results nobody has reviewed, the card waits for your click as well.
- **Corrections** count together with those after a [design check](DESIGN_CHECK.md). At most five a day come from the manager. A person who works on the card again starts the count anew. After that the card stands under **Entscheidungen** with what is missing. The same happens at once if the result is part of the project already, if other work lies in the same folder or if its agent cannot continue.
- **A failed run** starts again only if it worked on its own until the end. Stopped runs, runs in a terminal and runs at a usage limit are left alone.
- **An agent that runs in circles** is stopped when the same command error came back six times in a row. A long silence is no reason. The report quotes the error.

The manager uses the same places as every other agent. If none is free, or Git does not answer in time, the work waits. Before each start it checks whether the card has changed since. Turning the order off or choosing **Nur berichten** drops everything that has not started. A paused project starts nothing.

An order from before this choice existed keeps **Nur berichten**. If others work on the board too, the manager only reports.

In a hosted team the manager looks [from the team chat](TEAM_SYNC.md#the-manager-looks-at-the-board-by-itself) instead. There it reports what the shared board shows and does nothing by itself.

## An agent that does not get on

For this the manager needs no order and asks no model. In every project on this device it says once in the chat when an agent does not get on, with what shows it:

| What | When | What the chat quotes |
| --- | --- | --- |
| **Hat eine Frage an dich** | nobody has answered for 2 minutes | the question |
| **Lauf gescheitert** | the last run of a card failed and nothing followed within a minute | since when |
| **Nutzungslimit erreicht** | the run does not go on by itself and you have to decide | the program |
| **Immer derselbe Fehler** | the same command error came four times in a row | the error and how often |
| **Befehl dauert lange** | one command has not ended for 30 minutes | the command |
| **Meldet sich nicht mehr** | nothing has come from the agent for 15 minutes, and it waits for no command | since when |

This is what was recorded, not a judgment. A silent agent may still be thinking, so the chat says that it *may* be stuck.

- **It stops nobody.** The agent goes on. You can stop it on its card. Only where you allowed the manager more than **Nur berichten** does it act on repeated errors and failed runs as [described above](#what-it-may-do). There it reports them afterwards instead.
- **It says it once.** The same silence, question or error is not reported again, also not after a restart of the app. If the same agent falls silent once more, it takes twice as long until the next report.
- **It says what became of it.** The report changes as soon as the agent goes on, you answered, the card was started again or the run ended. If everything goes on before you have opened the chat, it does not appear there as news.
- The card, the results page and the overview of the agents show the same words instead of **arbeitet** as long as it holds.
- Time in which the computer slept does not count. A paused project is left alone until it goes on.
- Commands and errors are shortened to one line. Text that looks like a secret is removed. When you ask the manager what is stuck, its model only gets the kind and the minutes.

Whether you also get a [notification](NOTIFICATIONS.md) is the same choice as for its other reports. If the notification for the single event is on as well, for example for open questions, you get only that one.

## What it reads

One look covers up to 20 cards of the project whose last run ended well since the last look. For each card the agent receives:

- title, description and [acceptance criteria](CARD_ACCEPTANCE.md),
- where its agent says that each point can be seen, and whether Branchloom [found it there](CARD_ACCEPTANCE.md#was-der-agent-am-ende-zeigt). This only shows the manager where to look,
- the changed lines of the card, shortened if they are long,
- the last automatic test, opened pages and saved reviews of this work,
- the report of the agent, marked as its own statement.

A card whose text, change, test or report looks like it contains a secret is not sent. The report names it. Archived cards, information cards, completed cards and cards that somebody is working on or reviewing are left out. If nothing has happened since the last look, no agent is asked.

Questions, failed runs, failed checks, waiting workflows and agents without output for 30 minutes come from the records of this device, without a model. Time in which the computer slept does not count as silence.

## What a report says

The manager judges every criterion, or up to four points that it takes from a card without criteria. For **met** it has to quote the change, the test or the review. Branchloom looks the quote up word for word. If it is not there, the point becomes **Nicht belegt**. A point that only the report of the agent supports is marked as such, and the card does not count as right.

A card counts as **passt** only if every point is proven that way and no test failed. This is a reading of the material, not a test of the running app and not an acceptance. The criteria on the card show the last check with its time. They keep their own [references](CARD_ACCEPTANCE.md#belege).

A report with news stands in the chat at the place where it arrived. The chat then shows its beginning, also when the report is longer than the window. Earlier reports stay under **Regelmäßig nachschauen**, the last ten of them.

## Limits

- It looks only while Branchloom runs. After a longer break it makes up for one look, two minutes after the start of the app at the earliest.
- A paused project, a missing internet connection or a reached usage limit postpones the look.
- A look that was interrupted by closing the app counts as failed and is repeated.
- Each look is one call of the agent, two if the first answer was unusable. It counts as planning in the usage view.
- What it has decided to start begins two minutes after the start of the app at the earliest.
- It does not switch the queue on and does not change the title, text, column or priority of a card.
- Codex and Claude Code report their commands and errors. An agent with a program of its own or in a terminal is never called silent or running in circles, because nothing shows it.
- A project that is shared in the cloud does not offer regular checks yet. There it still says when an agent on this device does not get on.
- For a card that the manager named in the chat of a hosted team, [that chat](TEAM_SYNC.md#agents-speak-in-the-team-chat) says when its agent does not get on, not the private one. The agents of other team cards are not watched.
