import { expect, it } from 'vitest';
import type { Card, ProjectSnapshot, Session, Workflow } from '../../src/shared/types';
import type { CardWait } from '../../src/shared/card-waits';
import { inOneLine, workflowPrerequisites } from '../../src/renderer/components/workflow-prerequisites';

const wait = (cardId: string, extra?: Partial<CardWait>): CardWait =>
  ({ cardId, title: cardId, state: 'open', source: 'manual', revision: 1, ...extra });
function board(links: Record<string, CardWait[]>) {
  const keys = new Set([...Object.keys(links), ...Object.values(links).flat().map(x => x.cardId)]);
  return {
    project: { id: 'local' },
    cards: Array.from(keys, id => ({ id, title: id, projectId: 'local' } as Card)),
    cardWaits: links, sessions: [] as Session[], workflows: [] as Workflow[],
  } as ProjectSnapshot;
}

it('sees when each card builds on the one before it', () => {
  const line = (links: Record<string, CardWait[]>, cards: string[]) => inOneLine(board(links).cardWaits, cards);
  const chain = { prices: [wait('menu')], page: [wait('prices')], print: [wait('page')] };
  expect(line(chain, ['menu', 'prices', 'page', 'print'])).toBe(true);
  expect(line(chain, ['print', 'menu', 'page'])).toBe(true);
  expect(line({ ...chain, print: [wait('page'), wait('menu')] }, ['page', 'print', 'prices', 'menu'])).toBe(true);
  // A second branch, a free card or finished work leaves room for two at once.
  expect(line({ ...chain, print: [wait('prices')] }, ['menu', 'prices', 'page', 'print'])).toBe(false);
  expect(line(chain, ['menu', 'prices', 'page', 'print', 'photos'])).toBe(false);
  expect(line({ prices: [wait('menu', { state: 'done' })] }, ['menu', 'prices'])).toBe(false);
  expect(line(chain, ['menu'])).toBe(false);
  expect(line({ prices: [wait('menu', { source: 'split', holdOnly: true })] }, ['menu', 'prices'])).toBe(false);
  expect(inOneLine(undefined, ['menu', 'prices'])).toBe(false);
  // A broken plan with a circle is no line and does not hang.
  expect(line({ menu: [wait('prices')], prices: [wait('menu')] }, ['menu', 'prices'])).toBe(false);
});

it('lists earlier work once, with its own prerequisites first, without changing the selection', () => {
  const selection = ['review', 'publish'];
  const snapshot = board({
    review: [wait('menu'), wait('prices')], publish: [wait('review'), wait('menu')],
    prices: [wait('currency')], menu: [wait('prices'), wait('photos')], photos: [wait('layout', { state: 'done' })],
  });
  const result = workflowPrerequisites(snapshot, selection);
  expect(result.map(item => item.id)).toEqual(['currency', 'prices', 'photos', 'menu']);
  expect(result.every(item => item.action === 'select')).toBe(true);
  expect(selection).toEqual(['review', 'publish']);
  expect(workflowPrerequisites(snapshot, [...selection, ...result.map(item => item.id)])).toEqual([]);
  expect(workflowPrerequisites({ ...snapshot, team: { workspaceId: 'w', revisions: {} } }, selection)).toEqual([]);
});

it('does not propose repeating work or silently substitute another card for a decision', () => {
  const snapshot = board({
    end: [wait('old'), wait('done'), wait('busy'), wait('draft'), wait('missing'), wait('elsewhere'), wait('question')],
    next: [wait('review', { state: 'confirm' }), wait('locked', { reason: 'In review' }), wait('plan', { source: 'plan' })],
    busy: [wait('other')], review: [wait('omitted')],
  });
  snapshot.workflows = [{ cardIds: ['draft'], state: 'draft' } as Workflow];
  snapshot.sessions = [{ cardId: 'busy', state: 'running' } as Session];
  snapshot.cards.find(c => c.id === 'old')!.archivedAt = '2026-03-10';
  snapshot.cards.find(c => c.id === 'done')!.completedAt = '2026-03-10';
  snapshot.cards.find(c => c.id === 'elsewhere')!.projectId = 'another';
  snapshot.cards = snapshot.cards.filter(c => c.id !== 'missing');
  snapshot.cardQuestions = { question: 1 };
  const result = workflowPrerequisites(snapshot, ['end', 'next']);
  expect(result.filter(item => item.action === 'check').map(item => item.id))
    .toEqual(['old', 'done', 'busy', 'draft', 'missing', 'elsewhere', 'question', 'locked', 'plan']);
  expect(result.filter(item => item.action === 'confirm').map(item => item.id)).toEqual(['review']);
  expect(result.filter(item => item.action === 'select')).toEqual([]);
});

it('keeps a shared confirmation even if the same card has an open path through another child', () => {
  const snapshot = board({ a: [wait('review')], b: [wait('review', { state: 'confirm' })], review: [wait('internal')] });
  for (const ids of [['a', 'b'], ['b', 'a']]) {
    expect(workflowPrerequisites(snapshot, ids)).toEqual([{ id: 'review', title: 'review', action: 'confirm' }]);
  }
});

it('handles deep plans without a recursive call per card', () => {
  const snapshot = board(Object.fromEntries(Array.from({ length: 3000 }, (_, i) => ['c' + i, [wait('c' + (i + 1))]])));
  const result = workflowPrerequisites(snapshot, ['c0']);
  expect(result).toHaveLength(3000);
  expect(result[0]?.id).toBe('c3000');
  expect(result.at(-1)?.id).toBe('c1');
});
