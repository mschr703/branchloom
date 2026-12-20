import { SITE_FACTS } from './site-config.mjs';

/**
 * Explicit positive allowlist of public documentation topics for /docs/ and offline export.
 * Grounded strictly in verified public repository docs (README, RELEASE.md, AGENT_DIAGNOSTICS.md,
 * G02_DIVERGENT_INTEGRATION.md, VOICE.md, WORKTREES.md, WHITEBOARD.md, TEAM_LOCAL_PREVIEW.md).
 */
export const DOCS_HUB_EN = {
  searchUi: {
    heading: 'Search documentation',
    placeholder: 'Search guides, CLI setup, worktrees, troubleshooting…',
    shortcutHint: 'Press / to search, ↑/↓ to select, Enter to open, Esc to clear',
    clearBtn: 'Clear',
    resultsCount: '{count} matching sections',
    noResults: 'No matching sections for "{query}". Try one of these verified topics:',
    suggestions: ['worktree', 'codex', 'smartscreen', 'divergent', 'voice', 'license'],
    offlineCtaLabel: 'Download offline docs (single HTML)',
    offlineCtaNote: 'Self-contained HTML copy for local file:// viewing without internet.',
    tocHeading: 'On this page',
  },
  topicGroups: [
    {
      id: 'getting-started',
      category: 'Getting Started',
      heading: 'Getting started on Windows 11',
      summary:
        'Install Branchloom or run from source, plan tasks without an AI account, and connect your own coding agent CLI when ready.',
      canonicalHref: '/download/',
      canonicalLabel: 'Download installer & source commands',
      steps: [
        {
          title: '1. Verify and install the Windows package',
          body: `Download ${SITE_FACTS.installerName} (or the latest release from GitHub Releases), verify the SHA-256 checksum on the Download page, and run the per-user installer (no administrator elevation required).`,
        },
        {
          title: '2. Open a local folder or Git repository',
          body: 'Point Branchloom at any local folder for Kanban, Table, Whiteboard, Ideas, and Project Memory. To use isolated parallel Git worktrees, open a Git repository with at least one initial commit.',
        },
        {
          title: '3. Plan visually or try the interactive Atlas demo',
          body: 'Create tasks on the Board, switch to Table view on the exact same card ID, or sketch flows on the Whiteboard. Draft boxes never start agents automatically.',
        },
        {
          title: '4. Connect your own CLI and review before merging',
          body: 'Install and sign in to Codex CLI, Claude Code, Gemini CLI, Antigravity CLI (preview), or a custom command separately. Run tasks in isolated worktrees, check Conflict Radar, inspect diffs, and confirm local fast-forward merges.',
        },
      ],
    },
    {
      id: 'coding-agent-clis',
      category: 'Coding Agent CLIs',
      heading: 'Bring-your-own coding agent CLIs',
      summary:
        'Branchloom launches installed Windows CLI tools directly with argument lists (no shell string injection). Provider credentials, subscriptions, and usage limits remain with each provider.',
      links: [
        {
          href: '/integrations/codex/',
          label: 'Codex CLI guide (canonical)',
          note: 'WinGet install, codex login status, interactive PTY, one-shot JSONL, column effort, verified session resume, and read-only planner/reviewer.',
        },
        {
          href: '/integrations/claude-code/',
          label: 'Claude Code guide (canonical)',
          note: 'WinGet install, claude auth status, interactive PTY, one-shot (-p), per-column model selection, and current adapter boundaries.',
        },
        {
          href: `${SITE_FACTS.docsBaseUrl}/AGENT_DIAGNOSTICS.md`,
          label: 'Agent diagnostics & Gemini / Antigravity notes (GitHub)',
          external: true,
          note: 'Windows PATH / WinGet detection, Antigravity CLI preview limits, and custom {prompt} commands.',
        },
      ],
    },
    {
      id: 'visual-planning',
      category: 'Visual Planning & Teams',
      heading: 'Visual planning, Project Memory & Team preview',
      summary:
        'Keep project planning, architecture sketches, and team coordination connected to the codebase — usable solo without any AI account or in preview team workspaces.',
      links: [
        {
          href: '/team-collaboration/',
          label: 'Visual Planning & Team Workflows (canonical)',
          note: 'Kanban + Table shared card ID, Whiteboard draft boundary, Ideas/Trello import, roles, member-owned CLI runs, and quarantined bundle handoff.',
        },
        {
          href: '/demo/',
          label: 'Interactive Atlas browser simulation',
          note: 'Try Kanban/Table switching, Whiteboard promotion, simulated parallel runs, Decision Inbox, and sample Diff Review in your browser.',
        },
        {
          href: `${SITE_FACTS.docsBaseUrl}/MEMORY.md`,
          label: 'Project Memory & Team Memory (GitHub)',
          external: true,
          note: 'Wiki-linked local SQLite notes, Git commit provenance checks, and local FTS5 search outside your repository.',
        },
      ],
    },
    {
      id: 'worktrees-review',
      category: 'Git Worktrees & Review',
      heading: 'Isolated Git worktrees, parallel runs & diff review',
      summary:
        'Coordinate 1 to 4 concurrent agent runs per project without letting parallel edits overwrite one working tree, then verify changes before local fast-forward integration.',
      links: [
        {
          href: '/multi-agent-orchestration/',
          label: 'Multi-Agent Orchestration guide (canonical)',
          note: 'Per-card Git worktrees, Conflict Radar, time-boxed To-Do queues, Decision Inbox, bounded diff comments, and local git merge --ff-only.',
        },
        {
          href: `${SITE_FACTS.docsBaseUrl}/WORKTREES.md`,
          label: 'Git Worktrees reference (GitHub)',
          external: true,
          note: 'Worktree lifecycle, reuse safety checks, cleanup inspection, and explicit OS-permission boundaries.',
        },
        {
          href: `${SITE_FACTS.docsBaseUrl}/INTEGRATION_QUEUE.md`,
          label: 'Diff Review & Integration Queue (GitHub)',
          external: true,
          note: 'Isolated npm test checkouts, divergent branch handling, and why Branchloom never auto-pushes to GitHub.',
        },
      ],
    },
  ],
  troubleshooting: {
    id: 'troubleshooting',
    heading: 'Troubleshooting verified issues',
    intro:
      'Concrete fixes grounded directly in the Branchloom Windows repository documentation. Each entry lists symptom, cause, fix, and verification step.',
    items: [
      {
        id: 'ts-cli-detection',
        title: 'Agent CLI not detected, WinGet shim mismatch, or login check times out',
        sourceRef: 'docs/AGENT_DIAGNOSTICS.md',
        symptom:
          'Codex CLI, Claude Code, Gemini CLI, or Antigravity CLI shows as Not found or Not authenticated in the Agents view, or Check login times out after 12 seconds.',
        cause:
          'The CLI binary is missing from the current Windows PATH, an unsupported custom wrapper batch file was configured, or you have not completed provider sign-in in your terminal yet. Branchloom only resolves official WinGet shims narrowly and enforces a 12-second login-check timeout without running model prompts.',
        fix:
          'Install the CLI via the official provider method (or the explicit WinGet prompt in Branchloom for OpenAI.Codex / Anthropic.ClaudeCode), restart Branchloom so it reads the updated Windows PATH, and sign in directly in PowerShell (for example codex login or claude auth login).',
        verification:
          'Run codex --version or claude --version in a fresh PowerShell window, then click Check login in Branchloom Agents and confirm exit status succeeds with a detected binary path.',
      },
      {
        id: 'ts-divergent-branch',
        title: 'Local integration stops because the target branch diverged',
        sourceRef: 'docs/G02_DIVERGENT_INTEGRATION.md',
        symptom:
          'The Integration Queue refuses to merge a reviewed card commit and reports a divergent target branch instead of completing git merge --ff-only.',
        cause:
          'New commits landed on your target branch (such as main) after the card worktree branched off. By design, Branchloom never runs a destructive reset or forced merge when history has diverged.',
        fix:
          'Use Branchloom’s dedicated Integration Worktree action from the card or Integration Queue to rebase or merge the card branch cleanly in an isolated checkout, resolve any Git conflict manually, and re-run your project test script.',
        verification:
          'Confirm git status is clean, your test command passes on the updated commit, and git merge --ff-only succeeds locally with the expected commit SHA in git log -1.',
      },
      {
        id: 'ts-smartscreen-checksum',
        title: 'Windows SmartScreen warning or installer checksum question',
        sourceRef: 'docs/RELEASE.md',
        symptom:
          'Windows Defender SmartScreen displays an unrecognized publisher prompt when launching the downloaded Branchloom Setup executable.',
        cause:
          `Unsigned community installers (including ${SITE_FACTS.sourceAheadBaselineTag}) do not carry a paid Authenticode certificate, so Windows warns before first execution. Always verify the downloaded file before bypassing a prompt.`,
        fix:
          'Compare the downloaded file’s SHA-256 hash against the verified value published on GitHub Releases and the Download page using PowerShell Get-FileHash -Algorithm SHA256 <file>. If hashes do not match, delete the file and re-download from the official GitHub Releases page or build directly from source.',
        verification:
          'Confirm the 64-character lowercase SHA-256 output from Get-FileHash matches the exact installer asset digest on GitHub Releases byte for byte.',
      },
      {
        id: 'ts-voice-python',
        title: 'Optional local voice input is unavailable or setup-voice.ps1 fails',
        sourceRef: 'docs/VOICE.md',
        symptom:
          'The local microphone dictation action is disabled or reports missing Python / Faster-Whisper runtime.',
        cause:
          'Local voice transcription is an optional CPU add-on that does not ship bundled inside the base desktop installer. It requires a one-time local Python 3.13 virtual environment (.venv) and model download.',
        fix:
          'Install Python 3.13 on Windows and run the repository’s one-time scripts/setup-voice.ps1 script to prepare the local Faster-Whisper environment. No audio is sent to cloud transcription services once configured.',
        verification:
          'Check that the .venv runtime exists cleanly without setup errors and test a short local recording in Branchloom to confirm text populates in the input field.',
      },
    ],
  },
};

// Search links and rendered IDs must agree across scripts and languages.
export const factAnchor = (index) => `fact-${index + 1}`;
export const faqAnchor = (index) => `faq-${index + 1}`;

/** Builds the flat JSON search index for a language's /docs/ page. */
export function buildDocsSearchIndex({
  docsHub = DOCS_HUB_EN,
  docsPage,
  ui = {},
  basePrefix = '',
}) {
  const prefix = (route) => (basePrefix ? `${basePrefix}${route}` : route);
  const items = [];

  for (const group of docsHub.topicGroups) {
    const stepText = (group.steps || []).map((s) => `${s.title} ${s.body}`).join(' ');
    const linkText = (group.links || []).map((l) => `${l.label} ${l.note}`).join(' ');
    items.push({
      id: group.id,
      title: group.heading,
      category: group.category,
      href: `${prefix('/docs/')}#${group.id}`,
      snippet: group.summary,
      keywords: `${group.heading} ${group.summary} ${stepText} ${linkText}`.trim(),
    });
  }

  for (const ts of docsHub.troubleshooting.items) {
    items.push({
      id: ts.id,
      title: ts.title,
      category: docsHub.troubleshooting.heading,
      href: `${prefix('/docs/')}#${ts.id}`,
      snippet: ts.symptom,
      keywords: `${ts.title} ${ts.symptom} ${ts.cause} ${ts.fix} ${ts.verification} ${ts.sourceRef}`,
    });
  }

  for (const [i, fact] of docsPage.productFacts.entries()) {
    items.push({
      id: factAnchor(i),
      title: fact.label,
      category: ui.canonicalFactsHeading || 'Product Facts',
      href: `${prefix('/docs/')}#${factAnchor(i)}`,
      snippet: fact.value,
      keywords: `${fact.label} ${fact.value}`,
    });
  }

  for (const group of docsPage.guideGroups) {
    for (const link of group.links) {
      items.push({
        id: `guide-${new URL(link.href).pathname.split('/').pop().replace(/\.md$/i, '').toLowerCase()}`,
        title: link.label,
        category: group.heading,
        href: link.href,
        external: true,
        snippet: link.note,
        keywords: `${group.heading} ${link.label} ${link.note}`,
      });
    }
  }

  for (let i = 0; i < docsPage.faq.length; i += 1) {
    const qa = docsPage.faq[i];
    items.push({
      id: faqAnchor(i),
      title: qa.question,
      category: ui.faqHeading || 'FAQ',
      href: `${prefix('/docs/')}#${faqAnchor(i)}`,
      snippet: qa.answer,
      keywords: `${qa.question} ${qa.answer}`,
    });
  }

  return items;
}
