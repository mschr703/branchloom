// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AgentBrowserSteps } from '../../src/renderer/components/AgentBrowserSteps';
import type { AgentBrowserStepRecord } from '../../src/shared/agent-browser';
import type { SessionEvent } from '../../src/shared/types';

const step = (id: number, change: Partial<AgentBrowserStepRecord>): AgentBrowserStepRecord => ({ id, sessionId: 's', at: '2026-01-01T10:00:00.000Z', action: 'click', path: '/shop', name: '', typed: null, outcome: 'done', ...change });
let mount: HTMLDivElement, root: ReturnType<typeof createRoot>, steps: Record<string, AgentBrowserStepRecord[]>, tell: ((event: SessionEvent) => void) | null;
const read = vi.fn(async (cardId: string) => steps[cardId] ?? []);
beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); read.mockClear(); steps = {}; tell = null;
  vi.stubGlobal('studio', { agentBrowserSteps: read, onSessionEvent: (callback: typeof tell) => { tell = callback; return () => { tell = null; }; } });
  mount = document.body.appendChild(document.createElement('div')); root = createRoot(mount); });
afterEach(async () => { await act(async () => root.unmount()); vi.useRealTimers(); vi.unstubAllGlobals(); document.body.replaceChildren(); });
const show = (cardId: string) => act(async () => { root.render(<AgentBrowserSteps cardId={cardId} />); });

it('shows nothing until an agent has really done something', async () => {
  await show('a'); expect(mount.innerHTML).toBe('');
});

it('lists what the agent did, what was refused and how long a text was, never the text', async () => {
  steps.a = [step(1, { action: 'open', path: '/shop' }), step(2, { name: 'Kaufen' }), step(3, { action: 'type', name: 'Name', typed: 13 }), step(4, { action: 'navigate', path: '/konto', outcome: 'refused' }), step(5, { outcome: 'failed', path: '' }), step(6, { name: 'Konto', outcome: 'held' })];
  await show('a');
  expect(mount.querySelector('summary')!.textContent).toBe('Browserschritte des Agenten · 6');
  expect([...mount.querySelectorAll('li')].map(item => item.querySelector('span')!.textContent)).toEqual(['Seite geöffnet · /shop', 'Geklickt „Kaufen“ · /shop', 'Ausgefüllt „Name“, 13 Zeichen · /shop', 'Seite gewechselt · /konto · nicht erlaubt', 'Geklickt · hat nicht geklappt', 'Geklickt „Konto“ · /shop · Seitenwechsel gesperrt']);
});

it('follows the run of this card without asking for every line of output', async () => {
  await show('a'); expect(read).toHaveBeenCalledTimes(1);
  steps.a = [step(1, { name: 'Kaufen' })];
  const event = (cardId: string) => act(async () => { tell!({ sessionId: 's', cardId, type: 'output', data: 'x' }); });
  await event('b'); await act(async () => { await vi.advanceTimersByTimeAsync(3000); }); expect(read).toHaveBeenCalledTimes(1);
  for (let i = 0; i < 5; i++) await event('a');
  await act(async () => { await vi.advanceTimersByTimeAsync(3000); }); expect(read).toHaveBeenCalledTimes(2);
  expect(mount.querySelectorAll('li')).toHaveLength(1);
  await show('b'); expect(mount.innerHTML).toBe('');
});
