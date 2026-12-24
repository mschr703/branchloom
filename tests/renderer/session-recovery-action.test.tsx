// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { SessionRecoveryPanel } from '../../src/renderer/components/SessionRecoveryPanel';
import type { Card, Column, Session } from '../../src/shared/types';
import type { SessionRecoveryState } from '../../src/shared/session-recovery';

const stamp = '2026-12-12T12:00:00.000Z';
const card: Card = { id: 'card', projectId: 'project', columnId: 'execute', title: 'Synthetic card', description: '', priority: 'none', labels: [], wireframeRequired: false, position: 0, createdAt: stamp, updatedAt: stamp, archivedAt: null, assigneeMemberId: null };
const session: Session = { id: 'run', projectId: 'project', cardId: card.id, agentId: 'agent', state: 'stopped', startedAt: stamp, endedAt: stamp, exitCode: null, output: '' };
const columns: Column[] = [
  { id: 'execute', projectId: 'project', name: 'Executing', position: 0, autoStart: false, agentId: null, model: null, effort: null },
  { id: 'review', projectId: 'project', name: 'Review', position: 1, autoStart: false, agentId: null, model: null, effort: null },
  { id: 'done', projectId: 'project', name: 'Done', position: 2, autoStart: false, agentId: null, model: null, effort: null },
];
const receipt = { stopRequestedAt: stamp, processExitedAt: stamp, processExitCode: 1, gitCapture: 'failed' as const, gitCaptureFinishedAt: stamp, reviewMarkedAt: null, reviewColumnId: null };
const ready: SessionRecoveryState = { sessionId: session.id, signal: 'online', checkedAt: stamp, sessionState: 'stopped', process: 'ended', events: [],
  finalization: receipt, review: { eligible: true, reason: null, sourceColumnId: card.columnId, cardUpdatedAt: card.updatedAt } };

afterEach(() => vi.unstubAllGlobals());

it('requires a chosen target and submits the exact reviewed card revision after process and capture settle', async () => {
  let marked = false;
  const calls: unknown[] = [];
  vi.stubGlobal('studio', {
    sessionRecovery: async () => marked ? { ...ready, review: { ...ready.review, eligible: false }, finalization: { ...receipt, reviewMarkedAt: stamp, reviewColumnId: 'review' } } : ready,
    markDirectSessionForReview: async (input: unknown) => { calls.push(input); marked = true; return { ...card, columnId: 'review' }; },
  });
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<SessionRecoveryPanel session={session} card={card} columns={columns} mutate={async (action) => action()} />); });
    const select = host.querySelector<HTMLSelectElement>('.session-recovery-review select')!;
    const button = [...host.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent?.includes('Für Review vormerken'))!;
    expect(button.disabled).toBe(true);
    expect(host.textContent).toContain('Git-Ergebnisaufnahme ist fehlgeschlagen');
    await act(async () => { select.value = 'review'; select.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(button.disabled).toBe(false);
    await act(async () => { button.click(); });
    expect(calls).toEqual([{ projectId: 'project', cardId: 'card', sessionId: 'run', targetColumnId: 'review', expectedColumnId: 'execute', expectedCardUpdatedAt: stamp }]);
    expect(host.textContent).toContain('Zur Prüfung vorgemerkt');
    expect(host.textContent).not.toContain('Für Review vormerken');
  } finally { await act(async () => { root.unmount(); }); }
});

it('shows stop as pending and allows a second stop request only while the PTY remains attached', async () => {
  let stopCalls = 0;
  const pending: SessionRecoveryState = { ...ready, process: 'attached', finalization: { ...receipt, processExitedAt: null, gitCapture: 'pending', gitCaptureFinishedAt: null },
    review: { eligible: false, reason: 'Prozessende fehlt.', sourceColumnId: 'execute', cardUpdatedAt: stamp } };
  vi.stubGlobal('studio', { sessionRecovery: async () => pending, stopSession: async () => { stopCalls += 1; } });
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<SessionRecoveryPanel session={session} card={card} columns={columns} mutate={async (action) => action()} />); });
    expect(host.textContent).toContain('sein Ende ist nicht bestätigt');
    expect(host.textContent).not.toContain('Für Review vormerken');
    const retry = [...host.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent?.includes('Stoppen erneut anfordern'))!;
    await act(async () => { retry.click(); });
    expect(stopCalls).toBe(1);
  } finally { await act(async () => { root.unmount(); }); }
});

it('does not submit a Review move from a stale card snapshot', async () => {
  let marks = 0;
  vi.stubGlobal('studio', { sessionRecovery: async () => ready,
    markDirectSessionForReview: async () => { marks += 1; return card; } });
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<SessionRecoveryPanel session={session} card={{ ...card, updatedAt: '2026-12-12T11:00:00.000Z' }} columns={columns} mutate={async (action) => action()} />); });
    expect(host.textContent).toContain('Karte hat sich seit dem Öffnen geändert');
    expect(host.querySelector<HTMLSelectElement>('.session-recovery-review select')?.disabled).toBe(true);
    expect([...host.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent?.includes('Für Review vormerken'))?.disabled).toBe(true);
    expect(marks).toBe(0);
  } finally { await act(async () => { root.unmount(); }); }
});

it('folds the facts of a run that goes as it should and opens them once something is wrong', async () => {
  let state: SessionRecoveryState = { sessionId: session.id, signal: 'online', checkedAt: stamp, sessionState: 'running', process: 'attached', events: [] };
  vi.stubGlobal('studio', { sessionRecovery: async () => state });
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<SessionRecoveryPanel session={{ ...session, state: 'running', endedAt: null }} card={card} columns={columns} />); });
    const facts = () => host.querySelector<HTMLDetailsElement>('.session-recovery-facts')!;
    expect(facts().open).toBe(false);
    expect(facts().parentElement!.hasAttribute('data-news')).toBe(false);
    state = { ...state, signal: 'offline' };
    await act(async () => { window.dispatchEvent(new Event('offline')); });
    expect(facts().open).toBe(true);
    expect(facts().parentElement!.hasAttribute('data-news')).toBe(true);
    state = { ...state, signal: 'online' };
    await act(async () => { window.dispatchEvent(new Event('online')); });
    expect(facts().open).toBe(false);
  } finally { await act(async () => root.unmount()); }
});
