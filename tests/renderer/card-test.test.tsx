// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CardDesignCheck } from '../../src/renderer/components/CardDesignCheck';
import { DesignCheckSettings } from '../../src/renderer/components/DesignCheckSettings';
import type { CardTest, TestApproval, TestProblem } from '../../src/shared/card-test';
import type { CardDesignCheck as Check, DesignCheckRequest, DesignCheckSettingsView } from '../../src/shared/design-check';

const projectId = 'project', cardId = 'card', fingerprint = 'a'.repeat(64);
const codex = { id: 'codex', name: 'Codex', kind: 'codex', model: null, effort: null };
const command = { name: 'test', steps: ['node prepare.js', 'vitest run'], fingerprint };
const test = (change: Partial<CardTest> = {}): CardTest => ({ id: 't', origin: 'auto', script: 'test', state: 'passed', problem: null, timeout: false, exitCode: 0, output: 'price ok', startedAt: '2026-12-23T10:00:00.000Z', finishedAt: '2026-12-23T10:01:00.000Z', current: true, ...change });
const check = (change: Partial<Check> = {}): Check => ({ cardId, projectId, missing: null, mixed: false, earlier: false, declined: false, fingerprint: 'w', review: null, next: null, pages: null, images: [], testReview: null, team: [], testReviewer: null, correctable: [],
  test: null, testable: command, reviewer: codex, reviewers: [codex], decision: { action: 'none', reason: 'no-surface' }, surface: { size: 'none', files: 0, lines: 0, models: 0, paths: [] }, ...change });
let root: Root, api: ReturnType<typeof vi.fn>, choose: ReturnType<typeof vi.fn>, answer: Check;
const text = () => document.body.textContent!.replace(/\u00a0/g, ' ');
const button = (name: string) => [...document.querySelectorAll('button')].find(item => item.textContent === name);
const press = (name: string) => act(async () => button(name)!.click());
const sent = (action: string) => api.mock.calls.map(([input]) => input as DesignCheckRequest).filter(input => input.action === action);
const part = () => document.querySelector('.card-test')!;
const show = async (next: Check, writable = true) => {
  answer = next;
  await act(async () => root.render(<CardDesignCheck projectId={projectId} cardId={cardId} stamp={JSON.stringify(next)} assigned={false} writable={writable} onPlan={vi.fn()} />));
};

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  api = vi.fn(async (input: DesignCheckRequest) => input.action === 'reviews' ? [] : answer);
  choose = vi.fn(async () => null);
  Object.defineProperty(window, 'studio', { configurable: true, value: { designCheck: api, setIntegrationTestScript: choose, codexModels: async () => [] } });
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
});
afterEach(async () => { await act(async () => root.unmount()); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('the test at the card', () => {
  it('shows the role model or profile default and the level before asking either reviewer', async () => {
    await show(check({ test: test({ state: 'failed' }), reviewers: [{ ...codex, model: 'gpt-profile' }],
      reviewer: { ...codex, model: 'gpt-design', effort: 'high' }, testReviewer: { ...codex, effort: 'medium' }, ownTestReviewer: true,
      surface: { size: 'larger', files: 3, lines: 150, models: 0, paths: ['a.css'] } }));
    expect(part().querySelector('.agent-setup')?.getAttribute('title')).toBe('Codex · gpt-profile · Medium');
    expect(document.querySelector('[data-review-kind="design"] .agent-setup')?.getAttribute('title')).toBe('Codex · gpt-design · High');
    expect(document.querySelector('select')).toBeNull();
    await press('Ursache suchen lassen');
    expect(sent('review')).toEqual([{ action: 'review', kind: 'test', projectId, cardId, language: 'de' }]);
  });

  it('asks before replacing an unavailable test reviewer even when one profile remains', async () => {
    await show(check({ test: test({ state: 'failed' }), ownTestReviewer: true }));
    const select = part().querySelector('select')!;
    expect(select.value).toBe('');
    expect(part().textContent).toContain('Profil nicht verfügbar. Wähle einen Prüfer.');
    expect(button('Ursache suchen lassen')!.disabled).toBe(true);
    await act(async () => { select.value = codex.id; select.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(part().textContent).not.toContain('Profil nicht verfügbar.');
    expect(part().querySelector('.agent-setup')?.getAttribute('title')).toBe('Codex · CLI-Standard');
    await press('Ursache suchen lassen');
    expect(sent('review')).toEqual([{ action: 'review', kind: 'test', projectId, cardId, agentId: codex.id, language: 'de' }]);
  });

  it('stays away where the project has no test, and offers the command where it has one', async () => {
    await show(check({ testable: null }));
    expect(document.querySelector('.card-test')).toBeNull();
    await show(check());
    expect(part().querySelector('h3')!.textContent).toBe('Test');
    expect([...part().querySelectorAll('code')].map(item => item.textContent)).toEqual(['npm run test', 'node prepare.js', 'vitest run']);
    await press('Test starten');
    expect(sent('test')).toEqual([{ action: 'test', projectId, cardId, fingerprint }]);
    await show(check({ fingerprint: 'read' }), false);
    expect(button('Test starten')).toBeUndefined();
  });

  it('says since when it runs, can be stopped, and looks again until it has ended', async () => {
    vi.useFakeTimers();
    await show(check({ test: test({ state: 'running', finishedAt: null, exitCode: null, output: '' }) }));
    expect(part().querySelector('[role=status]')!.textContent).toMatch(/npm run test läuft seit/);
    expect(button('Test starten')).toBeUndefined();
    await press('Test stoppen');
    expect(sent('stop-test')).toHaveLength(1);
    expect(button('Wird gestoppt …')!.disabled).toBe(true);
    const before = sent('card').length;
    answer = check({ test: test() });
    await act(async () => { await vi.advanceTimersByTimeAsync(4_000); });
    expect(sent('card').length).toBe(before + 1);
    expect(part().querySelector('h4')!.textContent).toBe('Bestanden');
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(sent('card').length).toBe(before + 1);
  });

  it('shows a failure with what the test wrote, as plain text', async () => {
    await show(check({ test: test({ state: 'failed', exitCode: 1, output: '<b>price</b>: expected 3' }), decision: { action: 'review', reason: 'larger' }, surface: { size: 'larger', files: 3, lines: 150, models: 0, paths: ['a.css'] } }));
    expect(part().querySelector('h4')!.textContent).toBe('Fehlgeschlagen');
    expect(part().querySelector('pre')!.textContent).toBe('<b>price</b>: expected 3');
    expect(part().querySelector('details')!.open).toBe(true);
    expect(part().textContent).toContain('Die Designprüfung startet deshalb nicht von selbst.');
    expect(button('Test erneut starten')).toBeDefined();
    await show(check({ test: test({ state: 'failed', exitCode: null, timeout: true, output: '' }) }));
    expect(part().textContent).toContain('Nach zehn Minuten beendet.');
    expect(part().querySelector('details')).toBeNull();
    expect(part().textContent).not.toContain('Designprüfung');
  });

  it('keeps the output of a passed test closed and says when it is out of date', async () => {
    await show(check({ test: test({ current: false }) }));
    expect(part().querySelector('details')!.open).toBe(false);
    expect(part().textContent).toContain('Seit diesem Test hat sich die Karte geändert.');
    expect(part().textContent).toContain('von selbst gestartet');
    await show(check({ test: test({ origin: 'person' }) }));
    expect(part().textContent).not.toContain('hat sich die Karte geändert');
    expect(part().textContent).not.toContain('von selbst gestartet');
  });

  it.each<[TestProblem, string]>([
    ['command', 'Diese Karte hat den Testbefehl geändert. Er läuft hier erst, wenn das Projekt denselben Befehl hat.'],
    ['copy', 'Der Test ließ sich nicht starten. Er braucht npm und eine Kopie der Karte aus Git.'],
    ['stopped', 'Der Test wurde gestoppt.'],
    ['interrupted', 'Branchloom wurde während des Tests beendet.'],
    ['changed', 'Auf der Karte wurde weitergearbeitet, bevor der Test fertig war.'],
  ])('says why there is no result: %s', async (problem, wording) => {
    await show(check({ test: test({ state: 'none', problem, exitCode: null, output: '' }) }));
    expect(part().querySelector('h4')!.textContent).toBe('Ohne Ergebnis');
    expect(part().textContent).toContain(wording);
  });

  it('says that it starts by itself, and does not say the same about the design', async () => {
    vi.useFakeTimers();
    await show(check({ next: 'test' }));
    expect(text()).toContain('Der Test startet von selbst, sobald ein Platz frei ist.');
    expect(text()).not.toContain('Die Prüfung startet von selbst');
    expect(button('Test starten')).toBeUndefined();
    answer = check({ test: test({ state: 'running', finishedAt: null, exitCode: null, output: '' }) });
    await act(async () => { await vi.advanceTimersByTimeAsync(12_000); });
    expect(text()).toContain('npm run test läuft seit');
  });

  it('is there as well when nothing about the design can be said', async () => {
    await show(check({ missing: 'no-run', testable: null, surface: null }));
    expect(document.querySelector('section')).toBeNull();
  });
});

describe('the test in the project settings', () => {
  const view = (tests: Partial<TestApproval> = {}, change: Partial<DesignCheckSettingsView> = {}): DesignCheckSettingsView => ({ projectId, revision: 2, mode: 'suggest', reviewer: null, testReviewer: null, ownTestReviewer: false, reviewers: [codex],
    settings: { mode: null, rules: { also: [], except: [] }, limits: { files: 3, lines: 120 }, rework: 'once', perDay: 10, pages: null, tests: null, testReview: 'any' },
    pages: { state: 'none', preview: null }, tests: { state: 'off', script: 'test', command, scripts: ['test', 'lint'], ...tests }, ...change });
  const place = () => document.querySelector('.card-test-settings')!;
  const box = () => place().querySelector<HTMLInputElement>('input[name=tests]');
  const picker = () => place().querySelector<HTMLSelectElement>('select[name=script]')!;
  const settings = async (next: DesignCheckSettingsView) => {
    api.mockImplementation(async () => next);
    await act(async () => root.render(<DesignCheckSettings projectId={projectId} />));
  };
  const saved = () => (sent('save').at(-1) as Extract<DesignCheckRequest, { action: 'save' }>).settings.tests;

  it('names everything that will run and saves exactly that', async () => {
    await settings(view());
    expect(place().querySelector('h4')!.textContent).toBe('Test nach der Arbeit');
    expect(box()!.checked).toBe(false);
    expect([...place().querySelectorAll('code')].map(item => item.textContent)).toEqual(['npm run test', 'node prepare.js', 'vitest run']);
    api.mockImplementation(async () => view({ state: 'on' }, { revision: 3 }));
    await act(async () => box()!.click());
    expect(saved()).toBe(fingerprint);
    expect(place().querySelector('[role=status]')!.textContent).toBe('Gespeichert');
    await act(async () => box()!.click());
    expect(saved()).toBe('off');
  });

  it('is asked for again once the command was changed, and can be switched off instead', async () => {
    await settings(view({ state: 'changed' }));
    expect(box()).toBeNull();
    expect(place().textContent).toContain('Der Testbefehl hat sich geändert. Von selbst läuft er erst, wenn du ihn neu freigibst.');
    await press('Neu freigeben');
    expect(saved()).toBe(fingerprint);
    await press('Nicht mehr von selbst');
    expect(saved()).toBe('off');
  });

  it('chooses another script of the project and reads the setting again', async () => {
    await settings(view());
    expect([...picker().options].map(option => option.textContent)).toEqual(['Kein Test', 'test', 'lint']);
    api.mockImplementation(async () => view({ script: 'lint', command: { name: 'lint', steps: ['eslint .'], fingerprint: 'b'.repeat(64) } }));
    await act(async () => { picker().value = 'lint'; picker().dispatchEvent(new Event('change', { bubbles: true })); });
    expect(choose).toHaveBeenCalledWith({ projectId, scriptName: 'lint' });
    expect(place().textContent).toContain('eslint .');
  });

  it('shows why another script is refused and keeps the old one', async () => {
    await settings(view());
    choose.mockRejectedValue(new Error('Disable automatic queue tests before changing their npm script.'));
    await act(async () => { picker().value = 'lint'; picker().dispatchEvent(new Event('change', { bubbles: true })); });
    expect(place().querySelector('[role=alert]')!.textContent).toContain('Schalte');
    expect(picker().value).toBe('test');
    expect(document.querySelectorAll('[role=alert]')).toHaveLength(1);
  });

  it('says what is missing instead of offering a switch that does nothing', async () => {
    await settings(view({ script: null, command: null, scripts: [] }));
    expect(picker()).toBeNull();
    expect(box()).toBeNull();
    expect(place().textContent).toContain('Dafür braucht das Projekt einen Befehl in seiner package.json, zum Beispiel „test“.');
    await act(async () => root.unmount()); root = createRoot(document.getElementById('root')!);
    await settings(view({ script: 'gone', command: null }));
    expect([...picker().options].map(option => option.textContent)).toEqual(['Kein Test', 'test', 'lint', 'gone']);
    expect(place().textContent).toContain('Diesen Befehl gibt es in der package.json nicht mehr.');
    expect(box()).toBeNull();
  });
});
