// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { designReviewMessages, designReviewText } from '../../src/renderer/components/design-review-language';
import { DesignReviewResult } from '../../src/renderer/components/DesignReviewResult';
import { TeamCardCheck } from '../../src/renderer/components/TeamCardCheck';
import { MISSING_TEAM_WORK, type TeamCardCheck as Check, type TeamCheckRequest, type TeamShownReview } from '../../src/shared/team-card-check';
import { TEAM_REVIEW_MESSAGES } from '../../src/shared/team-card-review';

const scope = { projectId: 'project', team: { workspaceId: 'workspace', expectedMemberId: 'member' } }, cardId = 'card';
const codex = { id: 'codex', name: 'Codex', kind: 'codex', model: 'gpt-test' }, claude = { id: 'claude', name: 'Claude Code', kind: 'claude', model: null };
const own = (change: Partial<TeamShownReview> = {}): TeamShownReview => ({ kind: 'design', test: null, id: 'r', origin: 'person', follows: false, rework: null, state: 'done', startedAt: '2026-12-23T10:00:00.000Z', finishedAt: '2026-12-23T10:01:00.000Z',
  reviewer: { ...codex, effort: null }, files: [{ path: 'page.css', seen: 'whole' }], images: [], page: null, answer: { verdict: 'improve', reason: 'Der Knopf ist zu klein.', points: [{ place: 'page.css', text: 'Höhe auf 44 Pixel.' }] }, problem: null, current: true,
  memberName: null, verdict: 'improve', points: 1, seen: { files: 1, images: 0 }, unsent: false, ...change });
/** As the team server tells it to somebody else. */
const theirs = (change: Partial<TeamShownReview> = {}) => own({ memberName: 'Alex', reviewer: { id: '', name: '', kind: 'codex', model: 'gpt-test', effort: null }, files: [], seen: { files: 3, images: 1 }, ...change });
const check = (change: Partial<Check> = {}): Check => ({ projectId: 'project', cardId, missing: null, mixed: false, reviews: [], reviewer: { ...codex, effort: null }, testReviewer: { ...codex, effort: null }, reviewers: [codex, claude],
  surface: { size: 'larger', files: 4, lines: 300, models: 0, paths: ['page.css'] }, code: { files: 6, untested: 180 }, ...change });
let stamp = 0, root: Root, api: ReturnType<typeof vi.fn>, answer: Check, changed: ReturnType<typeof vi.fn<() => void>>;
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
  api = vi.fn(async (_input: TeamCheckRequest) => answer);
  Object.defineProperty(window, 'studio', { configurable: true, value: { teamCardCheck: api } });
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
});
afterEach(async () => { await act(async () => root.unmount()); vi.useRealTimers(); vi.unstubAllGlobals(); });

it('says every refusal in the language of the app', () => {
  for (const refusal of [...Object.keys(designReviewMessages), ...Object.values(MISSING_TEAM_WORK), ...Object.values(TEAM_REVIEW_MESSAGES), 'Die Beschreibung dieser Karte ist geschützt. Ohne sie lässt sich die Arbeit nicht prüfen.'])
    for (const language of ['en', 'fr', 'zh-CN', 'ru'] as const) expect(designReviewText.message(language, new Error(refusal)), refusal).not.toMatch(/Karte|Prüf|prüf|Gerät|Teamserver|Agent[ .]hat/);
});

describe('a review of work on a team card', () => {
  it('says what the reviewer gets, that the team sees the result, and starts with one click', async () => {
    await show(check());
    const design = part('Änderung am Design');
    expect(design.textContent).toContain('4 Designdateien geändert, 300 Zeilen.');
    expect(design.textContent).toContain('Codex bekommt nur den Kartentext, die Gestaltungsregeln, die geänderten Designdateien und das Bild des Agenten, falls es eines gibt. Geändert wird nichts. Das Team sieht das Ergebnis.');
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
    expect(tests.textContent).toContain('Codex bekommt nur den Kartentext, den geänderten Code und die Namen der vorhandenen Tests. Ausgeführt und geändert wird nichts. Das Team sieht das Ergebnis.');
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
    expect(design.textContent).toContain('Claude Code bekommt nur');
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
