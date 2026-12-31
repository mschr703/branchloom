// @vitest-environment jsdom
import { chooseEffort, effortSlider } from './effort-slider';
import { Blob as FileBlob } from 'node:buffer';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CreationMount } from '../../src/renderer/components/CreationMount';
import { CardCreations } from '../../src/renderer/components/CardCreations';
import { CreationStudio } from '../../src/renderer/components/CreationStudio';
import { writeModel, type ModelPart } from '../../src/shared/block-model';
import type { Creation, CreationCall, CreationRound, CreationsView } from '../../src/shared/creations';

const { create, photograph } = vi.hoisted(() => ({ create: vi.fn(), photograph: vi.fn() }));
vi.mock('../../src/renderer/components/result-model-scene', () => ({ createModelScene: create }));
vi.mock('../../src/renderer/components/model-photo', () => ({ photographModel: photograph, PLAIN_LIGHT: .72 }));

const part = (name: string, y: number): ModelPart => ({ name, shape: 'block', size: [4, 1, 2.5], at: [0, y, 0], turn: [0, 0, 0], color: '#8b5a2b', look: 'plain', mirror: false });
const stand = (parts: number, height = 0) => writeModel(Array.from({ length: parts }, (_, at) => part(`Brett ${at + height}`, .5 + at)));
const built = (id: string, parts: number, height = 0) => ({ id, name: `Stand ${id}`, model: stand(parts, height) });
const round = (id: string, models: CreationRound['icons'], change?: string): CreationRound => ({ id, wish: 'Marktstand', ...(change && { change }), icons: models });
const kept = (id: string, more: Partial<Creation> = {}): Creation => ({ ...built(id, 3), kind: 'model', built: true, cards: [], mine: true, ...more });
let node: HTMLElement, root: ReturnType<typeof createRoot>, calls: CreationCall[], view: CreationsView, profile: { settings: object; overrideId: string | null; workflowId: null };
const scene = { select: vi.fn(async (_: { kind: string; bytes: Uint8Array }) => {}), update: vi.fn(), dispose: vi.fn() };
const creations = vi.fn(async (call: CreationCall): Promise<CreationsView> => {
  calls.push(call);
  if (call.action === 'draw') { delete view.failure; view.asking = { kind: 'model', wish: 'Marktstand', ...(call.basis && { change: call.words }), ...(call.finer && { finer: true as const }) }; }
  if (call.action === 'keep') view.collection.push(kept(call.creationId));
  return structuredClone(view);
});
const saveCreation = vi.fn(async (_: object) => ({ file: '/tmp/stand.glb' })), saveConversationAgent = vi.fn(async ({ agentId, model = null, effort = null }: { agentId: string | null; model?: string | null; effort?: string | null }) => profile = { settings: { agentId, model, effort }, overrideId: agentId, workflowId: null });

beforeEach(() => {
  calls = []; view = { projectId: 'p', may: true, paused: false, collection: [], rounds: [], needs: [] }; profile = { settings: { agentId: 'a', model: null, effort: null }, overrideId: 'a', workflowId: null };
  create.mockReset().mockReturnValue(scene); photograph.mockReset().mockImplementation(async (_bytes: Uint8Array, _side: number, sides: number[]) => new FileBlob([`${sides.length} sides`], { type: 'image/png' }));
  let urls = 0; URL.createObjectURL = vi.fn(() => `blob:${++urls}`); URL.revokeObjectURL = vi.fn();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('studio', { creations, saveCreation, saveConversationAgent, creationContent: vi.fn(async () => null), agents: async () => [{ id: 'a', kind: 'claude', enabled: true, name: 'Nora', args: [], model: null }], conversationAgent: async () => profile });
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; };
  node = document.createElement('div'); document.body.append(node); root = createRoot(node);
});
afterEach(async () => { await act(async () => { root.unmount(); }); node.remove(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

const show = () => act(async () => { root.render(<CreationStudio scope={{ projectId: 'p' }} cards={[{ id: 'c1', title: 'Laden bauen' }]} />); });
const button = (name: string) => [...document.querySelectorAll<HTMLButtonElement>('button')].find(item => (item.getAttribute('aria-label') ?? item.textContent) === name)!;
const press = (name: string) => act(async () => { button(name).click(); });
const field = () => node.querySelector<HTMLTextAreaElement>('.creation-ask textarea')!;
const type = (value: string, input: HTMLInputElement | HTMLTextAreaElement = field()) => act(async () => { Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value')!.set!.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true })); });
const settles = async (check: () => void) => {
  for (let left = 1_000; ; left--) {
    await act(async () => { await new Promise(done => setTimeout(done, 25)); });
    try { check(); return; } catch (reason) { if (!left) throw reason; }
  }
};
const asked = (action: CreationCall['action']) => calls.filter(call => call.action === action);
const stage = () => node.querySelector('.creation-stage .creation-model canvas')?.getAttribute('aria-label');
const answers = (...rounds: CreationRound[]) => { view = { ...view, rounds: [...view.rounds, ...rounds] }; delete view.asking; };

it('asks for models, and shows the first of them to turn around', async () => {
  await show();
  await act(async () => { node.querySelector<HTMLInputElement>('[aria-label="3D-Modell"]')!.click(); });
  expect(field().getAttribute('aria-label')).toBe('Welches 3D-Modell brauchst du?');
  await act(async () => { field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
  expect(asked('draw')).toEqual([]);
  await type('Marktstand');
  await press('Modelle bauen');
  expect(asked('draw')).toEqual([{ projectId: 'p', action: 'draw', kind: 'model', words: 'Marktstand', language: 'de' }]);
  expect(node.querySelector('[role="status"]')!.textContent).toContain('Der Agent baut, das dauert ein paar Minuten: Marktstand');
  expect([node.querySelectorAll('.creation-tiles li').length, create.mock.calls.length]).toEqual([3, 0]);
  answers(round('r1', [built('m1', 3), built('m2', 4), built('m3', 5)]));
  await settles(() => expect(node.querySelectorAll('.creation-tile img')).toHaveLength(3));
  await settles(() => expect(node.querySelector('.creation-model')!.getAttribute('data-state')).toBe('ready'));
  expect(stage()).toBe('„Stand m1“ in 3D');
  // Nothing is chosen yet, so the field is still for something new.
  expect(node.querySelector('[aria-pressed="true"]')).toBeNull();
  expect(create).toHaveBeenCalledOnce();
  await press('Stand m2');
  expect(stage()).toBe('„Stand m2“ in 3D');
  await settles(() => expect(scene.select).toHaveBeenCalledTimes(2));
  const [first, second] = scene.select.mock.calls.map(([data]) => data);
  expect([first!.kind, first!.bytes.length === second!.bytes.length, create.mock.calls.length]).toEqual(['glb', false, 1]);
  await press('Als GLB speichern');
  expect(saveCreation).toHaveBeenCalledWith({ projectId: 'p', creationId: 'm2', format: 'glb' });
});

it('says before, while and after why there are several of them, and nothing of the kind about a single one', async () => {
  const why = '3 grobe Entwürfe zur Auswahl. So siehst du früh, welche Richtung passt. Ausgearbeitet wird nur der, den du wählst.', said = () => node.querySelector('.creation-why')?.textContent;
  await show();
  expect(node.textContent).not.toContain('grobe Entwürfe');
  await act(async () => { node.querySelector<HTMLInputElement>('[aria-label="3D-Modell"]')!.click(); });
  expect(node.textContent).toContain('Zuerst entstehen 3 grobe Entwürfe zur Auswahl. Ausgearbeitet wird nur der, den du wählst.');
  await type('Marktstand');
  await press('Modelle bauen');
  expect(said()).toBe(why);
  answers(round('r1', [built('m1', 3), built('m2', 4), built('m3', 5)]));
  await settles(() => expect(node.querySelectorAll('.creation-tile img')).toHaveLength(3));
  expect(said()).toBe(why);
  // It counts what really came back.
  answers(round('r2', [built('m4', 3), built('m5', 4)]));
  await press('Stand m1');
  await press('Ausarbeiten');
  expect(said()).toBeUndefined();
  answers(round('r3', [built('m6', 40)], 'Ausarbeiten'));
  await settles(() => expect(button('Stand m6')).toBeDefined());
  expect(said()).toBeUndefined();
  await press('Frühere Vorschläge');
  expect(said()).toContain('2 grobe Entwürfe zur Auswahl.');
});

it('works a rough one out, and goes on from what came of it', async () => {
  view.rounds = [round('r1', [built('n1', 3), built('n2', 4)])];
  await show();
  await press('Stand n1');
  await press('Ausarbeiten');
  const [call] = asked('draw') as Extract<CreationCall, { action: 'draw' }>[];
  expect({ ...call, look: undefined }).toEqual({ projectId: 'p', action: 'draw', kind: 'model', words: 'Ausarbeiten', basis: 'n1', finer: true, look: undefined, language: 'de' });
  expect(new TextDecoder().decode(call!.look)).toBe('2 sides');
  expect(node.querySelector('[role="status"]')!.textContent).toContain('Der Agent baut um, das dauert ein paar Minuten: Ausarbeiten');
  expect(node.querySelectorAll('.creation-tiles li')).toHaveLength(1);
  answers(round('r2', [built('n3', 40)], 'Ausarbeiten'));
  await settles(() => expect(button('Stand n3')?.getAttribute('aria-pressed')).toBe('true'));
  expect([field().value, field().getAttribute('aria-label')]).toEqual(['', 'Was soll daran anders sein?']);
  // It is not rough any more.
  expect(button('Ausarbeiten')).toBeUndefined();
  expect(button('In die Sammlung').className).toBe('primary-button');
  await type('höheres Dach');
  await press('Nachbessern');
  expect(asked('draw')[1]).toMatchObject({ words: 'höheres Dach', basis: 'n3' });
  expect(asked('draw')[1]).not.toHaveProperty('finer');
});

it('says how it goes on with the big model before one is chosen', async () => {
  view.rounds = [round('r1', [built('s1', 3), built('s2', 4), built('s3', 5)])];
  await show();
  expect(node.querySelector('[aria-pressed="true"]')).toBeNull();
  expect([...node.querySelectorAll('.creation-line button')].map(item => item.getAttribute('aria-label') ?? item.textContent)).toEqual(['Als GLB speichern', 'Ausarbeiten', 'In die Sammlung', 'Vorschläge verwerfen']);
  // Words for something new are not a wish for this one, and they are not lost.
  await type('Brunnen');
  await press('Ausarbeiten');
  expect(asked('draw')).toEqual([expect.objectContaining({ words: 'Ausarbeiten', basis: 's1', finer: true })]);
  answers(round('r2', [built('s4', 40)], 'Ausarbeiten'));
  await settles(() => expect(button('Stand s4')?.getAttribute('aria-pressed')).toBe('true'));
  await press('Auswahl aufheben');
  expect(field().value).toBe('Brunnen');
  await press('In die Sammlung');
  expect(asked('keep')).toEqual([expect.objectContaining({ creationId: 's4' })]);
});

it('takes the words in the field along, and gives them back when nothing came of it', async () => {
  view.rounds = [round('r1', [built('o1', 3)])];
  photograph.mockRejectedValue(new Error('No WebGL'));
  await show();
  await press('Stand o1');
  await type('mit Fass daneben');
  await press('Ausarbeiten');
  // Without a picture the agent still has the numbers.
  expect(asked('draw')[0]).toMatchObject({ words: 'mit Fass daneben', finer: true });
  expect((asked('draw')[0] as { look?: Uint8Array }).look).toBeUndefined();
  view = { ...view, failure: 'Es kam kein brauchbares Modell zurück. Versuch es noch einmal oder beschreib es anders.' }; delete view.asking;
  await settles(() => expect(field().value).toBe('mit Fass daneben'));
  expect(button('Stand o1').getAttribute('aria-pressed')).toBe('true');
  // Icons are not picked by themselves, and a paused project starts nothing.
  view = { ...view, paused: true };
  await act(async () => { root.render(<CreationStudio key="again" scope={{ projectId: 'p' }} cards={[]} />); });
  await press('Stand o1');
  expect(button('Ausarbeiten').disabled).toBe(true);
});

it('opens only the selected saved version through the enabled Studio extension', async () => {
  view.collection = [kept('k1')];
  let enabled = false;
  const previewCreation = vi.fn(async () => 'started');
  Object.assign(window.studio, { previewCreation, extensionCatalog: async () => [{ id: 'studio-models', enabled }] });
  await show();
  await settles(() => expect(node.querySelectorAll('.creation-collection img')).toHaveLength(1));
  await press('Stand k1');
  expect(node.textContent).not.toContain('In Roblox Studio ansehen');
  const changed = () => window.dispatchEvent(new CustomEvent('branchloom:extensions-changed'));
  await act(async () => { enabled = true; changed(); });
  await press('In Roblox Studio ansehen');
  expect(previewCreation).toHaveBeenCalledWith({ projectId: 'p', creationId: 'k1', expectedModel: stand(3) });
  expect(node.textContent).toContain('Vorschau in Studio angefordert');
  await act(async () => { enabled = false; changed(); });
  expect(node.textContent).not.toContain('In Roblox Studio ansehen');
  expect(previewCreation).toHaveBeenCalledTimes(1);
});

it('requires a separate decision for an actual team addition even after confirming the game', async () => {
  const request = vi.fn(async ({ action }: { action: string }) => action === 'confirm' ? { status: 'live-present' } : ({
    status: 'preview', name: 'South', place: 'Test station', token: 'team:id', at: [2,3,4], parts: 4, expires: Date.now() + 120000,
    area: { size: [10,24,16], exclusions: [] }, live: { gameId: '23', placeId: '456', bind: action === 'inspect' },
  }));
  Object.assign(window.studio, { mountCreation: request });
  await act(async () => root.render(<CreationMount busy={false} call={{ projectId: 'p', creationId: 'c', expectedModel: stand(3),
    team: { workspaceId: 'w', expectedMemberId: 'm' } }} />));
  await press('In Studio platzieren');
  const target = node.querySelector<HTMLSelectElement>('.creation-mount select')!;
  expect(target.value).toBe('copy');
  await act(async () => { target.value = 'team'; target.dispatchEvent(new Event('change', { bubbles: true })); });
  await press('Position prüfen');
  expect(request).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'inspect', live: true, limitHeight: 24 }));
  expect(node.textContent).toContain('Place ID 456');
  await press('Als Teamspiel verbinden');
  expect(button('Ins Teamspiel einfügen').disabled).toBe(true);
  await press('Ins Teamspiel einfügen');
  expect(request).toHaveBeenCalledTimes(2);
  await act(async () => node.querySelector<HTMLInputElement>('.creation-mount input[type="checkbox"]')!.click());
  await press('Ins Teamspiel einfügen');
  expect(request.mock.calls.map(([r]) => r.action)).toEqual(['inspect','bind','confirm']);
  expect(node.textContent).toContain('Team-Synchronisierung noch offen');
  expect(node.textContent).not.toContain('Speichere die Entwicklungskopie');
  expect(node.textContent).toContain('Prüfe vor dem Rückgängigmachen den letzten Schritt in Studio');
});

it.each(['cancel', 'lost'])('warns about a possible team connection when the binding reply is unclear on %s', async reason => {
  let finish!: () => void;
  const waiting = new Promise<void>(resolve => { finish = resolve; });
  const request = vi.fn(async ({ action }: { action: string }) => {
    if (action === 'cancel') return { status: 'cancelled' };
    if (action === 'bind') {
      if (reason === 'cancel') await waiting;
      throw new Error('missing reply');
    }
    return { status: 'preview', name: 'South', place: 'Test station', token: 'team:id', at: [2,3,4], parts: 4,
      expires: Date.now() + 120000, live: { gameId: '23', placeId: '456', bind: true } };
  });
  Object.assign(window.studio, { mountCreation: request });
  await act(async () => root.render(<CreationMount busy={false} call={{ projectId: 'p', creationId: 'c', expectedModel: stand(3),
    team: { workspaceId: 'w', expectedMemberId: 'm' } }} />));
  await press('In Studio platzieren');
  const target = node.querySelector<HTMLSelectElement>('.creation-mount select')!;
  await act(async () => { target.value = 'team'; target.dispatchEvent(new Event('change', { bubbles: true })); });
  await press('Position prüfen');
  await press('Als Teamspiel verbinden');
  if (reason === 'cancel') await press('Abbrechen');
  await act(async () => { finish(); });
  expect(node.querySelector('[role="status"]')?.textContent).toContain('Das Teamspiel ist möglicherweise schon verbunden.');
  expect(button('Position prüfen').disabled).toBe(false);
  expect(node.textContent).not.toContain('Ins Teamspiel einfügen');
  expect(request.mock.calls.map(([r]) => r.action)).toEqual(reason === 'cancel' ? ['inspect','bind','cancel'] : ['inspect','bind']);
});

it('distinguishes an unconfirmed Studio target from a denied team action', async () => {
  const request = vi.fn(async (_: { action: string }) => ({ status: 'blocked' })).mockResolvedValueOnce({ status: 'live-target' });
  Object.assign(window.studio, { mountCreation: request });
  await act(async () => root.render(<CreationMount busy={false} call={{ projectId: 'p', creationId: 'c', expectedModel: stand(3),
    team: { workspaceId: 'w', expectedMemberId: 'm' } }} />));
  await press('In Studio platzieren');
  const target = node.querySelector<HTMLSelectElement>('.creation-mount select')!;
  await act(async () => { target.value = 'team'; target.dispatchEvent(new Event('change', { bubbles: true })); });
  await press('Position prüfen');
  expect(node.textContent).toContain('Ziel nicht bestätigt');
  expect(node.textContent).not.toContain('Keine Freigabe');
  await press('Position prüfen');
  expect(node.textContent).toContain('Keine Freigabe');
  expect(node.textContent).not.toContain('Ziel nicht bestätigt');
  expect(request.mock.calls.map(([r]) => r.action)).toEqual(['inspect', 'inspect']);
});

it('asks to check the last Studio step when a model already exists in the copy', async () => {
  const request = vi.fn().mockResolvedValueOnce({ status: 'preview', name: 'West', place: 'Copy.rbxlx',
    at: [1,2,3], parts: 3, token: 't', expires: Date.now() + 120000 }).mockResolvedValueOnce({ status: 'present' });
  Object.assign(window.studio, { mountCreation: request });
  await act(async () => root.render(<CreationMount busy={false} call={{ projectId: 'p', creationId: 'c', expectedModel: stand(3) }} />));
  await press('In Kopie platzieren');
  await press('Position prüfen');
  expect(request).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ action: 'inspect' }));
  expect(node.textContent).not.toContain('Speichere die Entwicklungskopie');
  await press('Einfügen');
  expect(node.querySelector('.creation-mount [role=status]')?.textContent).toContain('Speichere die Entwicklungskopie lokal');
  expect(node.textContent).toContain('Prüfe vor dem Rückgängigmachen den letzten Schritt in Studio');
  expect(request).toHaveBeenCalledTimes(2);
  expect(request).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'confirm', token: 't', confirmed: true }));
});

it('allows a limited volume and displays exceptions before authorizing an addition', async () => {
  view.collection = [kept('k1')];
  const mountCreation = vi.fn(async () => ({ status: 'preview', name: 'West', place: 'Copy', token: 't', at: [1,2,3], parts: 3,
    expires: Date.now() + 120000, area: { size: [10,24,16], exclusions: ['South platform'] } }));
  Object.assign(window.studio, { previewCreation: vi.fn(), mountCreation, extensionCatalog: async () => [{ id: 'studio-models', enabled: true }] });
  await show();
  await settles(() => expect(node.querySelectorAll('.creation-collection img')).toHaveLength(1));
  await press('Stand k1');
  await press('In Kopie platzieren');
  await act(async () => node.querySelector<HTMLInputElement>('.creation-mount input[type="checkbox"]')!.click());
  await press('Position prüfen');
  expect(mountCreation).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ action: 'inspect', limitHeight: 24 }));
  expect(node.textContent).toContain('10 × 24 × 16');
  expect(node.textContent).toContain('Ausgenommen · South platform');
  await press('Abbrechen');
  expect(mountCreation).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'cancel', token: 't' }));
});

it('shows target before confirmation, stops on close and offers only verification after a lost answer', async () => {
  view.collection = [kept('k1')];
  let hold: (value: object) => void = () => undefined;
  const mountCreation = vi.fn(async ({ action }: { action: string }) => {
    if (action === 'inspect') return { status: 'preview', name: 'West', place: 'Copy', token: 't', at: [1,2,3], parts: 3 };
    if (action === 'confirm') return { status: 'uncertain' };
    if (action === 'verify') return { status: 'absent' };
    return { status: 'cancelled' };
  });
  Object.assign(window.studio, { previewCreation: vi.fn(), mountCreation, extensionCatalog: async () => [{ id: 'studio-models', enabled: true }] });
  await show();
  await settles(() => expect(node.querySelectorAll('.creation-collection img')).toHaveLength(1));
  await press('Stand k1');
  await press('In Kopie platzieren');
  expect(mountCreation).not.toHaveBeenCalled();
  await press('Position prüfen');
  expect(node.textContent).toContain('West');
  expect(mountCreation).toHaveBeenCalledTimes(1);
  await press('Einfügen');
  expect(node.textContent).toContain('Keine Bestätigung');
  expect(node.textContent).not.toContain('Speichere die Entwicklungskopie');
  await press('Nur prüfen');
  await press('Position prüfen');
  mountCreation.mockImplementationOnce(() => new Promise(resolve => { hold = resolve as typeof hold; }));
  await press('Einfügen');
  await press('Schließen');
  expect(mountCreation.mock.calls.map(([r]) => r.action)).toEqual(['inspect','confirm','verify','inspect','confirm','cancel']);
  await act(async () => hold({ status: 'changed' }));
});

it('goes on from a model of the collection, wherever its suggestion is', async () => {
  view.collection = [kept('k1'), kept('k2', { ...built('k2', 40) })];
  await show();
  await settles(() => expect(node.querySelectorAll('.creation-collection img')).toHaveLength(2));
  await press('Stand k1');
  const dialog = node.querySelector('dialog')!;
  expect(dialog.textContent).toContain('3 Teile · 4 × 3 × 2,5 Studs');
  expect(dialog.querySelector('.creation-model canvas')!.getAttribute('aria-label')).toBe('„Stand k1“ in 3D');
  expect([...dialog.querySelectorAll('.creation-files button')].map(item => item.textContent)).toEqual(['GLB', 'RBXMX']);
  await press('RBXMX');
  expect(saveCreation).toHaveBeenCalledWith({ projectId: 'p', creationId: 'k1', format: 'rbxmx' });
  await act(async () => { [...dialog.querySelectorAll('button')].find(item => item.textContent === 'Nachbessern')!.click(); });
  expect(stage()).toBe('„Stand k1“ in 3D');
  await press('Ausarbeiten');
  expect(asked('draw')[0]).toMatchObject({ basis: 'k1', finer: true });
});

it('says so when 3D cannot be shown, and goes on without it', async () => {
  create.mockImplementation(() => { throw new Error('No WebGL'); });
  photograph.mockRejectedValue(new Error('No WebGL'));
  view.rounds = [round('r1', [built('q1', 3)])];
  await show();
  await settles(() => expect(node.querySelector('.creation-model')!.textContent).toContain('Das Modell lässt sich hier nicht zeigen.'));
  expect(node.querySelector('.creation-tile .creation-sign')!.hasAttribute('data-away')).toBe(false);
  await press('Stand q1');
  await press('In die Sammlung');
  expect(asked('keep')).toEqual([{ projectId: 'p', action: 'keep', creationId: 'q1' }]);
});

it('turns the model with the keys and brings it back to the front', async () => {
  view.rounds = [round('r1', [built('s1', 3)])];
  await show();
  await settles(() => expect(node.querySelector('.creation-model')!.getAttribute('data-state')).toBe('ready'));
  expect(button('Wieder von vorn ansehen')).toBeUndefined();
  const canvas = node.querySelector('.creation-model canvas')!, before = create.mock.calls[0]![2].yaw;
  // Nothing moves by itself for somebody who asked their system for that.
  expect(scene.update.mock.calls.filter(([{ yaw }]) => yaw !== before)).toEqual([]);
  await act(async () => { canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })); });
  expect(scene.update.mock.lastCall![0].yaw).toBeGreaterThan(before);
  await press('Wieder von vorn ansehen');
  expect(scene.update.mock.lastCall![0].yaw).toBe(before);
  expect(button('Wieder von vorn ansehen')).toBeUndefined();
  await act(async () => { root.render(null); });
  expect(scene.dispose).toHaveBeenCalledOnce();
});

it('turns a model in once, so that everybody sees that it can be turned', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  view.rounds = [round('r1', [built('t1', 3)])];
  await show();
  await settles(() => expect(scene.update.mock.calls.length).toBeGreaterThan(2));
  const front = create.mock.calls[0]![2].yaw;
  expect(scene.update.mock.calls.some(([{ yaw }]) => yaw < front)).toBe(true);
  await settles(() => expect(scene.update.mock.lastCall![0].yaw).toBe(front));
});

it('says so when a file holds no model', async () => {
  window.studio.creationContent = vi.fn(async () => null);
  view.collection = [{ id: 'Kaputt', kind: 'model', name: 'Kaputt', file: { file: 'kaputt.glb', size: 9, sha256: 'a'.repeat(64) }, here: true, cards: [], mine: true }];
  await show();
  await press('Kaputt');
  await settles(() => expect(node.querySelector('dialog .creation-model')!.textContent).toBe('Das Modell lässt sich hier nicht zeigen.'));
});

it('shows a file somebody added when it is a GLB from this device, and a sign for everything else', async () => {
  const file = (name: string) => ({ file: name, size: 9, sha256: 'a'.repeat(64) }), own = (id: string, name: string, here?: true): Creation => ({ id, kind: 'model', name: id, file: file(name), ...(here && { here }), cards: [], mine: true });
  window.studio.creationContent = vi.fn(async () => ({ type: 'model/gltf-binary', bytes: new Uint8Array([1]) }));
  view.collection = [own('Baum', 'Baum.glb', true), own('Haus', 'Haus.fbx', true), own('Tor', 'Tor.glb')];
  await show();
  await settles(() => expect(node.querySelectorAll('.creation-collection img')).toHaveLength(1));
  expect(node.querySelectorAll('.creation-collection .creation-sign')).toHaveLength(2);
  expect(node.querySelectorAll('.creation-collection [data-away]')).toHaveLength(1);
  await press('Haus');
  expect(node.querySelector('dialog .creation-model')).toBeNull();
});

it('lets the person choose who builds, with which model and how thoroughly', async () => {
  profile = { settings: { agentId: null, model: null, effort: null }, overrideId: null, workflowId: null };
  await show();
  await act(async () => { node.querySelector<HTMLInputElement>('[aria-label="3D-Modell"]')!.click(); });
  await act(async () => { node.querySelector<HTMLButtonElement>('.creation-ask .project-agent-trigger')!.click(); });
  const picker = () => document.querySelector('.project-agent-picker')!, model = () => picker().querySelector<HTMLInputElement>('.agent-setup-model input')!, level = () => effortSlider(picker());
  await type('opus', model());
  await act(async () => chooseEffort(level(), 'high'));
  await press('Zum Bauen wählen');
  expect(saveConversationAgent).toHaveBeenLastCalledWith({ scope: { projectId: 'p', role: 'build' }, agentId: 'a', model: 'opus', effort: 'high' });
  // The same agent with other settings is a change as well. Closing without saving is none.
  await act(async () => { node.querySelector<HTMLButtonElement>('.creation-ask .project-agent-trigger')!.click(); });
  expect([model().value, level().getAttribute('aria-valuetext'), button('Auswahl speichern').disabled]).toEqual(['opus', 'High', true]);
  await type('sonnet', model());
  expect(button('Auswahl speichern').disabled).toBe(false);
  await act(async () => { node.querySelector<HTMLButtonElement>('.creation-ask .project-agent-trigger')!.click(); });
  await act(async () => { node.querySelector<HTMLButtonElement>('.creation-ask .project-agent-trigger')!.click(); });
  expect(model().value).toBe('opus');
});

it('has a model built from the card that needs it', async () => {
  const onCreate = vi.fn(), needId = 'n1', cardCreations = vi.fn(async ({ change }: { change?: object }) => ({ may: true, items: [], needs: change ? [{ id: needId, cardId: 'c1', kind: 'model' as const, name: 'Schatztruhe', wait: false }] : [], ...(change && { needId }) }));
  Object.assign(window.studio, { cardCreations });
  await act(async () => { root.render(<CardCreations projectId="p" cardId="c1" title="Laden bauen" onCreate={onCreate} />); });
  await press('Material hinzufügen');
  await act(async () => { [...node.querySelectorAll('.card-need-kinds label')].find(item => item.textContent === '3D-Modell')!.querySelector('input')!.click(); });
  await type('Schatztruhe', node.querySelector<HTMLInputElement>('.card-need-form > input')!);
  await press('Bauen lassen');
  expect(cardCreations).toHaveBeenLastCalledWith({ projectId: 'p', cardId: 'c1', change: { action: 'addNeed', kind: 'model', name: 'Schatztruhe', wait: false } });
  expect(onCreate).toHaveBeenLastCalledWith({ projectId: 'p', cardId: 'c1', title: 'Laden bauen', needId, kind: 'model', name: 'Schatztruhe' });
  await press('Erstellen');
  expect(onCreate).toHaveBeenCalledTimes(2);
});
