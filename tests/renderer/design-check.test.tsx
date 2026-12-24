// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CardDesignCheck } from '../../src/renderer/components/CardDesignCheck';
import { DesignCheckSettings } from '../../src/renderer/components/DesignCheckSettings';
import type { CardDesignCheck as Check, DesignCheckRequest, DesignCheckSettingsView } from '../../src/shared/design-check';

const projectId = 'project', cardId = 'card';
let root: Root, api: ReturnType<typeof vi.fn>;
const check = (change: Partial<Check> = {}): Check => ({ cardId, projectId, missing: null, mixed: false, earlier: false, declined: false, fingerprint: 'a', review: null, next: null, pages: null, images: [], testReview: null, team: [], testReviewer: null, correctable: [], test: null, testable: null, reviewer: null, reviewers: [],
  decision: { action: 'suggest', reason: 'larger' }, surface: { size: 'larger', files: 4, lines: 300, models: 0, paths: ['a.css', 'b.css', 'c.tsx', 'd.html'] }, ...change });
const view = (change: Partial<DesignCheckSettingsView> = {}): DesignCheckSettingsView => ({ projectId, revision: 2, mode: 'suggest', reviewer: null, testReviewer: null, ownTestReviewer: false, reviewers: [],
  settings: { mode: null, rules: { also: ['src/gui/'], except: [] }, limits: { files: 3, lines: 120 }, rework: 'once', perDay: 10, pages: null, tests: null, testReview: 'any' }, pages: { state: 'none', preview: null }, tests: { state: 'off', script: null, command: null, scripts: [] }, ...change });
const text = () => document.body.textContent!.replace(/\u00a0/g, ' ');
const button = (name: string) => [...document.querySelectorAll('button')].find(item => item.textContent === name);
const press = (name: string) => act(async () => button(name)!.click());
const type = (selector: string, value: string) => act(async () => {
  const field = document.querySelector<HTMLInputElement>(selector)!;
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, value);
  field.dispatchEvent(new Event(field.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
});

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  api = vi.fn();
  Object.defineProperty(window, 'studio', { configurable: true, value: { designCheck: api } });
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
});
afterEach(async () => { await act(async () => root.unmount()); vi.unstubAllGlobals(); });

describe('what changed on the surface, shown at the card', () => {
  const plan = vi.fn(), seen = vi.fn();
  const show = async (answer: Check | Error, props: { assigned?: boolean; writable?: boolean } = {}) => {
    plan.mockClear(); seen.mockClear();
    if (answer instanceof Error) api.mockRejectedValue(answer); else api.mockResolvedValue(answer);
    await act(async () => root.render(<CardDesignCheck projectId={projectId} cardId={cardId} stamp="1" assigned={false} writable onPlan={plan} onCheck={seen} {...props} />));
  };

  it('offers the review after larger work and leaves the choice to the person', async () => {
    await show(check());
    expect(text()).toContain('4 Designdateien geändert, 300 Zeilen.');
    expect(text()).toContain('Eine Designprüfung lohnt sich.');
    await press('Design vormerken');
    expect(plan).toHaveBeenCalledOnce();
    expect(api.mock.calls.map(([input]) => (input as DesignCheckRequest).action)).toEqual(['card']);
    expect(seen).toHaveBeenLastCalledWith(expect.objectContaining({ cardId }));
  });

  it('keeps quiet about a review for small work, and without a design file', async () => {
    await show(check({ decision: { action: 'image', reason: 'small' }, surface: { size: 'small', files: 1, lines: 1, models: 0, paths: ['a.css'] } }));
    expect(text()).toContain('1 Designdatei geändert, 1 Zeile.');
    expect(button('Design vormerken')).toBeUndefined();
    await act(async () => root.unmount()); root = createRoot(document.getElementById('root')!);
    await show(check({ decision: { action: 'none', reason: 'no-surface' }, surface: { size: 'none', files: 0, lines: 0, models: 0, paths: [] } }));
    expect(text()).toContain('Keine Designdateien geändert.');
    expect(document.querySelector('details')).toBeNull();
  });

  it('shows nothing before the first run', async () => {
    await show(check({ missing: 'no-run', surface: null, decision: { action: 'none', reason: 'unreadable' } }));
    expect(document.querySelector('section')).toBeNull();
  });

  it('says that the agent still works, that Git gave no answer, and that others worked there too', async () => {
    await show(check({ missing: 'running', surface: null, decision: { action: 'none', reason: 'unreadable' } }));
    expect(text()).toContain('sobald der Agent fertig ist');
    await act(async () => root.unmount()); root = createRoot(document.getElementById('root')!);
    await show(check({ missing: 'unreadable', surface: null, decision: { action: 'none', reason: 'unreadable' } }));
    expect(text()).toContain('lässt sich nicht aus Git lesen');
    await act(async () => root.unmount()); root = createRoot(document.getElementById('root')!);
    await show(check({ mixed: true }));
    expect(text()).toContain('nicht sicher von dieser Karte');
  });

  it('says that earlier runs are missing, most of all when the last ones changed no design', async () => {
    await show(check({ earlier: true, surface: { size: 'none', files: 0, lines: 0, models: 0, paths: [] }, decision: { action: 'none', reason: 'no-surface' } }));
    expect(text()).toContain('Keine Designdateien geändert.');
    expect(text()).toContain('Frühere Läufe dieser Karte sind hier nicht enthalten.');
  });

  it('reads again by itself until the agent has finished', async () => {
    vi.useFakeTimers();
    try {
      await show(check({ missing: 'running', surface: null, decision: { action: 'none', reason: 'unreadable' } }));
      api.mockResolvedValue(check());
      await act(async () => vi.advanceTimersByTimeAsync(12_000));
      expect(text()).toContain('4 Designdateien');
      await act(async () => vi.advanceTimersByTimeAsync(60_000));
      expect(api).toHaveBeenCalledTimes(2);
    } finally { vi.useRealTimers(); }
  });

  it('counts files it does not name', async () => {
    await show(check({ surface: { size: 'larger', files: 20, lines: 200, models: 1, paths: Array.from({ length: 8 }, (_, index) => `part-${index}.css`) } }));
    expect(document.querySelectorAll('details li')).toHaveLength(9);
    expect(text()).toContain('und 12 weitere');
    expect(text()).toContain('1 neues 3D-Modell.');
  });

  it('remembers a no for this card and takes it back', async () => {
    await show(check());
    api.mockResolvedValue(check({ declined: true, decision: { action: 'none', reason: 'declined' } }));
    await press('Hier nicht nötig');
    expect(api).toHaveBeenLastCalledWith({ action: 'decline', projectId, cardId, declined: true });
    expect(text()).toContain('keine Designprüfung gewünscht');
    expect(button('Design vormerken')).toBeUndefined();
    api.mockResolvedValue(check());
    await press('Wieder vorschlagen');
    expect(api).toHaveBeenLastCalledWith({ action: 'decline', projectId, cardId, declined: false });
    expect(button('Design vormerken')).toBeDefined();
  });

  it('offers no second reviewer and no choice to a reader', async () => {
    await show(check(), { assigned: true });
    expect(button('Design vormerken')).toBeUndefined();
    expect(text()).not.toContain('lohnt sich');
    await act(async () => root.unmount()); root = createRoot(document.getElementById('root')!);
    await show(check(), { writable: false });
    expect(document.querySelector('button')).toBeNull();
  });

  it('drops an answer that belongs to another card', async () => {
    let answer!: (value: Check) => void;
    api.mockReturnValueOnce(new Promise(resolve => { answer = resolve; }));
    await act(async () => root.render(<CardDesignCheck projectId={projectId} cardId="first" stamp="1" assigned={false} writable onPlan={plan} onCheck={seen} />));
    api.mockResolvedValue(check({ cardId: 'second', surface: { size: 'larger', files: 7, lines: 700, models: 0, paths: ['x.css'] } }));
    await act(async () => root.render(<CardDesignCheck projectId={projectId} cardId="second" stamp="1" assigned={false} writable onPlan={plan} onCheck={seen} />));
    await act(async () => answer(check({ cardId: 'first' })));
    expect(text()).toContain('7 Designdateien');
  });

  it('shows a failed read without a made-up result', async () => {
    await show(new Error("Error invoking remote method 'studio:designCheck': Error: Diese Karte gehört zu einem anderen Projekt."));
    expect(document.querySelector('[role=alert]')!.textContent).toBe('Diese Karte gehört zu einem anderen Projekt.');
    expect(text()).not.toContain('Designdateien');
  });
});

describe('what counts as design in this project', () => {
  const reviewer = { id: 'codex', name: 'Codex', kind: 'codex', model: null, effort: null };
  const show = async (answer = view()) => {
    api.mockResolvedValue(answer);
    await act(async () => root.render(<DesignCheckSettings projectId={projectId} />));
  };

  it('saves the choice at once, over the version that was shown', async () => {
    await show();
    api.mockResolvedValue(view({ revision: 3, mode: 'off', settings: { ...view().settings, mode: 'off' } }));
    await type('select', 'off');
    expect(api).toHaveBeenLastCalledWith({ action: 'save', projectId, revision: 2, settings: { ...view().settings, mode: 'off' } });
    expect(document.querySelector('select')!.value).toBe('off');
    expect(document.querySelector('input[type=number]')).toBeNull();
  });

  it('starts by itself only once somebody can review, and says so', async () => {
    const options = () => [...document.querySelectorAll<HTMLOptionElement>('.design-check-mode option')].map(({ value, disabled }) => [value, disabled]);
    await show();
    expect(options()).toEqual([['larger', true], ['any', true], ['suggest', false], ['off', false]]);
    expect(text()).toContain('Von selbst startet erst etwas, wenn du gewählt hast, wer prüft.');
    expect(document.querySelector('[name=rework]')).toBeNull();
    await act(async () => root.unmount()); root = createRoot(document.getElementById('root')!);
    await show(view({ mode: 'larger', reviewer }));
    expect(options().every(([, disabled]) => !disabled)).toBe(true);
    expect(document.querySelector<HTMLSelectElement>('.design-check-mode select')!.value).toBe('larger');
    expect(text()).toContain('Karten mit dem Prüfer oder Label „Design“ werden immer geprüft. Jede Prüfung zählt als laufender Agent.');
    expect(text()).not.toContain('Von selbst startet');
  });

  it('asks for a size only where it decides', async () => {
    for (const [mode, sized] of [['larger', true], ['suggest', true], ['any', false]] as const) {
      await show(view({ mode, reviewer, settings: { ...view().settings, mode } }));
      expect(Boolean(document.querySelector('input[name=files]')), mode).toBe(sized);
      await act(async () => root.unmount()); root = createRoot(document.getElementById('root')!);
    }
  });

  it('sets what follows from the points at once, and the number for a day with a click', async () => {
    await show(view({ mode: 'larger', reviewer }));
    await type('select[name=rework]', 'ask');
    expect(api).toHaveBeenLastCalledWith({ action: 'save', projectId, revision: 2, settings: { ...view().settings, rework: 'ask' } });
    await type('input[name=perDay]', '3');
    await press('Speichern');
    expect(api).toHaveBeenLastCalledWith({ action: 'save', projectId, revision: 2, settings: { ...view().settings, perDay: 3 } });
  });

  it('saves folders and limits together with one click', async () => {
    await show();
    expect(button('Speichern')).toBeUndefined();
    await type('textarea[name=also]', 'src/gui/\n\n src/menus/ ');
    await type('textarea[name=except]', '*.stories.tsx');
    await type('input[name=files]', '5');
    api.mockResolvedValue(view({ revision: 3 }));
    await press('Speichern');
    expect(api).toHaveBeenLastCalledWith({ action: 'save', projectId, revision: 2,
      settings: { mode: null, rules: { also: ['src/gui/', 'src/menus/'], except: ['*.stories.tsx'] }, limits: { files: 5, lines: 120 }, rework: 'once', perDay: 10, pages: null, tests: null, testReview: 'any' } });
    expect(button('Speichern')).toBeUndefined();
    expect(document.querySelector('.design-check-settings:not(.card-test-settings) [role=status]')!.textContent).toBe('Gespeichert');
  });

  it('discards what was typed', async () => {
    await show();
    await type('input[name=lines]', '9');
    await press('Verwerfen');
    expect(document.querySelector<HTMLInputElement>('input[name=lines]')!.value).toBe('120');
    expect(api).toHaveBeenCalledOnce();
  });

  it('keeps what was typed when saving fails, and says why', async () => {
    await show();
    await type('textarea[name=also]', '../other/');
    api.mockRejectedValueOnce(new Error('Designdateien: Bis zu 30 Ordner, Endungen oder Muster mit höchstens 200 Zeichen angeben.'));
    await press('Speichern');
    expect(document.querySelector('[role=alert]')!.textContent).toContain('Bis zu 30 Ordner');
    expect(document.querySelector<HTMLTextAreaElement>('textarea[name=also]')!.value).toBe('../other/');
  });

  it('continues from the newest version after somebody else saved', async () => {
    await show();
    await type('input[name=files]', '5');
    api.mockRejectedValueOnce(new Error('Die Einstellung zur Designprüfung wurde inzwischen geändert. Bitte neu laden.'));
    api.mockResolvedValue(view({ revision: 7 }));
    await press('Speichern');
    await press('Speichern');
    expect(api).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'save', revision: 7 }));
  });
});
