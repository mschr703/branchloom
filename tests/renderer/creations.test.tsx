// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CreationStudio } from '../../src/renderer/components/CreationStudio';
import { creationPhrases } from '../../src/renderer/creations-language';
import { DesignInspectionView } from '../../src/renderer/components/DesignInspectionView';
import { SharedDesignView } from '../../src/renderer/components/SharedDesignView';
import { useTeamProjectNews } from '../../src/renderer/team-project-news';
import type { Creation, CreationCall, CreationRound, CreationsView } from '../../src/shared/creations';

vi.mock('../../src/renderer/team-project-news', async original => { const real = await original<typeof import('../../src/renderer/team-project-news')>(); return { ...real, useTeamProjectNews: vi.fn(real.useTeamProjectNews) }; });

const svg = (id: string) => `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 9 9'><circle cx='4' cy='4' r='${id.length}'/></svg>`;
const drawing = (id: string) => ({ id, name: `Münze ${id}`, svg: svg(id) });
const round = (id: string, wish: string, change?: string): CreationRound => ({ id, wish, ...(change && { change }), icons: ['a', 'b'].map(part => drawing(id + part)), usage: { name: 'Nora', kind: 'codex', role: 'design' } });
const kept = (id: string, more: Partial<Creation> = {}): Creation => ({ ...drawing(id), kind: 'icon', cards: [], mine: true, ...more });

const file = (name: string) => ({ file: `${name}.png`, size: 9, sha256: 'a'.repeat(64) });
const pictures = (id: string, change?: string): CreationRound => ({ id, wish: 'Hafen', ...(change && { change }), icons: ['a', 'b'].map(part => ({ id: id + part, name: `Hafen ${id}${part}`, file: file(id + part) })) });
/** A suggested picture as the project keeps it. */
const painted = (id: string): Creation | undefined => { const found = view.rounds.flatMap(({ icons }) => icons).find(icon => icon.id === id); return found?.file && { id, name: found.name, file: found.file, kind: 'picture', cards: [], mine: true, here: true }; };
let node: HTMLElement, root: ReturnType<typeof createRoot>, calls: CreationCall[], view: CreationsView, refuse: string | undefined;
/** Stands in for the main process, with the same steps. */
const creations = vi.fn(async (call: CreationCall): Promise<CreationsView> => {
  calls.push(call);
  if (refuse && call.action !== 'read') { const reason = refuse; refuse = undefined; throw new Error(reason); }
  const all = () => [...view.rounds.flatMap(({ icons }) => icons), ...view.collection];
  if (call.action === 'draw') { delete view.failure; const from = all().find(({ id }) => id === call.basis); view.asking = from ? { kind: from.file ? 'picture' : 'icon', wish: from.name, change: call.words } : { kind: call.kind ?? 'icon', wish: call.words }; }
  if (call.action === 'cancel') delete view.asking;
  if (call.action === 'forget') view.rounds = view.rounds.filter(({ id }) => id !== call.roundId);
  if (call.action === 'keep') {
    view.collection.push(painted(call.creationId) ?? kept(call.creationId));
    view.folders?.find(folder => folder.id === call.folderId)?.creationIds.push(call.creationId);
  }
  if (call.action === 'addCreationFolder') view.folders!.push({ id: call.folderId, parentId: call.parentId, name: call.name, mine: true, creationIds: [] });
  if (call.action === 'renameCreationFolder') view.folders!.find(folder => folder.id === call.folderId)!.name = call.name;
  if (call.action === 'removeCreationFolder') view.folders = view.folders!.filter(folder => folder.id !== call.folderId);
  if (call.action === 'moveCreation') {
    view.collection.find(item => item.id === call.creationId)!.locationRevision = call.expectedRevision + 1;
    for (const folder of view.folders!) {
      folder.creationIds = folder.creationIds.filter(id => id !== call.creationId);
      if (folder.id === call.folderId) folder.creationIds.push(call.creationId);
    }
  }
  if (call.action === 'renameCreation') view.collection = view.collection.map(item => item.id === call.creationId ? { ...item, name: call.name } : item);
  if (call.action === 'removeCreation') view.collection = view.collection.filter(({ id }) => id !== call.creationId);
  if (call.action === 'hangCreation') view.collection = view.collection.map(item => item.id === call.creationId ? { ...item, cards: call.on ? [...item.cards, call.cardId] : item.cards.filter(id => id !== call.cardId) } : item);
  return structuredClone(view);
});
const cards = [{ id: 'c1', title: 'Laden bauen' }, { id: 'c2', title: 'Hafen beleuchten' }, { id: 'c3', title: 'Boot steuern' }];
const saveCreation = vi.fn(async (_: object) => ({ file: '/tmp/muenze.png' }));

beforeEach(() => {
  calls = []; refuse = undefined;
  view = { projectId: 'p', may: true, paused: false, collection: [], rounds: [], needs: [] };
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

it('adds and renames a subfolder, keeps a suggestion there and returns to it after preview', async () => {
  view.folders = [];
  view.rounds = [round('r1', 'Münze')];
  const file = vi.fn(async () => null);
  Object.assign(window.studio, { addCreationFile: file });
  await show();
  const field = () => node.querySelector<HTMLInputElement>('.creation-folder-name input')!;
  const write = async (value: string) => { await type(value, field()); await press('Ordner speichern'); };
  await press('Neuer Ordner');
  expect(document.activeElement).toBe(field());
  await type('abbrechen', field());
  await act(async () => { field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
  expect(asked('addCreationFolder')).toHaveLength(0);
  for (const name of ['Zug', 'Wagen']) { await press('Neuer Ordner'); await write(name); }
  const [parent, child] = view.folders!;
  expect(child!.parentId).toBe(parent!.id);
  await press('Ordner umbenennen'); await write('Speisewagen');
  expect(node.querySelector('.creation-path')!.textContent).toContain('ZugSpeisewagen');
  await press('Datei hinzufügen');
  expect(file).toHaveBeenCalledWith({ projectId: 'p', folderId: child!.id });
  await press('Münze r1a'); await press('In die Sammlung');
  expect(asked('keep')).toEqual([{ action: 'keep', projectId: 'p', creationId: 'r1a', folderId: child!.id }]);
  expect(button('Leeren Ordner entfernen')).toBeUndefined();
  await press('Ordner ausblenden');
  const tile = node.querySelector<HTMLButtonElement>('[data-creation="r1a"] button')!;
  const list = node.querySelector('.creation-collection ul')!;
  list.scrollTop = 42;
  await act(async () => { tile.click(); });
  await press('Schließen');
  expect(document.activeElement).toBe(tile);
  expect(node.querySelector('.creation-folders')).toBeNull();
  expect(node.querySelector('.creation-collection ul')!.scrollTop).toBe(42);
  await press('Ordner einblenden');
  await press('Ohne Ordner');
  expect(node.querySelector('[data-creation="r1a"]')).toBeNull();
  await press('Speisewagen');
  expect(node.querySelector('[data-creation="r1a"]')).not.toBeNull();
});

it('says which folder is open and how much lies in each, and lets the drafts come out of it once somebody opens one', async () => {
  const folder = (id: string, name: string, creationIds: string[]) => ({ id, name, parentId: null, mine: true, creationIds });
  view.folders = [folder('a', 'Wagen', ['1', '2']), folder('b', 'Zug', [])];
  view.collection = [kept('1'), kept('2'), kept('3')];
  await show();
  const inside = () => node.querySelector<HTMLElement>('.creation-open')!, rows = () => [...node.querySelectorAll<HTMLElement>('.creation-folders button')];
  const marks = () => rows().map(row => row.querySelector('.folder-mark')?.hasAttribute('data-open'));
  expect(rows().map(row => row.querySelector<HTMLElement>('[data-count]')?.dataset.count)).toEqual(['1', '2', undefined]);
  expect([inside().getAttribute('aria-label'), inside().dataset.turned]).toEqual(['Ohne Ordner', undefined]);
  // What lies in no folder does not look like one either.
  expect(marks()).toEqual([undefined, false, false]);
  await press('Wagen');
  expect([inside().getAttribute('aria-label'), inside().dataset.turned]).toEqual(['Wagen', 'true']);
  expect(marks()).toEqual([undefined, true, false]);
  expect(inside().style.getPropertyValue('--tab')).toBe('1');
  expect([...inside().querySelectorAll('li')]).toHaveLength(2);
  // What can be done with a folder stands where its drafts are.
  expect(inside().contains(button('Ordner umbenennen'))).toBe(true);
  await press('Ordner umbenennen');
  expect(inside().contains(node.querySelector('.creation-folder-name'))).toBe(true);
});

it('moves one linked item by dragging and back from the dialog without changing its card', async () => {
  view.folders = [{ id: 'a', name: 'Wagen', parentId: null, mine: true, creationIds: [] }];
  view.collection = [kept('1', { cards: ['c1'] }), kept('2'), kept('3', { mine: false })];
  await show();
  const tile = button('Münze 1'), drop = button('Wagen');
  expect(tile.draggable).toBe(true);
  expect(button('Münze 3').draggable).toBe(false);
  const data = new Map<string, string>();
  const send = (target: HTMLElement, type: string) => act(async () => {
    target.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), { dataTransfer: { setData: data.set.bind(data), getData: data.get.bind(data) } }));
  });
  await send(drop, 'drop');
  expect(asked('moveCreation')).toHaveLength(0);
  await send(tile, 'dragstart'); await send(drop, 'dragover'); await send(drop, 'drop');
  expect(asked('moveCreation')).toMatchObject([{ creationId: '1', from: null, folderId: 'a', expectedRevision: 0 }]);
  expect(node.querySelectorAll('.creation-collection li')).toHaveLength(2);
  await press('Wagen'); await press('Münze 1');
  const select = dialog().querySelector<HTMLSelectElement>('.creation-location select')!;
  expect(select.value).toBe('a');
  await act(async () => { select.value = ''; select.dispatchEvent(new Event('change', { bubbles: true })); });
  expect(asked('moveCreation')).toHaveLength(1);
  await press('Verschieben'); await press('Schließen');
  expect(asked('moveCreation')[1]).toMatchObject({ creationId: '1', from: 'a', folderId: null, expectedRevision: 1 });
  expect(asked('hangCreation')).toHaveLength(0);
  expect(button('Münze 1').title).toContain('1 Karte');
  await press('Wagen'); await press('Leeren Ordner entfernen');
  expect(view.folders).toEqual([]);
});

it('removes folder editing after a rights change and the whole view on explicit team access denial', async () => {
  const team = { workspaceId: 'w', expectedMemberId: 'm' };
  Object.assign(window.studio, { startTeamBoardWatch: async () => {}, stopTeamBoardWatch: async () => {}, onTeamBoardEvent: () => () => {} });
  view.collection = [kept('k1')];
  await show({ scope: { projectId: 'p', team } });
  expect(button('Neuer Ordner')).toBeUndefined();
  const refresh = () => act(async () => { vi.mocked(useTeamProjectNews).mock.lastCall![2](); });
  view.folders = [{ id: 'a', name: 'Zug', parentId: null, mine: true, creationIds: [] }];
  await refresh();
  expect(button('Neuer Ordner')).toBeDefined();
  view.may = false;
  await refresh();
  expect(button('Neuer Ordner')).toBeUndefined();
  expect(button('Münze k1').draggable).toBe(false);
  await press('Münze k1');
  expect(dialog().querySelector('.creation-location')).toBeNull();
  creations.mockRejectedValueOnce(new Error('Dafür fehlt dir das Recht in diesem Projekt.'));
  await refresh();
  expect(node.textContent).not.toContain('Zug');
  expect(node.textContent).not.toContain('Münze k1');
  expect(node.querySelector('dialog')).toBeNull();
  expect(node.querySelector('[role="alert"]')!.textContent).toContain('Dafür fehlt dir das Recht');
});

it('names folder actions and conflicts in each application language', () => {
  for (const language of ['en', 'fr', 'zh-CN', 'ru'] as const) {
    const t = creationPhrases.speak(language);
    for (const key of ['Neuer Ordner', 'Ordner umbenennen', 'Verschieben', 'Leeren Ordner entfernen', 'Die Sammlung hat sich geändert. Prüfe den Ordner noch einmal.'] as const)
      expect(t(key)).not.toBe(key);
  }
});

it('previews and exports the selected earlier version without exposing write or approval actions', async () => {
  view.collection = [kept('new', { version: { seriesId: 'draft', number: 2 }, cards: ['c1'] })];
  view.past = [kept('earlier', { version: { seriesId: 'draft', number: 1 }, mine: false })];
  view.folders = [{ id: 'a', name: 'Wagen', parentId: null, mine: true, creationIds: [] }];
  await show();
  await press('Münze new · Fassung 2');
  const select = dialog().querySelector<HTMLSelectElement>('.creation-location select')!;
  expect([...select.options].map(option => option.value)).toEqual(['new', 'earlier']);
  await act(async () => { select.value = 'earlier'; select.dispatchEvent(new Event('change', { bubbles: true })); });
  expect(dialog().getAttribute('aria-label')).toBe('Münze earlier');
  expect(dialog().querySelector('img')!.getAttribute('src')).toContain(encodeURIComponent(svg('earlier')));
  expect(dialog().querySelector('.creation-about input')).toBeNull();
  for (const name of ['Passt', 'Nachbessern', 'Ordner', 'Aus der Sammlung entfernen']) expect(button(name)).toBeUndefined();
  await press('SVG');
  expect(saveCreation).toHaveBeenLastCalledWith({ projectId: 'p', creationId: 'earlier', format: 'svg' });
  await press('Zurück zu Fassung 2');
  expect(dialog().getAttribute('aria-label')).toBe('Münze new');
  expect(dialog().querySelector('input[type="search"]')).not.toBeNull();
  expect(asked('hangCreation')).toHaveLength(0);
  expect(asked('keep')).toHaveLength(0);
});

it('names the new version and states that an approved card keeps its existing version', async () => {
  view.collection = [kept('old', { cards: ['c1'] })];
  view.past = [];
  view.rounds = [{ ...round('r1', 'Münze', 'Größer'), versionOf: 'old' }];
  await show();
  await press('Münze r1a');
  expect(node.textContent).toContain('An den Karten bleibt die bisherige Fassung von „Münze old“.');
  expect(asked('keep')).toHaveLength(0);
  await press('Neue Fassung speichern');
  expect(asked('keep')).toEqual([{ action: 'keep', projectId: 'p', creationId: 'r1a' }]);
  expect(asked('hangCreation')).toHaveLength(0);
});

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
  expect(node.querySelector('.creation-tiles circle')).toBeNull();
  expect(node.querySelector('.creation-why')!.textContent).toBe('2 Vorschläge zur Auswahl. Nimm den, der am besten passt, oder lass ihn noch ändern.');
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
  expect(node.textContent).toContain('Der Teamserver kennt diese Sammlung noch nicht. Speichere es so lange als Datei.');
});

it('does not start anything while the project is paused', async () => {
  view.paused = true;
  await show();
  await type('Münze');
  expect(button('Icons zeichnen').disabled).toBe(true);
  expect(node.textContent).toContain('Das Projekt ist angehalten.');
});

it('stands next to the style in the Design tab, here and in a team', async () => {
  const imports = new Set<() => void>();
  const onStudioImportsChanged = (callback: () => void) => {
    imports.add(callback);
    return () => { imports.delete(callback); };
  };
  const design = { projectId: 'p', workspaceId: 'w', history: [], draft: { text: '', requestScreenshot: false }, approved: null, revision: 0 };
  Object.assign(window.studio, { onStudioImportsChanged, projectStyle: async () => ({ projectId: 'p', workspaceId: null, revision: 0, approved: null, paused: false, desk: null }), onDesignSelection: () => () => {},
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
    const request = { projectId: 'p', action: 'read', ...(index && { team: { workspaceId: 'w', expectedMemberId: 'o' } }) };
    expect(calls.at(-1)).toEqual(request);
    expect(imports.size).toBe(1);
    const count = calls.length;
    await act(async () => { for (const refresh of imports) refresh(); });
    expect(calls.slice(count)).toEqual([request]);
    await act(async () => { root.unmount(); }); root = createRoot(node);
    expect(imports.size).toBe(0);
  }
});

const choose = (kind: string) => act(async () => { [...node.querySelectorAll<HTMLInputElement>('.creation-kinds input')].find(input => input.closest('label')!.textContent === kind)!.click(); });
const chosenKind = () => node.querySelector('.creation-kinds label:has(:checked)')!.textContent;
const content = () => { const read = vi.fn(async ({ creationId }: { creationId: string }) => ({ type: 'image/png', bytes: new TextEncoder().encode(creationId) })); Object.assign(window.studio, { creationContent: read }); vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:picture', revokeObjectURL: () => {} })); return read; };

it('has pictures made by Codex, changes one and keeps it', async () => {
  const read = content();
  await show();
  expect(chosenKind()).toBe('Icon');
  await choose('Bild');
  expect(field().placeholder).toBe('Welches Bild brauchst du? Zum Beispiel: Hafen am Abend');
  expect(node.textContent).toContain('Ein Bild verbraucht dein Codex-Limit deutlich schneller als Text.');
  await type('Hafen');
  await press('Bilder malen');
  expect(asked('draw')).toEqual([{ projectId: 'p', action: 'draw', kind: 'picture', words: 'Hafen', language: 'de' }]);
  expect(node.querySelectorAll('.creation-tile[data-waiting]')).toHaveLength(2);
  expect(node.querySelector('[role="status"]')!.textContent).toContain('Codex malt, das dauert ein paar Minuten: Hafen');
  view = { ...view, rounds: [pictures('r1')] }; delete view.asking;
  await settles(() => expect(node.querySelectorAll('.creation-tile img[src="blob:picture"]')).toHaveLength(2));
  expect(read).toHaveBeenCalledWith({ projectId: 'p', creationId: 'r1a' });
  expect(node.textContent).not.toContain('deutlich schneller');

  await press('Hafen r1a');
  expect(field().placeholder).toContain('mehr Nebel');
  // What is picked decides what it is.
  expect([...node.querySelectorAll<HTMLInputElement>('.creation-kinds input')].map(({ disabled }) => disabled)).toEqual([true, true, true, true, true]);
  await press('Als PNG speichern');
  expect(saveCreation).toHaveBeenCalledWith({ projectId: 'p', creationId: 'r1a', format: 'file' });
  await type('mehr Nebel');
  await press('Nachbessern');
  expect(asked('draw')[1]).toEqual({ projectId: 'p', action: 'draw', kind: 'picture', words: 'mehr Nebel', basis: 'r1a', language: 'de' });
  expect(node.querySelectorAll('.creation-tile[data-waiting]')).toHaveLength(1);
  view = { ...view, rounds: [pictures('r1'), pictures('r2', 'mehr Nebel')] }; delete view.asking;
  await settles(() => expect(button('Hafen r2a')).toBeDefined());
  await press('Hafen r2a');
  await press('In die Sammlung');
  expect(node.querySelector('[data-creation="r2a"]')).not.toBeNull();
  // From the collection it can be changed once more.
  await act(async () => { node.querySelector<HTMLButtonElement>('[data-creation="r2a"] button')!.click(); });
  await act(async () => { [...dialog().querySelectorAll('button')].find(item => item.textContent === 'Nachbessern')!.click(); });
  expect([chosenKind(), field().placeholder.includes('mehr Nebel')]).toEqual(['Bild', true]);
});

it('goes on with what was made last, also after looking elsewhere', async () => {
  content();
  view.rounds = [round('r0', 'Münze'), pictures('r1')]; view.collection = [kept('stern')];
  await show();
  expect(chosenKind()).toBe('Bild');
  // An icon stays one, whatever was made in between.
  await act(async () => { node.querySelector<HTMLButtonElement>('[data-creation="stern"] button')!.click(); });
  await act(async () => { [...dialog().querySelectorAll('button')].find(item => item.textContent === 'Nachbessern')!.click(); });
  expect([chosenKind(), field().placeholder.includes('dickerer Rand')]).toEqual(['Icon', true]);
  await act(async () => { root.unmount(); }); root = createRoot(node);
  view.rounds = [round('r0', 'Münze')]; view.asking = { kind: 'picture', wish: 'Hafen' };
  await show();
  expect([chosenKind(), node.querySelector('[role="status"]')!.textContent, node.querySelectorAll('.creation-tile[data-waiting]').length]).toEqual(['Bild', 'Codex malt, das dauert ein paar Minuten: Hafen', 2]);
});

it('says who makes pictures when there is no Codex, and goes on with icons', async () => {
  Object.assign(window.studio, { agents: async () => [{ id: 'a', kind: 'claude', enabled: true, name: 'Mika', args: [] }, { id: 'b', kind: 'codex', enabled: false, name: 'Aus', args: [] }] });
  const onOpenAgents = vi.fn();
  await show({ onOpenAgents });
  await type('Hafen');
  expect(button('Icons zeichnen').disabled).toBe(false);
  await choose('Bild');
  expect(node.textContent).toContain('Bilder malt Codex. Das ist in ChatGPT ab Plus enthalten, mit Claude Code geht es noch nicht.');
  expect(button('Bilder malen').disabled).toBe(true);
  await press('Agenten öffnen');
  expect(onOpenAgents).toHaveBeenCalledOnce();
  await choose('Icon');
  expect([button('Icons zeichnen').disabled, field().value]).toEqual([false, 'Hafen']);
});

it('comes from a card with a picture in mind', async () => {
  content();
  view.needs = [{ id: 'n1', cardId: 'c1', kind: 'picture', name: 'Hintergrund', wait: false }, { id: 'n2', cardId: 'c1', kind: 'sound', name: 'Möwen', wait: false }];
  await show();
  expect(button('„Möwen“ malen lassen')).toBeUndefined();
  await press('„Hintergrund“ malen lassen');
  expect([chosenKind(), field().value]).toEqual(['Bild', 'Hintergrund']);
  view.rounds = [pictures('r1')];
  await act(async () => { root.unmount(); }); root = createRoot(node);
  await show();
  await press('Hafen r1b');
  await press('An die Karte hängen');
  expect(asked('hangCreation')).toEqual([{ projectId: 'p', action: 'hangCreation', creationId: 'r1b', cardId: 'c1', on: true, needId: 'n1' }]);
});
