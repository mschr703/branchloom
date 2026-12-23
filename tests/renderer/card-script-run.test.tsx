// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CardScriptRun } from '../../src/renderer/components/CardScriptRun';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { LanguagePreference } from '../../src/renderer/language';
import type { RunningCardScript } from '../../src/shared/card-scripts';

const look = vi.fn<(cardId: string) => Promise<RunningCardScript | null>>(), end = vi.fn<(cardId: string) => Promise<void>>();
let host: HTMLDivElement, root: ReturnType<typeof createRoot>;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers(); look.mockReset().mockResolvedValue(null); end.mockReset().mockResolvedValue();
  Object.assign(window, { studio: { runningCardScript: look, endCardScript: end } });
  host = document.body.appendChild(document.createElement('div')); root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.useRealTimers(); });
const render = (language: LanguagePreference = 'de') => act(async () => root.render(<UiLanguageContext.Provider value={language}><CardScriptRun cardId="c1" /></UiLanguageContext.Provider>));
const second = () => act(async () => { await vi.advanceTimersByTimeAsync(1_000); });

it('stays silent without a script, follows its commands and disappears afterwards', async () => {
  await render();
  expect(host.textContent).toBe('');
  look.mockResolvedValue({ kind: 'prepare', step: 'npm ci' }); await second();
  expect(host.querySelector('[role=status]')!.textContent).toBe('Das Vorbereitungsskript läuft: npm ci');
  look.mockResolvedValue({ kind: 'prepare', step: 'node tools/setup.js' }); await second();
  expect(host.querySelector('code')!.textContent).toBe('node tools/setup.js');
  look.mockResolvedValue(null); await second();
  expect(host.textContent).toBe('');
  act(() => root.unmount()); root = createRoot(host);
  const before = look.mock.calls.length; await second();
  expect(look).toHaveBeenCalledTimes(before);
});

it('ends exactly the script of this card', async () => {
  look.mockResolvedValue({ kind: 'stop', step: 'docker compose down' });
  await render();
  expect(host.textContent).toContain('Das Stoppskript läuft:');
  await act(async () => host.querySelector('button')!.click());
  expect(end).toHaveBeenCalledExactlyOnceWith('c1');
});

it.each(['en', 'fr', 'zh-CN', 'ru'] as const)('has no German left in %s', async language => {
  look.mockResolvedValue({ kind: 'prepare', step: 'x' });
  await render(language);
  expect(host.textContent).not.toMatch(/skript|läuft|beenden/);
});
