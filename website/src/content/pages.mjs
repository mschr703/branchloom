import { SITE_FACTS } from './site-config.mjs';

export const PAGES = {
  home: {
    route: '/',
    title: 'Branchloom — Coding Agent Orchestration & Visual Planning for Windows',
    description:
      'Plan software visually and orchestrate your own AI coding agents on Windows. Run Codex CLI, Claude Code, Gemini CLI and Antigravity with Kanban, whiteboards, isolated Git worktrees and team review.',
    hero: {
      heading: 'Plan together. Build with your agents.',
      lead:
        'A Windows desktop workspace that unites AI coding agent orchestration and visual project planning. Run Codex CLI, Claude Code, Gemini CLI, Antigravity CLI, or custom commands in isolated Git worktrees — or plan visually without an AI account.',
      primaryCta: {
        href: '/download/',
        label: `Download for Windows (${SITE_FACTS.releaseTag})`,
        track: 'download_page_click',
      },
      secondaryCta: {
        href: SITE_FACTS.repoUrl,
        label: 'View on GitHub',
        external: true,
        track: 'github_repository_click',
      },
      demoLink: {
        href: '/demo/',
        label: 'Try interactive demo',
      },
      metaNote:
        'Windows 11 desktop app · Bring your own CLI & provider account · PolyForm Noncommercial 1.0.0',
      media: {
        id: 'hero-tasks',
        animated: '/assets/media/atlas-tasks.gif',
        still: '/assets/media/atlas-board.png',
        stillWebp: '/assets/media/atlas-board.webp',
        width: 1384,
        height: 884,
        alt: 'Branchloom desktop workspace showing the Atlas sample project Kanban board moving a task into Planning, switching to Table view, and filtering by task name',
        label: 'Kanban board and Table sharing one task record',
        caption:
          `Source checkout preview (${SITE_FACTS.sourceAheadNote}): Atlas is a sample project with fictional tasks and agent profiles.`,
      },
    },
    pillars: [
      {
        heading: 'AI coding agent orchestration',
        summary:
          'Coordinate multiple coding agents from one board instead of disconnected terminals. Isolate parallel tasks in Git worktrees, spot file overlap early, and review changes before merging locally.',
        points: [
          'Run up to 4 concurrent agents per project in isolated card Git worktrees.',
          'Add repeatable workflow steps, time-boxed queues, and a Decision Inbox for paused runs.',
          'Review diffs and run project checks before local fast-forward merges — never an automatic GitHub push.',
        ],
        link: {
          href: '/multi-agent-orchestration/',
          label: 'Explore agent orchestration',
        },
      },
      {
        heading: 'Collaborative visual project planning',
        summary:
          'Plan ideas, flows, and milestones alongside your code — solo in a local folder or together on a shared team board (team collaboration is currently in preview).',
        points: [
          'Switch between Kanban and Table views on the exact same task card ID.',
          'Sketch flows on the Whiteboard and promote chosen drafts onto the Board only when ready.',
          'Works completely without an AI account; local metadata stays in SQLite outside your Git repo.',
        ],
        link: {
          href: '/team-collaboration/',
          label: 'Explore planning and team workflows',
        },
      },
    ],
    demos: [
      {
        id: 'demo-whiteboard',
        heading: 'Sketch a feature before committing to it',
        body:
          'Map user flows and boundaries on the Whiteboard alongside a read-only Git structure preview. Everything stays a draft until you deliberately promote chosen boxes into Board tasks.',
        links: [
          { href: '/team-collaboration/#whiteboard', label: 'How Whiteboard drafts become tasks' },
          { href: `${SITE_FACTS.docsBaseUrl}/WHITEBOARD.md`, label: 'Whiteboard documentation', external: true },
        ],
        media: {
          id: 'whiteboard-canvas',
          animated: '/assets/media/atlas-canvas.gif',
          still: '/assets/media/atlas-whiteboard.png',
          stillWebp: '/assets/media/atlas-whiteboard.webp',
          width: 1384,
          height: 884,
          alt: 'Branchloom visual architecture whiteboard showing connected process and document steps for an offline trail workflow and theme switching',
          label: 'Architecture whiteboard with draft-to-plan boundary',
          caption: `Source checkout preview (${SITE_FACTS.sourceAheadNote}): Atlas sample recording. Draft boxes never start agents automatically.`,
        },
      },
      {
        id: 'demo-memory',
        heading: 'Remember why a decision was made',
        body:
          'Link project notes with wiki links and attach Git commits as sources so you can see when underlying files change. A local search index keeps tasks, transcripts, and notes searchable on your PC.',
        links: [
          { href: '/docs/#product-facts', label: 'Local storage & privacy facts' },
          { href: `${SITE_FACTS.docsBaseUrl}/MEMORY.md`, label: 'Memory documentation', external: true },
        ],
        darkStage: true,
        media: {
          id: 'memory-notes',
          animated: '/assets/media/atlas-notes.gif',
          still: '/assets/media/atlas-memory.png',
          stillWebp: '/assets/media/atlas-memory.webp',
          width: 1384,
          height: 884,
          alt: 'Branchloom Memory view in dark theme showing a graph of 12 linked notes, backlinks, and the Git commit source panel',
          label: 'Linked project notes and Git commit provenance (dark theme)',
          caption: `Source checkout preview (${SITE_FACTS.sourceAheadNote}): Atlas dark theme. Notes stay in local SQLite outside your repository.`,
        },
      },
      {
        id: 'demo-table',
        heading: 'One task record across Kanban, Table and review',
        body:
          'Move cards visually in Kanban, then switch to Table view to scan priorities, next steps, and due dates across a release — always pointing to the same card, sessions, and Git review state.',
        links: [
          { href: '/multi-agent-orchestration/#review-queue', label: 'Diff review & integration queue' },
          { href: '/download/', label: 'Install on Windows' },
        ],
        media: {
          id: 'table-still',
          still: '/assets/media/atlas-table.png',
          stillWebp: '/assets/media/atlas-table.webp',
          width: 1384,
          height: 884,
          alt: 'Branchloom Table view grouping tasks by planning area with columns for task, responsibility, next step, due date, and priority',
          label: 'Table view grouped by planning area',
          caption: `Source checkout capture (${SITE_FACTS.sourceAheadNote}): Atlas planning areas, next steps, and priorities.`,
        },
      },
    ],
    workflowExample: {
      heading: 'How two developers coordinate mixed coding agents on one app',
      intro:
        `Team workspace preview (${SITE_FACTS.sourceAheadNote}; owner PC stays online for local coordination, physical two-device acceptance pending): one developer uses Codex CLI while a teammate uses Claude Code on the same project.`,
      steps: [
        {
          title: 'Break the feature down together',
          detail:
            'Split tasks on a shared Whiteboard or Board, set dependencies, and note shared data formats in Team Memory.',
        },
        {
          title: 'Run separate agents on separate worktrees',
          detail:
            'Each developer runs their own CLI (for example Codex CLI or Claude Code) in an isolated local worktree. Credentials and logs stay local.',
        },
        {
          title: 'Surface overlap and questions early',
          detail:
            'Conflict radar flags overlapping file paths across worktrees while Decision Inbox collects paused runs and open questions.',
        },
        {
          title: 'Inspect diffs and tests before merging',
          detail:
            'Teammates send a screened Git bundle for quarantined owner diff review, isolated testing, and manual fast-forward integration.',
        },
      ],
      note:
        'Working solo? Skip teams completely: open any local folder, plan visually, and run parallel local worktrees. Full details on Planning & Team Workflows.',
    },
  },

  orchestration: {
    route: '/multi-agent-orchestration/',
    title: 'Multi-Agent Orchestration on Windows — Branchloom',
    description:
      'Run multiple AI coding agents in parallel on Windows with isolated Git worktrees, conflict radar, time-boxed queues, Codex session resume, and diff-checked fast-forward integration.',
    breadcrumb: 'Multi-Agent Orchestration',
    heading: 'Multi-agent orchestration on Windows',
    lead:
      'Run Codex CLI, Claude Code, Gemini CLI, Antigravity CLI, or custom commands side by side without juggling blind terminal tabs. Every card connects its task brief, isolated Git worktree, live terminal session, and pre-merge review.',
    sections: [
      {
        id: 'parallel-worktrees',
        heading: 'Parallel runs with isolated Git worktrees',
        body:
          'By default, a single agent runs in your registered project folder. To work on independent tasks at the same time, enable an isolated Git worktree on each card or workflow step. Branchloom creates a dedicated checkout and branch outside your main working tree, tracks its path in SQLite, and verifies the repository, branch, and commit before reusing it.',
        bullets: [
          'Configurable project concurrency from 1 to 4 simultaneous agents (default 2) with transactional SQLite slot reservation.',
          'Up to 8 explicit predecessor dependencies per card; dependent cards wait until predecessors have verified step results or explicit QA sign-off.',
          'Honest boundary: Git worktrees isolate branches and files organizationally, not as an OS security sandbox. Each CLI still runs with your local user permissions.',
        ],
      },
      {
        id: 'conflict-radar',
        heading: 'Conflict radar across active and saved worktrees',
        body:
          'When two or more card agents run in the same project, Branchloom periodically inspects tracked, untracked, and committed paths from Git (not from model prose) and flags shared file paths in the project header and card drawer.',
        bullets: [
          'Read-only check across up to 20 concurrent sessions or peer card worktrees, refreshed on project switch, run updates, and roughly every 30 seconds.',
          'Re-checked directly before a confirmed fast-forward merge, requiring an extra confirmation whenever paths overlap or a scan is incomplete.',
          'Designed as an early warning signal, not an automatic merge resolver.',
        ],
      },
      {
        id: 'queues-and-gates',
        heading: 'Workflow steps, time-boxed queues and safe pauses',
        body:
          'Turn repeatable work into explicit multi-step routes with per-column agent, model, and effort settings (Codex and Antigravity). An optional serial To-Do queue is off by default and always shows a fingerprinted start preview before claiming cards.',
        bullets: [
          'Choose a concrete duration (1, 4, or 8 hours) or local end time up to 24 hours; expired deadlines pause new claims without silently repeating interrupted work.',
          'Pause safely stops new workflows and queue claims at a checked boundary without abruptly killing a running process; Pause queue stops the active run while preserving logs and files.',
          'Optional post-card checks can run a confirmed npm test script in a separate checkout, local desktop browser QA against an approved preview profile, or a read-only independent Codex review gate before local fast-forward integration.',
          'On offline signal or app restart, active runs are never replayed automatically. Separate opt-in flags only resume an idle queue within its deadline.',
        ],
      },
      {
        id: 'review-queue',
        heading: 'Diff review, Decision Inbox and integration queue',
        body:
          'Review stays human-controlled. Open a card worktree to read a bounded local diff (up to 256 KiB, 60 files, 1,200 lines) with persistent line comments stored outside your repo, then queue ready commits for verification.',
        bullets: [
          'Manual integration checks clean checkouts, explicit diff confirmation, and any configured npm test script before running git merge --ff-only with temporary empty Git hooks.',
          'Divergent branches stop safely and let you open a dedicated integration worktree instead of forcing a merge or resetting files.',
          'Decision Inbox gathers paused workflows, interrupted sessions after restart, failed local browser QA reports, and open diff comments in one place.',
          'Codex one-shot runs record their verified conversation ID so you can deliberately resume a session via codex resume <ID> or the CLI picker without re-sending old prompts.',
        ],
      },
    ],
    qaHeading: 'Common questions about running multiple coding agents',
    qa: [
      {
        question: 'How can I run multiple Codex agents in parallel on Windows?',
        answer:
          'Open a Git repository with at least one commit in Branchloom, set the project parallel-run limit (up to 4 agents), and enable "Use isolated Git worktree" on each independent card. Branchloom reserves a slot per card, creates a separate worktree outside your main checkout, and launches each Codex CLI session in its own PTY terminal.',
      },
      {
        question: 'How do I prevent multiple AI coding agents from editing the same files?',
        answer:
          'First, isolate concurrent tasks in separate card Git worktrees so agents never write into the same working directory simultaneously. Second, define task predecessors when one change depends on another. Third, watch Branchloom’s read-only Conflict Radar, which checks real Git paths across active and saved card worktrees and warns you before integration if two branches touch the same file.',
      },
      {
        question: 'How can I coordinate coding agents on Windows without WSL wrappers?',
        answer:
          'Branchloom is a native Windows 11 Electron desktop app that resolves installed Windows CLI binaries (including official WinGet installations of OpenAI Codex and Anthropic Claude Code, plus Gemini CLI, Antigravity CLI, and custom commands) directly without shell string injection. You keep your own provider accounts and permissions on Windows.',
      },
      {
        question: 'Does Branchloom automatically push agent changes to GitHub?',
        answer:
          'No. Branchloom never pushes to a remote repository automatically. Even when you opt into the local integration queue, integration is limited to a checked local git merge --ff-only into your target branch, leaving remote pushes and pull requests under your direct control.',
      },
    ],
  },

  collaboration: {
    route: '/team-collaboration/',
    title: 'Visual Project Planning & Team Collaboration — Branchloom',
    description:
      'Plan software on Kanban boards, Table views, visual Whiteboards and Project Memory — solo without an AI account, or together with teammates running their own coding agents.',
    breadcrumb: 'Planning & Team Workflows',
    heading: 'Visual project planning and team collaboration',
    lead:
      'Planning in Branchloom is a first-class workspace, not a disposable chat prompt. Sketch ideas on a Whiteboard, manage priorities in Kanban and Table views, and collaborate with teammates who bring their own coding agents and Git checkouts.',
    sections: [
      {
        id: 'kanban-table',
        heading: 'Kanban, Table, Ideas and Calendar on one project model',
        body:
          'Start a local project without creating an account or connecting an AI model. Capture rough thoughts in the Ideas space or import selected cards from Trello (live read-only connection or offline JSON export), then promote ready items onto the Board.',
        bullets: [
          'Kanban and Table views read and update the exact same persisted card ID, supporting planning areas, next steps, priorities, labels, due dates, milestones, dependencies, and bulk edits.',
          'Optional local voice input (separate add-on requiring one-time Python 3.13 + setup-voice.ps1 setup) transcribes short audio clips on CPU with Faster-Whisper without sending audio to cloud transcription services.',
          'Embedded Web Preview, responsive UI wireframes (Desktop, Tablet, Mobile) with explicit agent approval gates, and local bug-replay checks keep design and verification next to the task.',
        ],
      },
      {
        id: 'whiteboard',
        heading: 'Visual architecture Whiteboard with explicit draft boundaries',
        body:
          'Use the freeform Whiteboard canvas to arrange notes, checklists, shapes, regions, local PNG reference images, web links, and connectors — or load a read-only Git structure preview of your repository.',
        bullets: [
          'Visual edits remain drafts until you explicitly accept them into the plan or promote an eligible task box onto a Board column.',
          'Select up to 12 saved boxes to ask Codex CLI for source-backed explanations or editable draft suggestions; the model cannot directly save changes or create cards.',
          'Inspect direct and 2-to-3-step relative JS/TS import chains from a file box and create linked task drafts with verified file references.',
        ],
      },
      {
        id: 'team-workspaces',
        heading: 'Team boards, roles and member-owned agent execution (Preview)',
        body:
          `Team collaboration is currently in Preview: join a hosted team project by invitation code (unified team access, transfer protection, and recent shared-board refinements are in the current source checkout, ${SITE_FACTS.sourceAheadNote}) or run a local team coordinator on the owner machine (requires owner PC online; optional Tailscale or private LAN HTTPS; physical two-device network acceptance pending).`,
        bullets: [
          'Explicit roles (Owner, Admin, Member, Developer, Viewer) and separate per-project capabilities: planning proposals require owner or admin acceptance; AI replies are labeled as proposals and never mutate cards.',
          'Separate execution and sharing rights (Preview): with start_agent, a member runs their own local CLI (Codex, Claude Code, etc.) on their own Git checkout at a confirmed commit. Provider tokens and raw CLI logs never leave the executing device.',
          'Quarantined bundle handoff (Preview — automated local/CI tests pass; physical two-device network acceptance pending): with share_result, the member inspects and commits local changes, runs secret/binary screening, and sends a bounded Git bundle to owner quarantine for isolated diff review, isolated npm testing, and manual fast-forward integration.',
          'Team Memory (Preview) links 2 to 8 related cards with shared data-format agreements so agents on separate cards can coordinate through bounded messages without sharing private notes.',
        ],
      },
      {
        id: 'preview-honesty',
        heading: 'Current preview boundaries and iPhone companion',
        body:
          'Branchloom documents its current team boundaries transparently so teams can evaluate it honestly:',
        bullets: [
          'Local team coordination requires the owner computer to stay awake while the desktop app is open; a durable managed cloud coordinator and server-side agent workers remain future work.',
          'Automated two-process Electron smokes and synthetic HTTP/bundle tests run in CI, while full physical two-device acceptance over real networks remains open.',
          'A separate native iPhone companion (mobile/, internal TestFlight preview) provides read-only access to permitted team projects, up to 200 board cards, and reported agent states over HTTPS/Tailscale Serve. It cannot run agents, edit cards, or replace the Windows desktop workspace.',
        ],
      },
    ],
    tutorialHeading: 'Walkthrough (Team preview): Two developers with Codex CLI and Claude Code',
    tutorialSteps: [
      {
        step: '1. Agree on scope and cards',
        text: 'Create the shared project, sketch the feature on the Whiteboard, and promote two independent cards — for example, a data layer task and a UI task — onto the Board with a shared Team Memory agreement describing the expected JSON shape.',
      },
      {
        step: '2. Grant explicit project rights',
        text: 'Assign roles and explicitly enable task controls, start_agent, and (when ready for code handoff) share_result for the collaborating member. Each action is revision-checked and revocable.',
      },
      {
        step: '3. Execute on each developer’s own machine',
        text: 'Developer A runs Codex CLI in a local card worktree; Developer B maps the shared project to a local Git checkout at the confirmed base commit and runs Claude Code in their own card worktree. Credentials and terminal transcripts remain on each device.',
      },
      {
        step: '4. Review in quarantine before integrating',
        text: 'Shared cards warn if reported changed file paths overlap. When Developer B finishes, they commit locally, prepare the screened bundle, and send it. The project owner opens it in an isolated review checkout, checks the diff, runs the project test script, and confirms the local fast-forward merge.',
      },
    ],
  },

  download: {
    route: '/download/',
    title: `Download Branchloom ${SITE_FACTS.releaseTag} for Windows — Branchloom`,
    description:
      `Download the verified Branchloom ${SITE_FACTS.releaseTag} Windows 11 installer, inspect the SHA-256 checksum, ${SITE_FACTS.downloadMetaSigningPhrase}, or build from source with Node.js 24.`,
    breadcrumb: 'Download',
    heading: 'Download Branchloom for Windows',
    lead:
      'Install the latest published Windows release or build directly from source. Local planning works immediately without an account; connect your own coding agent CLIs whenever you are ready.',
    releaseCard: {
      version: SITE_FACTS.releaseTag,
      date: SITE_FACTS.releaseDate,
      verifiedDate: SITE_FACTS.verifiedDate,
      fileName: SITE_FACTS.installerName,
      size: SITE_FACTS.installerSizeLabel,
      sha256: SITE_FACTS.installerSha256,
      downloadUrl: SITE_FACTS.installerUrl,
      latestReleaseUrl: SITE_FACTS.releasesUrl,
      releaseNotesUrl: SITE_FACTS.releaseNotesUrl,
      signingStatus: SITE_FACTS.signingStatus,
      os: SITE_FACTS.osRequirement,
      signingNote: SITE_FACTS.signingDownloadNote,
      updateNote:
        'Installed builds check GitHub Releases every 6 hours and ask before installing an update. Portable builds and source checkouts require manual updates.',
    },
    quickstart: [
      {
        title: 'Install and open a folder',
        detail:
          `Run ${SITE_FACTS.installerName} (or the newest installer from GitHub Releases; per-user Windows install, no admin elevation required) and open an existing code folder. Choose a Git repository with at least one commit if you want isolated parallel worktrees.`,
      },
      {
        title: 'Plan your first task',
        detail:
          'Create a card on the Board, switch to Table view to set a next step or priority, or map out a feature on the Whiteboard. No AI account is required for planning.',
      },
      {
        title: 'Connect an agent CLI',
        detail:
          'Install and sign in to Codex CLI, Claude Code, Gemini CLI, Antigravity CLI, or a custom command separately. Open Agents in Branchloom to verify detection and assign a profile.',
      },
      {
        title: 'Run in a worktree and review',
        detail:
          'Enable an isolated Git worktree before starting parallel tasks. Inspect the saved diff and test output in the card drawer before integrating changes locally.',
      },
    ],
    sourceBuild: {
      requirements:
        'Windows 11, Node.js 24, and Git. Visual Studio C++ Build Tools may be required if prebuilt native binaries for better-sqlite3 or node-pty are unavailable on your machine.',
      commands: `git clone https://github.com/mschr703/branchloom.git\nSet-Location branchloom\nnpm ci\nnpm run doctor\nnpm run dev`,
      note:
        'npm run dev starts Vite on 127.0.0.1:5181 and opens Electron. For a local production source build, run npm run build followed by npm start. Desktop recordings on this site reflect the current source checkout, which can be ahead of the latest installer.',
    },
    licensing: {
      heading: 'Licensing and provider costs',
      paragraphs: [
        'Branchloom’s current source and Windows builds are available under the PolyForm Noncommercial License 1.0.0. The source code is publicly readable on GitHub, but PolyForm Noncommercial is not an OSI-approved open-source license. Permitted noncommercial use, modification, forks, and redistribution are free under the license terms.',
        'Commercial use requires a separate written license from the copyright holder. No commercial price, subscription, or payment flow is offered through this repository today; contact the maintainer via GitHub Issues without posting confidential business details. Earlier MIT-licensed snapshots retain their original MIT terms.',
        'Branchloom does not bundle AI model credits. Any model subscriptions, API fees, and usage limits are billed directly by your chosen CLI provider (such as OpenAI, Anthropic, or Google).',
      ],
    },
  },

  docs: {
    route: '/docs/',
    title: 'Documentation, Product Facts & FAQ — Branchloom',
    description:
      'Verified Branchloom product facts, system requirements, supported coding agents, local privacy boundaries, repository guides, and answers to common developer questions.',
    breadcrumb: 'Documentation & Product Facts',
    heading: 'Documentation and verified product facts',
    lead:
      'Every statement below is verified directly against the Branchloom repository, latest Windows release, and licensing documents. Use this page as a stable reference for evaluation or onboarding.',
    productFacts: [
      { label: 'Verification date', value: SITE_FACTS.verifiedDate },
      { label: 'Verified Windows installer snapshot', value: `${SITE_FACTS.releaseTag} (${SITE_FACTS.releaseDate}, ${SITE_FACTS.signingStatus}) — check GitHub Releases for newer builds` },
      { label: 'Audited source checkout', value: `main @ ${SITE_FACTS.sourceCommitShort} (source includes desktop recordings, 5-language UI, and unified team access refinements; ${SITE_FACTS.sourceAheadNote})` },
      { label: 'Operating system', value: 'Windows 11 desktop (Electron, TypeScript, React, SQLite). No native macOS or Linux desktop release.' },
      { label: 'Supported coding agents', value: 'Codex CLI, Claude Code, Gemini CLI, Antigravity CLI (preview: visible UI model run pending after PTY fix), plus custom CLI commands (installed and signed in separately).' },
      { label: 'AI account requirement', value: 'Optional. Board, Table, Whiteboard, Ideas, Calendar, and Memory work completely without an AI account.' },
      { label: 'Local data & privacy', value: 'Local project metadata, whiteboards, notes, and logs are stored in local SQLite outside your Git repo. Agent browser access starts disabled and requires an explicit local address.' },
      { label: 'Team & mobile scope', value: `Preview: local team coordinator (owner PC online; optional Tailscale/LAN HTTPS) and quarantined handoff; hosted invite entry and shared-board updates are in current source (${SITE_FACTS.sourceAheadNote}); physical two-device acceptance pending. Internal TestFlight preview for read-only iPhone companion.` },
      { label: 'License', value: 'PolyForm Noncommercial License 1.0.0 (source-available, not OSI open source). Commercial use requires a separate written license; earlier MIT snapshots retain MIT terms.' },
      { label: 'Language coverage', value: `Website: 8 languages (EN, DE, FR, ZH-CN, ES, JA, PT-BR, RU) · App UI in source checkout (${SITE_FACTS.sourceAheadNote}): 5 languages (DE, EN, FR, ZH-CN, RU; coverage varies by view, some controls remain in German) · GitHub README: 8 languages.` },
    ],
    guideGroups: [
      {
        heading: 'Agent orchestration & Git safety',
        links: [
          { label: 'Isolated Git worktrees', href: `${SITE_FACTS.docsBaseUrl}/WORKTREES.md`, note: 'Per-card worktrees, reuse checks, cleanup inspection, and ff-only merges.' },
          { label: 'Parallel runs & dependencies', href: `${SITE_FACTS.docsBaseUrl}/PARALLEL_RUNS.md`, note: '1–4 concurrent agents, SQLite slot locks, and card predecessors.' },
          { label: 'Conflict radar', href: `${SITE_FACTS.docsBaseUrl}/CONFLICT_RADAR.md`, note: 'Read-only overlapping Git path detection across active worktrees.' },
          { label: 'To-Do queue & time-boxed runs', href: `${SITE_FACTS.docsBaseUrl}/QUEUE.md`, note: 'Start preview fingerprints, deadlines, optional npm test, browser QA, and independent review gate.' },
          { label: 'Diff review & integration queue', href: `${SITE_FACTS.docsBaseUrl}/INTEGRATION_QUEUE.md`, note: 'Bounded diff comments, isolated npm test checkout, and verified local merges.' },
          { label: 'Agent diagnostics & Antigravity CLI', href: `${SITE_FACTS.docsBaseUrl}/AGENT_DIAGNOSTICS.md`, note: 'CLI detection, WinGet setup, login status checks, and session evidence.' },
          { label: 'Codex session resume', href: `${SITE_FACTS.docsBaseUrl}/SESSION_RESUME.md`, note: 'Restart recovery notices and deliberate codex resume workflows.' },
        ],
      },
      {
        heading: 'Visual planning, design & memory',
        links: [
          { label: 'Architecture whiteboard', href: `${SITE_FACTS.docsBaseUrl}/WHITEBOARD.md`, note: 'Freeform planning, Git-structure preview, import-chain checks, and explicit promotion.' },
          { label: 'Workflow planning', href: `${SITE_FACTS.docsBaseUrl}/WORKFLOW_PLANNING.md`, note: 'Read-only Codex route drafts with bounded README context.' },
          { label: 'Project memory & Team memory', href: `${SITE_FACTS.docsBaseUrl}/MEMORY.md`, note: 'Linked notes, Git commit source checks, local FTS5 index, and cross-card agent coordination.' },
          { label: 'Ideas & Trello import', href: `${SITE_FACTS.docsBaseUrl}/IDEAS.md`, note: 'Idea/Backlog/Roadmap notes, Trello live connection, and offline JSON import.' },
          { label: 'UI wireframes & bug replay', href: `${SITE_FACTS.docsBaseUrl}/CARD_WIREFRAME.md`, note: 'Desktop/Tablet/Mobile artboards, agent approval gates, and local click replay.' },
          { label: 'Local voice input', href: `${SITE_FACTS.docsBaseUrl}/VOICE.md`, note: 'Optional local add-on: CPU Faster-Whisper transcription with one-time Python 3.13 setup.' },
        ],
      },
      {
        heading: 'Team workflows, mobile & governance',
        links: [
          { label: 'Team synchronization design', href: `${SITE_FACTS.docsBaseUrl}/TEAM_SYNC.md`, note: 'Preview: roles, Yjs card drafts, revisioned whiteboard proposals, and Manager context limits.' },
          { label: 'Local team preview guide', href: `${SITE_FACTS.docsBaseUrl}/TEAM_LOCAL_PREVIEW.md`, note: 'Preview: running two isolated profiles, invitations, member runs, and recovery tests.' },
          { label: 'Member result handoff', href: `${SITE_FACTS.docsBaseUrl}/TEAM_MEMBER_HANDOFF.md`, note: 'Preview: screened Git bundles, host quarantine, isolated diff review, and manual fast-forward.' },
          { label: 'Screenshot review rooms', href: `${SITE_FACTS.docsBaseUrl}/TEAM_REVIEW.md`, note: 'Preview: guest links for point-based comments on saved QA screenshots.' },
          { label: 'iPhone companion preview', href: `${SITE_FACTS.docsBaseUrl}/MOBILE_IOS.md`, note: 'Internal TestFlight preview (read-only): iOS companion over Tailscale Serve HTTPS.' },
          { label: 'Commercial licensing & contributor rights', href: SITE_FACTS.commercialLicenseDocUrl, note: 'PolyForm Noncommercial 1.0.0 boundaries and written commercial license inquiries.' },
        ],
      },
    ],
    faq: [
      {
        question: 'Is there a Kanban board for Codex and Claude Code on Windows?',
        answer:
          'Yes. Branchloom is a Windows 11 desktop workspace that combines a Kanban board, Table view, and visual Whiteboard with direct integration for Codex CLI, Claude Code, Gemini CLI, Antigravity CLI, and custom commands. Each card keeps its plan, agent sessions, optional isolated Git worktree, and diff review together.',
      },
      {
        question: 'How can two developers collaborate using AI coding agents?',
        answer:
          `In Branchloom (Team workspace preview), teammates can share one project board, edit card drafts together, propose Whiteboard tasks for admin approval, and link related cards in Team Memory. Each permitted developer runs their own authenticated coding agent CLI on their own local Git checkout and worktree, then sends a screened Git bundle for isolated owner review and manual fast-forward integration. Local coordination requires the owner PC online, physical two-device network acceptance remains pending, and recent hosted team-access updates are in the current source checkout (${SITE_FACTS.sourceAheadNote}).`,
      },
      {
        question: 'Is Branchloom open source and free for commercial use?',
        answer:
          'Branchloom’s source code is publicly available on GitHub under the PolyForm Noncommercial License 1.0.0, which is not an OSI-approved open-source license. Permitted noncommercial use is free; commercial use requires a separate written license from the copyright holder. Earlier MIT releases keep their MIT terms.',
      },
      {
        question: 'Does Branchloom include AI models or work completely offline?',
        answer:
          'Branchloom is not an AI model provider and does not include model subscriptions. Visual planning, local notes, Git inspection, and optional local Whisper voice transcription (after one-time model setup) work locally without a model API. Cloud-backed coding agents like Codex CLI or Claude Code still require your own provider login and internet access according to each CLI.',
      },
      {
        question: 'Why does Windows show a warning when running the installer?',
        answer:
          `Unsigned community installers (including ${SITE_FACTS.sourceAheadBaselineTag}) have no Authenticode code-signing certificate, so Windows SmartScreen may show an unrecognized publisher warning. Always check the current release notes on GitHub, verify the SHA-256 digest against the GitHub Release asset, or build Branchloom directly from source.`,
      },
    ],
  },

  compare: {
    route: '/compare/',
    title: 'Compare Branchloom vs Kangentic, Vibe Kanban & Conductor',
    description:
      'A fair, criteria-based comparison of Branchloom, Kangentic, Vibe Kanban, and Conductor across OS support, coding agents, Git worktrees, visual planning, team workflows, and licenses.',
    breadcrumb: 'Compare Alternatives',
    heading: 'How Branchloom compares to other coding-agent workspaces',
    lead:
      'Every multi-agent workspace makes different trade-offs across operating systems, licensing, adapter breadth, and planning depth. This comparison uses the same criteria across current public sources (verified December 2026) and states clearly where other tools are stronger today.',
    criteriaNote:
      `Sources: Branchloom repository (${SITE_FACTS.sourceAheadBaselineTag} / main @ ${SITE_FACTS.sourceCommitShort}, Dec 2026) and public documentation/repositories for Kangentic, Vibe Kanban (BloopAI/vibe-kanban), and Conductor (Melty Labs) checked in December 2026. External tools evolve rapidly; confirm current terms on each project’s site.`,
    rows: [
      {
        criterion: 'Desktop platform',
        branchloom: 'Windows 11 desktop (Electron). No native macOS or Linux release yet.',
        kangentic: 'macOS, Windows, and Linux desktop (Electron).',
        vibeKanban: 'Cross-platform local web UI launched via npx vibe-kanban (Rust + React).',
        conductor: 'macOS native desktop (Windows/Linux historically absent or waitlisted).',
      },
      {
        criterion: 'License & pricing',
        branchloom: 'PolyForm Noncommercial 1.0.0 (free noncommercial; written license needed for commercial use). BYO agent accounts.',
        kangentic: 'AGPL-3.0 open source (free for individuals/OSS; commercial inquiries via repo). BYO agent accounts.',
        vibeKanban: 'Apache-2.0 open source ($0 local; BloopAI cloud service ended Apr 2026). BYO agent accounts.',
        conductor: 'Proprietary (Free local Mac tier; paid Pro ~$50/mo, Teams ~$60/user/mo, Enterprise). BYO agent accounts.',
      },
      {
        criterion: 'Supported agent CLIs',
        branchloom: 'Codex CLI, Claude Code, Gemini CLI, Antigravity CLI, plus custom CLI commands.',
        kangentic: '15+ built-in adapters (Claude Code, Codex, Gemini, Cursor, Copilot, Aider, Ollama, and more).',
        vibeKanban: '10+ built-in adapters (Claude Code, Codex, Gemini, OpenCode, Copilot, Cursor, Qwen, etc.).',
        conductor: 'Claude Code, Codex, Cursor, and OpenCode.',
      },
      {
        criterion: 'Git worktree isolation',
        branchloom: 'Opt-in per card or workflow step, 1–4 parallel runs, conflict radar, diff comments, and checked ff-only integration queue.',
        kangentic: 'Automatic per-card Git worktrees with column-driven agent automation and diff/PR workflows.',
        vibeKanban: 'Dedicated Git worktree, branch, and dev server per task with inline diff feedback and PR creation.',
        conductor: 'Dedicated Git worktree, terminal, ports, checks monitoring, and one-click GitHub PR per workspace.',
      },
      {
        criterion: 'Visual planning & memory',
        branchloom: 'Kanban + Table on one card ID, freeform Whiteboard with draft-to-task promotion, UI wireframes, Ideas/Trello import, and linked Project Memory graph. Usable without an AI account.',
        kangentic: 'Strong Kanban board, backlog imports (GitHub, Jira, Linear, Trello, etc.), MCP server, and knowledge graph focus.',
        vibeKanban: 'Kanban board paired with workspace runner and embedded preview; focused primarily on agent task execution.',
        conductor: 'Workspace-centric agent runner focused on active code threads rather than visual whiteboard/project planning.',
      },
      {
        criterion: 'Team collaboration & mobile',
        branchloom: `Preview: shared boards, live Yjs card drafts, roles, member-owned local CLI runs, and quarantined bundle handoff (owner PC online for local coordinator; recent unified access updates in source, ${SITE_FACTS.sourceAheadNote}; physical two-device acceptance pending), plus internal read-only iPhone TestFlight preview.`,
        kangentic: 'Shared board/review capabilities plus iOS and Android companion apps.',
        vibeKanban: 'Local-first solo workflow after cloud operations sunset.',
        conductor: 'Paid Cloud microVMs, Multiplayer live collaboration on Pro/Teams, and iOS companion.',
      },
    ],
    fairnessBlocks: [
      {
        heading: 'When Kangentic may fit better',
        text: 'Choose Kangentic if you need macOS or Linux desktop support, want 15+ ready-made CLI adapters (such as Aider, Cursor CLI, or Copilot CLI) today, prefer an OSI-approved AGPL-3.0 license, or rely on direct Jira/Linear/GitHub backlog imports and an Android companion.',
      },
      {
        heading: 'When Vibe Kanban may fit better',
        text: 'Choose Vibe Kanban if you want a permissive Apache-2.0 open-source local runner you can launch cross-platform in seconds with npx vibe-kanban, broad agent coverage, and direct PR workflows without installing a Windows desktop app.',
      },
      {
        heading: 'When Conductor may fit better',
        text: 'Choose Conductor if you develop on macOS and want a polished native Mac worktree experience with one-click GitHub PRs or paid cloud microVM sandboxes so agents keep running when your laptop is closed.',
      },
      {
        heading: 'When Branchloom fits best',
        text: 'Choose Branchloom if you build on Windows 11 and want one calm workspace that treats visual planning (Kanban, Table, Whiteboard, Ideas, Memory) and coding-agent orchestration (worktrees, conflict radar, time-boxed queues, diff/test gates, and structured team handoffs) as equal halves — including planning without an AI account.',
      },
    ],
  },

  codexIntegration: {
    route: '/integrations/codex/',
    title: 'Codex CLI on Windows with Kanban & Git Worktrees — Branchloom',
    description:
      'Run OpenAI Codex CLI on Windows inside Branchloom with isolated Git worktrees, per-column reasoning effort, verified session resume, read-only workflow planning, and diff review.',
    breadcrumb: 'Codex CLI Integration',
    heading: 'Codex CLI on Windows with Kanban and isolated Git worktrees',
    lead:
      'Branchloom integrates deeply with your own installed OpenAI Codex CLI on Windows 11. Plan cards visually, run up to four independent Codex sessions in separate Git worktrees, resume verified threads after interruption, and inspect diffs before merging.',
    sections: [
      {
        id: 'codex-setup',
        heading: 'Detection, WinGet install and login verification',
        body:
          'Branchloom is not an AI model provider and never stores your OpenAI credentials. You install and authenticate Codex CLI on your Windows machine, and Branchloom checks availability safely without triggering model calls.',
        bullets: [
          'Auto-detects codex via --version (resolving official WinGet codex.cmd shims narrowly to the native binary without executing untrusted batch content).',
          'Offers an explicit WinGet install confirmation for OpenAI.Codex directly from the Agents screen.',
          'Runs codex login status in a temporary folder (12-second timeout, exit code only) when you click Check login; model access and provider credits stay under your own OpenAI account.',
        ],
      },
      {
        id: 'codex-execution',
        heading: 'Interactive PTY, one-shot JSONL and per-column reasoning effort',
        body:
          'Configure Codex presets globally and override model or reasoning effort per Kanban column or workflow step. Branchloom launches processes directly with argument lists rather than shell strings.',
        bullets: [
          'Interactive mode runs Codex inside an embedded xterm.js PTY terminal for live keyboard collaboration and explicit stop controls.',
          'Workflow steps run one-shot sessions via codex exec --json --ephemeral, rendering recognized events cleanly while saving a bounded local raw JSONL excerpt in Activity.',
          'Blocks --dangerously-bypass-approvals-and-sandbox in stored unattended workflow profiles; CLI full-access requires a separate project-level setting.',
        ],
      },
      {
        id: 'codex-resume-and-planning',
        heading: 'Verified session resume, read-only planning and team tools',
        body:
          'Codex currently has Branchloom’s broadest built-in adapter support across planning, review, and recovery workflows:',
        bullets: [
          'Session resume: captures verified thread.started conversation IDs from one-shot runs in local SQLite so you can deliberately run codex resume <ID> or open the CLI picker without re-sending old prompts.',
          'Read-only helpers: powers optional workflow route proposals, Ideas brainstorming, Whiteboard region explanations (up to 12 saved boxes), wireframe drafts, and independent queue review gates (--sandbox read-only --ignore-user-config).',
          'Team Memory tools (Team preview): linked cards expose local team_read and team_post tools via temporary CLI configuration so separate Codex runs can coordinate questions and data formats.',
          'Honest boundary: Windows read-only sandbox restricts writes rather than providing complete OS isolation from local reads or inherited host environment variables; use trusted local profiles and inspect diffs before integration.',
        ],
      },
    ],
    qaHeading: 'Codex CLI questions',
    qa: [
      {
        question: 'Can I run multiple Codex CLI sessions in parallel without file conflicts?',
        answer:
          'Yes. Enable "Use isolated Git worktree" on each independent card and set your project parallel-run limit (1 to 4 concurrent agents). Branchloom reserves a slot per card in SQLite, creates separate worktrees outside your main checkout, and monitors overlapping Git paths with Conflict Radar.',
      },
      {
        question: 'Does Branchloom automatically resume a crashed Codex session?',
        answer:
          'No. After an unexpected restart, Branchloom marks running sessions as failed and surfaces them in Decision Inbox so you can inspect files and transcripts first. You then deliberately click Resume conversation (codex resume <ID>) or choose a thread via the Codex CLI picker.',
      },
      {
        question: 'Are OpenAI API or ChatGPT Plus/Pro fees included in Branchloom?',
        answer:
          'No. You authenticate Codex CLI directly with OpenAI on your machine, and all model access, pricing, and usage limits remain between you and OpenAI.',
      },
    ],
  },

  claudeCodeIntegration: {
    route: '/integrations/claude-code/',
    title: 'Claude Code on Windows with Kanban & Git Worktrees — Branchloom',
    description:
      'Organize Anthropic Claude Code sessions on Windows with Branchloom’s Kanban board, visual whiteboards, isolated Git worktrees, conflict radar, and pre-merge diff review.',
    breadcrumb: 'Claude Code Integration',
    heading: 'Claude Code on Windows with Kanban and isolated Git worktrees',
    lead:
      'Connect your own installed Anthropic Claude Code CLI to Branchloom on Windows 11. Plan features visually on Kanban, Table, and Whiteboard views, run Claude Code in isolated card worktrees alongside other agents, and review Git diffs before merging.',
    sections: [
      {
        id: 'claude-setup',
        heading: 'Detection, WinGet install and auth status checks',
        body:
          'Branchloom never stores your Anthropic credentials or proxies your model calls. Install and sign in to Claude Code directly on your machine, then bind it to cards or workflow columns.',
        bullets: [
          'Auto-detects claude on Windows via --version inside the Agents setup screen.',
          'Offers an explicit WinGet install confirmation for Anthropic.ClaudeCode (without accepting third-party license terms on your behalf).',
          'Runs claude auth status in a temporary folder (12-second timeout, exit code only) when you click Check login; account billing and model limits stay with Anthropic.',
        ],
      },
      {
        id: 'claude-execution',
        heading: 'Interactive sessions, one-shot runs and mixed-agent teamwork',
        body:
          'Assign Claude Code as a column default or select it per card start, optionally pairing it with Codex CLI, Gemini CLI, or Antigravity CLI across different cards in the same project.',
        bullets: [
          'Supports interactive PTY terminal sessions (live output, keyboard input, explicit stop) and one-shot workflow runs (-p) with per-column model overrides (--model).',
          'Supports isolated per-card Git worktrees, 1 to 4 concurrent project runs, read-only Conflict Radar warnings, bounded in-app diff comments, isolated npm test checks, and checked git merge --ff-only integration.',
          `In team workspaces (Preview — local coordinator requires owner PC online, physical two-device acceptance pending, recent team-access updates in source, ${SITE_FACTS.sourceAheadNote}), a developer running Claude Code on their own machine can execute permitted shared cards in a local checkout and send a screened Git bundle for quarantined owner review — keeping credentials and raw logs local.`,
        ],
      },
      {
        id: 'claude-limits',
        heading: 'Current adapter limits (verified in codebase)',
        body:
          'Branchloom documents adapter parity honestly so you know what works today versus what remains Codex-only:',
        bullets: [
          'Per-column reasoning effort overrides are currently supported for Codex CLI and Antigravity CLI only, not yet for Claude Code.',
          'Automated conversation-ID session resume is currently implemented for Codex CLI only; interrupted Claude Code runs remain visible in Activity and Decision Inbox for manual inspection and fresh restarts.',
          'Built-in read-only planning helpers (workflow route drafts, Ideas brainstorming, Whiteboard region explanations, wireframe drafts, and independent queue review gates) currently use a configured Codex CLI profile.',
        ],
      },
    ],
    qaHeading: 'Claude Code questions',
    qa: [
      {
        question: 'Can one teammate use Claude Code while another uses Codex CLI on the same project?',
        answer:
          'Yes (Team workspace preview). Branchloom coordinates shared cards, whiteboard drafts, Team Memory agreements, and Git worktree paths independently of which CLI each developer runs locally. Each developer uses their own installed CLI and provider login on their own machine. Local coordination requires the owner PC online and physical two-device network acceptance remains pending.',
      },
      {
        question: 'Does Claude Code work inside isolated Git worktrees on Windows?',
        answer:
          'Yes. Enable "Use isolated Git worktree" on any card or workflow step before starting Claude Code. Branchloom creates and verifies a dedicated card branch and worktree outside your main checkout and lets you review diffs and run npm tests before fast-forwarding.',
      },
      {
        question: 'Do I need Codex CLI installed just to use Claude Code with Branchloom?',
        answer:
          'No. You can plan tasks on Kanban, Table, and Whiteboard views and run Claude Code directly on cards and worktrees without installing Codex CLI. Only the optional built-in read-only AI planning/review helpers currently require a Codex CLI profile.',
      },
    ],
  },

  changelog: {
    route: '/changelog/',
    title: 'Windows Release History & Changelog — Branchloom',
    description:
      `Published Windows installer history for Branchloom from GitHub Releases (latest verified snapshot: ${SITE_FACTS.releaseTag}), with release dates, file sizes, and SHA-256 digests.`,
    breadcrumb: 'Changelog',
    heading: 'Published Windows release history',
    lead:
      'Verified snapshot of published GitHub Releases for Branchloom on Windows 11. Only published installer releases are listed here — unreleased commits on main are never shown as shipped.',
    notesLanguageDisclaimer:
      'Release notes below are pulled verbatim from official GitHub Releases (some recent GitHub release notes were published in German, others in English). Releases containing only a GitHub commit comparison link directly to GitHub without invented bullet points.',
  },

  notFound: {
    route: '/404.html',
    title: 'Page not found — Branchloom',
    description: 'The requested Branchloom page could not be found.',
    heading: 'Page not found',
    lead: 'This URL does not match a published Branchloom page. Use one of the verified destinations below.',
  },
};
