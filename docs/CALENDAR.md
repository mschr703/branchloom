# Project calendar and agenda

The calendar reads the current project's saved cards and agent sessions. A planned date is a plan, not proof of completion. A completion appears only after someone explicitly marks the card complete. Moving a card to a Done column does not create a completion event.

The whole month always fits into the window. From about 1,150 pixels of window width the agenda stands beside the grid and scrolls on its own; in a narrower window it follows below. A day shows as many entries as it has room for, and the line below them that counts the rest opens the agenda of that day. The agenda switches between the current month and a selected day. It shows planned card dates, explicit completions, and observed starts and ends of agent sessions. Selecting a day opens that day's agenda; selecting a card title opens its card. Long agendas use 20 entries per page.

Agent events use the stored session timestamps and agent name. An exit code of zero is reported as a finished run; a failure or stop is labeled accordingly. If the result cannot be established, the agenda says so. It never estimates a percentage, says that a card is finished because an agent ran, or creates future dates for an agent session. The month grid counts session starts once per run, even when a run also ends that day.

Times are shown in the device's local timezone. An explicit completion displays the local clock time derived from its saved `completedAt` timestamp; a planned card date remains a day without a clock time. If a card's date changes, the current plan appears on the new day and its edit history remains in the card. The agenda is a local project view, not a shared team calendar or scheduled worker queue.

## Shared team calendar preview

Open **Team → Kalender** for a project linked to a team workspace. Project members with read access see the same coordinator-stored meetings and reviews. The calendar marks their actual start dates and the agenda shows local start times, participants who still have project access, and an optional link to a current card. A project owner or admin with task-management access can explicitly create, reschedule, or cancel an event. The editor records the device's IANA timezone along with UTC start/end instants. A stale revision cannot overwrite a teammate's edit; a retried mutation ID does not create a second event after an uncertain network reply. Events and cancellation history survive coordinator restarts. The list is limited to the first 500 events per project and signals truncation.

For a locally hosted team project, **Projektkalender → Teamtermine öffnen** links to the shared Team calendar. The local grid itself still shows only cards and sessions. The shared calendar does not infer commitments from chat, set review deadlines, check participant availability, notify offline devices, or send messages through external calendar services. Physical two-device acceptance remains open. No event is created by a model response.

The editor uses this device's current timezone. A local time skipped by the spring clock change cannot be saved. If the autumn clock change repeats an hour, the editor asks for the first or second occurrence separately for start and end, labels both UTC offsets, and stores the selected instants. Editing another field of a saved event keeps its previously selected occurrence. Synthetic Europe/Berlin gap/overlap and editor tests passed; the behavior on a physical second device and timezone changes while an edit is open remain unverified.

The team agenda also lists explicitly marked card completions from the current authenticated team-board snapshot, with the recorded local completion time and a link back to the card. They are read-only progress, separate from meetings and reviews. A completed agent run or a card moved to Done does not count. Only current, unarchived board cards appear; an older coordinator omitting completion timestamps shows none. This is not a permanent audit log, and it does not create or alter a team calendar event. The board may be a last confirmed snapshot during a connection outage; refresh after reconnecting for newer completions.

## Personal in-app reminders

The notification bell checks current authorized team calendars for the active project while Branchloom is visible. A reminder is eligible only when the current member is explicitly listed as a participant. The bell links back to the source event after rechecking access and cancellation. The event title and agenda are never stored in reminder preferences; only scoped IDs and timestamps for a reminder baseline, snooze, and dismissal are stored on this device. A confirmed project access loss clears that local reminder state and removes the visible item.

In **Mitteilungen anpassen → Teamkalender-Erinnerungen**, each person can turn reminders off, choose 0, 5, 15, 30, or 60 minutes or one day of lead time, and set local quiet hours. A due reminder during quiet hours waits until the quiet period ends. The notification can be deferred by ten minutes or dismissed; both decisions survive an app restart. When Branchloom was closed, a reminder for a previously seen upcoming event can be caught up for up to 24 hours after its start. The first authorized read sets a baseline to avoid suddenly notifying about old meetings.

A catch-up reminder that became due before quiet hours also stays hidden if Branchloom first resumes during the quiet period. It appears after quiet hours only when the coordinator still returns the confirmed event, the member still participates, and the 24-hour catch-up limit has not expired. This is checked at the actual delivery time, not just at the original scheduled reminder time.

The bell also tells participants once when somebody else moves or cancels an event that this device already knew. It shows the new and the previous time, or says that the event was cancelled. Opening or dismissing the notice settles it, also for the reminders of a closed app. A person's own change on this device, a new title, a later end and a new invitation cause no notice. Two moves between two reads count as one, and a move back to the known time as none. When both the known and the new time are over, there is no notice any more. Quiet hours hold such a notice back like a reminder. For this comparison the device keeps the last time and revision it told the person about, never the title. Switching the reminders off also switches these notices off.

This delivery is in-app and per device; it is not a push message or a server-side scheduler. The bell needs an open window. The next section describes the separate option for a closed app. Separate devices signed in as the same member do not share dismissal state. Events without an explicit participant do not trigger personal reminders, since an empty participant list can also result from revoked members being filtered on read. Project-wide reminder audiences, AI-extracted commitments, preparation summaries and an actual two-device test are still open.

## Reminders after closing Branchloom

**Mitteilungen anpassen → Teamkalender-Erinnerungen → Auch erinnern, wenn Branchloom beendet ist** is off until a person turns it on for this device. It is available only in the installed Windows app. A portable copy or source run has no lasting place that Windows can start and name in a notification, so the option stays disabled there.

When it is on, Branchloom registers one task for the signed-in Windows user in the Windows Task Scheduler. The task needs no administrator rights and never wakes the computer. It starts Branchloom without a window at the next known reminder times and every 15 minutes in between. Each check reads the current events of all saved teams with the saved access, shows due reminders as Windows notifications and ends.

- **Closed window:** Closing the last window ends Branchloom on Windows. The scheduled check covers this case.
- **Computer off, asleep or signed out:** Nothing runs. After the next sign-in or wake-up, Windows starts a missed check. A reminder is then caught up once if the event has not ended yet.
- **Moved event:** The next confirmed answer replaces the planned time. The participant gets one notification with the new and the previous time, and a reminder for the new time. If that reminder is already due, the notification about the move takes its place.
- **Cancelled event:** The participant gets one notification that it was cancelled, and the planned reminder is gone. On Windows it replaces a reminder of the same event that is still in the notification center.
- **Deleted event, removed participant, lost access, signed-out team:** The next confirmed answer removes the planned reminder without a notification. This is checked again at the moment of delivery.
- **No connection:** Branchloom tries again for about half a minute. After that, it shows only the last confirmed time, says when that was confirmed and states that the current status could not be checked. It does not show the title.
- **Quiet hours and lead time:** The same rules as in the bell apply, including clock changes. A reminder that would leave quiet hours after the event has ended is dropped.
- **Lock screen:** While Windows is locked or its state is unknown, the notification shows only the time. A move or cancellation is named, the title is not.
- **Do Not Disturb:** Windows then puts the reminder in the notification center without showing it on the screen. On Windows 11, the settings read this state (`NotificationMode`) and say so. On Windows 10, or without a clear answer, only the general sentence stays. Branchloom never changes this Windows setting.

Each event time and each change is announced at most once per device. A change is told only from a confirmed answer, never while the team is offline. Snoozing in the bell asks for exactly one more reminder; dismissing it there also stops the notification. The choice is saved before the notification is shown, so a crash can lose one notification but cannot repeat it. If Windows refuses a notification, the next check tries again and the settings name the problem.

A team that this device hosts is read from its own database during the check, because its coordinator closes together with Branchloom. The check opens this database read-only and starts no agents, terminals or migrations. If a person opens Branchloom during a check, the check ends and the window opens.

`background-reminders.json` in the Branchloom profile contains scoped IDs, times, the reminder settings and the result of the last check. It never contains titles, agendas or access data. Turning the option off removes the task and the planned times. Uninstalling removes the task as well. Clicking a notification opens the event only after access, cancellation and participation have been checked again.

The settings report success only after Windows has actually started a check. `npm run smoke:background-reminders` checks the whole flow on Windows with a synthetic team and a disposable profile, including the real Task Scheduler and the Windows notification history. It runs as a scheduled task itself, removes everything it created and never changes the task of an installed Branchloom.

## After a card review

Once the scheduled end passes, an outstanding review reminder can point to the linked card discussion. Branchloom checks the invitation, current card, topic mutes and project access. The bell and the device manager share the same reminder. Snoozing or dismissing it on this device affects both views. The manager shows at most one such prompt at a time and skips it in quiet mode. No extra timer or model call runs. An elapsed time slot does not establish attendance or a decision.

To record a next step, open the card discussion and choose a saved team message. A single line of up to 240 characters can fill the editable proposal. Check the previous step and submit the proposal for review. The message remains linked as the source. Only an owner or project admin can accept the change. Branchloom does not post a message, alter the event or start an agent automatically.

## Assigned card due notices

**Mitteilungen anpassen → Meine fälligen Teamaufgaben** is a separate, initially off option on this device. When enabled, the bell reads the current member's authorized team board while Branchloom is visible and shows up to five assigned, incomplete cards due today or in the previous 14 days. The calendar reminder quiet hours also silence these card notices. A click rechecks the member's project access, current assignment, due date and completion before opening the exact card. Dismissing or opening stores only scoped IDs and the planned date locally; a rescheduled card can appear again. Source card text is never saved in reminder preferences. A failed authorization or offline read removes stale card text from the bell. The coordinator board is limited to 200 current cards, so the bell marks incomplete results rather than implying all due tasks were checked.

These are factual card-date notices, not calendar events, AI Manager messages, background work or push notifications. The option and dismissals are local to this app profile; a second device can show the same card. A due date remains a plan, not evidence that the task is complete.
