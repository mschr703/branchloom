# Project checks

Open **Results → Check project**. Pick a reviewer profile and describe a journey from the user's perspective. Include the outcome that matters, such as the number on a receipt after checkout. The reviewer gets a separate, read-only Codex CLI or Claude Code conversation. It does not get the implementation agent's working directory or a shell in the project.

1. Choose a target and ask for a proposed route. Read the steps and fix any guessed labels or missing expectations. The proposal does not start a play session.
2. Confirm the route and start the check. A click alone only proves that the input was sent. Follow it with an observable result.
3. Read the observations alongside the review. An untested step is still open. An agent's explanation cannot turn a failed measurement into a pass.
4. On a confirmed mismatch, create a follow-up card yourself or opt into automatic card creation beforehand. The card shares the report, expected and actual result and reproduction steps with the board. It goes into a column without automatic starts. Normal permissions, review and integration still apply.
5. After a fix, test the same route again. The latest report appears first. Starting a new assignment replaces this personal history.

## What each target measures

- **Project evidence** works with any project. Record your own observation and verdict per step. Only send observations you want the chosen profile to see. Manual observations apply once. Local projects can also verify an exact `npm run <script>` against a successful test receipt tied to an accepted Git contribution within the most recent 30,000 commits. That only verifies the named command at integration time. Team project checks never use a colleague's private logs. An acceptance receipt alone proves no feature works.
- **Static website** is available for an eligible locally integrated Git snapshot. Choose one to four HTML pages starting at `index.html`. Each subsequent page must be linked from the previous page. Branchloom examines the static rendering at two widths with scripts and network access disabled. Missing content, uncertain links and script-only apps can remain untested. Confirm a new snapshot after changes.
- **Roblox Studio** requires the Studio MCP connection and a separate local, unpublished test copy named `BranchloomQA-<name>.rbxlx` open in Edit mode. Choose that exact copy. Use trusted games only. Play runs the game's own scripts. Branchloom starts a fresh Play session, checks the local client, and requests a stop for its own session. Leave Studio open. If the stop is unconfirmed, check that the copy is back in Edit mode. No live place, publication or writing to the original project is part of this check.

Studio checks can measure seating, standing, changes in camera pose, movement and visible parts. For a button use its exact name or visible label. Text checks use a visible case-sensitive substring. Prefix the expected text with `=` to check an entire label. A dot-separated target narrows it to a control under PlayerGui. Numeric counters with units are matched as whole labels. If a click is ambiguous the check stops. Motion is not a judgment of visual quality. Up to 48 steps are supported.

## Scope and limits

The configuration and latest assignment are personal on this device. A team requires confirmed membership with code read and agent start access. Creating a follow-up also requires appropriate planning rights and a manual destination. An already submitted card may remain after a stop. If confirmation is lost, check the board before creating a new assignment. When an action fails, unsent text waits out of sight. It returns once a refresh confirms that the check is still the same. Nothing is sent again by itself.

Each assignment has a cap of 1–5 rounds and 1–10 reviewer calls, including the optional planning call. The counter measures review calls. Team counts live in the check itself. Local calls also appear under reviews in usage history. Prices and subscription quotas are separate. A plan uses the goal and up to 100 task titles. The assessment uses the approved route and bounded observations. No private terminal log or Studio screenshot is required.

Automatic repeats are optional for project evidence. While the app is running they watch for a newly accepted project version. A computer that is too busy to answer, or a team server that cannot be reached for a moment, does not end the watch. Branchloom looks again every 30 seconds. An open correction on the last report holds back the next round until the correction has been accepted or removed. An explicit retry with the same failure refers back to the existing open card within that assignment. A manual observation, a pinned static site and a Studio test copy need fresh confirmation. For Studio, save the correction in your unpublished test copy, then confirm the named copy and repeat the route. No files are synced into Studio.

Sorting the board never opens an accepted correction again and never pays for another round. That covers labels, priority, area, due date, order, a move to the right, another order of the columns and the archive. A correction is open again when its work changes: the title, description, acceptance criteria, next step, wireframe requirement, API contract, components, development account or a new connection to a card it has to wait for. The same goes for another run, a move back to the left, a completion that was undone and an acceptance that was taken back. The old result then proves nothing about the new version.

- A card that was only moved back is finished again once somebody marks it as completed or puts it in its old place, further to the right or in a column for finished work. Nothing else may have happened to it. The next round measures the project as it is then, so this approves nothing that somebody built in the meantime.
- Accepting a result yourself covers the card as it is at that moment. A result that came in without a person, or in a cloud project, only covers the version its run started with.
- Corrections accepted before this rule existed cannot tell sorting from new work. Every edit opens them again until the next acceptance. In a cloud project the move into the finished column already counts as one, even when the app made it.
- A cloud project needs a team service that knows the rule. With an older one every edit still opens the correction again.

A running check also survives a moment without an answer. What the reviewer already reads has left this device, so it may finish. Branchloom asks again for up to five minutes before every further reviewer call, before a result counts and before it creates a follow-up card. After that the check ends and names the reason. A refusal or a pause still ends it at once. A click on **Stop check** counts even if the team server does not answer just then. Until the server has confirmed the reader again, the open window shows nothing of the check and keeps asking by itself.

If a different version arrives during a check, the measurements stay attached to the older version. They cannot publish a repair for the newer version. A missing reviewer answer is distinguished from a failed measurement. A blocked Codex reserve does not consume an extra call.

Stopping, restarting the app or losing access does not silently rearm automation. No review alone launches an implementation agent, approves a change, merges code or deploys a project.
