# Member result handoff

This is the implemented source path, not an installer-release or two-physical-device acceptance claim. An executing team member runs a personal CLI in a local Git worktree and reports bounded state, exit code and relative changed paths. CLI credentials, raw output and absolute member paths do not go to the coordinator. Only the short [handoff note](RUN_HANDOFF.md) that the agent writes for the next run of the card is taken from its last message and sent with the report. A terminal report may be retried after a lost response without restarting the CLI. Source code crosses the boundary only through the separate, deliberate handoff below.

## Member path

Open **Prüfung → Prüfer** on the shared card. Where offered, **Nachbessern lassen** starts a new run on the original device and carries over uncommitted changes. A review neither sends nor approves files. Close the review and return to the card for the latest result.

1. After the coordinator confirms a successful exit with code zero, the same member on the same device opens **Ergebnis ansehen** on the shared card. The read-only preview shows the reserved base, current HEAD, branch, at most 20 commits and 100 paths, and Git structure blockers. Many agents may not commit, so files without a commit count too and are part of the paths. Looking writes nothing into the repository.
2. The project owner grants `share_result` separately from `start_agent`. Individual corrections require both. Former team members cannot use the card to access or send files. The main process rechecks the member, device, project, card, run, grant and Git state. If files have no commit yet, Branchloom makes one on the run branch. It holds exactly what the member looked at, carries the card title and the Git name of the member, and runs no project hooks. Anything changed since then has to be inspected again. An open merge or rebase is left to the member. The screen described next runs before the branch moves, so a blocked file can still be fixed. It scans all new committed blobs since the base, including intermediate commits no longer present at HEAD. Known secret patterns, sensitive paths, programs, unknown binary files, Git LFS pointers, symlinks, submodules and exceeded limits block preparation. This screen cannot prove that all secrets are absent. The card names the files that hold a result back and the reason.
3. Check **Änderungen**. **Ordner dieses Laufs öffnen** opens the local files. If **Dateiliste seit Laufende geändert** appears, compare the added and removed paths and confirm **Ich habe die neue Dateiliste geprüft**. Check the recipient, then choose **Sichern und an … senden** for an individual correction with uncommitted changes or **An … senden** otherwise. If the folder has changed since, nothing is sent and the card asks to look again. A single-ref Git bundle and manifest are saved outside the checkout in the member app profile. The encrypted local outbox keeps the manifest and package path for one pending package per run; the bundle bytes themselves are local files, not encrypted by this outbox. Sending rechecks the current grant, successful run and unchanged clean HEAD, then uploads only the saved package and ID.
4. After an uncertain upload response the card says that sending was interrupted. **Nochmal versuchen** first asks for the receipt of the same transfer ID and uploads the saved package only if the host has none, so a result arrives once. Branchloom does not silently repackage or retry the code upload. **Abbrechen** removes only the local pending package; it cannot retract a transfer already accepted by the host.

### What a result can contain

- Text files up to 512 KB each.
- Images, sounds and 3D models up to 10 MB each, including Roblox files such as `.rbxl` and `.rbxm`.
- 25 MB in total, counted over everything that is new since the base, not only the last version of a file.

Programs and libraries such as `.exe`, `.dll` or `.jar` are never sent. The first bytes of a file count as well, so a program with the name of an image is refused too. Fonts, videos, archives and other binary files are refused with their names. The check looks for known keys in images, sounds and models as well, but such a file can be compressed. A key or a script inside a `.rbxl` file can therefore stay unseen. The person who adopts the result decides whether to trust the file.

The comparison names the size of every file without lines, before and after. The owner also sees PNG, JPEG, GIF, WebP and BMP images as they were and as they will be, up to 10 MB and 8192 pixels per side. The type comes from the first bytes, and the images are read only when the comparison is open.

Both sides need a version of the app that knows this. An older app of the owner refuses to open a result with such files, and the result stays on the server until the app is updated.

The team service advertises the supported handoff before the app enables sending. A hosted service using `memberCorrections` accepts individual corrections on the agreed version. The older `memberResults` capability enables ordinary pickup only. When neither capability is available on a cloud server, the member can still review local files. Sending stays disabled. A receipt for an earlier submission stays on the server.

For a hosted coordinator, pass `'corrections'` as the result pickup option of `TeamCoordinatorHttp` and forward the matching authenticated endpoints. The default keeps pickup off. Once the service stores protected correction records, it refuses to open the same database in the older pickup mode.

## Coordinator and host path

The coordinator checks live `share_result` permission, member/run ownership, project, device, base and successful outcome before and after reading the bounded HTTP body. It writes accepted bytes to app-data quarantine outside the Git project and records an exact receipt. A receipt contains the workspace/project/card/run/member/device IDs, base and head commits, changed relative paths, byte count, SHA-256 and timestamps. It does not contain a member checkout path, raw agent log or CLI token. A read-only project member cannot fetch the package through the member receipt route.

## Adopt a result

### Review a single correction for a shared version

When the team service offers individual corrections, the device that made the change and the owner can work from one agreed project version without exchanging Git commands. The member chooses **Ergebnis ansehen**, checks the files and sends that specific result. After delivery, the owner opens the result under **Entscheidungen**, compares the files under **Änderungen** and can run the project test where available. Running a test executes project code on the owner's device.

- **Für das Team übernehmen** publishes the reviewed version. Approval applies to the exact card, run, transfer, parent version and resulting commit. Required reviews and workflow confirmations still apply. If the reply is lost, check the decision on that same result before trying again.
- If other work would be left on the old version, read the affected card names before approving. A new delivery changes the confirmation. A submitted result from an earlier version stays with its card for review. It cannot release a dependent task. Declining a delivery leaves the sender's working files alone.
- A later correction can leave a completed task available to dependent cards. Branchloom checks each version back to the original approval. If another change touched the same files, review the affected prerequisite before continuing. Selecting a project version manually interrupts this chain, even if the commit matches.
- Each device chooses its own separate copy. Open **Team** to check the selected version. Wait for active runs and terminals to finish before changing the folder. The previous folder keeps its staged, unstaged and untracked files. A normal background fetch never switches to a correction.
- On the owner's device, open **Team → Mitglieder → Gemeinsamer Projektstand** to restore a missing copy. If your folder is already on the previous version, choose **Korrektur prüfen**. Otherwise **Bisherige Kopie wählen** asks for the exact version shown under **Quelle**. Match the version number and the first 12 characters of the commit. For example, restoring version 4 requires a folder on version 3. Versions 1 and 2 cannot supply the missing steps.
- Check the source, target and file names in the preview. Press **Esc** to cancel, or use **Arbeitskopie verwenden** to switch this device to a separate copy. The source folder stays unchanged.
- Missing the previous version? Ask a teammate with access for a Git copy containing the approved version (4 in this example). **Ordner wählen** selects that folder directly on this device after verification. This also works for a member on a new device. It does not publish a team version or download earlier corrections.
- Publishing the version and completing the card are separate actions. To change a published result, review a follow-up correction on the current version. Returning to an old local folder does not revert the team's decision.

A correction carries the changes for a single ordinary member run. A custom base branch, a repository-specific task or work done under a joint agreement still follows its own review path. The sender and owner must retain the required team permissions. The transfer does not grant other members access to the package.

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

The owner's own runs take the same way without a package, also when the agent left files without a commit. Branchloom then writes the commit on the run branch at the adoption, with the title of the card. More than 500 new files, another repository inside the folder and an unfinished Git operation stop that with a reason.

If the server does not hear about a decision, the app reports it the next time the result is opened. Packages count towards the limit of the server of 256 MiB. Every cloud team has its own limit, shared by all its projects. Once it is reached, the member reads that there is no room left, and the result stays on their device.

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

Automated tests cover two independent Git checkouts, an actual HTTP coordinator and client, a real committed Git bundle, exact receipt replay, a denied viewer fetch, host receipt discovery and an unchanged host project until the adoption. Separate tests cover revoked sharing during upload, altered identities, dirty worktrees, known sensitive content, invalid refs and bundles, quota enforcement and host divergence. These are synthetic local tests, not a signed-in CLI test across two physical devices. The current full suite and Windows CI still need to verify the integrated source change.

The integration queue now distinguishes host-local sessions from imported member transfers. The path for members is manual and bound to the exact receipt. The comparison is not a substitute for the owner's judgment. Physical two-device and disconnect tests and a packaged release remain open. [Team synchronization](TEAM_SYNC.md) describes the broader team plan.
