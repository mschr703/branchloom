import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { changelogCardStories } from '../../src/renderer/changelog-card-stories';
import { ChangelogReport, changelogMarkdown } from '../../src/renderer/components/ChangelogView';
import type { ProjectChangelog } from '../../src/shared/changelog';

const report: ProjectChangelog = {
  projectId: 'sample', period: 'day', since: '2026-01-03T00:00:00Z', until: '2026-01-03T12:00:00Z',
  checkedAt: '2026-01-03T12:00:00Z', scope: 'saved-worktrees', state: 'ready', head: 'a'.repeat(40),
  commits: [
    { hash: 'a'.repeat(40), committedAt: '2026-01-03T09:00:00Z', subject: 'Unlinked HEAD commit', sources: [{ kind: 'project-head' }] },
    { hash: 'b'.repeat(40), committedAt: '2026-01-03T10:00:00Z', subject: 'Card branch change', sources: [{ kind: 'card-worktree', cardId: 'card-1', cardTitle: 'Login', branch: 'cards/login' }] },
  ], moreAvailable: false, issues: [], checkedWorktrees: 1,
  integrationReceipts: [{ cardId: 'card-1', cardTitle: 'Login', integratedAt: '2026-01-03T08:00:00Z',
    integratedHead: 'c'.repeat(40), targetBranch: 'main', approvalMode: 'manual', headPresence: 'missing', review: null, test: null }], integrationTotal: 1,
  agentRuns: [{ id: 'run-1', cardId: 'card-1', cardTitle: 'Login', agentName: 'Codex', origin: 'direct',
    state: 'exited', exitCode: null, startedAt: '2026-01-03T09:00:00Z', endedAt: '2026-01-03T09:30:00Z' }], agentRunTotal: 1,
  qaObservations: [{ id: 'qa-1', cardId: 'card-1', cardTitle: 'Login', endedAt: '2026-01-03T11:00:00Z',
    status: 'failed', checkoutState: 'dirty', checkoutHead: null }], qaTotal: 1,
  reviewActivity: [{ cardId: 'card-1', cardTitle: 'Login', count: 2, lastAt: '2026-01-03T11:30:00Z' }], reviewTotal: 2,
};

describe('card-focused changelog evidence', () => {
  it('joins only sources with the same stored card ID, not arbitrary HEAD commits', () => {
    const stories = changelogCardStories(report);
    expect(stories).toHaveLength(1);
    expect(stories[0]).toMatchObject({ cardId: 'card-1', title: 'Login', lastAt: '2026-01-03T11:30:00Z',
      integration: { headPresence: 'missing' }, run: { id: 'run-1' }, qa: { id: 'qa-1' }, review: { count: 2 } });
    expect(stories[0]?.worktreeCommits.map((commit) => commit.hash)).toEqual(['b'.repeat(40)]);
    expect(changelogCardStories({ ...report, scope: 'head' })[0]?.worktreeCommits).toEqual([]);
  });

  it('shows source links and uncertainty without turning process exit, QA or comments into delivery', () => {
    const markup = renderToStaticMarkup(createElement(ChangelogReport, {
      result: report, onOpenCard: () => undefined, onOpenSession: () => undefined, onOpenQaReport: () => undefined,
    }));
    expect(markup).toContain('Arbeit nach Karte');
    expect(markup).toContain('Übernahme</strong> Nicht mehr im aktuellen Projekt-HEAD');
    expect(markup).toContain('Agent</strong> Codex: Ergebnis ungeklärt');
    expect(markup).toContain('Sitzung öffnen');
    expect(markup).toContain('Bericht öffnen');
    expect(markup).toContain('Diff-Review</strong> 2 Kommentare · keine Freigabe');
    expect(markup).toContain('Karten-Worktree</strong> 1 Commit nur dort · nicht als Übernahme belegt');
    expect(markup).toContain('<details class="changelog-evidence-details"');
    expect(changelogMarkdown(report)).toContain('## Arbeit nach Karte');
    expect(changelogMarkdown(report)).toContain('Ergebnis ungeklärt (Sitzung run-1)');
    expect(changelogMarkdown(report)).not.toContain('Unlinked HEAD commit (card-1)');
  });

  it('does not imply a card story from unlinked Git history', () => {
    const onlyGit = { ...report, integrationReceipts: [], integrationTotal: 0, agentRuns: [], agentRunTotal: 0,
      qaObservations: [], qaTotal: 0, reviewActivity: [], reviewTotal: 0,
      commits: report.commits.slice(0, 1) };
    expect(changelogCardStories(onlyGit)).toEqual([]);
    const markup = renderToStaticMarkup(createElement(ChangelogReport, { result: onlyGit }));
    expect(markup).toContain('Keine kartengebundenen Belege im Zeitraum');
    expect(markup).toContain('Git-HEAD-Commits ohne gespeicherte Kartenzuordnung');
  });

  it('uses the last observed output time for an active session instead of making every refresh new work', () => {
    const active: ProjectChangelog = { ...report, checkedAt: '2026-01-03T12:00:00Z',
      agentRuns: [{ ...report.agentRuns[0]!, state: 'running', endedAt: null, exitCode: null,
        startedAt: '2026-01-03T08:00:00Z', lastOutputAt: '2026-01-03T09:00:00Z' }],
      qaObservations: [], reviewActivity: [], commits: [], integrationReceipts: [],
      cardEvents: [{ id: 'moved-1', cardId: 'card-1', cardTitle: 'Login', kind: 'moved',
        occurredAt: '2026-01-03T10:00:00Z', fromColumnName: 'Planning', toColumnName: 'Review' }] };
    expect(changelogCardStories(active)[0]?.lastAt).toBe('2026-01-03T10:00:00Z');
  });
});
