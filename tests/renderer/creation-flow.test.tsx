// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import { CreationPage } from '../../src/renderer/components/CreationPage';
import { CreationStudio } from '../../src/renderer/components/CreationStudio';
import { useTeamProjectNews } from '../../src/renderer/team-project-news';
import type { Creation, CreationCall, CreationsView } from '../../src/shared/creations';

vi.mock('../../src/renderer/team-project-news', () => ({ useTeamProjectNews: vi.fn() }));

const drawing = (id: string) => ({ id, name: `Stern ${id}`, svg: `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 9 9'><circle cx='4' cy='4' r='${id.length}'/></svg>` });
const kept = (id: string, more: Partial<Creation> = {}): Creation => ({ ...drawing(id), kind: 'icon', cards: [], mine: true, ...more });
const cards = [{ id: 'c1', title: 'Laden bauen' }, { id: 'c2', title: 'Hafen beleuchten' }], scope = { projectId: 'p', team: { workspaceId: 'w', expectedMemberId: 'm' } };
let node: HTMLElement, root: ReturnType<typeof createRoot>, view: CreationsView, calls: CreationCall[], refuse: string | undefined, hold: Promise<void> | undefined;
/** Stands in for the main process, with the same steps. */
const creations = vi.fn(async (call: CreationCall): Promise<CreationsView> => {
  calls.push(call);
  if (call.action !== 'read') await hold;
  if (refuse && call.action !== 'read') { const reason = refuse; refuse = undefined; throw new Error(reason); }
  if (call.action === 'draw') { delete view.failure; view.asking = { kind: 'icon', wish: call.words }; }
  if (call.action === 'keep') view.collection.push(kept(call.creationId));
  return structuredClone(view);
});

beforeEach(() => {
  calls = []; refuse = hold = undefined;
  view = { projectId: 'p', may: true, paused: false, collection: [], rounds: [], needs: [] };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', { creations, agents: async () => [{ id: 'a', kind: 'codex', enabled: true, name: 'Nora', args: [] }], conversationAgent: async () => ({ settings: { agentId: 'a' }, overrideId: 'a', workflowId: null }) });
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; };
  node = document.createElement('div'); document.body.append(node); root = createRoot(node);
});
afterEach(async () => { await act(async () => { root.unmount(); }); node.remove(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

const show = () => act(async () => { root.render(<CreationStudio scope={scope} cards={cards} />); });
/** Another part of the app comes to the front, and the person comes back later. */
const leave = async () => { await act(async () => { root.unmount(); }); root = createRoot(node); };
/** Something changed in the project, and the window reads it again. */
const news = () => act(async () => { vi.mocked(useTeamProjectNews).mock.lastCall![2](); });
const button = (name: string) => [...node.querySelectorAll('button')].find(item => (item.getAttribute('aria-label') ?? item.textContent) === name)!;
const press = (name: string) => act(async () => { button(name).click(); });
const dialog = () => node.querySelector('dialog'), field = () => node.querySelector<HTMLTextAreaElement>('.creation-ask textarea')!;
const name = () => dialog()!.querySelector<HTMLInputElement>('input.creation-name')!, search = () => dialog()!.querySelector<HTMLInputElement>('input[type="search"]')!;
const type = (value: string, input: HTMLInputElement | HTMLTextAreaElement) => act(async () => {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
});
const asked = (action: CreationCall['action']) => calls.filter(call => call.action === action);

const NO_ACCESS = 'Projektzugriff konnte nicht bestätigt werden. Prüfe Verbindung und Teamkonto.', confirmed = { member: { id: 'm' }, projects: [{ id: 'p' }] };
const failed = (message: string) => new Error(`Error invoking remote method 'studio:teamWorkspace': Error: ${message}`);
/** The page of a team project confirms again and again who is reading there. */
const page = async () => {
  const access = vi.fn(async (): Promise<object> => confirmed);
  Object.assign(window.studio, { teamWorkspace: access });
  await act(async () => { root.render(<CreationPage source={{ team: { workspaceId: 'w', projectId: 'p', expectedMemberId: 'm' } }} language="de" onOpenCard={vi.fn()} onOpenAgents={vi.fn()} />); });
  return { access, again: () => act(async () => { window.dispatchEvent(new Event('focus')); }) };
};

it.each(['Coordinator is unavailable.', 'Coordinator request failed (HTTP 502).'])('keeps what somebody is writing in a team project while its server does not answer (%s)', async silence => {
  view.collection = [kept('a')];
  const { access, again } = await page();
  await type('Abendstern mit Hof', field());
  await press('Stern a');
  await type('hafen', search());
  access.mockRejectedValue(failed(silence));
  await again();
  // The page is out of reach until the same person is confirmed again. What is open in front of it stays.
  const open = (part: Element | null) => part && !part.closest('[hidden], [inert]'), reach = () => ({ page: open(field()), dialog: open(dialog()), told: Boolean(button(NO_ACCESS)) });
  expect(reach()).toEqual({ page: false, dialog: true, told: true });
  view.collection = [kept('a'), kept('b')];
  access.mockResolvedValue(confirmed);
  await press(NO_ACCESS);
  expect([reach(), search().value, field().value]).toEqual([{ page: true, dialog: true, told: false }, 'hafen', 'Abendstern mit Hof']);
  // What came in meanwhile is there as well.
  expect(button('Stern b')).toBeDefined();
});

it('asks a silent team server for nothing, also while an agent works, and looks again as soon as it answers', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  onTestFinished(() => { vi.useRealTimers(); });
  view.asking = { kind: 'icon', wish: 'Mond' };
  const { access, again } = await page(), wait = () => act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
  access.mockRejectedValue(failed('Coordinator is unavailable.'));
  await again();
  calls = [];
  await wait();
  expect(asked('read')).toEqual([]);
  delete view.asking;
  access.mockResolvedValue(confirmed);
  await again();
  expect([asked('read').length, field().disabled]).toEqual([1, false]);
});

it.each([
  ['a refusal', access => access.mockRejectedValue(failed('Team access was revoked or is unavailable.'))],
  ['another signed-in member', access => access.mockResolvedValue({ ...confirmed, member: { id: 'other' } })],
] as [string, (access: Awaited<ReturnType<typeof page>>['access']) => unknown][])('drops what somebody was writing after %s, even during an outage, and never brings it back', async (_, change) => {
  view.collection = [kept('a')];
  const { access, again } = await page();
  await type('Abendstern', field());
  await press('Stern a');
  access.mockRejectedValue(failed('Coordinator is unavailable.'));
  await again();
  change(access);
  await again();
  expect([node.querySelector('textarea'), dialog(), Boolean(button(NO_ACCESS))]).toEqual([null, null, true]);
  access.mockResolvedValue(confirmed);
  await again();
  expect([field().value, dialog()]).toEqual(['', null]);
});

it('leaves alone what somebody types in the dialog while news come in, and says there what did not work', async () => {
  view.collection = [kept('a')];
  await show();
  await press('Stern a');
  await type('Abendstern', name());
  await type('hafen', search());
  view.collection = [kept('a', { cards: ['c1'], by: 'Mara' }), kept('b')];
  await news();
  expect([name().value, search().value]).toEqual(['Abendstern', 'hafen']);
  expect(dialog()!.querySelector('.creation-cards')!.textContent).toContain('Laden bauen');
  expect(button('Stern b')).toBeDefined();
  refuse = 'Diese Karte gibt es nicht mehr.';
  await press('Hafen beleuchten');
  expect(dialog()!.querySelector('[role="alert"]')!.textContent).toBe('Diese Karte gibt es nicht mehr.');
  expect([name().value, search().value]).toEqual(['Abendstern', 'hafen']);
});

it('takes a suggestion once, however often the button is pressed', async () => {
  let arrives!: () => void;
  view.rounds = [{ id: 'r', wish: 'Stern', icons: [drawing('a'), drawing('b')] }];
  await show();
  await press('Stern a');
  hold = new Promise(resolve => { arrives = resolve; });
  await press('In die Sammlung');
  await press('In die Sammlung');
  await act(async () => { arrives(); });
  expect(asked('keep')).toHaveLength(1);
  expect(node.querySelectorAll('.creation-collection li')).toHaveLength(1);
  expect([button('In die Sammlung'), button('An Karte hängen').disabled]).toEqual([undefined, false]);
});

it('closes with Escape without saving anything, and opens fresh again', async () => {
  view.collection = [kept('a')];
  await show();
  await press('Stern a');
  await type('Abendstern', name());
  await type('hafen', search());
  await act(async () => { dialog()!.dispatchEvent(new Event('cancel', { cancelable: true })); });
  expect([dialog(), asked('renameCreation')]).toEqual([null, []]);
  expect(document.activeElement).toBe(button('Stern a'));
  await press('Stern a');
  expect([name().value, search().value]).toEqual(['Stern a', '']);
});

it('does what somebody clicks right after typing a new name', async () => {
  let arrives!: () => void;
  view.collection = [kept('a')];
  await show();
  await press('Stern a');
  await act(async () => { name().focus(); });
  await type('Abendstern', name());
  hold = new Promise(resolve => { arrives = resolve; });
  // The mouse goes down on the card, the field loses the focus and saves the name. Then the mouse goes up.
  await act(async () => { button('Hafen beleuchten').focus(); });
  expect(asked('renameCreation')).toHaveLength(1);
  await press('Hafen beleuchten');
  await act(async () => { arrives(); });
  expect(asked('hangCreation')).toHaveLength(1);
});

it('keeps a new name in the field when it could not be saved', async () => {
  view.collection = [kept('a')];
  await show();
  await press('Stern a');
  await act(async () => { name().focus(); });
  await type('Abendstern', name());
  refuse = 'Das hat nicht geklappt.';
  await act(async () => { search().focus(); });
  expect([name().value, dialog()!.querySelector('[role="alert"]')!.textContent]).toEqual(['Abendstern', 'Das hat nicht geklappt.']);
});

it('goes on with the newer version when somebody else saves one while the dialog is open', async () => {
  view.collection = [kept('a')];
  await show();
  await press('Stern a');
  view.collection = [kept('b', { version: { seriesId: 's', number: 2 } })];
  view.past = [kept('a', { version: { seriesId: 's', number: 1 }, mine: false })];
  await news();
  expect(name().value).toBe('Stern b');
  await press('Hafen beleuchten');
  expect(asked('hangCreation')).toMatchObject([{ creationId: 'b', cardId: 'c2' }]);
});

it('says why the dialog is gone when somebody else removed what is open', async () => {
  view.collection = [kept('a')];
  await show();
  await press('Stern a');
  await type('hafen', search());
  view.collection = [];
  await news();
  expect([dialog(), node.querySelector('[role="status"]')!.textContent]).toEqual([null, '„Stern a“ wurde inzwischen aus der Sammlung entfernt.']);
  await press('Schließen');
  expect(node.querySelector('[role="status"]')).toBeNull();
});

it('says nothing more to somebody who removed it themselves', async () => {
  view.collection = [kept('a')];
  vi.stubGlobal('confirm', () => true);
  await show();
  await press('Stern a');
  creations.mockImplementationOnce(async call => { calls.push(call); view.collection = []; return structuredClone(view); });
  await press('Aus der Sammlung entfernen');
  expect([asked('removeCreation').length, dialog(), node.querySelector('[role="status"]')]).toEqual([1, null, null]);
});

it('gives the words back when the agent failed while somebody looked elsewhere', async () => {
  await show();
  await type('Schatztruhe', field());
  await press('Icons zeichnen');
  await leave();
  delete view.asking; view.failure = 'Es kam keine brauchbare Zeichnung zurück. Versuch es noch einmal oder beschreib es anders.'; view.unanswered = { kind: 'icon', words: 'Schatztruhe' };
  await show();
  expect(node.querySelector('[role="alert"]')!.textContent).toBe(view.failure);
  expect(field().value).toBe('Schatztruhe');
  // What somebody types from now on is theirs, also when news come in.
  await type('Truhe', field());
  await news();
  expect(field().value).toBe('Truhe');
});

it('gives the words back to somebody who comes back and calls it off', async () => {
  await show();
  await type('Schatztruhe', field());
  await press('Icons zeichnen');
  await leave(); await show();
  expect(field().value).toBe('');
  creations.mockImplementationOnce(async call => { calls.push(call); delete view.asking; return structuredClone({ ...view, unanswered: { kind: 'icon' as const, words: 'Schatztruhe' } }); });
  await press('Abbrechen');
  expect([field().value, node.querySelector('[role="alert"]')]).toEqual(['Schatztruhe', null]);
});

it('gives back what should be different about something, together with that thing', async () => {
  view.collection = [kept('a')]; view.rounds = [{ id: 'r', wish: 'Stern', icons: [drawing('b')] }];
  view.failure = 'Branchloom wurde geschlossen, bevor der Agent fertig war.';
  for (const [basis, name] of [['a', 'Stern a'], ['b', 'Stern b']] as const) {
    view.unanswered = { kind: 'icon', words: 'dickerer Rand', basis };
    await leave(); await show();
    expect([field().value, node.querySelector('.creation-basis img')!.getAttribute('alt')]).toEqual(['dickerer Rand', name]);
  }
  // What it was about is gone, so the words stand for something new.
  view.unanswered = { kind: 'model', words: 'höheres Dach', basis: 'x' };
  await leave(); await show();
  expect([field().value, node.querySelector('.creation-basis'), node.querySelector<HTMLInputElement>('.creation-kinds input:checked')!.getAttribute('aria-label')]).toEqual(['höheres Dach', null, '3D-Modell']);
});
