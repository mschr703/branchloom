// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { ProjectChat } from '../../src/renderer/components/ProjectChat';
import { ChatCards, type ChatBoard } from '../../src/renderer/components/ChatCards';
import { nextPlannedCard } from '../../src/renderer/components/NextPlannedCard';
import type { CardSplitInput } from '../../src/shared/card-split';
import type { ProjectSnapshot } from '../../src/shared/types';

const card = { projectId: 'p', id: 'cab12345', columnId: 'a', title: 'Terminseite', description: 'Zeiten und Buchung', updatedAt: 'one' };
const items = [{ title: 'Freie Zeiten', description: 'Liste zeigen', dependsOnIndex: null }, { title: 'Buchen', description: 'Termin speichern', dependsOnIndex: 0 }];
const board = { project: { id: 'p', name: 'Beispiel', path: '/synthetic' }, cards: [card], sessions: [], notes: [], workflows: [], queue: { state: 'running' },
  columns: [{ id: 'a', name: 'To Do' }, { id: 'b', name: 'Automatisch', autoStart: true }, { id: 'c', name: 'Planning' }],
  agents: [{ id: 'codex', name: 'Codex', kind: 'codex', command: 'codex', args: [], enabled: true }] } as unknown as ProjectSnapshot;

async function fixture() {
  const discuss = vi.fn(async () => ({ answer: 'Ich würde zwei Karten vorschlagen.', basis: 'project', sources: [], index: { indexedAt: null },
    suggestion: { kind: 'split', title: card.title, body: '', steps: [], split: { cardId: card.id, updatedAt: card.updatedAt, items } } }));
  const preview = vi.fn(async (input: CardSplitInput) => ({ token: 'checked', destination: board.columns[2], parent: card, items: input.items }));
  const create = vi.fn(async (input: CardSplitInput) => ({ cards: input.items.map((row, i) => ({ ...row, id: 'child' + i })),
    links: { parent: null, children: input.items.map((row, i) => ({ cardId: 'child' + i, title: row.title, position: i })) } }));
  const open = vi.fn(), changed = vi.fn();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    discussProject: discuss, workflowAgentSettings: async () => ({ agentId: 'codex', model: null, effort: null }),
    previewCardSplit: preview, createCardSplit: create,
  } });
  const host = document.body.appendChild(document.createElement('div')), root = createRoot(host);
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); Reflect.deleteProperty(window, 'studio'); });
  const show = (snapshot: ProjectSnapshot) => act(async () => root.render(<ProjectChat snapshot={snapshot} focusCard={{ cardId: card.id, token: 1 }} onOpenCard={open} onPlanApplied={changed} />));
  await show(board);
  const type = (selector: string, value: string) => act(async () => {
    const field = host.querySelector(selector)!;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const send = async (text: string) => {
    await type('#project-chat-message', text);
    await act(async () => host.querySelector<HTMLButtonElement>('.chat-send')!.click());
  };
  const button = (text: string) => [...host.querySelectorAll<HTMLButtonElement>('.project-chat-draft button')].find(item => item.textContent?.includes(text));
  const click = (text: string) => act(async () => button(text)!.click());
  await send('Teile mir die Karte auf.');
  return { host, discuss, create, preview, changed, open, type, button, click, send, show };
}

it('opens an editable split with the parent, invalidates a preview on edit and creates only after confirmation', async () => {
  const f = await fixture();
  expect(f.discuss).toHaveBeenCalledWith(expect.objectContaining({ focusCardId: card.id }));
  expect(f.host.querySelector('.project-chat-draft')?.textContent).toContain('Terminseite (#cab123)');
  expect(f.host.querySelector('.card-split-editor select')?.textContent).not.toContain('To Do');
  expect(f.host.querySelector('.card-split-editor select')?.textContent).not.toContain('Automatisch');
  await f.click('Vorschau prüfen');
  expect(f.preview).toHaveBeenCalledWith({ cardId: card.id, expectedUpdatedAt: card.updatedAt, columnId: 'c', items });
  expect(f.host.querySelector('.card-split .section-copy')?.textContent).toContain('Voraussetzungen der Ausgangskarte gelten weiter');
  expect([...f.host.querySelectorAll('.card-split-preview li small')].map(row => row.textContent))
    .toEqual(['Keine andere Teilkarte nötig', 'Nach „Freie Zeiten“']);
  expect(f.button('Diese 2 Teilkarten anlegen')).toBeDefined();
  await f.type('.card-split-drafts input', 'Nur freie Zeiten');
  expect(f.button('Diese 2 Teilkarten anlegen')).toBeUndefined();
  await f.click('Vorschau prüfen');
  expect(f.create).not.toHaveBeenCalled();
  await f.click('Diese 2 Teilkarten anlegen');
  expect(f.create).toHaveBeenCalledExactlyOnceWith({ cardId: card.id, expectedUpdatedAt: card.updatedAt, columnId: 'c',
    items: [{ ...items[0], title: 'Nur freie Zeiten' }, items[1]], token: 'checked', confirm: true });
  expect(f.changed).toHaveBeenCalledOnce();
  expect(f.button('Diese 2 Teilkarten anlegen')).toBeUndefined();
  expect(f.host.textContent).toContain('Teilkarten angelegt');
  expect(f.button('Als Nächstes')).toBeUndefined();
  await f.show({ ...board, cards: [...board.cards, { ...board.cards[0]!, id: 'child0', title: 'Nur freie Zeiten', columnId: 'c' }] });
  await f.click('Als Nächstes „Nur freie Zeiten“ öffnen');
  expect(f.open).toHaveBeenCalledWith('child0');
});

it('carries edits through a correction and closes a stale preview', async () => {
  const f = await fixture();
  await f.type('.card-split-drafts input', 'Samstage');
  await f.send('Die zweite bitte ohne Vorgänger.');
  expect(f.discuss.mock.lastCall).toMatchObject([{ split: { cardId: card.id, items: [{ title: 'Samstage' }, {}] } }]);
  await f.click('Vorschau prüfen');
  await f.show({ ...board, cards: [{ ...board.cards[0]!, updatedAt: 'two' }] });
  expect(f.host.textContent).toContain('Die Ausgangskarte hat sich geändert');
  expect(f.button('Diese 2 Teilkarten anlegen')).toBeUndefined();
  expect(f.create).not.toHaveBeenCalled();
});

it('skips automatic columns, waiting, held, running, unanswered and unknown cards when offering the next step', () => {
  const ids = ['gone', 'queue', 'auto', 'running', 'wait', 'held', 'question', 'next'];
  const snapshot = { ...board, cards: ids.slice(1).map(id => ({ ...card, id, columnId: id === 'queue' ? 'a' : id === 'auto' ? 'b' : 'c' })),
    managerCards: { held: { held: true } }, cardQuestions: { question: 1 }, sessions: [{ cardId: 'running', state: 'running' }],
    cardWaits: { wait: [{ state: 'confirm' }] } } as unknown as ProjectSnapshot;
  expect(nextPlannedCard(snapshot, ids)?.id).toBe('next');
  expect(nextPlannedCard(snapshot, ids.slice(0, -1))).toBeUndefined();
  expect(nextPlannedCard({ ...snapshot, runPause: { ...snapshot.runPause, state: 'paused' } }, ids)).toBeUndefined();
});

it('shows only the first available team card after confirmation and opens it without starting anything', async () => {
  const host = document.body.appendChild(document.createElement('div')), root = createRoot(host);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  const at = '2026-12-24T10:00:00.000Z', open = vi.fn(), start = vi.fn();
  const cards = ['Wartet', 'Automatisch', 'Erste', 'Spätere'].map((title, i) => ({ id: 'aaaaaaaa-' + i, title, columnId: i === 1 ? 'a' : 'c',
    revision: 1, ...(i === 0 && { runGate: { canStart: false, dependencies: [] } }) }));
  const from = { scope: { memberId: 'me' }, device: { folder: true, agents: board.agents, preferred: 'codex' }, voices: new Map(), troubles: new Map(),
    own: [], starting: new Set(), failures: {}, start, board: { ...board, cards, projectPauseState: 'active', queueState: 'running',
      observedAt: at, truncated: false, recentMemberRuns: [] } } as unknown as ChatBoard;
  const show = (next: boolean, canStart: boolean) => act(async () => root.render(<ChatCards cards={cards} next={next} at={at} from={from} canStart={canStart} onOpenCard={open} />));
  await show(false, true);
  expect(host.textContent).not.toContain('Als Nächstes');
  await show(true, false);
  expect(host.textContent).not.toContain('Als Nächstes');
  await show(true, true);
  const marked = [...host.querySelectorAll<HTMLButtonElement>('.chat-card-title')].filter(item => item.textContent?.includes('Als Nächstes'));
  expect(marked.map(item => item.textContent)).toEqual(['Als Nächstes „Erste“ öffnen']);
  await act(async () => marked[0]!.click());
  expect(open).toHaveBeenCalledExactlyOnceWith(cards[2]!.id);
  expect(start).not.toHaveBeenCalled();
});
