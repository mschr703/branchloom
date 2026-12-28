// @vitest-environment jsdom
import { chooseEffort, effortSlider } from './effort-slider';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { designReviewMessages, designReviewText } from '../../src/renderer/components/design-review-language';
import { DesignReviewResult } from '../../src/renderer/components/DesignReviewResult';
import { TeamCardCheck } from '../../src/renderer/components/TeamCardCheck';
import { TeamReviewSettings } from '../../src/renderer/components/TeamReviewSettings';
import { MISSING_TEAM_WORK, TEAM_REWORK_MESSAGES, type TeamCardCheck as Check, type TeamCheckRequest, type TeamReviewSettingsView, type TeamSettingsRequest, type TeamShownReview } from '../../src/shared/team-card-check';
import { TEAM_REVIEW_MESSAGES } from '../../src/shared/team-card-review';

const scope = { projectId: 'project', team: { workspaceId: 'workspace', expectedMemberId: 'member' } }, cardId = 'card';
const codex = { id: 'codex', name: 'Codex', kind: 'codex', model: 'gpt-test' }, claude = { id: 'claude', name: 'Claude Code', kind: 'claude', model: null };
const own = (change: Partial<TeamShownReview> = {}): TeamShownReview => ({ kind: 'design', test: null, id: 'r', origin: 'person', follows: false, rework: null, state: 'done', startedAt: '2026-12-23T10:00:00.000Z', finishedAt: '2026-12-23T10:01:00.000Z',
  reviewer: { ...codex, effort: null }, files: [{ path: 'page.css', seen: 'whole' }], images: [], page: null, answer: { verdict: 'improve', reason: 'Der Knopf ist zu klein.', points: [{ place: 'page.css', text: 'Höhe auf 44 Pixel.' }] }, problem: null, current: true,
  memberName: null, verdict: 'improve', points: 1, seen: { files: 1, images: 0 }, unsent: false, ...change });
/** As the team server tells it to somebody else. */
const theirs = (change: Partial<TeamShownReview> = {}) => own({ memberName: 'Alex', reviewer: { id: '', name: '', kind: 'codex', model: 'gpt-test', effort: null }, files: [], seen: { files: 3, images: 1 }, ...change });
const check = (change: Partial<Check> = {}): Check => ({ projectId: 'project', cardId, missing: null, mixed: false, reviews: [], reviewer: { ...codex, effort: null }, testReviewer: { ...codex, effort: null }, reviewers: [codex, claude],
  surface: { size: 'larger', files: 4, lines: 300, models: 0, paths: ['page.css'] }, code: { files: 6, untested: 180 }, next: null, correctable: [], ...change });
const settings = (change: Partial<TeamReviewSettingsView> = {}): TeamReviewSettingsView => ({ settings: { mode: null, testReview: 'any', rework: 'once', perDay: 10 }, mode: 'larger', reviewer: { ...codex, effort: null }, testReviewer: { ...codex, effort: null }, ...change });
let stamp = 0, root: Root, api: ReturnType<typeof vi.fn>, answer: Check, view: TeamReviewSettingsView, changed: ReturnType<typeof vi.fn<() => void>>, stopAgent: ReturnType<typeof vi.fn>;
const text = () => document.body.textContent!.replace(/\u00a0/g, ' ');
const part = (name: string) => document.querySelector<HTMLElement>(`section[aria-label="${name}"]`)!;
const button = (name: string, within: ParentNode = document) => [...within.querySelectorAll('button')].find(item => item.textContent === name);
const press = (name: string, within?: ParentNode) => act(async () => button(name, within)!.click());
const sent = () => api.mock.calls.map(([input]) => input as TeamCheckRequest).filter(input => input.action !== 'card');
const pick = (within: ParentNode, value: string) => act(async () => { const select = within.querySelector('select')!; select.value = value; select.dispatchEvent(new Event('change', { bubbles: true })); });
const show = async (next: Check, props: { writable?: boolean; assigned?: boolean; revision?: number } = {}) => {
  answer = next;
  await act(async () => root.render(<TeamCardCheck scope={scope} cardId={cardId} revision={7} stamp={String(++stamp)} writable onChange={changed} {...props} />));
};

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  changed = vi.fn<() => void>();
  view = settings();
  api = vi.fn(async (input: TeamCheckRequest | TeamSettingsRequest) => input.action === 'settings' || input.action === 'save' ? view : answer);
  Object.defineProperty(window, 'studio', { configurable: true, value: { teamCardCheck: api, stopTeamMemberAgent: stopAgent = vi.fn(async () => true) } });
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
});
afterEach(async () => { await act(async () => root.unmount()); vi.useRealTimers(); vi.unstubAllGlobals(); });

it('says every refusal in the language of the app', () => {
  for (const refusal of [...Object.keys(designReviewMessages), ...Object.values(MISSING_TEAM_WORK), ...Object.values(TEAM_REVIEW_MESSAGES), ...Object.values(TEAM_REWORK_MESSAGES), 'Die Beschreibung dieser Karte ist geschützt. Ohne sie lässt sich die Arbeit nicht prüfen.'])
    for (const language of ['en', 'fr', 'zh-CN', 'ru'] as const) expect(designReviewText.message(language, new Error(refusal)), refusal).not.toMatch(/Karte|Prüf|prüf|Gerät|Teamserver|Agent[ .]hat/);
});

describe('a review of work on a team card', () => {
  it('previews the settings of each role on the same profile and drops overrides on a different profile', async () => {
    await show(check({ ownTestReviewer: true, reviewer: { ...codex, model: null, effort: 'medium' }, testReviewer: { ...codex, model: 'gpt-qa', effort: 'high' } }));
    const tests = part('Testprüfung'), design = part('Änderung am Design');
    const setup = (within: HTMLElement) => within.querySelector('.agent-setup')?.getAttribute('title');
    expect(setup(design)).toBe('Codex · gpt-test · Medium');
    expect(setup(tests)).toBe('Codex · gpt-qa · High');
    expect(tests.querySelector('select')!.selectedOptions[0]!.textContent).toBe('Codex · gpt-qa');
    await pick(tests, claude.id);
    expect(setup(tests)).toBe('Claude Code · CLI-Standard');
    expect(setup(design)).toBe('Codex · gpt-test · Medium');
    await pick(tests, codex.id);
    expect(setup(tests)).toBe('Codex · gpt-qa · High');
    await press('Tests prüfen lassen', tests);
    expect(sent()).toEqual([{ action: 'review', kind: 'test', ...scope, cardId, revision: 7, language: 'de' }]);
  });

  it('requires an explicit choice when the assigned test reviewer is unavailable', async () => {
    await show(check({ ownTestReviewer: true, testReviewer: null, reviewers: [codex] }));
    const tests = part('Testprüfung');
    expect(tests.querySelector('select')!.value).toBe('');
    expect(tests.textContent).toContain('Profil nicht verfügbar. Wähle einen Prüfer.');
    expect(button('Tests prüfen lassen', tests)!.disabled).toBe(true);
    expect(button('Jetzt prüfen')!.disabled).toBe(false);
    await pick(tests, codex.id);
    expect(tests.textContent).not.toContain('Profil nicht verfügbar.');
    await press('Tests prüfen lassen', tests);
    expect(sent()).toEqual([{ action: 'review', kind: 'test', ...scope, cardId, revision: 7, language: 'de', agentId: codex.id }]);
  });

  it('says what the reviewer gets, that the team sees the result, and starts with one click', async () => {
    await show(check());
    const design = part('Änderung am Design');
    expect(design.textContent).toContain('4 Designdateien geändert, 300 Zeilen.');
    expect(design.textContent).toContain('Codex liest den Kartentext, den Bericht des Agenten, die Gestaltungsregeln, die geänderten Designdateien und das Bild des Agenten, falls es eines gibt. Geändert wird nichts. Das Team sieht das Ergebnis.');
    answer = check({ reviews: [own({ state: 'running', answer: null, verdict: null, points: 0, finishedAt: null })] });
    await press('Jetzt prüfen', design);
    expect(sent()).toEqual([{ action: 'review', kind: 'design', ...scope, cardId, revision: 7, language: 'de' }]);
    expect(changed).toHaveBeenCalledOnce();
    expect(part('Änderung am Design').textContent).toContain('Codex prüft seit');
    // One reviewer at a time works on a card.
    expect(button('Jetzt prüfen')).toBeUndefined();
    expect(button('Tests prüfen lassen')).toBeUndefined();
    await press('Prüfung stoppen');
    expect(sent().at(-1)).toEqual({ action: 'stop', ...scope, cardId });
  });

  it('offers the tests apart from the design', async () => {
    await show(check());
    const tests = part('Testprüfung');
    expect(tests.textContent).toContain('6 Dateien mit Code geändert. 180 neue Zeilen Code, aber kein Test.');
    expect(tests.textContent).toContain('Codex liest den Kartentext, den Bericht des Agenten, den geänderten Code und die Namen der vorhandenen Tests. Ausgeführt und geändert wird nichts. Das Team sieht das Ergebnis.');
    await press('Tests prüfen lassen', tests);
    expect(sent()).toEqual([expect.objectContaining({ action: 'review', kind: 'test', revision: 7 })]);
    await show(check({ code: { files: 0, untested: null } }));
    expect(part('Testprüfung')).toBeNull();
    await show(check({ surface: { size: 'none', files: 0, lines: 0, models: 0, paths: [] } }));
    expect(part('Änderung am Design').textContent).toContain('Keine Designdateien geändert.');
    expect(button('Jetzt prüfen')).toBeUndefined();
  });

  it('lets every member choose the reviewer of this device', async () => {
    await show(check({ reviewer: null, testReviewer: null }));
    const design = part('Änderung am Design');
    expect(button('Jetzt prüfen', design)!.disabled).toBe(true);
    await pick(design, 'claude');
    expect(design.textContent).toContain('Claude Code liest den Kartentext');
    await press('Jetzt prüfen', design);
    expect(sent()).toEqual([expect.objectContaining({ kind: 'design', agentId: 'claude' })]);
    // Somebody is chosen already and can still be replaced.
    await show(check());
    expect(part('Änderung am Design').querySelector('select')!.value).toBe('claude');
    await pick(part('Änderung am Design'), 'codex');
    await press('Jetzt prüfen', part('Änderung am Design'));
    expect(sent().at(-1)).not.toHaveProperty('agentId');
  });

  it('takes the only possible reviewer without asking, and says when there is none', async () => {
    await show(check({ reviewer: null, reviewers: [claude] }));
    expect(document.querySelector('select')).toBeNull();
    await press('Jetzt prüfen');
    expect(sent()[0]).toMatchObject({ agentId: 'claude' });
    await show(check({ reviewer: null, testReviewer: null, reviewers: [] }));
    expect(button('Jetzt prüfen')).toBeUndefined();
    expect(text().match(/Prüfen können Codex und Claude Code\./g)).toHaveLength(1);
  });

  it('gives the reason once when this device cannot look at the work', async () => {
    await show(check({ missing: 'elsewhere', surface: null, code: null, reviews: [theirs(), theirs({ id: 't', kind: 'test', test: { cause: 'asked', script: null, state: null, lines: null, output: null } })] }));
    expect(text().match(/Prüfen kann nur das Gerät, dessen Agent zuletzt an dieser Karte gearbeitet hat\./g)).toHaveLength(1);
    expect(document.querySelectorAll('.design-review')).toHaveLength(2);
    expect(button('Erneut prüfen')).toBeUndefined();
    // Only the device that runs a review can stop it.
    await show(check({ missing: 'elsewhere', surface: null, code: null, reviews: [theirs({ state: 'running', answer: null, verdict: null, points: 0, finishedAt: null })] }));
    expect(text()).toContain('auf dem Gerät von Alex');
    expect(button('Prüfung stoppen')).toBeUndefined();
    await show(check({ missing: 'no-run', surface: null, code: null }));
    expect(text()).toBe('');
  });

  it('starts nothing on a paused project or for an archived card', async () => {
    await show(check(), { writable: false });
    expect(document.querySelector('button, select')).toBeNull();
    expect(text()).toContain('4 Designdateien geändert');
  });

  it('keeps the shown state when a start is refused', async () => {
    await show(check());
    api.mockRejectedValueOnce(new Error(TEAM_REVIEW_MESSAGES.outdated));
    await press('Jetzt prüfen');
    expect(document.querySelector('[role=alert]')!.textContent).toBe(TEAM_REVIEW_MESSAGES.outdated);
    expect(changed).not.toHaveBeenCalled();
    expect(button('Jetzt prüfen')).toBeDefined();
  });

  it('follows a running review until it ends and then tells the board', async () => {
    vi.useFakeTimers();
    await show(check({ reviews: [own({ state: 'running', answer: null, verdict: null, points: 0, finishedAt: null })] }));
    answer = check({ reviews: [own()] });
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    expect(text()).toContain('Der Knopf ist zu klein.');
    expect(changed).toHaveBeenCalledOnce();
    const asked = api.mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(api.mock.calls).toHaveLength(asked);
  });

  it('looks again until the team knows the result', async () => {
    vi.useFakeTimers();
    await show(check({ reviews: [own({ unsent: true })] }));
    expect(text()).toContain('Das Team sieht dieses Ergebnis noch nicht.');
    answer = check({ reviews: [own()] });
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    expect(text()).toContain('Der Knopf ist zu klein.');
    expect(text()).not.toContain('Das Team sieht dieses Ergebnis noch nicht.');
    const asked = api.mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(api.mock.calls).toHaveLength(asked);
  });

  it('keeps what it knows while the team server does not answer and reads again on its own', async () => {
    vi.useFakeTimers();
    const gone = new Error("Error invoking remote method 'studio:teamCardCheck': Error: Coordinator is unavailable."), pass = () => act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    // Opened without a connection.
    api.mockRejectedValue(gone);
    await show(check({ reviews: [own({ unsent: true })] }));
    expect(text()).toContain('Der Teamserver ist gerade nicht erreichbar.');
    api.mockImplementation(async () => answer);
    await pass();
    expect(text()).not.toContain('nicht erreichbar.');
    expect(text()).toContain('Der Knopf ist zu klein.');
    // Lost while it is open.
    api.mockRejectedValue(gone);
    await pass();
    expect(text()).toContain('Der Teamserver ist gerade nicht erreichbar.');
    expect(text()).toContain('Der Knopf ist zu klein.');
    // Whoever may no longer read the card sees nothing of it and is not asked for again.
    api.mockRejectedValue(new Error('Team action is not permitted for this project.'));
    await pass();
    expect(text()).toContain('Dafür hast du in diesem Projekt kein Recht.');
    expect(text()).not.toContain('Der Knopf ist zu klein.');
    const asked = api.mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(api.mock.calls).toHaveLength(asked);
  });

  it('reads again when the card has new work and ignores the answer about another card', async () => {
    await show(check());
    let late!: (value: Check) => void;
    api.mockImplementationOnce(() => new Promise(resolve => { late = resolve; }));
    await act(async () => root.render(<TeamCardCheck scope={scope} cardId="other" revision={1} stamp="1" writable onChange={changed} />));
    expect(text()).not.toContain('Designdateien geändert');
    await act(async () => late(check({ cardId: 'card' })));
    expect(text()).not.toContain('Designdateien geändert');
  });
});

describe('what follows on a team card by itself', () => {
  const startsItself = 'Die Prüfung startet von selbst, sobald ein Platz frei ist.', corrects = 'Das Nachbessern startet von selbst, sobald ein Platz frei ist.';
  const tests = (change: Partial<TeamShownReview> = {}) => own({ id: 't', kind: 'test', test: { cause: 'missing', script: null, state: null, lines: 180, output: null }, ...change });

  it('says what waits, without a second way to start it, and looks again until it begins', async () => {
    vi.useFakeTimers();
    await show(check({ next: 'review' }));
    expect(part('Änderung am Design').textContent).toContain(startsItself);
    expect(part('Testprüfung').textContent).not.toContain(startsItself);
    expect(button('Jetzt prüfen')).toBeUndefined();
    answer = check({ reviews: [own({ origin: 'auto' })], next: 'rework' });
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    expect(part('Änderung am Design').textContent).toContain(corrects);
    expect(button('Nachbessern lassen')).toBeUndefined();
    expect(button('Erneut prüfen')).toBeUndefined();
    await show(check({ next: 'test-review' }));
    expect(part('Testprüfung').textContent).toContain(startsItself);
    expect(part('Änderung am Design').textContent).not.toContain(startsItself);
    // Without any code in the change there is no part about the tests.
    await show(check({ next: 'test-review', code: { files: 0, untested: null } }));
    expect(part('Änderung am Design').textContent).toContain(startsItself);
  });

  it('says when the number for today is used up, and a click still works', async () => {
    await show(check({ next: 'limit' }));
    expect(text()).toContain('Für heute ist die Zahl der Prüfungen erreicht, die von selbst starten.');
    expect(button('Jetzt prüfen')).toBeDefined();
  });

  it('hands the points over with one click and follows the agent', async () => {
    vi.useFakeTimers();
    await show(check({ reviews: [own()], correctable: ['design'] }));
    answer = check({ missing: 'running', surface: null, code: null, reviews: [own({ rework: 'running' })] });
    await press('Nachbessern lassen', part('Änderung am Design'));
    expect(sent()).toEqual([{ action: 'rework', ...scope, cardId }]);
    expect(changed).toHaveBeenCalledOnce();
    expect(text()).toContain('Der Agent arbeitet gerade an diesen Punkten.');
    expect(button('Nachbessern lassen')).toBeUndefined();
    // Nobody started this agent on the card, so it can be stopped here.
    await press('Agent stoppen');
    expect(stopAgent).toHaveBeenCalledExactlyOnceWith({ workspaceId: 'workspace', projectId: 'project', cardId });
    expect(button('Wird gestoppt …')!.disabled).toBe(true);
    answer = check({ reviews: [own({ id: 'second', origin: 'auto', follows: true, answer: { verdict: 'fits', reason: 'Jetzt klar.', points: [] }, verdict: 'fits', points: 0 })] });
    await act(async () => { await vi.advanceTimersByTimeAsync(12_000); });
    expect(text()).toContain('Jetzt klar.');
  });

  it('offers one button for the points of both reviews, at the design', async () => {
    await show(check({ reviews: [own(), tests()], correctable: ['test', 'design'] }));
    expect(button('Alle Punkte nachbessern lassen', part('Änderung am Design'))).toBeDefined();
    expect(button('Nachbessern lassen')).toBeUndefined();
    await show(check({ reviews: [tests()], correctable: ['test'] }));
    expect(button('Nachbessern lassen', part('Testprüfung'))).toBeDefined();
    expect(button('Nachbessern lassen', part('Änderung am Design'))).toBeUndefined();
    await show(check({ reviews: [tests()], next: 'rework' }));
    expect(part('Testprüfung').textContent).toContain(corrects);
    expect(part('Änderung am Design').textContent).not.toContain(corrects);
    await show(check({ reviews: [own()], correctable: ['design'] }), { writable: false });
    expect(button('Nachbessern lassen')).toBeUndefined();
  });
});

describe('what starts by itself in a team project', () => {
  it('saves the effort only for the chosen role on this device and reads back the new setting', async () => {
    view = settings({ ownTestReviewer: true, reviewers: [codex], testReviewer: { ...codex, effort: 'low' } });
    const boardReviews = vi.fn(async () => { view = { ...view, testReviewer: { ...codex, effort: 'medium' } }; });
    Object.assign(window.studio, { boardReviews, codexModels: async () => [{ id: 'gpt-test', efforts: ['low', 'medium', 'high'] }] });
    await act(async () => root.render(<TeamReviewSettings profiles scope={scope} onChange={changed} />));
    const qa = document.querySelector('.card-test-settings')!;
    await act(async () => chooseEffort(effortSlider(qa), 'medium'));
    await act(async () => qa.querySelector<HTMLButtonElement>('.reviewer-choice button[type=submit]')!.click());
    expect(boardReviews).toHaveBeenCalledExactlyOnceWith({ action: 'profile', ...scope, role: 'qa', agentId: codex.id,
      level: { model: 'gpt-test', effort: 'medium' } });
    expect(sent()).toEqual([{ action: 'settings', ...scope }, { action: 'settings', ...scope }]);
    expect(changed).toHaveBeenCalledOnce();
    expect(qa.querySelector('.reviewer-choice button[type=submit]')).toBeNull();
  });

  const open = async (next: TeamReviewSettingsView) => { view = next; await act(async () => root.render(<TeamReviewSettings scope={scope} stamp={String(++stamp)} onChange={changed} />)); };
  const field = (name: string) => document.querySelector<HTMLSelectElement | HTMLInputElement>(`[name="${name}"]`)!;
  const choose = (name: string, value: string) => act(async () => { const item = field(name); item.value = value; item.dispatchEvent(new Event('change', { bubbles: true })); });
  const type = (value: string) => act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field('perDay'), value); field('perDay').dispatchEvent(new Event('input', { bubbles: true })); });

  it('shows what applies and saves every choice alone', async () => {
    await open(settings());
    expect(field('mode').value).toBe('larger');
    expect(text()).toContain('Gilt nur für deine Agenten in diesem Teamprojekt auf diesem Gerät.');
    expect(text()).toContain('Karten mit dem Prüfer oder Label „Design“ werden immer geprüft.');
    view = settings({ mode: 'any' });
    await choose('mode', 'any');
    await choose('testReview', 'off');
    await choose('rework', 'ask');
    expect(sent().filter(request => (request.action as string) === 'save')).toEqual([{ mode: 'any' }, { testReview: 'off' }, { rework: 'ask' }].map(change => ({ action: 'save', ...scope, settings: change })));
    expect(document.querySelector('[role=status]')!.textContent).toBe('Gespeichert');
    expect(changed).toHaveBeenCalledTimes(3);
    await type('3');
    await press('Speichern');
    expect(sent().at(-1)).toEqual({ action: 'save', ...scope, settings: { perDay: 3 } });
  });

  it('says that nothing starts without a reviewer', async () => {
    await open(settings({ mode: 'suggest', reviewer: null, testReviewer: null }));
    expect([...field('mode').querySelectorAll('option')].filter(option => option.disabled).map(option => option.value)).toEqual(['larger', 'any']);
    expect(text()).toContain('Von selbst startet erst etwas, wenn du gewählt hast, wer prüft.');
  });

  it('keeps what was typed when saving fails', async () => {
    await open(settings());
    await type('99');
    api.mockRejectedValueOnce(new Error('Designprüfung: Zwischen 1 und 50 Prüfungen am Tag angeben.'));
    await act(async () => { document.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    expect(document.querySelector('[role=alert]')!.textContent).toContain('Zwischen 1 und 50');
    expect(field('perDay').value).toBe('99');
    expect(changed).not.toHaveBeenCalled();
  });

  it('is only read once somebody opens it on the card', async () => {
    await show(check());
    expect(api).not.toHaveBeenCalledWith(expect.objectContaining({ action: 'settings' }));
    await act(async () => { const details = document.querySelector<HTMLDetailsElement>('.team-review-settings')!; details.open = true; details.dispatchEvent(new Event('toggle')); });
    expect(api).toHaveBeenCalledWith({ action: 'settings', ...scope });
    // The line that opens it already is the heading.
    expect(document.querySelector('.team-review-settings h3')).toBeNull();
    expect(document.querySelector('.team-review-settings section')!.getAttribute('aria-label')).toBe('Was von selbst startet');
    await show(check({ missing: 'elsewhere', surface: null, code: null }));
    expect(document.querySelector('.team-review-settings')).toBeNull();
  });
});

describe('the result of a team review', () => {
  const result = (review: TeamShownReview) => act(async () => root.render(<DesignReviewResult review={review} stopping={false} />));

  it('names the device, says that nobody approved, and hides nothing from those who may read it', async () => {
    await result(theirs());
    expect(text()).toContain('Nachbessern'); expect(text()).toContain('Der Knopf ist zu klein.'); expect(text()).toContain('Höhe auf 44 Pixel.');
    expect(text()).toContain('Codex · gpt-test'); expect(text()).toContain('auf dem Gerät von Alex');
    expect(text()).toContain('Geprüft: 3 Dateien, 1 Bild.');
    expect(text()).toContain('Das ist eine Einschätzung. Sie gibt die Karte nicht frei.');
    expect(text()).not.toMatch(/Freigeben kannst nur du|Ohne Bild|Was der Prüfer/);
  });

  it('tells the verdict and the number of points to those who may not read the words', async () => {
    await result(theirs({ answer: null, points: 3 }));
    expect(text()).toContain('Nachbessern'); expect(text()).toContain('3 Punkte');
    expect(text()).toContain('Den Wortlaut sehen nur Mitglieder, die hier Agenten starten und den Code lesen dürfen.');
    await result(theirs({ answer: null, verdict: 'fits', points: 0 }));
    expect(document.querySelector('h4')!.textContent).toBe('Passt');
    expect(text()).not.toContain('0 Punkte');
  });

  it('says that the team does not know the result yet', async () => {
    await result(own({ unsent: true }));
    expect(text()).toContain('Das Team sieht dieses Ergebnis noch nicht.');
    expect(text()).toContain('Ohne Bild der Seite geprüft');
    expect(text()).toContain('page.css');
    await result(own());
    expect(text()).not.toContain('Das Team sieht dieses Ergebnis noch nicht.');
  });

  it('says only that work went on when nobody compared the design', async () => {
    for (const review of [theirs({ current: false }), theirs({ kind: 'test', current: false }), own({ current: false })]) {
      await result(review);
      expect(text()).toContain('Seit dieser Prüfung wurde an der Karte weitergearbeitet.');
      expect(text()).not.toMatch(/hat sich (?:das Design|die Karte) geändert/);
    }
  });

  it('claims nothing about a test it does not know', async () => {
    await result(theirs({ kind: 'test', origin: 'auto', test: { cause: 'failed', script: null, state: null, lines: null, output: null } }));
    expect(text()).toContain('Ursache gefunden'); expect(text()).toContain('von selbst gestartet');
    expect(text()).not.toMatch(/npm run|null|undefined/);
  });

  it('shows a running review of somebody else without a way to stop it', async () => {
    await result(theirs({ state: 'running', answer: null, verdict: null, points: 0, finishedAt: null }));
    expect(text()).toMatch(/Codex prüft seit .+ auf dem Gerät von Alex/);
    expect(document.querySelector('button')).toBeNull();
  });
});
