// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import { CreationPage } from '../../src/renderer/components/CreationPage';
import { CreationStudio } from '../../src/renderer/components/CreationStudio';
import { COPY_NO_FOLDER, type CopyPlan, type Creation, type CreationCall, type CreationFormat, type CreationsView, type ProjectCopy } from '../../src/shared/creations';

vi.mock('../../src/renderer/team-project-news', () => ({ useTeamProjectNews: vi.fn() }));

const LAMP = 'assets/modelle/lampe.rbxmx', STAR = 'assets/stern.svg';
const lamp = (id: string, number: number, more: Partial<Creation> = {}): Creation => ({ id, kind: 'model', name: 'Lampe', version: { seriesId: 's', number }, file: { file: 'Lampe.rbxmx', size: 2_400, sha256: 'a'.repeat(64) }, here: true, cards: [], mine: true, ...more });
const star = (more: Partial<Creation> = {}): Creation => ({ id: 'star', kind: 'icon', name: 'Stern', svg: `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 9 9'><circle cx='4' cy='4' r='3'/></svg>`, cards: [], mine: true, ...more });
const cards = [{ id: 'c1', title: 'Wagen einrichten' }];

let node: HTMLElement, root: ReturnType<typeof createRoot>, view: CreationsView, calls: CreationCall[], refuse: Partial<Record<CreationCall['action'], string>>, hold: Promise<void> | undefined, stays: boolean;
/** What the main process would say about a place, and what it suggests on its own. */
let at: (path: string, creationId: string, format: CreationFormat) => Partial<CopyPlan>, suggested: Partial<CopyPlan> & { path: string };
const copy = (path: string, creationId: string, more: Partial<ProjectCopy> = {}): ProjectCopy => ({ path, creationId, format: 'file', at: '2026-12-29T00:00:00Z', state: 'same', ...more });
const answer = async (call: CreationCall): Promise<CreationsView> => {
  calls.push(call);
  const waited = hold;
  if (call.action !== 'read') await waited;
  if (refuse[call.action]) { const reason = refuse[call.action]!; delete refuse[call.action]; throw new Error(reason); }
  if (call.action === 'planCopy') {
    const { creationId } = call, format = call.anyFormat && suggested.format || call.format, said = call.path === undefined ? suggested : { path: call.path }, ending = format === 'file' ? 'rbxmx' : format, path = call.path ?? suggested.path.replace(/\.[^.]+$/, `.${ending}`);
    return structuredClone({ ...view, plan: { creationId, size: 2_400, step: 'new' as const, token: `${path} ${format}`, ...said, format, path, ...at(path, creationId, format) }, ...(call.path === undefined && { places: ['', 'src', 'assets', 'assets/modelle'] }) });
  }
  if (call.action === 'putCopy') {
    const { creationId, format, path } = call, { ready: _, ...git } = { ...at(path, creationId, format).git } as { ready?: number } & NonNullable<CopyPlan['git']>, number = view.collection.find(({ id }) => id === creationId)?.version?.number;
    view.copies = [copy(path, creationId, { format, ...(number && { number }), undo: 'remove' }), ...(view.copies ?? []).filter(other => other.path !== path)];
    return structuredClone({ ...view, plan: { creationId, format, path, token: 'done', step: 'same' as const, size: 2_400, ...(Object.keys(git).length && { git: call.commit && 'branch' in git ? { ...git, saved: true as const } : git }) } });
  }
  if (call.action === 'listCopies') return structuredClone({ projectId: 'p', may: false, paused: false, collection: [], needs: [], rounds: [], copies: view.copies, alone: true });
  if (call.action === 'undoCopy' || call.action === 'forgetCopy') view.copies = view.copies!.filter(({ path }) => path !== call.path);
  if (call.action === 'undoCopy' && stays) return structuredClone({ ...view, stays: true });
  if (call.action === 'takeCopy') {
    view.past = view.collection.map(item => ({ ...item, mine: false }));
    view.collection = [lamp('new', 3)];
    view.copies = [copy(call.path, 'new', { number: 3 })];
  }
  return structuredClone(view);
};
const creations = vi.fn(answer);
const saveCreation = vi.fn(async (_: object): Promise<{ file: string } | null> => null);
/** Whether an upload is switched on is not known here. The project has a place for it. */
const gitUpload = vi.fn(async (_: object) => ({ repositoryId: 'r', on: false, target: { place: 'x', address: 'example.invalid/bahnhof', branch: 'main' }, open: false, busy: false, problem: null, own: 0, waiting: true, lastSuccessAt: null, nextAt: null }));
const addCreationFile = vi.fn(async (_: object): Promise<{ creationId: string } | null> => null), chooseTeamAgentFolder = vi.fn(async (_: object): Promise<{ checkoutPath: string } | null> => null);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  calls = []; refuse = {}; hold = undefined; stays = false; at = () => ({ git: { branch: 'main' } }); suggested = { path: LAMP, from: 'alike' };
  view = { projectId: 'p', may: true, paused: false, collection: [lamp('two', 2)], past: [lamp('one', 1, { mine: false })], rounds: [], needs: [] };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  localStorage.clear();
  vi.stubGlobal('studio', { creations, addCreationFile, saveCreation, chooseTeamAgentFolder, gitUpload, onGitUpload: () => () => {}, agents: async () => [], conversationAgent: async () => ({ settings: { agentId: null }, overrideId: null, workflowId: null }) });
  vi.stubGlobal('confirm', vi.fn(() => true));
  URL.createObjectURL = vi.fn(() => 'blob:now'); URL.revokeObjectURL = vi.fn();
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; };
  node = document.createElement('div'); document.body.append(node); root = createRoot(node);
});
afterEach(async () => { await act(async () => { root.unmount(); }); node.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

const team = { projectId: 'p', team: { workspaceId: 'w', expectedMemberId: 'm' } };
const show = (scope: object = { projectId: 'p' }) => act(async () => { root.render(<CreationStudio scope={scope as never} cards={cards} />); });
const button = (name: string) => [...node.querySelectorAll('button')].find(item => (item.getAttribute('aria-label') ?? item.textContent) === name)!;
const press = (name: string) => act(async () => { button(name).click(); });
const later = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const dialog = () => node.querySelector('dialog'), form = () => node.querySelector<HTMLFormElement>('form.creation-copy'), outcome = () => form()!.querySelector('.creation-outcome')!.textContent;
const folder = () => form()!.querySelector('select')!, name = () => form()!.querySelector<HTMLInputElement>('.creation-file-name input')!, said = () => node.querySelector('.creation-project [role="status"]')!.textContent;
const type = (value: string, input: HTMLInputElement | HTMLSelectElement) => act(async () => {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event(input instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
});
const asked = <Action extends CreationCall['action']>(action: Action) => calls.filter((call): call is Extract<CreationCall, { action: Action }> => call.action === action);
const lines = () => [...node.querySelectorAll('.creation-copies li')].map(line => [...line.querySelectorAll('bdi, small, button')].map(part => part.getAttribute('aria-label') ?? part.textContent));
/** The tile also says which version it is. What somebody still has to look at stands in a list of its own. */
const tile = (name = 'Lampe') => act(async () => {
  [...node.querySelectorAll<HTMLButtonElement>('[data-creation] > button, .creation-unchecked li > button')].find(item => (item.getAttribute('aria-label') ?? item.querySelector('b')?.textContent)?.split(' · ')[0] === name)!.click();
});
const open = async (scope?: object, thing?: string) => { await show(scope); await tile(thing); };

it('shows the place and what happens there before it writes, and then says where it is', async () => {
  await open();
  await press('Ins Projekt übernehmen');
  expect(asked('planCopy')).toEqual([{ projectId: 'p', action: 'planCopy', creationId: 'two', format: 'file' }]);
  expect([...folder().options].map(({ textContent }) => textContent)).toEqual(['assets/modelle', 'Direkt im Projektordner', 'assets', 'src', 'Anderer Ordner']);
  expect([folder().value, name().value, name().nextSibling!.textContent]).toEqual(['assets/modelle', 'lampe', '.rbxmx']);
  expect(outcome()).toBe('Vorgeschlagen, weil dort ähnliche Dateien liegen.„Lampe“ (Fassung 2) kommt als neue Datei dazu.');
  expect(form()!.querySelector('.creation-in-git')!.textContent).toBe('In Git speichern (Branch main), damit Agenten die Datei bekommen');
  expect([asked('putCopy'), document.activeElement]).toEqual([[], form()]);
  await press('Übernehmen');
  expect(asked('putCopy')).toEqual([{ projectId: 'p', action: 'putCopy', creationId: 'two', format: 'file', path: LAMP, token: `${LAMP} file`, confirmed: true, commit: true }]);
  expect([form(), said()]).toEqual([null, `„${LAMP}“ liegt jetzt im Projekt und ist in Git gespeichert. Benutzt wird die Datei erst, wenn sie jemand einbaut. Häng sie an eine Karte, dann macht das ein Agent.`]);
  expect(window.confirm).not.toHaveBeenCalled();
  expect(lines()).toEqual([[LAMP, 'Fassung 2 · Liegt so im Projekt', 'Wieder entfernen']]);
  expect(document.activeElement).toBe(button('Ins Projekt übernehmen'));
});

it('writes nothing when the person stops, and closes only the form with Escape', async () => {
  await open();
  await press('Ins Projekt übernehmen');
  await press('Abbrechen');
  expect([form(), document.activeElement === button('Ins Projekt übernehmen')]).toEqual([null, true]);
  await press('Ins Projekt übernehmen');
  const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
  await act(async () => { form()!.dispatchEvent(escape); });
  expect([form(), escape.defaultPrevented, dialog()!.open]).toEqual([null, true, true]);
  // An answer that comes after that opens nothing again.
  let arrives!: () => void;
  hold = new Promise(resolve => { arrives = resolve; });
  await press('Ins Projekt übernehmen');
  await press('Schließen');
  await act(async () => { arrives(); });
  expect([asked('putCopy'), view.copies]).toEqual([[], undefined]);
});

it('goes by what the person types, and never by an older answer', async () => {
  at = path => ({ git: { branch: 'main' }, ...(path.startsWith('neu/hier/') && { folder: 'neu/hier' }) });
  await open();
  await press('Ins Projekt übernehmen');
  let arrives!: () => void;
  hold = new Promise(resolve => { arrives = resolve; });
  await type('lampe-hell', name());
  await type('lampe-gelb', name());
  // Nobody can agree to a place that has not been looked at.
  expect([asked('planCopy').length, button('Übernehmen').disabled]).toEqual([1, true]);
  await later(250);
  await type('src', folder());
  await later(0);
  hold = undefined;
  await act(async () => { arrives(); });
  expect(asked('planCopy').slice(1).map(({ path }) => path)).toEqual(['assets/modelle/lampe-gelb.rbxmx', 'src/lampe-gelb.rbxmx']);
  await type('*', folder());
  await type('neu/hier/', form()!.querySelector<HTMLInputElement>('input[aria-label="Anderer Ordner"]')!);
  await later(250);
  expect(outcome()).toBe('„Lampe“ (Fassung 2) kommt als neue Datei dazu.Der Ordner „neu/hier“ wird dabei angelegt.');
  await act(async () => { form()!.querySelector<HTMLInputElement>('.creation-in-git input')!.click(); });
  await press('Übernehmen');
  expect(asked('putCopy')).toMatchObject([{ path: 'neu/hier/lampe-gelb.rbxmx', token: 'neu/hier/lampe-gelb.rbxmx file' }]);
  expect(asked('putCopy')[0]).not.toHaveProperty('commit');
  expect(said()).toMatch(/^„neu\/hier\/lampe-gelb\.rbxmx“ liegt jetzt im Projekt\. Benutzt wird/);
});

it('replaces a file of somebody else only after a question that names it', async () => {
  suggested = { path: LAMP, from: 'card', cardId: 'c1' };
  at = () => ({ step: 'replace', there: { size: 1_234_000, at: '2026-12-28T10:00:00' } });
  await open();
  await press('Ins Projekt übernehmen');
  expect(outcome()).toMatch(/^Vorgeschlagen, weil „Wagen einrichten“ dort einen Platzhalter hat\.Dort liegt der Platzhalter für „Wagen einrichten“\. Die Datei hat 1\.2 MB und ist vom 28\.12\.2026/);
  vi.mocked(window.confirm).mockReturnValueOnce(false);
  await press('Ersetzen');
  expect([asked('putCopy'), form() !== null]).toEqual([[], true]);
  await press('Ersetzen');
  expect(window.confirm).toHaveBeenLastCalledWith(`„${LAMP}“ ersetzen? Die bisherige Datei kannst du danach zurückholen.`);
  expect(asked('putCopy')).toMatchObject([{ replace: true }]);
  expect(asked('putCopy')[0]).not.toHaveProperty('commit');
});

it('shows both pictures before one takes the place of the other', async () => {
  view = { ...view, collection: [star()], past: [] };
  suggested = { path: STAR, from: 'free' };
  at = () => ({ step: 'replace', was: { creationId: 'star', edited: true }, there: { size: 900, at: '2026-12-28T10:00:00', type: 'image/svg+xml', bytes: new Uint8Array([1]) } });
  await open(undefined, 'Stern');
  await press('Ins Projekt übernehmen');
  expect([...form()!.querySelectorAll('.creation-compare figure')].map(figure => [figure.querySelector('img')!.getAttribute('src')!.slice(0, 14), figure.textContent])).toEqual([['blob:now', 'Jetzt'], ['data:image/svg', 'Danach']]);
  // The format can be chosen, and the ending goes along.
  const png = [...form()!.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
  expect(png.map(({ checked, nextSibling }) => [nextSibling!.textContent, checked])).toEqual([['PNG', true], ['SVG', false]]);
  await act(async () => { png[1]!.click(); });
  expect([asked('planCopy').at(-1), name().nextSibling!.textContent]).toEqual([{ projectId: 'p', action: 'planCopy', creationId: 'star', format: 'svg' }, '.svg']);
  await type('komet', name());
  await later(250);
  await act(async () => { form()!.querySelector<HTMLInputElement>('input[type="radio"]')!.click(); });
  await later(0);
  expect(asked('planCopy').at(-1)).toMatchObject({ format: 'png', path: 'assets/komet.png' });
});

it('goes along with the format of a placeholder until the person chooses one', async () => {
  view = { ...view, collection: [star()], past: [] };
  suggested = { path: STAR, format: 'svg', from: 'card', cardId: 'c1' };
  at = (_path, _creationId, format) => format === 'svg' ? { step: 'replace', there: { size: 900, at: '2026-12-28T10:00:00' } } : {};
  await open(undefined, 'Stern');
  await press('Ins Projekt übernehmen');
  const formats = () => [...form()!.querySelectorAll<HTMLInputElement>('input[type="radio"]')], chosen = () => formats().filter(({ checked }) => checked).map(({ nextSibling }) => nextSibling!.textContent);
  expect(asked('planCopy')).toEqual([{ projectId: 'p', action: 'planCopy', creationId: 'star', format: 'png', anyFormat: true }]);
  expect([chosen(), name().value, name().nextSibling!.textContent, button('Ersetzen').disabled]).toEqual([['SVG'], 'stern', '.svg', false]);
  expect(outcome()).toMatch(/^Vorgeschlagen, weil „Wagen einrichten“ dort einen Platzhalter hat\.Dort liegt der Platzhalter für „Wagen einrichten“\./);
  // From here on only what the person chooses counts.
  await act(async () => { formats()[0]!.click(); });
  expect([asked('planCopy').at(-1), chosen(), name().nextSibling!.textContent]).toEqual([{ projectId: 'p', action: 'planCopy', creationId: 'star', format: 'png' }, ['PNG'], '.png']);
  await act(async () => { formats()[1]!.click(); });
  await press('Ersetzen');
  expect(asked('putCopy')).toMatchObject([{ creationId: 'star', format: 'svg', path: STAR, replace: true }]);
});

it('says what went wrong and looks again before the next try', async () => {
  await open();
  await press('Ins Projekt übernehmen');
  refuse.putCopy = 'Im Projektordner hat sich etwas geändert. Sieh dir die Übernahme noch einmal an.';
  at = () => ({ step: 'replace', there: { size: 10, at: '2026-12-29T00:10:00' } });
  await press('Übernehmen');
  expect(node.querySelector('[role="alert"]')!.textContent).toBe('Im Projektordner hat sich etwas geändert. Sieh dir die Übernahme noch einmal an.');
  expect(asked('planCopy').at(-1)).toMatchObject({ path: LAMP });
  expect([button('Übernehmen'), button('Ersetzen').disabled, document.activeElement]).toEqual([undefined, false, button('Ersetzen')]);
  refuse.planCopy = 'So kann die Datei im Projekt nicht heißen. Wähle einen anderen Ordner oder Namen.';
  await type('con', name());
  await later(250);
  expect([outcome(), button('Ersetzen'), button('Schließen')]).toEqual(['So kann die Datei im Projekt nicht heißen. Wähle einen anderen Ordner oder Namen.', undefined, expect.anything()]);
});

it('puts an earlier version in the place of a later one, and says what that changes', async () => {
  view.copies = [copy(LAMP, 'two', { number: 2, undo: 'restore' })];
  at = () => ({ step: 'update', was: { creationId: 'two', number: 2 }, git: { branch: 'main' } });
  await open();
  expect(lines()).toEqual([[LAMP, 'Fassung 2 · Liegt so im Projekt', 'Ursprüngliche Datei zurückholen']]);
  await type('one', dialog()!.querySelector('select')!);
  await press('Fassung 1 einsetzen');
  // Only this place is meant, so there is nothing to fill in.
  expect([asked('planCopy').at(-1), form()!.querySelector('select')]).toEqual([{ projectId: 'p', action: 'planCopy', creationId: 'one', format: 'file', path: LAMP }, null]);
  expect(outcome()).toBe(`${LAMP}„Lampe“ (Fassung 1) ersetzt dort Fassung 2. Seitdem hat niemand etwas daran geändert.`);
  await press('Aktualisieren');
  expect(asked('putCopy')).toMatchObject([{ creationId: 'one', path: LAMP, commit: true }]);
  expect(window.confirm).not.toHaveBeenCalled();
  // Only the first time says what comes next.
  expect(said()).toBe(`„${LAMP}“ liegt jetzt im Projekt und ist in Git gespeichert.`);
});

it('brings back what lay there before only after a question', async () => {
  view.copies = [copy(LAMP, 'two', { number: 2, undo: 'restore' })];
  await open();
  vi.mocked(window.confirm).mockReturnValueOnce(false);
  await press('Ursprüngliche Datei zurückholen');
  expect(asked('undoCopy')).toEqual([]);
  await press('Ursprüngliche Datei zurückholen');
  expect(window.confirm).toHaveBeenLastCalledWith(`„${LAMP}“ wieder durch die ursprüngliche Datei ersetzen?`);
  expect([asked('undoCopy'), said()]).toEqual([[{ projectId: 'p', action: 'undoCopy', path: LAMP }], `Bei „${LAMP}“ liegt wieder die ursprüngliche Datei.`]);
});

it('says when Git still has the version that was taken out again, and goes on from there with the keyboard', async () => {
  view.copies = [copy(LAMP, 'two', { number: 2, undo: 'remove' })];
  stays = true;
  await open();
  button('Wieder entfernen').focus();
  await press('Wieder entfernen');
  expect(said()).toBe(`„${LAMP}“ ist nicht mehr im Projekt. In Git liegt weiter die übernommene Fassung. Agenten arbeiten damit, bis du die Änderung dort speicherst.`);
  // The line with the button is gone, so the next thing in this section comes next.
  expect([lines(), document.activeElement]).toEqual([[], node.querySelector('.creation-project')]);
});

it('gives the file of the person out where it cannot come back by itself', async () => {
  view.copies = [copy(LAMP, 'two', { number: 2, state: 'changed', keeps: true }), copy('alt/lampe.rbxmx', 'one', { number: 1, state: 'away', keeps: true })];
  await open();
  expect(lines()).toEqual([[LAMP, 'Fassung 2 · Im Projekt geändert', 'Als neue Fassung übernehmen', 'Ursprüngliche Datei speichern'], ['alt/lampe.rbxmx', 'Fassung 1 · Projektordner nicht erreichbar', 'Ursprüngliche Datei speichern']]);
  await press('Ursprüngliche Datei speichern');
  expect(saveCreation.mock.calls).toEqual([[{ projectId: 'p', original: LAMP }]]);
  expect([asked('undoCopy'), vi.mocked(window.confirm).mock.calls.length]).toEqual([[], 0]);
});

it('shows the way back to the files of a member also without the team server', async () => {
  view.copies = [copy(LAMP, 'two', { number: 2, undo: 'restore', keeps: true })];
  creations.mockImplementation(async call => {
    calls.push(call);
    if (call.action === 'read') throw new Error('Offline');
    if (call.action === 'undoCopy') view.copies = [];
    return structuredClone({ projectId: 'p', may: false, paused: false, collection: [], needs: [], rounds: [], copies: view.copies, alone: true });
  });
  await show(team);
  const alert = () => node.querySelector('[role="alert"]')?.textContent, section = () => node.querySelector('section[aria-label="Im Projekt"]');
  expect([alert(), lines(), node.querySelector('textarea')]).toEqual(['Offline', [[LAMP, 'Fassung 2 · Liegt so im Projekt', 'Ursprüngliche Datei zurückholen']], null]);
  await press('Ursprüngliche Datei zurückholen');
  expect([asked('undoCopy'), lines(), section()!.querySelector('[role="status"]')!.textContent]).toEqual([[{ ...team, action: 'undoCopy', path: LAMP }], [], `Bei „${LAMP}“ liegt wieder die ursprüngliche Datei.`]);
  // It has tried the server once more, and still says that nobody answers there.
  expect([asked('read').length, alert()]).toEqual([2, 'Offline']);
  creations.mockReset(); creations.mockImplementation(answer);
  await act(async () => { root.unmount(); }); root = createRoot(node);
  await show(team);
  expect([alert(), Boolean(node.querySelector('textarea')), asked('listCopies').length]).toEqual([undefined, true, 1]);
});

it('shows that way on the page of a team project too, with a server that is silent from the start or falls silent later', async () => {
  view.copies = [copy(LAMP, 'two', { number: 2, undo: 'restore', keeps: true })];
  let silent = true;
  const heard = <Answer,>(said: Answer) => { if (silent) throw new Error('Coordinator is unavailable.'); return said; };
  Object.assign(window.studio, { teamWorkspace: async () => heard({ member: { id: 'm' }, projects: [{ id: 'p' }] }) });
  creations.mockImplementation(async call => { if (call.action === 'read') { calls.push(call); heard(call); } return answer(call); });
  onTestFinished(() => { creations.mockImplementation(answer); });
  const again = () => act(async () => { window.dispatchEvent(new Event('focus')); }), section = () => node.querySelector('section[aria-label="Im Projekt"]'), ask = () => node.querySelector('textarea');
  await act(async () => { root.render(<CreationPage source={{ team: { workspaceId: 'w', projectId: 'p', expectedMemberId: 'm' } }} language="de" onOpenCard={vi.fn()} onOpenAgents={vi.fn()} />); });
  const mine = [[LAMP, 'Fassung 2 · Liegt so im Projekt', 'Ursprüngliche Datei zurückholen']];
  // That nobody answers is said once.
  expect([lines(), ask(), node.querySelector('[role="alert"]')]).toEqual([mine, null, null]);
  silent = false;
  await again();
  expect([section(), Boolean(ask())]).toEqual([null, true]);
  silent = true;
  await again();
  expect([lines(), section()!.closest('[hidden], [inert]')]).toEqual([mine, null]);
  await press('Ursprüngliche Datei zurückholen');
  expect([asked('undoCopy'), lines(), section()!.querySelector('[role="status"]')!.textContent]).toEqual([[{ ...team, action: 'undoCopy', path: LAMP }], [], `Bei „${LAMP}“ liegt wieder die ursprüngliche Datei.`]);
});

it('says before the yes which cards have to be checked again, and what waits without Git', async () => {
  at = () => ({ git: { branch: 'main', ready: 1 } });
  await open();
  await press('Ins Projekt übernehmen');
  const inGit = form()!.querySelector<HTMLInputElement>('.creation-in-git input')!, effect = () => document.getElementById(inGit.getAttribute('aria-describedby') ?? '')?.textContent;
  expect(effect()).toBe('Danach muss 1 Karte, die schon bereit zur Übernahme ist, noch einmal geprüft werden.');
  // Without the commit nothing changes for that card, but the next one waits.
  await act(async () => { inGit.click(); });
  expect(effect()).toBe('Bis die Datei in Git gespeichert ist, startet die nächste Karte eines Ablaufs nicht.');
  await act(async () => { inGit.click(); });
  at = () => ({ git: { branch: 'main', ready: 3 } });
  await type('lampe-hell', name());
  await later(250);
  expect(effect()).toBe('Danach müssen 3 Karten, die schon bereit zur Übernahme sind, noch einmal geprüft werden.');
  at = () => ({ git: { branch: 'main' } });
  await type('lampe', name());
  await later(250);
  expect(effect()).toBeUndefined();
});

it('offers the upload where a version was saved in Git, and only there', async () => {
  await open();
  await press('Ins Projekt übernehmen');
  await act(async () => { form()!.querySelector<HTMLInputElement>('.creation-in-git input')!.click(); });
  await press('Übernehmen');
  expect([node.querySelector('.git-upload'), gitUpload.mock.calls]).toEqual([null, []]);
  view.copies = undefined;
  await press('Ins Projekt übernehmen');
  await press('Übernehmen');
  expect(gitUpload).toHaveBeenLastCalledWith({ projectId: 'p', look: true });
  expect(node.querySelector('.creation-project .git-upload')!.textContent).toContain('Nach jedem Übernehmen von selbst zu example.invalid/bahnhof hochladen?');
  await press('Ins Projekt übernehmen');
  expect(node.querySelector('.git-upload')).toBeNull();
});

it('keeps the way back to a file of the person when something else is gone', async () => {
  view.copies = [copy(LAMP, 'two', { number: 2, state: 'gone', undo: 'restore', keeps: true }), copy('alt/lampe.rbxmx', 'one', { number: 1, state: 'away' })];
  await open();
  expect(lines()).toEqual([[LAMP, 'Fassung 2 · Nicht mehr im Projekt', 'Ursprüngliche Datei zurückholen', `„${LAMP}“ aus der Liste nehmen`], ['alt/lampe.rbxmx', 'Fassung 1 · Projektordner nicht erreichbar']]);
  // The list would forget the only copy of it.
  vi.mocked(window.confirm).mockReturnValueOnce(false);
  await press(`„${LAMP}“ aus der Liste nehmen`);
  expect(window.confirm).toHaveBeenLastCalledWith(`„${LAMP}“ aus der Liste entfernen? Die ursprüngliche Datei kannst du danach nicht mehr zurückholen.`);
  expect(asked('forgetCopy')).toEqual([]);
  // Nothing lies there, so nothing can get lost.
  await press('Ursprüngliche Datei zurückholen');
  expect([asked('undoCopy').length, vi.mocked(window.confirm).mock.calls.length]).toEqual([1, 1]);
});

it('still shows a file whose creation is gone, with the way back', async () => {
  view.copies = [copy(LAMP, 'removed', { undo: 'restore', keeps: true }), copy('src/lampe.rbxmx', 'two', { number: 2 })];
  await show();
  const left = node.querySelector('section[aria-label="Noch im Projekt"]')!;
  expect(lines()).toEqual([[LAMP, 'Nicht mehr in der Sammlung · Liegt so im Projekt', 'Ursprüngliche Datei zurückholen', `„${LAMP}“ aus der Liste nehmen`]]);
  await press('Ursprüngliche Datei zurückholen');
  expect([asked('undoCopy'), lines(), left.querySelector('[role="status"]')!.textContent]).toEqual([[{ projectId: 'p', action: 'undoCopy', path: LAMP }], [], `Bei „${LAMP}“ liegt wieder die ursprüngliche Datei.`]);
});

it('says that the others in the team wait for the upload', async () => {
  await act(async () => { root.render(<CreationStudio scope={{ projectId: 'p' }} host="w" cards={cards} />); });
  await tile(); await press('Ins Projekt übernehmen'); await press('Übernehmen');
  expect(said()).toContain('ist in Git gespeichert. Das Team bekommt sie, sobald dieser Stand hochgeladen ist.');
});

it('makes a new version of what somebody changed in the project and goes on with that one', async () => {
  view.copies = [copy(LAMP, 'two', { number: 2, state: 'changed' }), copy('alt/lampe.rbxmx', 'one', { number: 1, state: 'gone' })];
  await open();
  expect(lines()).toEqual([[LAMP, 'Fassung 2 · Im Projekt geändert', 'Als neue Fassung übernehmen'], ['alt/lampe.rbxmx', 'Fassung 1 · Nicht mehr im Projekt', '„alt/lampe.rbxmx“ aus der Liste nehmen']]);
  await press('„alt/lampe.rbxmx“ aus der Liste nehmen');
  expect([asked('forgetCopy'), lines().length]).toEqual([[{ projectId: 'p', action: 'forgetCopy', path: 'alt/lampe.rbxmx' }], 1]);
  await press('Als neue Fassung übernehmen');
  expect(asked('takeCopy')).toEqual([{ projectId: 'p', action: 'takeCopy', path: LAMP }]);
  expect(dialog()!.querySelector('select')!.selectedOptions[0]!.textContent).toBe('Fassung 3 · Lampe');
  expect(lines()).toEqual([[LAMP, 'Fassung 3 · Liegt so im Projekt']]);
});

it('looks into the project folder again when the person comes back from another program', async () => {
  view.copies = [copy(LAMP, 'two', { number: 2 })];
  await open();
  const before = asked('read').length;
  view.copies = [copy(LAMP, 'two', { number: 2, state: 'changed' })];
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  expect([asked('read').length, lines()[0]![1]]).toEqual([before + 1, 'Fassung 2 · Im Projekt geändert']);
});

it('offers it only for what may go into the project', async () => {
  const offers = async (item: Creation, more: Partial<CreationsView> = {}) => {
    view = { ...view, collection: [item], past: [], copies: undefined, ...more };
    await act(async () => { root.unmount(); }); root = createRoot(node);
    await open(undefined, item.name);
    return Boolean(button('Ins Projekt übernehmen'));
  };
  expect(await offers(lamp('two', 2))).toBe(true);
  expect(await offers(lamp('two', 2, { here: undefined }))).toBe(false);
  expect(await offers(lamp('two', 2, { waits: true }))).toBe(false);
  expect(await offers(star({ svg: undefined }))).toBe(false);
  expect(await offers({ id: 'r', kind: 'sound', name: 'Glocke', roblox: '123', cards: [], mine: true })).toBe(false);
  expect(await offers(star(), { may: false })).toBe(false);
  expect(node.querySelector('.creation-project')).toBeNull();
  // Whoever may not change anything any more still sees where it lies, and can take it out of their own folder.
  expect(await offers(lamp('two', 2), { may: false, copies: [copy(LAMP, 'two', { number: 2, undo: 'remove' })] })).toBe(false);
  expect(lines()).toEqual([[LAMP, 'Fassung 2 · Liegt so im Projekt', 'Wieder entfernen']]);
});

it('asks a member of a team for their folder first, and says who brings the file to the others', async () => {
  at = () => ({});
  refuse.planCopy = COPY_NO_FOLDER;
  await open(team);
  await press('Ins Projekt übernehmen');
  expect([outcome(), button('Übernehmen')]).toEqual([COPY_NO_FOLDER, undefined]);
  await press('Projektordner wählen');
  expect([chooseTeamAgentFolder.mock.calls, asked('planCopy').length]).toEqual([[[{ projectId: 'p', workspaceId: 'w', expectedMemberId: 'm' }]], 1]);
  chooseTeamAgentFolder.mockResolvedValueOnce({ checkoutPath: 'C:/Bahnhof' });
  await press('Projektordner wählen');
  expect(outcome()).toContain('Sie kommt nur in deinen Projektordner. Ins gemeinsame Projekt bringt sie der Agent einer Karte.');
  expect(form()!.querySelector('.creation-in-git')).toBeNull();
  await press('Übernehmen');
  expect(asked('putCopy')[0]).not.toHaveProperty('commit');
});

it('says why Git cannot have it yet', async () => {
  for (const [stop, words] of [['busy', 'Git ist im Projektordner gerade mit etwas anderem beschäftigt.'], ['no-branch', 'Im Projektordner ist kein Branch offen. Wechsle zuerst auf einen'], ['ignored', 'Git lässt diesen Ort aus. Wähle einen anderen Ordner'], ['staged', 'Für diese Datei wartet in Git schon eine Änderung. Speichere oder verwirf sie zuerst']] as const) {
    at = () => ({ git: { stop } });
    await open();
    await press('Ins Projekt übernehmen');
    expect(outcome()).toContain(words);
    expect(form()!.querySelector('.creation-in-git')).toBeNull();
    await act(async () => { root.unmount(); }); root = createRoot(node);
  }
  // It lies there already. Only the commit is missing.
  at = () => ({ step: 'same', git: { branch: 'main' } });
  await open();
  await press('Ins Projekt übernehmen');
  expect(outcome()).toContain('„Lampe“ (Fassung 2) liegt dort schon genau so.');
  await press('In Git speichern');
  expect(asked('putCopy')).toMatchObject([{ commit: true }]);
  at = () => ({ step: 'same', git: { branch: 'main', saved: true } });
  await press('Ins Projekt übernehmen');
  expect([button('In Git speichern'), button('Übernehmen')]).toEqual([undefined, undefined]);
});

it('takes a file of the person as the next version and goes on with it', async () => {
  await open();
  await press('Eigene Datei als neue Fassung');
  expect(addCreationFile).toHaveBeenLastCalledWith({ projectId: 'p', versionOf: 'two', kind: 'model' });
  expect(dialog()!.querySelector('select')!.value).toBe('two');
  addCreationFile.mockImplementationOnce(async () => { view.past = [lamp('two', 2, { mine: false }), ...view.past!]; view.collection = [lamp('three', 3)]; return { creationId: 'three' }; });
  await press('Eigene Datei als neue Fassung');
  expect([dialog()!.querySelector('select')!.value, dialog()!.querySelector('select')!.options.length]).toEqual(['three', 3]);
  // Not from an earlier version, and not for what belongs to somebody else.
  await type('one', dialog()!.querySelector('select')!);
  expect(button('Eigene Datei als neue Fassung')).toBeUndefined();
  view = { ...view, collection: [star({ mine: false })], past: [] };
  await act(async () => { root.unmount(); }); root = createRoot(node);
  await open(undefined, 'Stern');
  expect(button('Eigene Datei als neue Fassung')).toBeUndefined();
});

it('says that a file stays in the project when its creation goes', async () => {
  view.copies = [copy(LAMP, 'one', { number: 1 })];
  await open();
  await press('Aus der Sammlung entfernen');
  expect(window.confirm).toHaveBeenLastCalledWith('„Lampe“ aus der Sammlung entfernen? Damit entfernst du auch die früheren Fassungen. Was davon im Projekt liegt, bleibt dort.');
});
