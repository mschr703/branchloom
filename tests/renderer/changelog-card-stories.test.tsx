// @vitest-environment jsdom
import { createElement } from 'react';
import { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { changelogCardStories } from '../../src/renderer/changelog-card-stories';
import { AgentIdentityProvider } from '../../src/renderer/components/AgentIdentity';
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
    expect(markup).toContain('Ergebnisse nach Karte');
    expect(markup).toContain('Übernahmebeleg: Nicht mehr im aktuellen Projekt-HEAD');
    const story = new DOMParser().parseFromString(markup, 'text/html').querySelector('.changelog-story-evidence');
    expect(story?.textContent).toContain('Agent Codex: Ergebnis ungeklärt');
    expect(story?.querySelector('.agent-identity')?.getAttribute('data-kind')).toBe('unknown');
    expect(markup).toContain('Sitzung öffnen');
    expect(markup).toContain('Bericht öffnen');
    expect(markup).toContain('Diff-Review</strong> 2 Kommentare · keine Freigabe');
    expect(markup).toContain('Karten-Worktree</strong> 1 Commit nur dort · nicht als Übernahme belegt');
    expect(markup).toContain('<details class="changelog-evidence-details"');
    expect(changelogMarkdown(report)).toContain('## Arbeit nach Karte');
    expect(changelogMarkdown(report)).toContain('Ergebnis ungeklärt (Sitzung run-1)');
    expect(changelogMarkdown(report)).not.toContain('Unlinked HEAD commit (card-1)');
  });

  it('keeps duplicate historical names separate by agent ID after the profiles were renamed', () => {
    const run = report.agentRuns[0]!;
    const result: ProjectChangelog = { ...report, agentRuns: [
      { ...run, agentId: 'one', agentName: 'Historical' },
      { ...run, id: 'run-2', agentId: 'two', agentName: 'Historical' },
    ], agentRunTotal: 2 };
    const markup = renderToStaticMarkup(<AgentIdentityProvider agents={[
      { id: 'one', name: 'New name', kind: 'gemini', role: 'research', command: 'sample', args: [], model: null, enabled: true },
      { id: 'two', name: 'Other name', kind: 'claude', role: 'design', command: 'sample', args: [], model: null, enabled: true },
    ]}><ChangelogReport result={result} /></AgentIdentityProvider>);
    const history = new DOMParser().parseFromString(markup, 'text/html');
    for (const selector of ['.cl-person', '.changelog-event-run', '.changelog-runs li']) {
      const identities = [...history.querySelectorAll<HTMLElement>(selector + ' .agent-identity')];
      expect(identities.map((identity) => identity.textContent)).toEqual(['Historical', 'Historical']);
      expect(identities.map((identity) => [identity.dataset.kind, identity.dataset.role])).toEqual(
        expect.arrayContaining([['gemini', 'research'], ['claude', 'design']]),
      );
    }
    expect(history.body.textContent).not.toContain('New name');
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

  it('keeps every loaded card visible in the project overview without inferring completion from a run', () => {
    const runs = Array.from({ length: 10 }, (_, index) => ({ ...report.agentRuns[0]!, id: `run-${index}`,
      cardId: `card-${index}`, cardTitle: `Aufgabe ${index}`, exitCode: 0 }));
    const multi: ProjectChangelog = { ...report, commits: [], integrationReceipts: [], integrationTotal: 0,
      qaObservations: [], qaTotal: 0, reviewActivity: [], reviewTotal: 0, agentRuns: runs, agentRunTotal: runs.length };
    const markup = renderToStaticMarkup(createElement(ChangelogReport, { result: multi }));
    const cardSection = markup.match(/<section id="project-results" class="changelog-card-stories"[\s\S]*?<\/section>/)?.[0] ?? '';
    expect(cardSection).toContain('Aufgabe 0');
    expect(cardSection).toContain('Aufgabe 9');
    expect(cardSection).toContain('Keine Kartenübernahme im gewählten Zeitraum belegt');
    expect(cardSection).not.toContain('als abgeschlossen markiert');
    expect(cardSection).not.toContain('höchstens acht Karten');
    expect(changelogMarkdown(multi)).toContain('Aufgabe 9');
    expect(markup.indexOf('Ergebnisse nach Karte')).toBeLessThan(markup.indexOf('Zeitlicher Projektüberblick'));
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

  it('groups multiple real runs and verified worktree commits under their card without assigning HEAD commits to it', () => {
    const multi: ProjectChangelog = { ...report, agentRuns: [...report.agentRuns,
      { id: 'run-2', cardId: 'card-1', cardTitle: 'Login', agentName: 'Claude', origin: 'workflow',
        state: 'failed', exitCode: 1, startedAt: '2026-01-03T07:00:00Z', endedAt: '2026-01-03T07:30:00Z' },
      { id: 'run-other', cardId: 'card-2', cardTitle: 'Search', agentName: 'Codex', origin: 'direct',
        state: 'exited', exitCode: 0, startedAt: '2026-01-03T06:00:00Z', endedAt: '2026-01-03T06:30:00Z' },
    ], agentRunTotal: 3 };
    const story = changelogCardStories(multi).find((item) => item.cardId === 'card-1');
    expect(story?.runs.map((run) => run.id)).toEqual(['run-1', 'run-2']);
    expect(story?.worktreeCommits.map((commit) => commit.hash)).toEqual(['b'.repeat(40)]);
    const markup = renderToStaticMarkup(createElement(ChangelogReport, { result: multi, onOpenSession: () => undefined }));
    const cardSection = markup.match(/<section id="project-results" class="changelog-card-stories"[\s\S]*?<\/section>/)?.[0] ?? '';
    expect(cardSection).toContain('2 geladene Agentenläufe · 1 Karten-Worktree-Commit ansehen');
    expect(new DOMParser().parseFromString(cardSection, 'text/html').body.textContent).toContain('Claude · fehlgeschlagen (Exit 1)');
    expect(cardSection).toContain('Card branch change');
    expect(cardSection).toContain('Nur im geprüften Karten-Worktree');
    expect(cardSection).not.toContain('Unlinked HEAD commit');
  });

  it('opens the exact saved session and commit from a card disclosure', async () => {
    const multi: ProjectChangelog = { ...report, agentRuns: [...report.agentRuns,
      { id: 'run-2', cardId: 'card-1', cardTitle: 'Login', agentName: 'Claude', origin: 'workflow',
        state: 'exited', exitCode: 0, startedAt: '2026-01-03T07:00:00Z', endedAt: '2026-01-03T07:30:00Z' }], agentRunTotal: 2 };
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const openSession = vi.fn();
    const scrollIntoView = vi.fn();
    HTMLElement.prototype.scrollIntoView = scrollIntoView;
    try {
      await act(async () => { root.render(createElement(ChangelogReport, { result: multi, onOpenSession: openSession })); });
      const card = host.querySelector('.changelog-card-stories > ol > li')!;
      const disclosure = card.querySelector<HTMLDetailsElement>('.changelog-story-details')!;
      expect(disclosure.open).toBe(false);
      await act(async () => { disclosure.querySelector('summary')!.click(); });
      expect(disclosure.open).toBe(true);
      const sessionLink = [...disclosure.querySelectorAll<HTMLButtonElement>('.changelog-story-detail-group button')]
        .find((button) => button.textContent?.includes('Sitzung öffnen'))!;
      await act(async () => { sessionLink.click(); });
      expect(openSession).toHaveBeenCalledWith('run-1');
      const commitLink = [...disclosure.querySelectorAll<HTMLButtonElement>('.changelog-story-detail-group button')]
        .find((button) => button.textContent?.includes('Git-Details öffnen'))!;
      await act(async () => { commitLink.click(); });
      expect(host.querySelector<HTMLDetailsElement>('.changelog-detail')?.open).toBe(true);
      expect(scrollIntoView).toHaveBeenCalledOnce();
    } finally { await act(async () => { root.unmount(); }); host.remove(); }
  });
});
