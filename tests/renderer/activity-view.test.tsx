// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { ProjectSnapshot } from '../../src/shared/types';
import { activityGroups, activityItems, formatDuration, sessionDuration } from '../../src/renderer/activity-data';
import { displayActivity } from '../../src/renderer/components/activity-language';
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
  it('uses the same final review as the workflow and clears it only for the matching decision', () => {
    const current: ProjectSnapshot['workflows'][number] = {
      ...snapshot.workflows[0]!, state: 'done', cardIds: ['c2'], currentStep: 1, pauseReason: undefined,
      stepCards: [{ cardId: 'c1', sessionId: 'first', state: 'complete', adoptedAt: t0 },
        { cardId: 'c2', sessionId: 'last', state: 'complete' }],
    };
    const source: ProjectSnapshot = { ...snapshot, workflows: [current],
      sessions: [{ ...snapshot.sessions[0]!, id: 'last', cardId: 'c2', state: 'exited', exitCode: 0, worktreePath: '/test/second' }],
      finishedRuns: { c2: { sessionId: 'last', at: t1 } } };
    const row = (project: ProjectSnapshot) => activityItems(project, Date.parse(t1), 'workflow')[0]!;
    expect(row(source)).toMatchObject({ status: 'attention', statusLabel: 'Prüfung offen', detail: 'Änderungen prüfen' });
    expect(displayActivity(row(source), 'en')).toMatchObject({ statusLabel: 'Review pending', detail: 'Review changes' });
    expect(row({ ...source, finishedRuns: { c2: { sessionId: 'another', at: t1 } } }).status).toBe('finished');
    const repaired = { ...source.sessions[0]!, id: 'later', startedAt: t1, endedAt: '2026-01-01T10:06:00.000Z' };
    const after = { ...source, sessions: [repaired, ...source.sessions],
      finishedRuns: { c2: { sessionId: repaired.id, at: repaired.endedAt } } };
    expect(row(after).statusLabel).toBe('Prüfung offen');
    expect(row({ ...after, finishedRuns: source.finishedRuns }).status).toBe('finished');
    expect(row({ ...after, sessions: [{ ...repaired, worktreePath: '/test/other' }, ...source.sessions] }).status).toBe('finished');
    expect(row({ ...source, sessions: [{ ...source.sessions[0]!, worktreePath: undefined }] }).status).toBe('finished');
    expect(row({ ...source, workflows: [{ ...current, stepCards: current.stepCards!.map(entry =>
      entry.cardId === 'c2' ? { ...entry, adoptedAt: t1 } : entry) }] })).toMatchObject({
        status: 'finished', statusLabel: 'Fertig', subtitle: 'Workflow · 2 Karten' });
  });

  it('counts the whole step after an adoption and distinguishes a past wait from a new failure', () => {
    const route: ProjectSnapshot['workflows'][number] = {
      ...snapshot.workflows[0]!, cardIds: ['c2'], pauseReason: 'user',
      startError: { at: t0, message: 'Karte „Salat“: Übernimm zuerst das Ergebnis.' },
      stepCards: [{ cardId: 'c1', sessionId: 'first', state: 'complete', revisedCardAdoptedAt: t1 },
        { cardId: 'c2', sessionId: null, state: 'pending', solePrerequisiteId: 'c1' }],
    };
    const row = (flow: typeof route) => activityItems({ ...snapshot, workflows: [flow] }, Date.parse(t1), 'workflow')[0]!;
    expect(row(route)).toMatchObject({ subtitle: 'Workflow · 2 Karten', status: 'paused', statusLabel: 'Pausiert', detail: 'Wartet auf Fortsetzung' });
    expect(displayActivity(row(route), 'en')).toMatchObject({ subtitle: 'Workflow · 2 cards', detail: 'Waiting to resume' });
    expect(row({ ...route, state: 'done' })).toMatchObject({ status: 'finished', subtitle: 'Workflow · 2 Karten' });
    expect(row({ ...route, stepCards: [route.stepCards![0]!,
      { cardId: 'c2', sessionId: null, state: 'pending', solePrerequisiteId: 'other' }] }).status).toBe('attention');
    expect(row({ ...route, startError: { ...route.startError!, at: t1 } }).status).toBe('attention');
    expect(row({ ...route, startError: { at: t0, message: 'Kein Git-Repository gefunden.' } }).status).toBe('attention');
  });

  it('aligns overlapping session intervals with their real timestamps and omits missing endpoints', () => {
    const start = '2026-01-01T10:01:00Z';
    const end = '2026-01-01T10:04:00Z';
    const base = snapshot.sessions[0]!;
    const source = { ...snapshot, sessions: [
      { ...base, endedAt: '2026-01-01T10:02:00Z' },
      { ...base, id: 'later', startedAt: start, endedAt: end },
      { ...base, id: 'unknown', endedAt: null },
    ] };
    const html = renderToStaticMarkup(<ActivityView snapshot={source} onOpenCard={vi.fn()} onOpenWorkflow={vi.fn()} />);
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const bars = [...doc.querySelectorAll<HTMLElement>('.activity-interval > span')];
    expect(bars.map((bar) => [bar.style.left, bar.style.width])).toEqual([['25%', '75%'], ['0%', '50%']]);
    expect(doc.querySelectorAll('.activity-scale')).toHaveLength(1);
  });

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

  it.each([['device', 'Wartet auf Platz', 'Wartet auf einen freien Platz auf diesem Gerät'],
    ['studio', 'Wartet auf Platz', 'Wartet auf Roblox Studio'], ['review', 'Wartet', 'Wartet auf die Prüfung der Vorgängerkarte']] as const)('does not call a route running while it waits: %s', (slotWait, statusLabel, detail) => {
    const waiting = { ...snapshot.workflows[0]!, state: 'running' as const, pauseReason: undefined, slotWait };
    const item = activityItems({ ...snapshot, workflows: [waiting] }, Date.parse(t1)).find((row) => row.id === waiting.id)!;
    expect(item).toMatchObject({ status: 'idle', statusLabel, detail });
    for (const language of ['en', 'fr', 'zh-CN', 'ru'] as const) {
      const shown = displayActivity(item, language);
      expect(shown.statusLabel).not.toBe(item.statusLabel);
      expect(shown.detail).not.toBe(item.detail);
    }
  });

  it('pins active work before recent completions and separates card updates from run dates', () => {
    const now = new Date(2026, 4, 14, 10).getTime();
    const yesterday = new Date(2026, 4, 13, 23).toISOString();
    const today = new Date(2026, 4, 14, 9).toISOString();
    const rows = activityItems({ ...snapshot, workflows: [], sessions: [
      { ...snapshot.sessions[0]!, id: 'recent', startedAt: today, endedAt: today },
      { ...snapshot.sessions[0]!, id: 'late', startedAt: yesterday, endedAt: today },
      { ...snapshot.sessions[1]!, startedAt: t0 },
    ] }, now);
    expect(activityGroups(rows, now).map(([label, group]) => [label, group.map((item) => item.id)])).toEqual([
      ['Läuft jetzt', ['running']], ['Heute', ['recent']], ['Gestern', ['late']],
      ['Karten ohne Lauf im geladenen Verlauf', ['c2']],
    ]);
  });

  it('distinguishes known workflow pauses and unreviewed interruptions from a normal exit', () => {
    const workflow = snapshot.workflows[0]!;
    const items = activityItems({ ...snapshot,
      interruptedSessions: [{ sessionId: 'failed', cardId: 'c1', cardTitle: 'Fehler prüfen', agentName: 'Test-CLI',
        projectId: 'p', interruptedAt: t1, worktreePath: null }],
      workflows: [{ ...workflow, id: 'design', pauseReason: 'wireframe' },
        { ...workflow, id: 'halt', pauseReason: 'haltpoint' },
        { ...workflow, id: 'startup', startError: { at: t1, message: 'private configuration' } }],
    }, Date.parse(t1));
    expect(items.find((item) => item.id === 'design')).toMatchObject({ status: 'attention', statusLabel: 'Designfreigabe nötig' });
    expect(items.find((item) => item.id === 'halt')).toMatchObject({ status: 'paused', statusLabel: 'Haltepunkt erreicht' });
    expect(items.find((item) => item.id === 'startup')).toMatchObject({ status: 'attention', statusLabel: 'Start fehlgeschlagen' });
    expect(items.find((item) => item.id === 'failed')).toMatchObject({ status: 'attention', statusLabel: 'Unterbrochen' });
    expect(JSON.stringify(items)).not.toContain('private configuration');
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
    expect(identities[0]?.parentElement?.textContent).toBe('#c1Agentenlauf · Atlas');
    expect(identities[0]?.getAttribute('aria-label')).toBe('Agentenlauf · Atlas · Codex · Tests');
  });

  it('shows recorded last output, real end times and exit codes without exposing the transcript', () => {
    const source = { ...snapshot, sessions: [snapshot.sessions[0]!, { ...snapshot.sessions[1]!, lastOutputAt: t1 }] };
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse(t1) + 60_000);
    let view: Document;
    try {
      const html = renderToStaticMarkup(<ActivityView snapshot={source} onOpenCard={vi.fn()} onOpenWorkflow={vi.fn()} />);
      view = new DOMParser().parseFromString(html, 'text/html');
    } finally { clock.mockRestore(); }
    const running = view.querySelector('.activity-item[data-status="running"]')!;
    const failed = view.querySelector('.activity-item[data-kind="session"][data-status="attention"]')!;
    expect(running.querySelector('.activity-state time')?.getAttribute('datetime')).toBe(t1);
    expect(failed.querySelector('.activity-time time')?.getAttribute('datetime')).toBe(t0);
    expect(failed.querySelector('.activity-state time')?.getAttribute('datetime')).toBe(t1);
    expect(failed.textContent).toContain('2 min 5 s');
    expect(failed.textContent).toContain('Exit 2');
    expect(failed.querySelector('button')?.textContent).toBe('Verlauf ansehen');
    expect(view.querySelector('.activity-item[data-kind="workflow"]')?.textContent).not.toContain('nicht erfasst');
    expect(view.body.textContent).not.toContain('private output');
  });

  it('does not infer an end or a successful result when only a start is recorded', () => {
    const source = { ...snapshot, agents: [], cards: [], workflows: [], sessions: [
      { ...snapshot.sessions[0]!, state: 'exited' as const, endedAt: null, exitCode: null },
    ] };
    const html = renderToStaticMarkup(<ActivityView snapshot={source} onOpenCard={vi.fn()} onOpenWorkflow={vi.fn()} />);
    const row = new DOMParser().parseFromString(html, 'text/html').querySelector('.activity-item')!;
    expect(row.querySelectorAll('time')).toHaveLength(1);
    expect(row.textContent).toContain('Dauer fehlt');
    expect(row.textContent).toContain('Beendet');
    expect(row.textContent).not.toContain('Erfolgreich');
    expect(row.textContent).toContain('Entfernter Agent');
    expect(row.textContent).toContain('Verlauf ansehen');
    expect(row.querySelector('.activity-target')).toBeNull();
  });

  it('keeps the active session above the first 100 rows, ticks its real elapsed time and exposes older entries', async () => {
    const mount = document.createElement('div'); document.body.append(mount);
    const root = createRoot(mount);
    const priorAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true });
    const source = { ...snapshot, cards: snapshot.cards.slice(0, 1), workflows: [], sessions: [
      ...Array.from({ length: 100 }, (_, i) => ({ ...snapshot.sessions[0]!, id: `run-${i}`, startedAt: t1 })),
      { ...snapshot.sessions[1]!, startedAt: t0 },
    ] };
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse(t1));
    try {
      await act(async () => { root.render(<ActivityView snapshot={source} onOpenCard={vi.fn()} onOpenWorkflow={vi.fn()} />); });
      expect(mount.querySelectorAll('.activity-item')).toHaveLength(100);
      const first = mount.querySelector('.activity-item')!;
      expect(first.getAttribute('data-status')).toBe('running');
      expect(first.textContent).toContain('2 min 5 s');
      await act(async () => { vi.advanceTimersByTime(1_000); });
      expect(first.textContent).toContain('2 min 6 s');
      const lastOutputAt = new Date().toISOString();
      const refreshed = { ...source, sessions: source.sessions.map((session) =>
        session.state === 'running' ? { ...session, lastOutputAt } : session) };
      await act(async () => { root.render(<ActivityView snapshot={refreshed} onOpenCard={vi.fn()} onOpenWorkflow={vi.fn()} />); });
      expect(first.querySelector('.activity-state time')?.getAttribute('datetime')).toBe(lastOutputAt);
      await act(async () => { mount.querySelector<HTMLButtonElement>('.activity-load-more')!.click(); });
      expect(mount.querySelectorAll('.activity-item')).toHaveLength(101);
      expect(mount.querySelector('.activity-load-more')).toBeNull();
    } finally {
      await act(async () => { root.unmount(); });
      vi.useRealTimers();
      if (priorAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', priorAct);
      else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
      mount.remove();
    }
  });

  it('renders real states without repeated unknown metrics', () => {
    const html = renderToStaticMarkup(createElement(ActivityView, { snapshot, onOpenCard: () => undefined, onOpenWorkflow: () => undefined }));
    expect(html).toContain('Fehlgeschlagen');
    expect(html).toContain('Zum Workflow');
    expect(html).toContain('Zur Karte');
    expect(html).toContain('Verlauf ansehen');
    expect(html).not.toContain('Token: nicht erfasst');
    expect(html).not.toContain('Kosten: nicht erfasst');
    expect(html).not.toContain('private output');
  });

  it('combines status, kind, ID and agent filters and opens the exact latest run from a card', async () => {
    const mount = document.createElement('div'); document.body.append(mount);
    const root = createRoot(mount);
    const priorAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true });
    const source = { ...snapshot, agents: [{ ...snapshot.agents[0]!, role: 'testing' as const }],
      sessions: [snapshot.sessions[0]!, { ...snapshot.sessions[1]!, output: 'only the latest transcript' }] };
    const onOpenCard = vi.fn();
    const onOpenWorkflow = vi.fn();
    const click = async (selector: string) => {
      await act(async () => { mount.querySelector<HTMLButtonElement>(selector)!.click(); });
    };
    const search = async (query: string) => {
      const input = mount.querySelector<HTMLInputElement>('[aria-label="Aktivität durchsuchen"]')!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, query);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
    };
    try {
      await act(async () => { root.render(<ActivityView snapshot={source} onOpenCard={onOpenCard} onOpenWorkflow={onOpenWorkflow} />); });
      await click('.activity-status-filters [data-status="attention"]');
      expect(mount.querySelectorAll('.activity-item')).toHaveLength(2);
      await click('.activity-item[data-kind="workflow"] .activity-target');
      expect(onOpenWorkflow).toHaveBeenCalledWith('w');
      await search('Tests');
      expect(mount.querySelectorAll('.activity-item')).toHaveLength(1);
      expect(mount.querySelector('.activity-status-filters [data-status="all"] span')?.textContent).toBe('2');
      await search('private output');
      expect(mount.querySelector('.activity-empty')?.textContent).toContain('Keine Treffer');
      await click('.activity-reset');
      expect(document.activeElement).toBe(mount.querySelector('[aria-label="Aktivität durchsuchen"]'));
      await search('#C1');
      expect(mount.querySelectorAll('.activity-item')).toHaveLength(2);
      const kind = mount.querySelector<HTMLSelectElement>('[aria-label="Art der Aktivität"]')!;
      await act(async () => { kind.value = 'card'; kind.dispatchEvent(new Event('change', { bubbles: true })); });
      expect(mount.querySelectorAll('.activity-item')).toHaveLength(1);
      await click('.activity-item .activity-target');
      expect(onOpenCard).toHaveBeenCalledWith('c1');
      await click('.activity-item button');
      expect(mount.querySelector('.activity-transcript-output')?.textContent).toBe('only the latest transcript');
      expect(mount.querySelector('.activity-transcript-meta .agent-identity')?.textContent).toBe('Test-CLI');
    } finally {
      await act(async () => { root.unmount(); });
      if (priorAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', priorAct);
      else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
      mount.remove();
    }
  });

  it('opens the exact profile and period from usage even when names and task titles coincide', async () => {
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const profile = { ...snapshot.agents[0]!, role: 'testing' as const };
    const source = { ...snapshot, workflows: [], agents: [
      profile, { ...profile, id: 'b', role: 'planning' as const, kind: 'claude' as const },
    ], cards: [snapshot.cards[0]!, { ...snapshot.cards[1]!, title: profile.name }], sessions: [
      snapshot.sessions[0]!,
      { ...snapshot.sessions[0]!, id: 'same-name', agentId: 'b', cardId: 'c2' },
      { ...snapshot.sessions[0]!, id: 'earlier', startedAt: '2025-12-20T10:00:00Z' },
    ] };
    const click = async (selector: string) => {
      await act(async () => host.querySelector<HTMLButtonElement>(selector)!.click());
    };
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const sessions = source.sessions.map(run => ({ ...run, origin: 'direct', workflowName: null, workflowId: null,
      cardTitle: source.cards.find(card => card.id === run.cardId)!.title }));
    vi.stubGlobal('studio', { usageSessions: async () => ({ sessions, truncated: false }) });
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse(t1));
    try {
      // A section change triggered by a click already runs inside that click's act().
      const renderSection = (section: 'activity' | 'usage') => root.render(<ActivityView section={section} onSection={renderSection}
        snapshot={source} onOpenCard={vi.fn()} onOpenWorkflow={vi.fn()} />);
      const show = (section: 'activity' | 'usage') => act(async () => renderSection(section));
      const openAgent = async () => {
        await act(async () => [...host.querySelectorAll<HTMLButtonElement>('.usage-tabs button')].find(button => button.textContent === 'Agent')!.click());
        await click('.usage-group-open');
      };
      await show('usage');
      expect(host.querySelectorAll('.usage-day')).toHaveLength(7);
      await openAgent();
      const filter = host.querySelector('.activity-agent-filter')!;
      expect(document.activeElement).toBe(filter);
      expect(filter.textContent).toContain('7 Tage');
      expect(filter.querySelector('[data-kind="codex"][data-role="testing"]')).not.toBeNull();
      expect(host.querySelectorAll('.activity-item')).toHaveLength(1);
      expect(host.querySelector('.activity-task h3')?.textContent).toBe('Fehler prüfen');
      await show('usage');
      await click('.is-period button:nth-child(3)');
      expect(host.querySelectorAll('.usage-day')).toHaveLength(30);
      await openAgent();
      expect(host.querySelectorAll('.activity-item')).toHaveLength(2);
      await click('.activity-agent-filter');
      expect(host.querySelectorAll('.activity-item')).toHaveLength(3);
      expect(document.activeElement).toBe(host.querySelector('[aria-label="Aktivität durchsuchen"]'));
    } finally {
      await act(async () => root.unmount());
      vi.useRealTimers();
      vi.unstubAllGlobals();
      host.remove();
    }
  });

  describe('workflow run overview', () => {
    const launch = { mode: 'one-shot', agentKind: 'codex' };
    const recent = { at: '2026-01-01T10:02:15.000Z', kind: 'file-change', fileCount: 2, result: 'completed' };
    const evidence = { projectId: 'p', cardId: 'c1', sessionId: 'running', launch, recentEvents: [recent] };
    const final = { ...snapshot.sessions[1]!, state: 'exited' as const, endedAt: '2026-01-01T10:03:00.000Z', exitCode: 0 };
    async function checkOverview(
      read: (input: { projectId: string; sessionId: string }) => Promise<unknown>,
      run: (view: {
        dialog: () => HTMLElement;
        click: (label: string) => Promise<void>;
        open: (id?: string, data?: ProjectSnapshot, workflow?: boolean) => Promise<void>;
        updates: (sessionId: string, type?: 'evidence' | 'output') => void;
        calls: () => number;
      }) => Promise<void>,
    ) {
      const mount = document.createElement('div'); document.body.append(mount);
      const root = createRoot(mount);
      const dialog = () => mount.querySelector<HTMLElement>('.activity-transcript-dialog')!;
      const sessionRunEvidence = vi.fn(read), sessionRawLog = vi.fn();
      const listeners = new Set<(e: { sessionId: string; cardId: string; type: string }) => void>();
      vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
      vi.stubGlobal('studio', { sessionRunEvidence, sessionRawLog,
        onSessionEvent: (fn: Parameters<typeof listeners.add>[0]) => { listeners.add(fn); return () => listeners.delete(fn); } });
      let token = 0;
      try {
        await run({ dialog, calls: () => sessionRunEvidence.mock.calls.length,
          open: (id = 'running', data = snapshot, workflow = true) => act(async () => {
            root.render(<ActivityView snapshot={data} openSession={{ id, token: ++token, fromWorkflowId: workflow ? 'w' : undefined }}
              onOpenCard={vi.fn()} onOpenWorkflow={vi.fn()} />);
          }),
          click: label => act(async () => {
            [...dialog().querySelectorAll('button')].find(el => el.textContent === label)!.click();
          }),
          updates: (sessionId, type = 'evidence') => listeners.forEach(fn => fn({ sessionId, type, cardId: 'c1' })),
        });
        expect(sessionRawLog).not.toHaveBeenCalled();
      } finally {
        await act(async () => { root.unmount(); });
        mount.remove();
        vi.unstubAllGlobals();
        vi.useRealTimers();
        expect(listeners.size).toBe(0);
      }
    }

    it('opens the short view from the workflow and leaves the full output one click away', async () => {
      await checkOverview(async input => {
        expect(input).toEqual({ projectId: 'p', sessionId: 'running', overviewCardId: 'c1' });
        return { ...evidence, finalMessage: 'still in progress', progressMessage: 'Ich prüfe die Breite.' };
      }, async ({ open, dialog, click }) => {
        await open('running', { ...snapshot, cards: [{ ...snapshot.cards[0]!, description: 'Die Tabelle soll auch am Handy passen.' }] });
        expect(dialog().querySelector('button[aria-pressed=true]')?.textContent).toBe('Überblick');
        expect(dialog().textContent).toContain('Die Tabelle soll auch am Handy passen.');
        expect(dialog().textContent).toContain('Ich prüfe die Breite.');
        expect(dialog().textContent).toContain('Dateiänderung gemeldet');
        expect(dialog().textContent).not.toMatch(/private output|still in progress|Als Text speichern/);
        await click('Lesbare Ausgabe');
        expect(dialog().textContent).toContain('private output');
        await click('Überblick');
        expect(dialog().textContent).not.toContain('private output');
      });
    });

    it('shows only the saved closing reply for the right completed run and never a claim from a failed run', async () => {
      const finalMessage = JSON.stringify({ summary: 'Die Tabelle passt.', tests: ['Breite geprüft'], other: 'hidden envelope' });
      await checkOverview(async input => ({ ...evidence, sessionId: input.sessionId, finalMessage }), async ({ open, dialog }) => {
        await open('running', { ...snapshot, sessions: [final] });
        expect(dialog().textContent).toContain('Agentenbericht');
        expect(dialog().textContent).toContain('Die Tabelle passt.');
        expect(dialog().textContent).toContain('Breite geprüft');
        expect(dialog().textContent).not.toMatch(/hidden envelope|private output|summary/);
        await open('failed');
        expect(dialog().textContent).not.toContain('Die Tabelle passt.');
        expect(dialog().textContent).toContain('Fehlgeschlagen');
      });
    });

    it('reads a handoff-only report in the chosen language and keeps an open check first', async () => {
      const handoffOpen = 'Den nächsten Spielstand noch öffnen.';
      const finalMessage = ['## Handoff', 'New: Geteilte Plätze', '- Beide stehen auf Platz eins.', '',
        'Use: Die Summe entscheidet.', 'Checked: Drei Namen und zwei Runden.', 'Open: ' + handoffOpen].join('\r\n');
      await checkOverview(async () => ({ ...evidence, finalMessage, handoffOpen }), async ({ open, dialog }) => {
        await open('running', { ...snapshot, sessions: [final] });
        const text = dialog().querySelector('.activity-run-overview')!.textContent!;
        expect(text).toContain('Agentenbericht');
        expect(text).toContain('Geteilte Plätze');
        expect(text).toContain('Beide stehen auf Platz eins.');
        expect(text).toContain('Geprüft, laut Agent');
        expect(text).toContain('Drei Namen und zwei Runden.');
        expect(text).toContain('Beim Weiterbauen wichtig');
        expect(text).toContain('Die Summe entscheidet.');
        expect(text.split(handoffOpen)).toHaveLength(2);
        expect(text.indexOf(handoffOpen)).toBeLessThan(text.indexOf('Geteilte Plätze'));
        expect(text).not.toMatch(/Handoff|New:|Use:|Checked:|Open:/);
      });
    });

    it('puts a remaining check before a positive summary, without duplicating an existing blocker', async () => {
      const handoffOpen = 'Der Browser ist nicht gestartet.';
      const answer = { handoffOpen, finalMessage: 'Der Umbau ist fertig.' };
      await checkOverview(async input => ({ ...evidence, sessionId: input.sessionId, ...answer }), async ({ open, dialog }) => {
        await open('running', { ...snapshot, sessions: [final] });
        const text = dialog().textContent!;
        expect(text).toContain('Offen laut Übergabe');
        expect(text).toContain(handoffOpen);
        expect(text.indexOf(handoffOpen)).toBeLessThan(text.indexOf('Der Umbau ist fertig.'));
        await open('failed');
        expect(dialog().textContent).not.toContain(handoffOpen);
        await open('running');
        expect(dialog().textContent).not.toContain(handoffOpen);
      });
      answer.finalMessage = JSON.stringify({ summary: 'Stand gespeichert.', blockers: [handoffOpen] });
      await checkOverview(async input => ({ ...evidence, sessionId: input.sessionId, ...answer }), async ({ open, dialog }) => {
        await open('running', { ...snapshot, sessions: [final] });
        expect(dialog().textContent!.split(handoffOpen)).toHaveLength(2);
      });
    });

    it.each([
      ['start', 'Der Ausgangsstand der Arbeitskopie ist unklar.'],
      ['result', 'Für diesen Lauf fehlt der abschließende Dateivergleich.'],
    ])('points to the whole card when a file check is missing (%s)', async (fileCheckIssue, message) => {
      const row = { ...evidence, finalMessage: 'Die Änderungen sind fertig.', fileCheckIssue };
      await checkOverview(async input => ({ ...row, sessionId: input.sessionId }), async ({ open, dialog }) => {
        await open('running', { ...snapshot, sessions: [final] });
        const text = dialog().querySelector('.activity-run-overview')!.textContent!;
        expect(text).toContain(message);
        expect(text).toContain('Prüfe unter „Änderungen“ die gesamte Karte.');
        expect(text.indexOf(message)).toBeLessThan(text.indexOf(row.finalMessage));
        await open('failed');
        expect(dialog().textContent).not.toContain(message);
        await open('running');
        expect(dialog().textContent).not.toContain(message);
      });
    });

    it('retains the ordinary transcript for activity and shared work, without loading overview data', async () => {
      await checkOverview(async () => evidence, async ({ open, dialog, calls }) => {
        await open('running', snapshot, false);
        expect(dialog().textContent).toContain('private output');
        await open('running', { ...snapshot, team: { id: 'team' } as unknown as ProjectSnapshot['team'] });
        expect(dialog().textContent).not.toContain('Überblick');
        expect(calls()).toBe(0);
      });
    });

    it.each(['projectId', 'cardId', 'sessionId', 'unavailable'])('ignores a missing or mismatched receipt (%s)', async field => {
      await checkOverview(async () => {
        if (field === 'unavailable') throw new Error('do not show');
        return { ...evidence, finalMessage: 'other result', [field]: 'other' };
      }, async ({ open, dialog, click }) => {
        await open('running', { ...snapshot, sessions: [final] });
        expect(dialog().textContent).not.toMatch(/other result|Dateiänderung gemeldet|do not show/);
        expect(dialog().textContent).toContain('Kein Bericht');
        await click('Lesbare Ausgabe');
        expect(dialog().textContent).toContain('private output');
      });
    });

    it('drops a late reply when the user has switched to the next task', async () => {
      let release!: (v: unknown) => void;
      const slow = new Promise(resolve => { release = resolve; });
      await checkOverview(async input => input.sessionId === 'running' ? slow : null, async ({ open, dialog, calls }) => {
        await open('running', { ...snapshot, sessions: [final] });
        await open('failed');
        await act(async () => { release({ ...evidence, finalMessage: 'wrong task' }); });
        expect(calls()).toBe(2);
        expect(dialog().textContent).not.toMatch(/wrong task|Dateiänderung gemeldet/);
      });
    });

    it('refreshes for the selected run, avoids a request per log line and stops on a view change', async () => {
      vi.useFakeTimers();
      let changed = false;
      await checkOverview(async () => changed ? evidence : { ...evidence, recentEvents: [] },
        async ({ open, dialog, click, calls, updates }) => {
          await open();
          expect(calls()).toBe(1);
          changed = true;
          await act(async () => {
            updates('other');
            for (let i = 0; i < 40; i++) updates('running', 'output');
            await vi.advanceTimersByTimeAsync(500);
          });
          expect(calls()).toBe(1);
          await act(async () => {
            for (let i = 0; i < 10; i++) updates('running');
            await vi.advanceTimersByTimeAsync(1200);
          });
          expect(calls()).toBe(2);
          expect(dialog().textContent).toContain('Dateiänderung gemeldet');
          await click('Lesbare Ausgabe');
          await act(async () => { updates('running'); await vi.advanceTimersByTimeAsync(12000); });
          expect(calls()).toBe(2);
        });
    });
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
      const fromWorkflow = { id: 'failed', token: 1, fromWorkflowId: 'w' };
      const transcript = (data: ProjectSnapshot) => createElement(ActivityView, {
        snapshot: data, openSession: fromWorkflow, onOpenCard: () => undefined, onOpenWorkflow: () => undefined,
      });
      const back = () => mount.querySelector('.activity-transcript-dialog .return-to-workflow');
      await act(async () => { root.render(transcript(snapshot)); });
      expect(back()?.textContent).toContain('Zurück zum Workflow');
      await act(async () => { root.render(transcript({ ...snapshot, workflows: [] })); });
      expect(back()).toBeNull();
      await act(async () => { root.render(transcript(snapshot)); });
      expect(sessionRawLog).not.toHaveBeenCalled();
      await act(async () => { button('Codex-Rohereignisse').click(); });
      expect(sessionRawLog).toHaveBeenCalledWith({ projectId: 'p', cardId: 'c1', sessionId: 'failed' });
      await act(async () => { root.render(createElement(ActivityView, { snapshot, openSession: { id: 'running', token: 2 }, onOpenCard: () => undefined, onOpenWorkflow: () => undefined })); });
      expect(back()).toBeNull();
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
