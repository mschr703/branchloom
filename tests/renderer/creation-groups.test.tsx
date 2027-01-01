// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { aimCreation } from '../../src/renderer/creation-aim';
import { CreationStudio } from '../../src/renderer/components/CreationStudio';
import { writeModel } from '../../src/shared/block-model';
import type { CreationCall, CreationOrder, CreationRound, CreationsView, Suggestion } from '../../src/shared/creations';
import { answer, fail, takeOrder } from './creation-orders';

vi.mock('../../src/renderer/components/result-model-scene', () => ({ createModelScene: () => ({ select: async () => {}, update() {}, dispose() {} }) }));
vi.mock('../../src/renderer/components/model-photo', () => ({ photographModel: async () => new Blob(['photo'], { type: 'image/png' }), PLAIN_LIGHT: .72 }));

const drawn = (...ids: string[]): Suggestion[] => ids.map(id => ({ id, name: `Icon ${id}`, svg: `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 9 9'><circle cx='4' cy='4' r='${id.length}'/></svg>` }));
const built = (...ids: string[]): Suggestion[] => ids.map(id => ({ id, name: `Modell ${id}`, model: writeModel([{ name: 'Brett', shape: 'block', size: [4, 1, 2], at: [0, .5, 0], turn: [0, 0, 0], color: '#b08a5a', look: 'plain', mirror: false }]) }));
const round = (id: string, wish: string, icons = drawn(`${id}1`, `${id}2`), more: Partial<CreationRound> = {}): CreationRound => ({ id, wish, icons, ...more });
const order = (id: string, wish: string, more: Partial<CreationOrder> = {}): CreationOrder => ({ id, kind: 'icon', wish, since: new Date().toISOString(), ...more });
let node: HTMLElement, root: ReturnType<typeof createRoot>, view: CreationsView, calls: CreationCall[];
/** Stands in for the main process, with the same steps. */
const creations = vi.fn(async (call: CreationCall): Promise<CreationsView> => {
  calls.push(call);
  takeOrder(view, call);
  if (call.action === 'forget') view.rounds = view.rounds.filter(({ id }) => id !== call.roundId);
  if (call.action === 'keep') view.collection.push({ ...view.rounds.flatMap(({ icons }) => icons).find(({ id }) => id === call.creationId)!, kind: 'icon', cards: [], mine: true });
  return structuredClone(view);
});

beforeEach(() => {
  calls = []; view = { projectId: 'p', may: true, paused: false, collection: [], rounds: [], needs: [] };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('studio', { creations, creationContent: vi.fn(), agents: async () => [{ id: 'a', kind: 'claude', enabled: true, name: 'Nora', args: [], model: null }],
    conversationAgent: async () => ({ settings: { agentId: 'a', model: null, effort: null }, overrideId: 'a', workflowId: null }) });
  URL.createObjectURL = vi.fn(() => 'blob:model'); URL.revokeObjectURL = vi.fn();
  node = document.createElement('div'); document.body.append(node); root = createRoot(node);
});
afterEach(async () => { await act(async () => { root.unmount(); }); aimCreation(undefined); node.remove(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

const show = () => act(async () => { root.render(<CreationStudio scope={{ projectId: 'p' }} cards={[{ id: 'c1', title: 'Laden bauen' }, { id: 'c2', title: 'Hafen beleuchten' }]} />); });
const button = (name: string) => [...node.querySelectorAll<HTMLButtonElement>('button')].find(item => (item.getAttribute('aria-label') ?? item.textContent) === name)!;
const press = (name: string) => act(async () => { button(name).click(); });
const field = () => node.querySelector<HTMLTextAreaElement>('.creation-ask textarea')!;
const type = (value: string) => act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field(), value); field().dispatchEvent(new Event('input', { bubbles: true })); });
const choose = (kind: string) => act(async () => { node.querySelector<HTMLInputElement>(`.creation-kinds input[aria-label="${kind}"]`)!.click(); });
const chosen = () => node.querySelector<HTMLInputElement>('.creation-kinds input:checked')!.getAttribute('aria-label');
const asked = (action: CreationCall['action']) => calls.filter(call => call.action === action);
const settles = async (check: () => void) => { for (let left = 1_000; ; left--) { await act(async () => { await new Promise(done => setTimeout(done, 25)); }); try { check(); return; } catch (reason) { if (!left) throw reason; } } };
/** Each piece of work, from above: what was asked for, how it stands, and whether it is open. */
const groups = () => [...node.querySelectorAll('.creation-works > li')].map(item => [item.querySelector('b')!.textContent, item.querySelector('small')!.textContent, item.querySelector('button')!.getAttribute('aria-expanded') === 'true']);
const head = (wish: string) => [...node.querySelectorAll<HTMLButtonElement>('.creation-works > li button[aria-expanded]')].find(item => item.querySelector('b')!.textContent === wish)!;
const turn = (wish: string) => act(async () => { head(wish).click(); });
const fresh = () => [...node.querySelectorAll('.creation-works > li[data-new] b')].map(item => item.textContent);
const said = () => node.querySelector('.creation-works-news')!.textContent;
const tiles = () => [...node.querySelectorAll('.creation-tiles button')].map(item => item.getAttribute('aria-label'));

it('takes the next wish while the first one is still being made, and gives each its own place', async () => {
  await show();
  await type('Münze');
  await press('Icons zeichnen');
  expect([field().value, field().disabled, groups()]).toEqual(['', false, [['Münze', 'Gerade angefangen', true]]]);
  expect(node.textContent).toContain('Du kannst solange etwas anderes anfangen.');
  await choose('3D-Modell');
  await type('Marktstand');
  await press('Modelle bauen');
  expect(asked('draw')).toEqual([{ projectId: 'p', action: 'draw', words: 'Münze', language: 'de' }, { projectId: 'p', action: 'draw', kind: 'model', words: 'Marktstand', language: 'de' }]);
  expect(groups()).toEqual([['Marktstand', 'Gerade angefangen', true], ['Münze', 'Gerade angefangen', false]]);
  expect([node.querySelectorAll('.creation-tiles li').length, chosen()]).toEqual([3, '3D-Modell']);
  // What is closed can still be called off.
  const [coin] = view.asking!;
  await press('„Münze“ abbrechen');
  expect([asked('cancel'), groups().map(([wish]) => wish)]).toEqual([[{ projectId: 'p', action: 'cancel', orderId: coin!.id }], ['Marktstand']]);
});

it('says what is done without opening it or touching what somebody is writing', async () => {
  await show();
  for (const wish of ['Münze', 'Stern']) { await type(wish); await press('Icons zeichnen'); }
  const [coin, star] = view.asking!;
  await type('Kette');
  answer(view, drawn('m1', 'm2'), coin);
  await settles(() => expect(said()).toBe('„Münze“ ist fertig.'));
  expect([groups(), fresh(), field().value]).toEqual([[['Stern', 'Gerade angefangen', true], ['Münze', 'Gerade fertig geworden', false]], ['Münze'], 'Kette']);
  await turn('Münze');
  expect([groups().map(([, , open]) => open), tiles(), fresh()]).toEqual([[false, true], ['Icon m1', 'Icon m2'], []]);
  fail(view, 'Der Agent hat nicht geantwortet.', star);
  await settles(() => expect(said()).toBe('„Stern“ hat nicht geklappt.'));
  expect([groups()[0], fresh(), node.querySelector('[role="alert"]')]).toEqual([['Stern', 'Hat nicht geklappt', false], ['Stern'], null]);
  // The same click closes it again.
  await turn('Münze');
  expect([groups().map(([, , open]) => open), node.querySelector('.creation-stage'), fresh(), field().value]).toEqual([[false, false], null, ['Stern'], 'Kette']);
});

it('starts four at most, and says why the fifth has to wait', async () => {
  view.asking = ['Münze', 'Stern', 'Kette'].map(wish => order(wish, wish));
  await show();
  await type('Ring');
  await press('Icons zeichnen');
  await type('Krone');
  expect([button('Icons zeichnen').disabled, node.textContent!.includes('Auf diesem Computer laufen schon vier Aufträge.')]).toEqual([true, true]);
  await press('„Stern“ abbrechen');
  expect([button('Icons zeichnen').disabled, node.textContent!.includes('vier Aufträge'), field().value]).toEqual([false, false, 'Krone']);
});

it('says why nothing came, and lets somebody try the same once more, say it differently, or clear it away', async () => {
  const [one] = drawn('m1');
  view.rounds = [round('r1', 'Münze', [one!])];
  await show();
  await press('Icon m1');
  await type('dickerer Rand');
  await press('Nachbessern');
  const [first] = view.asking!;
  fail(view, 'Der Agent hat nicht geantwortet.');
  await settles(() => expect(node.querySelector('[role="alert"]')?.textContent).toBe('Der Agent hat nicht geantwortet.'));
  // It does not write into the field by itself.
  expect([field().value, groups()]).toEqual(['', [['Münze', 'Hat nicht geklappt', true]]]);
  await press('Noch einmal');
  expect(asked('draw')[1]).toEqual({ projectId: 'p', action: 'draw', words: 'dickerer Rand', basis: 'm1', again: first!.id, language: 'de' });
  expect([view.failed, groups()]).toEqual([undefined, [['Münze', 'Gerade angefangen', true]]]);
  const [second] = view.asking!;
  fail(view, 'Der Agent hat nicht geantwortet.');
  await settles(() => expect(button('Anders beschreiben')).toBeDefined());
  await press('Anders beschreiben');
  expect([field().value, node.querySelector('.creation-basis img')!.getAttribute('alt'), document.activeElement]).toEqual(['dickerer Rand', 'Icon m1', field()]);
  await type('Rand doppelt so dick');
  await press('Nachbessern');
  expect(asked('draw')[2]).toMatchObject({ words: 'Rand doppelt so dick', basis: 'm1', again: second!.id });
  const [third] = view.asking!;
  fail(view, 'Der Agent hat nicht geantwortet.');
  await settles(() => expect(button('Auftrag entfernen')).toBeDefined());
  await press('Auftrag entfernen');
  expect([asked('cancel'), tiles()]).toEqual([[{ projectId: 'p', action: 'cancel', orderId: third!.id }], ['Icon m1']]);
  // The keyboard goes on at the field once the button is gone.
  expect(document.activeElement).toBe(field());
  field().blur();
  await press('Vorschläge verwerfen');
  expect([groups(), document.activeElement]).toEqual([[], field()]);
});

it('shows at once what could not even start, and not the one beside it', async () => {
  view.asking = [order('o1', 'Münze')];
  await show();
  creations.mockImplementationOnce(async call => { takeOrder(view, call); fail(view, 'Der Agent ließ sich nicht starten.'); return structuredClone(view); });
  await type('Stern');
  await press('Icons zeichnen');
  expect(groups()).toEqual([['Stern', 'Hat nicht geklappt', true], ['Münze', 'Gerade angefangen', false]]);
});

it('says something new when what a failed wish was about is gone', async () => {
  view.failed = [{ ...order('x', 'Münze', { change: 'dickerer Rand', basis: 'gone' }), failure: 'Branchloom wurde geschlossen, bevor der Agent fertig war.' }];
  await show();
  expect(button('Noch einmal')).toBeUndefined();
  await press('Anders beschreiben');
  expect([field().value, node.querySelector('.creation-basis')]).toEqual(['Münze, dickerer Rand', null]);
  await press('Icons zeichnen');
  expect(asked('draw')).toEqual([{ projectId: 'p', action: 'draw', words: 'Münze, dickerer Rand', again: 'x', language: 'de' }]);
});

it('hangs a suggestion on the card it was made for, whatever somebody makes meanwhile', async () => {
  view.needs = [{ id: 'n1', cardId: 'c1', kind: 'icon', name: 'Münze', wait: false }, { id: 'n2', cardId: 'c2', kind: 'icon', name: 'Laterne', wait: false }];
  await show();
  await press('„Münze“ zeichnen lassen');
  await press('Icons zeichnen');
  expect(asked('draw')).toEqual([{ projectId: 'p', action: 'draw', words: 'Münze', needId: 'n1', language: 'de' }]);
  // From here on the group says for which card it is, and the field is free for anything.
  expect([node.querySelector('.creation-aim'), groups()]).toEqual([null, [['Münze', 'Gerade angefangen · für „Laden bauen“', true]]]);
  await press('„Laterne“ zeichnen lassen');
  // Nothing was made for that one yet, but something of its kind.
  expect([field().value, groups().map(([, , open]) => open)]).toEqual(['Laterne', [true]]);
  answer(view, drawn('m1', 'm2'));
  await settles(() => expect(tiles()).toEqual(['Icon m1', 'Icon m2']));
  await press('Icon m2');
  await press('An die Karte hängen');
  expect(asked('hangCreation')).toEqual([{ projectId: 'p', action: 'hangCreation', creationId: 'm2', cardId: 'c1', on: true, needId: 'n1' }]);
  expect(groups()[0]![1]).toBe('Gerade fertig geworden · in der Sammlung · für „Laden bauen“');
});

it('opens what was made for the card somebody comes from', async () => {
  view.needs = [{ id: 'n1', cardId: 'c1', kind: 'icon', name: 'Münze', wait: false }, { id: 'n2', cardId: 'c2', kind: 'model', name: 'Laterne', wait: false }];
  view.rounds = [round('r1', 'Goldmünze', undefined, { needId: 'n1' }), round('r2', 'Stern')];
  await show();
  expect(groups().map(([wish, , open]) => [wish, open])).toEqual([['Stern', true], ['Goldmünze', false]]);
  await press('„Münze“ zeichnen lassen');
  expect(groups().map(([, , open]) => open)).toEqual([false, true]);
  // Nothing here would do for a model.
  await press('„Laterne“ bauen lassen');
  expect(groups().map(([, , open]) => open)).toEqual([false, false]);
});

it('leads through everything that became of one wish, and stays where somebody is looking', async () => {
  view.rounds = [round('r1', 'Münze')];
  await show();
  await press('Icon r11');
  await type('dickerer Rand');
  await press('Nachbessern');
  expect([node.textContent!.includes('2 von 2'), node.querySelector('.creation-stage [role="status"]')!.textContent, groups()]).toEqual([true, 'Der Agent bessert nach: dickerer Rand', [['Münze', 'Gerade angefangen', true]]]);
  await press('Frühere Vorschläge');
  expect(tiles()).toEqual(['Icon r11', 'Icon r12']);
  answer(view, drawn('r21', 'r22'));
  await settles(() => expect(groups()[0]![1]).toBe('Gerade fertig geworden'));
  expect(tiles()).toEqual(['Icon r11', 'Icon r12']);
  await press('Spätere Vorschläge');
  expect(tiles()).toEqual(['Icon r21', 'Icon r22']);
});

it('goes on from a worked out model by itself, but not while somebody is at something else', async () => {
  view.rounds = [round('r1', 'Marktstand', built('m1', 'm2'))];
  const picked = () => node.querySelector('.creation-basis') !== null;
  await show();
  await press('Ausarbeiten');
  answer(view, built('m3'));
  await settles(() => expect(tiles()).toEqual(['Modell m3']));
  expect(picked()).toBe(true);
  await press('Auswahl aufheben');
  await press('Frühere Vorschläge');
  await press('Ausarbeiten');
  await type('Brunnen');
  answer(view, built('m4'));
  await settles(() => expect(tiles()).toEqual(['Modell m4']));
  expect([picked(), field().value]).toEqual([false, 'Brunnen']);
});

it('shows the latest ones first and the older ones when somebody wants to see them', async () => {
  view.rounds = Array.from({ length: 8 }, (_, at) => round(`r${at + 1}`, `Wunsch ${at + 1}`));
  await show();
  expect(groups().map(([wish]) => wish)).toEqual(['Wunsch 8', 'Wunsch 7', 'Wunsch 6', 'Wunsch 5', 'Wunsch 4']);
  await press('Alle 8 zeigen');
  expect(groups()).toHaveLength(8);
  await turn('Wunsch 1');
  expect(tiles()).toEqual(['Icon r11', 'Icon r12']);
});

it('keeps the line under the pointer in its place when the one above it closes', async () => {
  view.rounds = [round('r1', 'Münze'), round('r2', 'Stern')];
  await show();
  const page = document.createElement('div');
  node.replaceWith(page); page.append(node);
  Object.defineProperties(page, { scrollHeight: { value: 2_000 }, clientHeight: { value: 500 } });
  page.style.overflowY = 'auto';
  page.scrollBy = vi.fn() as never;
  // The open one above takes 400 pixels with it.
  vi.spyOn(head('Münze'), 'getBoundingClientRect').mockReturnValueOnce({ top: 620 } as DOMRect).mockReturnValue({ top: 220 } as DOMRect);
  await turn('Münze');
  expect(page.scrollBy).toHaveBeenCalledExactlyOnceWith({ top: -400, behavior: 'instant' });
  page.replaceWith(node);
});

it('lets a line glide to its new place, so that nobody loses it when the page has nothing to scroll', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  view.rounds = [round('r1', 'Münze'), round('r2', 'Stern')];
  await show();
  const line = head('Münze').closest('li')!, other = head('Stern').closest('li')!;
  line.animate = vi.fn() as never; other.animate = vi.fn() as never;
  vi.spyOn(line, 'getBoundingClientRect').mockReturnValueOnce({ top: 620 } as DOMRect).mockReturnValue({ top: 220 } as DOMRect);
  await turn('Münze');
  expect(line.animate).toHaveBeenCalledExactlyOnceWith([{ transform: 'translateY(400px)' }, { transform: 'none' }], expect.objectContaining({ duration: 190 }));
  expect(other.animate).not.toHaveBeenCalled();
});
