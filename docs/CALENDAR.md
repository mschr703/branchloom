# Project calendar and agenda

The calendar reads the current project's saved cards and agent sessions. A planned date is a plan, not proof of completion. A completion appears only after someone explicitly marks the card complete. Moving a card to a Done column does not create a completion event.

The agenda below the month grid switches between the current month and a selected day. It shows planned card dates, explicit completions, and observed starts and ends of agent sessions. Selecting a day opens that day's agenda; selecting a card title opens its card. Long agendas use 20 entries per page.

Agent events use the stored session timestamps and agent name. An exit code of zero is reported as a finished run; a failure or stop is labeled accordingly. If the result cannot be established, the agenda says so. It never estimates a percentage, says that a card is finished because an agent ran, or creates future dates for an agent session. The month grid counts session starts once per run, even when a run also ends that day.

Times are shown in the device's local timezone. An explicit completion displays the local clock time derived from its saved `completedAt` timestamp; a planned card date remains a day without a clock time. If a card's date changes, the current plan appears on the new day and its edit history remains in the card. The agenda is a local project view, not a shared team calendar or scheduled worker queue.

## Shared team calendar preview

Open **Team → Kalender** for a project linked to a team workspace. Project members with read access see the same coordinator-stored meetings and reviews. The calendar marks their actual start dates and the agenda shows local start times, participants who still have project access, and an optional link to a current card. A project owner or admin with task-management access can explicitly create, reschedule, or cancel an event. The editor records the device's IANA timezone along with UTC start/end instants. A stale revision cannot overwrite a teammate's edit; a retried mutation ID does not create a second event after an uncertain network reply. Events and cancellation history survive coordinator restarts. The list is limited to the first 500 events per project and signals truncation.

This is the first S05d slice. For a locally hosted team project, **Projektkalender → Teamtermine öffnen** links to the shared Team calendar. The local grid itself still shows only cards and sessions. The shared calendar does not create reminders, infer commitments from chat, set review deadlines, check participant availability, notify offline devices, or send messages through external calendar services. Physical two-device and daylight-saving transition acceptance remain open. No event is created by a model response.

During the autumn clock change, a local clock hour can occur twice. The current `datetime-local` editor chooses the device runtime's interpretation and has no offset selector for the two possible instants. Check the saved time after such an edit; precise ambiguous-hour selection is still open.
