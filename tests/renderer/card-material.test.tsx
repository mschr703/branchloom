// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CardCreations } from '../../src/renderer/components/CardCreations';
import { CreationStudio } from '../../src/renderer/components/CreationStudio';
import { aimCreation, useAimedAt, useCreationJump, type CreationAim } from '../../src/renderer/creation-aim';
import { useTeamProjectNews } from '../../src/renderer/team-project-news';
import { fitsNeed, type AddCreationFileCall, type CardCreationsCall, type CardNeed, type Creation, type CreationCall, type CreationsView } from '../../src/shared/creations';

vi.mock('../../src/renderer/team-project-news', async original => { const real = await original<typeof import('../../src/renderer/team-project-news')>(); return { ...real, useTeamProjectNews: vi.fn() }; });

const svg = "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 9 9'><circle cx='4' cy='4' r='3'/></svg>";
const kept = (id: string, more: Partial<Creation> = {}): Creation => ({ id, name: `Münze ${id}`, kind: 'icon', svg, cards: [], mine: true, ...more });
const file = (id: string, kind: 'picture' | 'sound' | 'model', more: Partial<Creation> = {}): Creation => ({ id, kind, name: `${kind} ${id}`, file: { file: `${id}.bin`, size: 2_400_000, sha256: id }, here: true, cards: [], mine: true, ...more });
const roblox = (id: string, name: string, more: Partial<Creation> = {}): Creation => ({ id, kind: 'sound', name, roblox: '9112854440', cards: [], mine: true, ...more });
const need = (id: string, more: Partial<CardNeed> = {}): CardNeed => ({ id, cardId: 'c1', kind: 'icon', name: `Ding ${id}`, wait: false, ...more });

let node: HTMLElement, root: ReturnType<typeof createRoot>, view: CreationsView, unsupported: boolean, refuse: string | undefined, picks: Creation | null, played: string[], stopped: number, bytes: Uint8Array | null;
const all = () => [...view.rounds.flatMap(({ icons }) => icons.map(icon => kept(icon.id, icon))), ...view.collection];
const hang = (creationId: string, cardId: string, on: boolean, needId?: string) => {
  view.collection = view.collection.map(item => item.id === creationId ? { ...item, cards: on ? [...item.cards, cardId] : item.cards.filter(id => id !== cardId) } : item);
  view.needs = view.needs.map(item => item.id === needId ? { ...item, creationId } : item);
};
const passes = (creationId: string) => { view.collection = view.collection.map(({ waits, notYet, ...item }) => item.id === creationId ? item : { ...item, ...(waits && { waits }), ...(notYet !== undefined && { notYet }) }); };
const fails = () => { if (!refuse) return; const reason = refuse; refuse = undefined; throw new Error(reason); };
/** Stand in for the main process, with the same steps for one card and for the project. */
const cardCreations = vi.fn(async ({ cardId, change }: CardCreationsCall) => {
  let needId: string | undefined;
  if (change) fails();
  if (change?.action === 'addNeed') { needId = `n${view.needs.length + 1}`; view.needs.push(need(needId, { cardId, kind: change.kind, name: change.name, wait: change.wait === true })); }
  if (change?.action === 'changeNeed') view.needs = view.needs.map(item => item.id === change.needId ? { ...item, ...(change.wait !== undefined && { wait: change.wait }) } : item);
  if (change?.action === 'removeNeed') view.needs = view.needs.filter(({ id }) => id !== change.needId);
  if (change?.action === 'hangCreation') hang(change.creationId, cardId, change.on, change.needId);
  if (change?.action === 'passCreation') passes(change.creationId);
  return structuredClone({ may: view.may, robloxSounds: view.robloxSounds, ...(view.checks?.may && { passes: true }), ...(unsupported && { unsupported }), items: view.collection.filter(({ cards }) => cards.includes(cardId)), needs: view.needs.filter(item => item.cardId === cardId), ...(needId && { needId }) });
});
const creations = vi.fn(async (call: CreationCall) => {
  if (call.action !== 'read') fails();
  if (call.action === 'keep') view.collection.push(all().find(({ id }) => id === call.creationId)!);
  if (call.action === 'hangCreation') hang(call.creationId, call.cardId, call.on, call.needId);
  if (call.action === 'addSound') { view.collection.push(roblox('r1', call.name || 'Big Explosion')); if (call.cardId) hang('r1', call.cardId, true, call.needId); }
  if (call.action === 'passCreation') passes(call.creationId);
  if (call.action === 'returnCreation') view.collection = view.collection.map(item => item.id === call.creationId ? { ...item, notYet: call.say ?? '' } : item);
  if (call.action === 'setChecks') view.checks = { ...view.checks!, kinds: call.kinds, people: view.checks!.people!.map(person => ({ ...person, on: call.people.includes(person.id) })) };
  return structuredClone(view);
});
const addCreationFile = vi.fn(async ({ cardId, needId, creationId }: AddCreationFileCall) => {
  fails();
  if (!picks) return null;
  if (creationId) view.collection = view.collection.map(item => item.id === creationId ? { ...item, here: true } : item);
  else { view.collection.push(picks); if (cardId) hang(picks.id, cardId, true, needId); }
  return { creationId: creationId ?? picks.id };
});
const creationContent = vi.fn(async (_: object) => bytes && { bytes, type: 'audio/ogg' });

beforeEach(() => {
  view = { projectId: 'p', may: true, robloxSounds: true, paused: false, collection: [], rounds: [], needs: [] }; unsupported = false; refuse = undefined; picks = null; played = []; stopped = 0; bytes = new Uint8Array([1]);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', { cardCreations, creations, addCreationFile, creationContent, saveCreation: vi.fn(async () => ({ file: '/tmp/a' })), agents: async () => [{ id: 'a', kind: 'codex', enabled: true, name: 'Nora', args: [] }],
    conversationAgent: async () => ({ settings: { agentId: 'a' }, overrideId: 'a', workflowId: null }) });
  vi.stubGlobal('Audio', class extends EventTarget { constructor(readonly url: string) { super(); } async play() { if (this.url === 'blob:kaputt') throw new Error('codec'); played.push(this.url); } pause() { stopped++; } });
  let made = 0;
  URL.createObjectURL = vi.fn(() => bytes?.[0] === 0 ? 'blob:kaputt' : `blob:${++made}`); URL.revokeObjectURL = vi.fn();
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; };
  node = document.createElement('div'); document.body.append(node); root = createRoot(node);
});
afterEach(async () => { await act(async () => { root.unmount(); aimCreation(undefined); }); node.remove(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

const card = (props = {}) => act(async () => { root.render(<CardCreations projectId="p" cardId="c1" title="Laden bauen" {...props} />); });
const cards = [{ id: 'c1', title: 'Laden bauen' }, { id: 'c2', title: 'Hafen beleuchten' }];
const studio = (props = {}) => act(async () => { root.render(<CreationStudio scope={{ projectId: 'p' }} cards={cards} {...props} />); });
const named = (name: string) => [...node.querySelectorAll('button')].filter(item => (item.getAttribute('aria-label') ?? item.textContent) === name);
const button = (name: string) => named(name)[0]!;
const press = (name: string) => act(async () => { button(name).click(); });
const type = (value: string, input = node.querySelector<HTMLInputElement | HTMLTextAreaElement>('.card-need-form > input, .creation-ask textarea')!) => act(async () => {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
});
const choose = (label: string) => act(async () => { [...node.querySelectorAll('label')].find(item => item.textContent === label)!.querySelector('input')!.click(); });
const changes = () => cardCreations.mock.calls.flatMap(([{ change }]) => change ? [change] : []);
const rows = () => [...node.querySelectorAll('.card-needs li')].map(row => row.querySelector('span')!.textContent);

it('stays one line while nothing is missing, and says nothing to somebody who could not add something', async () => {
  await card();
  expect(node.querySelector('.card-material')!.children).toHaveLength(1);
  expect(button('Material hinzufügen').getAttribute('aria-expanded')).toBe('false');
  await act(async () => { root.unmount(); }); root = createRoot(node);
  view.may = false;
  await card();
  expect(node.innerHTML).toBe('');
  view.may = true; unsupported = true;
  await card({ cardId: 'c2' });
  expect(node.innerHTML).toBe('');
});

it('notes what somebody makes themselves, with a placeholder unless the agent should wait', async () => {
  await card({ onCreate: vi.fn() });
  await press('Material hinzufügen');
  const field = node.querySelector<HTMLInputElement>('.card-need-form > input')!;
  expect(document.activeElement).toBe(field);
  expect(button('Mache ich selbst').disabled).toBe(true);
  await choose('3D-Modell');
  expect([...node.querySelectorAll('.card-need-ways button')].map(({ textContent }) => textContent)).toEqual(['Mache ich selbst', 'Bauen lassen', 'Datei wählen']);
  await choose('Sound');
  await type('  Explosion  ');
  await act(async () => { node.querySelector('form')!.requestSubmit(); });
  expect(changes()).toEqual([{ action: 'addNeed', kind: 'sound', name: 'Explosion', wait: false }]);
  expect(node.querySelector('form')).toBeNull();
  expect(document.activeElement).toBe(button('Material hinzufügen'));
  expect(rows()).toEqual(['ExplosionFehlt noch']);
  const wait = 'Explosion: Agent warten lassen, bis es da ist';
  expect(button(wait).getAttribute('aria-pressed')).toBe('false');
  await press(wait);
  expect(changes().at(-1)).toEqual({ action: 'changeNeed', needId: 'n1', wait: true });
  expect(rows()).toEqual(['ExplosionDer Agent wartet darauf']);
  expect(button('Explosion: Agent mit Platzhalter anfangen lassen').getAttribute('aria-pressed')).toBe('true');
  await press('„Explosion“ wird nicht mehr gebraucht');
  expect(changes().at(-1)).toEqual({ action: 'removeNeed', needId: 'n1' });
  expect(node.querySelector('.card-needs')).toBeNull();
  await press('Material hinzufügen');
  await type('Kiste');
  await choose('Agent wartet, bis es da ist');
  await press('Mache ich selbst');
  expect(changes().at(-1)).toEqual({ action: 'addNeed', kind: 'icon', name: 'Kiste', wait: true });
});

it('keeps the words when noting fails, and closes with Escape without closing the card', async () => {
  const outside = vi.fn();
  document.addEventListener('keydown', outside);
  await card();
  await press('Material hinzufügen');
  await type('Explosion');
  refuse = 'Mehr als 20 Sachen können an einer Karte nicht fehlen. Entferne zuerst etwas.';
  await press('Mache ich selbst');
  expect(node.querySelector('[role="alert"]')!.textContent).toBe('Mehr als 20 Sachen können an einer Karte nicht fehlen. Entferne zuerst etwas.');
  expect(node.querySelector<HTMLInputElement>('.card-need-form > input')!.value).toBe('Explosion');
  await act(async () => { node.querySelector('.card-need-form > input')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
  expect(node.querySelector('form')).toBeNull();
  expect(outside).not.toHaveBeenCalled();
  document.removeEventListener('keydown', outside);
});

it('takes a file for what is missing, and leaves everything as it is when none was chosen', async () => {
  view.needs = [need('n1', { kind: 'sound', name: 'Explosion', place: 'src/audio.ts', reported: true })];
  const onBuild = vi.fn();
  await card({ onBuild });
  expect(rows()).toEqual(['ExplosionPlatzhalter in src/audio.ts']);
  await press('Datei wählen');
  expect(addCreationFile).toHaveBeenLastCalledWith({ projectId: 'p', cardId: 'c1', kind: 'sound', needId: 'n1' });
  expect(rows()).toEqual(['ExplosionPlatzhalter in src/audio.ts']);
  refuse = 'Die Datei ist größer als 25 MB.';
  await press('Datei wählen');
  expect(node.querySelector('[role="alert"]')!.textContent).toBe('Die Datei ist größer als 25 MB.');
  picks = file('s1', 'sound');
  await press('Datei wählen');
  expect(node.querySelector('[role="alert"]')).toBeNull();
  expect(rows()).toEqual(['ExplosionIst da und kommt beim nächsten Lauf ins Projekt']);
  expect(node.querySelectorAll('.card-material-items li')).toHaveLength(1);
  await press('Jetzt einbauen');
  expect(onBuild).toHaveBeenCalledOnce();
  // Without a name the file brings its own.
  await press('Material hinzufügen');
  await choose('3D-Modell');
  picks = file('m1', 'model');
  await press('Datei wählen');
  expect(addCreationFile).toHaveBeenLastCalledWith({ projectId: 'p', cardId: 'c1', kind: 'model' });
  expect(node.querySelector('form')).toBeNull();
  expect(node.querySelectorAll('.card-material-items li')).toHaveLength(2);
  await press('„model m1“ von dieser Karte nehmen');
  expect(changes().at(-1)).toEqual({ action: 'hangCreation', creationId: 'm1', on: false });
  expect(node.querySelectorAll('.card-material-items li')).toHaveLength(1);
});

it('does not promise a file that lies on another computer, and takes the same one here', async () => {
  view.needs = [need('n1', { kind: 'sound', name: 'Explosion', creationId: 's1' }), need('n2', { creationId: 'k1' })];
  view.collection = [file('s1', 'sound', { cards: ['c1'], here: false, by: 'Mara' }), kept('k1', { cards: ['c1'] })];
  await card({ onBuild: () => {} });
  expect(rows()).toEqual(['ExplosionDie Datei liegt auf dem Computer von Mara.', 'Ding n2Ist da und kommt beim nächsten Lauf ins Projekt']);
  expect([...node.querySelectorAll<HTMLElement>('.card-material-items li')].map(item => item.title)).toEqual(['sound s1. Die Datei liegt auf dem Computer von Mara.', 'Münze k1']);
  picks = file('s1', 'sound');
  await press('Explosion: Dieselbe Datei hier wählen');
  expect(addCreationFile).toHaveBeenLastCalledWith({ projectId: 'p', cardId: 'c1', creationId: 's1' });
  expect(rows()).toEqual(['Explosion, Ding n2Sind da und kommen beim nächsten Lauf ins Projekt']);
});

it('shows a picture small and plays one sound at a time', async () => {
  view.collection = [file('b1', 'picture', { cards: ['c1'] }), file('s1', 'sound', { cards: ['c1'] }), file('s2', 'sound', { cards: ['c1'] }), file('s3', 'sound', { cards: ['c1'], here: false })];
  await card();
  expect(node.querySelector('img')!.src).toBe('blob:1');
  // The third one lies on another computer.
  expect(node.querySelectorAll('.creation-play')).toHaveLength(2);
  await press('„sound s1“ anhören');
  expect(played).toEqual(['blob:2']);
  await press('„sound s2“ anhören');
  expect(played).toEqual(['blob:2', 'blob:3']);
  expect(button('„sound s1“ anhören')).toBeDefined();
  await press('„sound s2“ anhalten');
  expect(stopped).toBeGreaterThanOrEqual(2);
  expect(named('„sound s2“ anhalten')).toHaveLength(0);
  bytes = new Uint8Array([0]);
  await press('„sound s1“ anhören');
  expect(node.querySelector('[role="alert"]')!.textContent).toBe('Dieser Sound lässt sich hier nicht abspielen.');
  expect(button('„sound s1“ anhören')).toBeDefined();
  bytes = null;
  await press('„sound s2“ anhören');
  expect(node.querySelector('[role="alert"]')!.textContent).toBe('Die Datei liegt auf einem anderen Computer.');
});

it('only shows it to somebody who may not change it, and asks again after a run and after news from the team', async () => {
  view = { ...view, may: false, needs: [need('n1')], collection: [kept('k1', { cards: ['c1'] })] };
  const team = { workspaceId: 'w', expectedMemberId: 'm' };
  await card({ team });
  expect(cardCreations).toHaveBeenLastCalledWith({ projectId: 'p', cardId: 'c1', team });
  expect(node.querySelectorAll('button')).toHaveLength(0);
  expect(rows()).toEqual(['Ding n1Fehlt noch']);
  view.needs = [need('n1', { place: 'src/a.ts' })];
  await act(async () => { vi.mocked(useTeamProjectNews).mock.lastCall![2](); });
  expect(rows()).toEqual(['Ding n1Platzhalter in src/a.ts']);
  view.needs = [];
  await card({ team, runs: true });
  expect(node.querySelector('.card-needs')).toBeNull();
  // The owner works in the same project from the other side.
  const news = () => vi.mocked(useTeamProjectNews).mock.lastCall!;
  await card({ host: 'w' });
  expect([news()[0], news()[1], news()[3]]).toEqual(['w', 'p', true]);
  await studio({ host: 'w' });
  expect([news()[0], news()[1], news()[3]]).toEqual(['w', 'p', true]);
  await studio({ host: undefined });
  expect(news()[3]).toBe(false);
});

it('does not let an older answer win over a later step', async () => {
  let late!: (found: unknown) => void;
  await card();
  cardCreations.mockImplementationOnce(() => new Promise(done => { late = done as typeof late; }));
  await card({ runs: true });
  await press('Material hinzufügen');
  await type('Explosion');
  await press('Mache ich selbst');
  await act(async () => { late({ may: true, items: [], needs: [] }); });
  expect(rows()).toEqual(['ExplosionFehlt noch']);
});

it('leads from the card to a drawing, which then hangs on the card', async () => {
  const jumps = vi.fn(), opens = vi.fn(), Jump = () => { useCreationJump(jumps); return null; }, Aimed = ({ projectId = 'p' }) => { useAimedAt(projectId, opens); return null; };
  const onCreate = vi.fn((aim: CreationAim) => aimCreation(aim)), show = (part: React.ReactNode) => act(async () => { root.render(<><Jump />{part}</>); });
  await show(<CardCreations projectId="p" cardId="c1" title="Laden bauen" onCreate={onCreate} />);
  await press('Material hinzufügen');
  await type('Münze, golden');
  await press('Zeichnen lassen');
  expect(changes()).toEqual([{ action: 'addNeed', kind: 'icon', name: 'Münze, golden', wait: false }]);
  expect(onCreate).toHaveBeenCalledWith({ projectId: 'p', cardId: 'c1', title: 'Laden bauen', needId: 'n1', kind: 'icon', name: 'Münze, golden' });
  expect(jumps).toHaveBeenCalledOnce();
  // Another project does not follow, and the right one follows once.
  await show(<Aimed projectId="q" />);
  expect(opens).not.toHaveBeenCalled();
  await show(<Aimed key="1" />);
  await show(<Aimed key="2" />);
  expect(opens).toHaveBeenCalledOnce();

  view.rounds = [{ id: 'r1', wish: 'Münze, golden', icons: [{ id: 'a', name: 'Münze a', svg }], usage: { name: 'Nora', kind: 'codex', role: 'design' } }];
  const onOpenCard = vi.fn();
  await studio({ onOpenCard });
  expect(node.querySelector('.creation-aim')!.textContent).toContain('Für „Laden bauen“: Münze, golden');
  expect(node.querySelector<HTMLTextAreaElement>('.creation-ask textarea')!.value).toBe('Münze, golden');
  await press('Münze a');
  refuse = 'Das fehlt an der Karte nicht mehr.';
  await press('An die Karte hängen');
  expect(node.querySelector('[role="alert"]')!.textContent).toBe('Das fehlt an der Karte nicht mehr.');
  expect(button('An die Karte hängen')).toBeDefined();
  await press('An die Karte hängen');
  expect(creations.mock.calls.map(([call]) => call).filter(({ action }) => action !== 'read').slice(-2)).toEqual([{ projectId: 'p', action: 'keep', creationId: 'a' }, { projectId: 'p', action: 'hangCreation', creationId: 'a', cardId: 'c1', on: true, needId: 'n1' }]);
  expect(node.querySelector('.creation-aim')!.textContent).toContain('„Münze a“ hängt jetzt an „Laden bauen“.');
  expect(node.querySelector('.creation-missing')).toBeNull();
  await press('Zur Karte');
  expect(onOpenCard).toHaveBeenCalledWith('c1');
  await press('Schließen');
  expect(node.querySelector('.creation-aim')).toBeNull();
});

it('leads to a picture the same way, now or later', async () => {
  const onCreate = vi.fn();
  await card({ onCreate });
  await press('Material hinzufügen');
  await choose('Bild');
  await type('Hafen am Abend');
  await press('Malen lassen');
  expect(changes()).toEqual([{ action: 'addNeed', kind: 'picture', name: 'Hafen am Abend', wait: false }]);
  const aim = { projectId: 'p', cardId: 'c1', title: 'Laden bauen', needId: 'n1', kind: 'picture', name: 'Hafen am Abend' };
  expect(onCreate).toHaveBeenLastCalledWith(aim);
  await press('Erstellen');
  expect(onCreate.mock.calls).toEqual([[aim], [aim]]);
  expect(button('Datei für „Hafen am Abend“ wählen')).toBeDefined();
});

it('sends a missing model to the build agent, or takes it as a file', async () => {
  const onCreate = vi.fn();
  view.needs = [need('n1', { kind: 'model', name: 'Truhe' })];
  await card({ onCreate });
  expect([button('Suchen'), button('Datei für „Truhe“ wählen')]).toEqual([undefined, expect.anything()]);
  await press('Erstellen');
  expect(onCreate.mock.calls).toEqual([[{ projectId: 'p', cardId: 'c1', title: 'Laden bauen', needId: 'n1', kind: 'model', name: 'Truhe' }]]);
});

it('looks for a sound at Roblox and brings it to the card by its address', async () => {
  const onCreate = vi.fn((aim: CreationAim) => aimCreation(aim)), steps = () => creations.mock.calls.map(([call]) => call).filter(({ action }) => action !== 'read'), link = () => node.querySelector<HTMLInputElement>('.creation-link input')!;
  await card({ onCreate });
  await press('Material hinzufügen');
  await choose('Sound');
  await type('Explosion');
  await press('Bei Roblox suchen');
  expect(changes()).toEqual([{ action: 'addNeed', kind: 'sound', name: 'Explosion', wait: false }]);
  await press('Suchen');
  expect(onCreate).toHaveBeenCalledTimes(2);

  // Earlier suggestions are something else.
  view.rounds = [{ id: 'r', wish: 'Münze', icons: [{ id: 'a', name: 'Münze a', svg }] }]; view.failed = [{ id: 'o', kind: 'icon', wish: 'Stern', since: new Date().toISOString(), failure: 'Der Agent hat nichts gezeichnet.' }]; view.paused = true;
  await studio();
  expect(node.textContent).not.toContain('angehalten');
  expect([node.querySelector('.creation-tiles'), node.querySelector('[role="alert"]')]).toEqual([null, null]);
  expect(node.querySelector('.ideas-ask-tools')!.textContent).not.toContain('Nora');
  expect(node.querySelector<HTMLTextAreaElement>('.creation-ask textarea')!.value).toBe('Explosion');
  expect(node.textContent).toContain('Diese Sounds sind nur für Roblox-Spiele gedacht.');
  expect(named('An die Karte hängen')[0]!.disabled).toBe(true);
  await press('Bei Roblox suchen');
  expect(steps()).toEqual([{ projectId: 'p', action: 'searchSounds', words: 'Explosion' }]);
  expect(document.activeElement).toBe(link());

  picks = null;
  await press('Datei wählen');
  expect(addCreationFile).toHaveBeenLastCalledWith({ projectId: 'p', kind: 'sound', cardId: 'c1', needId: 'n1' });
  await type('https://example.org', link());
  refuse = 'Das ist kein Link zu einem Sound bei Roblox. Öffne ihn dort und kopiere die Adresse.';
  await press('An die Karte hängen');
  expect([node.querySelector('[role="alert"]')!.textContent, link().value]).toEqual(['Das ist kein Link zu einem Sound bei Roblox. Öffne ihn dort und kopiere die Adresse.', 'https://example.org']);
  await type('https://create.roblox.com/store/asset/9112854440', link());
  await press('An die Karte hängen');
  expect(steps().at(-1)).toEqual({ projectId: 'p', action: 'addSound', link: 'https://create.roblox.com/store/asset/9112854440', name: 'Explosion', cardId: 'c1', needId: 'n1' });
  expect(node.querySelector('.creation-aim')!.textContent).toContain('„Explosion“ hängt jetzt an „Laden bauen“.');
  expect([link().value, node.querySelector<HTMLTextAreaElement>('.creation-ask textarea')!.value]).toEqual(['', '']);
  // The next one is no longer for that card.
  expect(named('In die Sammlung')).toHaveLength(1);

  // It lies at Roblox, so it is there on every device and nobody saves it.
  await press('„Explosion“ bei Roblox anhören');
  expect(steps().at(-1)).toEqual({ projectId: 'p', action: 'openSound', creationId: 'r1' });
  expect(node.querySelector('[data-away]')).toBeNull();
  await act(async () => { node.querySelector<HTMLButtonElement>('[data-creation="r1"] button')!.click(); });
  const dialog = node.querySelector('dialog')!;
  expect(dialog.textContent).toContain('Roblox 9112854440');
  expect(dialog.querySelector('.creation-play')).toBeNull();
  expect(dialog.textContent).toContain('Der Agent dieser Karte bekommt die Nummer bei Roblox.');
  expect([...dialog.querySelectorAll('footer button')].map(item => item.getAttribute('aria-label') ?? item.textContent)).toEqual(['Bei Roblox anhören', 'Aus der Sammlung entfernen']);

  await card();
  expect(rows()).toEqual(['ExplosionIst da und kommt beim nächsten Lauf ins Projekt']);
  await press('„Explosion“ bei Roblox anhören');
  expect(steps().at(-1)).toEqual({ projectId: 'p', action: 'openSound', creationId: 'r1' });
});

it('updates the visible sound controls when the local grant changes', async () => {
  let refresh!: () => void;
  window.studio.onStudioImportsChanged = handler => { refresh = handler; return () => undefined; };
  await studio();
  await choose('Sound');
  expect(button('Bei Roblox suchen')).toBeDefined();
  delete view.robloxSounds;
  await act(async () => refresh());
  expect(button('Bei Roblox suchen')).toBeUndefined();
  expect(button('Datei wählen')).toBeDefined();
  view.robloxSounds = true;
  await act(async () => refresh());
  expect(button('Bei Roblox suchen')).toBeDefined();
});

it('keeps local audio and saved links available without offering Roblox search or input', async () => {
  delete view.robloxSounds;
  view.needs.push(need('n1', { kind: 'sound', name: 'Wind' }));
  view.collection.push(roblox('r1', 'River', { cards: ['c1'] }));
  await card({ onCreate: vi.fn() });
  expect(button('Suchen')).toBeUndefined();
  expect(button('Datei wählen')).toBeDefined();
  await press('Material hinzufügen');
  await choose('Sound');
  expect(button('Bei Roblox suchen')).toBeUndefined();
  expect(named('Datei wählen')).toHaveLength(2);
  await studio();
  await choose('Sound');
  expect(node.querySelector('.creation-link, .creation-ask textarea')).toBeNull();
  expect(button('Bei Roblox suchen')).toBeUndefined();
  expect(button('„Wind“ bei Roblox suchen')).toBeUndefined();
  expect(node.textContent).not.toContain('nur für Roblox-Spiele');
  await press('Datei wählen');
  expect(addCreationFile).toHaveBeenLastCalledWith({ projectId: 'p', kind: 'sound' });
  await press('„River“ bei Roblox anhören');
  expect(creations).toHaveBeenLastCalledWith({ projectId: 'p', action: 'openSound', creationId: 'r1' });
});

it('takes a sound without a card, or a file instead', async () => {
  await studio();
  await choose('Sound');
  const link = node.querySelector<HTMLInputElement>('.creation-link input')!;
  await type('9112854440', link);
  await press('In die Sammlung');
  expect(creations).toHaveBeenLastCalledWith({ projectId: 'p', action: 'addSound', link: '9112854440' });
  picks = file('s1', 'sound');
  await press('Datei wählen');
  expect(addCreationFile).toHaveBeenLastCalledWith({ projectId: 'p', kind: 'sound' });
  // Whoever may only look can still listen around.
  view.may = false;
  await studio({ key: 'x' });
  await choose('Sound');
  expect([node.querySelector('.creation-link'), button('Bei Roblox suchen')]).toEqual([null, expect.anything()]);
});

const steps = () => creations.mock.calls.map(([{ projectId: _, ...call }]) => call).filter(({ action }) => action !== 'read');
const people = [{ id: 'm1', name: 'Mira', on: false }, { id: 'm2', name: 'Tom', on: true }];

it('lets the owner choose what people look at first', async () => {
  view.checks = { kinds: [], may: true, people: [] };
  await studio();
  const line = () => node.querySelector('.creation-checks > button')!, switches = () => [...node.querySelectorAll('.creation-checks [role="switch"]')].map(item => [item.textContent, item.getAttribute('aria-checked')]);
  expect(line().textContent).toBe('Immer erst prüfenAus');
  expect(switches()).toEqual([]);
  await act(async () => { (line() as HTMLButtonElement).click(); });
  expect(line().getAttribute('aria-expanded')).toBe('true');
  expect(switches()).toEqual([['Icons', 'false'], ['Bilder', 'false'], ['Sounds', 'false'], ['3D-Modelle', 'false'], ['Spielwelten', 'false']]);
  // Alone there is nobody else to ask.
  expect([node.querySelector('.creation-checks [type="checkbox"]'), node.textContent!.includes('Was andere aufnehmen')]).toEqual([null, false]);
  await press('3D-Modelle');
  await press('Icons');
  expect(steps()).toEqual([{ action: 'setChecks', kinds: ['model'], people: [] }, { action: 'setChecks', kinds: ['icon', 'model'], people: [] }]);
  expect(line().textContent).toBe('Immer erst prüfenIcons, 3D-Modelle');
  await press('3D-Modelle');
  expect(steps().at(-1)).toEqual({ action: 'setChecks', kinds: ['icon'], people: [] });
});

it('lets the owner allow others to say that something fits', async () => {
  view.checks = { kinds: ['sound'], may: true, people };
  await studio({ host: 'w' });
  await act(async () => { node.querySelector<HTMLButtonElement>('.creation-checks > button')!.click(); });
  expect([...node.querySelectorAll<HTMLInputElement>('.creation-checks [type="checkbox"]')].map(({ checked }) => checked)).toEqual([false, true]);
  await choose('Mira');
  expect(steps()).toEqual([{ action: 'setChecks', kinds: ['sound'], people: ['m1', 'm2'] }]);
  await choose('Tom');
  expect(steps().at(-1)).toEqual({ action: 'setChecks', kinds: ['sound'], people: ['m1'] });
  await press('Icons');
  expect(steps().at(-1)).toEqual({ action: 'setChecks', kinds: ['icon', 'sound'], people: ['m1'] });
});

it('shows what still has to be looked at, apart from the collection', async () => {
  view.checks = { kinds: ['icon', 'sound'], may: true, people };
  view.collection = [kept('a', { name: 'Tor' }), kept('b', { name: 'Münze', waits: true, by: 'Mira', cards: ['c1'] }), roblox('r', 'Bumm', { waits: true, cards: ['c1', 'c2'] })];
  await studio();
  const open = () => [...node.querySelectorAll('.creation-unchecked li')].map(item => item.querySelector('button')!.textContent);
  expect(node.querySelector('.creation-unchecked .creation-note')).toBeNull();
  expect(open()).toEqual(['MünzeVon Mira · Laden bauen', 'BummLaden bauen, Hafen beleuchten']);
  expect([...node.querySelectorAll('.creation-collection [data-creation]')].map(item => item.textContent)).toEqual(['Tor']);
  await press('„Bumm“ bei Roblox anhören');
  expect(steps()).toEqual([{ action: 'openSound', creationId: 'r' }]);
  await press('„Bumm“ passt');
  expect(steps().at(-1)).toEqual({ action: 'passCreation', creationId: 'r' });
  expect([open().length, node.querySelectorAll('.creation-collection [data-creation]').length]).toEqual([1, 2]);
  // A closer look has the same button.
  await act(async () => { node.querySelector<HTMLButtonElement>('.creation-unchecked li button')!.click(); });
  expect(node.querySelector('dialog')!.textContent).not.toContain('Wartet auf');
  await act(async () => { [...node.querySelectorAll<HTMLButtonElement>('dialog footer button')].find(({ textContent }) => textContent === 'Passt')!.click(); });
  expect(steps().at(-1)).toEqual({ action: 'passCreation', creationId: 'b' });
  expect([node.querySelector('.creation-unchecked'), node.querySelector('dialog')!.textContent!.includes('Passt')]).toEqual([null, false]);
});

it('tells the others what has to wait and for whom', async () => {
  view.checks = { kinds: ['model', 'sound'], may: false };
  view.collection = [roblox('r', 'Bumm', { waits: true, cards: ['c1'] })];
  await studio();
  expect([node.querySelector('.creation-checks button'), button('„Bumm“ passt')]).toEqual([null, undefined]);
  expect(node.querySelector('.creation-checks')!.textContent).toBe('Immer erst prüfen: Sounds, 3D-Modelle');
  expect(node.querySelector('.creation-unchecked')!.textContent).toContain('Ein Agent bekommt es erst, wenn der Owner oder jemand für ihn „Passt“ sagt.');
  await act(async () => { node.querySelector<HTMLButtonElement>('.creation-unchecked li button')!.click(); });
  expect(node.querySelector('dialog')!.textContent).toContain('Wartet auf „Passt“');
  expect([...node.querySelectorAll('dialog footer button')].map(({ textContent }) => textContent)).not.toContain('Noch nicht');
  view.checks = { kinds: [], may: false }; view.collection = [];
  await studio({ key: 'x' });
  expect([node.querySelector('.creation-checks'), node.querySelector('.creation-unchecked')]).toEqual([null, null]);
  // On the device of a member the names of the cards come from the team.
  const teamBoard = vi.fn(async () => ({ cards }));
  vi.stubGlobal('studio', { ...window.studio, teamBoard });
  view.collection = [roblox('r', 'Bumm', { waits: true, cards: ['c2'] })];
  await studio({ key: 'z', scope: { projectId: 'p', team: { workspaceId: 'w', expectedMemberId: 'm' } }, cards: undefined });
  expect([node.querySelector('.creation-unchecked li button')!.textContent, teamBoard.mock.calls.length]).toEqual(['BummHafen beleuchten', 1]);
  // An older team server knows nothing of it.
  delete view.checks;
  await studio({ key: 'y' });
  expect(node.querySelector('.creation-checks')).toBeNull();
});

it('says at the card that something still has to be looked at', async () => {
  view.checks = { kinds: ['sound'], may: false };
  view.collection = [roblox('r', 'Bumm', { waits: true, cards: ['c1'] }), roblox('s', 'Regen', { cards: ['c1'] })]; view.needs = [need('n1', { kind: 'sound', name: 'Explosion', creationId: 'r' }), need('n2', { kind: 'sound', name: 'Wetter', creationId: 's' })];
  await card();
  expect(rows()).toEqual(['BummWartet auf „Passt“', 'WetterIst da und kommt beim nächsten Lauf ins Projekt']);
  expect(button('„Bumm“ passt')).toBeUndefined();
  view.checks.may = true;
  await card({ runs: 1 });
  await press('„Bumm“ passt');
  expect(changes()).toEqual([{ action: 'passCreation', creationId: 'r' }]);
  expect(rows()).toEqual(['Explosion, WetterSind da und kommen beim nächsten Lauf ins Projekt']);
  // It also waits where nothing was missing.
  view.collection = [roblox('r', 'Bumm', { waits: true, cards: ['c1'] })]; view.needs = [];
  await card({ runs: 2 });
  expect(rows()).toEqual(['BummWartet auf „Passt“']);
  expect(button('„Bumm“ passt')).toBeDefined();
});

it('tells the maker what should be different, and starts with these words', async () => {
  view.checks = { kinds: ['icon', 'sound'], may: false };
  view.collection = [kept('a', { name: 'Tor', waits: true, notYet: 'Das Dach höher', cards: ['c1'] }), roblox('r', 'Bumm', { waits: true, notYet: '', cards: ['c1'] })];
  await card();
  expect(rows()).toEqual(['TorNoch nicht: Das Dach höher', 'BummNoch nicht']);
  await studio({ key: 'back' });
  expect([...node.querySelectorAll('.creation-unchecked li button:first-child')].map(item => item.textContent)).toEqual(['TorNoch nicht: Das Dach höher', 'BummNoch nicht']);
  await act(async () => { node.querySelector<HTMLButtonElement>('.creation-unchecked li button')!.click(); });
  expect(node.querySelector('dialog')!.textContent).toContain('Noch nicht: Das Dach höher');
  expect(node.querySelector('dialog')!.textContent).not.toContain('Wartet auf');
  await act(async () => { [...node.querySelectorAll<HTMLButtonElement>('dialog footer button')].find(({ textContent }) => textContent === 'Nachbessern')!.click(); });
  expect([node.querySelector('dialog'), node.querySelector<HTMLTextAreaElement>('.creation-ask textarea')!.value]).toEqual([null, 'Das Dach höher']);
});

it('hands in a new version for what was given back, as long as it waits for one', async () => {
  const round = (id: string, instead?: string) => ({ id, wish: 'Tor', change: 'Dach', icons: [{ id: `${id}1`, name: `Tor ${id}`, svg }], ...(instead && { instead }) });
  const say = async (id: string) => { await act(async () => { node.querySelector<HTMLButtonElement>(`[data-tile="${id}1"]`)!.click(); }); return node.querySelector('.creation-choose')!.lastElementChild!.textContent; };
  view.checks = { kinds: ['icon'], may: false };
  view.collection = [kept('a', { waits: true, notYet: 'Dach' }), kept('b', { waits: true }), kept('c', { waits: true, notYet: '', mine: false })];
  for (const [id, instead, words] of [['x', 'a', 'Neue Fassung abgeben'], ['y', 'b', 'In die Sammlung'], ['z', 'c', 'In die Sammlung'], ['v', 'gone', 'In die Sammlung'], ['w', undefined, 'In die Sammlung']] as const) {
    view.rounds = [round(id, instead)];
    await studio({ key: id });
    expect([id, await say(id)]).toEqual([id, words]);
  }
  view.rounds = [round('x', 'a')]; await studio({ key: 'last' }); await say('x'); await press('Neue Fassung abgeben');
  expect(steps()).toEqual([{ action: 'keep', creationId: 'x1' }]);
});

it('lets the owner answer in the closer look, and still agree after a no', async () => {
  view.checks = { kinds: ['icon'], may: true, people };
  view.collection = [kept('a', { name: 'Tor', waits: true, by: 'Mira' })];
  await studio();
  const footer = (name: string) => [...node.querySelectorAll<HTMLButtonElement>('dialog footer button')].find(({ textContent }) => textContent === name);
  await act(async () => { node.querySelector<HTMLButtonElement>('.creation-unchecked li button')!.click(); });
  expect(node.querySelector('dialog')!.textContent).not.toContain('Wartet auf');
  await act(async () => { footer('Noch nicht')!.click(); });
  // A key that only closes the field leaves the window open.
  const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
  await act(async () => { node.querySelector('.creation-not-yet input')!.dispatchEvent(escape); });
  expect([escape.defaultPrevented, node.querySelector('.creation-not-yet'), node.querySelector('dialog'), document.activeElement]).toEqual([true, null, expect.anything(), footer('Noch nicht')]);
  await act(async () => { footer('Noch nicht')!.click(); });
  await type('Breiter', node.querySelector<HTMLInputElement>('.creation-not-yet input')!);
  await act(async () => { node.querySelector<HTMLFormElement>('.creation-not-yet')!.requestSubmit(); });
  expect(steps()).toEqual([{ action: 'returnCreation', creationId: 'a', say: 'Breiter' }]);
  expect([node.querySelector('dialog')!.textContent!.includes('Noch nicht: Breiter'), footer('Noch nicht'), node.querySelector('.creation-unchecked small')!.textContent]).toEqual([true, undefined, 'Noch nicht: Breiter']);
  await act(async () => { footer('Passt')!.click(); });
  expect(steps().at(-1)).toEqual({ action: 'passCreation', creationId: 'a' });
});

it('lists what the project still misses, and serves it from there', async () => {
  view.needs = [need('n1', { cardId: 'c2', name: 'Laterne' }), need('n2', { kind: 'sound', name: 'Wellen' }), need('n3', { creationId: 'k9' }), ...['4', '5', '6', '7'].map(id => need(id))];
  const onOpenCard = vi.fn();
  await studio({ onOpenCard });
  const list = () => [...node.querySelectorAll('.creation-missing li > button:first-child')].map(item => item.textContent);
  expect(list()).toEqual(['LaterneHafen beleuchten', 'WellenLaden bauen', 'Ding 4Laden bauen', 'Ding 5Laden bauen', 'Ding 6Laden bauen']);
  await press('Alle 6 zeigen');
  expect(list()).toHaveLength(6);
  await act(async () => { node.querySelector<HTMLButtonElement>('.creation-missing li > button')!.click(); });
  expect(onOpenCard).toHaveBeenCalledWith('c2');
  expect(button('„Wellen“ zeichnen lassen')).toBeUndefined();
  await press('„Wellen“ bei Roblox suchen');
  expect(node.querySelector<HTMLInputElement>('.creation-kinds :checked')!.getAttribute('aria-label')).toBe('Sound');
  await press('„Laterne“ zeichnen lassen');
  expect(node.querySelector('.creation-aim')!.textContent).toContain('Für „Hafen beleuchten“: Laterne');
  expect(document.activeElement).toBe(node.querySelector('.creation-ask textarea'));
  await press('Nicht mehr für diese Karte');
  expect(node.querySelector('.creation-aim')).toBeNull();
  await press('„Laterne“ zeichnen lassen');
  picks = kept('own');
  await press('Datei für „Laterne“ wählen');
  expect(addCreationFile).toHaveBeenLastCalledWith({ projectId: 'p', kind: 'icon', cardId: 'c2', needId: 'n1' });
  expect(list()).toHaveLength(5);
  // It is served, so nothing is made for it any more.
  expect(node.querySelector('.creation-aim')).toBeNull();
});

it('takes files into the collection and offers what they fit first', async () => {
  view.needs = [need('n1', { kind: 'sound', name: 'Explosion', cardId: 'c2' }), need('n2', { kind: 'model', name: 'Kiste' })];
  await studio();
  picks = file('s1', 'sound');
  await press('Datei hinzufügen');
  expect(addCreationFile).toHaveBeenLastCalledWith({ projectId: 'p' });
  await press('sound s1');
  const dialog = () => node.querySelector('dialog')!;
  expect(dialog().textContent).toContain('s1.bin, 2.4 MB');
  expect(button('Dieselbe Datei hier wählen')).toBeUndefined();
  expect(button('Nachbessern')).toBeUndefined();
  expect(named('PNG')).toHaveLength(0);
  expect([...dialog().querySelectorAll('section[aria-label="Fehlt noch"] button')].map(item => item.textContent)).toEqual(['ExplosionHafen beleuchten']);
  await act(async () => { dialog().querySelector<HTMLButtonElement>('section[aria-label="Fehlt noch"] button')!.click(); });
  expect(creations.mock.calls.map(([call]) => call).findLast(({ action }) => action !== 'read')).toEqual({ projectId: 'p', action: 'hangCreation', creationId: 's1', cardId: 'c2', on: true, needId: 'n1' });
  expect(dialog().querySelector('section[aria-label="Fehlt noch"]')).toBeNull();
  await press('Als Datei speichern');
  expect(window.studio.saveCreation).toHaveBeenLastCalledWith({ projectId: 'p', creationId: 's1', format: 'file' });
  view.collection = [file('m1', 'model', { here: false, by: 'Mara', mine: false })];
  await press('Schließen');
  await act(async () => { root.unmount(); }); root = createRoot(node);
  await studio();
  await press('model m1');
  expect(dialog().textContent).toContain('Die Datei liegt auf dem Computer von Mara.');
  expect(named('Als Datei speichern')).toHaveLength(0);
  picks = file('egal', 'model');
  await press('Dieselbe Datei hier wählen');
  expect(addCreationFile).toHaveBeenLastCalledWith({ projectId: 'p', creationId: 'm1' });
  expect(named('Als Datei speichern')).toHaveLength(1);
});

it('lets a picture serve as an icon, and nothing else be mixed up', () => {
  expect([fitsNeed('icon', 'picture'), fitsNeed('picture', 'icon'), fitsNeed('sound', 'model'), fitsNeed('model', 'model')]).toEqual([true, true, false, true]);
});
