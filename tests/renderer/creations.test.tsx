// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CardCreations } from '../../src/renderer/components/CardCreations';
import { CreationStudio } from '../../src/renderer/components/CreationStudio';
import { DesignInspectionView } from '../../src/renderer/components/DesignInspectionView';
import { SharedDesignView } from '../../src/renderer/components/SharedDesignView';
import { useTeamProjectNews } from '../../src/renderer/team-project-news';
import type { Creation, CreationCall, CreationRound, CreationsView } from '../../src/shared/creations';

vi.mock('../../src/renderer/team-project-news', async original => { const real = await original<typeof import('../../src/renderer/team-project-news')>(); return { ...real, useTeamProjectNews: vi.fn(real.useTeamProjectNews) }; });

const svg = (id: string) => `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 9 9'><circle cx='4' cy='4' r='${id.length}'/></svg>`;
const drawing = (id: string) => ({ id, name: `Münze ${id}`, svg: svg(id) });
const round = (id: string, wish: string, change?: string): CreationRound => ({ id, wish, ...(change && { change }), icons: ['a', 'b'].map(part => drawing(id + part)), usage: { name: 'Nora', kind: 'codex', role: 'design' } });
const kept = (id: string, more: Partial<Creation> = {}): Creation => ({ ...drawing(id), kind: 'icon', cards: [], mine: true, ...more });

let node: HTMLElement, root: ReturnType<typeof createRoot>, calls: CreationCall[], view: CreationsView, refuse: string | undefined;
/** Stands in for the main process, with the same steps. */
const creations = vi.fn(async (call: CreationCall): Promise<CreationsView> => {
  calls.push(call);
  if (refuse && call.action !== 'read') { const reason = refuse; refuse = undefined; throw new Error(reason); }
  const all = () => [...view.rounds.flatMap(({ icons }) => icons), ...view.collection];
  if (call.action === 'draw') { delete view.failure; view.asking = call.basis ? { wish: all().find(({ id }) => id === call.basis)!.name, change: call.words } : { wish: call.words }; }
  if (call.action === 'cancel') delete view.asking;
  if (call.action === 'forget') view.rounds = view.rounds.filter(({ id }) => id !== call.roundId);
  if (call.action === 'keep') view.collection.push(kept(call.creationId));
  if (call.action === 'renameCreation') view.collection = view.collection.map(item => item.id === call.creationId ? { ...item, name: call.name } : item);
  if (call.action === 'removeCreation') view.collection = view.collection.filter(({ id }) => id !== call.creationId);
  if (call.action === 'hangCreation') view.collection = view.collection.map(item => item.id === call.creationId ? { ...item, cards: call.on ? [...item.cards, call.cardId] : item.cards.filter(id => id !== call.cardId) } : item);
  return structuredClone(view);
});
const cards = [{ id: 'c1', title: 'Laden bauen' }, { id: 'c2', title: 'Hafen beleuchten' }, { id: 'c3', title: 'Boot steuern' }];
const saveCreation = vi.fn(async (_: object) => ({ file: '/tmp/muenze.png' }));

beforeEach(() => {
  calls = []; refuse = undefined;
  view = { projectId: 'p', may: true, paused: false, collection: [], rounds: [] };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', { creations, saveCreation, agents: async () => [{ id: 'a', kind: 'codex', enabled: true, name: 'Nora', args: [] }],
    conversationAgent: async () => ({ settings: { agentId: 'a' }, overrideId: 'a', workflowId: null }) });
  vi.stubGlobal('confirm', vi.fn(() => true));
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; };
  node = document.createElement('div'); document.body.append(node); root = createRoot(node);
});
afterEach(async () => { await act(async () => { root.unmount(); }); node.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const show = (props = {}) => act(async () => { root.render(<CreationStudio scope={{ projectId: 'p' }} cards={cards} {...props} />); });
const button = (name: string) => [...node.querySelectorAll('button')].find(item => (item.getAttribute('aria-label') ?? item.textContent) === name)!;
const press = (name: string) => act(async () => { button(name).click(); });
const field = () => node.querySelector<HTMLTextAreaElement>('.creation-ask textarea')!;
const type = (value: string, input: HTMLInputElement | HTMLTextAreaElement = field()) => act(async () => {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
});
const asked = (action: CreationCall['action']) => calls.filter(call => call.action === action);
const dialog = () => node.querySelector('dialog')!;
const settles = async (check: () => void) => {
  for (let left = 1_000; ; left--) {
    await act(async () => { await new Promise(done => setTimeout(done, 25)); });
    try { check(); return; } catch (reason) { if (!left) throw reason; }
  }
};

it('asks for one thing at first and shows the suggestions when they are there', async () => {
  await show();
  expect(node.querySelectorAll('.creation-tile')).toHaveLength(0);
  expect(button('Icons zeichnen').disabled).toBe(true);
  await type('Münze, golden');
  await press('Icons zeichnen');
  expect(asked('draw')).toEqual([{ projectId: 'p', action: 'draw', words: 'Münze, golden', language: 'de' }]);
  expect(node.querySelectorAll('.creation-tile[data-waiting]')).toHaveLength(4);
  expect(node.querySelector('[role="status"]')!.textContent).toContain('Der Agent zeichnet: Münze, golden');
  expect(field().value).toBe('');
  view = { ...view, rounds: [round('r1', 'Münze, golden')] }; delete view.asking;
  await settles(() => expect(node.querySelectorAll('.creation-tile img')).toHaveLength(2));
  expect(node.querySelector('.creation-tile img')!.getAttribute('src')).toBe(`data:image/svg+xml,${encodeURIComponent(svg('r1a'))}`);
  expect(node.textContent).toContain('Münze, golden');
  // A drawing is only ever a picture, never a part of the page.
  expect(node.querySelector('.creation-studio circle')).toBeNull();
});

it('can be called off, and says when no drawing came', async () => {
  await show();
  await type('Münze');
  await press('Icons zeichnen');
  await press('Abbrechen');
  expect(asked('cancel')).toHaveLength(1);
  expect(node.querySelectorAll('[data-waiting]')).toHaveLength(0);
  view.failure = 'Es kam keine brauchbare Zeichnung zurück. Versuch es noch einmal oder beschreib es anders.';
  await act(async () => { root.unmount(); }); root = createRoot(node);
  await show();
  expect(node.querySelector('[role="alert"]')!.textContent).toBe(view.failure);
});

it('keeps the words when the question could not start', async () => {
  await show();
  await type('Münze');
  refuse = 'Wähle zuerst einen Agenten mit Codex oder Claude Code zum Zeichnen.';
  await press('Icons zeichnen');
  expect(node.querySelector('[role="alert"]')!.textContent).toContain('Wähle zuerst einen Agenten');
  expect(field().value).toBe('Münze');
});

it('gives the words back when nothing came of them, and only then', async () => {
  const over = (more: Partial<CreationsView>) => { view = { ...view, ...more }; delete view.asking; };
  view.rounds = [round('r1', 'Münze, golden')];
  await show();
  await type('Schatztruhe');
  await press('Icons zeichnen');
  expect(field().value).toBe('');
  over({ failure: 'Es kam keine brauchbare Zeichnung zurück. Versuch es noch einmal oder beschreib es anders.' });
  await settles(() => expect(field().value).toBe('Schatztruhe'));
  await press('Icons zeichnen');
  await press('Abbrechen');
  expect(field().value).toBe('Schatztruhe');
  await press('Münze r1b');
  await type('dickerer Rand');
  await press('Nachbessern');
  over({ failure: 'Der Agent hat nicht geantwortet.' });
  await settles(() => expect(field().value).toBe('dickerer Rand'));
  expect(button('Münze r1b').getAttribute('aria-pressed')).toBe('true');
  await press('Nachbessern');
  over({ failure: undefined, rounds: [...view.rounds, round('r2', 'Münze, golden', 'dickerer Rand')] });
  await settles(() => expect(button('Münze r2a')).toBeDefined());
  expect(field().value).toBe('Schatztruhe');
  await press('Icons zeichnen');
  over({ rounds: [...view.rounds, round('r3', 'Schatztruhe')] });
  await settles(() => expect(button('Münze r3a')).toBeDefined());
  expect(field().value).toBe('');
  // Words about one icon never end up at another one.
  view.collection = [kept('k1')];
  await press('Münze r3a');
  await type('größer');
  await press('Nachbessern');
  await press('Münze k1');
  await act(async () => { [...dialog().querySelectorAll('button')].find(item => item.textContent === 'Nachbessern')!.click(); });
  over({ failure: 'Der Agent hat nicht geantwortet.' });
  await settles(() => expect(node.querySelector('[role="alert"]')).not.toBeNull());
  expect(field().value).toBe('');
});

it('goes on from the icon that is picked, and back to something new', async () => {
  view.rounds = [round('r1', 'Münze, golden')];
  await show();
  await type('Stern');
  await press('Münze r1b');
  expect(button('Münze r1b').getAttribute('aria-pressed')).toBe('true');
  expect(field().getAttribute('aria-label')).toBe('Was soll daran anders sein?');
  // What was being written for something new waits there.
  expect(field().value).toBe('');
  await type('dickerer Rand');
  await press('Nachbessern');
  expect(asked('draw')).toEqual([{ projectId: 'p', action: 'draw', words: 'dickerer Rand', basis: 'r1b', language: 'de' }]);
  expect(node.querySelector('[role="status"]')!.textContent).toContain('Der Agent bessert nach: dickerer Rand');
  // The icon it grows out of stays in sight.
  expect(node.querySelectorAll('[data-waiting] img')).toHaveLength(4);
  view.rounds = [...view.rounds, round('r2', 'Münze, golden', 'dickerer Rand')]; delete view.asking;
  await settles(() => expect(button('Münze r2a')).toBeDefined());
  expect(button('Münze r2a').getAttribute('aria-pressed')).toBe('false');
  expect(field().value).toBe('Stern');
  expect(node.textContent).toContain('2 von 2');
  await press('Frühere Vorschläge');
  expect(button('Münze r1a')).toBeDefined();
  expect(button('Frühere Vorschläge').disabled).toBe(true);
  await press('Spätere Vorschläge');
  expect(button('Münze r2a')).toBeDefined();
  await press('Münze r2a');
  await press('Auswahl aufheben');
  expect(button('Münze r2a').getAttribute('aria-pressed')).toBe('false');
  await press('Vorschläge verwerfen');
  expect(asked('forget')).toEqual([{ projectId: 'p', action: 'forget', roundId: 'r2' }]);
  expect(button('Münze r1a')).toBeDefined();
});

it('takes an icon into the collection and hangs it on a card', async () => {
  view.rounds = [round('r1', 'Münze')];
  await show();
  await press('Münze r1a');
  await press('In die Sammlung');
  expect(asked('keep')).toEqual([{ projectId: 'p', action: 'keep', creationId: 'r1a' }]);
  expect(node.querySelectorAll('.creation-collection li')).toHaveLength(1);
  expect(button('In die Sammlung')).toBeUndefined();
  await press('An Karte hängen');
  expect(dialog().open).toBe(true);
  const search = dialog().querySelector<HTMLInputElement>('input[type="search"]')!;
  expect(dialog().querySelectorAll('.creation-cards-found button')).toHaveLength(3);
  await type('hafen', search);
  expect([...dialog().querySelectorAll('.creation-cards-found button')].map(item => item.textContent)).toEqual(['Hafen beleuchten']);
  await press('Hafen beleuchten');
  expect(asked('hangCreation')).toEqual([{ projectId: 'p', action: 'hangCreation', creationId: 'r1a', cardId: 'c2', on: true }]);
  expect(dialog().querySelector('.creation-cards')!.textContent).toContain('Hafen beleuchten');
  // With every card served there is nothing to complain about, only when somebody looks for one.
  await press('Laden bauen');
  await press('Boot steuern');
  expect(dialog().textContent).not.toContain('Keine offene Karte gefunden.');
  await type('xyz', search);
  expect(dialog().textContent).toContain('Keine offene Karte gefunden.');
  await press('Von „Hafen beleuchten“ abnehmen');
  expect(asked('hangCreation').at(-1)).toMatchObject({ cardId: 'c2', on: false });
  await press('Schließen');
  expect(dialog()).toBeNull();
});

it('names, saves, improves and removes something from the collection', async () => {
  view.collection = [kept('k1', { cards: ['c1', 'gone1234'] }), kept('k2', { by: 'Mara', mine: false })];
  const onOpenCard = vi.fn();
  await show({ onOpenCard });
  await press('Münze k1');
  const name = dialog().querySelector<HTMLInputElement>('.creation-name')!;
  await type('Goldmünze', name);
  await act(async () => { name.blur(); name.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); });
  expect(asked('renameCreation')).toEqual([{ projectId: 'p', action: 'renameCreation', creationId: 'k1', name: 'Goldmünze' }]);
  await press('PNG');
  expect(saveCreation).toHaveBeenLastCalledWith({ projectId: 'p', creationId: 'k1', format: 'png' });
  await press('SVG');
  expect(saveCreation).toHaveBeenLastCalledWith({ projectId: 'p', creationId: 'k1', format: 'svg' });
  await press('Laden bauen');
  expect(onOpenCard).toHaveBeenCalledWith('c1');
  await press('Goldmünze');
  await press('Nachbessern');
  expect(dialog()).toBeNull();
  expect(field().getAttribute('aria-label')).toBe('Was soll daran anders sein?');
  expect(document.activeElement).toBe(field());
  await type('ohne Glanz');
  await press('Nachbessern');
  expect(asked('draw')).toEqual([{ projectId: 'p', action: 'draw', words: 'ohne Glanz', basis: 'k1', language: 'de' }]);
  delete view.asking;
  await press('Goldmünze');
  vi.mocked(window.confirm).mockReturnValueOnce(false);
  await press('Aus der Sammlung entfernen');
  expect(asked('removeCreation')).toEqual([]);
  await press('Aus der Sammlung entfernen');
  expect(vi.mocked(window.confirm)).toHaveBeenLastCalledWith('„Goldmünze“ auch von 2 Karten nehmen und aus der Sammlung entfernen?');
  expect(asked('removeCreation')).toEqual([{ projectId: 'p', action: 'removeCreation', creationId: 'k1' }]);
  expect(dialog()).toBeNull();
  // Somebody else put this one there.
  await press('Münze k2');
  expect(dialog().textContent).toContain('Von Mara');
  expect(dialog().querySelector('.creation-name')!.tagName).toBe('H2');
  expect(button('Aus der Sammlung entfernen')).toBeUndefined();
});

it('leaves the collection alone for somebody who may not change it, and with an older team server', async () => {
  const team = { workspaceId: 'w', expectedMemberId: 'm' }, teamBoard = vi.fn(async () => ({ cards: [{ id: 'c1', title: 'Teamkarte' }, { id: 'c9', title: 'Erledigt', completedAt: '2026-12-25' }] }));
  Object.assign(window.studio, { teamBoard, startTeamBoardWatch: async () => {}, stopTeamBoardWatch: async () => {}, onTeamBoardEvent: () => () => {} });
  view = { ...view, rounds: [round('r1', 'Münze')], collection: [kept('k1')] };
  await show({ scope: { projectId: 'p', team }, cards: undefined });
  expect(vi.mocked(useTeamProjectNews).mock.lastCall!.slice(0, 2)).toEqual(['w', 'p']);
  await press('Münze k1');
  expect([...dialog().querySelectorAll('.creation-cards-found button')].map(item => item.textContent)).toEqual(['Teamkarte']);
  expect(teamBoard).toHaveBeenCalledWith({ workspaceId: 'w', projectId: 'p', expectedMemberId: 'm' });
  await press('Schließen');
  view.may = false;
  await act(async () => { vi.mocked(useTeamProjectNews).mock.lastCall![2](); });
  await press('Münze r1a');
  expect(button('In die Sammlung')).toBeUndefined();
  expect(button('Als PNG speichern')).toBeDefined();
  expect(node.textContent).toContain('Aufnehmen kann, wer hier Agenten starten oder Karten verwalten darf.');
  await press('Münze k1');
  expect(dialog().querySelector('input[type="search"]')).toBeNull();
  await press('Schließen');
  view = { ...view, unsupported: true, collection: [] };
  await act(async () => { vi.mocked(useTeamProjectNews).mock.lastCall![2](); });
  expect(node.textContent).toContain('Der Teamserver kennt diese Sammlung noch nicht. Speichere das Icon so lange als Datei.');
});

it('does not start anything while the project is paused', async () => {
  view.paused = true;
  await show();
  await type('Münze');
  expect(button('Icons zeichnen').disabled).toBe(true);
  expect(node.textContent).toContain('Das Projekt ist angehalten.');
});

it('stands next to the style in the Design tab, here and in a team', async () => {
  const design = { projectId: 'p', workspaceId: 'w', history: [], draft: { text: '', requestScreenshot: false }, approved: null, revision: 0 };
  Object.assign(window.studio, { projectStyle: async () => ({ projectId: 'p', workspaceId: null, revision: 0, approved: null, paused: false, desk: null }), onDesignSelection: () => () => {},
    designInspectionSetVisible: async () => ({ projectId: null, sourceUrl: null, ready: false, armed: false, themePreview: null }), designInspectionSetBounds: async () => {}, designGuide: async () => ({ ...design, workspaceId: null }),
    teamDesignGuide: async () => ({ projectId: 'p', workspaceId: 'w', memberId: 'o', projectName: 'Beispielprojekt', approved: null, ownerGuide: design }), teamWorkspace: async () => ({ member: { id: 'o' }, projects: [{ id: 'p' }] }),
    listProjectWireframes: async () => ({ items: [], moreAvailable: false }), listProjectQaCaptures: async () => ({ items: [], moreAvailable: false }), designSelections: async () => [],
    startTeamBoardWatch: async () => {}, stopTeamBoardWatch: async () => {}, onTeamBoardEvent: () => () => {} });
  const studio = window.studio as unknown as Record<string, unknown>;
  vi.stubGlobal('studio', new Proxy(studio, { get: (own, name) => name in own ? own[name as string] : async () => { throw new Error('Not here'); } }));
  const views = [<DesignInspectionView projectId="p" active cards={[]} startChat columns={[]} queueState={{} as never} onOpenCard={() => {}} onCreated={() => {}} />, <SharedDesignView workspaceId="w" projectId="p" />];
  for (const [index, element] of views.entries()) {
    await act(async () => { root.render(element); });
    await settles(() => expect(button('Erstellen')).toBeDefined());
    await press('Erstellen');
    const tab = node.querySelector<HTMLElement>('[data-mode]')!;
    expect(tab.dataset.mode).toBe('create');
    expect(button('Erstellen').getAttribute('aria-pressed')).toBe('true');
    expect(tab.querySelector('.creation-studio')).not.toBeNull();
    expect(tab.querySelector('.design-guide')!.closest('[hidden]')).not.toBeNull();
    expect(calls.at(-1)).toEqual({ projectId: 'p', action: 'read', ...(index && { team: { workspaceId: 'w', expectedMemberId: 'o' } }) });
    await act(async () => { root.unmount(); }); root = createRoot(node);
  }
});

it('shows at a card what hangs there, and nothing at all without', async () => {
  let items = [drawing('a'), drawing('b')], may = true;
  const cardCreations = vi.fn(async (call: { creationId?: string }) => { items = items.filter(({ id }) => id !== call.creationId); return { may, items }; });
  vi.stubGlobal('studio', { cardCreations });
  const card = (props = {}) => act(async () => { root.render(<CardCreations key={JSON.stringify(props)} projectId="p" cardId="c" {...props} />); });
  await card();
  expect([...node.querySelectorAll('img')].map(image => image.alt)).toEqual(['Münze a', 'Münze b']);
  await press('„Münze a“ von dieser Karte nehmen');
  expect(cardCreations).toHaveBeenLastCalledWith({ projectId: 'p', cardId: 'c', creationId: 'a' });
  expect(node.querySelectorAll('img')).toHaveLength(1);
  may = false;
  await card({ team: { workspaceId: 'w', expectedMemberId: 'm' } });
  expect(cardCreations).toHaveBeenLastCalledWith({ projectId: 'p', cardId: 'c', team: { workspaceId: 'w', expectedMemberId: 'm' } });
  expect(node.querySelectorAll('button')).toHaveLength(0);
  items = [];
  await card({ cardId: 'd' });
  expect(node.innerHTML).toBe('');
});
