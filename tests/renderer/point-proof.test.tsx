// @vitest-environment jsdom
import { act, createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BoardView } from '../../src/renderer/components/BoardView';
import { CardAcceptancePanel } from '../../src/renderer/components/CardAcceptancePanel';
import { ProofList } from '../../src/renderer/components/PointProof';
import { cardText } from '../../src/renderer/components/card-phrases-language';
import { pointProofText } from '../../src/renderer/components/point-proof-language';
import type { LanguagePreference } from '../../src/renderer/language';
import type { CardCriterion } from '../../src/shared/card-acceptance';
import type { CardWatchCheck } from '../../src/shared/manager-watch';
import { proofCount, type CardProof, type ProofPoint } from '../../src/shared/run-proof';
import type { Card, ProjectSnapshot } from '../../src/shared/types';
import { clearShown, leftInGerman, show } from './shown-language';

const stamp = '2028-01-01T10:00:00.000Z', later = '2028-01-01T11:00:00.000Z';
const card = { id: 'till', projectId: 'project', columnId: 'todo', title: 'Till', description: '', priority: 'none', labels: [], position: 0, createdAt: stamp, updatedAt: stamp, archivedAt: null } as Card;
const criterion = (text: string): CardCriterion => ({ id: text, cardId: 'till', text, position: 0, createdAt: stamp, updatedAt: stamp, evidence: [] });
const point = (text: string, more: Partial<ProofPoint> = {}): ProofPoint => ({ criterionId: text, text, state: 'shown', source: 'file', where: 'src/till.ts', words: 'const till = 1;', ...more });
const every: ProofPoint[] = [point('A'), point('B', { source: 'command', where: 'npm test', words: '12 passed' }), point('C', { source: 'picture', where: '', words: 'Seen: the till' }), point('D', { source: 'playtest', where: '', words: 'Seen: a coin' }),
  point('E', { state: 'unproven' }), point('F', { state: 'unproven', source: 'command', where: 'npm run lint', words: '3 problems', why: 'failed' }), point('G', { state: 'unproven', source: 'command', where: 'npm run e2e', words: '' }), point('M', { state: 'unproven', source: 'command', where: 'npm start', words: '', why: 'unseen' }),
  point('H', { state: 'unproven', source: 'picture', where: '', words: '' }), point('I', { state: 'unproven', source: 'playtest', where: '', words: '' }), point('J', { state: 'unproven', source: null, where: '', words: '' }),
  point('K', { state: 'open', source: null, where: '', words: 'Seen: no phone' }), point('L', { state: 'silent', source: null, where: '', words: '' })];
const proofOf = (points: ProofPoint[], more: Partial<CardProof> = {}): CardProof => ({ sessionId: 'run', agentName: 'Mira', at: stamp, outdated: false, points, ...more });

const shown = async (criteria: string[], proof: CardProof | null, { language = 'de' as LanguagePreference, check = null as CardWatchCheck | null, row = card, more = {} } = {}) => {
  let saved = criteria.map(criterion);
  const api = { cardCriteria: async () => saved, cardQaReports: async () => [], listReviewComments: async () => [], cardWatchCheck: async () => check, cardProof: vi.fn(async () => proof), criteriaOverview: async () => ({ open: [], proposals: [], asking: false }),
    createCardCriterion: vi.fn(async ({ text }: { text: string }) => saved = [...saved, criterion(text)]), ...more };
  const host = await show(language, api, <CardAcceptancePanel card={row} agents={[]} count={criteria.length} proofCount={proof && !proof.outdated ? proofCount(proof.points) : undefined} onOpenEvidence={() => undefined} />);
  return { host, api, rows: () => [...host.querySelectorAll<HTMLElement>('.card-acceptance-item')], summary: () => host.querySelector('summary')!.textContent };
};
const icon = (row: Element) => /lucide-([a-z-]+)/.exec(row.querySelector('svg')!.getAttribute('class')!.replace('lucide ', ''))![1];
afterEach(clearShown);

describe('what an agent showed for the points of a card', () => {
  it('distinguishes a missing attachment from a failed check and keeps the count once', async () => {
    const { host, rows, summary } = await shown(['Offers'], proofOf([
      point('Offers', { state: 'unproven', source: 'picture', where: '', words: 'Four prices visible' }),
    ]));
    await vi.waitFor(() => expect(host.querySelectorAll('.point-proof')).toHaveLength(1));
    expect(rows()[0]?.dataset.state).toBe('unproven');
    expect(host.textContent).toContain('Für diesen Lauf ist in Branchloom kein Bild gespeichert.');
    expect(host.textContent).toContain('Four prices visible');
    expect(host.textContent?.match(/Fundstellen für 0 von 1/g)).toHaveLength(1);
    expect(host.textContent).not.toContain('fehlgeschlagen');
    const panel = host.querySelector<HTMLDetailsElement>('.card-acceptance')!;
    await act(async () => { panel.open = false; panel.dispatchEvent(new Event('toggle')); });
    expect(summary()).toBe('Fertig, wenn … (Fundstellen für 0 von 1)');
    await act(async () => { panel.open = true; panel.dispatchEvent(new Event('toggle')); });
    expect(summary()).toBe('Fertig, wenn … (1)');
  });

  it('stands under each point with the place, and never looks like a check of the manager', async () => {
    const { host, rows, summary } = await shown(['A', 'E', 'K'], proofOf([point('A'), point('E', { state: 'unproven' }), point('K', { state: 'open', source: null, where: '', words: 'no phone here' })]));
    await vi.waitFor(() => expect(host.querySelectorAll('.point-proof')).toHaveLength(3));
    expect(summary()).toBe('Fertig, wenn … (3)');
    expect(host.querySelector('.point-proof-head')!.textContent).toMatch(/^Fundstellen für 1 von 3 Mira, /);
    expect(rows().map(row => row.querySelector('.point-proof')!.textContent)).toEqual(['Stelle in src/till.ts gefundenconst till = 1;', 'Nicht belegt. In src/till.ts ist die Stelle nicht zu findenconst till = 1;', 'Noch offen, sagt der Agent: no phone here']);
    expect(rows().map(row => row.dataset.state)).toEqual(['shown', 'unproven', 'open']);
    expect(host.querySelector('[data-state=met]')).toBeNull();
  });

  it('gives way to what the manager checked later, and comes first when the run is newer', async () => {
    const check = (checkedAt: string) => ({ cardId: 'till', title: 'Till', state: 'gap', reason: '', points: [{ criterionId: 'A', text: 'A', state: 'met', source: 'test', quote: 'ok' }], checkedAt, outdated: false }) as unknown as CardWatchCheck;
    const newer = await shown(['A'], proofOf([point('A', { state: 'open', words: '' })]), { check: check(later) });
    await vi.waitFor(() => expect(newer.rows()[0]!.dataset.state).toBe('met'));
    await clearShown();
    const older = await shown(['A'], proofOf([point('A', { state: 'open', words: '' })], { at: later }), { check: check(stamp) });
    await vi.waitFor(() => expect(older.rows()[0]!.dataset.state).toBe('open'));
  });

  it('keeps an earlier proof readable but without a mark once somebody worked on the card', async () => {
    const { host, rows, summary } = await shown(['A', 'New'], proofOf([point('A')], { outdated: true }));
    await vi.waitFor(() => expect(host.querySelector('.point-proof-head')!.textContent).toContain('(vor der letzten Arbeit)'));
    expect(host.querySelector('.point-proof-head')!.textContent).toMatch(/^Fundstellen für 1 von 2/);
    expect(rows().map(row => row.dataset.state)).toEqual([undefined, undefined]);
    expect(summary()).toBe('Fertig, wenn … (2)');
  });

  it('shows nothing where nobody asked or where the words of the point changed', async () => {
    const none = await shown(['A'], null);
    expect(none.host.querySelector('.point-proof, .point-proof-head')).toBeNull();
    await clearShown();
    const { host, api } = await shown(['A, but larger'], proofOf([point('A')], { outdated: true }));
    await vi.waitFor(() => expect(api.cardProof).toHaveBeenCalled());
    expect(host.querySelector('.point-proof, .point-proof-head')).toBeNull();
  });

  it('keeps marks separate for equal wording, including after a criterion is replaced', async () => {
    const criteria = ['first', 'second', 'new'].map(id => ({ ...criterion('A'), id }));
    const { rows, summary } = await shown(['A', 'A', 'A'], proofOf([
      point('A', { criterionId: 'first' }), point('A', { criterionId: 'second', state: 'open' }),
      point('A', { criterionId: 'removed' }), point('A', { criterionId: null }),
    ]), { more: { cardCriteria: async () => criteria } });
    await vi.waitFor(() => expect(rows().map(row => row.dataset.state)).toEqual(['shown', 'open', undefined]));
    expect(summary()).toBe('Fertig, wenn … (3)');
  });

  it('offers only agent-defined points and takes over their wording without inherited proof', async () => {
    const { host, api, rows, summary } = await shown([], proofOf([point('Removed'), point('A', { criterionId: null }), point('K', { criterionId: null, state: 'open', words: '' })]));
    await vi.waitFor(() => expect(host.textContent).toContain('Das hat sich der Agent vorgenommen:'));
    expect(host.querySelectorAll('.point-proof-list > li')).toHaveLength(2);
    expect(host.textContent).not.toContain('Woran merkst du');
    const take = [...host.querySelectorAll('button')].find(button => button.textContent === 'Als Punkte der Karte übernehmen')!;
    expect(api.createCardCriterion).not.toHaveBeenCalled();
    await act(async () => take.click());
    expect(api.createCardCriterion.mock.calls.map(([input]) => input)).toEqual([{ cardId: 'till', text: 'A' }, { cardId: 'till', text: 'K' }]);
    await vi.waitFor(() => expect(rows().map(row => row.dataset.state)).toEqual([undefined, undefined]));
    expect(summary()).toBe('Fertig, wenn … (2)');
    expect(host.querySelector('.point-proof, .point-proof-head')).toBeNull();
    await clearShown();
    const old = await shown([], proofOf([point('A', { criterionId: null })]), { row: { ...card, archivedAt: stamp } });
    await vi.waitFor(() => expect(old.host.textContent).toContain('Das hat sich der Agent vorgenommen:'));
    expect(old.host.querySelector('.card-acceptance-take')).toBeNull();
  });

  it('has an own mark for every state', () => {
    const host = document.createElement('div');
    host.innerHTML = renderToStaticMarkup(<ProofList points={[every[0]!, every[4]!, every.at(-2)!, every.at(-1)!]} />);
    expect(new Set([...host.querySelectorAll('li')].map(icon)).size).toBe(4);
  });

  it.each(['en', 'fr', 'zh-CN', 'ru'] as const)('leaves nothing in German for %s', async language => {
    const { host } = await shown(every.map(({ text }) => text), proofOf(every), { language });
    await vi.waitFor(() => expect(host.querySelectorAll('.point-proof')).toHaveLength(every.length));
    expect(leftInGerman(host, language, pointProofText, ['Seen', 'Mira', 'npm', 'const till', '12 passed', '3 problems'])).toEqual([]);
    expect(leftInGerman(host, language, cardText, ['Seen', 'Mira', 'npm', 'const till', '12 passed', '3 problems'])).toEqual([]);
  });

  it('stands on the board as a number of points, never as a percentage', () => {
    const board = (more: Partial<ProjectSnapshot>) => renderToStaticMarkup(createElement(BoardView, { mutate: async <T,>(action: () => Promise<T>) => action(), snapshot: {
      project: { id: 'project', name: 'Sample', path: '/synthetic', createdAt: stamp }, columns: [{ id: 'todo', projectId: 'project', name: 'To Do', position: 0, autoStart: false, agentId: null, model: null, effort: null }],
      cards: [card], agents: [], sessions: [], workflows: [], notes: [], ...more } as unknown as ProjectSnapshot }));
    expect(board({ criteriaCounts: { till: 3 }, proofCounts: { till: { shown: 2, of: 3 } } })).toMatch(/class="task-card-points" title="Fundstellen für 2 von 3 Punkten">.*?<\/svg>2\/3</);
    expect(board({ proofCounts: { till: { shown: 1, of: 1 } } })).toMatch(/class="task-card-points" title="Fundstellen für 1 von 1 Punkt"/);
  });
});
