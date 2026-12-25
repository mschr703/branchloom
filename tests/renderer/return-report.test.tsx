// @vitest-environment jsdom
import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { AgentFeedItem } from '../../src/renderer/agent-feed-types';
import { returnReportText, sinceText } from '../../src/renderer/components/return-report-language';
import { ReturnReport } from '../../src/renderer/components/ReturnReport';
import type { RunResult } from '../../src/shared/run-results';
import type { ProjectSnapshot, StudioApi } from '../../src/shared/types';
import { leftInGerman } from './shown-language';

type Props = ComponentProps<typeof ReturnReport>;
const projectId = 'island', now = new Date(2026, 2, 4, 8, 5);
const away = { since: new Date(2026, 2, 3, 22, 10).getTime(), until: new Date(2026, 2, 4, 8, 0).getTime() };
const at = (hour: number, minute = 0, day = 4) => new Date(2026, 2, day, hour, minute).toISOString();
const evening = at(21, 0, 3);

interface Run { id: string; title: string; end: string; state?: AgentFeedItem['state']; adopted?: string; said?: string; question?: string; stuck?: string }
const night: Run[] = [
  { id: 'music', title: 'Harbour music', end: at(7, 30), state: 'running', question: 'Should it play at night?' },
  { id: 'fog', title: 'Fog', end: evening, state: 'running', stuck: at(2) },
  { id: 'sun', title: 'Sunrise', end: evening, state: 'running' },
  { id: 'hats', title: 'Shop system v2', end: at(3), said: 'Players can buy hats in the shop now.' },
  { id: 'rain', title: 'Rain effect', end: at(4), state: 'attention' },
  { id: 'start', title: 'Start screen v3', end: evening, adopted: at(1), said: 'The game opens with a picture of the island.' },
  { id: 'boats', title: 'Boat physics', end: evening, adopted: evening },
  { id: 'old', title: 'Old review', end: evening },
];

async function mount({ props = {}, api = {}, runs = night, snapshot: more = {}, cards = [] }: { props?: Partial<Props>; api?: Partial<Record<keyof StudioApi, unknown>>; runs?: Run[]; snapshot?: object; cards?: object[] } = {}) {
  vi.useFakeTimers({ now, toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const given = (list: Run[]) => ({
    snapshot: { project: { id: projectId }, agents: [], columns: [], workflows: [], queue: { state: 'off' }, cards: [...list.map(({ id, title }) => ({ id, projectId, title, description: '', archivedAt: null })), ...cards],
      sessions: list.map(run => ({ id: run.id, projectId, cardId: run.id, agentId: 'agent', state: run.state === 'running' ? 'running' : run.state === 'attention' ? 'failed' : 'exited',
        exitCode: 0, startedAt: at(20, 0, 3), endedAt: run.state === 'running' ? null : run.end, worktreePath: 'folder' })), ...more } as unknown as ProjectSnapshot,
    items: list.map((run): AgentFeedItem => ({ id: run.id, projectId, cardId: run.id, cardTitle: run.title, source: 'local', sessionId: run.id, agentName: 'Mira', at: run.end, state: run.state ?? 'finished', label: 'State',
      ...(run.question && { questionId: 'ask', detail: run.question }), ...(run.stuck && { stuck: { since: run.stuck, text: 'Four times the same error.' } }) })),
  });
  const results = runs.filter(run => run.state !== 'running').map((run): RunResult => ({ commits: [], commitCount: 0, inProject: !!run.adopted,
    run: { id: run.id, changes: { base: 'a', head: 'b', open: false, files: 1, added: 1, removed: 0 } } as RunResult['run'], ...(run.said && { handoff: { notes: { new: run.said, use: '', checked: '', open: '' } } }) }));
  const studio = { runResults: vi.fn(async () => structuredClone(results)), resultPictures: vi.fn(async () => []), deviceRuns: vi.fn(async () => ({ testedAt: null })),
    integrationQueue: vi.fn(async () => runs.filter(run => run.adopted).map(run => ({ projectId, cardId: run.id, state: 'integrated', updatedAt: run.adopted }))), ...api };
  vi.stubGlobal('studio', studio);
  const host = document.body.appendChild(document.createElement('div')), root = createRoot(host);
  onTestFinished(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); vi.useRealTimers(); });
  const calls = { onClose: vi.fn(), onOpen: vi.fn(), onCard: vi.fn(), onQuestion: vi.fn(), onDecisions: vi.fn(), onShow: vi.fn() };
  const render = (list = runs, next: Partial<Props> = {}) => act(async () => root.render(<ReturnReport away={away} projectId={projectId} language="en" hidden={false}
    feed={{ evidence: [], settled: true } as unknown as Props['feed']} {...given(list)} {...calls} {...props} {...next} />));
  await render();
  const group = (name: string) => { const part = host.querySelector(`[data-group=${name}]`); return part && [part.querySelector('h3')!.textContent, ...[...part.querySelectorAll('li')].map(entry => entry.textContent)]; };
  const click = (label: string) => act(async () => { const found = [...host.querySelectorAll('button')].find(entry => (entry.getAttribute('aria-label') ?? entry.textContent)!.includes(label)); if (!found) throw Error(`No ${label}`); found.click(); });
  return { host, render, group, click, studio, ...calls };
}

it('says what was finished, what is stuck and what waits since the last visit', async () => {
  const { host, group } = await mount();
  expect(host.querySelector('h2')!.textContent).toBe('New since yesterday, 10:10 PM');
  expect(group('done')).toEqual(['Finished1', 'The game opens with a picture of the island']);
  expect(group('stuck')).toEqual(['Stuck2', 'Rain effectThe agent broke off before it was done', 'FogFour times the same error.']);
  expect(group('waits')).toEqual(['Waiting for you2', 'Harbour musicShould it play at night?', 'Shop system v2Built, not in the project yet']);
  // Older things and work that simply goes on are no news.
  expect(host.textContent).not.toMatch(/Boat|Old review|Sunrise|%/);
});

it('leads from every line to its place', async () => {
  const { click, onOpen, onCard, onQuestion, onClose } = await mount();
  await click('picture of the island');
  expect(onOpen).toHaveBeenLastCalledWith({ since: away.since, cardId: 'start' });
  await click('Rain effect');
  expect(onOpen).toHaveBeenLastCalledWith({ since: away.since, cardId: 'rain' });
  await click('Fog');
  expect(onCard).toHaveBeenCalledExactlyOnceWith('fog');
  await click('Harbour music');
  expect(onQuestion).toHaveBeenCalledExactlyOnceWith('ask');
  expect(onClose).not.toHaveBeenCalled();
  await click('See all results');
  expect(onOpen).toHaveBeenLastCalledWith({ since: away.since });
  expect(onClose).toHaveBeenCalledTimes(1);
  await click('Close');
  expect(onClose).toHaveBeenCalledTimes(2);
});

it('shows three lines of each kind and counts them all', async () => {
  const many = Array.from({ length: 5 }, (_, index): Run => ({ id: `card-${index}`, title: `Card ${index}`, end: at(index + 1), state: 'attention' }));
  const { group } = await mount({ runs: many });
  expect(group('stuck')).toEqual(['Stuck5', ...[4, 3, 2].map(index => `Card ${index}The agent broke off before it was done`)]);
  expect(group('done')).toBeNull();
});

it('stays away when nothing is new, and says so to nobody', async () => {
  const { host, onShow, onClose } = await mount({ runs: night.filter(run => ['sun', 'boats', 'old'].includes(run.id)) });
  expect(host.textContent).toBe('');
  expect(onShow).not.toHaveBeenCalledWith(true);
  expect(onClose).not.toHaveBeenCalled();
});

it('gets shorter with everything that is settled and ends with the last one', async () => {
  const { host, render, group, onShow, onClose } = await mount({ runs: night.filter(run => ['music', 'rain'].includes(run.id)) });
  expect(onShow).toHaveBeenLastCalledWith(true);
  await render([{ ...night[0]!, question: undefined }, night[4]!]);
  expect(group('waits')).toBeNull();
  expect(onClose).not.toHaveBeenCalled();
  // The next run of the card belongs to the time after the return.
  await render([{ ...night[0]!, question: undefined }, { ...night[4]!, state: 'finished', end: at(8, 3) }]);
  expect(host.textContent).toBe('');
  expect(onShow).toHaveBeenLastCalledWith(false);
  expect(onClose).toHaveBeenCalledTimes(1);
});

it('waits until every source has answered, so no line jumps from one kind to another', async () => {
  let answer = (_: RunResult[]) => {};
  const { host, group, render } = await mount({ api: { runResults: vi.fn(() => new Promise<RunResult[]>(done => { answer = done; })) } });
  expect(host.textContent).toBe('');
  await act(async () => answer([]));
  expect(group('waits')).not.toBeNull();
  const early = await mount({ props: { feed: { evidence: [], settled: false } as unknown as Props['feed'] } });
  expect(early.host.textContent).toBe('');
  // Once shown, a source that reads again does not hide it.
  await render(undefined, { feed: { evidence: [], settled: false } as unknown as Props['feed'] });
  expect(group('waits')).not.toBeNull();
});

it('still reports when the records of the runs cannot be read', async () => {
  const { group } = await mount({ api: { runResults: vi.fn(async () => { throw Error('closed'); }), integrationQueue: vi.fn(async () => { throw Error('closed'); }) } });
  expect(group('stuck')![0]).toBe('Stuck2');
});

it('is quiet: no pictures, no polling, nothing that asks an agent', async () => {
  const { studio } = await mount();
  expect(studio.resultPictures).not.toHaveBeenCalled();
  expect(studio.runResults).toHaveBeenCalledTimes(1);
  expect(Object.keys(studio)).toEqual(['runResults', 'resultPictures', 'deviceRuns', 'integrationQueue']);
});

it('names a halted queue and cards that only a person can release, each card once', async () => {
  const { group, click, onDecisions } = await mount({ runs: [night[3]!, { ...night[5]!, end: at(1), adopted: undefined }], cards: [{ id: 'sign', projectId, title: 'Build a sign', columnId: 'todo', archivedAt: null }],
    snapshot: { queue: { state: 'paused', pauseReason: 'The test failed.', updatedAt: at(5), items: [] }, managerCards: { sign: { held: true, at: at(6) }, hats: { held: true, at: at(6) }, start: { held: true, at: at(21, 0, 3) } } } });
  expect(group('stuck')).toEqual(['Stuck1', 'Autopilot pausedThe test failed.']);
  expect(group('waits')![0]).toBe('Waiting for you3');
  expect(group('waits')!.filter(line => line!.includes('Shop system v2'))).toHaveLength(1);
  await click('Build a sign');
  expect(onDecisions).toHaveBeenCalledOnce();
});

const remote = { workspaceId: 'crew', projectId, expectedMemberId: 'mara' };
const teamItem = (id: string, more: Partial<AgentFeedItem> = {}): AgentFeedItem => ({ id, projectId, cardId: id, cardTitle: `Card ${id}`, source: 'team', runId: `run-${id}`, personId: 'nino', agentName: 'Nino', at: at(3), state: 'finished', label: 'Finished', ...more });
function teamApi(cards = ['wall', 'gate', 'own']) {
  return {
    teamWorkspace: vi.fn(async () => ({ projects: [{ id: projectId, canStartAgent: true }], member: { id: 'mara', workspaceId: 'crew', role: 'owner', revokedAt: null } })),
    teamBoard: vi.fn(async () => ({ observedAt: at(8, 1), recentMemberRuns: [], cards: cards.map(id => ({ id, title: `Card ${id}`, revision: 1 })) })),
    reviewBaseHistory: vi.fn(async () => ({ projectId, entries: [] })), teamRunHandoff: vi.fn(async () => { throw Error('HTTP 404'); }),
  };
}
const teamFeed = (more = {}) => ({ evidence: [], settled: true, loading: false, unavailable: false, pulse: { team: remote }, ...more }) as unknown as Props['feed'];

it('shows in a team only what this member may see, and whose agent is stuck', async () => {
  const items = [teamItem('wall', { state: 'attention', label: 'Run failed' }), teamItem('gate'), teamItem('secret'), teamItem('own', { personId: 'mara', agentName: 'Mara', state: 'attention', label: 'Run failed' })];
  const { host, group } = await mount({ api: teamApi(), props: { snapshot: null, remote, items, feed: teamFeed() } });
  expect(group('stuck')).toEqual(['Stuck2', 'Card wallNino: Run failed', 'Card ownRun failed']);
  expect(group('done')).toEqual(['Finished1', 'Card gateNino']);
  expect(host.textContent).not.toContain('secret');
});

it('says that a handed over result was adopted overnight, even when the run ended before', async () => {
  const lastResult = { transferId: 'sent', runId: 'run-gate', memberId: 'mara', receivedAt: evening, decision: 'adopted' };
  const api = { ...teamApi(), teamResults: vi.fn(async () => [{ manifest: { transferId: 'sent' }, decision: 'adopted', decidedAt: at(1) }]) };
  api.teamBoard.mockResolvedValue({ observedAt: at(8, 1), recentMemberRuns: [], cards: [{ id: 'gate', title: 'Card gate', revision: 1, lastResult }, { id: 'wall', title: 'Card wall', revision: 1 }] } as never);
  const items = [teamItem('gate', { personId: 'mara', agentName: 'Mara', at: evening })];
  const props = { snapshot: null, remote, items, feed: teamFeed() };
  expect((await mount({ api, props })).group('done')).toEqual(['Finished1', 'Card gate']);
  expect(api.teamResults).toHaveBeenCalledOnce();
  // Without the right to send results the time stays unknown, and nothing else gets lost.
  api.teamResults.mockRejectedValue(Error('HTTP 403'));
  expect((await mount({ api, props: { ...props, items: [...items, teamItem('wall')] } })).group('done')).toEqual(['Finished1', 'Card wallNino']);
});

it('tells the owner whose device is the team server what a colleague handed over, and what was adopted since', async () => {
  const items = [teamItem('gate', { at: evening }), teamItem('path', { at: evening }), teamItem('wall')];
  const result = (id: string, decision: string | null) => ({ transferId: `sent ${id}`, runId: `run-${id}`, memberId: 'nino', memberName: 'Nino', receivedAt: evening, decision });
  const snapshot = { team: { workspaceId: 'crew', revisions: {} }, teamResults: { gate: result('gate', 'adopted'), wall: result('wall', null), path: result('path', 'adopted') } };
  const entered = (id: string, updatedAt: string, transferId = `sent ${id}`) => ({ projectId, cardId: id, sourceKind: 'member-transfer', transferId, state: 'integrated', updatedAt });
  const cards = items.map(({ cardId, cardTitle }) => ({ id: cardId, projectId, title: cardTitle, description: '', archivedAt: null }));
  const { group } = await mount({ runs: [], snapshot, cards, props: { items, feed: teamFeed() },
    // Only the record of this very result says when it came into the project.
    api: { integrationQueue: vi.fn(async () => [entered('gate', at(1)), entered('path', at(2), 'sent earlier')]) } });
  expect(group('done')).toEqual(['Finished1', 'Card gateNino']);
  expect(group('waits')).toEqual(['Waiting for you1', 'Card wallNino: Built, not in the project yet']);
});

it('shows nothing of a team it cannot ask, and tries again', async () => {
  const api = teamApi(), items = [teamItem('gate')];
  api.teamWorkspace.mockRejectedValueOnce(Error('offline'));
  const { host, group, render } = await mount({ api, props: { snapshot: null, remote, items, feed: teamFeed() } });
  expect(host.textContent).toBe('');
  await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
  expect(group('done')).toEqual(['Finished1', 'Card gateNino']);
  await render(undefined, { feed: teamFeed({ unavailable: true }), items: [] });
  expect(host.textContent).toBe('');
});

it('names the last visit in the words of each language', () => {
  const morning = now.getTime(), ago = (day: number, hour: number) => new Date(2026, 2, day, hour, 10).getTime();
  expect(sinceText('de', ago(3, 22), morning)).toBe('Neu seit gestern, 22:10 Uhr');
  expect(sinceText('de', ago(4, 5), morning)).toBe('Neu seit heute, 05:10 Uhr');
  expect(sinceText('de', ago(1, 9), morning)).toBe('Neu seit Sonntag, 09:10 Uhr');
  expect(sinceText('de', new Date(2026, 1, 20, 9, 10).getTime(), morning)).toBe('Neu seit 20. Februar, 09:10 Uhr');
  expect(sinceText('fr', ago(3, 22), morning)).toBe('Nouveau depuis hier, 22:10');
  expect(sinceText('zh-CN', ago(3, 22), morning)).toBe('昨天 22:10 之后的新动态');
  expect(sinceText('ru', ago(3, 22), morning)).toBe('Новое с прошлого раза (вчера, 22:10)');
});

it.each(['en', 'fr', 'zh-CN', 'ru'] as const)('speaks %s from the first line to the last', async language => {
  const { host } = await mount({ props: { language }, cards: [{ id: 'sign', projectId, title: 'Build a sign', columnId: 'todo', archivedAt: null }], snapshot: { managerCards: { sign: { held: true, at: at(6) } } } });
  expect(host.querySelectorAll('li')).toHaveLength(6);
  expect(leftInGerman(host, language, returnReportText, night.map(run => run.title))).toEqual([]);
});
