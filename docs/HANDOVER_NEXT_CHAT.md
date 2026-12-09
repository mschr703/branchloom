# Branchloom handover for the next coding chat

Status: 9 December 2026. This is an operational handover, not a feature-completion claim. Read [PRODUCT_VISION.md](PRODUCT_VISION.md) for user decisions and [STATUS.md](STATUS.md) for verified source and release status. Read the specific Trello card before editing a feature.

## Product and working agreement

Branchloom is a local workspace where people plan work with AI agents, run real coding CLIs in separate Git worktrees, inspect activity and evidence, and decide what enters a project. It is separate from the personal Jarvis assistant and its private modules. The user values a clear planning surface for non-developers and powerful, precise controls for technical users. They want one canonical task shared by the ideas room, Kanban, table and visual plan, rather than duplicate cards. Drafts and AI proposals remain distinct from accepted plans, agent launches and integrations. The user can opt into a time-limited autonomous project run, with explicit rights and a reliable safe stop.

The public repository is `mschr703/branchloom`. The user authorized direct `main` commits using `mschr703` after local checks and a public-content scan. Keep source code in English. Do not commit credentials, user data, real Trello content, profiles or agent logs. The public license is PolyForm Noncommercial 1.0.0 for current snapshots; earlier MIT snapshots retain their rights. Team hosting on a VPS and monetization are planned, but the currently shipped installed release is local and incomplete for that goal.

For UI work, follow `AGENTS.md`, `DESIGN.md` and the installed `anti-slop-design` skill. The user prefers a white default with a careful dark option, compact hierarchy, a professional tool-like canvas and responsive, functional controls. Monday, Milanote, Lucidchart, Figma and Kangentic are interaction references, not screens to copy. The user repeatedly rejected oversized headers, nested boxes, decorative gradients and simulated progress. Never show invented AI thoughts, token costs, completion percentages or team presence.

## Repository and current checkpoint

- Repository: <https://github.com/mschr703/branchloom>. Private planning board: <https://trello.com/b/NSpkUo63/branchloom-produkt-roadmap>.
- At this handover, the active checkout is a Branchloom `main` worktree. Locate it with `git worktree list` or the chat's attached worktree, then recheck `git status`, `git log` and `origin/main` before editing. The older `jarvis-studio` checkout holds paused P02 work and is not the active main checkout. A new chat may start in the unrelated personal-assistant repository; switch to Branchloom deliberately.
- Last verified source before this handover: `1b2a0143`, which split fast push CI from manual full CI. Its GitHub run [48420407458](https://github.com/mschr703/branchloom/actions/runs/48420407458) passed. This document and the STATUS correction are documentation-only follow-up changes. Check their resulting CI run rather than assuming success.
- The latest installed GitHub release is [v0.1.21](https://github.com/mschr703/branchloom/releases/tag/v0.1.21) at `208f9495`. Later main commits, including recent Whiteboard work, are source only. Do not treat the desktop installer as current source.
- Whiteboard main work through `ae4fc4e6` has a passing full Main CI [48168342229](https://github.com/mschr703/branchloom/actions/runs/48168342229). The local canvas has note, checklist, link, section, shape, line and bounded local PNG placement by click or drag; a context rail for a selected element; explicit save and separate plan approval. Only approved bounded context reaches an agent. This is partial UX02, not full Milanote/Lucid/Figma parity. Hosted team Whiteboard parity, a richer AI plan preview and physical two-device acceptance remain open.
- CI guide: [CI.md](CI.md). Push/PR `verify` is quick: documentation-only public scan; code changes also get audit, typecheck, build, changed tests and a visible Board smoke; relevant mobile edits get mobile checks. Manual `Full CI` retains complete tests and Windows packages; a version-tag release repeats full checks. Quick CI is not a release acceptance test.

## Trello map: decisions and unfinished work

The board currently contains 94 cards. The recent Milanote-style contextual tools and drag-to-place requirement are recorded on [UX02](https://trello.com/c/OXHjTNDn); the 9 December ten-hour sprint estimate is recorded on [S02](https://trello.com/c/otVDfs05); fast CI is tracked on [R04](https://trello.com/c/3tYKbN1U). Do not duplicate these cards. The major product routes already have owning cards:

| Area | Card and boundary |
| --- | --- |
| One project plan | [P01](https://trello.com/c/xg1dL3s9): ideas room, canonical Kanban/table task, Whiteboard task/link, drafts, dependencies and explicit acceptance. Still an idea card; current partial routes do not complete the entire model. |
| Visual planning | [UX02](https://trello.com/c/OXHjTNDn): useful canvas tools, selection, discussion, approval and agent context; remains in progress. |
| Main UI and table | [UX01](https://trello.com/c/EroaR2i1), [UX04](https://trello.com/c/EF3qqu0Y), [UX05](https://trello.com/c/7AoFHRVR): reduce clutter, keep Board/Ideas/Workflows navigation, table and Kanban, card details, touch and visual polish. |
| Design editor | [S01](https://trello.com/c/X9b7CGKc): Figma-like editable design workspace, live preview, agent artifact and approved reference; partial implementation only. |
| Team planning | [S03](https://trello.com/c/KIMGZA4T), [S03f](https://trello.com/c/fyOSLjqM), [S03g](https://trello.com/c/NvM8UbFr), [S03h](https://trello.com/c/nLIhssDP), [S03i](https://trello.com/c/azeJ4t2E): canonical shared cards, presence, live draft, revocation/reconnect, Whiteboard sharing, project-admin acceptance and member-owned workers. A second physical device test remains open. |
| Team hosting and business model | [VPS team mode](https://trello.com/c/Ef7FL4ja): coordinator on laptop, self-hosted VPS or later managed subscription; separate team credentials on a server worker. Do not claim hosted service exists. |
| Manager AI and calendar | [S05](https://trello.com/c/bz7lnxTh) and S05a–d: configurable initiative, sourced agent updates, team conversation, decisions, meetings/reminders. Existing source has limited subflows; no autonomous all-knowing bot. |
| Agent runs and autopilot | [UX03](https://trello.com/c/OkuNRbT4), [P02](https://trello.com/c/CiLk5740), [G01](https://trello.com/c/ORVtbuay), [G02](https://trello.com/c/KogX6dVY): readable live sessions, rights, safe pause, bounded queue and reviewed integration. No verified full night run or automatic public push. |
| Memory and mobile | [M01](https://trello.com/c/XGFdNZNw) and [M02](https://trello.com/c/KdE45ZA4): source-backed memory, iPhone team companion and TestFlight acceptance. Check actual device and OTA state afresh. |
| Delivery | [R04](https://trello.com/c/3tYKbN1U), [R03](https://trello.com/c/x530AoII), [R01](https://trello.com/c/Mgfswqz5): fast/full CI split, development toolchain audit, installed-app update path. |

The user wants an interface that makes the team's real activity legible: who is viewing or editing an area, which agent is working on which card, and what decision requires attention. Status must come from actual coordinator and CLI evidence. Members bring their own agents and credentials; the coordinator checks permissions. Project admins may accept a discussed plan directly; normal members submit it for project-admin approval. Full-access project runs are explicit and bounded, with separate CLI and Branchloom workflow permissions. These decisions are described further in [TEAM_SYNC.md](TEAM_SYNC.md), [QUEUE.md](QUEUE.md) and [PRODUCT_VISION.md](PRODUCT_VISION.md).

## Exact next step

1. Reopen this repository and verify `git status`, remote and current CI. Check the documentation-only push that published this handover. If its `verify` check passed without npm/package jobs, update R04 with the run link and mark the card done; otherwise fix the actual CI issue first. Manual `Full CI` has not been rerun since the split, so keep that limitation explicit.
2. Read P01 and UX02 completely, then inspect current ideas-room/Whiteboard/Board source and tests. Choose a narrow user-visible step toward **one shared task identity and a clear acceptance preview**, not a second board state or a visual-only mock. Keep drafts and approved plan separate. If the requirement is already implemented, document the evidence instead of rebuilding it.
3. Implement and verify the chosen step with the affected API and UI tests, a visible Electron path, typecheck/build/audit and public scan. Update STATUS and owning Trello card with results and limits. Push public main only after reviewing the diff. Run manual Full CI before a new release.

The previously discussed ten-hour *estimate*, not a promise or completed sprint: UX02 0–3 h; P01 3–5.5 h; S03f 5.5–8 h; S05 8–9 h; checks/docs/Trello/push 9–10 h. Reprioritize against current code and blockers. The user asked for the transfer to a new chat before further feature implementation here.
