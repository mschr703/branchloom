<p align="center">
  <img src="src/renderer/assets/branchloom-mark.svg" width="60" alt="">
</p>
<h1 align="center">Branchloom</h1>
<p align="center"><strong>AI coding agent orchestration and collaborative project planning for Windows.</strong></p>
<p align="center">
  <a href="https://github.com/mschr703/branchloom/releases/latest"><strong>Download for Windows</strong></a> &nbsp;·&nbsp;
  <a href="https://gitbranchloom.com/">Website</a> &nbsp;·&nbsp;
  <a href="https://discord.gg/cFXXkQjUV6">Discord</a> &nbsp;·&nbsp;
  <a href="https://gitbranchloom.com/demo/">Interactive demo</a> &nbsp;·&nbsp;
  <a href="#your-first-task">Quick start</a> &nbsp;·&nbsp;
  <a href="#what-else-can-i-do">Features</a> &nbsp;·&nbsp;
  <a href="#run-from-source">Build from source</a>
</p>
<p align="center">
  <strong>English</strong> · <a href="docs/readme/de.md">Deutsch</a> · <a href="docs/readme/fr.md">Français</a> · <a href="docs/readme/zh-CN.md">简体中文</a> · <a href="docs/readme/ru.md">Русский</a> · <a href="docs/readme/es.md">Español</a> · <a href="docs/readme/pt-BR.md">Português (Brasil)</a> · <a href="docs/readme/ja.md">日本語</a>
</p>

Sketch a feature on the whiteboard and split it into tasks. You can run Codex CLI on one task and Claude Code on another, each in its own Git worktree. Review each diff before merging. Work in a local folder or invite a teammate to a shared board (preview). You can plan without an AI account.

[![Move a task into Planning and find it by name in Branchloom’s table view](docs/assets/atlas-tasks.gif)](https://gitbranchloom.com/demo/)

*These recordings show Branchloom for Windows. The sample project is a hiking guide called Atlas. The tasks and agent profiles are fictional. [View the board](docs/assets/atlas-board.png) · [View the table](docs/assets/atlas-table.png)*

[Try the Branchloom demo in your browser](https://gitbranchloom.com/demo/) · [Search the docs](https://gitbranchloom.com/docs/)<br>
The simulation uses sample data and runs no agents.

## Your first task

1. **Open a project.** Get the `Branchloom-Setup-<version>.exe` installer from the [latest Windows release](https://github.com/mschr703/branchloom/releases/latest). Open a folder with your code. For isolated parallel work, choose a Git repository with an initial commit.
2. **Try the board.** The [starter pack](docs/STARTER_PACK.md) can suggest first cards, rules, settings and skills. Or select **New task**, type “Document how to run the tests” and press Enter. Switch to **Table** to give the same card a next step, date or priority.
3. **Set up an agent.** Install your CLI separately and sign in with your provider. Your provider manages your account, fees and usage limits. In **Agents**, check your setup with [agent diagnostics](docs/AGENT_DIAGNOSTICS.md) and pick a profile for this task. Branchloom supports Codex CLI, Claude Code, Gemini CLI and Antigravity CLI (preview), plus custom commands.
4. **Choose where it works.** The default is your project folder. Enable a separate [Git worktree](docs/WORKTREES.md) before starting if you want an isolated checkout. Review the [changes](docs/DIFF_REVIEW.md) and test results before integrating them.

The installer is currently unsigned. The installed app asks before applying updates. Portable builds and source checkouts require manual updates. The recordings show the current source, which can be ahead of the published installer.

**App languages** · German, English, French, Simplified Chinese and Russian. Choose a language in Settings. Translation coverage varies by view, and some controls still appear in German. The extra languages in the row above are README translations.

## Sketch a feature before committing to it

Suppose you’re adding offline maps to the hiking guide. Map out what happens when someone saves a trail, loses coverage and opens the map again. Connect steps, add notes and compare the plan with the code. A sketch stays a draft until you choose what to bring onto the board.

![Exploring the whiteboard tools, zooming into the route and switching themes](docs/assets/atlas-canvas.gif)

[Open the still image](docs/assets/atlas-whiteboard.png) · [Whiteboard guide](docs/WHITEBOARD.md) · [Planning workflows](docs/WORKFLOW_PLANNING.md)

## Coordinate work across a team (preview)

One agent can prepare map data while another builds the offline view. Agree on the handoff, let the second agent ask about the data format, then inspect the contributions together.

- **Share a project.** Join a hosted project with its invitation code. To host one yourself, [connect your devices over Tailscale](docs/TEAM_TAILNET_PREVIEW.md) and keep Branchloom open on the host. Members see only the projects shared with them.
- Import a Trello board into Ideas. Choose the cards you want, review the titles and descriptions, then ask the manager for a plan. Review the draft before adding tasks to Kanban.
- **Plan together.** See who is active, discuss a card and submit a proposed change for owner or project-admin approval. Shared boards, conversations and drafts stay with the project.
- **Keep execution on the right device.** Each member can use their own checkout and CLI. Permission to start an agent and permission to share its output are separate.
- **Check the result.** Compare files, revisions and a shared preview when available. Matching data fields alone cannot establish that the finished app works.

Branchloom Cloud is in beta. Premium sign-ups are coming later. Join our [Discord](https://discord.gg/cFXXkQjUV6) for news and occasional free Cloud test codes.

[Team workspace](docs/TEAM_SYNC.md) · [Agent handoffs](docs/TEAM_MEMBER_HANDOFF.md) · [Team review](docs/TEAM_REVIEW.md)

## Remember why a decision was made

Link a field note to the offline map and to the relevant Git commit. Follow those links when the next task needs context. The graph shows connections between notes you saved.

![Following linked notes in the dark theme and narrowing the graph to neighboring notes](docs/assets/atlas-notes.gif)

[Open the still image](docs/assets/atlas-memory.png) · [Memory guide](docs/MEMORY.md) · [Project conversations](docs/PROJECT_CHAT.md)

## What else can I do?

| When you want to… | Try |
| --- | --- |
| Collect requests | [Ideas](docs/IDEAS.md), selected [Trello imports](docs/IMPORT.md), attachments, optional [voice input](docs/VOICE.md) and [feedback rounds](docs/FEEDBACK_ROUND.md): talk while you test your app, take pictures and turn both into cards. |
| Plan a release | [Calendar](docs/CALENDAR.md), milestones, labels, priorities, task splits, dependencies and [bulk updates](docs/BULK_BOARD.md). |
| Work on independent changes | [Parallel runs](docs/PARALLEL_RUNS.md), per-card development environments, a project terminal and a [conflict check](docs/CONFLICT_RADAR.md). |
| Automate a repeatable sequence | [Workflow steps](docs/WORKFLOW_STEPS.md), optional time-limited [queues](docs/QUEUE.md) and explicit approval points. |
| Answer a blocked agent | The [decision inbox](docs/DECISION_INBOX.md), linked questions, [short questions before a start](docs/START_QUESTIONS.md), [task revisions](docs/TASK_REVISIONS.md) and supported session resumes. |
| Reuse something you built | Save a finished shop or sign-in as a [building block](docs/BUILDING_BLOCKS.md) on this computer and have an agent fit it into another project. |
| Review an interface | [Wireframes](docs/CARD_WIREFRAME.md), the [local web preview](docs/BROWSER.md), screenshot evidence and a short [bug replay](docs/BUG_REPLAY.md). |
| Trace a change | [Results](docs/RESULTS.md) by card, [activity](docs/ACTIVITY.md), saved [session evidence](docs/SESSION_EVIDENCE.md), the [handoff of a run](docs/RUN_HANDOFF.md), Git history and the [integration queue](docs/INTEGRATION_QUEUE.md). |
| Check in from a phone | A separate read-only [iPhone companion preview](docs/MOBILE_IOS.md) (internal TestFlight preview; cannot run agents or edit cards) for permitted team information. |

## Where your work goes

Local project metadata lives in SQLite. An agent uses the CLI permissions and provider account on the device running it. Shared project data goes to the coordinator. Agent browser access starts disabled and requires an approved local address. [Pause safely](docs/PROJECT_PAUSE.md) stops new work at a checked boundary. Check the session separately to stop a running process.

## Run from source

Use Windows 11, Node.js 24.15+ and Git. Native dependencies may need Visual Studio C++ Build Tools if a matching prebuilt binary is unavailable.

```powershell
git clone https://github.com/mschr703/branchloom.git
Set-Location branchloom
npm ci
npm run doctor
npm run dev
```

The development command starts Vite on `127.0.0.1:5181` and opens Electron. Press **Ctrl+C** to stop. For a production build, run `npm run build` and then `npm start`. [Agent diagnostics](docs/AGENT_DIAGNOSTICS.md) help locate installed tools. Sign-in and provider credits are managed separately.

[Architecture](docs/ARCHITECTURE.md) · [Repository map](docs/REPO_MAP.md) · [Contributing](CONTRIBUTING.md) · [Release guide](docs/RELEASE.md)

Following Branchloom or trying it on Windows? Star the repository to keep track of releases, or open an [issue](https://github.com/mschr703/branchloom/issues) with workflow feedback and bug reports.

## License

The current source is available under [PolyForm Noncommercial 1.0.0](LICENSE). Commercial use requires a separate written license. Earlier MIT releases retain their original terms. [Licensing details](docs/COMMERCIAL_LICENSING.md)
