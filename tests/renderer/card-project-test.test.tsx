// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CardProjectTest } from '../../src/renderer/components/CardProjectTest';
import type { CardTest, TestApproval } from '../../src/shared/card-test';
import type { CardDesignCheck as Check, DesignCheckRequest } from '../../src/shared/design-check';

const projectId = 'project', cardId = 'card', fingerprint = 'a'.repeat(64);
const codex = { id: 'codex', name: 'Codex', kind: 'codex', model: null, effort: null };
const command = { name: 'test', steps: ['vitest run'], fingerprint };
const test = (change: Partial<CardTest> = {}): CardTest => ({ id: 't', origin: 'person', script: 'test', state: 'passed', problem: null, timeout: false, exitCode: 0, output: 'price ok', startedAt: '2026-12-23T10:00:00.000Z', finishedAt: '2026-12-23T10:01:00.000Z', current: true, ...change });
const check = (change: Partial<Check> = {}): Check => ({ cardId, projectId, missing: null, mixed: false, earlier: false, declined: false, fingerprint: 'w', review: null, next: null, pages: null, images: [], testReview: null, team: [], testReviewer: null, correctable: [],
  test: null, testable: command, reviewer: codex, reviewers: [codex], decision: { action: 'none', reason: 'no-surface' }, surface: { size: 'none', files: 0, lines: 0, models: 0, paths: [] }, ...change });
const unset: TestApproval = { state: 'off', script: null, command: null, scripts: ['build', 'test'] };
let root: Root, api: ReturnType<typeof vi.fn>, choose: ReturnType<typeof vi.fn>, answer: Check, tests: TestApproval, turn = 0;
const part = () => document.querySelector('.card-project-test');
const text = () => part()!.textContent!.replace(/\u00a0/g, ' ');
const button = (name: string) => [...document.querySelectorAll('button')].find(item => item.textContent === name);
const press = (name: string) => act(async () => button(name)!.click());
const sent = (action: string) => api.mock.calls.map(([input]) => input as DesignCheckRequest).filter(input => input.action === action);
const show = async (next: Check, change: { shared?: boolean; archived?: boolean } = {}) => {
  answer = next;
  await act(async () => root.render(<CardProjectTest projectId={projectId} cardId={cardId} stamp={String(++turn)} shared={false} archived={false} {...change} />));
};
const pick = (value: string) => act(async () => {
  const field = document.querySelector('select')!;
  field.value = value; field.dispatchEvent(new Event('change', { bubbles: true }));
});

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  tests = unset;
  api = vi.fn(async (input: DesignCheckRequest) => input.action === 'reviews' ? [] : input.action === 'settings' ? { tests } : answer);
  choose = vi.fn(async () => null);
  Object.defineProperty(window, 'studio', { configurable: true, value: { designCheck: api, setIntegrationTestScript: choose } });
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
});
afterEach(async () => { await act(async () => root.unmount()); vi.useRealTimers(); vi.unstubAllGlobals(); });

it('starts the chosen test with one click', async () => {
  tests = { state: 'off', script: 'test', command, scripts: ['test'] };
  await show(check());
  expect(part()!.querySelector('h3')!.textContent).toBe('Test');
  expect(text()).toContain('Läuft ohne KI-Modell in einer Kopie der Karte.');
  expect([...part()!.querySelectorAll('code')].map(item => item.textContent)).toEqual(['npm run test', 'vitest run']);
  await press('Test starten');
  expect(sent('test')).toEqual([{ action: 'test', projectId, cardId, fingerprint }]);
});

it('lets someone choose the command right there and starts nothing by that', async () => {
  await show(check({ testable: null }));
  expect(button('Test starten')).toBeUndefined();
  expect([...document.querySelectorAll('option')].map(item => item.textContent)).toEqual(['Kein Test', 'build', 'test']);
  tests = { ...unset, script: 'test', command };
  answer = check();
  await pick('test');
  expect(choose).toHaveBeenCalledWith({ projectId, scriptName: 'test' });
  expect(sent('test')).toHaveLength(0);
  expect(button('Test starten')).toBeDefined();
  // A wrong choice can still be changed until the first test.
  expect(document.querySelector('select')!.value).toBe('test');
  await show(check({ test: test() }));
  expect(document.querySelector('select')).toBeNull();
});

it('says why a command could not be chosen and keeps the choice as it was', async () => {
  choose.mockRejectedValue(new Error('Pause the project queue or disable automatic integration before changing its npm test script.'));
  await show(check({ testable: null }));
  await pick('test');
  expect(document.querySelector('[role=alert]')!.textContent).toBe('Pausiere die Projekt-Queue oder schalte die automatische Übernahme aus, bevor du ihr npm-Testskript änderst.');
  expect(document.querySelector('select')!.value).toBe('');
  expect(document.querySelector('select')!.disabled).toBe(false);
});

it('names what is missing instead of standing empty', async () => {
  tests = { ...unset, scripts: [] };
  await show(check({ testable: null }));
  expect(text()).toContain('Dafür braucht das Projekt einen Befehl in seiner package.json');
  await show(check());
  tests = { ...unset, script: 'pruefen' };
  await show(check({ testable: null }));
  expect(text()).toContain('Diesen Befehl gibt es in der package.json nicht mehr.');
  await show(check({ missing: 'no-run', testable: null }));
  expect(text()).toContain('sobald ein Agent an dieser Karte gearbeitet hat');
  await show(check({ missing: 'running', testable: null }));
  expect(text()).toContain('sobald der Agent fertig ist');
  expect(button('Test starten')).toBeUndefined();
});

it('shows a running test, stops it and offers another one', async () => {
  vi.useFakeTimers();
  await show(check({ test: test({ state: 'running', finishedAt: null, exitCode: null, output: '' }) }));
  expect(text()).toMatch(/npm run test läuft seit/);
  expect(button('Test starten')).toBeUndefined();
  await press('Test stoppen');
  expect(sent('stop-test')).toEqual([{ action: 'stop-test', projectId, cardId }]);
  answer = check({ test: test({ state: 'none', problem: 'stopped', exitCode: null, output: '' }) });
  await act(async () => { await vi.advanceTimersByTimeAsync(4_000); });
  expect(text()).toContain('Der Test wurde gestoppt.');
  expect(button('Test erneut starten')).toBeDefined();
});

it('keeps the last result when a start is refused', async () => {
  await show(check({ test: test({ state: 'failed', exitCode: 1, output: 'expected 3' }) }));
  api.mockImplementation(async (input: DesignCheckRequest) => { if (input.action === 'test') throw new Error('Nicht gestartet.'); return answer; });
  await press('Test erneut starten');
  expect(document.querySelector('[role=alert]')!.textContent).toBe('Nicht gestartet.');
  expect(part()!.querySelector('h4')!.textContent).toBe('Fehlgeschlagen');
  expect(part()!.querySelector('pre')!.textContent).toBe('expected 3');
});

it('offers a reviewer for a red test in an own project, not on a shared card', async () => {
  const red = check({ test: test({ state: 'failed', exitCode: 1 }), correctable: ['test'] });
  await show(red);
  expect(button('Ursache suchen lassen')).toBeDefined();
  await show(red, { shared: true });
  expect(button('Ursache suchen lassen')).toBeUndefined();
  expect(button('Nachbessern lassen')).toBeUndefined();
  expect(button('Test erneut starten')).toBeDefined();
});

it('only shows the last result on an archived card', async () => {
  await show(check(), { archived: true });
  expect(part()).toBeNull();
  await show(check({ test: test() }), { archived: true });
  expect(part()!.querySelector('h4')!.textContent).toBe('Bestanden');
  expect(button('Test erneut starten')).toBeUndefined();
  expect(document.querySelector('select')).toBeNull();
});
