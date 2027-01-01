# Member result handoff

This guide describes the handoff in the source tree. The steps below use German button labels. Availability depends on your app and team service.

A team member runs a personal CLI in a local Git worktree. The app reports the run state, exit code and relative paths of changed files. The coordinator does not receive CLI credentials, raw output or absolute member paths. Branchloom sends only the short [handoff note](RUN_HANDOFF.md) from the agent's final message with that report. If a reply is lost, the app can retry the report without restarting the CLI. Sharing the files is a separate decision.

## Member path

Open **Prüfung → Prüfer** on the shared card. Where offered, **Nachbessern lassen** starts a new run on the original device and carries over uncommitted changes. A review neither sends nor approves files. Close the review and return to the card for the latest result.

1. After the coordinator confirms a successful exit with code zero, the same member on the same device opens **Ergebnis ansehen** on the shared card. The read-only preview shows the reserved base, current HEAD, branch, at most 20 commits and 100 paths, and Git structure blockers. Many agents may not commit, so files without a commit count too and are part of the paths. Looking writes nothing into the repository.
2. The project owner grants `share_result` separately from `start_agent`. Individual corrections require both. Former team members cannot use the card to access or send files. The main process rechecks the member, device, project, card, run, grant and Git state. If files have no commit yet, Branchloom makes one on the run branch. It holds exactly what the member looked at, carries the card title and the Git name of the member, and runs no project hooks. Anything changed since then has to be inspected again. An open merge or rebase is left to the member. The screen described next runs before the branch moves, so a blocked file can still be fixed. It scans all new committed blobs since the base, including intermediate commits no longer present at HEAD. Known secret patterns, sensitive paths, programs, unknown binary files, Git LFS pointers, symlinks, submodules and exceeded limits block preparation. This screen cannot prove that all secrets are absent. The card names the files that hold a result back and the reason.
3. Check **Änderungen**. **Ordner dieses Laufs öffnen** opens the local files. If **Dateiliste seit Laufende geändert** appears, compare the added and removed paths and confirm **Ich habe die neue Dateiliste geprüft**. If the run reported no paths or no changes remain, start a new run for further work. Removing an uncommitted file can clear a warning. Deleting it cannot remove it from an earlier commit. If the check blocks a committed version, start a fresh run from the approved team version.
4. Check the recipient. On services that support sharing by name, a separate checkbox asks whether the owner may share this package with individual teammates after approval. It starts unchecked. The package includes changes since the previous team version and commit details such as name, email and message. Tick it only if you agree. Consent applies to this submission alone. Retrying a saved package cannot add consent.
5. Choose **Sichern und an … senden** for an individual correction with uncommitted changes or **An … senden** otherwise. If the files have changed since inspection, the card asks you to check them again. Branchloom saves a single-ref Git bundle and manifest outside the checkout in the member's app profile. The encrypted local outbox keeps the manifest and package path for one pending package per run. It does not encrypt the bundle bytes. Sending checks the current permissions, successful run and unchanged clean HEAD again, then uploads only the saved package and ID.
6. If the reply is lost, use **Eingang prüfen** where offered. It checks the receipt without uploading. **Nochmal versuchen** first asks for the same transfer ID and uploads the saved package only if the host has none. Branchloom does not silently repackage or retry the upload. **Abbrechen** removes only the local pending package. It cannot retract a transfer the host already accepted. If you intended to allow sharing and the first upload never reached the service, confirm that no receipt exists before discarding the local package. Review a new submission and select the sharing option again.

### What a result can contain

- Text files up to 512 KB each.
- Images, sounds and 3D models up to 10 MB each, including Roblox files such as `.rbxl` and `.rbxm`.
- 25 MB in total, counted over everything that is new since the base, not only the last version of a file.

Programs and libraries such as `.exe`, `.dll` or `.jar` are never sent. The first bytes of a file count as well, so a program with the name of an image is refused too. Fonts, videos, archives and other binary files are refused with their names. The check looks for known keys in images, sounds and models as well, but such a file can be compressed. A key or a script inside a `.rbxl` file can therefore stay unseen. The person who adopts the result decides whether to trust the file.

The comparison names the size of every file without lines, before and after. The owner also sees PNG, JPEG, GIF, WebP and BMP images as they were and as they will be, up to 10 MB and 8192 pixels per side. The type comes from the first bytes, and the images are read only when the comparison is open.

Both sides need a version of the app that knows this. An older app of the owner refuses to open a result with such files, and the result stays on the server until the app is updated.

A team can have both regular Git projects and projects with jointly approved work. A regular project keeps the existing branch, upload and undo controls. After a joint publication, check the selected project's `memberCorrections` flag before sending a follow-up. Sharing with a specific person also requires `ownerCorrectionPickup` and compatible apps. Earlier services may offer only `memberResults`, or local review with sending disabled.

For a hosted coordinator with mixed projects, pass `'project'` as the result pickup option of `TeamCoordinatorHttp` and forward the matching authenticated endpoints. The service advertises `projectCorrections` and chooses the route for the current revision of each project. Reserve `'corrections'` for a service that deliberately uses that route everywhere. Pickup is off by default. Once protected correction records exist, the coordinator refuses to open the database in the older pickup mode.

## Coordinator and host path

The coordinator checks live `share_result` permission, member/run ownership, project, device, base and successful outcome before and after reading the bounded HTTP body. It writes accepted bytes to app-data quarantine outside the Git project and records an exact receipt. A receipt contains the workspace/project/card/run/member/device IDs, base and head commits, changed relative paths, byte count, SHA-256 and timestamps. It does not contain a member checkout path, raw agent log or CLI token. A read-only project member cannot fetch the package through the member receipt route.

## Adopt a result

### Review a single correction for a shared version

On a service that supports individual corrections, each package comes from one successful run on the agreed team version. A read-only review has no files to submit. If a card has its own branch or a linked repository, review the changes on that branch or in that repository. For work under a joint agreement, choose **Zur gemeinsamen Prüfung** where offered.

Start with the result you want to review.

- For a member's submission, open **Entscheidungen** and select that result. On the card, open **Änderungen**. Check the author, files and comparison. **Nach dem Agentenlauf geändert** means the submitted file list differs from the original run report.
- For your own submission as owner, choose **Eigene Änderungen für das Team prüfen** on the card. Check the files. Choose **Sichern und zur Prüfung übertragen** if you have uncommitted changes, or **Zur Prüfung übertragen** otherwise. After the transfer, open that result under **Entscheidungen** or return to **Änderungen** on the card. Approval is a separate step.

If the project has a test, **Diese Korrektur testen** runs project code on the owner's device. A failed test blocks approval. Without a test, choose **Korrektur prüfen** or, for your own result, **Änderungen prüfen und freigeben**. Read the warning before confirming. Required reviews and workflow confirmations still apply.

Check the proposed version and any affected cards, then choose **Für das Team übernehmen**. This publishes that exact correction. If the reply is lost, check the decision on the same transfer. A changed result or team version requires another review.

Update Branchloom on every device in the team before you publish the first individual correction for a shared version. From then on, an older app reports an invalid version for that project and can no longer set up its folder for agents there. Its board, chat and whiteboard keep working.

Publishing a version and completing a card are separate actions. To change a published result, review a follow-up correction on the current version. Returning to an old local folder does not revert the team's decision.

### Compare an earlier contribution with a corrected version

Suppose two people changed different parts of the same file and the owner accepted one result first. The second contributor can open their original card on the same device and choose **Auf neuem Stand vergleichen**. Branchloom compares the original base, the saved contribution and the current approved version. You need a complete local copy, current project access and permission to run and share results.

1. Review the proposed changes. If the current version already includes your work, you can stop here.
2. Keep **Ohne Agent auf aktuellen Stand bringen** to prepare a separate working copy without calling a model. Choose the agent option only if you want further work in that copy. Changing modes requires a fresh comparison.
3. Confirm the exact comparison. Review and test the resulting files before sending them. The owner still approves the result separately.

The existing folders stay intact. If the comparison cannot safely combine the files, agree with the owner in the card conversation on which edits to keep. It takes up to 24 text files of at most 256 KB each and 512 KB in all. Pictures, programs, hidden files, folders such as `users` or `home` and anything that looks like credentials are left out. Branchloom then names those files. Cancel the comparison and start the card again on the current team version. After cancelling a reservation before work begins, reopen the card and compare again. A previous confirmation cannot authorize a different version.

### Recheck a prerequisite after a permission change

A prior approval may no longer cover the current team version. Check **Prüfer → Funktion** on the prerequisite card for a fresh independent review. The team owner can open the dependent card, choose **Aktuellen Stand prüfen**, inspect the exact version and confirm it for that link. This leaves the original contributor's withdrawn permissions unchanged. If permissions or inputs change again, repeat the check. A human step may need a new confirmation too.

### Other results and changes to the same file

Before you approve a correction, check which other cards it affects.

- **Weitere Ergebnisse auf diesem Stand** counts other work based on the same starting version and names up to five cards. Work already in progress stays on that original version when you approve a correction. Branchloom keeps their files separate. Agree in the card chat who will bring an older result up to date. If needed, open the new team version under **Team → Mitglieder** and start a fresh run. The old run's folder stays intact.
- **Frühere Beiträge in denselben Dateien** shows the affected earlier approvals and the shared file paths. Expand **Weitere Dateien** if necessary. A file can keep its name and still lose behavior that another card needs.

For an overlap, choose one of the following before approval. One choice covers all affected contributions, even when only the first five titles are shown. Neither option is selected in advance.

- Choose **Diese Fassung gilt auch für Folgekarten …** only if the new version preserves the earlier work. For example, changing a button's color can preserve the action that a later card depends on. Branchloom can then count that earlier contribution towards the prerequisite.
- Choose **Frühere Fassung ersetzen** if the new version replaces the earlier work, even if the file name is unchanged. This is the only choice if a required file was removed, renamed or could not be verified at its old path. Branchloom leaves existing links in place.

If you are unsure, cancel the confirmation and inspect the files again.

To update a prerequisite, someone with planning approval rights opens **… → Wartet auf …** on the dependent card. If the replacement now supplies what the card needs, use **Karte hinzufügen** to add it first where possible. Check the new link, then use **Nicht mehr auf „…“ warten** on the old manual link. Each change saves immediately. The picker allows up to eight prerequisites. A link without the remove button cannot be changed here.

Branchloom follows the approvals back to the original contribution. Manually setting a new project version breaks that connection, even if the commit matches.

### Share an approved copy with a teammate

Where the service supports sharing by name, the owner can offer their own approved package or one the sender explicitly allowed them to share. Approving the correction alone does not give anyone else a copy.

1. Open **Team → Mitglieder → Gemeinsamer Projektstand** on the approved version. Choose **Kopie teilen …**. Only eligible teammates who can read code and start agents are listed. The list excludes you and the original sender.
2. Choose **Freigeben …** next to one name. If two people have the same name, check the identifier beside it. Check the version and recipient again, then choose **Diese Fassung freigeben**. The recipient can now review this one package. Later versions need a new grant.
3. To stop further pickup, choose **Widerrufen …** beside the name, then **Zugriff widerrufen**. If you opened a different folder or the approved copy is missing, **Freigaben prüfen …** still allows revocation. Open the approved copy before granting new access. If the reply is lost, **Erneut prüfen** reloads the list without repeating the change.

Losing permission to start agents or read code ends the grant. Copies already downloaded remain on the device. If a grant is withdrawn and later renewed, review the files again before switching.

### Use the approved version on this device

Open **Team → Mitglieder → Gemeinsamer Projektstand**. A named recipient can also follow **Team öffnen** from the card. Wait for active runs and terminals to finish before changing folders.

- **Neuen Stand holen** makes an approved commit available for future runs. If the owner shared a package with you, Branchloom checks the grant, the previous commit and the selected repository. The files you are editing, your branch and the staging area stay as they were. A previous version in the same Git repository works even if you are editing an earlier commit. Branchloom keeps each received package in that repository so a later correction can use it after routine Git cleanup. These packages take up disk space even when you keep working on your original version.
- When both sources are available, **Neuen Stand holen** retrieves the package shared with you. **Einmal über Git holen** uses your Git remote for this attempt only.
- **Neuen Stand automatisch holen** uses your Git remote. **Freigegebene Team-Pakete in diesem Ordner automatisch holen** is a separate choice for one person, project and folder on this device. Both options require the app to be running. A new approved package still needs a personal grant. Turning this off stops future pickup. Copies already received stay on the device.
- If the team goes offline while you are signed in, choose **Automatischen Abruf für Git und Team-Pakete ausschalten** under **Team → Mitglieder**. This stops both automatic methods for this project and account on this device. Existing copies stay on disk. Review both settings once the connection returns.
- To work directly in the new version, choose **Getrennte Kopie wählen …** where offered. Check the version and confirm with **Arbeitskopie verwenden**.
- Choose **Korrektur prüfen** when the previous version is open in the selected folder. Otherwise choose **Bisherige Kopie wählen** and check **Quelle** against the version number and the first 12 characters of the commit. To review a package shared with you for version 4, the repository must contain version 3. It may still have version 2 open. When you restore your own copy as owner, the folder must have version 3 open. In either case, a repository missing version 3 cannot supply that step.
- Check the source, target and file names in the preview. Press **Esc** to cancel, or choose **Arbeitskopie verwenden** to switch this device to a separate copy. The previous folder keeps its staged, unstaged and untracked files. This starts no agent.
- If the grant disappears, ask the owner to check your access to this version.
- If you have access but lack the previous version, ask an authorized teammate for a Git copy of the approved version itself. Use **Ordner wählen** to select that folder after verification. This also works on a new device. It does not publish a version or download earlier corrections.

A normal background fetch never switches to a correction. For a run tied to an earlier folder, use **Ordner dieses Laufs öffnen** to inspect its files. Start any follow-up from the current team version.

### Adopt into the owner's Git folder

The steps below apply to the original result pickup flow. A hosted coordinator that advertises `memberResults` lets the owner's device handle Git. A team hosted on the owner's device reads the received package from its local quarantine. See [On the device of the owner](#on-the-device-of-the-owner) for differences.

1. The owner sees waiting results on the board, at the top of the card, under **Entscheidungen** and on the results page. A member sees only their own results and what the owner decided. The server gives the package to the owner alone.
2. **Ergebnis ansehen** fetches the package once, checks size, SHA-256, the single allowed ref, the base and the changed paths against the receipt, and joins it with the branch of the project folder. This happens in an object folder of its own that is removed again, so looking changes nothing in the repository. The comparison shows what changes in the project of the owner, not only what the member did. Files that both changed are named, and nothing is adopted then.
3. The first click on **Übernehmen** runs the test of the project on the joined state in a temporary copy. It says before that this runs code of the colleague on this device. The second click moves the branch of the project folder. It is tied to exactly the state on screen: if the project or the result has changed since, the app looks again. An agent that is working in the project folder, open files there that the result would touch, an open merge and a detached HEAD block the adoption. Hooks and Git settings from the package never run.
4. A test that fails always blocks the adoption. A project without a test says before the second click that nobody has checked whether everything still works, and that click then counts as a separate confirmation for this one result. If the project has other npm scripts, the owner can choose one of them as the test.
5. After the adoption the member reads **übernommen** at the card and the card moves to the finished ones, unless a run or an agreement holds it. **Für alle freigeben** then makes the new state the base of new runs and releases the cards that waited for this one. The commits themselves do not travel through the team server. Everyone who works on the project needs them in their own folder, for example through GitHub. So the app first looks whether the remote of the folder already has the new state. If not, or if there is no remote, it asks, because a member who does not have that state cannot start an agent any more. A member who lacks it finds **Neuen Stand holen**. That gets the commits from the remote of their own folder and leaves its branch and files as they are.

   Both sides can do this by themselves. The owner can switch on [uploading adopted work](GIT_DEFAULTS.md#übernommenes-automatisch-hochladen); sharing the new state stays a click of its own. Every member can switch on **Neuen Stand automatisch holen** for one project on one device. Branchloom then gets a shared state while the app is open, without a click. The folder itself only moves along if it has no unsaved changes and no commits of its own, no agent works in the project and Git can simply go forward. Otherwise it stays as it is and the app says why; agents start from the new state all the same. Folders with Git LFS or another filter always stay.
6. **Nicht übernehmen** only records the decision. The result stays available and can still be adopted later.
7. **Zurücknehmen** next to an adopted result shows what would go away and takes it out of the project folder with a new commit. History is never rewritten, so this also works after the state was uploaded or shared. The member then reads at the card that it was not adopted, the card goes back to where it came from, and **Für alle freigeben** gives the new state to everybody. Until then new runs still start from the state with the result, and joining them does not bring it back. The same result can be adopted again later. The rules are those of [an own card](INTEGRATION_QUEUE.md#zurücknehmen).

In this original flow the owner adopts their own work locally, without a package. If files still need a commit, Branchloom creates it on the run branch at adoption with the title of the card. More than 500 new files, another repository inside the folder and an unfinished Git operation stop that with a reason.

If the server does not hear about a decision, the app reports it the next time the result is opened. Packages count towards the limit of the server of 256 MiB. Every cloud team has its own limit, shared by all its projects. Once it is reached, the member reads that there is no room left, and the result stays on their device.

### Start a dependent workflow card on a local team

When the owner's computer hosts the team and a member changes files, two decisions matter. The reviewer confirms the workflow step and the owner adopts the member's result. Either can happen first. A preview or upload alone leaves the next card waiting.

For a card with two prerequisites, adopt both results into the project branch. Branchloom checks the original runs, the adoption records and the files at the proposed starting commit. Separate edits to the same text file can pass when Git reproduces the exact approved two-parent merge. A withdrawn result, a conflicting edit or an older pinned starting point keeps the card waiting.

If a teammate's copy lacks the commit, make the approved state available through the shared Git remote and use **Neuen Stand holen** on the teammate's device. Check the starting point in the new preview. The teammate's existing working files stay in place.

### How long a package stays

A service can tell the coordinator how many days a package stays after the decision, for example `{ adoptedDays: 14, declinedDays: 30 }` as the last argument of `TeamCoordinatorHttp`. With `true` instead, every package stays.

- A package that waits for a decision is never deleted.
- The receipt and the decision stay for good, so both sides still read what became of the result. Only the package goes.
- A declined result says how many days it can still be adopted. A different decision starts a new period.
- The coordinator counts the time during which it runs and never asks the clock of the computer. A wrong clock therefore deletes nothing too early. While the service is off nothing is counted, so a package can only stay longer.
- The deletion is written down before the file goes. If the service stops in between, the next pass deletes the file. A package that is being fetched at that moment still arrives completely.
- An adoption that the app could not report in time is still accepted later, without the package.
- Backups ask only for packages that were not deleted this way. An older version of the coordinator or of a backup tool does not know this note and reports such a package as missing.

## Check a combined result before integration

Open the combined result for a reviewed group to inspect the exact working copy. A static navigation check follows a selected path through the captured HTML at desktop and mobile widths. It can show that a link is hidden or its target is missing. It cannot test a JavaScript application or run a game.

For an interactive project, open the verified copy and record the steps, expectations and actual observations of a manual trial. The local report identifies the tested revision, contribution commits, cards and runs. A repeat carries over the steps only. Results from other revisions stay associated with their original revision. Neither check publishes the report or merges the changes.

### Share a check summary

After sharing the Git report, the owner can select **Prüfstatus teilen …** in the same results window. Review the counts and times before confirming. The team sees the latest matching static checks for desktop and mobile separately, and the latest manual trial. Missing data means the owner has not reported that check. A static result counts pages in the selected route. It does not show that a game ran or that a user completed a transaction.

The shared summary contains only timestamps and counts of expected, failed and open steps, linked to the existing report. Notes, file paths, screenshots, page names and local attempt identifiers stay on the owner’s device. The owner can replace the summary after another trial or use **Prüfstatus zurückziehen** even during a project pause. The Git report, file grants and local observations remain separate.

Changes to the source revisions or a withdrawn contribution invalidate the shared status along with its report. An older coordinator keeps observations local. A shared check never creates a branch, promotes a base or grants permission to start an agent.

### Find the report and its source cards

Open the owner’s report in **Activity** or **Changelog** to see the shared counts for that specific combination of runs. A failed mobile check appears in the activity failure filter even when the JSON comparison passed. A joint npm test on the same commit has its own entry. These views read up to four current reports for visible cards. They refresh periodically, so use **Refresh** to check for a recent withdrawal. Withdrawing the counts leaves the underlying Git report in place.

On a shared card, **Open result** leads to its agreement. Choose a linked card or the suggested follow-up to inspect the source. If you have an unsaved edit, cancelling the switch keeps the edit on its original card. **Design captures** filters the available captures to that card. Only your own local captures and image shares visible to your account can appear. An owner must still choose to view a shared image. **Back to card** uses the original card ID even if two cards have the same title.

## On the device of the owner

Where the team server runs on the device of the owner, these points differ from a cloud project:

- **Alle Projekte** and the bell name waiting results as well, and **Ansehen** opens the card at the comparison.
- The adoption keeps its records with those of the [own cards](INTEGRATION_QUEUE.md): a `member-transfer` entry for the exact receipt, with the test that ran and the state before and after. It does not invent an agent session on this device. The test chosen for the project under integration is the one that runs.
- If the card asks for a review on the board first, the place of **Übernehmen** names the missing ones and leads to them. An approval counts for the package that lay there, so a newer one from the same run needs its own.
- The project must not be paused, and a result waits while an own card is being adopted.
- New runs of members start from the state of the project folder at once, so there is no **Für alle freigeben**.
- If the owner later works on the same card, that work is adopted as usual. A result that the older version of this page had only noted for adoption does not stand in its way.
- The member source is never adopted by itself, even when automatic integration is on for own cards.

Each package is limited to 32 MiB. Quarantine has a 256 MiB aggregate limit, including leftover files, and accepts at most three new packages per run. Exact replay of an accepted transfer ID returns the original receipt; changed bytes or metadata under that ID fail. Durable receipts survive an app restart. An offline copy of a hosted team includes every package with a receipt and checks it against size and SHA-256. On a team that runs on the computer of the owner, packages are still not deleted by themselves.

## Verified and still open

Automated tests cover two independent Git checkouts, an actual HTTP coordinator and client, a real committed Git bundle, exact receipt replay, a denied viewer fetch, host receipt discovery and an unchanged host project until the adoption. Separate tests cover revoked sharing during upload, altered identities, dirty worktrees, known sensitive content, invalid refs and bundles, quota enforcement and host divergence. These checks use synthetic local projects.

The integration queue distinguishes host-local sessions from imported member transfers. A member submission requires manual review of the exact receipt. The owner checks whether the work still makes sense for the project. Local checks alone do not establish behavior on two physical devices, after a network interruption or in a packaged release. See [Team synchronization](TEAM_SYNC.md) for the broader plan.
