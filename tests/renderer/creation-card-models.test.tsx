// @vitest-environment jsdom
import { Blob as FileBlob } from 'node:buffer';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CardCreations } from '../../src/renderer/components/CardCreations';
import { CreationStudio } from '../../src/renderer/components/CreationStudio';
import { aimCreation, showCreation } from '../../src/renderer/creation-aim';
import { writeModel } from '../../src/shared/block-model';
import type { CardCreations as Material, CreationCall, CreationRound, CreationsView } from '../../src/shared/creations';
import { answer, takeOrder } from './creation-orders';

vi.mock('../../src/renderer/components/result-model-scene', () => ({ createModelScene: () => ({ select: async () => {}, update() {}, dispose() {} }) }));
vi.mock('../../src/renderer/components/model-photo', () => ({ photographModel: async () => new FileBlob(['x'], { type: 'image/png' }), PLAIN_LIGHT: .72 }));

const built = (id: string, name = id, parts = 3) => ({ id, name, model: writeModel(Array.from({ length: parts }, (_, at) => ({ name: `Stein ${at}`, shape: 'block' as const, size: [4, 1, 4] as [number, number, number], at: [0, .5 + at, 0] as [number, number, number], turn: [0, 0, 0] as [number, number, number], color: '#8b5a2b', look: 'plain' as const, mirror: false }))) });
/** What a run on a card left there. */
const left = (name: string, cardId = 'c1', minutes = 5): CreationRound => { const at = new Date(Date.now() - minutes * 60_000).toISOString(); return { id: `r-${name}`, cardId, since: at, at, wish: name, icons: [built(`m-${name}`, name)] }; };
const drawn: CreationRound = { id: 'r-own', wish: 'Münze', icons: ['i1', 'i2'].map(id => ({ id, name: id, svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"/>' })) };
let node: HTMLElement, root: ReturnType<typeof createRoot>, calls: CreationCall[], view: CreationsView, material: Material;
const openCard = vi.fn(), cards = [{ id: 'c1', title: 'Marktplatz' }, { id: 'c2', title: 'Hafen' }];
const creations = async (call: CreationCall): Promise<CreationsView> => {
  calls.push(call);
  takeOrder(view, call);
  if (call.action === 'keep') view.collection.push({ ...view.rounds.flatMap(({ icons }) => icons).find(({ id }) => id === call.creationId)!, kind: 'model', built: true, cards: [], mine: true });
  if (call.action === 'hangCreation') view.collection.find(({ id }) => id === call.creationId)!.cards.push(call.cardId);
  return structuredClone(view);
};

beforeEach(() => {
  calls = []; view = { projectId: 'p', may: true, paused: false, collection: [], rounds: [], needs: [] }; material = { may: true, items: [], needs: [] }; openCard.mockReset();
  let urls = 0; URL.createObjectURL = vi.fn(() => `blob:${++urls}`); URL.revokeObjectURL = vi.fn();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('studio', { creations, creationContent: async () => null, cardCreations: async () => structuredClone(material), agents: async () => [{ id: 'a', kind: 'claude', enabled: true, name: 'Nora', args: [], model: null }],
    conversationAgent: async () => ({ settings: { agentId: 'a', model: null, effort: null }, overrideId: 'a', workflowId: null }) });
  node = document.createElement('div'); document.body.append(node); root = createRoot(node);
});
afterEach(async () => { await act(async () => { aimCreation(undefined); root.unmount(); }); node.remove(); vi.unstubAllGlobals(); });

const show = (scope: object = {}) => act(async () => { root.render(<CreationStudio scope={{ projectId: 'p', ...scope }} cards={cards} onOpenCard={openCard} />); });
const button = (name: string) => [...node.querySelectorAll<HTMLButtonElement>('button')].find(item => (item.getAttribute('aria-label') ?? item.textContent) === name)!;
const press = (name: string) => act(async () => { button(name).click(); });
const field = () => node.querySelector<HTMLTextAreaElement>('.creation-ask textarea')!;
const type = (value: string) => act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field(), value); field().dispatchEvent(new Event('input', { bubbles: true })); });
const lines = () => [...node.querySelectorAll('.creation-works > li')], line = (wish: string) => lines().find(item => item.querySelector('b')!.textContent === wish)!;
const turn = (wish: string) => act(async () => { line(wish).querySelector('button')!.click(); });
const said = (wish: string) => line(wish).querySelector('small')!.textContent!.replace(/\s/g, ' ');
const open = () => node.querySelector('.creation-works-head > [aria-expanded="true"] b')?.textContent;
const asked = (action: CreationCall['action']) => calls.filter(call => call.action === action);

it('lists what agents built on cards below the own requests, with the card it comes from', async () => {
  view.rounds = [drawn, left('Brunnen'), left('Kran', 'c2', 2), left('Mauer', 'weg', 9)];
  await show();
  // What somebody asked for stays on top and open, and the field stays with what they make.
  expect([open(), lines().map(item => item.querySelector('b')!.textContent), node.querySelector('.creation-works-from')!.textContent]).toEqual(['Münze', ['Münze', 'Kran', 'Brunnen', 'Mauer'], 'Aus Karten']);
  expect(field().getAttribute('aria-label')).toBe('Welches Icon brauchst du?');
  expect([said('Brunnen'), said('Kran'), said('Mauer')]).toEqual(['Fertig vor 5 Min. · aus „Marktplatz“', 'Fertig vor 2 Min. · aus „Hafen“', 'Fertig vor 9 Min. · aus einer Karte, die nicht mehr auf dem Board ist']);
  await turn('Brunnen');
  expect(node.querySelector('.creation-from')!.textContent).toBe('Gebaut in „Marktplatz“. Der Agent hat es aus einfachen Teilen beschrieben. Im Projekt kann es feiner sein.Zur Karte');
  await press('Zur Karte');
  expect(openCard).toHaveBeenCalledWith('c1');
  await turn('Mauer');
  expect(node.querySelector('.creation-from')!.textContent).toContain('Gebaut in einer Karte, die nicht mehr auf dem Board ist.');
  expect(button('Zur Karte')).toBeUndefined();
});

it('has one of them improved and hangs the new version on its card in one step', async () => {
  view.rounds = [left('Brunnen')];
  await show();
  expect(open()).toBe('Brunnen');
  // The one from the project may be finer, so nobody is led to put this simple one in its place.
  expect([button('Ausarbeiten'), button('An die Karte hängen')]).toEqual([undefined, undefined]);
  expect(button('In die Sammlung')).toBeDefined();
  // There is nothing to choose from, so it does not stand there a second time in small.
  expect(node.querySelector('.creation-tiles')).toBeNull();
  await press('Nachbessern');
  expect([field().getAttribute('aria-label'), document.activeElement === field()]).toEqual(['Was soll daran anders sein?', true]);
  // The field has the next step now.
  expect([...node.querySelectorAll('.primary-button')].map(item => item.textContent)).toEqual(['Nachbessern']);
  await type('Mit einer Statue');
  await press('Nachbessern');
  expect(asked('draw')).toMatchObject([{ kind: 'model', basis: 'm-Brunnen', words: 'Mit einer Statue' }]);
  answer(view, [built('m2', 'Brunnen mit Statue', 20)]);
  await vi.waitFor(async () => { await act(async () => { await new Promise(done => setTimeout(done, 50)); }); expect(button('An die Karte hängen')).toBeDefined(); }, 8_000);
  expect(node.textContent).toContain('Häng die neue Fassung an die Karte. Dann bekommt sie der Agent beim nächsten Lauf.');
  await press('An die Karte hängen');
  expect(asked('hangCreation')).toEqual([{ projectId: 'p', action: 'hangCreation', creationId: 'm2', cardId: 'c1', on: true }]);
  expect(node.querySelector('.creation-aim')!.textContent).toContain('„Brunnen mit Statue“ hängt jetzt an „Marktplatz“.');
  expect(button('An die Karte hängen')).toBeUndefined();
  expect(button('An Karte hängen').className).toBe('secondary-button');
}, 20_000);

it('never lets many of them push out the own requests', async () => {
  view.rounds = [drawn, ...Array.from({ length: 7 }, (_, at) => left(`Haus ${at}`, 'c1', 20 - at))];
  await show();
  expect(lines().map(item => item.querySelector('b')!.textContent)).toEqual(['Münze', 'Haus 6', 'Haus 5', 'Haus 4', 'Haus 3', 'Haus 2']);
  await press('Alle 7 zeigen');
  expect(lines()).toHaveLength(8);
});

it('says in a team that they are on this device only', async () => {
  view.rounds = [left('Brunnen')];
  await show({ team: { workspaceId: 't', expectedMemberId: 'm' } });
  expect(node.querySelector('.creation-works-from')!.textContent).toBe('Aus Karten nur auf diesem Gerät');
});

it('leads from the card to exactly the one that its agent built', async () => {
  const shown = vi.fn((id: string) => showCreation('p', id));
  material.built = [built('m-Brunnen', 'Brunnen'), built('m-Kran', 'Kran')];
  await act(async () => { root.render(<CardCreations projectId="p" cardId="c1" title="Marktplatz" onShow={shown} />); });
  expect(node.querySelector('.card-built')!.textContent).toContain('Vom Agenten gebaut');
  await press('„Kran“ in „Erstellen“ ansehen');
  expect(shown).toHaveBeenCalledWith('m-Kran');
  await press('In „Erstellen“ ansehen');
  expect(shown).toHaveBeenLastCalledWith('m-Brunnen');
  await press('„Kran“ in „Erstellen“ ansehen');
  view.rounds = [drawn, left('Brunnen'), left('Kran'), ...Array.from({ length: 6 }, (_, at) => left(`Haus ${at}`, 'c1', 1))];
  await show();
  expect(open()).toBe('Kran');
  expect(document.activeElement).toBe(line('Kran').querySelector('button'));
  // It leads there once. Later everything stays the way somebody left it.
  await turn('Münze');
  await act(async () => { root.render(null); });
  await show();
  expect(open()).toBe('Münze');
});
