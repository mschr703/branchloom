// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { AgentFeedItem } from '../../src/renderer/agent-feed-types';
import type { AgentFeed } from '../../src/renderer/use-agent-feed';
import { AgentFeedPanel } from '../../src/renderer/components/AgentFeedPanel';

const at = '2026-04-03T15:40:00Z';
const local: AgentFeedItem = { id: 'local:run1', sessionId: 'run1', projectId: 'project', source: 'local',
  cardId: 'card-import', cardTitle: 'CSV import', agentName: 'Ada', state: 'finished', label: 'Process exited', at };
const team: AgentFeedItem = { id: 'team:run2', runId: 'run2', projectId: 'project', source: 'team',
  cardId: 'card-search', cardTitle: 'Search', agentName: 'Kim', state: 'finished', label: 'Success reported', at };

function panel() {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const actions = { onProject: vi.fn(), onBoard: vi.fn(), onCard: vi.fn(), onDiscuss: vi.fn(),
    onRun: vi.fn(), onQuestion: vi.fn(), onCheck: vi.fn(), onWork: vi.fn() };
  onTestFinished(() => { act(() => root.unmount()); vi.unstubAllGlobals(); });
  const render = (items: AgentFeedItem[], extra: Partial<AgentFeed> = {}, request?: import('../../src/renderer/work-target').BriefRequest) => act(() => {
    const feed: AgentFeed = { items, evidence: [], fresh: new Set(), since: '', unread: 0,
      loading: false, unavailable: false, partial: false, ...extra };
    root.render(<AgentFeedPanel request={request} language="en" target={null} local={items.some(row => row.source === 'local')}
      feed={feed} {...actions} />);
  });
  const button = (label: string) => [...host.querySelectorAll('button')].find(el => el.textContent?.includes(label));
  const click = (label: string) => act(() => { button(label)!.click(); });
  const entries = () => [...host.querySelectorAll('article')].map(entry => entry.textContent).join(' ');
  return { host, render, click, button, entries, ...actions };
}

it('answers a standalone status request from current evidence and never substitutes unrelated old results', () => {
  const ui = panel();
  const request = { kind: 'active' as const, question: "What's running?" };
  ui.render([local], {}, request);
  expect(ui.host.textContent).toContain(request.question);
  expect(ui.host.textContent).toContain('No agents are running here.');
  expect(ui.entries()).not.toContain('CSV import');
  ui.render([local], { partial: true }, request);
  expect(ui.host.textContent).not.toContain('No agents are running here.');
  ui.render([local, { ...team, state: 'running' }], {}, request);
  expect(ui.entries()).toContain('Search');
  expect(ui.host.textContent).toContain('One card is in progress.');
  expect(ui.entries()).not.toContain('CSV import');
  expect(ui.onDiscuss).not.toHaveBeenCalled();
  ui.click('All');
  expect(ui.entries()).toContain('CSV import');
  expect(ui.host.textContent).not.toContain(request.question);
});

it('filters unanswered questions separately from active work and only highlights unread results', () => {
  const ui = panel();
  const question: AgentFeedItem = { ...local, id: 'ask', sessionId: 'ask', cardId: 'format', cardTitle: 'Dates',
    state: 'running', label: 'Open question', questionId: 'q1', detail: 'Keep UTC?' };
  const working: AgentFeedItem = { ...local, id: 'build', sessionId: 'build', cardId: 'build',
    cardTitle: 'Packaging', state: 'running', label: 'Running' };
  ui.render([question, working, { ...local, report: 'Saved CSV.' }, team], { fresh: new Set([local.id]) });
  ui.click('Needs you');
  expect(ui.entries()).toContain('Keep UTC?');
  expect(ui.entries()).not.toContain('Packaging');
  ui.click('Answer question');
  expect(ui.onQuestion).toHaveBeenCalledOnce();
  ui.click('In progress');
  expect(ui.entries()).toContain('Packaging');
  expect(ui.entries()).not.toContain('Keep UTC?');
  ui.click('New report');
  expect(ui.entries()).toContain('CSV import');
  expect(ui.entries()).not.toMatch(/Packaging|Search|Keep UTC/);
  ui.click('All');
  expect(ui.entries()).toContain('Search');
});

it('retires an old failure from attention when a newer attempt replaces it', () => {
  const ui = panel();
  const failed: AgentFeedItem = { ...local, id: 'old', sessionId: 'old', state: 'attention', label: 'Run failed' };
  ui.render([failed]);
  ui.click('Needs you');
  ui.render([local, { ...failed, superseded: true }], { fresh: new Set([local.id]) });
  expect(ui.button('Needs you')).toBeUndefined();
  expect(ui.entries()).toContain('Earlier attempt');
  expect(ui.entries()).toContain('Process exited');
  expect(ui.button('New report')).toBeUndefined();
  ui.click('Run ended');
  expect(ui.entries()).not.toContain('Run failed');
});

it('opens the project, card, session and QA report using their own references', () => {
  const ui = panel();
  ui.render([{ ...local, qaReportId: 'qa87', checks: 'Browser QA passed' }]);
  expect(ui.entries()).toContain('Browser QA passed');
  ui.click('Results'); ui.click('CSV import'); ui.click('View run'); ui.click('Open check');
  expect(ui.onProject).toHaveBeenCalledOnce();
  expect(ui.onCard).toHaveBeenCalledWith(local.cardId);
  expect(ui.onRun).toHaveBeenCalledWith(local.sessionId);
  expect(ui.onCheck).toHaveBeenCalledWith(local.cardId, 'qa87');
});

it('does not make the reader expand a report just to see inline formatting', () => {
  const ui = panel();
  ui.render([{ ...local, report: 'Saved **one** file, `menu.txt`.' }], { fresh: new Set([local.id]) });
  expect(ui.host.textContent).toContain('Saved one file, menu.txt.');
  expect(ui.button('Show more')).toBeUndefined();
  ui.click('What did I miss?');
  expect(ui.entries()).toContain('Saved one file, menu.txt.');
  expect(ui.button('Show more')).toBeUndefined();
});

it('expands a long answer without turning text in a report into navigation', () => {
  const ui = panel();
  const report = 'Summary ' + 'example '.repeat(80) + 'Final note [[card:elsewhere]] <a href="/elsewhere">Go</a>';
  ui.render([{ ...local, report }]);
  expect(ui.entries()).toContain('Summary');
  expect(ui.entries()).not.toContain('Final note');
  ui.click('Show more');
  expect(ui.entries()).toContain('Final note');
  expect(ui.host.querySelector('a')).toBeNull();
  ui.click('Show less');
  expect(ui.entries()).not.toContain('Final note');
  expect(ui.onCard).not.toHaveBeenCalled();
});

it('keeps the private overview and individual follow-ups scoped to their sources', () => {
  const ui = panel();
  const own = { ...local, report: 'Private observation' };
  ui.render([team, own], { fresh: new Set([team.id, own.id]) });
  ui.click('Discuss update');
  expect(ui.onDiscuss).toHaveBeenLastCalledWith([own], true);
  ui.click('Ask privately');
  expect(ui.onDiscuss).toHaveBeenLastCalledWith([own], false);
  ui.click('Discuss in team');
  expect(ui.onDiscuss).toHaveBeenLastCalledWith([team], false);
  ui.render([team]);
  expect(ui.host.textContent).not.toMatch(/Private observation|Ask privately|Discuss update|View run/);
});

it('shows only evidence belonging to the displayed card and session', () => {
  const ui = panel();
  const commit = 'd'.repeat(40);
  const receipt = { projectId: local.projectId, sessionId: local.sessionId!, cardId: local.cardId, launch: null, linkedQa: [] };
  const event = { at, fileCount: null, result: null };
  ui.render([{ ...local, commit, detail: 'Exit code 0' }], { evidence: [
    { ...receipt, cardId: 'other', recentEvents: [{ ...event, kind: 'error' }] },
    { ...receipt, sessionId: 'older', recentEvents: [{ ...event, kind: 'command-started' }] },
    { ...receipt, recentEvents: [{ ...event, kind: 'file-change' }] },
  ] });
  const evidence = [...ui.host.querySelectorAll('summary')].find(el => el.textContent?.includes('Evidence'));
  act(() => { evidence!.click(); });
  expect(ui.entries()).toContain(commit);
  expect(ui.entries()).toContain('Exit code 0');
  expect(ui.entries()).toContain('File change reported');
  expect(ui.entries()).not.toMatch(/Error reported|Command started/);
});

it('prevents discussion and card navigation when a team event has no confirmed card link', () => {
  const ui = panel();
  ui.render([{ ...team, canOpenCard: false }]);
  expect(ui.entries()).toContain(team.cardTitle);
  expect(ui.button('Discuss in team')).toBeUndefined();
  expect(ui.button('Request a change')).toBeUndefined();
  expect(ui.button('Why?')).toBeUndefined();
  act(() => { ui.button(team.cardTitle)?.click(); });
  expect(ui.onCard).not.toHaveBeenCalled();
  expect(ui.onDiscuss).not.toHaveBeenCalled();
});

it('recaps only fresh, current results and passes exactly one source to each work action', () => {
  const ui = panel();
  const old = { ...local, id: 'old', cardTitle: 'Old attempt', superseded: true };
  const seen = { ...local, id: 'seen', cardTitle: 'Already seen', cardId: 'read' };
  const own = { ...local, report: 'Saved CSV.' };
  const problem: AgentFeedItem = { ...team, state: 'attention', label: 'Run failed' };
  ui.render([seen, own, old, problem], { fresh: new Set([own.id, old.id, problem.id]), since: at });
  ui.click('What did I miss?');
  expect(ui.host.querySelector('.manager-recap-lines')?.textContent).toMatch(/Kim.*Run failed.*Saved CSV/);
  expect(ui.entries()).not.toMatch(/Old attempt|Already seen/);
  expect(ui.entries()).toMatch(/Run failed.*Saved CSV/);
  ui.click('Why?');
  expect(ui.onWork).toHaveBeenLastCalledWith(problem, 'why');
  act(() => { ui.host.querySelector<HTMLButtonElement>('[data-source="local"] .agent-entry-revise')!.click(); });
  expect(ui.onWork).toHaveBeenLastCalledWith(own, 'revise');
  expect(ui.onDiscuss).not.toHaveBeenCalled();
  ui.click('All');
  expect(ui.entries()).toContain('Already seen');
  expect(ui.host.querySelectorAll('.agent-entry-revise')).toHaveLength(3);
});

it('keeps notices separate from the visit marker and shows temporary preference feedback', () => {
  const ui = panel();
  const choose = vi.fn();
  ui.render([], { pulse: { key: 'p', team: undefined, level: 'balanced', choose, temporary: true } });
  expect(ui.host.textContent).toContain('until restart');
  expect(ui.host.textContent).toContain('Describe what');
  const select = ui.host.querySelector('select')!;
  expect(select.value).toBe('balanced');
  act(() => { select.value = 'live'; select.dispatchEvent(new Event('change', { bubbles: true })); });
  expect(choose).toHaveBeenCalledWith('live');
});

it('groups the same card once, summarizes the actual report once and keeps details available', () => {
  const ui = panel();
  const own = { ...local, report: '**Exported** the CSV.\nAdditional context' };
  ui.render([{ ...team, cardId: own.cardId, cardTitle: own.cardTitle }, own], { fresh: new Set([team.id, own.id]) });
  ui.click('What did I miss?');
  expect(ui.host.querySelectorAll('.agent-entry-card')).toHaveLength(1);
  expect(ui.host.textContent?.match(/Exported/g)).toHaveLength(1);
  expect(ui.host.textContent).toContain('Ada submitted a report.');
  expect(ui.host.textContent).toContain('Kim reported a successful run.');
  expect(ui.entries()).not.toContain('Additional context');
  ui.click('Show more');
  expect(ui.entries()).toContain('Additional context');
  expect(ui.host.querySelector('details .agent-entry-actions')?.textContent).toContain('View run');
});

it('does not present an exited process as a report, successful integration or verified change', () => {
  const ui = panel();
  ui.render([local], { fresh: new Set([local.id]) });
  expect(ui.host.textContent).toContain('The run by Ada ended.');
  expect(ui.host.textContent).not.toMatch(/successful|report|integrat/i);
});

it('attributes a concise report to the named agent once in the default overview', () => {
  const ui = panel();
  ui.render([{ ...local, agentName: 'Felix', report: 'Saved menu.txt with apple juice.' }], { fresh: new Set([local.id]) });
  expect(ui.host.querySelector('.manager-quote')?.textContent).toBe('Felix wrote “Saved menu.txt with apple juice.”');
  expect(ui.host.textContent?.match(/apple juice/g)).toHaveLength(1);
  ui.click('New report');
  expect(ui.entries()).toContain('Saved menu.txt with apple juice.');
});

it('says when a run at its usage limit goes on, without asking for a change to work that is not done', () => {
  const ui = panel();
  const held: AgentFeedItem = { ...local, state: 'stopped', label: 'Usage limit reached', limit: 'Continues at 14:22', detail: 'Exit code 1' };
  ui.render([held], { fresh: new Set([held.id]) });
  expect(ui.entries()).toContain('Usage limit reached');
  expect(ui.entries().split('Continues at 14:22')).toHaveLength(2);
  expect(ui.button('Request a change')).toBeUndefined();
  expect(ui.button('Why?')).toBeUndefined();
  ui.click('What did I miss?');
  expect(ui.entries().split('Continues at 14:22')).toHaveLength(2);
  ui.click('CSV import');
  expect(ui.onCard).toHaveBeenCalledWith('card-import');
});
