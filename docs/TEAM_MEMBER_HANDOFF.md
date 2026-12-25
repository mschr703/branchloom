# Member result handoff (S03i source preview)

This is the implemented source path, not an installer-release or two-physical-device acceptance claim. An executing team member runs a personal CLI in a local Git worktree and reports bounded state, exit code and relative changed paths. CLI credentials, raw output and absolute member paths do not go to the coordinator. Only the short [handoff note](RUN_HANDOFF.md) that the agent writes for the next run of the card is taken from its last message and sent with the report. A terminal report may be retried after a lost response without restarting the CLI. Source code crosses the boundary only through the separate, deliberate handoff below.

## Member path

1. After the coordinator confirms a successful exit with code zero, the same member on the same device opens **Ergebnis ansehen** on the shared card. The read-only preview shows the reserved base, current HEAD, branch, at most 20 commits and 100 paths, and Git structure blockers. Many agents may not commit, so files without a commit count too and are part of the paths. Looking writes nothing into the repository.
2. The project owner grants `share_result` separately from `start_agent`. The member chooses **An … senden** for the state on screen. The main process rechecks the member, device, project, card, run, grant and Git state. If files have no commit yet, Branchloom makes one on the run branch. It holds exactly what the member looked at, carries the card title and the Git name of the member, and runs no project hooks. Anything changed since then has to be inspected again. An open merge or rebase is left to the member. The screen described next runs before the branch moves, so a blocked file can still be fixed. It scans all new committed blobs since the base, including intermediate commits no longer present at HEAD. Known secret patterns, sensitive paths, programs, unknown binary files, Git LFS pointers, symlinks, submodules and exceeded limits block preparation. This screen cannot prove that all secrets are absent. The card names the files that hold a result back and the reason.
3. One click, **An … senden** with the name of the owner, prepares and sends exactly the state that the comparison in **Änderungen** shows. If the folder has changed since, nothing is sent and the card asks to look again. A single-ref Git bundle and manifest are saved outside the checkout in the member app profile. The encrypted local outbox keeps the manifest and package path for one pending package per run; the bundle bytes themselves are local files, not encrypted by this outbox. Sending rechecks the current grant, successful run and unchanged clean HEAD, then uploads only the saved package and ID.
4. After an uncertain upload response the card says that sending was interrupted. **Nochmal versuchen** first asks for the receipt of the same transfer ID and uploads the saved package only if the host has none, so a result arrives once. Branchloom does not silently repackage or retry the code upload. **Abbrechen** removes only the local pending package; it cannot retract a transfer already accepted by the host.

### What a result can contain

- Text files up to 512 KB each.
- Images, sounds and 3D models up to 10 MB each, including Roblox files such as `.rbxl` and `.rbxm`.
- 25 MB in total, counted over everything that is new since the base, not only the last version of a file.

Programs and libraries such as `.exe`, `.dll` or `.jar` are never sent. The first bytes of a file count as well, so a program with the name of an image is refused too. Fonts, videos, archives and other binary files are refused with their names. The check looks for known keys in images, sounds and models as well, but such a file can be compressed. A key or a script inside a `.rbxl` file can therefore stay unseen. The person who adopts the result decides whether to trust the file.

The comparison names the size of every file without lines, before and after. The owner also sees PNG, JPEG, GIF, WebP and BMP images as they were and as they will be, up to 10 MB and 8192 pixels per side. The type comes from the first bytes, and the images are read only when the comparison is open.

Both sides need a version of the app that knows this. An older app of the owner refuses to open a result with such files, and the result stays on the server until the app is updated.

A cloud team server hands results to the owner only once it announces `memberResults` in its protocol capabilities. Until then the app shows the member's result, says that nobody can pick it up there yet and sends nothing. The main process refuses as well, so an older window cannot leave a package that nobody can collect. A package that was accepted earlier keeps its receipt. A service that runs the coordinator behind its own gateway turns this on with the last argument of `TeamCoordinatorHttp` when it passes the three paths under `member-results` on. Without that argument the coordinator announces nothing and no card says that a result is waiting.

## Coordinator and host path

The coordinator checks live `share_result` permission, member/run ownership, project, device, base and successful outcome before and after reading the bounded HTTP body. It writes accepted bytes to app-data quarantine outside the Git project and records an exact receipt. A receipt contains the workspace/project/card/run/member/device IDs, base and head commits, changed relative paths, byte count, SHA-256 and timestamps. It does not contain a member checkout path, raw agent log or CLI token. A read-only project member cannot fetch the package through the member receipt route.

The owner can list up to 50 recent project receipts and explicitly request **isolated review**. The inbox checks receipt metadata and package size; the exact package hash is checked when the owner opens a result. Import verifies the quarantined hash, single allowed Git ref, base availability and ancestry, exact changed paths, commit content and metadata again. Git hooks from transferred content are disabled during checkout. It creates a separate review checkout in host app data; it does not move the canonical checkout, rebase, merge, push, run tests or mark QA complete. After import, the owner can read a bounded 256 KiB code diff in the inbox, in the same view as the changes of an own card: side by side or inline, with folded unchanged lines, optional white space and line wrapping. It covers the whole result or, for several commits, only the last one. It is tied to the saved receipt and unchanged review checkout, and labels whether the host is still at the reserved base, has advanced, or diverged. Oversized diffs require direct inspection in the isolated checkout. Repeating the same import returns the existing exact checkout; a changed receipt, review HEAD or working tree fails.

## Adopt a result in a cloud project

In a project on a cloud team server the coordinator has no Git folder. The device of the owner does that part instead, once the server announces `memberResults`.

1. The owner sees waiting results on the board, at the top of the card, under **Entscheidungen** and on the results page. A member sees only their own results and what the owner decided. The server gives the package to the owner alone.
2. **Ergebnis ansehen** fetches the package once, checks size, SHA-256, the single allowed ref, the base and the changed paths against the receipt, and joins it with the branch of the project folder. This happens in an object folder of its own that is removed again, so looking changes nothing in the repository. The comparison shows what changes in the project of the owner, not only what the member did. Files that both changed are named, and nothing is adopted then.
3. The first click on **Übernehmen** runs the test of the project on the joined state in a temporary copy. It says before that this runs code of the colleague on this device. The second click moves the branch of the project folder. It is tied to exactly the state on screen: if the project or the result has changed since, the app looks again. Open files in the project folder that the result would touch, an open merge and a detached HEAD block the adoption. Hooks and Git settings from the package never run.
4. A test that fails always blocks the adoption. A project without a test says before the second click that nobody has checked whether everything still works, and that click then counts as a separate confirmation for this one result. If the project has other npm scripts, the owner can choose one of them as the test.
5. After the adoption the member reads **übernommen** at the card and the card moves to the finished ones, unless a run or an agreement holds it. **Für alle freigeben** then makes the new state the base of new runs and releases the cards that waited for this one. The commits themselves do not travel through the team server. Everyone who works on the project needs them in their own folder, for example through GitHub. So the app first looks whether the remote of the folder already has the new state. If not, or if there is no remote, it asks, because a member who does not have that state cannot start an agent any more. A member who lacks it finds **Neuen Stand holen**. That gets the commits from the remote of their own folder and leaves its branch and files as they are.
6. **Nicht übernehmen** only records the decision. The result stays available and can still be adopted later.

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

## Manual owner integration

The owner can continue from the imported result in **Team → Eingegangene Ergebnisse**. **Zur Übernahme vormerken** creates a first-class `member-transfer` entry in the same project integration queue as local agent results; it does not invent a host agent session. **Git-Stand prüfen** prepares the exact receipt, card revision, source HEAD and target HEAD. This first path needs a clean host checkout still at the member run's reserved base and a reviewable diff within 256 KiB. An advanced or diverged host, a changed review checkout, unsafe Git attributes, a conflicting target path or another queued result can block it. A blocked entry does not change the host project.

For a ready entry, the owner reads the in-app diff and separately clicks **Diff geprüft bestätigen**. The button works only while every change of the result is shown, not for the last commit alone or while hidden white space leaves out changed lines. The confirmation is bound to the displayed transfer, source commit and prepared preview; a replaced transfer or changed source is rejected. The owner then selects an npm script name from the imported project's `package.json`. Before **npm run … starten**, Branchloom displays the exact main script and any implicit npm pre/post scripts and requires another confirmation. These source-controlled commands execute locally with the owner's operating-system rights in a temporary checkout; that checkout is not a security sandbox. The member test does not use the host project's `node_modules`. If the script needs dependencies, the separate review checkout needs its own installation, and `node_modules` must be ignored by that repository so the review remains clean. Dependency installation is a separate owner action that may also execute project scripts; inspect it first. A passing test is bound to this transfer, script hash, card and Git snapshot; a failed, interrupted or stale test cannot authorize integration.

Only after the current diff confirmation and passing configured test does **Geprüft übernehmen** become available. A final explicit confirmation precedes a fresh receipt, source, target, card and evidence check. Branchloom fetches the exact reviewed commit into an app-owned Git ref and performs only a fast-forward on the host target branch with Git hooks disabled. A durable target-branch lock and Git-state reconciliation handle a process interruption without claiming an unverified merge. The member source is never auto-integrated, even when automatic integration is enabled for local worktrees. This action does not push to a remote, mark browser QA complete or remove the quarantined bundle.

Each package is limited to 32 MiB. Quarantine has a 256 MiB aggregate limit, including leftover files, and accepts at most three new packages per run. Exact replay of an accepted transfer ID returns the original receipt; changed bytes or metadata under that ID fail. Durable receipts survive an app restart. An offline copy of a hosted team includes every package with a receipt and checks it against size and SHA-256. On a team that runs on the computer of the owner, packages are still not deleted by themselves.

## Verified and still open

Automated tests cover two independent Git checkouts, an actual HTTP coordinator and client, a real committed Git bundle, exact receipt replay, a denied viewer fetch, host receipt discovery, isolated review import and unchanged canonical host HEAD. Separate tests cover revoked sharing during upload, altered identities, dirty worktrees, known sensitive content, invalid refs and bundles, quota enforcement and host divergence. These are synthetic local tests, not a signed-in CLI test across two physical devices. The current full suite and Windows CI still need to verify the integrated source change.

The integration queue now distinguishes host-local sessions from imported member transfers. The new member path is manual, bound to the exact receipt, and limited to a clean fast-forward from the reserved base. The in-app diff remains a bounded read-only preview, not a substitute for the owner's judgment. Physical two-device and disconnect tests and a packaged release remain open. [Team synchronization](TEAM_SYNC.md) describes the broader team plan.
