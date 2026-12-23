# Copy a team event to Google Calendar

In a desktop build with Google Calendar enabled, open the team calendar and choose **Google Calendar**. Sign in with the Google account that should receive the copy. Pick a confirmed event you participate in. Check the title, start, end and time zone before sending it. Signing in and previewing an event leave Google Calendar unchanged.

The first transfer creates a separate calendar called **Branchloom**. Each transfer copies one event. The copy contains the title and both times with their time zone, a random event ID and a private random marker for recovering interrupted requests. Check the title for sensitive information before transferring it. Branchloom marks the event private and sends no invitations. It omits the agenda, participant list, linked card, project and team identifiers.

## Keep a copy up to date

Reopen the dialog with the same account and select the event to check or update the copy. Each operation requires current project access. Before a write, Branchloom checks the team session, project, event revision and, for a transfer, participation. A changed team event needs a fresh selection. Drafts and meeting proposals cannot be exported.

- Changing or cancelling a team event does not update Google automatically. You can explicitly remove an existing copy after a cancellation. Removing the copy leaves the team event intact.
- Google edits never flow back to the team. Branchloom checks the saved version and uses [conditional requests](https://developers.google.com/workspace/calendar/api/guides/version-resources) for changes and deletions. If a Google edit conflicts, review the copy directly in Google Calendar. Recurring series are unsupported.
- Forgetting a link keeps the copy in Google Calendar. A later transfer can create a second copy. If you lose project access, manage the copy in Google Calendar.

## Account access and local data

Branchloom opens the system browser and uses the [desktop authorization flow](https://developers.google.com/identity/protocols/oauth2/native-app) with a temporary loopback callback and PKCE. It requests `openid` for the [account identifier](https://developers.google.com/identity/openid-connect/openid-connect) and [`calendar.app.created`](https://developers.google.com/workspace/calendar/api/auth) for calendars created by this app. It does not list your personal calendars or search your events.

Closing the dialog ends the local connection. The access token stays in memory for up to one hour. Branchloom stores no refresh token. To withdraw Google's permission, choose the revoke action while connected and confirm. Existing copies and local links remain. Closing a dialog cannot undo a write already received by Google.

An encrypted index in the desktop profile keeps track of the calendar and event IDs, revisions, content fingerprints, write markers and versions. It separates Google accounts and OAuth clients, and links each team event to the signed-in member, coordinator, workspace and project. The index contains no event titles, agendas or attendee lists. Without secure local storage, transfers are unavailable. Using another profile or device can create another calendar or copy.

## Recover from interruptions

Branchloom saves a [client-generated event ID](https://developers.google.com/workspace/calendar/api/v3/reference/events/insert) before sending an event. If the reply is lost, check the event again with the same account on this device. Branchloom checks that ID before attempting another write. It never schedules a background retry.

If a removal was interrupted, choose **Delete Google copy** to finish removing the event or **Copy event again** to keep it if it still exists. The latter can update the Google copy. A previous confirmation cannot remove or unlink a replacement copy. If another app added [event properties](https://developers.google.com/workspace/calendar/api/guides/extended-properties) while the response was missing, review the conflict in Google Calendar.

If calendar creation itself was interrupted, first check Google Calendar for an existing Branchloom calendar. Resetting the creation attempt may leave an extra calendar. If the linked calendar is missing, Branchloom checks again before resetting. Confirming a reset forgets **all** links to that calendar for the account in this desktop profile, across projects. It does not delete anything at Google.

## Enable a desktop build

The control is hidden by default. To enable it, configure the Google Calendar API and OAuth consent for a Google Cloud project, create a **Desktop app** OAuth client and allow the intended test accounts. Supply only the public client ID.

- For development, set `BRANCHLOOM_GOOGLE_CALENDAR_CLIENT_ID` before starting the desktop app.
- For a packaged build, supply `branchloomGoogleCalendarClientId` in the packaged app's `package.json` through the builder's `extraMetadata`. Packaged builds ignore the development variable.

Keep client secrets and user credentials out of the app and source tree. Automated tests use a simulated provider. Before distributing an enabled build, verify the browser callback, consent, calendar creation, time zones, conflict handling and revocation with a dedicated Google test account.
