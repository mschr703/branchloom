// @vitest-environment jsdom
import { readdirSync, readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import type { LanguagePreference } from '../../src/renderer/language';

const KEY = 'branchloom:reduce-motion';
const root = document.documentElement;
let system = false;
const listeners = new Set<() => void>();
const systemAsks = (value: boolean) => act(async () => { system = value; listeners.forEach(notify => notify()); });

beforeEach(() => {
  localStorage.clear(); listeners.clear(); system = false; delete root.dataset.motion;
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', (query: string) => ({ get matches() { return query === '(prefers-reduced-motion: reduce)' && system; },
    addEventListener: (_type: string, notify: () => void) => listeners.add(notify),
    removeEventListener: (_type: string, notify: () => void) => listeners.delete(notify) }));
});

async function open(language: LanguagePreference = 'de', graphics: unknown = { enabled: true, active: true }) {
  vi.resetModules();
  const motion = await import('../../src/renderer/motion');
  const { PerformanceSettings } = await import('../../src/renderer/components/PerformanceSettings');
  const api = { graphicsAcceleration: vi.fn(async (enabled?: boolean) => {
    if (graphics instanceof Error) throw graphics;
    return enabled === undefined ? graphics : { ...graphics as object, enabled };
  }) };
  vi.stubGlobal('studio', api);
  const host = document.createElement('div');
  document.body.append(host);
  const view = createRoot(host);
  await act(async () => view.render(<PerformanceSettings language={language} />));
  onTestFinished(() => { act(() => view.unmount()); host.remove(); vi.unstubAllGlobals(); });
  const box = (name: string) => host.querySelector<HTMLInputElement>(`input[name="${name}"]`)!;
  return { motion, api, host, box, click: (name: string) => act(async () => box(name).click()) };
}

it('moves as before until someone turns it off, and remembers that after a restart', async () => {
  const first = await open();
  expect(first.box('reduce-motion').checked).toBe(false);
  expect(first.motion.reducedMotion()).toBe(false);
  expect(root.dataset.motion).toBeUndefined();
  await first.click('reduce-motion');
  expect(first.motion.reducedMotion()).toBe(true);
  expect(root.dataset.motion).toBe('reduced');
  delete root.dataset.motion;
  const second = await open();
  // It must hold from the first picture on, long before anyone opens the settings.
  expect(root.dataset.motion).toBe('reduced');
  expect(second.box('reduce-motion').checked).toBe(true);
  await second.click('reduce-motion');
  expect(second.motion.reducedMotion()).toBe(false);
  expect(root.dataset.motion).toBeUndefined();
  expect(localStorage.getItem(KEY)).toBeNull();
});

it('never brings motion back that the operating system has turned off', async () => {
  const { motion, box, host, click } = await open();
  const changed = vi.fn();
  const stop = motion.watchMotion(changed);
  await systemAsks(true);
  expect(changed).toHaveBeenCalledOnce();
  expect(motion.reducedMotion()).toBe(true);
  expect(box('reduce-motion').checked).toBe(true);
  expect(box('reduce-motion').disabled).toBe(true);
  expect(host.textContent).toContain('Betriebssystem');
  await systemAsks(false);
  expect(box('reduce-motion').disabled).toBe(false);
  expect(box('reduce-motion').checked).toBe(false);
  await click('reduce-motion');
  expect(changed).toHaveBeenCalledTimes(3);
  stop();
  await click('reduce-motion');
  expect(changed).toHaveBeenCalledTimes(3);
});

it('applies for this session even when nothing can be saved', async () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw Error('blocked'); });
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw Error('blocked'); });
  onTestFinished(() => { vi.restoreAllMocks(); });
  const { motion, click } = await open();
  await click('reduce-motion');
  expect(motion.reducedMotion()).toBe(true);
});

it('says that graphics acceleration changes with the next start, and only then', async () => {
  const { api, box, host, click } = await open();
  expect(box('graphics').checked).toBe(true);
  expect(host.querySelector('[role=status]')?.textContent ?? '').toBe('');
  await click('graphics');
  expect(api.graphicsAcceleration).toHaveBeenLastCalledWith(false);
  expect(box('graphics').checked).toBe(false);
  expect(host.querySelector('[role=status]')!.textContent).toContain('nächsten Start');
  await click('graphics');
  expect(host.querySelector('[role=status]')!.textContent).toBe('');
});

it('shows the running state after a restart without acceleration', async () => {
  const { box, host } = await open('de', { enabled: false, active: false });
  expect(box('graphics').checked).toBe(false);
  expect(host.querySelector('[role=status]')!.textContent).toBe('');
});

it('keeps the old choice and says so when it could not be saved', async () => {
  const { api, box, host, click } = await open();
  api.graphicsAcceleration.mockRejectedValueOnce(Error('internal path'));
  await click('graphics');
  expect(box('graphics').checked).toBe(true);
  expect(host.querySelector('[role=alert]')!.textContent).not.toContain('internal path');
  await click('graphics');
  expect(host.querySelector('[role=alert]')).toBeNull();
});

it('offers no graphics switch where the app cannot change it', async () => {
  const { host } = await open('de', Error('unknown channel'));
  expect(host.querySelector('input[name=graphics]')).toBeNull();
  expect(host.querySelector('input[name="reduce-motion"]')).toBeTruthy();
});

it.each(['en', 'fr', 'zh-CN', 'ru'] as const)('contains no German text in %s', async language => {
  const { host, click } = await open(language);
  await click('graphics'); await systemAsks(true);
  expect(host.textContent!.length).toBeGreaterThan(40);
  expect(host.textContent).not.toMatch(/[äöüß]|Bewegung|Grafik|undefined/);
});

it('never moves anything endlessly through the layout, because the window would work as long as an agent does', () => {
  const styles = readdirSync('src/renderer', { recursive: true, encoding: 'utf8' }).filter(name => name.endsWith('.css'))
    .map(name => readFileSync(`src/renderer/${name}`, 'utf8')).join('\n');
  const changes = new Map([...styles.matchAll(/@keyframes\s+([\w-]+)\s*\{((?:[^{}]*\{[^{}]*\})*)/g)]
    .map(([, name, steps]) => [name, [...steps!.matchAll(/([\w-]+)\s*:/g)].map(([, property]) => property!)]));
  const endless = [...new Set([...styles.matchAll(/animation:([^;}]*\binfinite\b)/g)]
    .map(([, value]) => value!.split(/\s+/).find(word => changes.has(word))))];
  expect(endless).toContain('board-card-working');
  // The browser moves and fades without drawing anew. The two others last only while a person speaks or waits for one picture.
  expect(endless.filter(name => changes.get(name)!.some(property => !['transform', 'opacity'].includes(property))).sort()).toEqual(['creation-sketch', 'pulse']);
});

it('stops every animation and transition in the whole app when the switch is on', () => {
  const sheet = new CSSStyleSheet();
  const css = readFileSync('src/renderer/motion.css', 'utf8');
  sheet.replaceSync(css);
  const rule = Array.from(sheet.cssRules).find(item => 'selectorText' in item && (item as CSSStyleRule).selectorText.includes('::before')) as CSSStyleRule;
  document.body.innerHTML = '<div class="anything"></div>';
  const target = document.querySelector('.anything')!, selectors = rule.selectorText.split(',').map(item => item.trim());
  expect(selectors.some(item => target.matches(item))).toBe(false);
  root.dataset.motion = 'reduced';
  expect(selectors.some(item => target.matches(item))).toBe(true);
  for (const [name, value] of [['animation-duration', '.01ms'], ['animation-iteration-count', '1'], ['transition-duration', '0s'], ['scroll-behavior', 'auto']])
    expect(css).toContain(`${name}: ${value} !important`);
  document.body.innerHTML = '';
});
