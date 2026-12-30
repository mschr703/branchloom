# Notifications and sounds

The bell lists open work of this device. On top of that, a person can choose a desktop notification, a sound, or both for single events. After an update every event is off, so nobody gets more notices than before. The choices are under **Settings → Notifications**. The gear in the bell opens the same page.

| Event | Announced when |
| --- | --- |
| Question from an agent | A running card session saved a question that has no answer yet. |
| Agent run failed | A run of this device ended with an error. A run stopped by a person is not announced. |
| Check failed | A browser check of a card failed or broke off, or its automatic npm test failed. |
| A workflow is waiting for you | A workflow needs an approval, a manual step or a review, reached a stop point, or could not start. A queue stopped by itself. A run that reached its usage limit needs a decision, for example at the weekly limit. Pauses chosen by a person and planned continuations are not announced. |
| The manager found something | The manager [checks regularly](MANAGER_WATCH.md) and a finished card misses something, a new card of the manager or something else waits, or it stopped an agent that ran in circles. Also when [an agent does not get on](MANAGER_WATCH.md#an-agent-that-does-not-get-on), unless you are told about that event anyway. Also when the checks stopped and it asks whether to go on, and when its [look at the board of a hosted team](TEAM_SYNC.md#the-manager-looks-at-the-board-by-itself) found news and you are not looking at the team chat. |
| Agent without new output | A running agent printed nothing for 10 minutes and has no open question. It may be thinking or waiting for input, Branchloom cannot tell which. Time in which the computer slept does not count. For an agent on this device that works on a card from a team chat it is announced when [the chat hears about it](TEAM_SYNC.md#agents-speak-in-the-team-chat). |
| Plan is ready | An agent finished a workflow plan for review, or the manager finished a proposal that orders a board or the ideas. Edits by a person and a proposal that a person stopped are not announced. |
| A card is free to start | Every card it waited for has a proven result or was released by a person, see [Wartet auf](PARALLEL_RUNS.md). A card that already ran is not announced. For a team project only the device that holds the project announces it. Other members see it on their open team board. |
| Agent run finished | A run ended without an error. This does not say that the task is done or correct. |

## One notice for each event

- Events that existed before the switch was turned on, or before Branchloom started, are not announced.
- A failed run also pauses its workflow. Within one minute, a less urgent event of the same card is left out. The table starts with the most urgent event.
- Several events of one kind at the same moment share one notification with a number. A click on it opens the list in the bell. A click on a single one opens the card, workflow, queue, plan or check. For a proposal of the manager it opens the board or the ideas with the proposal in front. If another planning window is already open, that one stays.
- One moment plays one sound. The notification itself is silent.
- While Branchloom has the focus, only the sound plays.
- Work that the bell already lists as open is not listed a second time under "New events".

## Quiet hours

Quiet hours suppress notifications and sounds of these events. The events still appear in the bell and are not announced later. Reminders for team meetings keep their own quiet hours, see [Calendar](CALENDAR.md).

## Privacy

A notification can appear on a lock screen. It names the kind of event only, never a project, card, question or file. The settings are stored in `event-notices.json` in the app data folder of this device and contain no work.

Sounds are made in the app. There is no sound file and no request to a server.

## Limits

- Notices need a running Branchloom. A run interrupted by closing the app appears in the bell after the next start.
- The list of new events starts empty with every start of the app.
- Only runs on this device are covered. Runs of other team members appear under team messages.
- A team message in the bell names the person, the card and the time. The words themselves stay in the conversation.
- A message that mentions you stands at the top of the team messages in the bell, see [mentions](TEAM_SYNC.md#mentioning-a-person-or-the-manager). It has no desktop notification and no sound.
- A proposal of the manager lives in the memory of the app. It leaves the list when it is accepted or discarded, after one hour, and when Branchloom closes. A proposal that failed is not announced.
- If the operating system refuses a notification, the settings say so after the attempt.
