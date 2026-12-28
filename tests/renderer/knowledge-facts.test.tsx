// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { MemoryView } from '../../src/renderer/components/MemoryView';
import { factText } from '../../src/renderer/components/knowledge-facts-language';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { LanguagePreference } from '../../src/renderer/language';
import type { ProjectSnapshot } from '../../src/shared/types';

vi.mock('../../src/renderer/components/ProjectKnowledgeMap', () => ({ ProjectKnowledgeMap: () => null }));

const at = '2026-04-04T10:00:00Z', projectId = 'island';
const card = { id: 'rail', title: 'Panorama', description: 'Sunset', projectId, columnId: 'plan', updatedAt: at };
const snapshot = {
  project: { id: projectId, name: 'Train' }, columns: [{ id: 'plan', name: 'Plan' }], cards: [card, { ...card, id: 'train', title: 'Coach' }],
  notes: [{ id: 'note', projectId, title: 'Coast', body: 'Sea views', tags: [], updatedAt: at, createdAt: at }],
  agents: [], sessions: [{ id: 'run', projectId, cardId: card.id, output: '', state: 'exited', endedAt: at }],
  goals: [{ id: 'goal', title: 'Journey', text: 'Ride together', signs: ['Two seats'], cards: [{ cardId: card.id, signs: [0] }], createdAt: at }],
  cardQuestions: { rail: 1 }, proofCounts: { rail: { sessionId: 'run', shown: 1, of: 1 } },
} as unknown as ProjectSnapshot;
const decision = { id: 'note', what: 'Coast', why: 'Sea views', kind: 'note', at, cards: [card] };
const decisions = { current: [decision], replaced: [{ ...decision, id: 'old', what: 'Desert', replaced: { by: decision, at } }],
  drafts: [{ ...decision, projectId, id: 'draft', what: 'What if we used a forest?', words: 'Only discussing' }] };
const proof = { sessionId: 'run', agentName: 'Mira', at, points: [{ state: 'shown', text: 'Panorama', where: 'view.ts', words: 'openView()' }] };

function setup(more = {}) {
  const api = {
    projectDecisions: vi.fn(async () => decisions),
    reviewRules: vi.fn(async () => [{ id: 'rule', projectId, body: 'Clear horizon', enabled: true, sourceKind: 'starter', updatedAt: at },
      { id: 'old', projectId, body: 'Keep blue', enabled: false, sourceKind: 'plan', updatedAt: at }]),
    agentQuestions: vi.fn(async () => [{ id: 'ask', projectId, cardId: card.id, agentName: 'Mira', sessionId: 'run', question: 'How wide?', askedAt: at, cardRevision: 3, currentRevision: 4 }]),
    cardQuestions: vi.fn(async () => ({ cardId: card.id, questions: [{ id: 'q', text: 'Window width?', options: ['Small', 'Large'] }] })),
    cardProof: vi.fn(async () => proof), askLocalKnowledge: vi.fn(), keepDecision: vi.fn(), updateReviewRule: vi.fn(), decideDecisionDraft: vi.fn(),
    projectMemoryIndexStatus: async () => ({ projectId, state: 'idle' }),
    searchProjectMemoryIndex: async () => ({ hits: [] }), refreshProjectMemoryIndex: async () => ({ projectId, state: 'ready' }),
    localKnowledgeModels: async () => [], ...more,
  };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', api);
  const host = document.body.appendChild(document.createElement('div')), root = createRoot(host);
  const onOpenCard = vi.fn(), onOpenSession = vi.fn();
  const render = (data = snapshot, language: LanguagePreference = 'en') => act(async () => root.render(
    <UiLanguageContext.Provider value={language}><MemoryView snapshot={data} mutate={async action => action()}
      onOpenCard={onOpenCard} onOpenSession={onOpenSession} /></UiLanguageContext.Provider>));
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  const click = (selector: string) => act(async () => host.querySelector<HTMLElement>(selector)!.click());
  const open = (id: string) => click('[data-area="' + id + '"]');
  const enter = (selector: string, value: string) => act(async () => {
    const field = host.querySelector<HTMLInputElement | HTMLSelectElement>(selector)!;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event(field.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  });
  const facts = (selector = '') => [...host.querySelectorAll<HTMLElement>('.knowledge-fact' + selector)].map(item => item.querySelector('summary bdi')?.textContent);
  return { host, api, onOpenCard, onOpenSession, render, click, open, enter, facts };
}

it('keeps decisions, proposed changes, questions and evidence distinct and opens only real sources', async () => {
  const f = setup();
  await f.render();
  await f.open('facts');
  expect(f.facts('[data-status=current]')).toEqual(expect.arrayContaining(['Journey', 'Clear horizon', 'Coast']));
  expect(f.facts('[data-status=disabled]')).toEqual(['Keep blue']);
  expect(f.facts('[data-status=replaced]')).toEqual(['Desert']);
  expect(f.facts('[data-status=draft]')).toEqual(['What if we used a forest?']);
  expect(f.facts('[data-status=outdated]')).toEqual(['How wide?']);
  expect(f.facts('[data-status=open]')).toEqual(['Window width?']);
  expect(f.facts('[data-status=located]')).toEqual(['Panorama']);
  expect(f.host.querySelector('[data-status=replaced] dl')!.textContent).toContain('Replaced byCoast');
  expect(f.host.querySelector('[data-status=located]')!.textContent).toContain('view.ts');
  expect(f.api.cardQuestions).toHaveBeenCalledExactlyOnceWith({ action: 'read', projectId, cardId: 'rail' });
  await f.click('[data-status=located] dd button');
  expect(f.onOpenSession).toHaveBeenCalledExactlyOnceWith('run');
  await f.click('[data-status=open] dd button');
  expect(f.onOpenCard).toHaveBeenCalledExactlyOnceWith('rail');
  await f.enter('.knowledge-fact-controls select', 'decision');
  await f.enter('.knowledge-fact-controls select:last-child', 'draft');
  expect(f.facts()).toEqual(['What if we used a forest?']);
  for (const command of [f.api.askLocalKnowledge, f.api.keepDecision, f.api.updateReviewRule, f.api.decideDecisionDraft]) expect(command).not.toHaveBeenCalled();
});

it('uses the same source in the network, its detail, the facts list and local search without sending it to a model', async () => {
  const f = setup();
  await f.render();
  await f.enter('.atlas-search input', 'Sea views');
  expect(f.facts('[data-status=current]')).toContain('Coast');
  await f.enter('.atlas-search input', 'Panorama');
  await f.click('.atlas-hits li button');
  expect(f.host.querySelector('.atlas-detail .knowledge-facts')?.textContent).toContain('Coast');
  expect(f.host.querySelector('.atlas-detail .knowledge-facts')?.textContent).not.toContain('Clear horizon');
  await f.open('facts');
  await f.enter('.knowledge-fact-controls input', 'Sea views');
  expect(f.facts('[data-status=current]')).toEqual(['Coast']);
  await f.open('sources');
  await f.enter('.local-knowledge input[type=search]', 'Sea views');
  expect(f.facts('[data-status=current]')).toEqual(['Coast']);
  expect(f.host.querySelector('.knowledge-facts input[type=checkbox]')).toBeNull();
  expect(f.api.askLocalKnowledge).not.toHaveBeenCalled();
  await f.click('.knowledge-fact[data-status=current] dd button');
  expect(f.host.querySelector('[data-area=notes]')?.getAttribute('aria-current')).toBe('page');
});

it('drops superseded run evidence, other projects and late responses', async () => {
  let finish!: (data: typeof decisions) => void;
  const requests = vi.fn().mockImplementationOnce(() => new Promise(resolve => { finish = resolve; })).mockResolvedValue({ current: [], replaced: [], drafts: [] });
  const f = setup({ projectDecisions: requests, cardProof: async () => ({ ...proof, sessionId: 'earlier' }) });
  await f.render();
  await f.render({ ...snapshot, goals: [], project: { ...snapshot.project, id: 'other' } });
  await f.open('facts');
  await act(async () => finish(decisions));
  expect(f.facts()).toEqual([]);
  expect(f.api.cardQuestions).not.toHaveBeenCalled();
  await f.render(snapshot);
  await f.open('facts');
  expect(f.facts('[data-kind=evidence]')).toEqual([]);
});

it('keeps exact evidence outside the snapshot session window and names the question limit', async () => {
  const f = setup({ agentQuestions: async () => Array.from({ length: 100 }, (_, id) => ({ projectId, id, cardId: 'rail', answerId: 'kept' })) });
  await f.render({ ...snapshot, sessions: [] });
  await f.open('facts');
  expect(f.api.cardProof).toHaveBeenCalledExactlyOnceWith(card.id);
  expect(f.facts('[data-status=located]')).toEqual(['Panorama']);
  expect(f.host.querySelector('[data-status=located] dd')?.textContent).toContain('Mira');
  await f.click('[data-status=located] dd:first-of-type button');
  expect(f.onOpenSession).toHaveBeenCalledExactlyOnceWith('run');
  expect(f.host.textContent).toContain('100 agent questions');
});

it('shows only receivable or paused questions as open and skips passed card questions', async () => {
  const ask = { projectId, cardId: card.id, sessionId: 'run', askedAt: at, cardRevision: 3, currentRevision: 3, delivery: 'open' };
  const f = setup({
    agentQuestions: async () => [
      { ...ask, id: 'a', question: 'Ended?', sessionState: 'exited' },
      { ...ask, id: 'b', question: 'Waiting?', paused: true },
      { ...ask, id: 'c', question: 'Now?', receivable: true },
    ],
    cardQuestions: async () => ({ cardId: card.id, questions: [{ id: 'passed', text: 'Passed?', passed: true, options: [] }] }),
  });
  await f.render();
  await f.open('facts');
  expect(f.facts('[data-status=open]')).toEqual(['Waiting?', 'Now?']);
  expect(f.facts('[data-status=outdated]')).toEqual(['Ended?']);
});

it('keeps details open across output chunks and refreshes without rereading on every chunk', async () => {
  const f = setup();
  await f.render();
  await f.open('facts');
  const detail = f.host.querySelector<HTMLDetailsElement>('[data-status=located]')!;
  detail.open = true;
  await f.render({ ...snapshot, sessions: snapshot.sessions.map(run => ({ ...run, output: 'more' })) });
  expect(f.api.projectDecisions).toHaveBeenCalledTimes(1);
  await f.render({ ...snapshot, project: { ...snapshot.project } });
  expect(f.api.projectDecisions).toHaveBeenCalledTimes(2);
  expect(f.host.querySelector('[data-status=located][open]')).toBe(detail);
});

it('follows the archive filter and suppresses conflicting empty and short search hints', async () => {
  const f = setup();
  await f.render({ ...snapshot, cards: snapshot.cards.map(item => ({ ...item, archivedAt: at })) });
  await f.enter('.atlas-search input', 'Window width');
  expect(f.facts()).toEqual([]);
  await f.click('.atlas-controls .setting-switch');
  expect(f.facts()).toEqual(['Window width?']);
  expect(f.host.textContent).not.toContain('Nothing found');
  await f.open('sources');
  await f.enter('.local-knowledge input[type=search]', 'C');
  expect(f.facts()).toEqual([]);
  expect(f.host.textContent).toContain('Enter at least two');
  await f.enter('.local-knowledge input[type=search]', 'Clear horizon');
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 220)); });
  expect(f.facts()).toEqual(['Clear horizon']);
  expect(f.host.textContent).not.toContain('No matches');
});

it('shows project rules in an otherwise empty network without inventing a graph node', async () => {
  const f = setup({ projectDecisions: async () => ({ current: [], replaced: [], drafts: [] }) });
  await f.render({ ...snapshot, sessions: [], cards: [], goals: [], notes: [] });
  expect(f.facts('[data-status=current]')).toEqual(['Clear horizon']);
  expect(f.host.querySelector('[role=option]')).toBeNull();
});

it.each(['de', 'en', 'fr', 'zh-CN', 'ru'] as const)('shows readable source labels and missing values in %s', async language => {
  const f = setup({ reviewRules: async () => { throw Error('private data'); } });
  await f.render(snapshot, language);
  await f.open('facts');
  const t = factText(language);
  for (const key of ['title', 'source', 'reason', 'scope', 'version', 'partial', 'unknown', 'draft', 'replaced'] as const) expect(f.host.textContent).toContain(t(key));
  expect(f.host.textContent).not.toContain('private data');
});
