// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChangelogView } from '../../src/renderer/components/ChangelogView';
import type { ProjectChangelog } from '../../src/shared/changelog';

const report: ProjectChangelog = {
  projectId: 'synthetic', period: 'week', since: '2026-01-01T00:00:00Z', until: '2026-01-03T12:00:00Z',
  checkedAt: '2026-01-03T12:00:00Z', scope: 'head', state: 'ready', head: 'a'.repeat(40),
  commits: [
    { hash: 'a'.repeat(40), committedAt: '2026-01-03T10:00:00Z', subject: 'Alex commit', authorName: 'Alex Git' },
    { hash: 'b'.repeat(40), committedAt: '2026-01-03T09:00:00Z', subject: 'Jo commit', authorName: 'Jo Git' },
  ],
  moreAvailable: false, issues: [], checkedWorktrees: 0,
  qaObservations: [{ id: 'qa-1', cardId: 'card-1', cardTitle: 'Browser check', endedAt: '2026-01-03T11:00:00Z',
    status: 'passed', checkoutState: 'clean', checkoutHead: 'a'.repeat(40) }], qaTotal: 1,
  reviewActivity: [], reviewTotal: 0,
  agentRuns: [{ id: 'run-1', cardId: 'card-1', cardTitle: 'Agent card', agentName: 'Codex', origin: 'queue',
    state: 'exited', exitCode: 0, startedAt: '2026-01-03T11:15:00Z', endedAt: '2026-01-03T11:30:00Z' }], agentRunTotal: 1,
  cardEvents: [{ id: 'move-1', cardId: 'card-1', cardTitle: 'Agent card', kind: 'moved',
    occurredAt: '2026-01-01T04:00:00Z', fromColumnName: 'To Do', toColumnName: 'Planning' }], cardEventTotal: 1,
  integrationReceipts: [], integrationTotal: 0,
};
const previewApi = {
  integrationQueue: vi.fn().mockResolvedValue([]),
  projectStaticPreviewStatus: vi.fn().mockResolvedValue(null),
  projectStaticPreviewAvailability: vi.fn().mockResolvedValue({ head: report.head, available: false,
    reason: 'Keine index.html im Projektstamm des aktuellen Git-Stands.' }),
};

afterEach(() => { document.body.replaceChildren(); });

describe('changelog filters', () => {
  it('limits card history to linked commits and their in-period project milestones', async () => {
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const mark = { id: 'm', projectId: report.projectId, label: 'Saved milestone', commit: report.head,
      createdAt: '2026-01-03T11:38:00Z', previewSource: 'private-url' };
    const projectChangelog = vi.fn().mockResolvedValue({ ...report, scope: 'saved-worktrees', commits: [
      { ...report.commits[0], linkedRuns: [{ sessionId: 'run-1', cardId: 'card-1', cardTitle: 'Agent card', agentName: 'Codex' }] },
      { ...report.commits[1], sources: [{ kind: 'project-head' }, { kind: 'card-worktree', cardId: 'card-1' }] },
    ] });
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('studio', { ...previewApi, projectChangelog, listMilestones: vi.fn().mockResolvedValue([
      mark, { ...mark, id: 'foreign', projectId: 'other', label: 'Foreign mark' },
      { ...mark, id: 'old', createdAt: '2024-01-01T10:00:00Z', label: 'Old mark' },
      { ...mark, id: 'unlinked', commit: report.commits[1]!.hash, label: 'Unlinked mark' },
    ]) });
    try {
      await act(async () => root.render(<ChangelogView projectId="synthetic" cardId="card-1" />));
      const chronology = host.querySelector('.changelog-timeline')?.textContent;
      expect(chronology).toContain('Saved milestone');
      expect(chronology).toContain('Agent card');
      expect(chronology).toContain('Alex commit');
      expect(host.textContent).not.toMatch(/Jo commit|Foreign mark|Old mark|Unlinked mark|private-url/);
      expect([...host.querySelectorAll<HTMLElement>('[data-commit]')].map(row => row.dataset.commit)).toEqual([report.head]);
    } finally {
      await act(async () => root.unmount());
      vi.unstubAllGlobals();
    }
  });

  it('asks for the history of one card alone and for all of it when the card is cleared', async () => {
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const projectChangelog = vi.fn(async (input: { scope?: ProjectChangelog['scope'] }) => ({ ...report, scope: input.scope ?? 'head' }));
    const show = (cardId?: string) => act(async () => root.render(<ChangelogView projectId="synthetic" cardId={cardId} />));
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('studio', { ...previewApi, projectChangelog });
    try {
      await show();
      await show('card-1');
      projectChangelog.mockImplementationOnce(() => new Promise(() => undefined));
      await show();
      expect(projectChangelog.mock.calls.map(([input]) => input)).toEqual([
        { projectId: 'synthetic', period: 'week', scope: 'head' },
        { projectId: 'synthetic', period: 'week', scope: 'saved-worktrees', cardId: 'card-1' },
        { projectId: 'synthetic', period: 'week', scope: 'saved-worktrees' },
      ]);
      // What was read for one card is not the history of the project.
      expect(host.querySelector('.changelog-timeline')).toBeNull();
      expect(host.textContent).not.toContain('Agent card');
    } finally {
      await act(async () => root.unmount());
      vi.unstubAllGlobals();
    }
  });

  it('opens the exact pending integration from the project summary after a second card run', async () => {
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const onOpenCard = vi.fn();
    const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
    const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    Object.defineProperty(window, 'studio', { configurable: true, value: { ...previewApi,
      projectChangelog: vi.fn().mockResolvedValue({ ...report, integrationTotal: 1,
        integrationReceipts: [{ cardId: 'card-1', cardTitle: 'Login', integratedAt: '2026-01-03T10:30:00Z',
          integratedHead: report.head, targetBranch: 'main', approvalMode: 'manual', headPresence: 'present', review: null, test: null }] }),
      integrationQueue: vi.fn().mockResolvedValue([{ id: 2, cardId: 'card-2', state: 'ready', targetBranch: 'main' }]),
    } });
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    try {
      await act(async () => { root.render(<ChangelogView projectId="synthetic" cardTitles={[{ id: 'card-1', title: 'Login' }, { id: 'card-2', title: 'Navigation' }]} onOpenCard={onOpenCard} />); });
      const summary = host.querySelector('.changelog-current');
      expect(summary?.textContent).toContain('Login');
      expect(summary?.textContent).toContain('Navigation');
      expect(summary?.textContent).toContain('Integrations-Diff und Freigabe prüfen');
      await act(async () => { summary?.querySelector<HTMLButtonElement>('.changelog-result-row:nth-child(2) button')?.click(); });
      expect(onOpenCard).toHaveBeenCalledWith('card-2');
    } finally {
      await act(async () => { root.unmount(); });
      if (previousApi) Object.defineProperty(window, 'studio', previousApi); else Reflect.deleteProperty(window, 'studio');
      if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct); else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
      host.remove();
    }
  });

  it('filters the loaded chronology without changing its recorded evidence or refetching', async () => {
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const projectChangelog = vi.fn().mockResolvedValue(report);
    const onOpenSession = vi.fn();
    const onOpenCard = vi.fn();
    const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
    const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    Object.defineProperty(window, 'studio', { configurable: true, value: { projectChangelog, ...previewApi } });
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    try {
      await act(async () => { root.render(<ChangelogView projectId="synthetic" onOpenSession={onOpenSession} onOpenCard={onOpenCard} />); });
      expect(host.querySelector('.changelog-timeline')?.textContent).toContain('Browser check');
      expect(host.querySelector('.changelog-runs')?.textContent).toContain('Agent card');
      const bars = [...host.querySelectorAll<HTMLButtonElement>('.changelog-bar')];
      expect(bars).toHaveLength(7);
      expect(bars.reduce((sum, bar) => sum + Number(bar.querySelector('.changelog-bar-count')?.textContent || 0), 0)).toBe(5);
      await act(async () => { bars[0]?.click(); });
      expect(host.querySelector('.changelog-timeline')?.textContent).toContain('Von „To Do“ nach „Planning“ verschoben');
      expect(host.querySelector('.changelog-timeline')?.textContent).not.toContain('Browser check');
      await act(async () => { host.querySelector<HTMLButtonElement>('.changelog-event-card .changelog-event-source')?.click(); });
      expect(onOpenCard).toHaveBeenCalledWith('card-1');
      await act(async () => { host.querySelector<HTMLButtonElement>('.changelog-clear-period')?.click(); });
      expect(host.querySelector('.changelog-timeline')?.textContent).toContain('Browser check');
      const events = host.querySelector<HTMLSelectElement>('select[aria-label="Ereignisse"]')!;
      const agents = host.querySelector<HTMLSelectElement>('select[aria-label="Agenten filtern"]')!;
      const authors = host.querySelector<HTMLSelectElement>('select[aria-label="Git-Autor"]')!;
      await act(async () => { events.value = 'run'; events.dispatchEvent(new Event('change', { bubbles: true })); });
      expect(host.querySelector('.changelog-timeline')?.textContent).toContain('Agent card');
      expect(host.querySelector('.changelog-timeline')?.textContent).not.toContain('Browser check');
      await act(async () => { host.querySelector<HTMLButtonElement>('.changelog-event-run .changelog-event-source')?.click(); });
      expect(onOpenSession).toHaveBeenCalledWith('run-1');
      await act(async () => { agents.value = 'Codex'; agents.dispatchEvent(new Event('change', { bubbles: true })); });
      expect(host.querySelector('.changelog-timeline')?.textContent).toContain('Agent card');
      expect(host.querySelector('.changelog-timeline')?.textContent).not.toContain('Alex commit');
      await act(async () => { events.value = 'code'; events.dispatchEvent(new Event('change', { bubbles: true })); });
      expect(host.querySelector('.changelog-timeline')?.textContent).not.toContain('Browser check');
      await act(async () => { authors.value = 'Alex Git'; authors.dispatchEvent(new Event('change', { bubbles: true })); });
      expect(host.querySelector('.changelog-timeline')?.textContent).toContain('Alex commit');
      expect(host.querySelector('.changelog-timeline')?.textContent).not.toContain('Jo commit');
      expect(projectChangelog).toHaveBeenCalledOnce();
      expect(host.querySelector('.changelog-checks')?.textContent).toContain('Browser check');
    } finally {
      await act(async () => { root.unmount(); });
      if (previousApi) Object.defineProperty(window, 'studio', previousApi); else Reflect.deleteProperty(window, 'studio');
      if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct); else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
      host.remove();
    }
  });

  it('does not show the previous project while the next project report is loading', async () => {
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    let resolveNext!: (value: ProjectChangelog) => void;
    const next = new Promise<ProjectChangelog>((resolve) => { resolveNext = resolve; });
    const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
    const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    Object.defineProperty(window, 'studio', { configurable: true, value: {
      projectChangelog: vi.fn(({ projectId }: { projectId: string }) => projectId === 'synthetic' ? Promise.resolve(report) : next),
      ...previewApi,
    } });
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    try {
      await act(async () => { root.render(<ChangelogView projectId="synthetic" />); });
      expect(host.querySelector('.changelog-commits')?.textContent).toContain('Alex commit');
      await act(async () => { root.render(<ChangelogView projectId="another-project" />); });
      expect(host.querySelector('.changelog-dashboard')).toBeNull();
      expect(host.textContent).not.toContain('Alex commit');
      expect(host.textContent).not.toContain('Alex Git');
      await act(async () => { resolveNext({ ...report, projectId: 'another-project', commits: [
        { hash: 'c'.repeat(40), committedAt: '2026-01-03T10:00:00Z', subject: 'Next project commit' },
      ] }); });
      expect(host.querySelector('.changelog-commits')?.textContent).toContain('Next project commit');
    } finally {
      await act(async () => { root.unmount(); });
      if (previousApi) Object.defineProperty(window, 'studio', previousApi); else Reflect.deleteProperty(window, 'studio');
      if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct); else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
      host.remove();
    }
  });

  it('refreshes for streamed session output without querying on every chunk', async () => {
    vi.useFakeTimers();
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const projectChangelog = vi.fn().mockResolvedValue(report);
    let emit!: (event: { sessionId: string; cardId: string; type: 'output' | 'state' | 'evidence'; data: string }) => void;
    const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
    const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    Object.defineProperty(window, 'studio', { configurable: true, value: {
      projectChangelog,
      ...previewApi,
      onSessionEvent: (callback: typeof emit) => { emit = callback; return () => {}; },
    } });
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    try {
      await act(async () => { root.render(<ChangelogView projectId="synthetic" />); });
      expect(projectChangelog).toHaveBeenCalledTimes(1);
      await act(async () => {
        emit({ sessionId: 'run-1', cardId: 'card-1', type: 'output', data: 'synthetic chunk' });
        await vi.advanceTimersByTimeAsync(800);
      });
      expect(projectChangelog).toHaveBeenCalledTimes(2);
      await act(async () => {
        emit({ sessionId: 'run-1', cardId: 'card-1', type: 'output', data: 'next synthetic chunk' });
        await vi.advanceTimersByTimeAsync(4_000);
      });
      expect(projectChangelog).toHaveBeenCalledTimes(2);
      await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
      expect(projectChangelog).toHaveBeenCalledTimes(3);
    } finally {
      await act(async () => { root.unmount(); });
      vi.useRealTimers();
      if (previousApi) Object.defineProperty(window, 'studio', previousApi); else Reflect.deleteProperty(window, 'studio');
      if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct); else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
      host.remove();
    }
  });
});
