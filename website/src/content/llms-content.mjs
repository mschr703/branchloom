import { SITE_FACTS } from './site-config.mjs';

export function buildLlmsTxt(siteUrl) {
  const origin = siteUrl ? siteUrl.replace(/\/+$/, '') : '';
  const url = (path) => (origin ? `${origin}${path}` : path);

  return `# Branchloom

> Branchloom is a Windows desktop workspace that unites AI coding agent orchestration and collaborative visual project planning. Plan tasks on a Kanban board, table, or whiteboard, run your own coding agents (Codex CLI, Claude Code, Gemini CLI, Antigravity CLI, or custom commands) in isolated Git worktrees, and review changes before they land.

Verified product baseline: ${SITE_FACTS.verifiedDate}
Latest Windows release page: ${SITE_FACTS.releasesUrl}
Verified Windows installer snapshot: ${SITE_FACTS.releaseTag} (${SITE_FACTS.releaseDate}, ${SITE_FACTS.signingStatus})
Audited source checkout: main @ ${SITE_FACTS.sourceCommitShort} (source-ahead notes ${SITE_FACTS.sourceAheadNote})
Source license: ${SITE_FACTS.licenseName} (source-available, not OSI open source; commercial use requires a separate written license)

## Core Pages

- [Product Overview](${url('/')}): Core positioning, dual pillars (agent orchestration + visual planning), real desktop demos (source checkout captures), and supported coding agents.
- [Interactive Workspace Demo](${url('/demo/')}): Browser-based interactive simulation of the Atlas sample project (Kanban/Table, Whiteboard draft promotion, simulated parallel Codex & Claude Code runs, Conflict Radar, Decision Inbox, and sample Diff Review — sample data only, no real agent execution).
- [Multi-Agent Orchestration on Windows](${url('/multi-agent-orchestration/')}): Parallel runs (1-4 agents), isolated Git worktrees per card, conflict radar, time-boxed queues, Decision Inbox, Codex session resume, diff review, and fast-forward integration queue.
- [Collaborative Planning & Team Workflows](${url('/team-collaboration/')}): Kanban and Table views on one card ID, visual architecture whiteboards, project memory, and Team workspace preview (roles, member-owned CLI runs, quarantined bundle handoff, and internal read-only iPhone TestFlight preview).
- [Codex CLI on Windows](${url('/integrations/codex/')}): OpenAI Codex CLI detection, WinGet setup, interactive & one-shot JSONL runs, column reasoning effort, verified session resume, read-only planner/reviewer gates, and Team Memory preview tools.
- [Claude Code on Windows](${url('/integrations/claude-code/')}): Anthropic Claude Code setup, interactive & one-shot runs, per-column models, isolated Git worktrees, mixed-agent team preview workflows, and verified current adapter limits.
- [Download & Quickstart](${url('/download/')}): Stable GitHub Releases link, verified Windows 11 installer snapshot (${SITE_FACTS.installerName}), SHA-256 checksum, signing notice, update behavior, and build-from-source instructions.
- [Documentation & Product Facts](${url('/docs/')}): Canonical product facts table, links to repository documentation, local-first storage and privacy boundaries, and technical FAQ.
- [Compare Alternatives](${url('/compare/')}): Criteria-based comparison of Branchloom with Kangentic, Vibe Kanban, and Conductor across platform, license, agent support, worktrees, and team planning.
- [Release Changelog](${url('/changelog/')}): Verified history of published Windows installer releases from GitHub Releases (latest snapshot ${SITE_FACTS.releaseTag}), file sizes, and SHA-256 digests; unreleased main commits are never marked as shipped.

## Key Repository Documentation

- [GitHub Repository](${SITE_FACTS.repoUrl})
- [Latest Windows Releases](${SITE_FACTS.releasesUrl})
- [Verified Release Notes (${SITE_FACTS.releaseTag})](${SITE_FACTS.releaseNotesUrl})
- [Isolated Git Worktrees](${SITE_FACTS.docsBaseUrl}/WORKTREES.md)
- [Parallel Runs & Dependencies](${SITE_FACTS.docsBaseUrl}/PARALLEL_RUNS.md)
- [Architecture Whiteboard](${SITE_FACTS.docsBaseUrl}/WHITEBOARD.md)
- [Team Synchronization & Local Preview](${SITE_FACTS.docsBaseUrl}/TEAM_LOCAL_PREVIEW.md)
- [Member Result Handoff](${SITE_FACTS.docsBaseUrl}/TEAM_MEMBER_HANDOFF.md)
- [Diff Review](${SITE_FACTS.docsBaseUrl}/DIFF_REVIEW.md)
- [Project Memory](${SITE_FACTS.docsBaseUrl}/MEMORY.md)
- [To-Do Queue](${SITE_FACTS.docsBaseUrl}/QUEUE.md)
- [Commercial Licensing](${SITE_FACTS.commercialLicenseDocUrl})

## Key Facts & Boundaries

- Platform: Windows 11 desktop application (Electron, TypeScript, React, local SQLite). An iPhone companion exists as an internal read-only TestFlight preview (cannot run agents or edit cards; physical-device acceptance pending).
- Bring your own agents: Branchloom is not an AI model provider. Users install and authenticate their own CLI tools separately; provider pricing and limits stay with each provider.
- Planning without AI: Kanban, Table, Whiteboard, Ideas, Calendar, and Memory work without any AI account.
- Local-first & review-first: Local project metadata lives in SQLite outside your Git repo. Agents run with the local CLI permissions on the executing device. Branchloom never pushes to GitHub automatically.
- Source & Preview boundaries: Current installer signing status is "${SITE_FACTS.signingStatus}". Desktop recordings, 5-language App UI localization, and recent unified team access / shared-board refinements reflect the audited source checkout (${SITE_FACTS.sourceAheadNote}). Team workspaces (local coordinator + quarantined bundle handoff) and Antigravity CLI remain in preview; physical two-device team acceptance and macOS/Linux desktop builds remain open.
`;
}
