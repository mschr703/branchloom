// @vitest-environment jsdom
import { act, StrictMode, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { cardDragType, useWhiteboardInbox, WhiteboardInbox, WhiteboardInboxButton } from '../../src/renderer/components/WhiteboardInbox';
import type { Card, ProjectSnapshot, WhiteboardNode, WhiteboardSnapshot } from '../../src/shared/types';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { LanguagePreference } from '../../src/renderer/language';

const card = (id: string, columnId = 'todo', position = 0, projectId = 'p') => ({ id, title: 'Karte ' + id, projectId, columnId, position,
  createdAt: '2026-12-01', updatedAt: '2026-12-01', archivedAt: null }) as Card;
const project = (cards: Card[], id = 'p') => ({ project: { id }, cards,
  columns: [{ id: 'todo', name: 'Offen', position: 0, projectId: id }, { id: 'info', name: 'Infos', position: 1, projectId: id }] }) as ProjectSnapshot;
const box = (cardId: string) => ({ id: 'box-' + cardId, projectId: 'p', reference: { kind: 'card', cardId } }) as WhiteboardNode;
const empty: WhiteboardSnapshot = { nodes: [], edges: [] };

function fixture({ width = 1_200, language = 'de' as LanguagePreference } = {}) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const calls = { place: vi.fn(), hide: vi.fn(), open: vi.fn() };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(width);
  function Whiteboard({ snapshot, board, blocked, busy, loaded }: { snapshot: ProjectSnapshot; board: WhiteboardSnapshot; blocked: string; busy: boolean; loaded: boolean }) {
    const canvas = useRef<HTMLDivElement>(null);
    const inbox = useWhiteboardInbox(snapshot, board, loaded, canvas);
    return <div ref={canvas}><WhiteboardInboxButton inbox={inbox} />
      <WhiteboardInbox inbox={inbox} blocked={blocked} busy={busy} onPlace={calls.place} onHide={calls.hide} onOpenCard={calls.open} /></div>;
  }
  const render = (snapshot: ProjectSnapshot, board = empty, { blocked = '', busy = false, loaded = true } = {}) => act(async () => root.render(
    <StrictMode><UiLanguageContext.Provider value={language}><Whiteboard snapshot={snapshot} board={board} blocked={blocked} busy={busy} loaded={loaded} /></UiLanguageContext.Provider></StrictMode>));
  const all = (name: string) => [...host.querySelectorAll<HTMLButtonElement>(`[data-wb-inbox="${name}"]`)];
  const press = (element?: HTMLElement | null) => act(async () => { element!.focus(); element!.click(); });
  const search = (value: string) => act(async () => {
    const field = host.querySelector<HTMLInputElement>('input[type=search]')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const titles = () => [...host.querySelectorAll('.wb-inbox-list > li strong')].map(item => item.textContent);
  onTestFinished(async () => {
    await act(async () => root.unmount());
    host.remove(); localStorage.clear(); vi.unstubAllGlobals(); vi.restoreAllMocks();
  });
  return { host, calls, render, all, press, search, titles, trigger: () => all('toggle')[0]!, tray: () => host.querySelector<HTMLElement>('.wb-inbox')! };
}
const many = (count: number) => Array.from({ length: count }, (_, i) => card(String(i), i % 2 ? 'info' : 'todo', i));

describe('tray for cards from the board', () => {
  it('shows waiting cards with their column and the way to place, hide or open each', async () => {
    const { host, render, all, press, calls, titles, trigger, tray } = fixture();
    await render(project([card('a'), card('b', 'info'), card('placed')]), { ...empty, nodes: [box('placed')] });
    expect(trigger().textContent).toBe('Neu vom Board · 2');
    expect(trigger().getAttribute('aria-expanded')).toBe('true');
    expect(tray().hidden).toBe(false);
    expect(titles()).toEqual(['Karte a', 'Karte b']);
    expect(host.querySelector('.wb-inbox-list')!.textContent).toContain('Infos');
    expect(all('place')[0]!.getAttribute('aria-label')).toBe('Karte a auf die Fläche legen');
    await press(all('place')[0]);
    expect(calls.place).toHaveBeenCalledExactlyOnceWith('a');
    await press(all('hide')[1]);
    expect(calls.hide).toHaveBeenCalledExactlyOnceWith(['b'], true);
    await press(all('open')[1]);
    expect(calls.open).toHaveBeenCalledExactlyOnceWith('b');
  });

  it('hands the card over when it is dragged', async () => {
    const { host, render } = fixture();
    await render(project([card('a')]));
    const row = host.querySelector<HTMLElement>('.wb-inbox-list > li')!;
    expect(row.draggable).toBe(true);
    const data = new Map<string, string>();
    const event = Object.assign(new Event('dragstart', { bubbles: true }), { dataTransfer: { setData: (type: string, value: string) => data.set(type, value), effectAllowed: '' } });
    await act(async () => { row.dispatchEvent(event); });
    expect([...data]).toEqual([[cardDragType, 'a']]);
  });

  it('finds cards by title or column and hides everything found', async () => {
    const { host, render, all, press, search, calls, titles } = fixture();
    await render(project([card('a'), card('b')]));
    expect(host.querySelector('input[type=search]')).toBeNull();
    await render(project(many(12)));
    expect(all('hide-all')).toHaveLength(0);
    await search('infos');
    expect(titles()).toHaveLength(6);
    expect(all('hide-all')[0]!.textContent).toBe('6 Treffer ausblenden');
    await press(all('hide-all')[0]);
    expect(calls.hide).toHaveBeenCalledExactlyOnceWith(['1', '3', '5', '7', '9', '11'], true);
    expect(titles()).toHaveLength(12);
    await search('KARTE 10');
    expect(titles()).toEqual(['Karte 10']);
    await search('nichts');
    expect(host.textContent).toContain('Keine Karte gefunden.');
    await search('');
    await render(project(many(4)));
    expect(host.querySelector('input[type=search]')).not.toBeNull();
    await render(project([card('x', 'todo', 0, 'q')], 'q'));
    expect(host.querySelector('input[type=search]')).toBeNull();
  });

  it('keeps hidden cards within reach', async () => {
    const { host, render, all, press, calls, titles, trigger } = fixture();
    await render(project([card('a'), card('b')]), { ...empty, hiddenCardIds: ['b'] });
    expect(titles()).toEqual(['Karte a']);
    expect(trigger().textContent).toBe('Neu vom Board · 1');
    expect(host.querySelector('.wb-inbox-hidden summary')!.textContent).toBe('Ausgeblendet · 1');
    await press(all('show')[0]);
    expect(calls.hide).toHaveBeenCalledExactlyOnceWith(['b'], false);
  });

  it('shows long lists in portions', async () => {
    const { render, all, press, titles } = fixture();
    await render(project(many(130)));
    expect(titles()).toHaveLength(100);
    expect(all('more')[0]!.textContent).toBe('30 weitere zeigen');
    await press(all('more')[0]);
    expect(titles()).toHaveLength(130);
    expect(all('more')).toHaveLength(0);
  });

  it('moves the focus to the next card once one has left', async () => {
    const { render, all, press } = fixture();
    const cards = [card('a', 'todo', 0), card('b', 'todo', 1), card('c', 'todo', 2)];
    await render(project(cards));
    await press(all('place')[1]);
    await render(project(cards), { ...empty, nodes: [box('b')] });
    expect(document.activeElement).toBe(all('place')[1]);
    expect(document.activeElement!.getAttribute('aria-label')).toContain('Karte c');
    await press(all('hide')[1]);
    await render(project(cards), { ...empty, nodes: [box('b')], hiddenCardIds: ['c'] });
    expect(document.activeElement).toBe(all('hide')[0]);
    await press(all('place')[0]);
    await render(project(cards), { ...empty, nodes: [box('a'), box('b')], hiddenCardIds: ['c'] });
    expect(document.activeElement).toBe(all('close')[0]);
  });

  it('keeps the focus on a card that could not be placed', async () => {
    const { render, all, press } = fixture();
    const cards = [card('a'), card('b', 'todo', 1)];
    await render(project(cards));
    await press(all('place')[0]);
    await render(project(cards), empty, { busy: true });
    await render(project(cards));
    expect(document.activeElement).toBe(all('place')[0]);
    all('close')[0]!.focus();
    await render(project([cards[1]!]));
    expect(document.activeElement).toBe(all('close')[0]);
  });

  it('empties the search with Escape first and closes with the next one', async () => {
    const { host, render, search, titles, tray } = fixture();
    await render(project(many(12)));
    await search('Karte 3');
    const escape = () => act(async () => { host.querySelector('input[type=search]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
    await escape();
    expect(titles()).toHaveLength(12);
    expect(tray().hidden).toBe(false);
    await escape();
    expect(tray().hidden).toBe(true);
  });

  it('leaves the focus alone when a card leaves for another reason', async () => {
    const { render, all, trigger } = fixture();
    await render(project([card('a'), card('b')]));
    trigger().focus();
    await render(project([card('b')]));
    expect(all('place')).toHaveLength(1);
    expect(document.activeElement).toBe(trigger());
  });

  it('opens by itself only with waiting cards and enough room, and remembers the choice per project', async () => {
    const wide = fixture();
    await wide.render(project([card('a')]), empty, { loaded: false });
    expect(wide.tray().hidden).toBe(true);
    await wide.render(project([card('a')]));
    expect(wide.tray().hidden).toBe(false);
    await wide.press(wide.all('close')[0]);
    expect(wide.tray().hidden).toBe(true);
    expect(document.activeElement).toBe(wide.trigger());
    await wide.render(project([card('x', 'todo', 0, 'q')], 'q'));
    expect(wide.tray().hidden).toBe(false);
    await wide.render(project([card('a')]));
    expect(wide.tray().hidden).toBe(true);
    await wide.press(wide.trigger());
    await wide.render(project([], 'r'));
    expect(wide.tray().hidden).toBe(true);
    await wide.render(project([card('late', 'todo', 0, 'r')], 'r'));
    expect(wide.tray().hidden).toBe(true);
    await wide.render(project([]));
    expect(wide.tray().hidden).toBe(false);
    expect(wide.host.textContent).toContain('Gerade wartet keine Karte.');
  });

  it('steps aside while a chat takes its room, and comes back with it', async () => {
    let width = 1_200;
    const seen = new Set<() => void>();
    vi.stubGlobal('ResizeObserver', class { constructor(private readonly call: () => void) {} observe() { seen.add(this.call); } unobserve() {} disconnect() { seen.delete(this.call); } });
    const { render, press, tray, trigger } = fixture();
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => width);
    const resize = (next: number) => act(async () => { width = next; for (const call of seen) call(); });
    await render(project([card('a')]));
    await resize(754);
    expect(tray().hidden).toBe(true);
    // Nobody closed it, so nothing is remembered.
    expect(localStorage).toHaveLength(0);
    await resize(1_200);
    expect(tray().hidden).toBe(false);
    await resize(754);
    // Asked for, it lies on the canvas.
    await press(trigger());
    expect(tray().hidden).toBe(false);
    await press(trigger());
    await resize(1_200);
    expect(tray().hidden).toBe(true);
  });

  it('stays closed on a narrow window until it is asked for', async () => {
    const narrow = fixture({ width: 500 });
    localStorage.setItem('branchloom:whiteboard-inbox:v1:p', 'open');
    await narrow.render(project([card('a')]));
    expect(narrow.tray().hidden).toBe(true);
    await narrow.press(narrow.trigger());
    expect(narrow.tray().hidden).toBe(false);
  });

  it('works without saved preferences', async () => {
    const { render, press, trigger, tray } = fixture();
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    await render(project([card('a')]));
    expect(tray().hidden).toBe(false);
    await press(trigger());
    expect(tray().hidden).toBe(true);
  });

  it('says why nothing can be placed during another edit, and ignores clicks while saving', async () => {
    const { host, render, all, press, calls } = fixture();
    await render(project([card('a')]), empty, { blocked: 'Zuerst speichern.' });
    expect(all('place')[0]!.disabled).toBe(true);
    expect(host.querySelector<HTMLElement>('.wb-inbox-list > li')!.draggable).toBe(false);
    expect(host.textContent).toContain('Zuerst speichern.');
    await render(project([card('a')]), empty, { busy: true });
    expect(host.textContent).not.toContain('Zuerst speichern.');
    await press(all('place')[0]);
    await press(all('hide')[0]);
    expect(calls.place).not.toHaveBeenCalled();
    expect(calls.hide).not.toHaveBeenCalled();
  });

  it.each([['en', 'New from the board · 1'], ['fr', 'Nouveau sur le Kanban · 1'], ['ru', 'Новое с канбана · 1'], ['zh-CN', '看板新卡片 · 1']] as const)('speaks %s', async (language, label) => {
    const { host, render, trigger } = fixture({ language });
    await render(project([card('a')]));
    expect(trigger().textContent).toBe(label);
    expect(host.textContent).not.toMatch(/Karten|Fläche|Ablage/);
  });
});
