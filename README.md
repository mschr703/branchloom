# Branchloom

**Plan the work, run local coding assistants, and review what they changed.** Branchloom is a Windows desktop workspace that keeps a project's board, visual plan, agent sessions, design drafts, and review evidence together. A card can be discussed before it becomes work; a finished agent run can be checked before its code is integrated.

![Branchloom board with synthetic sample tasks](docs/assets/branchloom-board.png)

*A board in the current light appearance. This image uses generated tasks, a simulated running session, and sample output to show the session rail; no CLI process or user account is involved. Other screenshots below also use disposable project data.*

The current source lets each person switch the same Board cards between Kanban and a planning table. The choice is saved locally per project and person. A launched local card agent receives the saved planning area, next step and date as labelled card context when a prompt is delivered; this does not prove the agent acted on them. Authenticated team-member runs receive a revision-bound snapshot of these fields from the coordinator when they are explicitly reserved. The earlier [board layout study](docs/BOARD_LAYOUT_STUDY.md) records the design exploration; [release notes](docs/RELEASE.md) identify what the published installer contains.

An [iPhone team companion preview](docs/MOBILE_IOS.md) is in source development. It reads permitted team projects, board cards and reported agent state through an authenticated coordinator. Its first physical TestFlight run is still pending; the Windows app remains the main workspace.

<details>
<summary>The same board in dark mode</summary>

![Branchloom board in dark mode with synthetic sample tasks](docs/assets/branchloom-board-dark.png)

</details>

<details>
<summary>Board in a narrow window</summary>

![The same synthetic board in a narrow Branchloom window](docs/assets/branchloom-board-narrow.png)

</details>

<details>
<summary>Moving a card between columns</summary>

![A synthetic card being dragged toward a highlighted destination column](docs/assets/branchloom-board-drag.png)

*The lifted card, original slot, and destination placeholder are visible during a drag. This is a synthetic UI capture; the move is saved only when the card is dropped.*

</details>

### From an idea to a checked result

1. **Capture and shape the work.** Collect an idea, discuss it in Project Chat, or create a card. The board records its current step; the Whiteboard can show related project parts and saved links.
2. **Choose how it runs.** Assign an installed CLI assistant to a task or workflow. Independent tasks can run in separate Git worktrees, which are Git-managed copies of the project.
3. **Stay in control.** See active sessions, answer agent questions, pause new work, and inspect the proposed changes and recorded checks. You decide when code is integrated.

Branchloom is an early Windows preview. Settings offers four persistent themes and German or English for the app navigation, project picker, first-run flow, and settings. Most detailed feature screens and docs are still in German. The [product vision](docs/PRODUCT_VISION.md) describes the destination; [current status](docs/STATUS.md) and the [parity list](docs/PARITY.md) distinguish working paths from planned ones. Jarvis, the personal assistant, is a separate project.

## What works today

| Area | Current path |
| --- | --- |
| **Plan work** | Import an existing local Git project, capture ideas, create and filter board cards, set priorities and labels, and configure columns and workflows. Board, Ideas, and Workflows keep a shared view switcher; dragging a card gives lift and destination feedback, including touch input, while the keyboard move path remains available. Search and bounded pages keep larger Ideas collections navigable. An unused card can be deleted after confirmation; cards with work history are archived instead. Active or paused workflows can show recorded per-card step progress on the board. The [project calendar](docs/CALENDAR.md) separates planned dates, explicitly marked completions, and observed agent runs in a month or day agenda. Trello import collects selected cards as Ideas by default, ready for discussion and promotion to the Board. The official Windows installer includes Trello sign-in; a custom package needs its own [Trello app setup](docs/IMPORT.md). |
| **Run agents** | Assign an installed CLI agent to a column or task. A card uses its column agent unless you choose a different one for that start. Branchloom starts local sessions, records their output, and can run independent cards in separate Git worktrees. The expandable board dock lists observed local sessions and opens their recorded output; it never invents agent thoughts or progress. Joined members can filter coordinator-reported runs by authenticated Mine/Team ownership. The shared Board shows active runs, up to five recent completion reports for visible cards, and a bounded history of confirmed run transitions. A report is not an independent verification. The executing member's bounded local output remains available in the shared Board dock after closing a card or navigating away and back during the same app session; it is never sent to teammates. The owner Board shows bounded member reports beside its local sessions with All/Local/Team source filters; local sessions still lack reliable team ownership. Agent profiles distinguish project activation from a local CLI check; sign-in and model access still depend on the CLI. Codex's structured session stream shows recognized command and file-change events without dumping unknown JSON events as prose. |
| **Keep context** | Search locally indexed tasks, completed runs, Git commits, and code passages, then open a matching source in the Memory graph. Its inspector groups and searches the underlying sources, labels proven task, run, Git, and file relationships, and lets you step back through inspected sources. A saved run note can link to its named run; the editable note is not proof of the run's output. It marks unavailable items and does not infer semantic links from prose. Project Chat can answer from indexed sources, keep a local per-project conversation, and prepare editable card or Whiteboard drafts. Saving either draft requires a click. |
| **Shape the UI** | Open a project Design overview of saved wireframes, local QA screenshots, and captured app elements. QA images are dated evidence from earlier browser checks, not editable drafts. Edit a card wireframe across desktop, tablet, and mobile artboards, with layers, properties, and explicit save and approval. A separate view inspects an explicitly opened local dev page and collects element, CSS, component, and token references. A saved wireframe reaches an agent only after separate approval. |
| **Review and verify** | Inspect diffs, attach acceptance and QA evidence, run bounded browser checks against a local route, compare saved screenshots, and use the manual integration queue. The result folder shows each queued card's latest saved browser QA and whether its observed clean checkout matches the queued source commit. A new source or changed card queued after integration archives the earlier result and saved review/test receipts for a separate, restart-safe history view; repeating the same source does not add another attempt while the earlier integrated commit remains in the target. A target rewind allows a new attempt. Browser QA is not yet bound to historical attempt IDs. A [screenshot review](docs/TEAM_REVIEW.md) can show the same saved image and point comments in two browser views, with an optional, explicitly started Tailscale link for a peer. These Git checkout observations do not identify the files served by the dev server. Evidence is shown with its source and limits. |
| **Replay a UI bug** | Record a few clicks and viewport changes in a local card preview, set a visible or hidden element as the expected result, then explicitly replay the saved steps in an isolated check. [Scope and limits](docs/BUG_REPLAY.md). |
| **Share a board view** | Create a separate, revocable link for each guest in project settings. The default link only shows current columns, card titles and running-session signals; an explicit option also lets that guest comment on cards. The host sees feedback in the Decision Inbox and on the relevant card. Local and optional Tailscale links are available. [Setup and limits](docs/TEAM_BOARD.md). |
| **Try a team workspace preview** | An owner can invite another authenticated app profile to the same project. A joined member can open its canonical Board from Team, discuss a separate live card draft, and use revisioned task controls only when granted rights. The v0.1.8 team preview also lets two authenticated clients edit the same Whiteboard boxes and connectors: confirmed changes persist, overlapping edits to one object show a revision conflict, and live selection shows where a teammate is looking. The v0.1.8 client keeps unconfirmed Whiteboard edits in an OS-encrypted, member-bound local outbox across restarts. A member checks the host state and explicitly retries the original mutation ID or discards the local copy; reconnect does not silently replay it. These shared sketches remain drafts outside automatic agent/planner context. An owner or project admin can preview an unlinked draft task or step box and separately confirm its promotion to exactly one Board card; the v0.1.8 team flow additionally lets a developer or editor submit that one-box proposal for admin approval or reasoned rejection. With a separate `start_agent` grant, a member can choose a local Git checkout and their own CLI agent for a card; the worker verifies the host Git commit and runs in an isolated local worktree. After a successful run, a separate `share_result` grant lets that member inspect, prepare, and explicitly send a screened Git bundle. In v0.1.8, the owner can import and review that exact result, then deliberately queue it for a bounded diff review, an explicitly chosen npm test, and a separate fast-forward integration confirmation. Tests run with the owner's OS rights from the isolated review source; integration changes the local host branch but never pushes it. These steps require explicit member and owner actions. The owner opens provisional card drafts from the normal Board card panel; they stay separate from accepted descriptions. Team shows recently reported member locations, which are not proof of editing. The default coordinator stays on one laptop; [local setup and handoff limits](docs/TEAM_LOCAL_PREVIEW.md). An explicit [Tailscale option](docs/TEAM_TAILNET_PREVIEW.md) can expose it to another device on the same tailnet. An advanced [LAN HTTPS-proxy path](docs/TEAM_LAN_HTTPS.md) is available for private networks. Use the [two-device checklist](docs/TEAM_TWO_DEVICE_ACCEPTANCE.md) for a field check; two physical devices and longer outages are not yet verified. |
| **Control the run** | Review the queue's route, next tasks and rights before starting; a change to that review blocks the start until checked again. Pause a project or workflow at a checked boundary, review agent questions in the Decision Inbox, and inspect local activity and usage counts. An optional project queue setting defers blocked cards and continues with independent To-Do work. Choose a 1, 4, or 8 hour window, or type a local end time such as `bis 20 Uhr` in the Workflow view. The German Project Chat command `arbeite bis 20 Uhr` opens the same start review; it does not silently start an agent. The deadline stops new queue work without killing an active agent. Another opt-in setting checks each completed card's committed worktree with an approved npm script before claiming the next card. This setting alone does not merge or push; a separately enabled automatic integration policy can act when its own review and test checks pass. A local queue history links claimed cards to their workflows, last recorded sessions, saved diff reviews, and the starts that ran automatic npm tests or approved browser QA when that provenance was saved. Separate per-project settings can explicitly grant full access to new Codex workflow steps; this affects the CLI process, not Branchloom's review, integration, or push gates. The installed app offers a GitHub release update only after you choose **Update**. |

In the current source checkout, the Board also has a **Kanban/Table** switch for the same filtered cards. The table groups by a dedicated planning area (migrated from the first label on older cards) or workflow column and shows recorded assignee, a manually saved next step alongside any observed running or failed state, due date, and priority; the choice is saved locally per project. Area and next step can be edited directly in the host table or card details; authenticated team members see the same fields on their shared board, where owner and admin edits use revision checks. Explicitly launched local agents receive saved planning fields as labelled card context; authenticated team-member runs receive a revision-bound planning snapshot when explicitly reserved. The board session dock follows a selected local agent to its next card, shows recent observed CLI lines without inventing timestamps for them, and links review warnings only to the recorded run. Authenticated teammates can see which active card another member has opened; this is viewing presence, not evidence of an edit. Notification categories and interrupted-run notices from individual local agents can be muted on this device. A real two-device field check remains open. See [verified status](docs/STATUS.md).

![The actual Board in table layout with synthetic project tasks](docs/assets/branchloom-board-table.png)

![Editing a planning area and next step in the actual Board table](docs/assets/branchloom-board-table-editing.png)

![The actual Board session dock with a saved synthetic CLI run](docs/assets/branchloom-board-sessions.png)

*These three images come from an isolated Electron run against a temporary project. The CLI text was inserted as sample data; no agent ran for the screenshot.*

A shared team calendar preview lets project members read the same meetings and reviews. Owners and admins can save an agenda, participants, a card link, and a time; the coordinator checks permissions and rejects stale edits. The local project calendar links to it for hosted teams. The in-app bell can remind an explicitly listed participant with personal lead time and quiet hours; it catches up after a short offline period when the app is reopened. External calendar sync and server-side push are not present. [Calendar behavior](docs/CALENDAR.md).

![Shared team calendar in a synthetic two-client Electron run](docs/assets/branchloom-team-calendar.png)

In the source checkout after v0.1.8, a project admin can assign a real team member to a card. That human assignment appears on the owner Board, the joined member Board, and the Team card list, separate from the CLI agent configured for the column or the member running it. Missing or revoked roster access is shown as unavailable rather than as an unassigned card. The current app rejects stale revisions, inaccessible members, and reassignment during an active run; [team behavior and limits](docs/TEAM_SYNC.md).

The current source also refreshes a member-run report while the member's local CLI process exists. Board and Team views mark a running report **uncertain** after a missed reporting window; they do not infer that the process finished or free the card for a second run. The coordinator sees a bounded state report, not the member's CLI output. [Team behavior and limits](docs/TEAM_SYNC.md).

On the member's own device, the shared Board now keeps a short live CLI excerpt in its activity dock even after the card drawer closes. Codex JSONL has a readable view and a separate raw-event view. Both are local, temporary, and capped; teammates receive only the coordinator's state report.

If the coordinator explicitly denies a member's running report after access is revoked, the member's cooperative worker requests a local process-tree stop. A network outage leaves the process running; neither case automatically starts it again. [Team behavior and limits](docs/TEAM_SYNC.md).

The v0.1.11 source includes a bounded team planning path: a teammate can select two connected draft task boxes on the shared Whiteboard, choose their Board columns and decide whether the connection is only visual or a real task dependency. A member submits the exact preview for admin approval; an admin can approve it or accept their own preview directly. Both resulting cards are created together, with no automatic agent start. Broader plan approval and a physical two-device field test remain open. [Team plan details](docs/TEAM_SYNC.md).

A member can also propose a change to an existing shared card's planning area and next step with a reason. In the current source checkout, a human Team message or saved Manager reply can open an editable, source-linked proposal for that card. A card-topic source stays on its card; a General message can target another existing project card. The chat text is not copied into the plan automatically. The reviewer can open the exact saved source from the card, including a message older than the visible chat window; a missing source blocks acceptance and leaves reasoned rejection available. An owner or project admin can accept the proposal against the current card revision or reject it with a reason in the Team card detail. It remains separate from the confirmed card until accepted and never starts an agent. Automatic AI-generated plan drafts are still open.

The source checkout includes a disposable two-process UI check for the human-message path: `npm run smoke:team-chat-plan-source`. It uses two isolated local app profiles on one machine and makes no model calls; see [team behavior and remaining device checks](docs/TEAM_SYNC.md).

Authenticated team members can view the same shared cards as Kanban or as a planning table grouped by planning area or work stage. The table shows the saved responsible member, next step, planned calendar day, and priority, and opens the canonical card for changes. The view and grouping stay in the local profile for that member and project; they do not sync across devices. The planned day is a date without an implied time.

In the current source, the member's choice of a local CLI agent for a shared project survives navigation away from its Board and an app restart. This preference stays on that device and is scoped to the team workspace, project, and member; a disabled profile falls back to an enabled local agent. The column's host agent remains a separate setting. The [local team preview](docs/TEAM_LOCAL_PREVIEW.md) explains the distinct run paths.

The team planning preview lets each authenticated member ask a locally installed Ollama model about one or two selected saved boxes. The model field suggests installed local models and still accepts a manually entered name. A fast answer mode is available, with the installed model's default behavior as an option. The answer shows box citations and revisions. It stays private until that member explicitly shares an editable, clearly labeled AI draft in the human Team conversation; access and source revisions are checked again before the existing protected message outbox sends it. This does not approve a plan, create cards, or let the model act as a team member. [Exact scope](docs/TEAM_SYNC.md).

In the current source, an owner or project admin can request a stop for a member-owned agent from the card. The request is saved by the coordinator and delivered on the member's next authenticated report. It is not confirmation that the remote process has ended: the card stays occupied until a terminal report or documented owner resolution. [Team behavior and limits](docs/TEAM_SYNC.md).

For new one-shot Codex JSONL runs, the current source keeps a bounded raw terminal excerpt in local SQLite, separate from the readable session transcript. Open **Activity → Codex raw events** on a selected session to fetch it, then explicitly export it if needed. The excerpt can contain prompts and tool data; older text may be truncated. It is never included in the team coordinator's board data. [Session behavior and limits](docs/SESSION_RESUME.md).

The **Teamgespräch** area lets project members exchange saved messages in the shared Team workspace. Readers can follow the discussion; members with draft rights can post. Human messages remain distinct from optional, explicitly requested Manager replies. The host currently shows the latest 100 human messages per topic; [team behavior and limits](docs/TEAM_SYNC.md).

In the current source, the Team owner can save one shared Manager agent profile, optional model and effort, and an attention level. Members can see the choice. The owner can explicitly ask an enabled Codex CLI profile for a brief of the last 24 hours of coordinator-confirmed member-run events, or ask it about a selected human Team message. The answer is shown separately with its supplied sources and cannot change a plan or impersonate a teammate. The CLI's read-only sandbox does not guarantee that it cannot read other host data; [the exact boundary is documented](docs/TEAM_SYNC.md). A synthetic backend check of a real Codex CLI reply, citation, storage, and idempotent retry passed; the visible owner UI and physical-device path still need field acceptance. Neither action starts a background Manager.

The Team owner can also request a sourced calendar outlook from Team activity. It reads the shared calendar when clicked and shows the next saved meetings and reviews; the Manager attention level sets a 2-, 7-, or 14-day window. This is a deterministic calendar view, not an AI-generated appointment or automatic team notification.

In Team, owners and project admins also see a compact **What needs my decision?** overview of pending one-box and two-box Whiteboard plan requests. Each entry opens its original request or source box. It uses authenticated coordinator records and does not approve anything itself; other decision types remain in their existing review areas.

Team also shows a read-only, attention-filtered view of recent coordinator-confirmed member-run transitions, with actor, card, and time. Routine transitions are grouped into a quarter-hour report once that window closes; success, failure and stop signals appear immediately. Each report names its source event numbers, and the individual transitions remain available. This is an in-app view, not a background notification or an AI-authored post. It does not expose another member's CLI text or infer the agent's thoughts.

For a local project already linked to a team workspace, the global Project Chat dock switches between **Private** (the existing local AI discussion) and **Team** (the shared project discussion). Opening Team rechecks the member's current access; switching views never sends a private turn to the team. The Team conversation has a general thread and a thread for each visible board card. Existing messages remain in General; unsent text stays with its selected thread, and the protected outbox retains a card topic during an uncertain send. A new-message notification opens the matching thread. The owner can deliberately ask the selected Manager about one human message; the sourced AI suggestion is visible to project readers but never becomes an approved task. Run and meeting topics are not available yet.

Each team member can mute notifications for the currently selected General or card thread, including a member who may only read the project. This setting is saved on the team host for that member. Muting keeps messages readable and does not change any other member's notifications; deleting a card removes its mute setting. The Manager does not post automatically.

During an active queue, the launch settings of agents and columns used by its route remain fixed until you pause the queue. New automatic column starts cannot be enabled mid-run.

For a time-bounded unattended local run, you can separately approve npm checks and automatic Git integration, then opt in to fast-forward merging the queue's own tested results without a per-card human diff review. If browser QA is enabled, its matching current receipt is also required. A pause, expired deadline, changed queue activation, divergent integration, team member result, or Git diff whitespace error stops this exception. The result record labels the missing individual review. Branchloom does not push commits. See [integration settings](docs/INTEGRATION_QUEUE.md).

A separate queue setting can preapprove the configured agent steps in a time-bounded route. Manual steps, wireframe gates, failed runs, and requests for human direction still pause the queue. The start review shows this grant before a card is claimed; the saved queue result identifies which steps received it. [Queue behavior](docs/QUEUE.md).

An optional, separate per-project setting lets an idle queue continue after an app restart only when it had no active workflow, agent session, terminal, development preview, integration test, or Git integration and its saved end time has not passed. Any started or uncertain work remains paused for review. A separate opt-in can start the approved local card preview after a passed npm queue test, check its root page in a bounded desktop browser session, save the report, and stop the preview before the next card. A failed or incomplete check pauses the queue. If automatic Git integration is separately enabled, a queued card must also have the matching browser QA receipt before that integration can proceed. This page load is not a visual approval or proof of the code served by the preview. See [queue behavior](docs/QUEUE.md).

The Workflow planner can use current board card titles as context. You can send feedback to its read-only Codex planner, edit the proposed cards and route, and review each saved version before explicitly adding it to the board. During a run, each agent receives the current route, stage name and step number; review and test stages are told to check repository state. This context is not an independent review verdict. The Changelog combines recorded agent runs, integrations, QA, reviews, and source-backed commits. A run links to its saved session; a successful CLI exit alone does not mean its changes were integrated. Its Git-author filter does not identify Branchloom team members.

The Project terminal is a manually started shell in the selected project or saved card worktree. It is separate from agent sessions and shows its working directory before you start it.

**Where it is going:** The [team design](docs/TEAM_SYNC.md) targets broader shared planning, multi-object approvals, a decision dashboard, and durable hosting. The current Team view shows real members with sortable role and project access, invitations, a common Board, and a live card draft. v0.1.8 adds the limited shared Whiteboard described above. The owner can explicitly open a second listener on the local Tailscale interface; otherwise the coordinator listens only on `127.0.0.1`. A separately configured HTTPS proxy can forward from a private LAN address to that loopback listener. v0.1.8 includes a member-owned CLI worktree, an explicit bounded handoff, and a manual owner-only integration path with bound review and test evidence. Cursor sharing, automatic offline Whiteboard replay, long-outage recovery, simple LAN pairing, and VPS hosting remain open. The [hosting plan](docs/TEAM_HOSTING.md) and [business-model ideas](docs/MONETIZATION_IDEAS.md) distinguish product direction from shipped features.

### A look inside

<details>
<summary>A guest board view</summary>

![Read-only Branchloom board in a browser with synthetic cards](docs/assets/branchloom-team-board.png)

This is an actual Electron browser view generated from synthetic project data. Each guest has an individual link that the host can revoke. [How sharing works](docs/TEAM_BOARD.md).

</details>

<details>
<summary>Local team workspace</summary>

![Synthetic local team workspace showing two members, project access, and a shared card](docs/assets/branchloom-team-workspace.png)

The screenshot shows the owner profile after a second, separately authenticated client contributed text. The draft remains separate from the accepted card description. [Two-profile walkthrough and limits](docs/TEAM_LOCAL_PREVIEW.md).

</details>

<details>
<summary>Whiteboard and project context</summary>

![A synthetic architecture Whiteboard with linked boxes](docs/assets/branchloom-whiteboard.png)

On the local Whiteboard, you can drag a shape from a persistent categorized rail onto the canvas, or place it with a click or keyboard. The current assets include box, process, decision, start/end, document, data, note, and text. Resize a saved shape by its handles or keyboard-accessible size fields; changes remain local edits until you save them. Draw a straight connection between saved shapes, or sketch an independent straight line anywhere on the canvas. Choose a solid or dashed stroke and an optional arrow before saving. You can select saved nodes for a source-backed explanation. Shapes are visual planning aids; they do not create Board tasks on their own. Accepted saved links and shapes can provide bounded context to related card agents and workflow planning; independent lines and unaccepted team sketches do not. In v0.1.8, hosted team projects use a smaller shared editor for boxes and connectors, live selection and an explicit admin-only task-box promotion. It does not yet synchronize the separate free lines or provide the full local drawing toolset, automatic offline Whiteboard replay, or routed/curved connectors. Memory separately indexes tasks, runs, commits, and code passages with inspectable source links. [Memory](docs/MEMORY.md) · [Whiteboard](docs/WHITEBOARD.md).

</details>

<details>
<summary>Project Chat and design workspace</summary>

Project Chat searches indexed project sources and can prepare an editable card or Whiteboard proposal. Completed conversations are stored locally per project and can be reopened or deleted; restored citations are dated references, not freshly checked facts. Its answer depends on the installed and signed-in CLI agent. In Design, you can start with a blank artboard or a simple window template, then edit layers and properties across desktop, tablet, and mobile sizes. A separate inspection view can examine a running local app and prepare a task from a tested visual change. Saving a draft, approving it, and starting an agent are separate actions. [Project Chat](docs/PROJECT_CHAT.md) · [Wireframes](docs/CARD_WIREFRAME.md) · [Design inspection](docs/DESIGN_INSPECTION.md).

</details>

## Get started on Windows

For a regular install, download the installer from the [latest GitHub release](https://github.com/mschr703/branchloom/releases/latest). Windows packages are currently unsigned. The installed app checks for published updates; the portable build and source checkout do not update themselves. From v0.1.16, a chosen update keeps its download progress visible in the app and then hands off to a quiet installer; an update is never installed merely because the app closes. See [release and package details](docs/RELEASE.md). A release can trail the source checkout; check its notes for the exact included features.

To run the current source, use **Windows 11, Node.js 24, and Git**. If a native dependency has no matching prebuilt binary, you may also need the Visual Studio C++ Build Tools.

~~~powershell
git clone https://github.com/mschr703/branchloom.git
Set-Location branchloom
npm ci
npm run doctor
npm run dev
~~~

The doctor command checks local prerequisites and CLI paths; it does not verify sign-in or model credits. The dev command starts Vite on 127.0.0.1:5181 and opens Electron. Stop it with **Ctrl+C** in that terminal. For a production source build, run npm run build followed by npm start.

In the app:

1. Add an **existing local code folder** as a project using **Choose folder**. A Git repository is needed for separate worktrees and parallel agent runs.
2. Create a card on the board, or connect Trello and import selected cards.
3. Install and sign in to the CLI you want to use. Codex CLI has been exercised on the development machine; check [agent diagnostics](docs/AGENT_DIAGNOSTICS.md) for the other adapters.
4. Configure an agent on a column, then deliberately start a card. Review its session, worktree, diff, and test or browser QA evidence before integrating changes.

Optional voice input uses Python 3.13 and a local Whisper model; the core app runs without it. [Voice setup](docs/VOICE.md).

## Boundaries that matter

Branchloom stores project metadata locally in SQLite. Agent calls use the separately installed CLI and its configured provider; review the context and permissions before starting a run. Browser access for agents is off by default and limited to an explicitly approved local development address. App previews and agent browser checks are separate. [Browser permissions](docs/AGENT_BROWSER.md).

The local **safe pause** blocks new project work, including member-owned agent starts, and waits for claimed runs to finish; it does not silently kill a running agent or restart interrupted work after a network outage. [Pause behavior](docs/PROJECT_PAUSE.md) · [Session recovery](docs/SESSION_RECOVERY.md).

Usage shows recorded runs and known duration, **not** estimated tokens or provider cost. A QA screenshot or Git HEAD is evidence of a bounded check, not proof that every interaction passed. [Activity and usage](docs/ACTIVITY.md) · [QA scope](docs/CARD_QA.md).

Physical cross-device acceptance, a durable hosted team service, multi-object plan approvals, full Whiteboard tool synchronization, and semantic Memory links are still open. The current local-coordinator preview has the limited shared Whiteboard and admin-only box promotion described above. Installed updates have passed checks for specific version pairs on fresh Windows runners; the [release record](docs/RELEASE.md) identifies those pairs and their evidence. Code signing remains open. The [parity list](docs/PARITY.md) tracks these and other gaps.

## Documentation and contribution

Start with the [architecture](docs/ARCHITECTURE.md), [repository map](docs/REPO_MAP.md), [workflows](docs/WORKFLOW_STEPS.md), [worktrees](docs/WORKTREES.md), and [release guide](docs/RELEASE.md). Detailed feature behavior lives in the docs directory; [STATUS](docs/STATUS.md) records verified work and remaining limits.

Read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request. External contributions need a separately verified rights agreement before merge; the PR template itself is not an agreement. [Contribution process](docs/CONTRIBUTOR_RIGHTS.md).

## License

The current source is available under [PolyForm Noncommercial 1.0.0](LICENSE). Personal noncommercial use, modification, and redistribution are governed by that license; commercial use needs a separate written license. Earlier MIT releases retain their MIT rights. This is **source available, not OSI open source**. [Licensing details](docs/COMMERCIAL_LICENSING.md).
