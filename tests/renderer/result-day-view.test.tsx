// @vitest-environment jsdom
import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { AgentFeedItem } from '../../src/renderer/agent-feed-types';
import { ResultOverview } from '../../src/renderer/components/ResultOverview';
import { CardPictures } from '../../src/renderer/components/ResultPictures';
import { daySentence, periodText, reasonText, resultDayText, sectionText } from '../../src/renderer/components/result-day-language';
import { resultPeriods } from '../../src/renderer/result-day';
import type { RunResult } from '../../src/shared/run-results';
import type { SessionReview } from '../../src/shared/session-review';
import type { ProjectSnapshot, StudioApi } from '../../src/shared/types';

type Props = ComponentProps<typeof ResultOverview>;
const projectId = 'island', now = new Date(2026, 2, 4, 15, 0);
/** Minutes before now, on the clock of this device. */
const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString();
const currentCard = 'Current card test passed. Version at the end of the run unconfirmed.';
const DAY = 24 * 60;
const cardCheck = (state: string, current: boolean | null, startedAt = ago(5)) => ({ projectId, cardId: 'hats', test: { state, current, startedAt } });

interface Run { id: string; title: string; end: number; state?: AgentFeedItem['state']; stage?: 'adopted'; said?: string; open?: string; question?: boolean; limit?: object; tested?: true; report?: string; card?: string; review?: SessionReview['verdict'] }
const runs: Run[] = [
  { id: 'music', title: 'Harbour music', end: 4, state: 'running', question: true },
  { id: 'night', title: 'Day and night', end: 18, state: 'running' },
  { id: 'hats', title: 'Shop system v2', end: 12, said: 'Players can buy hats in the shop now.\n- Eight hats\n- Worn at once\n- Own prices\n- Fourth point', open: 'The hats have no pictures yet', tested: true },
  { id: 'rain', title: 'Rain effect', end: 40, state: 'attention', said: 'It rains now.', open: 'Thunder' },
  { id: 'talk', title: 'NPC talk', end: 50, report: 'I added `src/npc.lua` with the lines.' },
  { id: 'start', title: 'Start screen v3', end: 60, stage: 'adopted', said: 'The game opens with a picture of the island.' },
  { id: 'boats', title: 'Boat physics', end: DAY, stage: 'adopted', said: 'Boats no longer tip over.' },
  { id: 'save', title: 'Saving', end: 5 * DAY, stage: 'adopted' },
];

async function mount(options: Partial<Props> = {}, api: Partial<Record<keyof StudioApi, unknown>> = {}, given = runs, more: object[] = []) {
  vi.useFakeTimers({ now, toFake: ['Date', 'setInterval', 'clearInterval'] });
  const session = (run: Run) => ({ id: run.id, projectId, cardId: run.card ?? run.id, ...(run.review && { review: { verdict: run.review, head: 'b' } }), agentId: 'agent', state: run.state === 'running' ? 'running' : run.state === 'attention' ? 'failed' : 'exited',
    exitCode: 0, startedAt: ago(run.end + 5), endedAt: run.state === 'running' ? null : ago(run.end), worktreePath: 'folder', limitWait: run.limit });
  const snapshot = { project: { id: projectId }, agents: [], cards: [...given.filter(run => !run.card).map(({ id, title }) => ({ id, projectId, title, description: `Task of ${title}`, archivedAt: null })), ...more],
    sessions: given.map(session) } as unknown as ProjectSnapshot;
  const later = (run: Run) => given.some(other => (other.card ?? other.id) === (run.card ?? run.id) && other.end < run.end);
  const items = given.map((run): AgentFeedItem => ({ id: run.id, projectId, cardId: run.card ?? run.id, ...(later(run) && { superseded: true }), cardTitle: run.title, source: 'local', sessionId: run.id, agentName: run.review ? 'Noor' : 'Mira',
    at: ago(run.end), state: run.state ?? 'finished', label: 'State', report: run.report, ...(run.limit && { limit: 'Continues at 15:40' }), ...(run.question && { questionId: 'ask', detail: 'Should it play at night?' }) }) as AgentFeedItem);
  const results = given.filter(run => run.state !== 'running').map((run): RunResult => ({ commits: [], commitCount: 0, inProject: run.stage === 'adopted',
    run: { id: run.id, changes: { base: run.review ? 'b' : 'a', head: 'b', open: false, files: run.review ? 0 : 1, added: run.review ? 0 : 1, removed: 0 } } as RunResult['run'],
    ...(run.said && { handoff: { notes: { new: run.said, use: 'buyHat()', checked: 'npm test', open: run.open ?? '' } } }), ...(run.tested && { tested: true }) }));
  const studio = { runResults: vi.fn(async () => structuredClone(results)), approveIntegration: vi.fn(), designCheck: vi.fn(async () => cardCheck('passed', true)), ...api };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', studio);
  const host = document.body.appendChild(document.createElement('div')), root = createRoot(host);
  onTestFinished(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); vi.useRealTimers(); });
  const handlers = { onOpenCard: vi.fn(), onQuestion: vi.fn(), onWork: vi.fn() };
  const render = (more: Partial<Props> = {}) => act(async () => root.render(<ResultOverview projectId={projectId} snapshot={snapshot} language="en" items={items}
    feed={{ evidence: [] } as unknown as Props['feed']} {...handlers} {...options} {...more} />));
  await render();
  const one = (selector: string) => host.querySelector<HTMLElement>(selector)!;
  const click = (selector: string, label?: string) => act(async () => {
    const found = [...host.querySelectorAll<HTMLButtonElement>(selector)].find(entry => !label || entry.textContent!.includes(label));
    if (!found) throw Error(`No ${selector} ${label ?? ''}`);
    found.click();
  });
  const section = (group: string) => host.querySelector(`.result-day-sections [data-group=${group}]`)?.textContent ?? null;
  const numbers = () => [...host.querySelectorAll('.result-day-numbers button')].map(entry => entry.textContent);
  const card = (id: string) => one(`[data-card=${id}]`);
  return { host, one, click, section, numbers, card, render, studio, items, snapshot, ...handlers };
}

it('says in one sentence and three numbers what is finished, what runs and what waits', async () => {
  const { one, numbers, section, card } = await mount();
  expect(one('h3').textContent).toBe('1 card has been finished today. 4 need you.');
  expect(numbers()).toEqual(['1Finished today', '1Running now', '4Needs you']);
  expect(section('done')).toContain('The game opens with a picture of the island');
  expect(section('done')).not.toMatch(/Boats|Saving/);
  expect(section('running')).toContain('Mira has been working on it for 18 min');
  expect(section('running')).toContain('Task of Day and night');
  // The sentence leads, the title of the card stays readable below it.
  const hats = card('hats');
  expect(hats.querySelector('h5')!.textContent).toBe('Players can buy hats in the shop now');
  for (const text of ['Shop system v2', 'Eight hats', 'Own prices', '+1', 'Still openThe hats have no pictures yet', 'Built, not in the project yet', currentCard]) expect(hats.textContent).toContain(text);
  expect(hats.textContent).not.toMatch(/Fourth point|buyHat|npm test/);
});

it('shows the work and what the review said about it, never the review as work that changed nothing', async () => {
  const read = (id: string, end: number, review: SessionReview['verdict'], report: string): Run => ({ id, card: 'hats', title: 'Shop system v2', end, review, report });
  const released = await mount({}, {}, [...runs, read('second', 6, 'released', 'Nothing blocks the shop.'), read('first', 9, 'refused', 'Hats cost nothing.')]);
  const hats = released.card('hats');
  for (const text of ['Players can buy hats in the shop now', 'Mira', 'Built, not in the project yet', 'Reviewed and released by Noor']) expect(hats.textContent).toContain(text);
  expect(hats.textContent).not.toMatch(/changed nothing|not released/);
  expect(released.numbers()).toEqual(['1Finished today', '1Running now', '4Needs you']);
  await released.click('[data-card=hats] button', 'Take a look');
  const detail = released.one('.result-detail').textContent!;
  expect(detail).toContain('Independent reviewReviewed and released by Noor');
  expect(detail).toContain('Nothing blocks the shop.');
  expect(detail).not.toContain('Hats cost nothing.');
});

it('does not offer to adopt what the review refused, and lets a correction after it count again', async () => {
  const refused: Run = { id: 'look', card: 'talk', title: 'NPC talk', end: 45, review: 'refused', report: 'Nobody answers.' };
  const names = (view: Awaited<ReturnType<typeof mount>>) => [...view.card('talk').querySelectorAll('button')].map(entry => entry.textContent);
  const before = await mount({}, {}, runs), after = await mount({}, {}, [...runs, refused]);
  expect(names(before)).toContain('Adopt');
  expect(names(after)).not.toContain('Adopt');
  expect(after.card('talk').textContent).toContain('Reviewed by Noor, but not released');
  const fixed = await mount({}, {}, [...runs, refused, { id: 'again', card: 'talk', title: 'NPC talk', end: 30 }]);
  expect(names(fixed)).toContain('Adopt');
  expect(fixed.card('talk').textContent).not.toContain('Noor');
});

it('names a test only after it ran on this work', async () => {
  const stale = await mount({}, { designCheck: vi.fn(async () => cardCheck('passed', false)) });
  expect(stale.card('hats').textContent).not.toContain('Test');
  expect(stale.studio.designCheck).toHaveBeenCalledExactlyOnceWith({ action: 'card', projectId, cardId: 'hats' });
  const older = await mount({}, { designCheck: vi.fn(async () => cardCheck('passed', true, ago(19))) });
  expect(older.card('hats').textContent).toContain('Work changed. Check again.');
  const failed = await mount({}, { designCheck: vi.fn(async () => cardCheck('failed', true)) });
  expect(failed.card('hats').textContent).toContain('Current card test failed');
  expect([...failed.card('hats').querySelectorAll('button')].map(entry => entry.textContent)).toEqual(['Take a look', 'Request a change']);
});

it('rejects a test for a different project or card and a test without a valid start or run end', async () => {
  const valid = cardCheck('passed', true);
  for (const answer of [{ ...valid, projectId: 'other' }, { ...valid, cardId: 'rain' },
    { ...valid, test: { state: 'passed', current: true } }, cardCheck('passed', true, 'unknown')]) {
    const { card, click, one } = await mount({}, { designCheck: vi.fn(async () => answer) });
    expect(card('hats').textContent).not.toMatch(/test passed/i);
    await click('[data-card=hats] button', 'Take a look');
    expect(one('.result-proofs').textContent).not.toMatch(/test passed/i);
  }
  const v = await mount();
  expect(v.card('hats').textContent).toContain(currentCard);
  await v.render({ snapshot: { ...v.snapshot, sessions: v.snapshot.sessions.map(session => ({ ...session, endedAt: null })) } });
  expect(v.card('hats').textContent).not.toMatch(/test passed/i);
});

it('says the same about a test in full as on the card, and names a missing one only once it has looked', async () => {
  localStorage.setItem('branchloom:result-details', 'on');
  onTestFinished(() => localStorage.clear());
  const checks = async (id: string, api: object) => {
    const { click, host } = await mount({}, api);
    // The list opens on its newest card, here the one with the hats.
    await (id === 'hats' ? click('.result-day-list') : click(`[data-card=${id}] button`, 'Take a look'));
    return [...host.querySelectorAll('.result-technical section')].find(entry => entry.querySelector('h4')?.textContent === 'Checks')?.textContent;
  };
  const last = (state: string, current: boolean | null) => ({ designCheck: vi.fn(async () => cardCheck(state, current)) });
  expect(await checks('hats', {})).toBe('Checks' + currentCard);
  expect(await checks('hats', last('running', true))).toBe('ChecksCard test running. Version at the end of the run unconfirmed.');
  expect(await checks('hats', last('failed', false))).toBe('ChecksTest failedThe card has changed since this test.');
  expect(await checks('hats', { designCheck: vi.fn(async () => { throw Error('Git'); }) })).toBeUndefined();
  expect(await checks('talk', {})).toBe('ChecksNo check recorded for this run');
  expect(await checks('hats', { runResults: vi.fn(async () => { throw Error('Git'); }) })).toBeUndefined();
});

it('knows the test of the line, also after the adoption, and takes the newest that fits', async () => {
  const heads = { cardId: 'hats', sourceHead: 'b', targetHead: 'project', cardFingerprint: 'same-card' };
  const line = (state: string, head = 'b') => ({ queue: [{ id: 1, projectId, sourceKind: 'local-run', state, integratedHead: state === 'integrated' ? head : null, ...heads }] as unknown as Props['queue'] });
  const proof = (test: object | null) => ({ integrationEvidence: vi.fn(async () => ({ configuredScript: 'check', review: null, test })) });
  const untested = runs.map(({ tested: _, ...run }) => run);
  const shown = async (options: Partial<Props>, api: object, list = untested) => {
    const { click, one } = await mount(options, api, list);
    await click('[data-card=hats] button', 'Take a look');
    return one('.result-proofs').textContent;
  };
  expect(await shown(line('ready'), proof({ state: 'passed', current: true, startedAt: ago(5), ...heads }))).toBe('Test passed');
  const adopted = { state: 'passed', current: false, startedAt: ago(5), ...heads };
  expect(await shown(line('integrated'), proof({ ...adopted, adoptedCurrent: true }))).toBe('Test passed');
  const earlier = 'Earlier test passed. Check the current version again.';
  expect(await shown(line('integrated'), proof(adopted))).toBe(earlier);
  expect(await shown(line('integrated', 'merged'), proof({ ...adopted, adoptedCurrent: true }))).toBe(earlier);
  expect(await shown(line('integrated'), proof({ ...adopted, adoptedCurrent: false }), runs)).toBe(earlier);
  expect(await shown(line('integrated'), proof({ state: 'passed', current: false, startedAt: ago(5), ...heads, sourceHead: 'older' }))).toBe('Work changed. Check again.');
  expect(await shown(line('integrated'), proof({ state: 'passed', current: false, startedAt: ago(5), ...heads, cardFingerprint: 'different' }))).toBe('Work changed. Check again.');
  expect(await shown(line('ready'), proof({ state: 'passed', current: true, startedAt: ago(20), ...heads }))).toBe('Work changed. Check again.');
  expect(await shown(line('ready'), proof({ state: 'interrupted', current: true, startedAt: ago(5), ...heads }))).toBe('No test recorded');
  const own = (startedAt: string) => ({ designCheck: vi.fn(async () => cardCheck('failed', true, startedAt)) });
  const passed = proof({ state: 'passed', current: true, startedAt: ago(5), ...heads });
  expect(await shown(line('ready'), { ...passed, ...own(ago(2)) }, runs)).toBe('Current card test failed. Version at the end of the run unconfirmed.');
  expect(await shown(line('ready'), { ...passed, ...own(ago(8)) }, runs)).toBe('Test passed');
});

it('marks a historic test and human review after an edit, even with an unchanged source folder', async () => {
  const heads = { cardId: 'hats', sourceHead: 'b', targetHead: 'project', cardFingerprint: 'same-card' };
  const queue = [{ id: 1, projectId, sourceKind: 'local-run', state: 'integrated', integratedHead: 'b', reviewMode: 'human', ...heads }] as unknown as Props['queue'];
  let adoptedCurrent = true;
  const { click, one, render } = await mount({ queue }, { integrationEvidence: vi.fn(async () => ({
    test: { ...heads, state: 'passed', startedAt: ago(3), current: false, adoptedCurrent },
    review: { ...heads, reviewedAt: ago(4), current: false, adoptedCurrent },
  })) });
  await click('[data-card=hats] button', 'Take a look');
  expect(one('.result-evidence').querySelector('[data-state=passed]')).not.toBeNull();
  expect(one('.result-evidence').textContent).toContain(resultDayText('en')('reviewedChange'));
  adoptedCurrent = false;
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  for (const language of ['en', 'de', 'fr', 'ru', 'zh-CN'] as const) {
    await render({ language });
    const panel = one('.result-evidence'), text = resultDayText(language);
    expect(panel.textContent).toContain(text('earlierPass'));
    expect(panel.textContent).toContain(text('earlierReview'));
    expect(panel.querySelector('[data-state=passed]')).toBeNull();
    expect(panel.textContent).not.toContain(text('reviewedChange'));
  }
});

it('separates a report, a change, a test, a picture and a human review in every language', async () => {
  const { click, one, render } = await mount({}, pictureApi());
  await click('[data-card=hats] button', 'Take a look');
  const panel = () => one('.result-evidence');
  expect([...panel().querySelectorAll('dt')].map(e => e.textContent)).toEqual(['Report', 'Change', 'Functional test', 'Preview', 'Acceptance']);
  expect([...panel().querySelectorAll('dd')].map(e => e.textContent)).toEqual(['Mira', '1\u00a0file', currentCard, 'Picture available. Version unconfirmed.', 'No human acceptance recorded']);
  for (const language of ['de', 'fr', 'ru', 'zh-CN'] as const) {
    await render({ language });
    const text = resultDayText(language);
    expect([...panel().querySelectorAll('dt')].map(e => e.textContent)).toEqual([text('runMessage'), text('change'), text('functionCheck'), text('preview'), text('acceptance')]);
    expect(panel().textContent).toContain(text('noAcceptance'));
    expect(panel().textContent).toContain(text('runVersionUnknown'));
    expect(panel().querySelector('[data-state=passed]')).toBeNull();
  }
});

it('never upgrades a matching quote, a browser report or a previous version to a passing test', async () => {
  const proof = { sessionId: 'hats', agentName: 'Mira', outdated: false, at: ago(12),
    points: [{ text: 'Checkout works', state: 'shown', source: 'file', where: 'shop.ts', words: 'const label = "Paid"' }] };
  const get = vi.fn(async () => proof);
  const v = await mount({}, { cardProof: get, designCheck: vi.fn(async () => cardCheck('passed', false)) });
  const forRun = (sessionId: string) => v.render({ snapshot: { ...v.snapshot, proofCounts: { hats: { sessionId, shown: 1, of: 1 } } },
    items: v.items.map(item => item.cardId === 'hats' ? { ...item, qaReportId: 'report' } : item) });
  await forRun('earlier');
  expect(v.card('hats').querySelectorAll('.result-proof[data-state=source]')).toHaveLength(1);
  await forRun('hats');
  expect(v.card('hats').querySelectorAll('.result-proof[data-state=source]')).toHaveLength(2);
  expect(v.card('hats').querySelector('.result-proof[data-state=passed]')).toBeNull();
  await v.click('[data-card=hats] button', 'Take a look');
  expect(v.one('.result-evidence').textContent).toContain('Work changed. Check again.');
  expect(v.one('.point-proof-list')?.textContent).toContain('shop.ts');
  await forRun('earlier');
  expect(v.host.querySelector('.point-proof-list')).toBeNull();
});

it('distinguishes a human review of this exact change from trying out the app', async () => {
  const heads = { cardId: 'hats', sourceHead: 'b', targetHead: 'project', cardFingerprint: 'same-card' };
  const queue = [{ id: 1, projectId, sourceKind: 'local-run', state: 'ready', ...heads }] as unknown as Props['queue'];
  const { click, one } = await mount({ queue }, { integrationEvidence: vi.fn(async () => ({
    test: null, review: { ...heads, current: true, reviewedAt: ago(2) },
  })) });
  await click('[data-card=hats] button', 'Take a look');
  expect(one('.result-evidence').textContent).toContain('A person reviewed the change. Hands-on testing is unconfirmed.');
});

it('shows a test that ends while the page is open', async () => {
  const visible = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  onTestFinished(() => visible.mockRestore());
  let testedAt: string | null = null, state = 'failed';
  const { card, studio } = await mount({}, { deviceRuns: vi.fn(async () => ({ testedAt })), designCheck: vi.fn(async () => cardCheck(state, true)) });
  const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  expect(card('hats').textContent).toContain('Current card test failed');
  await wait(20_000);
  // Without news Git is left alone.
  expect([studio.runResults, studio.designCheck].map(read => read.mock.calls.length)).toEqual([1, 1]);
  testedAt = ago(0); state = 'passed';
  await wait(5_000);
  expect(card('hats').textContent).toContain(currentCard);
  expect([studio.runResults, studio.designCheck].map(read => read.mock.calls.length)).toEqual([2, 2]);
});

it('invents nothing where the agent left no plain sentence, and repeats no success of a run that broke off', async () => {
  const { card } = await mount();
  expect(card('talk').querySelector('h5')!.textContent).toBe('NPC talk');
  expect(card('talk').querySelector('.result-day-teaser')!.textContent).toBe('I added src/npc.lua with the lines.');
  expect(card('rain').textContent).toContain('The agent broke off before it was done');
  expect(card('rain').textContent).toContain('Thunder');
  expect(card('rain').textContent).not.toMatch(/It rains now|Adopt/);
});

it('says when a run at its usage limit goes on, and never calls its work finished', async () => {
  const { one, card, section } = await mount({}, {}, [{ id: 'sea', title: 'Waves', end: 9, said: 'The sea moves now.', limit: { ask: null } }]);
  expect(one('h3').textContent).toBe('Nothing has been finished today. Nothing needs you right now.');
  expect(section('running')).toContain('Usage limit reached. Continues at 15:40');
  expect(card('sea').textContent).not.toMatch(/The sea moves|Adopt/);
});

it('counts what a person finished without an agent and opens that card', async () => {
  const { click, one, section, onOpenCard, host } = await mount({}, {}, runs, [{ id: 'sign', projectId, title: 'Order the sign', description: '', archivedAt: null, completedAt: ago(30) }]);
  expect(one('h3').textContent).toBe('2 cards have been finished today. 4 need you.');
  expect(section('done')).toMatch(/Order the signDone /);
  await click('[data-card=sign] button');
  expect(onOpenCard).toHaveBeenCalledExactlyOnceWith('sign');
  expect(host.querySelector('.result-detail')).toBeNull();
});

it('asks for the answer a run ended without, instead of calling it broken off', async () => {
  const { host, click, onQuestion } = await mount({}, {}, [{ id: 'wood', title: 'Forest', end: 6, state: 'attention', question: true, said: 'The forest stands.' }]);
  expect(host.textContent).toContain('Should it play at night?');
  expect(host.textContent).not.toContain('broke off');
  await click('button', 'Answer');
  expect(onQuestion).toHaveBeenCalledExactlyOnceWith('ask');
});

it('puts a question first and leads to its answer', async () => {
  const { one, click, onQuestion, onOpenCard } = await mount();
  expect(one('.result-day-sections li').textContent).toContain('Should it play at night?Mira is asking you');
  await click('[data-card=music] button', 'Answer');
  expect(onQuestion).toHaveBeenCalledExactlyOnceWith('ask');
  await click('[data-card=music] button', 'Open card');
  expect(onOpenCard).toHaveBeenCalledExactlyOnceWith('music');
});

it('shows only the cards behind a number, and everything again after a second click', async () => {
  const { click, section, host } = await mount();
  await click('.result-day-numbers [data-group=needs]');
  expect(section('needs')).toContain('Rain effect');
  expect([section('done'), section('running')]).toEqual([null, null]);
  expect(host.querySelectorAll('.result-day-numbers [aria-pressed=true]')).toHaveLength(1);
  await click('.result-day-numbers [data-group=needs]');
  expect(section('done')).toBeTruthy();
});

it('looks back at yesterday, this week and everything', async () => {
  const { click, one, section, numbers } = await mount();
  await click('.result-day-periods button', 'Yesterday');
  expect(one('h3').textContent).toBe('1 card was finished yesterday.');
  expect(section('done')).toContain('Boats no longer tip over');
  expect(section('needs')).toBeNull();
  await click('.result-day-periods button', 'This week');
  expect(numbers()[0]).toBe('2Finished this week');
  await click('.result-day-periods button', 'Older too');
  // Older runs may be missing, so this is no total.
  expect(one('h3').textContent).toBe('3 finished cards are listed here.');
  // Without a sentence of the agent, the title of the card stays.
  expect(section('done')).toContain('Saving');
  await click('.result-day-numbers [data-group=done]');
  expect(one('.result-day-periods [aria-pressed=true]').textContent).toBe('Today');
});

it('offers the last results on a day without any, and turns the day at midnight', async () => {
  const { one, click, render } = await mount({}, {}, runs.filter(run => run.stage));
  await act(async () => { vi.setSystemTime(new Date(2026, 2, 5, 0, 1)); vi.advanceTimersByTime(60_000); });
  await render();
  expect(one('h3').textContent).toBe('Nothing has been finished today. Nothing needs you right now.');
  expect(one('.result-day-earlier').textContent).toBe('Finished yesterday: 1');
  await click('.result-day-earlier button');
  expect(one('.result-day-sections').textContent).toContain('The game opens with a picture of the island');
});

it('opens a card in full, keeps Git and code behind one click and returns to the same place', async () => {
  const { click, one, host } = await mount();
  await click('[data-card=hats] button', 'Take a look');
  const detail = one('.result-detail'), technical = one('.result-technical') as HTMLDetailsElement;
  expect(detail.querySelector('h3')!.textContent).toBe('Players can buy hats in the shop now');
  expect(document.activeElement).toBe(detail.querySelector('h3'));
  expect(technical.open).toBe(false);
  expect(technical.textContent).toMatch(/View changes.*buyHat\(\).*npm test/);
  const visible = detail.textContent!.replace(technical.textContent!, '');
  expect(visible).toMatch(/Newaccording to Mira.*Fourth point.*Still open.*no pictures yet.*Current card test passed/);
  expect(visible).not.toMatch(/buyHat|npm test/);
  await click('.result-back');
  expect(host.querySelector('.result-detail')).toBeNull();
  expect(document.activeElement?.closest('[data-card]')?.getAttribute('data-card')).toBe('hats');
});

it('remembers who wants to see Git and code', async () => {
  onTestFinished(() => localStorage.clear());
  const first = await mount();
  await first.click('[data-card=hats] button', 'Take a look');
  await act(async () => first.one('.result-technical > summary').click());
  await vi.waitFor(() => expect(localStorage.getItem('branchloom:result-details')).toBe('on'));
  const second = await mount();
  await second.click('[data-card=talk] button', 'Take a look');
  expect((second.one('.result-technical') as HTMLDetailsElement).open).toBe(true);
});

it('waits for every source before it says that there is nothing', async () => {
  const { host, render } = await mount({ feed: { evidence: [], loading: true } as unknown as Props['feed'] }, {}, []);
  expect(host.textContent).not.toContain('No results yet');
  expect(host.querySelector('[role=status]')).toBeTruthy();
  await render({ feed: { evidence: [] } as unknown as Props['feed'] });
  expect(host.textContent).toContain('No results yet');
});

it('separates what waits for this person from the rest of the team and filters by person', async () => {
  const remote = { workspaceId: 'space', projectId, expectedMemberId: 'me' };
  const run = (runId: string, personId: string, agentName: string, more: Partial<AgentFeedItem>) => ({ id: runId, source: 'team', runId, projectId, cardId: runId, cardTitle: `Card ${runId}`,
    agentName, personId, at: ago(20), state: 'finished', label: 'Ended with an error', ...more }) as AgentFeedItem;
  const items = [run('mine', 'me', 'Maja', { state: 'attention' }), run('theirs', 'nino', 'Nino', { state: 'attention' }), run('hats', 'nino', 'Nino', {}), run('secret', 'nino', 'Nino', { canOpenCard: false })];
  const teamRunHandoff = vi.fn(async ({ cardId }: { cardId: string }) => ({ runId: cardId, notes: { new: `Sentence of ${cardId}.`, use: '', checked: '', open: '' }, git: null }));
  const { section, click, one, numbers, host } = await mount({ remote, snapshot: null, items, feed: { evidence: [], pulse: { team: remote } } as unknown as Props['feed'],
    teamHistory: { scope: remote, resultCards: items.map(({ cardId, cardTitle }) => ({ id: cardId, title: cardTitle, revision: 1 })), entries: [] as unknown[] } as Props['teamHistory'] }, { teamRunHandoff });
  expect(section('needs')).toContain('Card mine');
  expect(section('needs')).toContain('Ended with an error');
  expect(section('others')).toContain('Card theirs');
  expect(section('done')).toContain('Sentence of hats');
  expect(host.textContent).not.toContain('secret');
  expect(teamRunHandoff).toHaveBeenCalledTimes(3);
  expect([...host.querySelectorAll('.filter-choice button')].map(entry => entry.textContent)).toEqual(expect.arrayContaining(['You', 'Nino']));
  await click('.filter-choice button', 'Nino');
  expect(section('needs')).toBeNull();
  expect(numbers()).toEqual(['1Finished today', '0Running now', '0Needs you']);
  await act(async () => one('.active-filter').click());
  expect(section('needs')).toContain('Card mine');
});

it('puts the finished work of a colleague before the owner of a cloud project until it is decided', async () => {
  const remote = { workspaceId: 'space', projectId, expectedMemberId: 'me' };
  const items = ['open', 'taken', 'refused', 'older', 'broken'].map(id => ({ id, source: 'team', runId: id, projectId, cardId: id, cardTitle: `Card ${id}`, agentName: 'Nino', personId: 'nino', at: ago(20),
    state: id === 'broken' ? 'attention' : 'finished', label: 'Done' }) as AgentFeedItem);
  const result = (runId: string, decision: string | null) => ({ transferId: `transfer ${runId}`, runId, memberId: 'nino', receivedAt: ago(15), decision });
  const results: Record<string, object> = { open: result('open', null), taken: result('taken', 'adopted'), refused: result('refused', 'declined'), older: result('another run', null) };
  const show = (decidesResults: boolean) => mount({ remote, snapshot: null, items, feed: { evidence: [], pulse: { team: remote } } as unknown as Props['feed'],
    teamHistory: { scope: remote, decidesResults, adoptedAt: new Map(), resultCards: items.map(({ cardId, cardTitle }) => ({ id: cardId, title: cardTitle, revision: 1, lastResult: results[cardId] })), entries: [] as unknown[] } as Props['teamHistory'] });
  const owner = await show(true);
  expect(owner.section('needs') ?? '').toContain('Card open'); expect(owner.section('needs')).toContain('Built, not in the project yet'); expect(owner.section('needs')).not.toMatch(/taken|refused|older|broken/);
  expect(owner.section('done')).toContain('Card taken'); expect(owner.section('done')).toContain('Card refused'); expect(owner.section('done')).toContain('Card older'); expect(owner.section('others')).toContain('Card broken');
  await owner.click('[data-card=open] button', 'Adopt');
  // The card holds the comparison and the test, so the decision is made there.
  expect(owner.onOpenCard).toHaveBeenCalledExactlyOnceWith('open', 'transfer open');
  const colleague = await show(false);
  expect(colleague.section('others')).toContain('Card open'); expect(colleague.section('needs')).toBeNull(); expect(colleague.card('open').textContent).not.toContain('Adopt');
});

it('puts the finished work of a colleague before the owner whose own device is the team server as well', async () => {
  const items = ['open', 'taken', 'refused', 'older'].map(id => ({ id, source: 'team', runId: id, projectId, cardId: id, cardTitle: `Card ${id}`, agentName: 'Nino', personId: 'nino', at: ago(20), state: 'finished', label: 'Done' }) as AgentFeedItem);
  const result = (runId: string, decision: string | null) => ({ transferId: `transfer ${runId}`, runId, memberId: 'nino', memberName: 'Nino', receivedAt: ago(15), decision });
  const snapshot = { project: { id: projectId }, agents: [], sessions: [], cards: items.map(({ cardId, cardTitle }) => ({ id: cardId, projectId, title: cardTitle, description: '', archivedAt: null })), team: { workspaceId: 'space', revisions: {} },
    teamResults: { open: result('open', null), taken: result('taken', 'adopted'), refused: result('refused', 'declined'), older: result('another run', null) } } as unknown as ProjectSnapshot;
  const { section, click, onOpenCard, card } = await mount({ items, snapshot, feed: { evidence: [], pulse: { team: { workspaceId: 'space', projectId } } } as unknown as Props['feed'] });
  expect(section('needs') ?? '').toContain('Card open'); expect(section('needs')).toContain('Built, not in the project yet'); expect(section('needs')).not.toMatch(/taken|refused|older/);
  expect(section('done')).toContain('Card taken'); expect(card('taken').textContent).toContain('Adopted'); expect(card('refused').textContent).toContain('Not adopted');
  expect(card('open').textContent).toContain('Nino');
  await click('[data-card=open] button', 'Adopt');
  expect(onOpenCard).toHaveBeenCalledExactlyOnceWith('open', 'transfer open');
});

const shot = (id: string, minutes: number, source = 'page') => ({ id, source, takenAt: ago(minutes) });
const pictures = { hats: { cardId: 'hats', before: shot('old shop', 90, 'person'), after: shot('new shop', 13) }, start: { cardId: 'start', before: shot('grey', 70), after: shot('island', 61, 'studio') }, talk: { cardId: 'talk', after: shot('npc', 51) } };
const pictureApi = () => ({ resultPictures: vi.fn(async () => Object.values(pictures)), resultPicture: vi.fn(async ({ id, small }: { id: string; small?: boolean }) => `data:image/jpeg;base64,${btoa(id + (small ? ' small' : ''))}`) });
const shown = (element: Element) => [...element.querySelectorAll('img')].map(image => [image.alt, atob(image.src.split(',')[1]!)]);

it('puts before and after small at the side of a finished card and asks only once for all of them', async () => {
  const api = pictureApi(), { card, click, one } = await mount({}, api);
  expect(api.resultPictures).toHaveBeenCalledTimes(1);
  expect(api.resultPictures).toHaveBeenCalledWith({ projectId, runs: ['hats', 'rain', 'talk', 'start', 'boats', 'save'].map(id => ({ cardId: id, runId: id })) });
  expect(shown(card('start'))).toEqual([['Before', 'grey small'], ['After', 'island small']]);
  // The whole row stays one button, and a card without a picture gets no empty place.
  expect(card('start').querySelectorAll('button')).toHaveLength(1);
  await click('.result-day-periods button', 'Older too');
  expect(card('boats').querySelector('.result-row-pictures')).toBeNull();
  await click('[data-card=start] button');
  const large = [...one('.result-pictures').children].map(entry => entry.textContent);
  expect(large[0]).toMatch(/^BeforeCheck in the browser/); expect(large[1]).toMatch(/^AfterBy the agent in Roblox Studio/);
  expect(shown(one('.result-pictures'))).toEqual([['Before', 'grey'], ['After', 'island']]);
  await click('.result-pictures button', 'After');
  expect(shown(one('.result-pictures'))).toEqual([['After', 'island']]);
});

it('says who took the picture from before, and shows a lone picture without calling it after', async () => {
  const { card, click, one } = await mount({}, pictureApi());
  expect(card('hats').querySelector('.result-day-pictures')!.textContent).toBe('BeforeAfter');
  expect(card('talk').querySelector('.result-day-pictures')!.textContent).toBe('');
  expect(card('talk').querySelector('.result-day-pictures')!.getAttribute('aria-label')).toBe('Take a look: How it looks now');
  await click('[data-card=hats] button', 'Take a look');
  expect(one('.result-pictures').textContent).toContain('BeforeBy you while testing');
});

it('leaves no trace of a picture that is gone, and none when the pictures cannot be read', async () => {
  const api = pictureApi();
  api.resultPicture.mockImplementation(async ({ id }) => { if (id === 'grey') throw Error('gone'); return 'data:image/jpeg;base64,QQ=='; });
  const { card } = await mount({}, api);
  expect(card('start').querySelectorAll('.result-picture')).toHaveLength(1);
  const failing = await mount({}, { resultPictures: vi.fn(async () => { throw Error('closed'); }) });
  expect(failing.card('start').textContent).toContain('The game opens');
  expect(failing.host.querySelector('.result-picture')).toBeNull();
});

it('asks in a team only for the runs of this member', async () => {
  const remote = { workspaceId: 'space', projectId, expectedMemberId: 'me' }, api = pictureApi();
  await mount({ remote, snapshot: null, items: [{ id: 'a', source: 'team', runId: 'run a', projectId, cardId: 'a', cardTitle: 'Card a', agentName: 'You', personId: 'me', at: ago(20), state: 'finished', label: 'Done' } as AgentFeedItem],
    feed: { evidence: [], pulse: { team: remote } } as unknown as Props['feed'], teamHistory: { scope: remote, resultCards: [{ id: 'a', title: 'Card a', revision: 1 }], entries: [] as unknown[] } as Props['teamHistory'] }, api);
  expect(api.resultPictures).toHaveBeenLastCalledWith({ projectId, team: { workspaceId: 'space', memberId: 'me' }, runs: [{ cardId: 'a', runId: 'run a' }] });
});

it('opens the small pictures of a card in the same place', async () => {
  const api = pictureApi();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); vi.stubGlobal('studio', api);
  const host = document.body.appendChild(document.createElement('div')), root = createRoot(host);
  onTestFinished(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  await act(async () => root.render(<CardPictures scope={{ projectId }} cardId="hats" runId="hats" language="en" />));
  expect(host.textContent).toBe('BeforeAfter');
  await act(async () => host.querySelector('button')!.click());
  expect(shown(host)).toEqual([['Before', 'old shop'], ['After', 'new shop']]);
  expect(document.activeElement?.textContent).toBe('Show small again');
  await act(async () => (document.activeElement as HTMLElement).click());
  expect(host.textContent).toBe('BeforeAfter');
  api.resultPictures.mockRejectedValueOnce(new Error('no pictures on this version'));
  await act(async () => root.render(<CardPictures scope={{ projectId }} cardId="hats" runId="next" language="en" />));
  expect(host.innerHTML).toBe('');
  await act(async () => root.render(<CardPictures scope={{ projectId }} cardId="boats" runId="boats" language="en" />));
  expect(host.innerHTML).toBe('');
});

it('opens where the report about a pause points: at everything since then, or at one card', async () => {
  const since = now.getTime() - DAY * 60_000 - 60_000;
  const all = await mount({ start: { since } });
  expect(all.one('h3').textContent).toBe('2 cards have been finished since last time. 4 need you.');
  expect([...all.host.querySelectorAll('.result-day-periods button')].map(entry => [entry.textContent, entry.getAttribute('aria-pressed')])[0]).toEqual(['Since last time', 'true']);
  expect(all.numbers()).toEqual(['2Finished since then', '1Running now', '4Needs you']);
  expect(all.section('done')).toMatch(/picture of the island.*Boats no longer/);
  expect(all.section('done')).not.toContain('Saving');
  // A second click on a number leads back to the same look.
  await all.click('.result-day-numbers button', 'Needs you');
  expect(all.section('done')).toBeNull();
  await all.click('.result-day-numbers button', 'Needs you');
  expect(all.section('done')).toContain('Boats no longer');
  await all.click('.result-day-periods button', 'Today');
  expect(all.section('done')).not.toContain('Boats');
  const single = await mount({ start: { since, cardId: 'hats' } });
  expect(single.one('.result-overview').textContent).toContain('Shop system v2');
  expect(single.one('.result-day').closest('[hidden]')).not.toBeNull();
  await single.click('button', 'Back');
  expect(single.one('h3').textContent).toContain('since last time');
  // Without a pause nobody sees the word for it.
  expect((await mount()).one('.result-day-periods').textContent).not.toContain('last time');
});

it('has every text in five languages', () => {
  for (const language of ['de', 'en', 'fr', 'zh-CN', 'ru'] as const) {
    for (const period of resultPeriods) {
      expect(periodText(period, language)).toBeTruthy();
      expect(sectionText('done', period, language)).toBeTruthy();
      for (const count of [0, 1, 2, 5, 21]) expect(daySentence(language, period, count, count)).toMatch(count ? new RegExp(String(count)) : /[.。]$/);
    }
    expect(reasonText('failed', language)).toBeTruthy();
    expect(resultDayText(language)('works', 'Mira', '4 min')).toMatch(/Mira.*4 min/);
  }
  expect(daySentence('de', 'today', 5, 2)).toBe('Heute sind 5 Karten fertig geworden. 2 brauchen dich.');
  expect(daySentence('de', 'today', 1, 1)).toBe('Heute ist 1 Karte fertig geworden. 1 braucht dich.');
  expect(daySentence('de', 'yesterday', 0, 3)).toBe('Gestern ist nichts fertig geworden.');
  expect(daySentence('de', 'away', 2, 1)).toBe('Seit dem letzten Mal sind 2 Karten fertig geworden. 1 braucht dich.');
});

type View = import('../../src/shared/run-explanation').RunExplanationView;
const readers = [{ id: 'nora', name: 'Nora' }, { id: 'milo', name: 'Milo' }], nobody: View = { explanation: null, asking: false, readers, readerId: 'nora' };
const plain: View = { ...nobody, explanation: { did: ['You can buy hats now.', 'The shop shows eight of them.'], why: ['You asked for something to spend coins on.'], sources: ['card', 'report', 'changes'], by: 'Nora', at: ago(1) } };
/** Answers a question only when the test says so. */
function explainApi(saved: View = nobody) {
  const waiting: Array<(view: View) => void> = [];
  const runExplanation = vi.fn(async ({ action }: { action: string }): Promise<View> => action === 'ask' ? new Promise(done => { waiting.push(done); }) : saved);
  return { runExplanation, answer: (view: View) => act(async () => waiting.shift()!(view)), asks: () => runExplanation.mock.calls.filter(([{ action }]) => action === 'ask').map(([call]) => call) };
}

it('explains a waiting card in plain words after one click, and never before it', async () => {
  const { runExplanation, answer, asks } = explainApi(), { click, one, host } = await mount({}, { runExplanation });
  // Looking at the page asks nobody.
  expect(runExplanation).not.toHaveBeenCalled();
  expect(one('[data-card=hats] button[title*=tokens]').textContent).toBe('Explain this to me');
  await click('[data-card=hats] button', 'Explain this to me');
  expect(asks()).toEqual([{ projectId, cardId: 'hats', runId: 'hats', language: 'en', action: 'ask' }]);
  expect(one('.run-explanation').textContent).toContain('An agent is reading the task, the report and the changes.');
  await answer(plain);
  expect(one('.run-explanation').textContent).toMatch(/^In plain wordsaccording to NoraYou can buy hats now\. The shop shows eight of them\.WhyYou asked for something to spend coins on\.Written from: task of the card, report of the agent, changes to the project\. /);
  // The same button folds it away and brings it back. Neither asks again.
  expect(one('.result-explain').getAttribute('aria-expanded')).toBe('true');
  await click('.result-explain'); expect(host.querySelector('.run-explanation')).toBeNull();
  await click('.result-explain'); expect(one('.run-explanation').textContent).toContain('You can buy hats now.');
  expect(asks()).toHaveLength(1);
});

it('offers the same for finished work and shows a saved text at once', async () => {
  const fresh = explainApi(), first = await mount({}, { runExplanation: fresh.runExplanation });
  await first.click('[data-card=start] button');
  expect(fresh.runExplanation.mock.calls.map(([{ action }]) => action)).toEqual(['read']);
  expect(first.one('.result-explain').textContent).toBe('Explain this to me'); expect(first.host.querySelector('.run-explanation')).toBeNull();
  const known = explainApi({ ...plain, explanation: { ...plain.explanation!, why: [] } }), second = await mount({}, { runExplanation: known.runExplanation });
  await second.click('[data-card=start] button');
  expect(second.one('.run-explanation').textContent).toContain('WhyNobody wrote down why this was done.');
  expect(second.one('.result-explain').title).toBe('');
  expect(known.asks()).toEqual([]);
});

it('can be stopped, and says what went wrong with another agent to ask', async () => {
  const { runExplanation, answer, asks } = explainApi(), { click, one, host } = await mount({}, { runExplanation });
  await click('[data-card=hats] button', 'Explain this to me');
  await click('.run-explanation button', 'Cancel');
  expect(runExplanation).toHaveBeenLastCalledWith({ projectId, cardId: 'hats', runId: 'hats', language: 'en', action: 'stop' });
  expect(host.querySelector('.run-explanation')).toBeNull(); expect(document.activeElement).toBe(one('.result-explain'));
  await answer(nobody);
  await click('.result-explain');
  await answer({ ...nobody, failure: { by: 'Nora', message: 'The usage limit of Claude Code is reached.' } });
  expect(one('.run-explanation').textContent).toContain('This could not be explained right now. '); expect(one('.run-explanation').textContent).toContain('limit');
  const select = one('.run-explanation select') as HTMLSelectElement;
  await act(async () => { select.value = 'milo'; select.dispatchEvent(new Event('change', { bubbles: true })); });
  await click('.run-explanation button', 'Try again');
  expect(asks().at(-1)).toMatchObject({ readerId: 'milo' }); expect(one('.run-explanation').textContent).toContain('Milo is reading');
  await answer({ ...nobody, nothing: true });
  expect(one('.run-explanation').textContent).toBe('In plain wordsThis result has neither a report nor any changes. So there is nothing on record that could be explained.');
  await click('.result-explain'); await click('.result-explain');
  await answer({ explanation: null, asking: false, readers: [], readerId: null, failure: { by: '', message: 'No agent' } });
  expect(one('.run-explanation').textContent).toBe('In plain wordsThis needs an enabled agent with Claude Code or Codex.');
});

it('waits for an answer that is already on its way, and does not ask by itself for a later run', async () => {
  const { runExplanation, answer, asks } = explainApi({ ...nobody, asking: true }), { click, one } = await mount({}, { runExplanation });
  await click('[data-card=start] button');
  expect(one('.run-explanation').textContent).toContain('is reading'); expect(asks()).toHaveLength(1);
  await answer(plain); expect(one('.run-explanation').textContent).toContain('You can buy hats now.');

  const other = explainApi(), page = await mount({}, { runExplanation: other.runExplanation });
  await page.click('[data-card=hats] button', 'Explain this to me');
  // The card gets another run while the person still reads. Its text would cost again, so nobody asks for it.
  await page.render({ items: page.items.map(item => item.id === 'hats' ? { ...item, id: 'hats 2', sessionId: 'hats 2', at: ago(1) } : item),
    snapshot: { ...page.snapshot, sessions: page.snapshot.sessions.map(session => session.id === 'hats' ? { ...session, id: 'hats 2', startedAt: ago(3), endedAt: ago(1) } : session) } });
  expect(other.runExplanation).toHaveBeenLastCalledWith(expect.objectContaining({ runId: 'hats 2', action: 'read' }));
  expect(other.asks()).toHaveLength(1);
});

it('explains runs of the team with the state of their card, and offers nothing to read where the rights are missing', async () => {
  const remote = { workspaceId: 'space', projectId, expectedMemberId: 'me' }, { runExplanation, asks } = explainApi();
  const show = (teamRunHandoff: () => Promise<unknown>) => mount({ remote, snapshot: null, items: [{ id: 'a', source: 'team', runId: 'run a', projectId, cardId: 'a', cardTitle: 'Card a', agentName: 'Mila', personId: 'mila', at: ago(20), state: 'attention', label: 'Broke off' } as AgentFeedItem],
    feed: { evidence: [], pulse: { team: remote } } as unknown as Props['feed'], teamHistory: { scope: remote, resultCards: [{ id: 'a', title: 'Card a', revision: 4 }], entries: [] as unknown[] } as Props['teamHistory'] }, { runExplanation, teamRunHandoff });
  const allowed = await show(async () => null);
  await allowed.click('[data-card=a] button', 'Explain this to me');
  expect(asks()).toEqual([{ projectId, team: { workspaceId: 'space', memberId: 'me' }, cardId: 'a', runId: 'run a', revision: 4, language: 'en', action: 'ask' }]);
  const refused = await show(async () => { throw Error('Access denied'); });
  expect(refused.card('a').textContent).not.toContain('Explain this to me');
});

it('shows an agent that does not get on under what needs the person, with what shows it', async () => {
  const page = await mount();
  const items = page.items.map(item => item.id === 'night' ? { ...item, label: 'Has gone quiet', stuck: { since: ago(18), text: 'Nothing new has come from it.' } } : item);
  await page.render({ items });
  expect(page.section('needs')).toContain('Has gone quiet');
  expect(page.section('needs')).toContain('Nothing new has come from it.');
  expect(page.section('needs')).toContain('Day and night');
  await act(async () => { [...page.host.querySelectorAll<HTMLButtonElement>('[data-group=needs] button')].find(button => button.getAttribute('aria-description') === 'Day and night')!.click(); });
  expect(page.onOpenCard).toHaveBeenCalledWith('night');
});

it('tells the owner in the words of the agent what a colleague handed over, where the team runs on this device', async () => {
  const team = { workspaceId: 'space', projectId, expectedMemberId: 'me' };
  const items = ['open', 'refused', 'gone'].map(id => ({ id, source: 'team', runId: `run ${id}`, projectId, cardId: id, cardTitle: `Card ${id}`, agentName: 'Nino', personId: 'nino', at: ago(20), state: 'finished', label: 'Done' }) as AgentFeedItem);
  const result = (id: string, decision: string | null) => ({ transferId: `transfer ${id}`, runId: `run ${id}`, memberId: 'nino', memberName: 'Nino', receivedAt: ago(15), decision });
  const snapshot = { project: { id: projectId }, agents: [], sessions: [], cards: items.map(({ cardId, cardTitle }) => ({ id: cardId, projectId, title: cardTitle, description: '', archivedAt: null })),
    team: { workspaceId: 'space', revisions: { open: 4, refused: 5 } }, teamResults: { open: result('open', null), refused: result('refused', 'declined') } } as unknown as ProjectSnapshot;
  const teamRunHandoff = vi.fn(async ({ cardId }: { cardId: string }) => ({ runId: `run ${cardId}`, notes: { new: `Sentence of ${cardId}.`, use: '', checked: '', open: '' } }));
  const runExplanation = vi.fn(async () => null);
  const v = await mount({ items, snapshot, feed: { evidence: [], pulse: { team } } as unknown as Props['feed'] }, { teamRunHandoff, runExplanation });
  expect(v.section('needs')).toContain('Sentence of open'); expect(v.section('done')).toContain('Sentence of refused');
  // The team server knows nothing about a card without a revision.
  expect(teamRunHandoff.mock.calls.map(([input]) => input)).toEqual([{ ...team, cardId: 'open', expectedRevision: 4 }, { ...team, cardId: 'refused', expectedRevision: 5 }]);
  await v.click('[data-card=open] button', 'Take a look');
  expect(v.one('.result-detail h3').textContent).toBe('Sentence of open');
  await v.click('.result-detail button', 'Explain this to me');
  expect(runExplanation).toHaveBeenLastCalledWith({ projectId, cardId: 'open', runId: 'run open', team: { workspaceId: 'space', memberId: 'me' }, revision: 4, language: 'en', action: 'ask' });
  // The card holds the comparison and the test, so the decision is made there.
  await v.click('.result-detail .primary-button', 'Adopt');
  expect(v.onOpenCard).toHaveBeenCalledExactlyOnceWith('open', 'transfer open');
});

it('offers the adoption of what a colleague handed over also on the page of the result', async () => {
  const remote = { workspaceId: 'space', projectId, expectedMemberId: 'me' };
  const items = [{ id: 'open', source: 'team', runId: 'run', projectId, cardId: 'open', cardTitle: 'Card open', agentName: 'Nino', personId: 'nino', at: ago(20), state: 'finished', label: 'Done' } as AgentFeedItem];
  const show = async (decidesResults: boolean, decision: string | null) => {
    const v = await mount({ remote, snapshot: null, items, feed: { evidence: [], pulse: { team: remote } } as unknown as Props['feed'], teamHistory: { scope: remote, decidesResults, adoptedAt: new Map(),
      resultCards: [{ id: 'open', title: 'Card open', revision: 1, lastResult: { transferId: 'transfer', runId: 'run', memberId: 'nino', receivedAt: ago(15), decision } }], entries: [] as unknown[] } as Props['teamHistory'] });
    await v.click('[data-card=open] button', decision ? 'Card open' : 'Take a look');
    return v;
  };
  const owner = await show(true, null);
  await owner.click('.result-detail .primary-button', 'Adopt');
  expect(owner.onOpenCard).toHaveBeenCalledExactlyOnceWith('open', 'transfer');
  expect((await show(true, 'declined')).host.querySelector('.result-detail .primary-button')).toBeNull();
  // Everybody else reads the page, and the decision is not theirs.
  expect((await show(false, null)).host.querySelector('.result-detail .primary-button')).toBeNull();
});
