// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { CardDesignCheck } from '../../src/renderer/components/CardDesignCheck';
import { DesignCheckSettings } from '../../src/renderer/components/DesignCheckSettings';
import { DesignReviewResult } from '../../src/renderer/components/DesignReviewResult';
import { designReviewMessages, designReviewText } from '../../src/renderer/components/design-review-language';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { CardDesignCheck as Check, DesignCheckRequest, DesignCheckSettingsView } from '../../src/shared/design-check';
import type { DesignReview, ReviewProblem } from '../../src/shared/design-review';
import type { TeamShownReview } from '../../src/shared/team-card-check';

const projectId = 'project', cardId = 'card';
const codex = { id: 'codex', name: 'Codex', kind: 'codex', model: 'gpt-test' }, claude = { id: 'claude', name: 'Claude Code', kind: 'claude', model: null };
const review = (change: Partial<DesignReview> = {}): DesignReview => ({ kind: 'design', test: null, id: 'r', origin: 'person', follows: false, rework: null, state: 'done', startedAt: '2026-12-23T10:00:00.000Z', finishedAt: '2026-12-23T10:01:00.000Z',
  reviewer: { ...codex, effort: null }, files: [{ path: 'page.css', seen: 'whole' }], images: [], page: null, answer: { verdict: 'fits', reason: 'Alles passt.', points: [] }, problem: null, current: true, ...change });
const check = (change: Partial<Check> = {}): Check => ({ cardId, projectId, missing: null, mixed: false, earlier: false, declined: false, fingerprint: 'a', review: null, team: [], next: null, pages: null, images: [], testReview: null, testReviewer: null, correctable: [], test: null, testable: null, reviewer: { ...codex, effort: null }, reviewers: [codex, claude],
  decision: { action: 'suggest', reason: 'larger' }, surface: { size: 'larger', files: 4, lines: 300, models: 0, paths: ['page.css'] }, ...change });
let root: Root, api: ReturnType<typeof vi.fn>, answer: Check, marks: unknown[], started: Mock<() => void>, plan: Mock<() => void>;
const text = () => document.body.textContent!.replace(/\u00a0/g, ' ');
const button = (name: string) => [...document.querySelectorAll('button')].find(item => item.textContent === name);
const press = (name: string) => act(async () => button(name)!.click());
const sent = (action: string) => api.mock.calls.map(([input]) => input as DesignCheckRequest).filter(input => input.action === action);
const show = async (next: Check, props: { assigned?: boolean; writable?: boolean } = {}) => {
  answer = next;
  await act(async () => root.render(<CardDesignCheck projectId={projectId} cardId={cardId} stamp={String(++stamp)} assigned={false} writable onPlan={plan} onStarted={started} {...props} />));
};

let stamp = 0;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  marks = []; started = vi.fn(); plan = vi.fn();
  api = vi.fn(async (input: DesignCheckRequest) => input.action === 'reviews' ? marks : answer);
  Object.defineProperty(window, 'studio', { configurable: true, value: { designCheck: api } });
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
});
afterEach(async () => { await act(async () => root.unmount()); vi.useRealTimers(); vi.unstubAllGlobals(); });

it('says every refusal in the language of the app', () => {
  for (const refusal of [...Object.keys(designReviewMessages), 'Projekt ist sicher angehalten. Erst das Projekt bewusst fortsetzen.', 'Obergrenze dieses Geräts erreicht: 2 von 2 Plätzen belegt.',
    'Modellübergabe gesperrt: Beschreibung, Zeile 1 (API-Schlüssel). Inhalt prüfen oder bereinigen und erneut starten.', 'Diese Karte gehört zu einem anderen Projekt.'])
    for (const language of ['en', 'fr', 'zh-CN', 'ru'] as const) expect(designReviewText.message(language, new Error(refusal)), refusal).not.toMatch(/Karte|Prüfer|Projekt|Gerät|gesperrt|prüf|beendet/i);
});

describe('starting a design review at the card', () => {
  it('says what the reviewer gets and starts with one click', async () => {
    await show(check());
    expect(text()).toContain('Codex liest den Kartentext, deine Nachrichten an der Karte, den Bericht des Agenten, die Gestaltungsregeln, die geänderten Designdateien und Bilder der Seite. Geändert wird nichts.');
    expect(document.querySelector('select')).toBeNull();
    answer = check({ review: review({ state: 'running', answer: null, finishedAt: null }) });
    await press('Jetzt prüfen');
    expect(sent('review')).toEqual([{ action: 'review', projectId, cardId, language: 'de' }]);
    expect(started).toHaveBeenCalledOnce();
    expect(text()).toContain('Codex prüft seit');
    expect(button('Jetzt prüfen')).toBeUndefined();
  });

  it('asks once who reviews when nobody was chosen', async () => {
    await show(check({ reviewer: null }));
    expect(button('Jetzt prüfen')!.disabled).toBe(true);
    const select = document.querySelector('select')!;
    expect([...select.options].map(option => option.textContent)).toEqual(['Bitte wählen', 'Codex · gpt-test', 'Claude Code']);
    await act(async () => { select.value = 'claude'; select.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(text()).toContain('Claude Code liest den Kartentext');
    await press('Jetzt prüfen');
    expect(sent('review')).toEqual([{ action: 'review', projectId, cardId, language: 'de', agentId: 'claude' }]);
  });

  it('takes the only possible reviewer without asking', async () => {
    await show(check({ reviewer: null, reviewers: [claude] }));
    expect(document.querySelector('select')).toBeNull();
    await press('Jetzt prüfen');
    expect(sent('review')[0]).toMatchObject({ agentId: 'claude' });
  });

  it('can only plan the review when no agent on this device can do it', async () => {
    await show(check({ reviewer: null, reviewers: [] }));
    expect(button('Jetzt prüfen')).toBeUndefined();
    expect(text()).toContain('Prüfen können Codex und Claude Code.');
    await press('Design vormerken');
    expect(plan).toHaveBeenCalledOnce();
  });

  it('shows why a start was refused and keeps the rest', async () => {
    await show(check());
    api.mockRejectedValueOnce(new Error("Error invoking remote method 'studio:designCheck': Error: Auf dieser Karte arbeitet gerade ein Agent."));
    await press('Jetzt prüfen');
    expect(document.querySelector('[role=alert]')!.textContent).toContain('Auf dieser Karte arbeitet gerade ein Agent.');
    expect(text()).toContain('4 Designdateien geändert');
    expect(button('Jetzt prüfen')!.disabled).toBe(false);
    expect(started).not.toHaveBeenCalled();
  });

  it('offers nothing where nobody may write, where nothing visible changed and where reviews are off', async () => {
    await show(check(), { writable: false });
    expect(document.querySelectorAll('button')).toHaveLength(0);
    const quiet = { size: 'none' as const, files: 0, lines: 0, models: 0, paths: [] };
    for (const [next, assigned, expected] of [
      [check({ surface: quiet, decision: { action: 'none', reason: 'no-surface' } }), false, false],
      [check({ surface: quiet, decision: { action: 'none', reason: 'no-surface' } }), true, true],
      [check({ decision: { action: 'none', reason: 'off' } }), false, false],
      [check({ decision: { action: 'none', reason: 'off' } }), true, true],
      [check({ missing: 'running', surface: null }), true, false],
      [check({ declined: true, decision: { action: 'none', reason: 'declined' } }), false, false],
    ] as const) {
      await act(async () => root.unmount()); root = createRoot(document.getElementById('root')!);
      await show(next, { assigned });
      expect(Boolean(button('Jetzt prüfen'))).toBe(expected);
    }
  });
});

describe('the reviewer in the project settings', () => {
  const view = (change: Partial<DesignCheckSettingsView> = {}): DesignCheckSettingsView => ({ projectId, revision: 2, mode: 'suggest', reviewer: null, testReviewer: null, ownTestReviewer: false, reviewers: [codex, claude],
    settings: { mode: null, rules: { also: [], except: [] }, limits: { files: 3, lines: 120 }, rework: 'once', perDay: 10, pages: null, tests: null, testReview: 'any' }, pages: { state: 'none', preview: null }, tests: { state: 'off', script: null, command: null, scripts: [] }, ...change });
  const set = (selector: string, value: string) => act(async () => {
    const field = document.querySelector<HTMLInputElement>(selector)!;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event(field.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  });
  const settings = async (next: DesignCheckSettingsView) => {
    api.mockImplementation(async () => next);
    Object.assign(window.studio, { codexModels: async () => [{ id: 'gpt-test', efforts: ['low', 'high'] }] });
    await act(async () => root.render(<DesignCheckSettings projectId={projectId} />));
  };

  it('saves the agent together with its model and level', async () => {
    await settings(view());
    await set('select[name=reviewer]', 'claude');
    await set('.agent-setup-model input', 'claude-test');
    await set('.agent-setup-level input[type=range]', '3');
    const saved = view({ revision: 3, reviewer: { ...claude, model: 'claude-test', effort: 'high' } });
    api.mockImplementation(async () => saved);
    await press('Speichern');
    expect(api).toHaveBeenLastCalledWith({ action: 'save', projectId, revision: 2, settings: view().settings, reviewer: { agentId: 'claude', model: 'claude-test', effort: 'high' } });
    expect(button('Speichern')).toBeUndefined();
    expect(text()).toContain('Gespeichert');
    // Model and level belong to the agent before.
    await set('select[name=reviewer]', 'codex');
    expect(document.querySelector<HTMLInputElement>('.agent-setup-model input')!.value).toBe('');
    expect(text()).not.toContain('Gespeichert');
    await set('select[name=reviewer]', '');
    await press('Speichern');
    expect(api).toHaveBeenLastCalledWith(expect.objectContaining({ revision: 3, reviewer: null }));
  });

  it('does not touch the reviewer when something else is saved', async () => {
    await settings(view({ reviewer: { ...codex, effort: null, model: null } }));
    await set('select[name=mode]', 'off');
    expect(api.mock.lastCall![0]).not.toHaveProperty('reviewer');
    expect(document.querySelector<HTMLSelectElement>('select[name=reviewer]')!.value).toBe('codex');
  });

  it('says what is missing when no agent on this device can review', async () => {
    await settings(view({ reviewers: [] }));
    expect(document.querySelector('select[name=reviewer]')).toBeNull();
    expect(text()).toContain('Prüfen können Codex und Claude Code.');
  });
});

describe('a running review', () => {
  it('asks quietly until it has ended and shows the answer by itself', async () => {
    vi.useFakeTimers();
    marks = [{ cardId, state: 'running', verdict: null, points: 0 }];
    await show(check({ review: review({ state: 'running', answer: null, finishedAt: null }) }));
    const before = sent('card').length;
    await act(async () => { await vi.advanceTimersByTimeAsync(3_000); });
    // Reading Git every few seconds would be wasteful.
    expect([sent('reviews').length, sent('card').length]).toEqual([1, before]);
    marks = [{ cardId, state: 'done', verdict: 'fits', points: 0 }]; answer = check({ review: review() });
    await act(async () => { await vi.advanceTimersByTimeAsync(3_000); });
    expect(text()).toContain('Passt');
    const asked = api.mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(9_000); });
    expect(api.mock.calls.length).toBe(asked);
  });

  it('can be stopped once', async () => {
    await show(check({ review: review({ state: 'running', answer: null, finishedAt: null }) }));
    await press('Prüfung stoppen');
    expect(sent('stop')).toEqual([{ action: 'stop', projectId, cardId }]);
    expect(button('Wird gestoppt …')!.disabled).toBe(true);
  });
});

describe('the answer of a review', () => {
  const improve = { verdict: 'improve' as const, reason: 'Der Preis ist schlecht lesbar.', points: [{ place: 'page.css', text: 'Grau auf Grau. Nimm die <b>Textfarbe</b>.' }, { place: null, text: 'Der leere Warenkorb fehlt.' }] };

  it('names the points as plain text, with the place, and never sounds like an approval', async () => {
    await show(check({ review: review({ answer: improve }) }), { assigned: true });
    expect(document.querySelector('.design-review h4')!.textContent).toBe('Nachbessern');
    expect(text()).toContain('Der Preis ist schlecht lesbar.');
    const points = [...document.querySelectorAll('.design-review ol > li')];
    expect(points.map(point => point.querySelector('code')?.textContent)).toEqual(['page.css', undefined]);
    expect(points[0]!.textContent).toContain('Nimm die <b>Textfarbe</b>.');
    expect(document.querySelector('.design-review b')).toBeNull();
    expect(text()).toContain('Das ist eine Einschätzung. Freigeben kannst nur du.');
    expect(text()).toContain('Codex · gpt-test');
    await press('Erneut prüfen');
    expect(sent('review')).toHaveLength(1);
  });

  it('says what the reviewer got and what was missing', async () => {
    await show(check({ review: review({ files: [{ path: 'a.css', seen: 'whole' }, { path: 'b.css', seen: 'part' }, { path: 'logo.png', seen: 'name' }, { path: 'c.html', seen: 'withheld' }] }) }));
    expect(text()).toContain('Ohne Bild der Seite geprüft, nur anhand der Dateien.');
    expect([...document.querySelectorAll('.design-review details li')].map(item => item.textContent)).toEqual(['a.css', 'b.css (gekürzt)', 'logo.png (nur der Name)',
      'c.html (zurückgehalten, enthält vermutlich Zugangsdaten oder einen privaten Pfad)']);
    await show(check({ review: review({ images: [{ name: 'page-1440x900.png', from: 'page', width: 1440, height: 900, takenAt: '2026-12-23T10:00:00.000Z' }] }) }));
    await act(async () => root.unmount()); root = createRoot(document.getElementById('root')!);
    await show(answer);
    expect(text()).not.toContain('Ohne Bild der Seite');
    expect(text()).toContain('Bild der Seite, 1440 × 900');
  });

  it('names a picture by what it shows, not by its file', async () => {
    await show(check({ review: review({ images: [{ name: 'page-430x860.png', from: 'page', width: 430, height: 860, takenAt: '2026-12-23T10:00:00.000Z' }],
      answer: { verdict: 'improve', reason: 'Zu blass.', points: [{ place: 'page-430x860.png', text: 'Der Hinweis ist kaum zu lesen.' }, { place: 'a.css', text: 'Der Abstand fehlt.' }] } }) }));
    expect([...document.querySelectorAll('.design-review ol li')].map(item => item.textContent)).toEqual(['Bild der Seite, 430 × 860Der Hinweis ist kaum zu lesen.', 'a.cssDer Abstand fehlt.']);
    expect([...document.querySelectorAll('.design-review ol code')].map(item => item.textContent)).toEqual(['a.css']);
  });

  it('says when the design has changed since, and nothing when that is unknown', async () => {
    await show(check({ review: review({ current: false }) }));
    expect(text()).toContain('Seit dieser Prüfung hat sich das Design geändert.');
    expect(text()).not.toMatch(/Designregeln v|Stilkarte v|Designvorgaben/);
    await act(async () => root.unmount()); root = createRoot(document.getElementById('root')!);
    await show(check({ review: review({ current: null }) }));
    expect(text()).not.toContain('Seit dieser Prüfung');
  });

  it('distinguishes new guidance from a design change even when no rules applied before', async () => {
    await show(check({ review: review({ current: false, guidance: { rules: null, style: null, current: false } }) }));
    expect(text()).toContain('Seit dieser Prüfung haben sich die Designvorgaben geändert.');
    expect(text()).not.toMatch(/Designregeln v|Stilkarte v|hat sich das Design geändert/);
  });

  it('shows only the versions used for this local design review', async () => {
    for (const [rules, style, expected] of [[4, null, 'Designregeln v4'], [null, 8, 'Stilkarte v8']] as const) {
      await act(async () => root.render(<DesignReviewResult stopping={false} review={review({ guidance: { rules, style, current: true } })} />));
      expect(document.querySelector('.design-review-by')!.textContent).toContain(expected);
      expect(text()).not.toMatch(rules == null ? /Designregeln v/ : /Stilkarte v/);
      expect(document.querySelector('.design-review-old')).toBeNull();
    }
  });

  it('keeps both reviewed versions visible alongside the localized warning', async () => {
    const result = review({ current: false, guidance: { rules: 4, style: 8, current: false } });
    for (const [language, versions, warning] of [
      ['de', 'Designregeln v4 · Stilkarte v8', 'Designvorgaben'],
      ['en', 'Design rules v4 · Style card v8', 'design guidelines'],
      ['fr', 'Règles de conception v4 · Fiche de style v8', 'consignes de design'],
      ['zh-CN', '设计规则 v4 · 风格卡 v8', '设计规范'],
      ['ru', 'Правила дизайна v4 · Карта стиля v8', 'требования к дизайну'],
    ] as const) {
      await act(async () => root.render(<UiLanguageContext.Provider value={language}>
        <DesignReviewResult review={result} stopping={false} />
      </UiLanguageContext.Provider>));
      expect(document.querySelector('.design-review-by')!.textContent).toContain(versions);
      expect(document.querySelectorAll('.design-review-old')).toHaveLength(1);
      expect(document.querySelector('.design-review-old')!.textContent).toContain(warning);
    }
  });

  it('does not pretend to have judged what it could not judge', async () => {
    await show(check({ review: review({ answer: { verdict: 'unclear', reason: 'Die Seite fehlt.', points: [] } }) }));
    expect(document.querySelector('.design-review h4')!.textContent).toBe('Konnte ich nicht prüfen');
  });

  it.each<[ReviewProblem, string]>([
    ['failed', 'Der Prüfer hat nicht geantwortet.'], ['timeout', 'nach fünf Minuten'], ['stopped', 'Die Prüfung wurde gestoppt.'], ['answer', 'nicht brauchbar'],
    ['lingering', 'nicht sauber beenden'], ['interrupted', 'während der Prüfung beendet'], ['changed', 'weitergearbeitet'],
  ])('explains the problem %s and can start again', async (problem, wording) => {
    await show(check({ review: review({ state: 'failed', answer: null, problem }) }));
    expect(document.querySelector('.design-review h4')!.textContent).toBe('Nicht geprüft');
    expect(text()).toContain(wording);
    expect(button('Erneut prüfen')!.disabled).toBe(false);
  });

  it('stays readable while an agent works on the card again', async () => {
    await show(check({ missing: 'running', surface: null, decision: { action: 'none', reason: 'unreadable' }, review: review({ answer: improve, current: null }) }));
    expect(text()).toContain('Der leere Warenkorb fehlt.');
    expect(button('Erneut prüfen')).toBeUndefined();
  });
});

describe('what follows by itself', () => {
  const improve = { verdict: 'improve' as const, reason: 'Schlecht lesbar.', points: [{ place: null, text: 'Nimm die Textfarbe.' }] };
  const again = async (next: Check, props = {}) => { await act(async () => root.unmount()); root = createRoot(document.getElementById('root')!); await show(next, props); };

  it('says that a review or its corrections wait for a place, without a second way to start them', async () => {
    await show(check({ next: 'review', decision: { action: 'review', reason: 'larger' } }));
    expect(text()).toContain('Die Prüfung startet von selbst, sobald ein Platz frei ist.');
    expect(button('Jetzt prüfen')).toBeUndefined();
    expect(button('Hier nicht nötig')).toBeDefined();
    await again(check({ next: 'rework', review: review({ origin: 'auto', answer: improve }) }), { assigned: true });
    expect(text()).toContain('Das Nachbessern startet von selbst, sobald ein Platz frei ist.');
    expect(button('Erneut prüfen')).toBeUndefined();
    // Between two answers the card may still name both.
    await again(check({ next: 'rework', correctable: ['design'], review: review({ origin: 'auto', answer: improve }) }), { assigned: true });
    expect(button('Nachbessern lassen')).toBeUndefined();
  });

  it('looks again until it has begun', async () => {
    vi.useFakeTimers();
    await show(check({ next: 'review' }));
    answer = check({ review: review({ state: 'running', answer: null, finishedAt: null, origin: 'auto' }) });
    await act(async () => vi.advanceTimersByTimeAsync(12_000));
    expect(text()).toContain('Codex prüft seit');
    expect(text()).not.toContain('sobald ein Platz frei ist');
  });

  it('says when the number for today is used up and still lets a person start', async () => {
    await show(check({ next: 'limit' }));
    expect(text()).toContain('Für heute ist die Zahl der Prüfungen erreicht, die von selbst starten.');
    await press('Jetzt prüfen');
    expect(sent('review')).toHaveLength(1);
  });

  it('hands the points over with one click', async () => {
    await show(check({ correctable: ['design'], review: review({ answer: improve }) }), { assigned: true });
    answer = check({ missing: 'running', surface: null, review: review({ answer: improve, rework: 'running' }) });
    await press('Nachbessern lassen');
    expect(sent('rework')).toEqual([{ action: 'rework', projectId, cardId }]);
    expect(text()).toContain('Der Agent arbeitet gerade an diesen Punkten.');
    expect(button('Nachbessern lassen')).toBeUndefined();
    await again(check({ correctable: ['design'], review: review({ answer: improve }) }), { writable: false });
    expect(button('Nachbessern lassen')).toBeUndefined();
  });

  it('says what became of the points', async () => {
    const done = { answer: improve, rework: 'done' as const };
    await show(check({ review: review({ ...done, current: false }) }), { assigned: true });
    expect(text()).toContain('Der Agent hat danach nachgebessert. Das Ergebnis ist noch nicht geprüft.');
    expect(text()).not.toContain('Seit dieser Prüfung hat sich');
    await again(check({ review: review({ ...done, current: true }) }), { assigned: true });
    expect(text()).toContain('Der Agent hat danach gearbeitet, am Design aber nichts geändert.');
    await again(check({ review: review({ ...done, current: null }) }), { assigned: true });
    expect(text()).toContain('Der Agent hat danach nachgebessert.');
    await again(check({ correctable: ['design'], review: review({ answer: improve, rework: 'failed' }) }), { assigned: true });
    expect(text()).toContain('Das Nachbessern ist gescheitert.');
    expect(button('Nachbessern lassen')).toBeDefined();
  });

  it('tells a second look and a start without a click', async () => {
    await show(check({ review: review({ origin: 'auto', follows: true }) }), { assigned: true });
    expect(text()).toContain('Nachgesehen wurden nur die Punkte der vorigen Prüfung.');
    expect(document.querySelector('.design-review-by')!.textContent).toContain('von selbst gestartet');
    await again(check({ review: review() }), { assigned: true });
    expect(text()).not.toContain('vorigen Prüfung');
    expect(text()).not.toContain('von selbst gestartet');
  });
});

describe('what the reviewer of a member said, on the device that holds the project', () => {
  const said = (change: Partial<TeamShownReview> = {}): TeamShownReview => ({ ...review(), memberName: 'Alex', reviewer: { id: '', name: '', kind: 'codex', model: 'gpt-test', effort: null }, files: [], answer: { verdict: 'improve', reason: 'Zu klein.', points: [{ place: null, text: 'Größer.' }] },
    verdict: 'improve', points: 1, seen: { files: 2, images: 1 }, unsent: false, ...change });
  it('shows it although no agent of this device has worked on the card', async () => {
    await show(check({ missing: 'no-run', surface: null, team: [said(), said({ id: 't', kind: 'test', test: { cause: 'asked', script: null, state: null, lines: null, output: null } })] }), { assigned: true });
    expect(document.querySelectorAll('.design-review')).toHaveLength(2);
    expect(text()).toContain('Zu klein.'); expect(text()).toContain('auf dem Gerät von Alex');
    expect(document.querySelector('.card-design-check button')).toBeNull();
    await show(check({ missing: 'no-run', surface: null }));
    expect(text()).toBe('');
  });
  it('keeps local design guidance out of team and test reviews', async () => {
    const guidance = { rules: 7, style: 2, current: false };
    const tests = review({ kind: 'test', guidance, current: false, test: { cause: 'asked', script: null, state: null, lines: null, output: null } });
    for (const result of [said({ current: false, guidance }), tests]) {
      await act(async () => root.render(<DesignReviewResult review={result} stopping={false} />));
      expect(text()).toContain(result.kind === 'test' ? 'Seit dieser Prüfung hat sich die Karte geändert.' : 'Seit dieser Prüfung wurde an der Karte weitergearbeitet.');
      expect(text()).not.toMatch(/Designregeln v|Stilkarte v|Designvorgaben/);
    }
  });

  it('shows it instead of an older one from here', async () => {
    await show(check({ review: review({ answer: { verdict: 'fits', reason: 'Früher war es gut.', points: [] } }), team: [said()] }));
    expect(text()).toContain('Zu klein.');
    expect(text()).not.toContain('Früher war es gut.');
  });
  it('hands no older points over once a member has gone on', async () => {
    const older = check({ review: review(), correctable: ['design'] });
    await show(older);
    expect(text()).toContain('Nachbessern lassen');
    await show({ ...older, fingerprint: 'b', team: [said()] });
    expect(text()).not.toContain('Nachbessern lassen');
  });
});
