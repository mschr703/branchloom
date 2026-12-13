// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { ProjectSnapshot } from '../../src/shared/types';
import { activityItems, formatDuration, sessionDuration } from '../../src/renderer/activity-data';
import { ActivityView } from '../../src/renderer/components/ActivityView';

const t0 = '2026-01-01T10:00:00.000Z';
const t1 = '2026-01-01T10:02:05.000Z';
const snapshot: ProjectSnapshot = {
  project: { id: 'p', name: 'Test', path: 'C:\\test', createdAt: t0 },
  columns: [{ id: 'todo', projectId: 'p', name: 'To Do', position: 0, autoStart: false, agentId: null, model: null, effort: null }],
  cards: [
    { id: 'c1', projectId: 'p', columnId: 'todo', title: 'Fehler prüfen', description: '', priority: 'none', labels: [], position: 0, createdAt: t0, updatedAt: t0, archivedAt: null },
    { id: 'c2', projectId: 'p', columnId: 'todo', title: 'Noch offen', description: '', priority: 'none', labels: [], position: 1, createdAt: t0, updatedAt: t0, archivedAt: null },
  ],
  agents: [{ id: 'a', name: 'Test-CLI', kind: 'codex', command: 'codex', args: [], model: null, enabled: true }],
  sessions: [
    { id: 'failed', projectId: 'p', cardId: 'c1', agentId: 'a', state: 'failed', startedAt: t0, endedAt: t1, exitCode: 2, output: 'private output' },
    { id: 'running', projectId: 'p', cardId: 'c1', agentId: 'a', state: 'running', startedAt: t1, endedAt: null, exitCode: null, output: 'private output' },
  ],
  workflows: [{ id: 'w', projectId: 'p', name: 'Review', cardIds: ['c1'], steps: [{ id: 's', columnId: 'todo', agentId: 'a', requireApproval: true }], state: 'paused', pauseReason: 'review', currentStep: 0, createdAt: t0, updatedAt: t1 }],
  notes: [],
};

describe('activity data', () => {
  it('uses stored start/end timestamps for duration and never guesses missing endpoints', () => {
    expect(sessionDuration(snapshot.sessions[0], Date.parse(t1) + 10_000)).toBe(125_000);
    expect(formatDuration(125_000)).toBe('2 min 5 s');
    expect(sessionDuration(snapshot.sessions[1], Date.parse(t1) + 65_000)).toBe(65_000);
    expect(formatDuration(null)).toBe('nicht erfasst');
  });

  it('shows all session runs, workflow attention, and cards without a run without duplicating card history', () => {
    const all = activityItems(snapshot, Date.parse(t1) + 65_000);
    expect(all.map((item) => `${item.kind}:${item.id}`)).toEqual(['session:running', 'workflow:w', 'session:failed', 'card:c2']);
    expect(all.find((item) => item.id === 'failed')).toMatchObject({ status: 'attention', statusLabel: 'Fehlgeschlagen', exitCode: 2 });
    expect(all.find((item) => item.id === 'w')).toMatchObject({ status: 'attention', statusLabel: 'Prüfung nötig', durationMs: null });
    expect(activityItems(snapshot, Date.parse(t1), 'card').map((item) => item.id)).toEqual(['c1', 'c2']);
  });

  it('keeps the original search text and renders just the stored profile as an identity', () => {
    const profile = { ...snapshot.agents[0]!, name: 'Agentenlauf · Atlas', role: 'testing' as const };
    const source = { ...snapshot, agents: [profile] };
    const row = activityItems(source, Date.parse(t1), 'card').find((item) => item.id === 'c1');
    expect(row?.subtitle).toBe('Karte · Agentenlauf · Atlas');
    const html = renderToStaticMarkup(<ActivityView snapshot={source} onOpenCard={() => undefined} onOpenWorkflow={() => undefined} />);
    const view = new DOMParser().parseFromString(html, 'text/html');
    const identities = view.querySelectorAll('.activity-item .agent-identity[data-kind="codex"][data-role="testing"]');
    expect(identities).toHaveLength(2);
    expect(identities[0]?.textContent).toBe('Agentenlauf · Atlas');
    expect(identities[0]?.parentElement?.textContent).toBe('Agentenlauf · Agentenlauf · Atlas · Agentenlauf');
  });

  it('renders real states and links to a separate usage view without repeated unknown metrics', () => {
    const html = renderToStaticMarkup(createElement(ActivityView, { snapshot, onOpenCard: () => undefined, onOpenWorkflow: () => undefined }));
    expect(html).toContain('Fehlgeschlagen');
    expect(html).toContain('Zum Workflow');
    expect(html).toContain('Zur Karte');
    expect(html).toContain('Verlauf ansehen');
    expect(html).toContain('Nutzung');
    expect(html).not.toContain('Token: nicht erfasst');
    expect(html).not.toContain('Kosten: nicht erfasst');
    expect(html).not.toContain('private output');
  });

  it('fetches raw events only on request and never shows or exports a prior session after switching', async () => {
    const mount = document.createElement('div'); document.body.append(mount);
    const root = createRoot(mount);
    const priorApi = Object.getOwnPropertyDescriptor(window, 'studio');
    const priorAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true });
    let resolveOld!: (value: unknown) => void;
    const oldRequest = new Promise((resolve) => { resolveOld = resolve; });
    const sessionRawLog = vi.fn(async (input: { sessionId: string }) => input.sessionId === 'failed'
      ? oldRequest
      : { projectId: 'p', cardId: 'c1', sessionId: 'running', format: 'codex-jsonl', text: 'current raw event', truncatedCharacters: 0 });
    Object.defineProperty(window, 'studio', { configurable: true, value: { sessionRawLog, sessionForProject: async () => { throw new Error('Not found'); } } });
    const createUrl = Object.getOwnPropertyDescriptor(URL, 'createObjectURL');
    const revokeUrl = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL');
    const createObjectURL = vi.fn(() => 'blob:synthetic');
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createObjectURL });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() });
    let exportedName = '';
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { exportedName = this.download; });
    const button = (label: string) => [...mount.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent?.includes(label))!;
    try {
      await act(async () => { root.render(createElement(ActivityView, { snapshot, openSession: { id: 'failed', token: 1 }, onOpenCard: () => undefined, onOpenWorkflow: () => undefined })); });
      expect(sessionRawLog).not.toHaveBeenCalled();
      await act(async () => { button('Codex-Rohereignisse').click(); });
      expect(sessionRawLog).toHaveBeenCalledWith({ projectId: 'p', cardId: 'c1', sessionId: 'failed' });
      await act(async () => { root.render(createElement(ActivityView, { snapshot, openSession: { id: 'running', token: 2 }, onOpenCard: () => undefined, onOpenWorkflow: () => undefined })); });
      await act(async () => { resolveOld({ projectId: 'p', cardId: 'c1', sessionId: 'failed', format: 'codex-jsonl', text: 'old private raw event', truncatedCharacters: 0 }); await oldRequest; });
      expect(mount.textContent).not.toContain('old private raw event');
      expect(sessionRawLog).toHaveBeenCalledTimes(1);
      await act(async () => { button('Codex-Rohereignisse').click(); });
      expect(mount.textContent).toContain('current raw event');
      expect(button('Rohprotokoll exportieren').disabled).toBe(false);
      vi.useFakeTimers();
      await act(async () => { button('Rohprotokoll exportieren').click(); });
      expect(createObjectURL).toHaveBeenCalledTimes(1);
      expect(exportedName).toBe('branchloom-session-running-raw.jsonl');
      vi.advanceTimersByTime(1_000);
      vi.useRealTimers();
      const otherSnapshot = { ...snapshot, project: { ...snapshot.project, id: 'other' }, cards: [], sessions: [] };
      await act(async () => { root.render(createElement(ActivityView, { snapshot: otherSnapshot, openSession: null, onOpenCard: () => undefined, onOpenWorkflow: () => undefined })); });
      expect(mount.textContent).not.toContain('current raw event');
      expect(sessionRawLog).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
      await act(async () => { root.unmount(); });
      if (priorApi) Object.defineProperty(window, 'studio', priorApi); else Reflect.deleteProperty(window, 'studio');
      if (priorAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', priorAct); else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
      if (createUrl) Object.defineProperty(URL, 'createObjectURL', createUrl); else Reflect.deleteProperty(URL, 'createObjectURL');
      if (revokeUrl) Object.defineProperty(URL, 'revokeObjectURL', revokeUrl); else Reflect.deleteProperty(URL, 'revokeObjectURL');
      click.mockRestore();
      mount.remove();
    }
  });
});
