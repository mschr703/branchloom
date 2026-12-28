// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CardDesignCheck } from '../../src/renderer/components/CardDesignCheck';
import { DesignCheckSettings } from '../../src/renderer/components/DesignCheckSettings';
import type { CardTest } from '../../src/shared/card-test';
import type { CardDesignCheck as Check, DesignCheckRequest, DesignCheckSettingsView } from '../../src/shared/design-check';
import type { DesignReview, ReviewAnswer, ReviewedTest } from '../../src/shared/design-review';

const projectId = 'project', cardId = 'card', fingerprint = 'a'.repeat(64);
const codex = { id: 'codex', name: 'Codex', kind: 'codex', model: null, effort: null };
const claude = { id: 'claude', name: 'Claude Code', kind: 'claude', model: 'opus', effort: null };
const command = { name: 'test', steps: ['vitest run'], fingerprint };
const failed: CardTest = { id: 't', origin: 'auto', script: 'test', state: 'failed', problem: null, timeout: false, exitCode: 1, output: 'expected 3, got 4', startedAt: '2026-12-23T10:00:00.000Z', finishedAt: '2026-12-23T10:01:00.000Z', current: true };
const passed: CardTest = { ...failed, state: 'passed', exitCode: 0, output: 'ok' };
const improve: ReviewAnswer = { verdict: 'improve', reason: 'Die Summe zählt die Steuer doppelt.', points: [{ place: 'src/price.ts', text: 'Die Steuer nur einmal addieren.' }] };
const about: ReviewedTest = { cause: 'failed', script: 'test', state: 'failed', lines: null, output: 'whole' };
const review = (change: Partial<DesignReview> = {}): DesignReview => ({ id: 'r', kind: 'test', test: about, origin: 'auto', follows: false, rework: null, state: 'done', startedAt: '2026-12-23T10:02:00.000Z', finishedAt: '2026-12-23T10:03:00.000Z',
  reviewer: codex, files: [{ path: 'src/price.ts', seen: 'whole' }], images: [], page: null, answer: improve, problem: null, current: true, ...change });
const design = (change: Partial<DesignReview> = {}) => review({ id: 'd', kind: 'design', test: null, answer: { ...improve, reason: 'Zu blass.' }, ...change });
const check = (change: Partial<Check> = {}): Check => ({ cardId, projectId, missing: null, mixed: false, earlier: false, declined: false, fingerprint: 'w', review: null, testReview: null, team: [], next: null, pages: null, images: [], correctable: [],
  test: failed, testable: command, reviewer: codex, testReviewer: codex, reviewers: [codex, claude], decision: { action: 'none', reason: 'no-surface' }, surface: { size: 'none', files: 0, lines: 0, models: 0, paths: [] }, ...change });

let root: Root, api: ReturnType<typeof vi.fn>, answer: Check, turn = 0;
const part = () => document.querySelector('.card-test');
const other = () => document.querySelector('.card-design-check:not(.card-test)')!;
const buttons = (place: Element | null = part()) => [...place?.querySelectorAll('button') ?? []].map(item => item.textContent);
const press = (name: string, place: Element | null = part()) => act(async () => [...place!.querySelectorAll('button')].find(item => item.textContent === name)!.click());
const pick = (selector: string, value: string) => act(async () => { const field = document.querySelector<HTMLSelectElement>(selector)!; field.value = value; field.dispatchEvent(new Event('change', { bubbles: true })); });
const sent = (action: string) => api.mock.calls.map(([input]) => input as DesignCheckRequest).filter(input => input.action === action);
const show = async (next: Check, { writable = true, testerAssigned = false, onStarted = vi.fn() } = {}) => {
  answer = next;
  await act(async () => root.render(<CardDesignCheck projectId={projectId} cardId={cardId} stamp={String(turn++)} assigned={false} testerAssigned={testerAssigned} writable={writable} onPlan={vi.fn()} onStarted={onStarted} />));
  return onStarted;
};

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  api = vi.fn(async (input: DesignCheckRequest) => input.action === 'reviews' ? [] : answer);
  Object.defineProperty(window, 'studio', { configurable: true, value: { designCheck: api, codexModels: async () => [] } });
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
});
afterEach(async () => { await act(async () => root.unmount()); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('what somebody says about the test of a card', () => {
  it('stands below the test, names the cause and why it was looked at', async () => {
    await show(check({ testReview: review(), correctable: ['test'] }));
    const said = part()!.querySelector('.design-review')!;
    expect(said.querySelector('h4')!.textContent).toBe('Ursache gefunden');
    expect(said.querySelector('li')!.textContent).toBe('src/price.tsDie Steuer nur einmal addieren.');
    expect(said.textContent).toContain('von selbst gestartet, weil npm run test fehlschlug');
    expect(said.textContent).toContain('Das ist eine Einschätzung. Freigeben kannst nur du.');
    expect(said.textContent).not.toMatch(/Bild|Design/);
    expect(other().querySelector('.design-review')).toBeNull();
    await press('Nachbessern lassen');
    expect(sent('rework')).toEqual([{ action: 'rework', projectId, cardId }]);
  });

  it('hands no older points over once the reviewer of a member has looked at later work', async () => {
    await show(check({ testReview: review(), correctable: ['test'], team: [{ ...review({ id: 'm' }), memberName: 'Alex', verdict: 'improve', points: 1, seen: { files: 1, images: 0 }, unsent: false }] }));
    expect(part()!.textContent).toContain('auf dem Gerät von Alex');
    expect(buttons()).not.toContain('Nachbessern lassen');
  });

  it.each([
    ['failed', 'fits', 'Liegt nicht an dieser Karte'], ['failed', 'unclear', 'Ursache unklar'],
    ['missing', 'fits', 'Tests reichen aus'], ['missing', 'improve', 'Tests fehlen'], ['asked', 'improve', 'Tests fehlen'], ['missing', 'unclear', 'Konnte ich nicht prüfen'],
  ] as const)('says it in words that fit the question: %s, %s', async (cause, verdict, title) => {
    await show(check({ test: cause === 'failed' ? failed : passed, testReview: review({ test: { ...about, cause, state: cause === 'failed' ? 'failed' : 'passed', lines: cause === 'missing' ? 60 : null },
      answer: { verdict, reason: 'Ein Satz.', points: verdict === 'improve' ? improve.points : [] } }) }));
    expect(part()!.querySelector('.design-review h4')!.textContent).toBe(title);
    expect(part()!.textContent!.includes('weil 60 neue Zeilen Code ohne Test dazukamen')).toBe(cause === 'missing');
    expect(part()!.textContent!.includes('fehlschlug')).toBe(cause === 'failed');
  });

  it('looks like advice, and not like praise when the failure comes from elsewhere', async () => {
    const icon = async (cause: ReviewedTest['cause'], verdict: ReviewAnswer['verdict']) => {
      await show(check({ testReview: review({ test: { ...about, cause }, answer: { ...improve, verdict } }) }));
      return part()!.querySelector('.design-review h4 svg')!.classList;
    };
    expect(await icon('failed', 'fits')).toContain('lucide-info');
    expect(await icon('missing', 'fits')).toContain('lucide-thumbs-up');
    expect(await icon('failed', 'improve')).toContain('lucide-wrench');
  });

  it('does not get the color of the test above it', async () => {
    const rules = [...readFileSync('src/renderer/components/card-test.css', 'utf8').matchAll(/^([^{}@]*data-test-state=(?:failed|passed)[^{}]*)\{/gm)].map(([, selector]) => selector!.replace(':is(.review-body, .card-project-test) ', '').trim());
    expect(rules).toHaveLength(2);
    for (const test of [failed, passed]) {
      await show(check({ test, testReview: review() }));
      expect(rules.flatMap(rule => [...document.querySelectorAll(rule)])).toEqual([part()!.querySelector('h4 svg')]);
    }
  });

  it('says what went along, and that an output with a key stayed here', async () => {
    await show(check({ testReview: review({ origin: 'person', test: { ...about, output: 'withheld' }, files: [{ path: 'src/price.ts', seen: 'part' }] }) }));
    expect([...part()!.querySelectorAll('.design-review details li')].map(item => item.textContent)).toEqual([
      'Ausgabe von npm run test (zurückgehalten, enthält vermutlich Zugangsdaten oder einen privaten Pfad)', 'src/price.ts (gekürzt)']);
    expect(part()!.textContent).not.toContain('von selbst gestartet, weil');
  });

  it('is still there for a card whose test ran in the queue', async () => {
    await show(check({ test: null, testReview: review({ test: { ...about, script: 'verify' } }) }));
    expect(part()!.textContent).toContain('weil npm run verify fehlschlug');
  });

  it('says what became of the points and when the card has changed', async () => {
    for (const [rework, current, wording] of [['running', null, 'Der Agent arbeitet gerade an diesen Punkten.'], ['done', false, 'Der Agent hat danach nachgebessert.'], ['done', true, 'Der Agent hat danach gearbeitet, aber nichts geändert.'],
      ['failed', false, 'Das Nachbessern ist gescheitert.'], [null, false, 'Seit dieser Prüfung hat sich die Karte geändert.']] as const) {
      await show(check({ testReview: review({ rework, current }) }));
      expect(part()!.querySelector('.design-review-old')!.textContent).toBe(wording);
    }
  });
});

describe('asking somebody to look at the tests', () => {
  it('is offered after a failure, says what goes along and starts with one click', async () => {
    const onStarted = await show(check());
    expect(buttons()).toEqual(['Ursache suchen lassen', 'Test erneut starten']);
    expect(part()!.textContent).toContain('Codex liest den Kartentext, deine Nachrichten an der Karte, den Bericht des Agenten, die Änderung und die Ausgabe des Tests. Geändert wird nichts.');
    await press('Ursache suchen lassen');
    expect(sent('review')).toEqual([{ action: 'review', kind: 'test', projectId, cardId, language: 'de' }]);
    expect(onStarted).toHaveBeenCalledOnce();
  });

  it('does not promise an output that a test without a failure never gives away', async () => {
    for (const test of [passed, null]) {
      await show(check({ test }), { testerAssigned: true });
      expect(part()!.textContent).toContain('Codex liest den Kartentext, deine Nachrichten an der Karte, den Bericht des Agenten, die Änderung und die Namen der vorhandenen Tests. Geändert wird nichts.');
    }
  });

  it('does not ask for what has just been answered', async () => {
    const offered = async (change: Partial<Check>) => { await show(check(change), { testerAssigned: true }); return buttons()[0]; };
    expect(await offered({ testReview: review() })).toBe('Erneut prüfen');
    expect(await offered({ test: passed, testReview: review({ test: { ...about, cause: 'missing' } }) })).toBe('Erneut prüfen');
    // The answer was about something else, about older work, or there is none.
    expect(await offered({ testReview: review({ test: { ...about, cause: 'missing' } }) })).toBe('Ursache suchen lassen');
    expect(await offered({ test: passed, testReview: review() })).toBe('Tests prüfen lassen');
    expect(await offered({ testReview: review({ current: false }) })).toBe('Ursache suchen lassen');
    expect(await offered({ testReview: review({ state: 'failed', answer: null, problem: 'timeout' }) })).toBe('Ursache suchen lassen');
  });

  it('asks once who does it when nobody was chosen', async () => {
    await show(check({ reviewer: null, testReviewer: null }));
    const start = () => [...part()!.querySelectorAll('button')].find(item => item.textContent === 'Ursache suchen lassen')!;
    expect(start().disabled).toBe(true);
    await pick('.card-test select', 'claude');
    expect(start().disabled).toBe(false);
    await press('Ursache suchen lassen');
    expect(sent('review')).toEqual([{ action: 'review', kind: 'test', projectId, cardId, language: 'de', agentId: 'claude' }]);
  });

  it('stays away after a test that passed, unless the reviewer is on the card', async () => {
    await show(check({ test: passed }));
    expect(buttons()).toEqual(['Test erneut starten']);
    await show(check({ test: passed }), { testerAssigned: true });
    expect(buttons()).toEqual(['Tests prüfen lassen', 'Test erneut starten']);
    // Without a test command there is still something to look at.
    await show(check({ test: null, testable: null }), { testerAssigned: true });
    expect(buttons()).toEqual(['Tests prüfen lassen']);
    await show(check({ test: null, testable: null }));
    expect(part()).toBeNull();
  });

  it('offers nothing to a reader, during a run, or for a failure that is out of date', async () => {
    await show(check(), { writable: false });
    expect(buttons()).toEqual([]);
    await show(check({ missing: 'running', testable: null }), { testerAssigned: true });
    expect(buttons()).toEqual([]);
    await show(check({ test: { ...failed, current: false } }));
    expect(buttons()).toEqual(['Test erneut starten']);
    await show(check({ test: null, testable: null, missing: 'running' }), { testerAssigned: true });
    expect(part()).toBeNull();
  });

  it('says what is needed when no agent on this device can do it', async () => {
    await show(check({ reviewer: null, testReviewer: null, reviewers: [], test: null, testable: null }), { testerAssigned: true });
    expect(part()!.textContent).toContain('Prüfen können Codex und Claude Code.');
    expect(buttons()).toEqual([]);
  });

  it('runs in its own place, can be stopped, and shows the answer by itself', async () => {
    vi.useFakeTimers();
    await show(check({ testReview: review({ state: 'running', answer: null, finishedAt: null }) }));
    expect(part()!.querySelector('.design-review[role=status]')!.textContent).toContain('Codex prüft seit');
    expect(part()!.textContent).not.toContain('Seite wird');
    expect(buttons()).toEqual(['Prüfung stoppen', 'Test erneut starten']);
    await press('Prüfung stoppen');
    expect(sent('stop')).toHaveLength(1);
    expect(buttons()).toContain('Wird gestoppt …');
    answer = check({ testReview: review() });
    await act(async () => { await vi.advanceTimersByTimeAsync(3_100); });
    expect(part()!.querySelector('.design-review h4')!.textContent).toBe('Ursache gefunden');
  });
});

describe('what follows by itself', () => {
  it('is said once, where it belongs', async () => {
    await show(check({ next: 'test-review', decision: { action: 'review', reason: 'larger' }, surface: { size: 'larger', files: 3, lines: 150, models: 0, paths: ['a.css'] } }));
    expect(part()!.textContent).toContain('Die Prüfung startet von selbst, sobald ein Platz frei ist.');
    expect(other().textContent).not.toContain('startet von selbst');
    expect(part()!.textContent).not.toContain('Die Designprüfung startet deshalb nicht von selbst.');
    expect(buttons()).toEqual(['Test erneut starten']);
    expect(buttons(other())).not.toContain('Jetzt prüfen');
    await show(check({ next: 'review', test: passed }));
    expect(part()!.textContent).not.toContain('startet von selbst');
    expect(other().textContent).toContain('Die Prüfung startet von selbst, sobald ein Platz frei ist.');
    for (const [reviews, place] of [[{ testReview: review() }, part], [{ testReview: review(), review: design() }, other]] as const) {
      await show(check({ next: 'rework', ...reviews }));
      expect(document.body.textContent!.split('Das Nachbessern startet von selbst').length).toBe(2);
      expect(place()!.textContent).toContain('Das Nachbessern startet von selbst, sobald ein Platz frei ist.');
    }
  });

  it('hands the points of both reviews over with one button', async () => {
    await show(check({ testReview: review(), review: design(), correctable: ['test', 'design'] }));
    expect(buttons()).not.toContain('Nachbessern lassen');
    expect(buttons(other())).toContain('Alle Punkte nachbessern lassen');
    await press('Alle Punkte nachbessern lassen', other());
    expect(sent('rework')).toHaveLength(1);
    await show(check({ testReview: review({ rework: 'done' }), review: design(), correctable: ['design'] }));
    expect(buttons(other())).toContain('Nachbessern lassen');
  });
});

describe('who looks at the tests, and when, in the project settings', () => {
  const view = (change: Partial<DesignCheckSettingsView> = {}): DesignCheckSettingsView => ({ projectId, revision: 2, mode: 'larger', reviewer: codex, testReviewer: codex, ownTestReviewer: false, reviewers: [codex, claude],
    settings: { mode: null, rules: { also: [], except: [] }, limits: { files: 3, lines: 120 }, rework: 'once', perDay: 10, pages: null, tests: null, testReview: 'any' },
    pages: { state: 'none', preview: null }, tests: { state: 'off', script: 'test', command, scripts: ['test'] }, ...change });
  const place = () => document.querySelector('.card-test-settings')!;
  const both = () => document.querySelector('.review-both-settings');
  const field = (name: string) => document.querySelector<HTMLSelectElement>(`select[name=${name}]`);
  const settings = async (next: DesignCheckSettingsView) => {
    api.mockImplementation(async () => next);
    await act(async () => root.unmount()); root = createRoot(document.getElementById('root')!);
    await act(async () => root.render(<DesignCheckSettings projectId={projectId} />));
  };

  it('is saved at once with the rest as it was', async () => {
    await settings(view());
    expect([...field('testReview')!.options].map(option => option.textContent)).toEqual(['Bei Fehlschlag oder viel neuem Code ohne Test', 'Nur bei Fehlschlag', 'Aus']);
    await pick('select[name=testReview]', 'failed');
    expect(sent('save').at(-1)).toEqual({ action: 'save', projectId, revision: 2, settings: { ...view().settings, testReview: 'failed' } });
    expect(place().querySelector('[role=status]')!.textContent).toBe('Gespeichert');
  });

  it('goes to the design reviewer, or to somebody else on this device', async () => {
    await settings(view());
    expect([...field('testReviewer')!.options].map(option => option.textContent)).toEqual(['Wie bei der Designprüfung: Codex', 'Codex', 'Claude Code · opus']);
    expect(field('testReviewer')!.value).toBe('');
    await pick('select[name=testReviewer]', 'claude');
    expect(sent('save').at(-1)).toEqual({ action: 'save', projectId, revision: 2, settings: view().settings, testReviewer: 'claude', testLevel: { model: null, effort: null } });
    await settings(view({ testReviewer: claude, ownTestReviewer: true }));
    expect(field('testReviewer')!.value).toBe('claude');
    await pick('select[name=testReviewer]', '');
    expect(sent('save').at(-1)).toMatchObject({ testReviewer: null });
    await settings(view({ reviewer: null, testReviewer: null, mode: 'suggest' }));
    expect(field('testReviewer')!.options[0]!.textContent).toBe('Wie bei der Designprüfung: Noch niemand');
    expect(place().textContent).not.toContain('werden immer geprüft');
  });

  it('says that the reviewer on a card always counts, except when it is off', async () => {
    const wording = 'Karten mit dem Prüfer „Funktion“ werden immer geprüft.';
    await settings(view());
    expect(place().textContent).toContain(wording);
    await settings(view({ settings: { ...view().settings, testReview: 'off' } }));
    expect(place().textContent).not.toContain(wording);
    expect(field('testReviewer')).toBeNull();
  });

  it('is not there without an agent that can be limited to reading', async () => {
    await settings(view({ reviewers: [], reviewer: null, testReviewer: null }));
    expect(field('testReview')).toBeNull();
    expect(both()).toBeNull();
  });

  it('asks once for both reviews what follows and how many there are a day', async () => {
    await settings(view());
    expect(both()!.querySelector('h4')!.textContent).toBe('Für beide Prüfungen');
    expect(document.querySelectorAll('select[name=rework], input[name=perDay]')).toHaveLength(2);
    expect(both()!.contains(field('rework'))).toBe(true);
    await pick('select[name=rework]', 'ask');
    expect(sent('save').at(-1)).toMatchObject({ settings: { rework: 'ask' } });
    expect(both()!.querySelector('[role=status]')!.textContent).toBe('Gespeichert');
    // Only the tests are looked at, so it still counts.
    await settings(view({ mode: 'off' }));
    expect(both()).not.toBeNull();
    await settings(view({ mode: 'off', settings: { ...view().settings, testReview: 'off' } }));
    expect(both()).toBeNull();
    await settings(view({ reviewer: null, testReviewer: null, mode: 'suggest' }));
    expect(both()).toBeNull();
  });
});
