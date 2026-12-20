import { readFileSync } from 'node:fs';

const RELEASE = JSON.parse(readFileSync(new URL('./release.json', import.meta.url), 'utf8'));

const SIGNING_STATE = RELEASE.signingState || 'unverified';
const IS_AT_SOURCE_BASELINE = RELEASE.tag === RELEASE.sourceAheadBaselineTag;

const SIGNING_DOWNLOAD_NOTES = {
  unsigned: `Verified release snapshot (${RELEASE.tag}, checked ${RELEASE.verifiedAt}). Unsigned community build: Windows SmartScreen may show an unrecognized publisher warning on first launch. Verify the SHA-256 checksum below or check GitHub Releases for newer builds.`,
  signed: `Verified release snapshot (${RELEASE.tag}, checked ${RELEASE.verifiedAt}). Code-signed Windows build. Verify the SHA-256 checksum below or check GitHub Releases for newer builds.`,
  unverified: `Release snapshot (${RELEASE.tag}, checked ${RELEASE.verifiedAt}). Authenticode signing status has not yet been manually verified for this release — check the GitHub release notes and verify the SHA-256 checksum below before installing.`,
};

const DOWNLOAD_META_SIGNING_PHRASES = {
  unsigned: 'review unsigned installer notes',
  signed: 'verify code-signing details',
  unverified: 'check installer signing notes',
};

const FOOTER_SIGNING_LABEL =
  SIGNING_STATE === 'unsigned'
    ? 'unsigned'
    : SIGNING_STATE === 'signed'
      ? 'signed'
      : 'signing unverified';

const SOURCE_AHEAD_NOTE = IS_AT_SOURCE_BASELINE
  ? `ahead of installer ${RELEASE.sourceAheadBaselineTag}`
  : `audited at main @ ${RELEASE.sourceAuditCommit} — check ${RELEASE.tag} release notes`;

export const SITE_FACTS = {
  name: 'Branchloom',
  tagline: 'Plan together. Build with your agents.',
  shortDescription:
    'Branchloom brings AI coding agent orchestration and visual project planning together in one Windows workspace. Plan tasks, coordinate your own coding agents, and review parallel changes with your team.',
  repoUrl: 'https://github.com/mschr703/branchloom',
  issuesUrl: 'https://github.com/mschr703/branchloom/issues',
  releasesUrl: RELEASE.latestReleaseUrl,
  releaseNotesUrl: RELEASE.releaseNotesUrl,
  releaseTag: RELEASE.tag,
  releaseVersion: RELEASE.version,
  releaseDate: RELEASE.publishedAt,
  installerName: RELEASE.installerName,
  installerUrl: RELEASE.installerUrl,
  installerSizeBytes: RELEASE.installerSizeBytes,
  installerSizeLabel: RELEASE.installerSizeLabel,
  installerSha256: RELEASE.installerSha256,
  signingState: SIGNING_STATE,
  signingStatus: RELEASE.signingStatus,
  signingDownloadNote: SIGNING_DOWNLOAD_NOTES[SIGNING_STATE] || SIGNING_DOWNLOAD_NOTES.unverified,
  downloadMetaSigningPhrase:
    DOWNLOAD_META_SIGNING_PHRASES[SIGNING_STATE] || DOWNLOAD_META_SIGNING_PHRASES.unverified,
  footerSigningLabel: FOOTER_SIGNING_LABEL,
  sourceAuditCommit: RELEASE.sourceAuditCommit,
  sourceAheadBaselineTag: RELEASE.sourceAheadBaselineTag,
  sourceAheadNote: SOURCE_AHEAD_NOTE,
  licenseName: 'PolyForm Noncommercial License 1.0.0',
  licenseUrl: 'https://github.com/mschr703/branchloom/blob/main/LICENSE',
  commercialLicenseDocUrl:
    'https://github.com/mschr703/branchloom/blob/main/docs/COMMERCIAL_LICENSING.md',
  docsBaseUrl: 'https://github.com/mschr703/branchloom/blob/main/docs',
  verifiedDate: RELEASE.verifiedAt,
  sourceCommitShort: RELEASE.sourceAuditCommit,
  osRequirement: 'Windows 11 (64-bit desktop app)',
  sourceBuildRequirement: 'Windows 11, Node.js 24, Git (Visual Studio C++ Build Tools for native rebuilds)',
  ogImagePath: '/assets/og-image.png',
  ogImageWidth: 1200,
  ogImageHeight: 630,
};

export const NAV_LINKS = [
  { href: '/demo/', label: 'Demo' },
  { href: '/multi-agent-orchestration/', label: 'Orchestration' },
  { href: '/team-collaboration/', label: 'Planning & Teams' },
  { href: '/docs/', label: 'Docs' },
  { href: '/compare/', label: 'Compare' },
];

export const FOOTER_COLUMNS = [
  {
    heading: 'Product',
    links: [
      { href: '/', label: 'Overview' },
      { href: '/demo/', label: 'Interactive Demo' },
      { href: '/multi-agent-orchestration/', label: 'Multi-Agent Orchestration' },
      { href: '/team-collaboration/', label: 'Planning & Team Workflows' },
      { href: '/download/', label: 'Download for Windows', track: 'download_page_click' },
      { href: '/compare/', label: 'Compare Alternatives' },
    ],
  },
  {
    heading: 'Documentation',
    links: [
      { href: '/docs/', label: 'Docs & Product Facts' },
      { href: `${SITE_FACTS.docsBaseUrl}/WORKTREES.md`, label: 'Git Worktrees Guide', external: true },
      { href: `${SITE_FACTS.docsBaseUrl}/PARALLEL_RUNS.md`, label: 'Parallel Runs', external: true },
      { href: `${SITE_FACTS.docsBaseUrl}/WHITEBOARD.md`, label: 'Architecture Whiteboard', external: true },
      { href: `${SITE_FACTS.docsBaseUrl}/TEAM_LOCAL_PREVIEW.md`, label: 'Team Workspace Preview', external: true },
      { href: '/integrations/codex/', label: 'Codex CLI Guide' },
      { href: '/integrations/claude-code/', label: 'Claude Code Guide' },
    ],
  },
  {
    heading: 'Project',
    links: [
      { href: '/changelog/', label: 'Release Changelog' },
      { href: SITE_FACTS.repoUrl, label: 'GitHub Repository', external: true, track: 'github_repository_click' },
      { href: SITE_FACTS.releasesUrl, label: 'Latest GitHub Releases', external: true, track: 'github_release_click' },
      { href: SITE_FACTS.licenseUrl, label: 'PolyForm Noncommercial 1.0.0', external: true },
      { href: SITE_FACTS.commercialLicenseDocUrl, label: 'Commercial Licensing', external: true },
      { href: SITE_FACTS.issuesUrl, label: 'Issues & Feedback', external: true },
    ],
  },
];

export const SUPPORTED_AGENTS = [
  {
    name: 'Codex CLI',
    command: 'codex',
    guideHref: '/integrations/codex/',
    guideLabel: 'Codex workflow guide',
    shortSummary: 'Interactive PTY, one-shot JSONL, session resume, read-only planner & reviewer',
    shortNote: 'Deepest integration (uses your OpenAI account; Team Memory tools in preview).',
    modes: 'Interactive PTY, one-shot JSONL, session resume, read-only planner and independent reviewer',
    installAndAuth: 'Auto-detected on Windows; optional WinGet install (OpenAI.Codex) and login status check. Uses your own OpenAI account.',
    limits: 'Deepest built-in workflow integration, including team_read/team_post coordination tools (Team Memory preview).',
  },
  {
    name: 'Claude Code',
    command: 'claude',
    guideHref: '/integrations/claude-code/',
    guideLabel: 'Claude Code guide',
    shortSummary: 'Interactive PTY and one-shot (-p) runs with per-column model selection',
    shortNote: 'Uses your Anthropic account; column effort and session resume not yet built.',
    modes: 'Interactive PTY and one-shot (-p) runs with per-column model selection',
    installAndAuth: 'Auto-detected on Windows; optional WinGet install (Anthropic.ClaudeCode) and auth status check. Uses your own Anthropic account.',
    limits: 'Column reasoning effort and automated session resume are not yet built for this adapter.',
  },
  {
    name: 'Gemini CLI',
    command: 'gemini',
    shortSummary: 'Interactive PTY and one-shot (-p) runs with model override (-m)',
    shortNote: 'Detected via PATH; no column effort or session resume yet.',
    modes: 'Interactive PTY and one-shot (-p) runs with model override (-m)',
    installAndAuth: 'Auto-detected via PATH; install and sign in separately using Google documentation.',
    limits: 'Column effort and session resume are not yet implemented; Google is transitioning Gemini CLI toward Antigravity.',
  },
  {
    name: 'Antigravity CLI',
    command: 'agy',
    shortSummary: 'Interactive and headless workflow steps with model and effort flags (Preview)',
    shortNote: 'Preview adapter: visible UI model run after PTY fix remains pending.',
    modes: 'Interactive (agy -i) and headless workflow steps (agy -p) with model, effort and named agent flags (Preview adapter)',
    installAndAuth: 'Auto-detected via PATH or %LOCALAPPDATA%\\agy\\bin\\agy.exe; sign in separately in your terminal.',
    limits: 'Preview: visible UI model run after the PTY marker fix remains pending (see docs/ANTIGRAVITY_CLI.md). No conversation-ID resume yet; blocks --dangerously-skip-permissions in unattended workflows.',
  },
  {
    name: 'Custom CLI commands',
    command: 'custom',
    shortSummary: 'Interactive PTY or one-shot runs via {prompt} placeholder',
    shortNote: 'You manage CLI flags, authentication, and output.',
    modes: 'Interactive PTY or one-shot runs using a {prompt} argument placeholder',
    installAndAuth: 'Executable path resolved without auto-executing unknown binaries during diagnostics.',
    limits: 'You manage CLI flags, authentication and output; custom commands are not full built-in adapters.',
  },
];
