// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TeamResultLook, TeamResultTest } from '../../src/shared/team-result-adoption';
import { TeamResultAdoption } from '../../src/renderer/components/TeamResultAdoption';
import { UiLanguageContext } from '../../src/renderer/ui-language';

const id = (end: number) => `00000000-0000-4000-8000-${String(end).padStart(12, '0')}`;
const target = { workspaceId: id(1), projectId: id(2), cardId: id(3), expectedMemberId: id(5), transferId: id(9) }, scope = { workspaceId: id(1), projectId: id(2), expectedMemberId: id(5) };
const commit = (letter: string) => letter.repeat(40);
const look = (change: Partial<TeamResultLook> = {}): TeamResultLook => ({ scope: 'base', ignoreWhitespace: false, from: commit('a'), head: { commit: commit('b'), subject: 'work', at: '2026-12-24T10:00:00Z' }, fingerprint: 'f',
  files: [{ path: 'src/page.ts', lines: [{ kind: 'added', text: 'export const page = true;', oldLine: null, newLine: 1 }], status: 'added', added: 1, removed: 0, binary: false, hidden: 0 }],
  token: 'one', adopted: false, branch: 'main', joined: false, conflicts: [], blocker: null, test: { script: 'test', changed: null, state: 'open', output: '' }, ...change });
const tested = (state: TeamResultTest['state'], output = ''): TeamResultTest => ({ script: 'test', changed: null, state, output });
const failure = (text: string) => new Error(`Error invoking remote method 'x': Error: ${text}`);

let host: HTMLElement, root: Root, studio: Record<string, ReturnType<typeof vi.fn>>;
beforeEach(() => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  studio = { openTeamResult: vi.fn(async () => look()), expandTeamResult: vi.fn(), picturesOfTeamResult: vi.fn(async () => []), teamResults: vi.fn(async () => []), testTeamResult: vi.fn(async () => tested('passed')), stopTeamResultTest: vi.fn(async () => undefined), setTeamResultTestScript: vi.fn(async () => undefined),
    adoptTeamResult: vi.fn(async () => ({ branch: 'main', commit: commit('c'), told: true })), declineTeamResult: vi.fn(async () => undefined), chooseTeamAgentFolder: vi.fn(async () => ({})),
    teamAgentSetup: vi.fn(async () => ({ kind: 'commit', canManage: true, commit: commit('a'), revision: 1, checkoutPath: '/project', localCommit: commit('c'), ready: true })),
    shareTeamProjectState: vi.fn(async () => ({ kind: 'commit', canManage: true, commit: commit('c'), revision: 2, checkoutPath: '/project', localCommit: commit('c'), ready: true })) };
  Object.defineProperty(window, 'studio', { configurable: true, value: studio });
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

const decided = vi.fn();
const show = (props: Partial<Parameters<typeof TeamResultAdoption>[0]> = {}) => act(async () => root.render(<UiLanguageContext value="de">
  <TeamResultAdoption target={target} name="Nino" declined={false} active offline={false} onDecided={decided} {...props} /></UiLanguageContext>));
const handedOver = (change: Record<string, unknown>) => { studio.teamResults = vi.fn(async () => [{ manifest: { transferId: id(8) }, daysLeft: 3 }, { manifest: { transferId: target.transferId }, decision: 'declined', ...change }]); };
const button = (text: string) => [...host.querySelectorAll('button')].find(item => item.textContent === text);
/** A question may only be answered once somebody could read it. */
const press = async (text: string) => { await vi.waitFor(() => expect(button(text)?.disabled).toBe(false)); await act(async () => button(text)!.click()); };
const said = () => host.querySelector('.adoption-bar > p')?.textContent;

it('fetches nothing before somebody looks, then brings the result into the project with two clicks', async () => {
  await show({ active: false });
  for (const call of Object.values(studio)) expect(call).not.toHaveBeenCalled();
  await show();
  expect(host.textContent).toContain('src/page.ts');
  expect(said()).toBe('Noch nicht im ProjektVorher läuft der Test „npm run test“. Er führt Code von Nino auf diesem Gerät aus.');
  expect(host.textContent).not.toMatch(/Worktree|Basis|Paket|Host|Checkout/);
  await press('Übernehmen');
  expect(studio.testTeamResult).toHaveBeenCalledExactlyOnceWith({ ...target, token: 'one' });
  expect(studio.adoptTeamResult).not.toHaveBeenCalled();
  expect(said()).toContain('Alles geprüft? Dann kommt es jetzt ins Projekt.');
  expect(said()).toContain('„npm run test“ ist bestanden.');
  await press('Geprüft, jetzt übernehmen');
  expect(studio.adoptTeamResult).toHaveBeenCalledExactlyOnceWith({ ...target, token: 'one', confirm: true });
  expect(said()).toContain('Ins Projekt übernommen'); expect(said()).toContain('Nino sieht das jetzt an der Karte.');
  expect(decided).toHaveBeenCalled();
});

const uploadView = { repositoryId: 'r1', on: false, target: { place: 'here', address: 'github.com/mara/shop', branch: 'main' }, open: false, busy: false, problem: null, own: 0, waiting: true, lastSuccessAt: null, nextAt: null };
it('offers to upload by itself once the result is in the project, for exactly this project and member', async () => {
  studio.gitUpload = vi.fn(async () => uploadView); studio.onGitUpload = vi.fn(() => () => undefined);
  await show();
  expect(studio.gitUpload).not.toHaveBeenCalled();
  await press('Übernehmen'); await press('Geprüft, jetzt übernehmen');
  await vi.waitFor(() => expect(host.textContent).toContain('Nach jedem Übernehmen von selbst zu github.com/mara/shop hochladen?'));
  expect(studio.gitUpload).toHaveBeenCalledExactlyOnceWith({ workspaceId: id(1), projectId: id(2), memberId: id(5), look: true });
  // The question before sharing does not hide what happens to the upload.
  await press('Für alle freigeben');
  expect(host.textContent).toContain('github.com/mara/shop');
});

it('no longer says that the state is missing online once it has arrived there, and still shares only with a click', async () => {
  let upload = { ...uploadView, on: true, problem: 'offline' as string | null }, tell: (repositoryId: string) => void = () => undefined;
  studio.gitUpload = vi.fn(async () => upload); studio.onGitUpload = vi.fn((callback: typeof tell) => { tell = callback; return () => undefined; });
  const setup = { kind: 'commit', canManage: true, commit: commit('a'), revision: 1, checkoutPath: '/project', localCommit: commit('c'), ready: true };
  studio.teamAgentSetup = vi.fn(async (input: { upload?: boolean }) => ({ ...setup, ...input.upload && { uploaded: upload.problem === null } }));
  await show(); await press('Übernehmen'); await press('Geprüft, jetzt übernehmen'); await press('Für alle freigeben');
  await vi.waitFor(() => expect(said()).toContain('Dieser Stand ist noch nicht hochgeladen.'));
  upload = { ...upload, problem: null, waiting: false, lastSuccessAt: '2026-12-25T10:00:00.000Z' as never };
  await act(async () => tell('r1'));
  expect(host.querySelector('.git-upload')!.textContent).toBe('Hochgeladen zu github.com/mara/shop.');
  expect(said()).not.toContain('noch nicht hochgeladen');
  expect(studio.shareTeamProjectState).not.toHaveBeenCalled();
  await press('Für alle freigeben');
  expect(studio.shareTeamProjectState).toHaveBeenCalledOnce();
});

const takeBack = { ...look(), way: 'back', branch: 'main', stop: null, earlier: false, test: null, untested: false, studio: false };
it('takes an adopted result out of the project again and says who knows about it', async () => {
  const onTakenBack = vi.fn();
  studio.lookAtTakeBack = vi.fn(async () => takeBack); studio.takeBack = vi.fn(async () => ({ way: 'back', branch: 'main', commit: commit('d'), column: 'Prüfen', told: true }));
  studio.openTeamResult = vi.fn(async () => look({ adopted: true }));
  await show({ onTakenBack });
  await press('Zurücknehmen');
  expect(said()).toContain('Aus dem Projekt zurücknehmen?');
  await press('Zurücknehmen');
  expect(studio.takeBack).toHaveBeenCalledExactlyOnceWith({ ...target, token: 'one', confirm: true });
  expect(said()).toBe('Nicht mehr im ProjektNino sieht das jetzt an der Karte. Die Karte steht wieder unter „Prüfen“. Neue Läufe starten noch vom alten Stand.');
  expect(onTakenBack).toHaveBeenCalledOnce();
  expect(host.querySelector('.review-diff')).toBeNull();
  // The others get it the way they get everything.
  await press('Für alle freigeben'); await press('Ja, für alle freigeben');
  expect(studio.shareTeamProjectState).toHaveBeenCalledOnce();
  expect(said()).toContain('Nicht mehr im Projekt'); expect(said()).toContain('Neue Läufe starten jetzt von diesem Stand.');
  studio.openTeamResult.mockResolvedValue(look());
  await press('Doch wieder übernehmen');
  await vi.waitFor(() => expect(said()).toContain('Noch nicht im Projekt'));
  await press('Übernehmen');
  expect(studio.testTeamResult).toHaveBeenCalledOnce();
});

it('says so when the colleague cannot hear that it is out again', async () => {
  studio.lookAtTakeBack = vi.fn(async () => takeBack); studio.takeBack = vi.fn(async () => ({ way: 'back', branch: 'main', commit: commit('d'), told: false }));
  studio.openTeamResult = vi.fn(async () => look({ adopted: true }));
  await show(); await press('Zurücknehmen'); await press('Zurücknehmen');
  expect(said()).toContain('Nino sieht an der Karte weiter „übernommen“. Sag am besten kurz Bescheid.');
});

it('leaves an adopted result alone after stepping back', async () => {
  studio.lookAtTakeBack = vi.fn(async () => takeBack); studio.takeBack = vi.fn();
  studio.openTeamResult = vi.fn(async () => look({ adopted: true }));
  await show(); await press('Zurücknehmen'); await press('Abbrechen');
  await vi.waitFor(() => expect(said()).toContain('Ins Projekt übernommen'));
  expect(studio.takeBack).not.toHaveBeenCalled();
});

it('offers no upload for a result that was adopted long ago', async () => {
  studio.gitUpload = vi.fn(async () => uploadView); studio.onGitUpload = vi.fn(() => () => undefined);
  studio.openTeamResult = vi.fn(async () => look({ adopted: true }));
  await show();
  await vi.waitFor(() => expect(said()).toContain('Ins Projekt übernommen'));
  expect(host.textContent).not.toContain('hochladen');
});

it('says how long a declined result can still be adopted', async () => {
  handedOver({ daysLeft: 12 }); await show({ declined: true });
  expect(studio.teamResults).toHaveBeenCalledExactlyOnceWith(scope);
  expect(said()).toBe('Nicht übernommen. Nino sieht das an der Karte.Du kannst es noch 12 Tage übernehmen, dann löscht der Teamserver es.');
  await act(async () => root.unmount()); root = createRoot(host);
  handedOver({ daysLeft: 1 }); await show({ declined: true });
  expect(said()).toContain('noch 1 Tag übernehmen');
});

it('offers nothing any more once the server deleted a declined result', async () => {
  handedOver({ missing: true, removed: true }); await show({ declined: true });
  expect(said()).toBe('Nicht übernommen. Nino sieht das an der Karte.Dieses Ergebnis liegt nicht mehr auf dem Teamserver.');
  expect(button('Doch übernehmen')).toBeUndefined();
});

it('names no time while nobody knows one', async () => {
  handedOver({}); await show({ declined: true });
  expect(said()).toBe('Nicht übernommen. Nino sieht das an der Karte.'); expect(button('Doch übernehmen')).toBeDefined();
  await act(async () => root.unmount()); root = createRoot(host);
  studio.teamResults = vi.fn(async () => { throw failure('offline'); }); await show({ declined: true });
  expect(said()).toBe('Nicht übernommen. Nino sieht das an der Karte.'); expect(button('Doch übernehmen')).toBeDefined();
});

it('asks before everybody starts from the new state, because a member without it could not start an agent any more', async () => {
  studio.openTeamResult!.mockResolvedValue(look({ adopted: true, test: null }));
  await show();
  expect(said()).toContain('Neue Läufe starten noch vom alten Stand.');
  await press('Für alle freigeben');
  expect(said()).toBe('Haben alle im Team diesen Stand schon, zum Beispiel über GitHub?Wer ihn nicht im eigenen Ordner hat, kann danach keinen Agenten mehr starten.');
  expect(button('Ja, für alle freigeben')?.disabled).toBe(true);
  await press('Abbrechen');
  expect(studio.shareTeamProjectState).not.toHaveBeenCalled();
  expect(said()).toContain('Neue Läufe starten noch vom alten Stand.');
  await press('Für alle freigeben'); await press('Ja, für alle freigeben');
  expect(studio.shareTeamProjectState).toHaveBeenCalledExactlyOnceWith({ ...scope, commit: commit('c') });
  expect(said()).toContain('Neue Läufe starten jetzt von diesem Stand.'); expect(button('Für alle freigeben')).toBeUndefined();
});

it('shares without a question what the others can fetch, and asks to upload it first otherwise', async () => {
  const state = (uploaded: boolean) => ({ kind: 'commit', canManage: true, commit: commit('a'), revision: 1, checkoutPath: '/project', localCommit: commit('c'), ready: true, uploaded });
  studio.openTeamResult!.mockResolvedValue(look({ adopted: true, test: null }));
  studio.teamAgentSetup!.mockResolvedValue(state(false));
  await show(); await press('Für alle freigeben');
  expect(studio.teamAgentSetup).toHaveBeenLastCalledWith({ ...scope, upload: true });
  const question = 'Dieser Stand ist noch nicht hochgeladen.Lade ihn zuerst hoch, zum Beispiel mit „Push origin“ in GitHub Desktop. Sonst kann dein Team danach keinen Agenten mehr starten.';
  expect(said()).toBe(question);
  // Saying so is not enough.
  await press('Hochgeladen, jetzt freigeben');
  expect(studio.shareTeamProjectState).not.toHaveBeenCalled(); expect(said()).toBe(question);
  expect(host.querySelector('.inline-error')?.textContent).toBe('Branchloom sieht den hochgeladenen Stand noch nicht. Hast du ihn aus diesem Projektordner hochgeladen?');
  studio.teamAgentSetup!.mockResolvedValue(state(true));
  await press('Hochgeladen, jetzt freigeben');
  expect(studio.shareTeamProjectState).toHaveBeenCalledExactlyOnceWith({ ...scope, commit: commit('c') });
  expect(said()).toContain('Neue Läufe starten jetzt von diesem Stand.');
  await act(async () => root.unmount()); root = createRoot(host);
  await show(); await press('Für alle freigeben');
  expect(studio.shareTeamProjectState).toHaveBeenCalledTimes(2); expect(said()).toContain('Neue Läufe starten jetzt von diesem Stand.');
});

it('never says that an uploaded state is missing while it is being shared', async () => {
  let finish!: () => void;
  studio.openTeamResult!.mockResolvedValue(look({ adopted: true, test: null }));
  studio.teamAgentSetup!.mockResolvedValue({ kind: 'commit', canManage: true, commit: commit('a'), revision: 1, checkoutPath: '/project', localCommit: commit('c'), ready: true, uploaded: true });
  studio.shareTeamProjectState!.mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve; }));
  await show(); await press('Für alle freigeben');
  expect(studio.shareTeamProjectState).toHaveBeenCalledOnce();
  expect(said()).not.toContain('noch nicht hochgeladen'); expect(button('Für alle freigeben')?.disabled).toBe(true);
  await act(async () => finish());
  expect(said()).toContain('Neue Läufe starten jetzt von diesem Stand.');
});

it('leaves the last word about sharing to the person', async () => {
  studio.openTeamResult!.mockResolvedValue(look({ adopted: true, test: null }));
  studio.teamAgentSetup!.mockResolvedValue({ kind: 'commit', canManage: true, commit: commit('a'), revision: 1, checkoutPath: '/project', localCommit: commit('c'), ready: true, uploaded: false });
  await show(); await press('Für alle freigeben'); await press('Abbrechen');
  expect(studio.shareTeamProjectState).not.toHaveBeenCalled();
  await press('Für alle freigeben'); await press('Trotzdem freigeben');
  expect(studio.shareTeamProjectState).toHaveBeenCalledExactlyOnceWith({ ...scope, commit: commit('c') });
});

it('keeps the question open when the new state could not be shared', async () => {
  studio.openTeamResult!.mockResolvedValue(look({ adopted: true, test: null }));
  studio.shareTeamProjectState!.mockRejectedValueOnce(failure('Der Teamserver ist nicht erreichbar.'));
  await show(); await press('Für alle freigeben'); await press('Ja, für alle freigeben');
  expect(host.querySelector('.inline-error')?.textContent).toBe('Der Teamserver ist nicht erreichbar.');
  await press('Ja, für alle freigeben');
  expect(said()).toContain('Neue Läufe starten jetzt von diesem Stand.');
});

it('says where the card stands now', async () => {
  studio.adoptTeamResult!.mockResolvedValue({ branch: 'main', commit: commit('c'), told: true, column: 'Done' });
  await show(); await press('Übernehmen'); await press('Geprüft, jetzt übernehmen');
  expect(said()).toContain('Die Karte steht jetzt unter „Done“.');
});

it('warns without a test and still needs both clicks', async () => {
  studio.openTeamResult!.mockResolvedValue(look({ test: null }));
  await show(); await press('Übernehmen');
  expect(host.querySelector('[data-warning]')?.textContent).toBe('Dieses Projekt hat keinen Test. Niemand hat geprüft, ob danach noch alles läuft.');
  await press('Geprüft, jetzt übernehmen');
  expect(studio.adoptTeamResult).toHaveBeenCalledExactlyOnceWith({ ...target, token: 'one', confirm: true, untested: true });
});

it('takes the name of another script while the project seems to have no test', async () => {
  studio.openTeamResult!.mockResolvedValue(look({ test: null }));
  await show(); await press('Übernehmen');
  expect(host.querySelector('.adoption-script input')).toBeNull();
  await press('Abbrechen');
  studio.openTeamResult!.mockResolvedValue(look({ test: null, others: true }));
  await show({ target: { ...target } }); await press('Übernehmen');
  const input = host.querySelector<HTMLInputElement>('.adoption-script input')!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'check'); input.dispatchEvent(new Event('input', { bubbles: true })); });
  studio.openTeamResult!.mockResolvedValue(look({ test: { ...tested('open'), script: 'check' } }));
  await act(async () => host.querySelector<HTMLFormElement>('.adoption-script')!.requestSubmit());
  expect(studio.setTeamResultTestScript).toHaveBeenCalledExactlyOnceWith({ target, script: 'check' }); expect(studio.adoptTeamResult).not.toHaveBeenCalled();
});

it('holds the result back while its test fails, and takes another script', async () => {
  studio.testTeamResult!.mockResolvedValueOnce(tested('failed', 'page is broken'));
  await show(); await press('Übernehmen');
  expect(said()).toBe('Der Test ist nicht bestanden. Übernommen wurde nichts.');
  expect(host.textContent).toContain('page is broken'); expect(button('Geprüft, jetzt übernehmen')).toBeUndefined();
  const input = host.querySelector<HTMLInputElement>('.adoption-script input')!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'check'); input.dispatchEvent(new Event('input', { bubbles: true })); });
  studio.openTeamResult!.mockResolvedValue(look({ test: { ...tested('open'), script: 'check' } }));
  await act(async () => host.querySelector<HTMLFormElement>('.adoption-script')!.requestSubmit());
  expect(studio.setTeamResultTestScript).toHaveBeenCalledExactlyOnceWith({ target, script: 'check' });
  expect(studio.testTeamResult).toHaveBeenCalledTimes(2); expect(button('Geprüft, jetzt übernehmen')).toBeDefined();
});

it('shows what a changed test would start', async () => {
  studio.openTeamResult!.mockResolvedValue(look({ test: { ...tested('open'), changed: 'node other.js' } }));
  await show();
  expect(host.textContent).toContain('Dieses Ergebnis ändert den Test selbst. Er startet dann:'); expect(host.querySelector('.adoption-more code, .adoption-more pre')?.textContent).toBe('node other.js');
});

it('names conflicts and what is in the way, and offers nothing that would fail', async () => {
  studio.openTeamResult!.mockResolvedValue(look({ conflicts: ['src/page.ts'], joined: true, test: null }));
  await show();
  expect(said()).toContain('Dieses Ergebnis und dein Projekt ändern dieselben Stellen.');
  expect(host.querySelector('.adoption-more')?.textContent).toContain('src/page.ts'); expect(button('Übernehmen')).toBeUndefined();
  studio.openTeamResult!.mockResolvedValue(look({ branch: 'release', conflicts: ['src/page.ts'], joined: true, test: null }));
  await press('Erneut prüfen');
  expect(said()).toContain('Dieses Ergebnis und release ändern dieselben Stellen.');
  studio.openTeamResult!.mockResolvedValue(look({ blocker: { reason: 'Das Ergebnis würde eigene Änderungen im Projektordner überschreiben.', files: ['notes.txt'] } }));
  await press('Erneut prüfen');
  expect(said()).toContain('Diese Dateien sind im Projektordner schon anders. Das Ergebnis würde sie überschreiben.'); expect(host.querySelector('.adoption-more')?.textContent).toContain('notes.txt');
  expect(button('Übernehmen')).toBeUndefined();
});

it('waits for an agent in the project folder and says so in every language', async () => {
  const there = 'Im Projektordner arbeitet gerade ein Agent. Danach geht es.', busy = look({ blocker: { reason: there, files: [] } });
  studio.openTeamResult!.mockResolvedValue(busy);
  await show();
  expect(said()).toBe(there); expect(button('Übernehmen')).toBeUndefined();
  studio.openTeamResult!.mockResolvedValue(look({ test: null }));
  await press('Erneut prüfen');
  // It began while the question was open.
  studio.adoptTeamResult!.mockRejectedValueOnce(failure(there));
  await press('Übernehmen'); await press('Geprüft, jetzt übernehmen');
  expect(host.querySelector('.inline-error')?.textContent).toBe(there);
  await press('Geprüft, jetzt übernehmen');
  expect(said()).toContain('Ins Projekt übernommen'); expect(host.querySelector('.inline-error')).toBeNull();

  studio.openTeamResult!.mockResolvedValue(busy);
  for (const [language, text] of [['en', 'An agent is working in the project folder right now.'], ['fr', 'Un agent travaille en ce moment dans le dossier du projet.'], ['zh-CN', '智能体正在项目文件夹中工作'], ['ru', 'В папке проекта сейчас работает агент.']] as const) {
    act(() => root.unmount()); root = createRoot(host);
    await act(async () => root.render(<UiLanguageContext value={language}><TeamResultAdoption target={target} name="Nino" declined={false} active offline={false} onDecided={decided} /></UiLanguageContext>));
    expect(said()).toContain(text);
  }
});

it('says that open files in the project stay, and that the test did not see them', async () => {
  studio.openTeamResult!.mockResolvedValue(look({ openFiles: true, test: tested('passed') }));
  await show(); await press('Übernehmen');
  expect(said()).toContain('Der Test lief ohne deine eigenen Änderungen im Projektordner. Sie bleiben, wie sie sind.');
  studio.openTeamResult!.mockResolvedValue(look({ openFiles: true, test: null, token: 'two' }));
  act(() => root.unmount()); root = createRoot(host);
  await show(); await press('Übernehmen');
  expect(said()).toContain('Deine eigenen Änderungen im Projektordner bleiben, wie sie sind.');
  studio.openTeamResult!.mockResolvedValue(look({ openFiles: true, test: tested('failed'), token: 'three' }));
  act(() => root.unmount()); root = createRoot(host); await show();
  expect(said()).toContain('Der Test lief ohne deine eigenen Änderungen im Projektordner.'); expect(said()).not.toContain('Sie bleiben');
});

it('looks again when something changed in between', async () => {
  studio.adoptTeamResult!.mockRejectedValueOnce(failure('The result or the project changed since it was shown.'));
  await show(); await press('Übernehmen');
  studio.openTeamResult!.mockResolvedValue(look({ token: 'two', fingerprint: 'g', joined: true }));
  await press('Geprüft, jetzt übernehmen');
  expect(said()).toContain('Seit du die Änderung geöffnet hast, kam etwas dazu.');
  await press('Angesehen, weiter');
  expect(studio.testTeamResult).toHaveBeenLastCalledWith({ ...target, token: 'two' });
  expect(said()).toContain('Im Projekt kam seitdem Neues dazu.');
});

it('declines with one click and can still adopt later', async () => {
  await show(); await press('Nicht übernehmen');
  expect(studio.declineTeamResult).toHaveBeenCalledExactlyOnceWith(target);
  expect(said()).toBe('Nicht übernommen. Nino sieht das an der Karte.');
  await press('Doch übernehmen');
  expect(said()).toContain('Noch nicht im Projekt');
});

it('asks for the project folder when this device has none', async () => {
  studio.openTeamResult!.mockRejectedValueOnce(failure('Choose the project folder on this device first.'));
  await show();
  expect(said()).toBe('Wähle zuerst den Ordner, in dem dein Projekt liegt.');
  await press('Projektordner wählen');
  expect(studio.chooseTeamAgentFolder).toHaveBeenCalledExactlyOnceWith(scope); expect(host.textContent).toContain('src/page.ts');
});

it('says in simple words why a result cannot be read', async () => {
  studio.openTeamResult!.mockRejectedValue(failure('The team server no longer has this result.'));
  await show();
  expect(host.textContent).toContain('Dieses Ergebnis liegt nicht mehr auf dem Teamserver.'); expect(button('Übernehmen')).toBeUndefined();
  await show({ offline: true });
  expect(button('Erneut prüfen')).toBeDefined();
});

describe('files without lines', () => {
  const file = (path: string, status: 'added' | 'modified' | 'deleted', size: { before: number | null; after: number | null }) =>
    ({ path, status, lines: [], added: 0, removed: 0, binary: true, hidden: 0, size });
  const files = [file('bell.ogg', 'added', { before: null, after: 2_516_582 }), file('gone.png', 'deleted', { before: 900, after: null }), file('train.png', 'modified', { before: 12_288, after: 41_984 })];
  const picture = (value: number) => ({ type: 'image/png', bytes: new Uint8Array([value]) });
  const facts = (path: string) => {
    const shown = [...host.querySelectorAll('.review-diff-file')].find(item => item.getAttribute('data-path') === path)!.querySelector('.review-diff-facts')!.cloneNode(true) as HTMLElement;
    for (const hidden of shown.querySelectorAll('.sr-only')) hidden.remove();
    return shown.textContent;
  };
  let made: Blob[], gone: string[];
  beforeEach(() => {
    made = []; gone = [];
    Object.assign(URL, { createObjectURL: (blob: Blob) => { made.push(blob); return `blob:${made.length}`; }, revokeObjectURL: (url: string) => { gone.push(url); } });
  });

  it('shows name and size before the adoption, and pictures before and after', async () => {
    const shown = look({ files });
    studio.openTeamResult!.mockResolvedValue(shown);
    studio.picturesOfTeamResult!.mockResolvedValue([{ path: 'gone.png', before: picture(1), after: null }, { path: 'train.png', before: picture(2), after: picture(3) }]);
    await show();
    expect(facts('bell.ogg')).toBe('Neu2,4 MB'); expect(facts('gone.png')).toBe('Gelöscht900 B'); expect(facts('train.png')).toBe('Geändert12 KB → 41 KB');
    expect(studio.picturesOfTeamResult).toHaveBeenCalledExactlyOnceWith({ ...target, scope: 'base', ignoreWhitespace: false, fingerprint: shown.fingerprint, paths: ['gone.png', 'train.png'] });
    expect([...host.querySelectorAll('img')].map(image => [image.getAttribute('src'), image.alt])).toEqual([['blob:1', 'gone.png'], ['blob:2', 'train.png, vorher'], ['blob:3', 'train.png, nachher']]);
    expect(made.map(blob => blob.type)).toEqual(['image/png', 'image/png', 'image/png']);
    expect(host.textContent).toContain('Binärdatei. Ein Textvergleich ist nicht möglich.');
    await show({ target: { ...target } });
    expect(gone).toEqual(['blob:1', 'blob:2', 'blob:3']);
  });

  it('says so when a picture cannot be shown', async () => {
    studio.openTeamResult!.mockResolvedValue(look({ files: [files[2]!] }));
    studio.picturesOfTeamResult!.mockRejectedValue(new Error('no'));
    await show();
    expect(host.querySelector('img')).toBeNull(); expect(host.querySelector('.review-diff-empty')?.textContent).toBe('Dieses Bild lässt sich hier nicht zeigen.');
    expect(button('Übernehmen')).toBeDefined();
  });
});
