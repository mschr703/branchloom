// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CardFeedback } from '../../src/renderer/components/CardFeedback';
import { FeedbackRound, FeedbackRoundEntry } from '../../src/renderer/components/FeedbackRound';
import type { FeedbackColumn } from '../../src/renderer/components/FeedbackReview';
import type { LanguagePreference } from '../../src/renderer/language';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { RoleScope } from '../../src/shared/custom-roles';
import type { FeedbackCall, FeedbackCardsInput, FeedbackCardsResult, FeedbackPlan, FeedbackRound as Round, FeedbackView } from '../../src/shared/feedback-round';
import type { SpeechSetup } from '../../src/shared/speech-models';
import { setup as models } from './fake-microphone';

const plan = (changes: Partial<FeedbackPlan> = {}): FeedbackPlan => ({ by: 'claude', planned: [], aside: [], open: [], openPictures: [], withheld: [],
  drafts: [{ key: 'C1', title: 'Theke größer machen', description: 'Sie soll größer sein.', pieces: [1], pictures: ['p1'] }, { key: 'C2', title: 'Knopf grün machen', description: '', pieces: [2], pictures: [] }], ...changes });
const round = (changes: Partial<Round> = {}): Round => ({ id: 'r1', projectId: 'game', workspaceId: null, startedAt: '2026-12-25T01:00:00.000Z', state: 'ended', interrupted: false, spokenMs: 84_000, since: null, waiting: 0, asking: false,
  pieces: [{ id: 1, at: 0, until: 2_000, text: 'Die Theke soll größer sein.' }, { id: 2, at: 5_000, until: 7_000, text: 'Der Knopf sollte grün sein.' }, { id: 3, at: 65_000, until: 66_000, text: 'Ich hole mir einen Kaffee.' }],
  pictures: [{ id: 'p1', at: 1_000, width: 1600, height: 900, marked: true }], plan: plan(), ...changes });
const readers = [{ id: 'claude', name: 'Claude', kind: 'claude' as const, model: null }, { id: 'codex', name: 'Codex', kind: 'codex' as const, model: null }];
const columns: FeedbackColumn[] = [{ id: 'run', name: 'Agent arbeitet', starts: true }, { id: 'todo', name: 'To Do', starts: false }, { id: 'later', name: 'Später', starts: false }];
const own: RoleScope = { projectId: 'game' }, shared: RoleScope = { projectId: 'game', team: { workspaceId: 'team', expectedMemberId: 'me' } };

let view: FeedbackView, tell: () => void, host: HTMLDivElement, root: ReturnType<typeof createRoot>, restore: Array<() => void>;
const feedbackRound = vi.fn(async (_: FeedbackCall): Promise<FeedbackView> => view), createFeedbackCards = vi.fn(async (_: FeedbackCardsInput): Promise<FeedbackCardsResult> => ({ cards: [{ key: 'C1', cardId: 'k1', title: '' }] }));
const speechSetup = vi.fn(), teamBoard = vi.fn(), teamWorkspace = vi.fn(), cardFeedback = vi.fn(), removeCardFeedbackPicture = vi.fn(), feedbackPicture = vi.fn();
let tellImports: () => void;
let tellSpeech: (setup: SpeechSetup) => void;
const loadSpeechModel = vi.fn(async () => undefined);
const onCreated = vi.fn(), onOpenCard = vi.fn(), onVoiceSettings = vi.fn(), confirm = vi.fn(() => true);
function Shown({ scope }: { scope: RoleScope }) {
  const [open, setOpen] = useState(false);
  return <><FeedbackRoundEntry disabled={false} onOpen={() => setOpen(true)} /><FeedbackRound scope={scope} columns={scope.team ? undefined : columns} disabled={false} open={open} onOpen={setOpen} {...{ onOpenCard, onVoiceSettings, onCreated }} /></>;
}
const show = (scope: RoleScope = own, language: LanguagePreference = 'de') => act(async () => root.render(<UiLanguageContext.Provider value={language}><Shown scope={scope} /></UiLanguageContext.Provider>));
const changed = async (next: FeedbackView) => { view = next; await act(async () => tell()); };
const dialog = () => host.querySelector<HTMLDialogElement>('dialog.feedback-round');
const find = <T extends HTMLElement>(label: string, all = 'button, input, select, textarea') => [...host.querySelectorAll<T>(all)].find(item => (item.getAttribute('aria-label') ?? item.textContent) === label)!;
const click = (label: string) => act(async () => find(label).click());
const open = () => act(async () => host.querySelector<HTMLButtonElement>('.feedback-round-button')!.click());
const type = (field: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, value);
  field.dispatchEvent(new Event(field instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
});
const titles = () => [...host.querySelectorAll<HTMLInputElement>('.feedback-drafts input:not([type])')].map(field => field.value);

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); vi.clearAllMocks(); localStorage.clear();
  view = { round: null, elsewhere: null, readers, readerId: 'claude' };
  speechSetup.mockResolvedValue(models(['whisper-base'])); feedbackPicture.mockResolvedValue(new Uint8Array([1])); confirm.mockReturnValue(true);
  teamWorkspace.mockResolvedValue({ member: { role: 'owner' }, projects: [{ id: 'game', canAcceptPlan: true, canStartAgent: true, archived: false }] });
  teamBoard.mockResolvedValue({ queueState: null, columns: [{ id: 'a', name: 'Agent', startsAgent: true }, { id: 'b', name: 'To Do', startsAgent: false }] });
  vi.stubGlobal('studio', { feedbackRound, createFeedbackCards, speechSetup, teamBoard, teamWorkspace, cardFeedback, removeCardFeedbackPicture, feedbackPicture,
    loadSpeechModel, onStudioImportsChanged: (notify: () => void) => { tellImports = notify; return () => undefined; }, onSpeechSetup: (notify: typeof tellSpeech) => { tellSpeech = notify; return () => undefined; }, onFeedbackRound: (act: () => void) => { tell = act; return () => undefined; } });
  vi.stubGlobal('confirm', confirm);
  Object.assign(URL, { createObjectURL: () => 'blob:picture', revokeObjectURL: () => undefined });
  restore = (['showModal', 'close'] as const).map(method => {
    const saved = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, method);
    Object.defineProperty(HTMLDialogElement.prototype, method, { configurable: true, value() { this.open = method === 'showModal'; } });
    return () => saved ? Object.defineProperty(HTMLDialogElement.prototype, method, saved) : Reflect.deleteProperty(HTMLDialogElement.prototype, method);
  });
  host = document.body.appendChild(document.createElement('div')); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); restore.forEach(run => run()); vi.unstubAllGlobals(); Reflect.deleteProperty(URL, 'createObjectURL'); Reflect.deleteProperty(URL, 'revokeObjectURL'); });

describe('starting a feedback round', () => {
  it('starts with the key, the voice settings and the agent the person sees', async () => {
    await show(); await open();
    expect(dialog()!.textContent).toContain('Bilder entstehen nur mit F4 oder dem Fotoknopf.');
    await type(host.querySelector('select')!, 'codex'); await click('Runde starten');
    expect(feedbackRound).toHaveBeenLastCalledWith(expect.objectContaining({ projectId: 'game', action: 'start', readerId: 'codex', keys: ['F4'], language: 'de', voice: expect.objectContaining({ microphone: '', language: 'de' }) }));
    expect(dialog()).toBeNull();
  });

  it('sends nothing to an agent when nobody is chosen', async () => {
    await show(); await open();
    await type(host.querySelector('select')!, '');
    expect(dialog()!.textContent).toContain('Text und Bilder bleiben auf diesem Computer.');
    await click('Runde starten');
    expect(feedbackRound).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'start', readerId: null }));
  });

  it('leads to the speech models when there is none', async () => {
    speechSetup.mockResolvedValue(models([]));
    await show(); await open();
    expect(find('Runde starten')).toBeUndefined();
    expect(loadSpeechModel).not.toHaveBeenCalled();
    expect(find('Laden: Leicht')).toBeTruthy();
    await click('Alle Sprachmodelle');
    expect(onVoiceSettings).toHaveBeenCalledOnce(); expect(dialog()).toBeNull();
  });

  it('offers the interrupted model and enables recording only after verification and unpacking', async () => {
    const setup = models([]), balanced = setup.models[1]!;
    Object.assign(balanced, { status: 'paused', done: 488_140_948, total: 488_140_948 });
    speechSetup.mockResolvedValue(setup);
    await show(); await open();
    await click('Prüfen und einrichten: Ausgewogen');
    expect(loadSpeechModel).toHaveBeenCalledWith('parakeet-v3');
    for (const status of ['checking', 'unpacking'] as const) {
      balanced.status = status;
      await act(async () => tellSpeech({ ...setup }));
      expect(find('Runde starten')).toBeUndefined();
      expect(find('Feedback schreiben')).toBeTruthy();
      expect(host.querySelector('progress')).toBeTruthy();
    }
    await act(async () => tellSpeech(models(['parakeet-v3'])));
    expect(find<HTMLButtonElement>('Runde starten').disabled).toBe(false);
    expect(feedbackRound.mock.calls.every(([call]) => call.action === 'read')).toBe(true);
    await click('Runde starten');
    expect(feedbackRound).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'start', voice: expect.objectContaining({ model: 'parakeet-v3' }) }));
  });

  it('only offers a compatible model when another language is being set up', async () => {
    const setup = models([]);
    setup.models[2]!.status = 'unpacking';
    speechSetup.mockResolvedValue(setup);
    await show(); await open();
    expect(dialog()!.textContent).toContain('ein anderes Sprachmodell');
    expect(find<HTMLButtonElement>('Laden: Leicht').disabled).toBe(true);
    expect(find('Abbrechen: Chinesisch')).toBeUndefined();
    expect(find('Feedback schreiben')).toBeTruthy();
  });

  it('writes feedback and pastes a PNG even if the speech setup is unavailable', async () => {
    speechSetup.mockRejectedValueOnce(new Error('offline'));
    await show(); await open();
    expect(find('Runde starten')).toBeUndefined();
    await click('Feedback schreiben');
    expect(find<HTMLButtonElement>('Entwurf ansehen').disabled).toBe(true);
    const field = host.querySelector('textarea')!, bytes = new Uint8Array(60);
    await type(field, 'Schrift größer');
    const paste = Object.assign(new Event('paste', { bubbles: true }), { clipboardData: { files: [{ type: 'image/png', name: 'shot.png', size: bytes.length, arrayBuffer: async () => bytes.buffer }] } });
    await act(async () => field.dispatchEvent(paste));
    expect(dialog()!.textContent).toContain('shot.png');
    await act(async () => tellSpeech(models(['whisper-base'])));
    expect(host.querySelector('textarea')!.value).toBe('Schrift größer');
    const draft = { key: 'W1', title: 'Schrift größer', description: 'Schrift größer', pieces: [], pictures: ['p1'] };
    feedbackRound.mockImplementationOnce(async () => view = { ...view, round: round({ pieces: [], plan: plan({ written: true, by: null, drafts: [draft] }) }) });
    await click('Entwurf ansehen');
    expect(feedbackRound).toHaveBeenLastCalledWith({ projectId: 'game', action: 'write', text: 'Schrift größer', png: bytes, language: 'de' });
    expect(loadSpeechModel).not.toHaveBeenCalled();
    expect(createFeedbackCards).not.toHaveBeenCalled();
    expect(titles()).toEqual(['Schrift größer']);
    expect(dialog()!.textContent).not.toMatch(/Nach Zeit sortiert|Weiter aufnehmen|nichts gesagt/);
    await click('1 Karte anlegen');
    expect(createFeedbackCards.mock.calls[0]![0].drafts).toEqual([draft]);
  });

  it('leads to setup instead of resuming a recording without a compatible model', async () => {
    view = { ...view, round: round() };
    speechSetup.mockResolvedValue(models(['x-asr-zh-en']));
    await show(); await open();
    expect(find('Weiter aufnehmen')).toBeUndefined();
    await click('Sprachmodell laden');
    expect(onVoiceSettings).toHaveBeenCalledOnce();
    expect(feedbackRound.mock.calls.every(([call]) => call.action === 'read')).toBe(true);
  });

  it('does not start beside another round and stays open when the start fails', async () => {
    view = { ...view, elsewhere: 'other' };
    await show(); await open();
    expect(find<HTMLButtonElement>('Runde starten').disabled).toBe(true);
    expect(dialog()!.textContent).toContain('In einem anderen Projekt läuft gerade eine Feedback-Runde.');
    await click('Schließen'); await changed({ ...view, elsewhere: null }); await open();
    feedbackRound.mockRejectedValueOnce(new Error("Error invoking remote method 'studio:feedback-round': Error: Es läuft schon eine Feedback-Runde."));
    await click('Runde starten');
    expect(host.querySelector('[role=alert]')!.textContent).toBe('Es läuft schon eine Feedback-Runde.');
  });

  it('opens from the menu as well, where the top bar is too narrow', async () => {
    await show(); await act(async () => host.querySelector<HTMLButtonElement>('.feedback-round-entry')!.click());
    expect(dialog()).not.toBeNull();
  });

  it('is not there where the app cannot record', async () => {
    vi.stubGlobal('studio', {});
    await show(); expect(host.innerHTML).toBe('');
  });
});

describe('a running feedback round', () => {
  it('shows its time, can be paused and ends', async () => {
    view = { ...view, round: round({ state: 'recording', plan: undefined }) };
    await show();
    expect(find('Feedback-Runde läuft, 1:24')).toBeTruthy();
    await open(); await click('Anhalten'); expect(feedbackRound).toHaveBeenLastCalledWith({ projectId: 'game', action: 'pause' });
    await changed({ ...view, round: round({ state: 'paused', problem: 'inUse', plan: undefined }) });
    expect(dialog()!.textContent).toContain('Gerade hört niemand zu.'); expect(host.querySelector('[role=alert]')!.textContent).toBe('Mikrofon belegt');
    await click('Weiter aufnehmen'); expect(feedbackRound).toHaveBeenLastCalledWith({ projectId: 'game', action: 'resume' });
    await click('Runde beenden'); expect(feedbackRound).toHaveBeenLastCalledWith({ projectId: 'game', action: 'finish' });
  });

  it('opens by itself when it has just ended, but not an old one', async () => {
    view = { ...view, round: round() };
    await show(); expect(dialog()).toBeNull(); expect(find('Feedback-Runde ansehen')).toBeTruthy();
    await changed({ ...view, round: round({ id: 'r2', state: 'recording', plan: undefined }) }); expect(dialog()).toBeNull();
    await changed({ ...view, round: round({ id: 'r2', plan: undefined, asking: true }) });
    expect(dialog()!.textContent).toContain('Claude liest dein Feedback und gleicht es mit dem Projekt ab.');
  });
});

describe('what became of a feedback round', () => {
  beforeEach(() => { view = { ...view, round: round() }; });

  it('creates what the person kept, with their changes, in a column that starts nobody', async () => {
    await show(); await open();
    expect(titles()).toEqual(['Theke größer machen', 'Knopf grün machen']);
    expect(host.querySelector<HTMLSelectElement>('footer select')!.value).toBe('todo');
    await type(host.querySelectorAll<HTMLInputElement>('.feedback-drafts input:not([type])')[0]!, 'Theke doppelt so groß');
    await act(async () => find<HTMLInputElement>('Diese Karte anlegen: Knopf grün machen').click());
    await click('1 Karte anlegen');
    expect(createFeedbackCards).toHaveBeenCalledExactlyOnceWith({ projectId: 'game', roundId: 'r1', columnId: 'todo', drafts: [{ key: 'C1', title: 'Theke doppelt so groß', description: 'Sie soll größer sein.', pieces: [1], pictures: ['p1'] }] });
    expect(onCreated).toHaveBeenCalledWith('1 Karte angelegt.'); expect(dialog()).toBeNull();
  });

  it('keeps the changes when the window is closed in between', async () => {
    await show(); await open();
    await type(host.querySelector<HTMLInputElement>('.feedback-drafts input:not([type])')!, 'Meine Worte');
    await click('Schließen'); await changed({ ...view }); await open();
    expect(titles()[0]).toBe('Meine Worte');
  });

  it('creates no card without a title', async () => {
    await show(); await open();
    await type(host.querySelector<HTMLInputElement>('.feedback-drafts input:not([type])')!, ' ');
    expect(find<HTMLButtonElement>('2 Karten anlegen').disabled).toBe(true);
  });

  it('shows what is planned already and makes a card of it on request', async () => {
    view = { ...view, round: round({ plan: plan({ drafts: [plan().drafts[0]!], aside: [3], planned: [{ kind: 'card', id: 'k9', title: 'Knöpfe umfärben', place: 'Später', pieces: [2], pictures: [] }] }) }) };
    await show(); await open();
    expect(dialog()!.textContent).toContain('Schon geplant 1'); expect(dialog()!.textContent).toContain('Karte in Später'); expect(dialog()!.textContent).toContain('Nicht als Karte 1');
    await click('Als Karte: Knöpfe umfärben');
    expect(titles()).toEqual(['Theke größer machen', 'Der Knopf sollte grün sein']); expect(dialog()!.textContent).not.toContain('Schon geplant');
    await click('2 Karten anlegen');
    expect(createFeedbackCards.mock.calls[0]![0].drafts[1]).toMatchObject({ key: 'N2', description: 'Gesagt: „Der Knopf sollte grün sein.“', pieces: [2] });
  });

  it('opens the card that is planned already', async () => {
    view = { ...view, round: round({ plan: plan({ planned: [{ kind: 'card', id: 'k9', title: 'Knöpfe umfärben', place: 'Später', pieces: [2], pictures: [] }] }) }) };
    await show(); await open(); await click('Karte öffnen: Knöpfe umfärben');
    expect(onOpenCard).toHaveBeenCalledWith('k9'); expect(dialog()).toBeNull();
  });

  it('loses nothing: what the agent left over, a picture taken off a card and words that were no text', async () => {
    const pieces = [...round().pieces, { id: 4, at: 70_000, until: 71_000, text: null }];
    view = { ...view, round: round({ pieces, plan: plan({ open: [3] }) }) };
    await show(); await open();
    expect(dialog()!.textContent).toContain('Noch ohne Karte'); expect(dialog()!.textContent).toContain('Was ohne Karte bleibt, wird danach gelöscht.');
    expect(dialog()!.textContent).toContain('Nicht verstanden');
    await click('Bild 1 von dieser Karte nehmen');
    await click('Als Karte: Bild 1');
    expect(titles()).toHaveLength(3);
    expect(find('Als Karte: Bild 1')).toBeUndefined();
  });

  it('names words that the agent never got', async () => {
    view = { ...view, round: round({ plan: plan({ withheld: [3] }) }) };
    await show(); await open();
    expect(dialog()!.textContent).toContain('Nicht an den Agenten gegeben'); expect(dialog()!.textContent).toContain('Das sieht nach Zugangsdaten aus.');
  });

  it('keeps the round when the agent fails, and lets another one or nobody try', async () => {
    view = { ...view, round: round({ plan: undefined, failure: 'Diese Feedback-Runde gibt es nicht mehr.' }) };
    await show(); await open();
    expect(host.querySelector('[role=alert]')!.textContent).toContain('Die Karten ließen sich nicht schreiben. Diese Feedback-Runde gibt es nicht mehr.');
    await type(find<HTMLSelectElement>('Wer schreibt am Ende die Karten?'), 'codex'); await click('Noch einmal versuchen');
    expect(feedbackRound).toHaveBeenLastCalledWith({ projectId: 'game', action: 'ask', roundId: 'r1', readerId: 'codex', language: 'de' });
    await click('Ohne Agent sortieren'); expect(feedbackRound).toHaveBeenLastCalledWith({ projectId: 'game', action: 'ask', roundId: 'r1', readerId: null, language: 'de' });
  });

  it('asks before changes of the person are lost and before a round is deleted', async () => {
    await show(); await open();
    await type(host.querySelector<HTMLInputElement>('.feedback-drafts input:not([type])')!, 'Meine Worte');
    feedbackRound.mockClear(); confirm.mockReturnValue(false);
    await click('Noch einmal lesen lassen'); await click('Weiter aufnehmen'); await click('Verwerfen');
    expect(confirm).toHaveBeenCalledTimes(3); expect(feedbackRound).not.toHaveBeenCalled();
    confirm.mockReturnValue(true); await click('Verwerfen');
    expect(feedbackRound).toHaveBeenLastCalledWith({ projectId: 'game', action: 'discard', roundId: 'r1' }); expect(dialog()).toBeNull();
  });

  it('says that the app ended in the middle and goes on in the same round', async () => {
    view = { ...view, round: round({ interrupted: true, plan: undefined }) };
    await show(); await open();
    expect(dialog()!.textContent).toContain('Branchloom wurde während der Runde beendet. Alles bis dahin ist noch da.');
    await click('Weiter aufnehmen'); expect(feedbackRound).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'start', readerId: 'claude' }));
  });

  it.each([['en', 'Create 2 cards'], ['fr', 'Créer 2 cartes'], ['zh-CN', '创建 2 张卡片'], ['ru', 'Создать 2 карточки']] as const)('speaks %s', async (language, label) => {
    await show(own, language); await open(); expect(find(label)).toBeTruthy();
  });
});

describe('a feedback round in a cloud project', () => {
  it('offers no column that starts an agent and says where the pictures stay', async () => {
    view = { ...view, round: round({ workspaceId: 'team' }) };
    await show(shared); await open();
    expect([...host.querySelectorAll('footer option')].map(item => item.textContent)).toEqual(['To Do']);
    expect(dialog()!.textContent).toContain('Die Bilder bleiben auf diesem Computer. Im Team kommen nur die Karten mit deinen Worten an.');
  });

  it('refuses a member who may not create such cards before they talk for an hour', async () => {
    teamWorkspace.mockResolvedValue({ member: { role: 'member' }, projects: [{ id: 'game', canAcceptPlan: true, canStartAgent: true, archived: false }] });
    await show(shared); await open();
    expect(find<HTMLButtonElement>('Runde starten').disabled).toBe(true);
    expect(dialog()!.textContent).toContain('In diesem Projekt darfst du keine Karten mit Beschreibung anlegen.');
  });

  it('stays open after a broken connection and offers the rest', async () => {
    view = { ...view, round: round({ workspaceId: 'team' }) };
    createFeedbackCards.mockImplementationOnce(async () => { view = { ...view, round: round({ workspaceId: 'team', plan: plan({ created: [{ key: 'C1', cardId: 'k1', title: 'Theke größer machen' }] }) }) }; return { cards: [{ key: 'C1', cardId: 'k1', title: '' }], failure: 'Diese Feedback-Runde hat sich geändert.' }; });
    await show(shared); await open(); await click('2 Karten anlegen'); await act(async () => tell());
    expect(dialog()!.textContent).toContain('1 von 2 Karten sind angelegt.'); expect(dialog()!.textContent).toContain('Schon angelegt');
    expect(host.querySelector<HTMLInputElement>('.feedback-drafts input:not([type])')!.disabled).toBe(true); expect(find('Weiter aufnehmen')).toBeUndefined();
    await click('Rest anlegen'); expect(createFeedbackCards).toHaveBeenCalledTimes(2);
  });
});

describe('the pictures at a card', () => {
  const card = (props: Partial<Parameters<typeof CardFeedback>[0]> = {}) => act(async () => root.render(<CardFeedback cardId="k1" {...props} />));
  const picture = (id: string, said: string) => ({ id, said, marked: true, takenAt: '2026-12-25T01:00:00.000Z' });

  it('shows them with the words, but does not repeat what the card says', async () => {
    cardFeedback.mockResolvedValue([picture('p1', 'Die Theke soll größer sein.')]);
    await card(); expect(host.textContent).toContain('Dazu gesagt: „Die Theke soll größer sein.“');
    const hint = 'Prüfe in der Startvorschau, ob Bilder mitgehen.';
    expect(host.querySelector('.card-feedback > .section-copy')?.textContent).toBe(hint);
    await card({ description: 'Gesagt: „Die Theke soll größer sein.“' }); expect(host.textContent).not.toContain('Dazu gesagt');
    await card({ cardId: 'k2', workspaceId: 'team', locked: true });
    expect(host.querySelector('.card-feedback > .section-copy')?.textContent).toBe('Nur auf diesem Computer. ' + hint);
  });

  it('does not say that a picture of the test game comes from a round', async () => {
    cardFeedback.mockResolvedValue([picture('p1', '')]);
    await card(); expect(host.querySelector('h3')!.textContent).toBe('Bilder vom Testen'); expect(host.querySelector('section')!.getAttribute('aria-label')).toBe('Bilder vom Testen');
  });

  it('opens a picture without closing the card below', async () => {
    cardFeedback.mockResolvedValue([picture('p1', '')]);
    const below = vi.fn();
    await act(async () => root.render(<div onKeyDown={below}><CardFeedback cardId="k1" /></div>)); await click('Bild 1 vergrößern');
    const large = host.querySelector<HTMLDialogElement>('dialog.feedback-large')!;
    await act(async () => { large.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); large.dispatchEvent(new Event('cancel', { cancelable: true })); });
    expect(host.querySelector('dialog')).toBeNull(); expect(below).not.toHaveBeenCalled();
  });

  it('removes one after a question, and none from a finished card', async () => {
    cardFeedback.mockResolvedValue([picture('p1', ''), picture('p2', '')]); removeCardFeedbackPicture.mockResolvedValue([picture('p2', '')]);
    await card(); confirm.mockReturnValue(false); await click('Bild 1 entfernen'); expect(removeCardFeedbackPicture).not.toHaveBeenCalled();
    confirm.mockReturnValue(true); await click('Bild 1 entfernen');
    expect(removeCardFeedbackPicture).toHaveBeenCalledExactlyOnceWith({ cardId: 'k1', pictureId: 'p1' }); expect(host.querySelectorAll('li')).toHaveLength(1);
    await card({ locked: true }); expect(find('Bild 1 entfernen')).toBeUndefined();
  });

  it('is not there without pictures', async () => {
    cardFeedback.mockResolvedValue([]); await card(); expect(host.innerHTML).toBe('');
  });
});

describe('errors of the test game', () => {
  const studio = { place: 'Garden', only: true, more: 0 };
  const card = { key: 'E1', title: 'Fehler in Ernte: Kein Korb da', description: 'Im Testspiel kam dieser Fehler.', pieces: [], pictures: ['p1'] };
  const errors = (changes: Partial<Round> = {}, drafts = [card]) => round({ spokenMs: 0, pieces: [], pictures: [{ id: 'p1', at: 0, width: 800, height: 600, marked: false }], studio, plan: plan({ by: null, drafts }), ...changes });

  it('gets them on a click and says before that a picture is taken', async () => {
    view = { ...view, studio: 'Garden' };
    await show(); await open();
    expect(dialog()!.querySelector('h3')!.textContent).toBe('Roblox Studio');
    expect(dialog()!.textContent).toContain('Auf Klick prüft Branchloom die Konsole von „Garden“. Läuft das Testspiel, wird auch ein Bild aufgenommen.');
    expect(feedbackRound.mock.calls.every(([call]) => call.action === 'read')).toBe(true);
    feedbackRound.mockImplementationOnce(async () => view = { ...view, round: errors() });
    await click('Fehler und Bild aus Testspiel holen');
    expect(feedbackRound).toHaveBeenLastCalledWith({ projectId: 'game', action: 'errors', language: 'de' });
    expect(titles()).toEqual(['Fehler in Ernte: Kein Korb da']);
    expect(dialog()!.querySelector('h2')!.textContent).toBe('Roblox Studio');
    // Nobody spoke, so there is nothing to read again, no time and nothing to go on with.
    expect(dialog()!.textContent).not.toMatch(/Nach Zeit sortiert|0:00|nichts gesagt|Weiter aufnehmen/);
    await click('1 Karte anlegen');
    expect(createFeedbackCards).toHaveBeenCalledWith({ projectId: 'game', roundId: 'r1', columnId: 'todo', drafts: [card] });
  });

  it('is not there without a game, and stays open with the reason when it fails', async () => {
    await show(); await open();
    expect(find('Fehler und Bild aus Testspiel holen')).toBeUndefined();
    await changed({ ...view, studio: 'Garden' });
    feedbackRound.mockResolvedValueOnce({ ...view, notice: 'no-errors' });
    await click('Fehler und Bild aus Testspiel holen');
    expect(host.querySelector('[role=alert]')).toBeNull();
    expect(host.querySelector('[role=status]')!.textContent).toBe('In Roblox Studio steht gerade kein Fehler.');
    feedbackRound.mockRejectedValueOnce(new Error('Öffne „Garden“ in Roblox Studio und schalte dort die MCP-Verbindung ein.'));
    await click('Fehler und Bild aus Testspiel holen');
    expect(host.querySelector('[role=alert]')!.textContent).toContain('Öffne „Garden“');
  });

  it('keeps saved drafts in the team review after removal without inviting another import', async () => {
    view = { ...view, studio: 'Garden', round: errors({ studio: { ...studio, more: 2 } }) };
    await show(shared); await open();
    await type(find<HTMLInputElement>('Titel'), 'Korb korrigieren');
    view = { ...view, studio: undefined };
    await act(async () => tellImports());
    expect(dialog()!.textContent).not.toMatch(/Roblox Studio|Hole sie danach|aus Testspiel holen/);
    expect(titles()).toEqual(['Korb korrigieren']);
    expect(find('1 Karte anlegen')).toBeDefined();
  });

  it('knows of a game that was chosen in the settings since', async () => {
    await show();
    view = { ...view, studio: 'Garden' };
    await open();
    expect(find('Fehler und Bild aus Testspiel holen')).toBeDefined();
  });

  it('needs no speech model, but the right to create such cards', async () => {
    speechSetup.mockResolvedValue(models([])); view = { ...view, studio: 'Garden' };
    await show(); await open();
    expect(find<HTMLButtonElement>('Fehler und Bild aus Testspiel holen').disabled).toBe(false);
    teamWorkspace.mockResolvedValue({ member: { role: 'member' }, projects: [{ id: 'game', canAcceptPlan: false, canStartAgent: true, archived: false }] });
    await show(shared);
    expect(find<HTMLButtonElement>('Fehler und Bild aus Testspiel holen').disabled).toBe(true);
  });

  it('adds them to what was said and keeps the changes of the person', async () => {
    view = { ...view, studio: 'Garden', round: round() };
    await show(); await open();
    await type(find<HTMLInputElement>('Titel'), 'Theke viel größer');
    feedbackRound.mockImplementationOnce(async () => view = { ...view, round: round({ studio: { ...studio, only: false }, plan: plan({ drafts: [...plan().drafts, card] }) }) });
    await click('Fehler und Bild aus Testspiel holen');
    expect(confirm).not.toHaveBeenCalled();
    expect(titles()).toEqual(['Theke viel größer', 'Knopf grün machen', 'Fehler in Ernte: Kein Korb da']);
    expect(dialog()!.querySelector('h2')!.textContent).toBe('Feedback-Runde');
  });

  it('says why there is no picture and what did not fit', async () => {
    view = { ...view, studio: 'Garden', round: errors({ pictures: [], studio: { ...studio, more: 4, noPicture: 'stopped' } }) };
    await show(); await open();
    expect(dialog()!.textContent).toContain('Ohne Bild, weil das Testspiel nicht mehr lief.');
    expect(dialog()!.textContent).toContain('4 weitere Fehler sind nicht dabei. Hole sie danach noch einmal.');
    expect(dialog()!.textContent).not.toContain('nichts gesagt');
    await changed({ ...view, round: errors({ pictures: [], studio: { ...studio, noPicture: 'failed' } }) });
    expect(dialog()!.textContent).toContain('Roblox Studio hat kein Bild gegeben.');
  });

  it('shows the card that already asks for an error and makes another one on request', async () => {
    const second = { ...card, key: 'E2', title: 'Fehler in Beete: Kein Wasser' }, planned = (id: string, draft: typeof card) => ({ kind: 'card' as const, id, title: `Karte ${id}`, place: 'To Do', pieces: [], pictures: [], draft });
    view = { ...view, round: errors({ plan: plan({ by: null, drafts: [], planned: [planned('k1', card), planned('k2', second)] }) }) };
    await show(); await open();
    expect(host.querySelector('.feedback-planned')!.textContent).toContain('Fehler in Ernte: Kein Korb da');
    expect(dialog()!.textContent).not.toContain('Noch ohne Karte');
    await click('Als Karte: Karte k1');
    expect(titles()).toEqual(['Fehler in Ernte: Kein Korb da']);
    expect([...host.querySelectorAll('.feedback-planned li')].map(item => item.querySelector('button')!.textContent)).toEqual(['Karte k2']);
    // The card often has the same name, and once is enough.
    await changed({ ...view, round: errors({ id: 'r2', plan: plan({ by: null, drafts: [], planned: [{ ...planned('k3', card), title: card.title }] }) }) });
    expect(host.querySelector('.feedback-planned')!.textContent!.split(card.title)).toHaveLength(2);
  });

  it('tells a team where the picture stays', async () => {
    view = { ...view, round: errors() };
    await show(shared); await open();
    expect(dialog()!.textContent).toContain('Das Bild bleibt auf diesem Computer. Im Team kommt nur der Text der Karten an.');
  });
});
