# Project calendar and agenda

The calendar reads the current project's saved cards and agent sessions. A planned date is a plan, not proof of completion. A completion appears only after someone explicitly marks the card complete. Moving a card to a Done column does not create a completion event.

The agenda below the month grid switches between the current month and a selected day. It shows planned card dates, explicit completions, and observed starts and ends of agent sessions. Selecting a day opens that day's agenda; selecting a card title opens its card. Long agendas use 20 entries per page.

Agent events use the stored session timestamps and agent name. An exit code of zero is reported as a finished run; a failure or stop is labeled accordingly. If the result cannot be established, the agenda says so. It never estimates a percentage, says that a card is finished because an agent ran, or creates future dates for an agent session. The month grid counts session starts once per run, even when a run also ends that day.

Times are shown in the device's local timezone. An explicit completion displays the local clock time derived from its saved `completedAt` timestamp; a planned card date remains a day without a clock time. If a card's date changes, the current plan appears on the new day and its edit history remains in the card. The agenda is a local project view, not a shared team calendar or scheduled worker queue.

## Shared team calendar preview

Open **Team → Kalender** for a project linked to a team workspace. Project members with read access see the same coordinator-stored meetings and reviews. The calendar marks their actual start dates and the agenda shows local start times, participants who still have project access, and an optional link to a current card. A project owner or admin with task-management access can explicitly create, reschedule, or cancel an event. The editor records the device's IANA timezone along with UTC start/end instants. A stale revision cannot overwrite a teammate's edit; a retried mutation ID does not create a second event after an uncertain network reply. Events and cancellation history survive coordinator restarts. The list is limited to the first 500 events per project and signals truncation.

For a locally hosted team project, **Projektkalender → Teamtermine öffnen** links to the shared Team calendar. The local grid itself still shows only cards and sessions. The shared calendar does not infer commitments from chat, set review deadlines, check participant availability, notify offline devices, or send messages through external calendar services. Physical two-device acceptance remains open. No event is created by a model response.

The editor uses this device's current timezone. A local time skipped by the spring clock change cannot be saved. If the autumn clock change repeats an hour, the editor asks for the first or second occurrence separately for start and end, labels both UTC offsets, and stores the selected instants. Editing another field of a saved event keeps its previously selected occurrence. Synthetic Europe/Berlin gap/overlap and editor tests passed; the behavior on a physical second device and timezone changes while an edit is open remain unverified.

## Personal in-app reminders

The notification bell checks current authorized team calendars for the active project while Branchloom is visible. A reminder is eligible only when the current member is explicitly listed as a participant. The bell links back to the source event after rechecking access and cancellation. The event title and agenda are never stored in reminder preferences; only scoped IDs and timestamps for a reminder baseline, snooze, and dismissal are stored on this device. A confirmed project access loss clears that local reminder state and removes the visible item.

In **Mitteilungen anpassen → Teamkalender-Erinnerungen**, each person can turn reminders off, choose 0, 5, 15, 30, or 60 minutes or one day of lead time, and set local quiet hours. A due reminder during quiet hours waits until the quiet period ends. The notification can be deferred by ten minutes or dismissed; both decisions survive an app restart. When Branchloom was closed, a reminder for a previously seen upcoming event can be caught up for up to 24 hours after its start. The first authorized read sets a baseline to avoid suddenly notifying about old meetings.

This delivery is in-app and per device; it is not an operating-system push or a server-side scheduler. It cannot notify while Branchloom is closed. Separate devices signed in as the same member do not share dismissal state. Events without an explicit participant do not trigger personal reminders, since an empty participant list can also result from revoked members being filtered on read. Project-wide reminder audiences, AI-extracted commitments, preparation summaries and an actual two-device test are still open.
