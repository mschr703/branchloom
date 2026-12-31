// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { aimCreation } from '../../src/renderer/creation-aim';
import { showsModel } from '../../src/renderer/creation-media';
import { CardCreations } from '../../src/renderer/components/CardCreations';
import { CheckRules } from '../../src/renderer/components/CreationChecks';
import { CreationStudio } from '../../src/renderer/components/CreationStudio';
import { writeModel } from '../../src/shared/block-model';
import type { CardCreationsCall, CardNeed, CreationCall, CreationsView } from '../../src/shared/creations';

const { photograph, select } = vi.hoisted(() => ({ photograph: vi.fn(async () => new Blob()), select: vi.fn() }));
vi.mock('../../src/renderer/components/result-model-scene', () => ({ createModelScene: () => ({ select, update() {}, dispose() {} }) }));
vi.mock('../../src/renderer/components/model-photo', () => ({ photographModel: photograph, PLAIN_LIGHT: .72 }));

const scope = { projectId: 'p' }, card = { ...scope, cardId: 'c', title: 'Rennen bauen' };
const island: CardNeed = { id: 'n', cardId: 'c', kind: 'map', name: 'Insel', wait: false, place: 'src/island.ts' };
const model = writeModel([{ name: 'Strand', shape: 'block', size: [20, 1, 25], at: [0, .5, 0], turn: [0, 0, 0], color: '#cfb874', look: 'plain', mirror: false }]);
let host: HTMLElement, root: ReturnType<typeof createRoot>, view: CreationsView;
const creations = vi.fn(async (_: CreationCall) => structuredClone(view)), saveCreation = vi.fn(), addCreationFile = vi.fn();
const button = (name: string) => [...host.querySelectorAll('button')].find(item => (item.getAttribute('aria-label') ?? item.textContent) === name);
const press = (name: string) => act(async () => { button(name)!.click(); });
const studio = () => act(async () => { root.render(<CreationStudio scope={scope} cards={[{ id: 'c', title: card.title }]} />); });

beforeEach(() => {
  view = { ...scope, may: true, paused: false, collection: [], rounds: [], needs: [island] };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('studio', { creations, saveCreation, addCreationFile, creationContent: vi.fn(), agents: async () => [{ id: 'a', kind: 'claude', enabled: true, name: 'Nora', args: [], model: null }],
    conversationAgent: async () => ({ settings: { agentId: 'a', model: null, effort: null }, overrideId: 'a', workflowId: null }) });
  URL.createObjectURL = vi.fn(() => 'blob:island');
  HTMLDialogElement.prototype.showModal ??= function () { this.open = true; };
  HTMLDialogElement.prototype.close ??= function () { this.open = false; };
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  aimCreation(undefined); host.remove(); vi.unstubAllGlobals(); vi.clearAllMocks();
});

it('changes only the card instruction and can return to the project default', async () => {
  const rules = { project: ['map'], overrides: {} as { map?: boolean }, editable: true };
  const cardCreations = vi.fn(async ({ change }: CardCreationsCall) => {
    if (change?.action === 'setCardCheck') rules.overrides = change.on === null ? {} : { map: change.on };
    return { may: true, items: [], needs: [], cardChecks: structuredClone(rules) };
  });
  Object.assign(window.studio, { cardCreations });
  await act(async () => { root.render(<CardCreations {...card} />); });
  await press('Platzhalter für diese Karte');
  const selectMap = host.querySelector<HTMLSelectElement>('select[aria-label="Spielwelt"]')!;
  expect(selectMap.selectedOptions[0]!.textContent).toBe('Projekt · Platzhalter');
  for (const [value, on] of [['allow', false], ['hold', true], ['inherit', null]] as const) {
    await act(async () => { selectMap.value = value; selectMap.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(cardCreations).toHaveBeenLastCalledWith({ ...scope, cardId: 'c', change: { action: 'setCardCheck', kind: 'map', on } });
    expect(selectMap.value).toBe(value);
  }
});

it('shows custom instructions read-only to teammates and hides controls for older servers', async () => {
  Object.assign(window.studio, { cardCreations: async ({ cardId }: CardCreationsCall) => ({
    may: true, items: [], needs: [], ...(cardId === 'c' && { cardChecks: { project: [], overrides: { map: true }, editable: false } }),
  }) });
  await act(async () => { root.render(<CardCreations {...card} />); });
  await press('Platzhalter für diese Karte');
  expect(host.querySelector('select[aria-label="Spielwelt"]')!.matches(':disabled')).toBe(true);
  await act(async () => { root.render(<CardCreations {...card} cardId="old" />); });
  expect(button('Platzhalter für diese Karte')).toBeUndefined();
});

it('asks for a world from a card, keeping its placeholder and wait controls without a file picker', async () => {
  const onCreate = vi.fn(), cardCreations = vi.fn(async ({ change }: CardCreationsCall) => ({ may: true, items: [], needs: change ? [island] : [], needId: island.id }));
  Object.assign(window.studio, { cardCreations });
  await act(async () => { root.render(<CardCreations {...card} onCreate={onCreate} />); });
  await press('Material hinzufügen');
  const kinds = [...host.querySelectorAll('.card-need-kinds label')];
  expect(kinds.slice(-2).map(label => label.textContent)).toEqual(['3D-Modell', 'Spielwelt']);
  await act(async () => { kinds.at(-1)!.querySelector('input')!.click(); });
  expect(button('Datei wählen')).toBeUndefined();
  const field = host.querySelector<HTMLInputElement>('.card-need-form > input')!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, 'Insel'); field.dispatchEvent(new Event('input', { bubbles: true })); });
  await press('Bauen lassen');
  expect(cardCreations).toHaveBeenLastCalledWith({ ...scope, cardId: 'c', change: { action: 'addNeed', kind: 'map', name: 'Insel', wait: false } });
  expect(onCreate).toHaveBeenCalledWith({ ...card, needId: 'n', kind: 'map', name: 'Insel' });
  expect(host.textContent).toContain('Platzhalter in src/island.ts');
  expect(button('Datei für „Insel“ wählen')).toBeUndefined();
  await press('Erstellen');
  expect(onCreate).toHaveBeenCalledTimes(2);
  await act(async () => { root.render(<CardCreations {...card} />); });
  expect(button('Datei wählen')).toBeUndefined();
  await press('Insel: Agent warten lassen, bis es da ist');
  expect(cardCreations).toHaveBeenLastCalledWith({ ...scope, cardId: 'c', change: { action: 'changeNeed', needId: 'n', wait: true } });
  expect(addCreationFile).not.toHaveBeenCalled();
});

it('checks maps and models separately and keeps the selected reviewers', async () => {
  const onChange = vi.fn();
  await act(async () => { root.render(<CheckRules checks={{ kinds: ['model'], may: true, people: [{ id: 'm', name: 'Nora', on: true }] }} busy={false} onChange={onChange} />); });
  await act(async () => { host.querySelector<HTMLButtonElement>('.creation-checks > button')!.click(); });
  expect(button('Spielwelten')!.getAttribute('aria-checked')).toBe('false');
  await press('Spielwelten');
  expect(onChange).toHaveBeenCalledWith(['model', 'map'], ['m']);
});

it('starts a world for a missing map without offering a previous 3D model for that need', async () => {
  view.rounds.push({ id: 'models', wish: 'Boot', icons: [{ id: 'boat', name: 'Boot', model }] });
  await studio();
  await press('„Insel“ bauen lassen');
  expect(host.querySelector<HTMLTextAreaElement>('.creation-ask textarea')?.value).toBe('Insel');
  expect(button('An die Karte hängen')).toBeUndefined();
  await press('Spielwelt entwerfen');
  expect(creations).toHaveBeenCalledWith({ ...scope, action: 'draw', kind: 'map', words: 'Insel', needId: island.id, language: 'de' });
});

it('uses the right world from the history and attaches it to the original placeholder', async () => {
  view.rounds.push({ id: 'maps', wish: 'Insel', icons: [{ id: 'port', name: 'Hafen', map: true, model }] },
    { id: 'models', wish: 'Boot', icons: [{ id: 'boat', name: 'Boot', model }] });
  aimCreation({ ...card, kind: 'map', needId: island.id, name: island.name });
  await studio();
  expect(host.querySelector('.creation-tiles')?.getAttribute('data-kind')).toBe('map');
  await press('An die Karte hängen');
  expect(creations.mock.calls.map(([call]) => call).filter(call => call.action !== 'read')).toEqual([
    { ...scope, action: 'keep', creationId: 'port' },
    { ...scope, action: 'hangCreation', creationId: 'port', cardId: 'c', on: true, needId: island.id },
  ]);
});

it('keeps the map target out of model and sound actions until the user returns to the world', async () => {
  view.robloxSounds = true;
  view.rounds.push({ id: 'models', wish: 'Boot', icons: [{ id: 'boat', name: 'Boot', model }] },
    { id: 'maps', wish: 'Insel', icons: [{ id: 'port', name: 'Hafen', map: true, model }] });
  aimCreation({ ...card, kind: 'map', needId: island.id, name: island.name });
  await studio();
  const choose = (kind: string) => act(async () => { host.querySelector<HTMLInputElement>(`.creation-kinds input[aria-label="${kind}"]`)!.click(); });
  const turn = (wish: string) => act(async () => { [...host.querySelectorAll<HTMLButtonElement>('.creation-works button[aria-expanded]')].find(item => item.querySelector('b')!.textContent === wish)!.click(); });
  const changes = () => creations.mock.calls.map(([call]) => call).filter(call => call.action !== 'read');
  await choose('3D-Modell');
  expect(host.querySelector('.creation-aim')).toBeNull();
  await turn('Boot');
  expect(button('An die Karte hängen')).toBeUndefined();
  await press('In die Sammlung');
  expect(changes()).toEqual([{ ...scope, action: 'keep', creationId: 'boat' }]);

  await choose('Sound');
  expect(host.querySelector('.creation-aim')).toBeNull();
  expect(button('An die Karte hängen')).toBeUndefined();
  await press('Datei wählen');
  expect(addCreationFile).toHaveBeenCalledWith({ ...scope, kind: 'sound' });
  const field = host.querySelector<HTMLInputElement>('.creation-link input')!, link = 'https://create.roblox.com/store/asset/123';
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, link); field.dispatchEvent(new Event('input', { bubbles: true })); });
  await press('In die Sammlung');
  const sound = changes()[1];
  expect(sound).toMatchObject({ ...scope, action: 'addSound', link });
  expect(sound).not.toHaveProperty('cardId');
  expect(sound).not.toHaveProperty('needId');

  await choose('Spielwelt');
  expect(host.querySelector('.creation-aim')?.textContent).toContain('Insel');
  expect(changes()).toHaveLength(2);
  await turn('Insel');
  await press('An die Karte hängen');
  expect(changes().slice(2)).toEqual([
    { ...scope, action: 'keep', creationId: 'port' },
    { ...scope, action: 'hangCreation', creationId: 'port', cardId: 'c', on: true, needId: island.id },
  ]);
});

it('shows a built world in 3D, exports both formats and offers only matching placeholders', async () => {
  const file = { file: 'island.glb', size: 12, sha256: 'a'.repeat(64) };
  expect(showsModel({ kind: 'map', file, here: true })).toBe(false);
  expect(showsModel({ kind: 'model', file, here: true })).toBe(true);
  view.needs.push({ ...island, id: 'm', kind: 'model', name: 'Boot' });
  view.collection.push({ id: 'world', kind: 'map', name: 'Hafen', built: true, model, cards: [], mine: true });
  await studio();
  expect(button('Datei für „Insel“ wählen')).toBeUndefined();
  expect(button('Datei für „Boot“ wählen')).toBeDefined();
  await act(async () => { await vi.dynamicImportSettled(); });
  expect(host.querySelector('.creation-collection img')).not.toBeNull();
  expect(photograph).toHaveBeenCalledOnce();
  await press('Hafen');
  await act(async () => { await vi.dynamicImportSettled(); });
  const detail = host.querySelector('dialog')!;
  expect(detail.textContent).toContain('Spielwelt');
  expect(detail.querySelector('.creation-model')?.getAttribute('data-state')).toBe('ready');
  const missing = detail.querySelectorAll('[aria-label="Fehlt noch"] button');
  expect(missing).toHaveLength(1);
  expect(missing[0]!.textContent).toContain('Insel');
  expect(select).toHaveBeenCalledWith({ kind: 'glb', bytes: expect.any(Uint8Array) });
  await press('GLB'); await press('RBXMX');
  expect(saveCreation.mock.calls.map(([call]) => call)).toEqual(['glb', 'rbxmx'].map(format => ({ ...scope, creationId: 'world', format })));
  expect(window.studio.creationContent).not.toHaveBeenCalled();
  await press('Nachbessern');
  expect(host.querySelector<HTMLInputElement>('[aria-label="Spielwelt"]')?.checked).toBe(true);
});
