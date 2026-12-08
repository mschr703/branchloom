# Branchloom

**Plan the work. Run local coding agents. Review the result together.**

Branchloom is a Windows desktop workspace for projects built with AI coding assistants. It brings ideas, a shared task board, visual planning, agent sessions, and review evidence into one place. A task stays the same task as you move between Kanban and Table; agents work in separate Git worktrees when you run them in parallel.

![Branchloom Board with sample tasks](docs/assets/branchloom-board.png)

*The screenshots use a disposable Git project and synthetic tasks. The pictured session activity is sample UI data, not a live model run.*

## From idea to reviewed change

1. **Shape the task.** Capture a thought in Ideas, discuss it in Project Chat, or add a Board card. Use Kanban for work stages and Table for responsibility, next step, date, and priority. Both show the same saved cards.
   In a local project, you can also lay out draft notes, checklists, links, local PNG images, shapes, and named areas on the Whiteboard. The left tool rail switches to controls for the selected item; its tools can be clicked or dragged onto the canvas. Discuss a saved draft with the project agent, then explicitly accept it into the plan or promote an accepted work item to a Board card. A saved idea keeps its origin when placed on the Whiteboard.
2. **Choose the worker.** Assign an installed CLI assistant to a column or a particular start. Branchloom can run independent cards in separate Git worktrees. Starting an agent is a deliberate action unless you explicitly configure an automatic route.
3. **Follow the work.** Open a card or the agent dock to see recorded activity, output, and a saved Git snapshot of paths observed when a local run ended. These observations do not prove which changes the agent made or that the task is done.
4. **Review before integration.** Inspect the diff, recorded tests, browser QA, and review decisions. Integrating a result is a separate step; Branchloom does not push your project to GitHub for you.

![The same saved cards in the planning table](docs/assets/branchloom-board-table.png)

*The table and Kanban use the same card IDs. This image also uses synthetic data.*

## What you can use now

| Area | Current capability |
| --- | --- |
| **Planning** | Ideas, Board cards, configurable workflow columns, priorities, labels, search, and a Kanban/Table switch. The Table groups saved cards by planning area or work stage; a personal due-date sort does not reorder the Board. Trello sign-in in the official Windows installer can import selected cards into Ideas. A project calendar separates planned dates, explicit completions, and observed agent runs. |
| **Agents** | Installed CLI assistants can work on local cards and workflows. The agent dock opens recorded sessions and recent completed runs. Optional, bounded project queues can continue independent work until a chosen time, subject to the configured checks and pause rules. |
| **Team preview** | Invite authenticated members to a shared project board, discuss cards, edit shared drafts, and review a member's proposed planning change before it becomes authoritative. A member can bring their own local CLI and checkout when granted the relevant rights. The coordinator normally runs on the owner's laptop; an optional private-network route is available. |
| **Visual work** | The local Whiteboard offers free draft notes, checklists, local PNG images, web links, shapes, connections, and named areas alongside links to real project sources and tasks. Drafts reach agent planning context only after explicit acceptance; image pixels stay local in this stage. Promoting a work item creates a real Board card without starting an agent. A card wireframe editor offers desktop, tablet, and mobile artboards with explicit approval before its saved design reaches an agent. The local app inspector and browser QA capture bounded visual evidence. |
| **Context and review** | Project Chat can cite indexed local sources and prepare editable drafts. Memory searches saved tasks, runs, commits, and code passages with inspectable links. The Decision Inbox, diff review, QA results, and activity views keep the source of each result visible. |

The team preview includes a shared calendar and personal in-app reminders. Members can see the same saved planning fields in the Board. From its Table view, a member can open a proposal for the planning area, next step, and planned day; an owner or project admin reviews it before the saved card changes. A member-owned agent run can produce a screened result for explicit owner review and local integration. These paths have synthetic two-client and package checks. **A field test with two physical devices is still open.** See [team behavior](docs/TEAM_SYNC.md), [local setup](docs/TEAM_LOCAL_PREVIEW.md), and the [two-device checklist](docs/TEAM_TWO_DEVICE_ACCEPTANCE.md).

An [iPhone companion preview](docs/MOBILE_IOS.md) can read permitted team projects and reported agent state through the coordinator. It is separate from the Windows workspace. Its first physical installation and end-to-end team test have not been confirmed.

### See the work

<details>
<summary>Agent sessions and the team workspace</summary>

![Agent sessions beside the Board](docs/assets/branchloom-board-sessions.png)

![Synthetic local team workspace](docs/assets/branchloom-team-workspace.png)

The team image uses two separately authenticated test profiles. Presence and member-run reports are coordinator observations; another member's raw CLI output stays on the device running that CLI.

</details>

<details>
<summary>Whiteboard and a dark Board</summary>

![Free planning on the Whiteboard in a sample project](docs/assets/branchloom-whiteboard-planning.png)

![A selected checklist and its contextual Whiteboard tools](docs/assets/branchloom-whiteboard-checklist.png)

These synthetic local projects show a named area, a saved web link, and a checklist draft with tools for the selected item. Links open externally only when selected; no remote preview is fetched in the background. Local PNG blocks are available; image pixels are not sent to agents. These free planning areas and images in a hosted team Whiteboard are still open.

![Branchloom Board in dark mode](docs/assets/branchloom-board-dark.png)

</details>

## Get started on Windows

**Install:** Download the installer from the [latest release](https://github.com/mschr703/branchloom/releases/latest) and run it. The installer is currently unsigned. The installed app checks for published updates and installs one only after you choose **Update**. The portable package and source checkout do not update themselves. Check the [release record](docs/RELEASE.md) for what the published package actually contains; source changes can be newer.

1. Choose an existing local code folder as your project. Use a Git repository if you want isolated worktrees and parallel agent runs.
2. Add a task in the Board, or connect Trello and collect selected cards in Ideas.
3. Install and sign in to a CLI assistant separately. Use the app's [agent diagnostics](docs/AGENT_DIAGNOSTICS.md) to check availability. In a source checkout, `npm run doctor` checks known commands; neither check confirms your provider account or credits.
4. Configure an agent for a column or task, then start a card. Inspect its session and changes before accepting an integration.

**Run from source:** Use Windows 11, Node.js 24, and Git. Some native dependencies may require Visual Studio C++ Build Tools if a matching prebuilt binary is unavailable.

```powershell
git clone https://github.com/mschr703/branchloom.git
Set-Location branchloom
npm ci
npm run doctor
npm run dev
```

`npm run dev` starts Vite on `127.0.0.1:5181` and opens Electron. Stop it with **Ctrl+C**. For a production source build, run `npm run build` and then `npm start`. Optional local voice input has [separate setup](docs/VOICE.md).

## Scope and trust

Branchloom saves project metadata locally in SQLite. An agent uses the CLI and provider account installed on your machine, with the permissions you give that CLI. Browser access for agents is off by default and requires an approved local address. Team access is scoped to project roles and capabilities; model text cannot grant itself rights. A local safe pause stops **new** work at a checked boundary rather than killing a running process.

The current coordinator depends on its host device. Long network outages, a durable hosted team service, semantic Memory links, and broad Figma-style design editing remain work in progress. Usage records known runs and duration, not verified provider tokens or cost. Read [current status](docs/STATUS.md) for verified paths and remaining limits, [product vision](docs/PRODUCT_VISION.md) for intended direction, and [parity](docs/PARITY.md) for open capabilities.

## Documentation and contribution

Start with the [architecture](docs/ARCHITECTURE.md), [repository map](docs/REPO_MAP.md), [workflows](docs/WORKFLOW_STEPS.md), [worktrees](docs/WORKTREES.md), and [release guide](docs/RELEASE.md). Read [CONTRIBUTING.md](CONTRIBUTING.md) before proposing a change. Branchloom and the personal Jarvis assistant are separate projects.

<sub>Current source license: [PolyForm Noncommercial 1.0.0](LICENSE). Personal noncommercial use, modification, and redistribution are governed by that license; commercial use requires a separate written license. Earlier MIT releases keep their MIT rights. This is source available rather than OSI open source. [Details](docs/COMMERCIAL_LICENSING.md).</sub>
