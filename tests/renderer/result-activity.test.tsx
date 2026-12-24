// @vitest-environment jsdom
import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { agentRunReports } from '../../src/renderer/agent-run-reports';
import { ResultActivity } from '../../src/renderer/components/ResultActivity';
import { teamAgentEvents, teamAgentItems } from '../../src/renderer/team-agent-events';
import type { AgentFeed } from '../../src/renderer/use-agent-feed';
import type { AgentQuestion } from '../../src/shared/agent-questions';
import type { SessionRunEvidence } from '../../src/shared/session-evidence';
import type { ProjectSnapshot } from '../../src/shared/types';

type Props = ComponentProps<typeof ResultActivity>;
const projectId = 'project';
const at = (seconds: number) => new Date(Date.parse('2026-03-16T08:30:00Z') + seconds * 1000).toISOString();
const cards = ['import-1', 'import-2', 'export'].map(id => ({ id, projectId, title: 'Card ' + id, archivedAt: null }));
const sessions = cards.map(({ id }, index) => ({ id, projectId, cardId: id, agentId: 'cli', state: index === 2 ? 'exited' : 'running',
  startedAt: at(-60 + index), endedAt: index === 2 ? at(-5) : null, exitCode: index === 2 ? 0 : null, output: 'PRIVATE LOG' }));
const snapshot = { project: { id: projectId }, cards, sessions, agents: [{ id: 'cli', name: 'Local agent', kind: 'claude' }] } as ProjectSnapshot;
const evidence: SessionRunEvidence[] = [
  { projectId, sessionId: 'import-2', cardId: 'import-2', launch: null, linkedQa: [],
    recentEvents: [{ at: at(-1), kind: 'file-change', result: 'completed', fileCount: 1 }] },
  { projectId, sessionId: 'export', cardId: 'export', linkedQa: [], finalMessage: 'Saved **file**.\n[JARVIS_STEP_DONE]',
    launch: { sessionId: 'export', agentKind: 'codex', mode: 'one-shot', agentName: 'At launch' } as SessionRunEvidence['launch'] },
];
const questions = [{ id: 'q', projectId, cardId: 'import-1', sessionId: 'import-1', receivable: true, delivery: 'open',
  answerId: null, sessionState: 'running', cardRevision: 1, currentRevision: 1, askedAt: at(-30), question: 'Use UTC?' }] as AgentQuestion[];
const items = agentRunReports(snapshot, 'en', evidence, questions);
const feed: AgentFeed = { items, evidence, fresh: new Set(), since: '', unread: 0, loading: false, unavailable: false, partial: false };

function mount() {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse(at(0)));
  const el = document.createElement('div');
  const root = createRoot(el);
  onTestFinished(() => { act(() => root.unmount()); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
  const actions = { onOpenCard: vi.fn(), onWork: vi.fn(), onQuestion: vi.fn(), onCheck: vi.fn() };
  const render = (overrides: Partial<Props> = {}) => act(() => {
    root.render(<ResultActivity {...{ projectId, snapshot, items, feed }} language="en" {...actions} {...overrides} />);
  });
  const click = (label: string) => act(() => {
    [...el.querySelectorAll('button')].find(button => button.textContent?.includes(label))!.click();
  });
  return { el, render, click, ...actions };
}

it('puts questions first, spins only while working and expands finished runs with their recorded providers', () => {
  const ui = mount();
  ui.render();
  const rows = ui.el.querySelectorAll('tbody tr');
  expect(rows).toHaveLength(2);
  expect(rows[0]?.textContent).toContain('Open question');
  expect(rows[0]?.textContent).toContain('#import-1');
  expect(rows[0]?.querySelector('.result-agent-working')).toBeNull();
  expect(rows[1]?.querySelector('.result-agent-working')).toBeTruthy();
  expect(rows[1]?.textContent).toContain('File change reported');
  expect(rows[1]?.querySelector('time')?.dateTime).toBe(at(-1));
  expect(ui.el.textContent).not.toMatch(/PRIVATE LOG|Saved file|Use UTC|At launch/);
  ui.click('Local agent');
  expect(ui.onOpenCard).toHaveBeenCalledWith('import-1');
  ui.click('Completed');
  expect(ui.el.textContent).toContain('At launchCodex');
  expect(ui.el.textContent).toContain('Saved file.');
  ui.click('Completed');
  expect(ui.el.textContent).not.toContain('At launch');
});

it('shows only projected answers, supports real question and follow-up targets, and keeps history newest first', () => {
  const ui = mount();
  ui.render();
  ui.click('History');
  const entries = ui.el.querySelectorAll('article');
  expect(entries[0]?.textContent).toContain('File change reported');
  expect(entries[1]?.querySelector('.model-answer-text strong')?.textContent).toBe('file');
  expect(entries[2]?.textContent).toContain('Use UTC?');
  expect(ui.el.textContent).not.toMatch(/PRIVATE LOG|JARVIS_STEP_DONE/);
  ui.click('Answer question');
  expect(ui.onQuestion).toHaveBeenCalledWith('q');
  act(() => { entries[1]!.querySelector<HTMLButtonElement>('.result-agent-actions button')!.click(); });
  expect(ui.onWork).toHaveBeenCalledWith(items.find(item => item.sessionId === 'export'), 'why');
  ui.click('Table');
  expect(ui.el.querySelector('.result-agent-finished')?.getAttribute('aria-expanded')).toBe('false');
});

it('guards team scope, never projects local answers there and distinguishes transitions from a live heartbeat', () => {
  const ui = mount();
  const remote = { workspaceId: 'workspace', projectId, expectedMemberId: 'reader' };
  const source = { actorName: 'Team member', actorId: 'worker', cardTitle: 'Search', cardId: 'shared', runId: 'run' };
  const live = { ...source, updatedAt: at(-1), state: 'running' as const, stopRequestedAt: null };
  const event = { ...source, projectId, sequence: 1, kind: 'running' as const, occurredAt: at(-5) };
  const team = (runs: typeof live[]) => teamAgentItems(teamAgentEvents(remote, [event],
    { observedAt: at(0), runs, truncated: false }, 0), 'en');
  const both = [...items, { ...team([live])[0]!, report: 'UNSHARED' }];
  const shared = { ...feed, pulse: { team: remote } } as AgentFeed;
  ui.render({ items: both, remote, feed: shared });
  expect(ui.el.querySelectorAll('.result-agent-working')).toHaveLength(1);
  ui.click('History');
  expect(ui.el.textContent).toContain('Team member');
  expect(ui.el.textContent).not.toMatch(/UNSHARED|Saved|Use UTC|Local agent|Claude/);
  ui.click('Ask a follow-up');
  expect(ui.onWork).toHaveBeenCalledWith(both.at(-1), 'why');
  ui.render({ items: team([]), remote, feed: shared });
  expect(ui.el.querySelector('.result-agent-working')).toBeNull();
  for (const change of [{ remote: { ...remote, expectedMemberId: 'other' } },
    { remote: { ...remote, workspaceId: 'other' } }, { feed: { ...shared, unavailable: true } }]) {
    ui.render({ items: both, remote, feed: shared, ...change });
    expect(ui.el.textContent).not.toContain('Team member');
  }
});

it('omits hidden or mismatched cards, retired runs and unrelated evidence from the table', () => {
  const ui = mount();
  ui.render({ items: [...items.map(row => ({ ...row, superseded: row.sessionId === 'export' })),
    { ...items[0]!, projectId: 'different', agentName: 'FOREIGN' }, { ...items[1]!, sessionId: 'unknown', agentName: 'UNKNOWN' }],
    snapshot: { ...snapshot, cards: snapshot.cards.slice(1) },
    feed: { ...feed, evidence: evidence.map(entry => ({ ...entry, cardId: 'wrong' })) } });
  expect(ui.el.querySelectorAll('tbody tr')).toHaveLength(1);
  expect(ui.el.textContent).not.toMatch(/At launch|Open question|File change reported|FOREIGN|UNKNOWN/);
  ui.click('History');
  expect(ui.el.textContent).toContain('Earlier attempt');
  expect(ui.el.querySelectorAll('article .result-agent-actions button:not(.result-agent-details)')).toHaveLength(1);
});

it('keeps failed checks visible, opens the linked report and expands long agent answers as text', () => {
  const ui = mount();
  const row = { ...items.find(item => item.sessionId === 'export')!, report: 'Long answer '.repeat(50) + '<img src="local">',
    checkFailed: true, checks: 'Browser QA failed', qaReportId: 'qa' };
  ui.render({ items: [row] });
  expect(ui.el.querySelector('tbody')?.textContent).toContain('Check failed or incomplete');
  expect(ui.el.querySelector('.result-agent-finished')).toBeNull();
  ui.click('History');
  expect(ui.el.textContent).not.toContain('<img');
  ui.click('Show more');
  expect(ui.el.textContent).toContain('<img');
  expect(ui.el.querySelector('img')).toBeNull();
  ui.click('Open check');
  expect(ui.onCheck).toHaveBeenCalledWith('export', 'qa');
});

it('shows an honest empty state and translates the view switch', () => {
  const ui = mount();
  for (const [language, tab] of [['de', 'Verlauf'], ['fr', 'Historique'], ['zh-CN', '历史记录'], ['ru', 'История']] as const) {
    ui.render({ language, items: [] });
    expect(ui.el.querySelectorAll('[aria-pressed]')[1]?.textContent).toBe(tab);
    expect(ui.el.querySelector('p')?.textContent).toBeTruthy();
    expect(ui.el.querySelector('table')).toBeNull();
  }
  ui.render({ items: [], feed: { ...feed, unavailable: true } });
  expect(ui.el.textContent).toContain('Team activity is currently unavailable.');
  expect(ui.el.textContent).not.toContain('No agent runs yet');
});

it('says beside a run at its usage limit when it goes on', () => {
  const ui = mount();
  ui.render({ items: [{ ...items.find(item => item.sessionId === 'export')!, state: 'stopped', report: undefined,
    label: 'Usage limit reached', limit: 'Continues at 14:22' }] });
  ui.click('Completed');
  expect(ui.el.textContent).toContain('Usage limit reached · Continues at 14:22');
});
