// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CardReleaseStrip, CardWaitsDialog, CardWaitsField, CardWaitsLine } from '../../src/renderer/components/CardWaits';
import type { CardWait } from '../../src/shared/card-waits';
import type { Card, Column, ProjectSnapshot } from '../../src/shared/types';

const columns = [['idea', 'Geplant'], ['build', 'In Arbeit'], ['done', 'Erledigt']].map(([id, name], position) => ({ id, projectId: 'p', name, position }) as Column);
const card = (id: string, title: string, more: Partial<Card> = {}): Card => ({ id, projectId: 'p', columnId: 'idea', title, description: '', priority: 'none', labels: [],
  wireframeRequired: false, position: 0, createdAt: '2026-01-01T10:00:00.000Z', updatedAt: '2026-01-01T10:00:00.000Z', archivedAt: null, ...more });
const cards = [card('menu', 'Speisekarte'), card('order', 'Bestellung'), card('pay', 'Bezahlung', { position: 1 }), card('login', 'Anmeldung', { columnId: 'build' }), card('sign', 'Türschild', { columnId: 'done' })];
const wait = (cardId: string, state: CardWait['state'], more: Partial<CardWait> = {}): CardWait =>
  ({ cardId, title: cards.find(item => item.id === cardId)?.title ?? cardId, source: 'manual', state, revision: 3, ...more });
let project = 0;
const board = (cardWaits: Record<string, CardWait[]> = {}, more: Partial<ProjectSnapshot> = {}) =>
  ({ project: { id: 'p' + project, name: 'Beispielprojekt' }, columns, cards, sessions: [], workflows: [], references: [], cardWaits, ...more }) as unknown as ProjectSnapshot;

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const changeCardWait = vi.fn(), releaseCardWaits = vi.fn(), onOpenCard = vi.fn(), refreshed = vi.fn();
const mutate = async <T,>(action: () => Promise<T>) => { const result = await action(); refreshed(); return result; };
beforeEach(() => {
  project++;
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  for (const mock of [changeCardWait, releaseCardWaits, onOpenCard, refreshed]) mock.mockReset();
  changeCardWait.mockResolvedValue({}); releaseCardWaits.mockResolvedValue({ projectId: 'p', free: [] });
  vi.stubGlobal('studio', { changeCardWait, releaseCardWaits });
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

const field = (snapshot: ProjectSnapshot, id = 'order', more: Partial<Parameters<typeof CardWaitsField>[0]> = {}) => act(async () => root.render(
  <CardWaitsField language="de" snapshot={snapshot} card={snapshot.cards.find(item => item.id === id)!} mutate={mutate} onOpenCard={onOpenCard} {...more} />));
const line = (snapshot: ProjectSnapshot, id = 'order') => act(async () => root.render(<CardWaitsLine language="de" snapshot={snapshot} card={snapshot.cards.find(item => item.id === id)!} />));
const strip = (snapshot: ProjectSnapshot) => act(async () => root.render(<CardReleaseStrip language="de" snapshot={snapshot} mutate={mutate} onOpenCard={onOpenCard} />));
const rows = () => [...host.querySelectorAll('.card-waits-list li')].map(item => item.querySelector('div')!.textContent);
const button = (label: string) => [...host.querySelectorAll('button')].find(item => item.textContent === label || item.getAttribute('aria-label') === label)!;
const click = (target: HTMLElement) => act(async () => target.click());
const search = () => host.querySelector<HTMLInputElement>('input[role=combobox]')!;
const type = (text: string) => act(async () => {
  search().focus();
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search(), text);
  search().dispatchEvent(new Event('input', { bubbles: true }));
});
const key = (name: string) => act(async () => { search().dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true })); });
const options = () => [...host.querySelectorAll('[role=option]')].map(item => item.textContent);

it('is there on a card that waits for nothing, with the choice and no sentence about it', async () => {
  await field(board());
  expect(host.querySelector('h3')!.textContent).toBe('Wartet auf');
  expect(host.querySelector('.card-waits p')).toBeNull();
  expect(search().disabled).toBe(false);
});

it('names every card it waits for, how far that one is and where the link was set', async () => {
  const trash = { ...wait('gone', 'open'), title: 'Altes Menü' };
  await field(board({ order: [wait('menu', 'open'), wait('login', 'open', { source: 'whiteboard' }), wait('sign', 'confirm', { source: 'split' }),
    wait('pay', 'done', { source: 'plan' }), trash] }));
  expect(rows()).toEqual(['SpeisekarteNoch offen · Geplant', 'AnmeldungNoch offen · In Arbeit · im Whiteboard festgelegt',
    'TürschildErledigt, Freigabe fehlt noch · als Teilkarte festgelegt', 'BezahlungErgebnis belegt · im Workflow-Plan festgelegt', 'Altes MenüNoch offen · Im Papierkorb']);
  expect([...host.querySelectorAll('.card-waits-list [aria-label^="Nicht mehr"]')].map(item => item.getAttribute('aria-label')))
    .toEqual(['Nicht mehr auf „Speisekarte“ warten', 'Nicht mehr auf „Altes Menü“ warten']);
});

it('says what else holds a card back: a reference, an archived card, an open question', async () => {
  await field(board({ order: [wait('menu', 'open'), wait('login', 'open'), wait('pay', 'open', { reason: 'Eigener Grund' }), wait('sign', 'done', { approval: 'Selbst geprüft' })] },
    { references: ['menu'], cards: cards.map(item => item.id === 'login' ? { ...item, archivedAt: '2026-01-02T10:00:00.000Z' } : item) }));
  expect(rows()).toEqual(['SpeisekarteReferenz, wird nicht erledigt', 'AnmeldungNoch offen · Im Archiv', 'BezahlungNoch offen · GeplantEigener Grund', 'TürschildQA-Freigabe: Selbst geprüft']);
});

it('opens a card from the list and one that waits for this card', async () => {
  await field(board({ order: [wait('menu', 'open')], pay: [wait('order', 'open')] }));
  await click(button('Speisekarte'));
  expect(onOpenCard).toHaveBeenLastCalledWith('menu');
  expect(host.querySelector('.card-waits-next')!.textContent).toBe('Auf diese Karte wartet: Bezahlung');
  await click(button('Bezahlung'));
  expect(onOpenCard).toHaveBeenLastCalledWith('pay');
});

it('adds a card with the keyboard and saves at once', async () => {
  await field(board());
  await type('be');
  expect(options()).toEqual(['BezahlungGeplant']);
  await key('ArrowDown'); await key('Enter');
  expect(changeCardWait).toHaveBeenCalledExactlyOnceWith({ cardId: 'order', prerequisiteCardId: 'pay', waits: true });
  expect(refreshed).toHaveBeenCalledTimes(1);
  expect(search().value).toBe('');
});

it('offers open cards first and leaves out itself, chosen, archived and reference cards', async () => {
  await field(board({ order: [wait('menu', 'open')] }, { references: ['login'], cards: [...cards, card('old', 'Alt', { archivedAt: '2026-01-02T10:00:00.000Z' }), card('new', 'Neu', { position: 5 }), card('ready', 'Schon fertig', { completedAt: '2026-01-02T10:00:00.000Z' })] }));
  await act(async () => search().focus());
  expect(options()).toEqual([]);
  await key('ArrowDown');
  expect(options()).toEqual(['BezahlungGeplant', 'NeuGeplant', 'Schon fertigGeplant', 'TürschildErledigt']);
});

it('explains a card that waits for this one itself instead of saving a circle', async () => {
  await field(board({ pay: [wait('order', 'open')], login: [wait('pay', 'open')] }));
  await type('Anmeldung');
  expect(options()).toEqual(['Anmeldungwartet selbst auf diese Karte']);
  expect(host.querySelector('[role=option]')!.getAttribute('aria-disabled')).toBe('true');
  await click(host.querySelector<HTMLElement>('[role=option]')!);
  await key('Enter');
  expect(changeCardWait).not.toHaveBeenCalled();
});

it('closes the list with Escape without closing what is around it', async () => {
  const outside = vi.fn(); document.body.addEventListener('keydown', outside);
  await field(board());
  await type('nichts davon');
  expect(host.textContent).toContain('Keine passende Karte gefunden.');
  await key('Escape');
  expect(search().value).toBe('');
  expect(outside).not.toHaveBeenCalled();
  await key('Escape');
  expect(outside).toHaveBeenCalledTimes(1);
  document.body.removeEventListener('keydown', outside);
});

it('removes a link and keeps the focus in the field', async () => {
  await field(board({ order: [wait('menu', 'open')] }));
  await click(button('Nicht mehr auf „Speisekarte“ warten'));
  expect(changeCardWait).toHaveBeenCalledExactlyOnceWith({ cardId: 'order', prerequisiteCardId: 'menu', waits: false });
  expect(document.activeElement).toBe(search());
});

const direct = (firstId: string, nextId = 'order') => ({ firstId, nextId, revision: 3 });
it('removes one direct choice behind several split endpoints and can pick the split card again', async () => {
  const order = [wait('pay', 'open', { source: 'split' }), wait('login', 'confirm', { source: 'split' })];
  await field(board({ order }, { splitParents: ['menu'], directLinks: [direct('menu')] }));
  expect(rows()).toEqual(['BezahlungNoch offen · Geplant · als Teilkarte festgelegt',
    'AnmeldungErledigt, Freigabe fehlt noch · als Teilkarte festgelegt', 'SpeisekarteDirekt gewählt. Für den Start zählen die Teilkarten.']);
  expect(host.querySelectorAll('[aria-label^="Direkte Verbindung mit"]')).toHaveLength(1);
  expect(host.querySelectorAll('[aria-label^="Nicht mehr"]')).toHaveLength(0);
  await key('ArrowDown');
  expect(options()).toEqual(['TürschildErledigt']);
  await key('Escape');
  await click(button('Direkte Verbindung mit „Speisekarte“ entfernen'));
  expect(changeCardWait).toHaveBeenCalledExactlyOnceWith({ cardId: 'order', prerequisiteCardId: 'menu', waits: false });
  expect(document.activeElement).toBe(search());
  await field(board({}, { splitParents: ['menu'], directLinks: [] }));
  await type('Speisekarte'); await key('Enter');
  expect(changeCardWait).toHaveBeenLastCalledWith({ cardId: 'order', prerequisiteCardId: 'menu', waits: true });
  expect(releaseCardWaits).not.toHaveBeenCalled();
});

it('removes only the extra direct link to an endpoint still needed through a split', async () => {
  const order = [wait('pay', 'open', { source: 'split' })];
  await field(board({ order }, { splitParents: ['menu'], directLinks: [direct('menu'), direct('pay')] }));
  expect(host.textContent).toContain('Beim Entfernen bleibt die Verbindung über die Aufteilung bestehen.');
  expect(button('Nicht mehr auf „Bezahlung“ warten')).toBeUndefined();
  await click(button('Direkte Verbindung mit „Bezahlung“ entfernen'));
  expect(changeCardWait).toHaveBeenCalledExactlyOnceWith({ cardId: 'order', prerequisiteCardId: 'pay', waits: false });
  await field(board({ order }, { splitParents: ['menu'], directLinks: [direct('menu')] }));
  expect(button('Direkte Verbindung mit „Bezahlung“ entfernen')).toBeUndefined();
  expect(button('Direkte Verbindung mit „Speisekarte“ entfernen')).toBeTruthy();
  expect(button('Bezahlung')).toBeTruthy();
  await type('Bezahlung'); await key('Enter');
  expect(changeCardWait).toHaveBeenCalledTimes(1);
  expect(releaseCardWaits).not.toHaveBeenCalled();
});

it('keeps split waits protected without a local direct choice and preserves normal removals', async () => {
  const order = [wait('pay', 'open', { source: 'split' }), wait('login', 'open', { source: 'whiteboard' }),
    wait('sign', 'open', { source: 'plan' })];
  for (const more of [{ splitParents: ['menu'] }, { directLinks: [direct('menu')] },
    { splitParents: ['menu'], directLinks: [direct('menu', 'login')] }]) {
    await field(board({ order }, more));
    expect(host.querySelector('.card-waits-list .icon-button')).toBeNull();
  }
  await field(board({ order: [...order, wait('menu', 'open')] }, { splitParents: ['pay'], directLinks: [],
    cards: cards.map(item => item.id === 'order' ? { ...item, completedAt: '2026-01-02T10:00:00.000Z' } : item) }));
  await click(button('Nicht mehr auf „Speisekarte“ warten'));
  expect(changeCardWait).toHaveBeenCalledExactlyOnceWith({ cardId: 'order', prerequisiteCardId: 'menu', waits: false });
});

it('marks a reverse link to a card waiting on this split as a circle', async () => {
  await field(board({ order: [wait('pay', 'open', { source: 'split' })] },
    { splitParents: ['menu'], directLinks: [direct('menu')] }), 'menu');
  await type('Bestellung'); await key('Enter');
  expect(options()).toEqual(['Bestellungwartet selbst auf diese Karte']);
  expect(changeCardWait).not.toHaveBeenCalled();
});

it('releases a finished card for this one and takes it back', async () => {
  await field(board({ order: [wait('sign', 'confirm')] }));
  expect(host.textContent).toContain('Freigeben allein startet nichts.');
  await click(button('Freigeben'));
  expect(releaseCardWaits).toHaveBeenCalledExactlyOnceWith({ prerequisiteCardId: 'sign', revision: 3, cardIds: ['order'], released: true });
  await field(board({ order: [wait('sign', 'done', { releasedAt: '2026-01-05T09:30:00.000Z' })] }));
  expect(rows()[0]).toMatch(/^TürschildFreigegeben am 05\.01\.2026/u);
  expect(host.textContent).not.toContain('Freigeben allein startet nichts.');
  await click(button('Zurücknehmen'));
  expect(releaseCardWaits).toHaveBeenLastCalledWith({ prerequisiteCardId: 'sign', revision: 3, cardIds: ['order'], released: false });
});

it('shows a saved release on a cycle only for withdrawal, never as a free card', async () => {
  const prior = wait('sign', 'open', { source: 'split', releasedAt: '2026-01-02T10:00:00.000Z',
    reason: 'Die Aufteilung bildet einen Zyklus. Löse die Rückverbindung auf der Karte oder im Whiteboard.' });
  const snapshot = board({ order: [prior] });
  await field(snapshot);
  expect(host.querySelector('[data-state="open"]')?.textContent).toContain('Gesperrt');
  expect(host.textContent).toContain('Freigabe vom');
  expect(host.textContent).toContain('Zyklus');
  expect(button('Freigeben')).toBeUndefined();
  await click(button('Zurücknehmen'));
  expect(releaseCardWaits).toHaveBeenCalledExactlyOnceWith({ prerequisiteCardId: 'sign', revision: 3, cardIds: ['order'], released: false });
  await field(board({ order: [{ ...prior, releasedAt: undefined }] }));
  expect(button('Zurücknehmen')).toBeUndefined();
  expect(button('Freigeben')).toBeUndefined();
  await strip(snapshot);
  expect(host.textContent).not.toContain('freigeben');
});

it('asks again when the finished card was changed after its release', async () => {
  await field(board({ order: [wait('sign', 'confirm', { again: true })] }));
  expect(rows()).toEqual(['TürschildErledigt, seit der Freigabe geändert']);
  expect(button('Freigeben')).toBeTruthy();
});

it('shows next to the field why something was not saved, and reads the board again', async () => {
  changeCardWait.mockRejectedValue(new Error('Diese Verbindung würde einen Kreis bilden.'));
  await field(board());
  await type('Bezahlung'); await key('Enter');
  expect(host.querySelector('[role=alert]')!.textContent).toBe('Diese Verbindung würde einen Kreis bilden.');
  expect(refreshed).toHaveBeenCalledTimes(1);
  await type('Sp');
  expect(host.querySelector('[role=alert]')).toBeNull();
});

it('shows a split hold without spending the eighth place on it', async () => {
  const links = Array.from({ length: 7 }, (_, index) => wait('x' + index, 'open'));
  const hold = wait('menu', 'open', { source: 'split', holdOnly: true, reason: 'Prüfung der Ausgangskarte' });
  await field(board({ order: [...links, hold] }));
  expect(host.textContent).toContain(hold.reason);
  expect(search()).not.toBeNull();
  expect(host.textContent).not.toContain('Eine Karte kann auf höchstens acht andere warten.');
});

it('stops at eight cards', async () => {
  const many = Array.from({ length: 8 }, (_, index) => ({ ...wait('x' + index, 'open'), title: 'X' + index }));
  await field(board({ order: many }));
  expect(search()).toBeNull();
  expect(host.textContent).toContain('Eine Karte kann auf höchstens acht andere warten.');
});

it('only shows the links of an archived card', async () => {
  await field(board({ order: [wait('sign', 'confirm')] }, { cards: cards.map(item => item.id === 'order' ? { ...item, archivedAt: '2026-01-02T10:00:00.000Z' } : item) }));
  expect(rows()).toHaveLength(1);
  expect(search()).toBeNull();
  expect(button('Freigeben')).toBeUndefined();
  expect(button('Nicht mehr auf „Türschild“ warten')).toBeUndefined();
});

it('names who released a card for the team', async () => {
  await field(board({ order: [wait('sign', 'done', { releasedAt: '2026-01-05T09:30:00.000Z', by: 'Ben' })] }));
  expect(rows()[0]).toMatch(/^TürschildFreigegeben am 05\.01\.2026, \d\d:\d\d von Ben$/u);
  expect(button('Zurücknehmen')).toBeTruthy();
});

it('shows on the card front what is missing, first the open cards and then the release', async () => {
  await line(board());
  expect(host.innerHTML).toBe('');
  await line(board({ order: [wait('sign', 'confirm'), wait('menu', 'open'), wait('login', 'open')] }));
  expect(host.textContent).toBe('Wartet auf „Speisekarte“ +2');
  expect(host.querySelector('.card-waits-line')!.id).toBe('board-card-waits-order');
  await line(board({ order: [wait('sign', 'confirm'), wait('menu', 'done')] }));
  expect(host.textContent).toBe('Freigabe offen: „Türschild“ ist erledigt');
  await line(board({ order: [wait('sign', 'done'), wait('menu', 'done')] }));
  expect(host.textContent).toBe('Frei, Vorgänger erledigt');
});

it('holds the free notice until a pending workflow input is checked, without asking for a manual release', async () => {
  const pending = board({ order: [wait('menu', 'done', { reviewInWorkflow: true })] });
  await strip(board({ order: [wait('menu', 'open')] }));
  await strip(pending);
  expect(host.querySelector('[role=status]')!.textContent).toBe('');
  await line(pending);
  expect(host.textContent).toBe('Änderungen von „Speisekarte“ prüfen');
  expect(host.querySelector('.card-waits-line')?.getAttribute('data-stage')).toBe('waiting');
  await field(pending);
  expect(rows()[0]).toContain('Änderungen im Workflow prüfen');
  expect(button('Freigeben')).toBeUndefined();
  expect(releaseCardWaits).not.toHaveBeenCalled();
  await strip(board({ order: [wait('menu', 'done')] }));
  expect(host.querySelector('[role=status]')!.textContent).toBe('„Bestellung“ ist jetzt frei.');
  await line(board({ order: [wait('menu', 'done')] }));
  expect(host.textContent).toBe('Frei, Vorgänger erledigt');
});

it('counts workflow reviews next to open cards and still lists personal confirmations', async () => {
  const pending = board({ order: [wait('menu', 'done', { reviewInWorkflow: true }), wait('sign', 'confirm'), wait('login', 'open')] });
  await line(pending);
  expect(host.textContent).toBe('Wartet auf „Anmeldung“ +2');
  await field(pending);
  expect(rows()[0]).toContain('Änderungen im Workflow prüfen');
  expect(button('Freigeben')).toBeDefined();
  await strip(pending);
  expect(host.textContent).toContain('Türschild');
  expect(host.textContent).not.toContain('Speisekarte');
});

it('stays silent on the front once the card itself was started, finished or archived', async () => {
  const free = { order: [wait('menu', 'done')] }, open = { order: [wait('menu', 'open')] };
  await line(board(free, { sessions: [{ cardId: 'order' }] as never }));
  expect(host.innerHTML).toBe('');
  for (const more of [{ completedAt: '2026-01-02T10:00:00.000Z' }, { columnId: 'done' }, { archivedAt: '2026-01-02T10:00:00.000Z' }]) {
    await line(board(open, { cards: cards.map(item => item.id === 'order' ? { ...item, ...more } : item) }));
    expect(host.innerHTML).toBe('');
  }
  await line(board(open, { references: ['order'] }));
  expect(host.innerHTML).toBe('');
});

it('asks on the board to release what a person finished, for all waiting cards together', async () => {
  await strip(board({ order: [wait('sign', 'confirm')], pay: [wait('sign', 'confirm'), wait('menu', 'open')], login: [wait('menu', 'open')] }));
  expect(host.querySelector('[role=status]')!.textContent).toContain('„Türschild“ ist erledigt. Darauf warten „Bestellung“ und „Bezahlung“.');
  await click(button('Alle 2 freigeben'));
  expect(releaseCardWaits).toHaveBeenCalledExactlyOnceWith({ prerequisiteCardId: 'sign', revision: 3, cardIds: ['order', 'pay'], released: true });
});

it('names three cards and counts the rest, but releases every one of them', async () => {
  const many = Array.from({ length: 5 }, (_, index) => card('n' + index, 'Karte ' + index, { position: index }));
  await strip(board(Object.fromEntries(many.map(item => [item.id, [wait('sign', 'confirm')]])), { cards: [...many, cards[4]!] }));
  expect(host.textContent).toContain('Darauf warten „Karte 0“, „Karte 1“, „Karte 2“ und 2 weitere.');
  await click(button('Alle 5 freigeben'));
  expect(releaseCardWaits.mock.lastCall![0].cardIds).toEqual(many.map(item => item.id));
});

it('shortens a very long title in the question and keeps the whole one at hand', async () => {
  const long = 'Wechselgeld berechnen, auch wenn der Automat nur noch große Münzen hat';
  await strip(board({ order: [wait('sign', 'confirm')] }, { cards: cards.map(item => item.id === 'order' ? { ...item, title: long } : item) }));
  const opener = host.querySelector<HTMLElement>('[title="' + long + '"]')!;
  expect(opener.textContent).toBe('„Wechselgeld berechnen, auch wenn der Automat nu…“');
  await click(opener);
  expect(onOpenCard).toHaveBeenCalledExactlyOnceWith('order');
});

it('does not ask about waiting cards that are finished or archived themselves', async () => {
  await strip(board({ order: [wait('sign', 'confirm')], pay: [wait('sign', 'confirm')] },
    { cards: cards.map(item => item.id === 'order' ? { ...item, completedAt: '2026-01-02T10:00:00.000Z' } : item.id === 'pay' ? { ...item, archivedAt: '2026-01-02T10:00:00.000Z' } : item) }));
  expect(host.textContent).toBe('');
});

it('takes one question at a time and comes back to a postponed one only after a change', async () => {
  const waits = (revision: number) => ({ order: [wait('sign', 'confirm', { revision })], pay: [wait('menu', 'confirm')] });
  await strip(board(waits(3)));
  expect(host.textContent).toContain('„Türschild“ ist erledigt.');
  expect(host.textContent).toContain('Noch 1 weitere');
  await click(button('Später'));
  expect(host.textContent).toContain('„Speisekarte“ ist erledigt.');
  await click(button('Später'));
  expect(host.textContent).toBe('');
  // Another view was open in between.
  await act(async () => root.render(null));
  await strip(board(waits(3)));
  expect(host.textContent).toBe('');
  await strip(board(waits(4)));
  expect(host.textContent).toContain('„Türschild“ ist erledigt.');
  expect(releaseCardWaits).not.toHaveBeenCalled();
});

it('says why a release did not work and keeps asking', async () => {
  releaseCardWaits.mockRejectedValue(new Error('An „Türschild“ läuft noch ein Agent.'));
  await strip(board({ order: [wait('sign', 'confirm')] }));
  await click(button('Freigeben'));
  expect(host.querySelector('[role=alert]')!.textContent).toBe('An „Türschild“ läuft noch ein Agent.');
  expect(button('Freigeben')).toBeTruthy();
});

it('reports a card as soon as it waits for nothing any more', async () => {
  await strip(board({ order: [wait('menu', 'open')], pay: [wait('login', 'done')] }));
  expect(host.textContent).toBe('');
  await strip(board({ order: [wait('menu', 'done')], pay: [wait('login', 'done')] }));
  expect(host.querySelector('[role=status]')!.textContent).toBe('„Bestellung“ ist jetzt frei.');
  // The board reads itself again every few seconds. The news stays until someone closes it.
  await strip(board({ order: [wait('menu', 'done')], pay: [wait('login', 'done')] }));
  await strip(board({ order: [wait('menu', 'done')], pay: [wait('login', 'done')] }));
  expect(host.querySelector('[role=status]')!.textContent).toBe('„Bestellung“ ist jetzt frei.');
  await click(button('„Bestellung“'));
  expect(onOpenCard).toHaveBeenCalledExactlyOnceWith('order');
});

it('reports it also when another view was open in between, but once', async () => {
  await strip(board({ order: [wait('menu', 'open')], pay: [wait('menu', 'open')] }));
  await act(async () => root.render(null));
  const free = board({ order: [wait('menu', 'done')], pay: [wait('menu', 'done')] });
  await strip(free);
  expect(host.querySelector('[role=status]')!.textContent).toBe('„Bestellung“ und „Bezahlung“ sind jetzt frei.');
  await click(button('Schließen'));
  expect(host.textContent).toBe('');
  await act(async () => root.render(null));
  await strip(free);
  expect(host.textContent).toBe('');
});

it('asks for the actionable split leaf only, keeping a direct parent check available', async () => {
  const snapshot = board({
    order: [wait('sign', 'confirm')], pay: [wait('sign', 'confirm', { source: 'split' })],
    login: [wait('sign', 'confirm', { source: 'split' })],
  }, { splitParents: ['order', 'pay'] });
  await strip(snapshot);
  expect(host.textContent).toContain('Anmeldung');
  expect(host.textContent).not.toMatch(/Bestellung|Bezahlung/);
  await click(button('Freigeben'));
  expect(releaseCardWaits).toHaveBeenCalledExactlyOnceWith({
    prerequisiteCardId: 'sign', revision: 3, cardIds: ['login'], released: true,
  });
  await field(snapshot, 'order');
  expect(button('Freigeben')).toBeDefined();
  await strip(board({ order: [wait('sign', 'confirm')] }));
  expect(host.textContent).toContain('Bestellung');
});

it('does not announce a split parent when its own input becomes ready', async () => {
  await strip(board({ order: [wait('menu', 'open')], pay: [wait('menu', 'open')] }));
  await strip(board({ order: [wait('menu', 'done')], pay: [wait('menu', 'done')] }, { splitParents: ['order'] }));
  expect(host.textContent).toContain('„Bezahlung“ ist jetzt frei.');
  expect(host.textContent).not.toContain('Bestellung');
});

it('does not call a card free that was unlinked, finished or blocked again', async () => {
  await strip(board({ order: [wait('menu', 'open')], pay: [wait('menu', 'open')] }));
  await strip(board({ pay: [wait('menu', 'done')] }, { cards: cards.map(item => item.id === 'pay' ? { ...item, columnId: 'done' } : item) }));
  expect(host.textContent).toBe('');
  await strip(board({ order: [wait('menu', 'open')] }));
  await strip(board({ order: [wait('menu', 'done')] }));
  expect(host.textContent).toContain('„Bestellung“ ist jetzt frei.');
  await strip(board({ order: [wait('menu', 'open')] }));
  expect(host.textContent).toBe('');
});

it('does not announce an already completed run as newly available on return to the board', async () => {
  await strip(board({ order: [wait('menu', 'open')], pay: [wait('order', 'open')] }));
  await act(async () => root.render(null));
  await strip(board({ order: [wait('menu', 'done')], pay: [wait('order', 'done', { reviewInWorkflow: true })] },
    { sessions: [{ cardId: 'order', state: 'exited' }] as never }));
  expect(host.querySelector('[role=status]')!.textContent).toBe('');
  await strip(board({ order: [wait('menu', 'done')], pay: [wait('order', 'done')] },
    { sessions: [{ cardId: 'order', state: 'exited' }] as never }));
  expect(host.querySelector('[role=status]')!.textContent).toBe('„Bezahlung“ ist jetzt frei.');
});

it('does not report a card that an agent already works on', async () => {
  await strip(board({ order: [wait('menu', 'open')] }));
  await strip(board({ order: [wait('menu', 'done')] }, { sessions: [{ cardId: 'order', state: 'running' }] as never }));
  expect(host.textContent).toBe('');
});

it('keeps the news of one project out of another', async () => {
  await strip(board({ order: [wait('menu', 'open')] }));
  project++;
  await strip(board({ order: [wait('menu', 'done')] }));
  expect(host.textContent).toBe('');
});

it('offers the same field in a dialog for the menu of a card', async () => {
  const close = vi.fn();
  await act(async () => root.render(<CardWaitsDialog language="de" snapshot={board({ order: [wait('menu', 'open')] })} card={cards[1]!} mutate={mutate} onClose={close} />));
  const dialog = document.querySelector('dialog')!;
  expect(dialog.open).toBe(true);
  expect(dialog.querySelector('h2')!.textContent).toBe('Bestellung');
  expect(dialog.querySelector('.card-waits-list')!.textContent).toContain('Speisekarte');
  // The board behind the dialog cannot be reached, so nothing leads there.
  expect([...dialog.querySelectorAll('.card-waits-list button')].map(item => item.getAttribute('aria-label'))).toEqual(['Nicht mehr auf „Speisekarte“ warten']);
  await act(async () => dialog.querySelector<HTMLButtonElement>('[aria-label="Schließen"]')!.click());
  expect(close).toHaveBeenCalledTimes(1);
});

it('speaks every language of the app and leaves titles alone', async () => {
  const snapshot = board({ order: [wait('sign', 'confirm')] });
  for (const [language, words] of [['en', 'Waits for'], ['fr', 'Attend'], ['zh-CN', '等待'], ['ru', 'Ждёт']] as const) {
    await field(snapshot, 'order', { language });
    expect(host.querySelector('h3')!.textContent).toBe(words);
    expect(host.textContent).toContain('Türschild');
    expect(host.textContent).not.toMatch(/Freigabe|Erledigt|Karte|suchen/u);
  }
});
