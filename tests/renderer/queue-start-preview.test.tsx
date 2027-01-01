// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QueueStartPreview } from '../../src/renderer/components/QueueStartPreview';
import type { DeviceRunOverview } from '../../src/shared/device-runs';
import type { QueueOutlook } from '../../src/shared/queue-cards';
import { queueStartReview } from '../../src/shared/queue-start-review';
import { WorkflowView } from '../../src/renderer/components/WorkflowView';
import type { ProjectSnapshot, Workflow } from '../../src/shared/types';

const route: Workflow = { id: 'route', projectId: 'project', name: 'Implementation route', cardIds: ['card'],
  steps: [{ id: 'execute', columnId: 'execute', agentId: 'agent', requireApproval: false }],
  state: 'draft', currentStep: 0, createdAt: '2026-11-26T01:00:00.000Z', updatedAt: '2026-11-26T01:00:00.000Z' };
const snapshot: ProjectSnapshot = {
  project: { id: 'project', name: 'Synthetic project', path: 'C:\\synthetic', createdAt: route.createdAt },
  columns: [{ id: 'execute', projectId: 'project', name: 'Executing', position: 0, autoStart: false, agentId: null, model: null, effort: null }],
  cards: [], agents: [{ id: 'agent', name: 'Codex', kind: 'codex', command: 'codex', args: [], model: null, enabled: true }],
  sessions: [], workflows: [route], notes: [],
  queue: { projectId: 'project', state: 'off', templateWorkflowId: route.id, activeWorkflowId: null,
    pauseReason: null, completedCount: 0, updatedAt: null, continueBlocked: true, autoResumeIdle: false, runUntil: null },
};
const candidate = { id: 'card', projectId: 'project', columnId: 'execute', title: 'Build login', description: '',
  priority: 'none' as const, labels: [], position: 0, createdAt: route.createdAt, updatedAt: route.updatedAt, archivedAt: null };
const outlook: QueueOutlook = { width: { cards: 1, set: 1, reason: null }, deviceLimit: null, next: [], waiting: { cards: [], more: false }, divided: [] };

let root: Root | null = null;
let host: HTMLDivElement | null = null;
afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  root = null;
  host?.remove(); host = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function button(text: string): HTMLButtonElement {
  const found = [...(host?.querySelectorAll('button') ?? [])].find((item) => item.textContent?.includes(text));
  if (!found) throw new Error(`Missing button: ${text}`);
  return found;
}

async function mount(mode: () => 'workspace' | 'full', start = vi.fn(async () => snapshot.queue), onClose = vi.fn(),
  currentSnapshot: () => ProjectSnapshot = () => snapshot, more: object = {}) {
  const studio = {
    queueStartPreview: vi.fn(async () => {
      const currentMode = mode(); const current = currentSnapshot();
      return queueStartReview(current, route.id, [candidate], { projectId: 'project', mode: currentMode },
        { projectId: 'project', mode: 'manual', updatedAt: null }, 1, `${currentMode}-${current.queue.autoTest}-${current.queue.state}-${current.queue.autoResumeAfterRestart}`);
    }),
    setProjectQueue: start,
    ...more,
  };
  vi.stubGlobal('studio', studio);
  host = document.createElement('div'); document.body.append(host);
  root = createRoot(host);
  await act(async () => root?.render(<QueueStartPreview projectId="project" templateId="route" hours={1}
    mutate={async <T,>(action: () => Promise<T>) => action()} onClose={onClose} />));
  return studio;
}

const device = (keepAwake: boolean) => ({ observedAt: route.createdAt, limit: null, answerPauseMinutes: null, limitContinue: true, keepAwake, occupied: 0,
  running: [], waiting: [], paused: [], leftovers: [], morePaused: 0, testedAt: null, projects: [] }) satisfies DeviceRunOverview;
const awake = () => host!.querySelector<HTMLInputElement>('.queue-keep-awake input');
const awakeHint = () => document.getElementById(awake()!.getAttribute('aria-describedby')!)!.textContent;

describe('an offer to keep the computer awake', () => {
  it('stands before the start, says why, and is taken and taken back with one click', async () => {
    const setKeepAwake = vi.fn(async ({ enabled }: { enabled: boolean }) => device(enabled));
    const { setProjectQueue } = await mount(() => 'workspace', undefined, undefined, undefined, { deviceRuns: async () => device(false), setKeepAwake });
    expect(awake()!.closest('label')!.textContent).toBe('Computer wach halten, solange Agenten arbeiten');
    expect(awake()!.checked).toBe(false);
    expect(awakeHint()).toBe('Schläft dieser Computer ein, stehen alle Agenten still.');
    await act(async () => awake()!.click());
    expect(setKeepAwake).toHaveBeenLastCalledWith({ enabled: true });
    expect(awake()!.checked).toBe(true);
    expect(awakeHint()).toContain('Auf Akku oder zugeklappt kann ein Laptop trotzdem einschlafen.');
    await act(async () => awake()!.click());
    expect(setKeepAwake).toHaveBeenLastCalledWith({ enabled: false });
    expect(awake()!.checked).toBe(false);
    expect(setProjectQueue).not.toHaveBeenCalled();
  });

  it('shows the choice of the settings and leaves the checked start as it is', async () => {
    const { setProjectQueue } = await mount(() => 'workspace', undefined, undefined, undefined, { deviceRuns: async () => device(true), setKeepAwake: async () => device(false) });
    expect(awake()!.checked).toBe(true);
    await act(async () => awake()!.click());
    await act(async () => button('Starten').click());
    expect(host!.querySelector('[role=alert]')).toBeNull();
    expect(setProjectQueue).toHaveBeenCalledOnce();
  });

  it('shows the click at once and takes it back with a reason when it was not saved', async () => {
    let refuse!: (reason: Error) => void;
    const setKeepAwake = vi.fn(() => new Promise<DeviceRunOverview>((_resolve, reject) => { refuse = reject; }));
    const { setProjectQueue } = await mount(() => 'workspace', undefined, undefined, undefined, { deviceRuns: async () => device(false), setKeepAwake });
    await act(async () => awake()!.click());
    expect(awake()!.checked).toBe(true);
    await act(async () => awake()!.click());
    expect(setKeepAwake).toHaveBeenCalledOnce();
    await act(async () => refuse(Error('database is locked')));
    expect(awake()!.checked).toBe(false);
    expect(host!.querySelector('[role=alert]')!.textContent).toBe('Die Auswahl wurde nicht gespeichert.');
    await act(async () => button('Starten').click());
    expect(setProjectQueue).toHaveBeenCalledOnce();
  });

  it('is left out when this device cannot say what is set', async () => {
    const { setProjectQueue } = await mount(() => 'workspace', undefined, undefined, undefined, { deviceRuns: async () => { throw Error('database is locked'); } });
    expect(awake()).toBeNull();
    await act(async () => button('Starten').click());
    expect(setProjectQueue).toHaveBeenCalledOnce();
  });
});

describe('queue start preview', () => {
  it('requests a fresh preview for the optional deadline stop and clears it on a new review', async () => {
    const queueStartPreview = vi.fn(async ({ durationHours, requestStopAtDeadline }: {
      durationHours: 1 | 4; requestStopAtDeadline?: true;
    }) => ({ ...queueStartReview(snapshot, route.id, [candidate], { projectId: 'project', mode: 'workspace' },
      { projectId: 'project', mode: 'manual', updatedAt: null }, durationHours, requestStopAtDeadline ? 'stop' : 'regular'),
      requestStopAtDeadline }));
    const setProjectQueue = vi.fn(async () => snapshot.queue);
    vi.stubGlobal('studio', { queueStartPreview, setProjectQueue });
    host = document.createElement('div'); document.body.append(host);
    root = createRoot(host);
    const draw = (hours: number) => act(async () => root?.render(<QueueStartPreview projectId="project" templateId="route"
      hours={hours} mutate={async <T,>(action: () => Promise<T>) => action()} onClose={() => undefined} />));
    const option = () => host!.querySelector<HTMLInputElement>('.queue-deadline-stop input')!;
    await draw(1);
    expect(option().checked).toBe(false);
    await act(async () => option().click());
    expect(queueStartPreview).toHaveBeenLastCalledWith(expect.objectContaining({ requestStopAtDeadline: true }));
    expect(host.textContent).toContain('App-Neustart');
    expect(setProjectQueue).not.toHaveBeenCalled();
    await draw(4);
    expect(option().checked).toBe(false);
    await act(async () => option().click());
    await act(async () => button('Starten').click());
    expect(setProjectQueue).toHaveBeenCalledExactlyOnceWith({ projectId: 'project', state: 'running',
      templateWorkflowId: 'route', durationHours: 4, endAt: undefined, reviewToken: 'stop', requestStopAtDeadline: true });
  });

  it('omits deadline stop from team, resumed and unbounded reviews', () => {
    const review = (board: ProjectSnapshot, hours: 0 | 1) => queueStartReview(board, route.id, [candidate],
      { projectId: 'project', mode: 'workspace' }, { projectId: 'project', mode: 'manual', updatedAt: null }, hours);
    expect(review({ ...snapshot, team: { workspaceId: 'w', revisions: {} } }, 1).canRequestStopAtDeadline).toBeUndefined();
    expect(review({ ...snapshot, queue: { ...snapshot.queue, activeWorkflowId: 'old' } }, 1).canRequestStopAtDeadline).toBeUndefined();
    expect(review(snapshot, 0).canRequestStopAtDeadline).toBeUndefined();
  });

  it('shows the agent a team fixed, also without a release on this device', async () => {
    const team = { workspaceId: 'w', revisions: {} }, shared = { kind: 'claude' as const, by: 'm', byName: 'Mitglied', at: '2028-01-01T00:00:00.000Z' };
    const review = (agentId: string) => queueStartReview({ ...snapshot, team, columns: [{ ...snapshot.columns[0]!, agentId: 'agent' }], cardAgents: { [candidate.id]: { agentId, model: 'opus', effort: null, team: shared } } },
      route.id, [candidate], { projectId: 'project', mode: 'workspace' }, { projectId: 'project', mode: 'manual', updatedAt: null }, 1);
    expect(review('').candidates).toMatchObject([{ fixedAgent: 'Claude Code · opus', unreleased: true }]);
    vi.stubGlobal('studio', { queueStartPreview: async () => review('') });
    host = document.createElement('div'); document.body.append(host); root = createRoot(host);
    await act(async () => root?.render(<QueueStartPreview projectId="project" templateId="route" hours={1} mutate={async <T,>(action: () => Promise<T>) => action()} onClose={() => undefined} />));
    expect(host.querySelector('.queue-start-scope li')!.textContent).toContain('fest, hier nicht freigegeben: Claude Code · opus');
  });

  it('shows five cards and discloses further eligible work in the bounded run', async () => {
    const candidates = Array.from({ length: 6 }, (_, index) => ({ ...candidate, id: `card-${index + 1}`, title: `Task ${index + 1}` }));
    const review = queueStartReview(snapshot, route.id, candidates,
      { projectId: 'project', mode: 'workspace' }, { projectId: 'project', mode: 'manual', updatedAt: null }, 1);
    vi.stubGlobal('studio', { queueStartPreview: vi.fn(async () => review), setProjectQueue: vi.fn() });
    host = document.createElement('div'); document.body.append(host);
    root = createRoot(host);
    await act(async () => root?.render(<QueueStartPreview projectId="project" templateId="route" hours={1}
      mutate={async <T,>(action: () => Promise<T>) => action()} onClose={() => undefined} />));
    expect(host?.querySelectorAll('.queue-start-scope li')).toHaveLength(5);
    expect(host?.textContent).not.toContain('Task 6');
    expect(host?.textContent).toContain('Weitere freie Karten können innerhalb des freigegebenen Zeitraums folgen');
  });

  it('asks for consent before enabling unattended agent route approvals in Workflows', async () => {
    const setPolicy = vi.fn(async () => ({ ...snapshot.queue, autoApproveRouteSteps: true }));
    const confirm = vi.fn(() => true);
    vi.stubGlobal('confirm', confirm);
    vi.stubGlobal('studio', {
      queueOutlook: vi.fn(async () => outlook), queueResults: vi.fn(async () => ({ projectId: 'project', total: 0,
        truncated: false, counts: { done: 0, 'needs-attention': 0, running: 0, skipped: 0, pending: 0 },
        items: [], latestActivation: null, latestItems: [], latestTruncated: false })),
      setQueueAutoApproveRouteSteps: setPolicy,
      workflowAgentSettings: vi.fn(async () => ({ agentId: null, model: null, effort: null })),
      detectAgents: vi.fn(async () => []), reviewedPlans: vi.fn(async () => []), reviewRules: vi.fn(async () => []),
    });
    host = document.createElement('div'); document.body.append(host);
    root = createRoot(host);
    await act(async () => root?.render(<WorkflowView snapshot={snapshot}
      mutate={async <T,>(action: () => Promise<T>) => action()} />));
    const toggle = [...(host?.querySelectorAll('label') ?? [])]
      .find((label) => label.textContent?.includes('Agentenschritte der Route im begrenzten Lauf vorab freigeben'))
      ?.querySelector('input');
    expect(toggle).toBeInstanceOf(HTMLInputElement);
    await act(async () => (toggle as HTMLInputElement).click());
    expect(confirm).toHaveBeenCalledOnce();
    expect(setPolicy).toHaveBeenCalledWith({ projectId: 'project', enabled: true, confirm: true });
  });

  it('shows a separate grant for agent route approvals while keeping manual gates visible', async () => {
    const review = queueStartReview(snapshot, route.id, [candidate], { projectId: 'project', mode: 'workspace' },
      { projectId: 'project', mode: 'manual', updatedAt: null }, 1);
    review.autoApproveRouteSteps = true;
    vi.stubGlobal('studio', { queueStartPreview: vi.fn(async () => review), setProjectQueue: vi.fn() });
    host = document.createElement('div'); document.body.append(host);
    root = createRoot(host);
    await act(async () => root?.render(<QueueStartPreview projectId="project" templateId="route" hours={1}
      mutate={async <T,>(action: () => Promise<T>) => action()} onClose={() => undefined} />));
    expect(host?.textContent).toContain('Agentenschritte dieser Queue-Route vorab freigegeben');
    expect(host?.textContent).toContain('Manuelle Schritte, Wireframe-Freigaben, Fehler und Rückfragen halten weiter an');
  });

  it('discloses ungated route steps even without the separate queue-wide approval', async () => {
    const mixed = { ...route, steps: [...route.steps, { ...route.steps[0]!, id: 'review', requireApproval: true }] };
    const mixedSnapshot = { ...snapshot, workflows: [mixed] };
    const review = queueStartReview(mixedSnapshot, route.id, [candidate], { projectId: 'project', mode: 'workspace' },
      { projectId: 'project', mode: 'manual', updatedAt: null }, 1);
    vi.stubGlobal('studio', { queueStartPreview: vi.fn(async () => review), setProjectQueue: vi.fn() });
    host = document.createElement('div'); document.body.append(host);
    root = createRoot(host);
    await act(async () => root?.render(<QueueStartPreview projectId="project" templateId="route" hours={1}
      mutate={async <T,>(action: () => Promise<T>) => action()} onClose={() => undefined} />));
    expect(host?.textContent).toContain('1 Agentenschritt ohne Einzelklick, 1 Agentenschritt mit Freigabe');
    expect(host?.textContent).not.toContain('Einzelne Freigaben bleiben nötig');
    expect(review.route.agentStepsWithoutApproval).toBe(1);
    expect(review.route.agentStepsWithApproval).toBe(1);
  });

  it('states when a time-bounded queue may integrate locally without per-card review', async () => {
    const review = queueStartReview(snapshot, route.id, [candidate], { projectId: 'project', mode: 'workspace' },
      { projectId: 'project', mode: 'automatic', updatedAt: null }, 1);
    review.autoIntegrateUnreviewed = true;
    vi.stubGlobal('studio', { queueStartPreview: vi.fn(async () => review), setProjectQueue: vi.fn() });
    host = document.createElement('div'); document.body.append(host);
    root = createRoot(host);
    await act(async () => root?.render(<QueueStartPreview projectId="project" templateId="route" hours={1}
      mutate={async <T,>(action: () => Promise<T>) => action()} onClose={() => undefined} />));
    expect(host?.textContent).toContain('Lokaler Fast-Forward nach unabhängigem Agentenreview und Queue-Test');
    expect(host?.textContent).toContain('Branchloom pusht nicht');
  });

  it('names the cards whose earlier work is not part of the project yet', async () => {
    const review = queueStartReview(snapshot, route.id, [candidate], { projectId: 'project', mode: 'workspace' },
      { projectId: 'project', mode: 'manual', updatedAt: null }, 1);
    review.waiting = { more: false, cards: [{ id: 'child', title: 'Child', waitsFor: [{ title: 'Parent', state: 'result' }] }] };
    vi.stubGlobal('studio', { queueStartPreview: vi.fn(async () => review), setProjectQueue: vi.fn() });
    host = document.createElement('div'); document.body.append(host);
    root = createRoot(host);
    await act(async () => root?.render(<QueueStartPreview projectId="project" templateId="route" hours={1}
      mutate={async <T,>(action: () => Promise<T>) => action()} onClose={() => undefined} />));
    expect(host?.querySelector('[data-queue="waiting"] li')?.textContent).toBe('ChildDas Ergebnis von „Parent“ ist noch nicht übernommen');
  });

  it('does not present Codex rights as active for a route without Codex', () => {
    const manual = { ...route, steps: [{ ...route.steps[0]!, agentId: null }] };
    const review = queueStartReview({ ...snapshot, workflows: [manual] }, route.id, [candidate],
      { projectId: 'project', mode: 'full' }, { projectId: 'project', mode: 'manual', updatedAt: null }, 1);
    expect(review.route.usesCodex).toBe(false);
  });

  it('names what every other profile of the route may do', async () => {
    const claude = (id: string, args: string[]) => ({ ...snapshot.agents[0]!, id, name: id, kind: 'claude' as const, command: 'claude', args });
    const mixed = { ...route, steps: [...route.steps, ...['Claude Code', 'Claude Code', 'Open Claude'].map((agentId, index) => ({ ...route.steps[0]!, id: `step-${index}`, agentId }))] };
    const current = { ...snapshot, workflows: [mixed], agents: [...snapshot.agents, claude('Claude Code', []), claude('Open Claude', ['--add-dir', '/data']), claude('Unused', [])] };
    await mount(() => 'full', undefined, undefined, () => current);
    const rights = [...host!.querySelectorAll('dt')].find(item => item.textContent === 'Agentenrechte')!.nextElementSibling!;
    expect(rights.textContent).toContain('Codex: Voller CLI-Zugriff');
    expect([...rights.querySelectorAll('small')].map(item => item.textContent).slice(1)).toEqual([
      'Claude Code: Ändert nur Dateien im Projektordner. Andere Befehle, zum Beispiel Tests, laufen nur, wenn du sie in Claude Code freigegeben hast.',
      'Open Claude: Startet nicht, weil --add-dir mehr als den Projektordner freigibt. Entferne das Argument.']);
    expect(JSON.stringify(queueStartReview(current, route.id, [candidate], { projectId: 'project', mode: 'full' },
      { projectId: 'project', mode: 'manual', updatedAt: null }, 1))).not.toContain('/data');
  });

  it('shows configured model and effort on the reviewed route', () => {
    const configured = { ...route, steps: [{ ...route.steps[0]!, model: 'review-model', effort: 'high' as const }] };
    const review = queueStartReview({ ...snapshot, workflows: [configured] }, route.id, [candidate],
      { projectId: 'project', mode: 'workspace' }, { projectId: 'project', mode: 'manual', updatedAt: null }, 1);
    expect(review.route.steps[0]).toContain('Codex · review-model · high');
  });

  it('shows current rights and planned scope before starting the queue', async () => {
    const studio = await mount(() => 'workspace');
    expect(host?.textContent).toContain('Synthetic project');
    expect(host?.textContent).toContain('Executing · Codex');
    expect(host?.textContent).toContain('Build login');
    expect(host?.textContent).toContain('Projektmodus');
    expect(host?.textContent).toContain('Integration bleibt manuell');
    expect(host?.textContent).toContain('1 Agentenschritt ohne Einzelklick konfiguriert');
    expect(studio.setProjectQueue).not.toHaveBeenCalled();
    await act(async () => button('Starten').click());
    expect(studio.setProjectQueue).toHaveBeenCalledOnce();
    expect(studio.setProjectQueue.mock.calls[0]?.[0]).toMatchObject({ projectId: 'project', state: 'running', templateWorkflowId: 'route' });
  });

  it('requires another click when access changes while the preview is open', async () => {
    let mode: 'workspace' | 'full' = 'workspace';
    const studio = await mount(() => mode);
    mode = 'full';
    await act(async () => button('Starten').click());
    expect(studio.setProjectQueue).not.toHaveBeenCalled();
    expect(host?.textContent).toContain('Projekt, Route oder Einstellungen haben sich geändert');
    expect(host?.textContent).toContain('Voller CLI-Zugriff');
    await act(async () => button('Starten').click());
    expect(studio.setProjectQueue).toHaveBeenCalledOnce();
  });

  it('shows the automatic npm check and reconfirms when that policy changes', async () => {
    let autoTest = false;
    const studio = await mount(() => 'workspace', vi.fn(async () => snapshot.queue), vi.fn(),
      () => ({ ...snapshot, queue: { ...snapshot.queue, autoTest } }));
    expect(host?.textContent).toContain('Kein automatischer npm-Test');
    autoTest = true;
    await act(async () => button('Starten').click());
    expect(studio.setProjectQueue).not.toHaveBeenCalled();
    expect(host?.textContent).toContain('Freigegebenes npm-Skript vor der nächsten Karte');
    await act(async () => button('Starten').click());
    expect(studio.setProjectQueue).toHaveBeenCalledOnce();
  });

  it('shows the idle restart permission and reconfirms when it changes', async () => {
    let autoResumeAfterRestart = false;
    const studio = await mount(() => 'workspace', vi.fn(async () => snapshot.queue), vi.fn(),
      () => ({ ...snapshot, queue: { ...snapshot.queue, autoResumeAfterRestart } }));
    expect(host?.textContent).toContain('Nach App-Neustart bleibt die Queue angehalten');
    autoResumeAfterRestart = true;
    await act(async () => button('Starten').click());
    expect(studio.setProjectQueue).not.toHaveBeenCalled();
    expect(host?.textContent).toContain('Eine ruhende Queue darf nach App-Neustart');
    await act(async () => button('Starten').click());
    expect(studio.setProjectQueue).toHaveBeenCalledOnce();
  });

  it('starts with one click although a card that is already on its way went on meanwhile', async () => {
    const review = queueStartReview(snapshot, route.id, [candidate], { projectId: 'project', mode: 'workspace' }, { projectId: 'project', mode: 'manual', updatedAt: null }, 1, 'same');
    const queueStartPreview = vi.fn(async () => review).mockResolvedValueOnce({ ...review, begun: [{ id: 'begun', title: 'Card on its way', setAside: false }] });
    const { setProjectQueue } = await mount(() => 'workspace', undefined, undefined, undefined, { queueStartPreview });
    expect(host?.textContent).toContain('Card on its way');
    await act(async () => button('Starten').click());
    expect(setProjectQueue).toHaveBeenCalledOnce();
  });

  it('keeps the previous pause reason visible before resuming', async () => {
    await mount(() => 'workspace', vi.fn(async () => snapshot.queue), vi.fn(),
      () => ({ ...snapshot, queue: { ...snapshot.queue, state: 'paused', pauseReason: 'Synthetic test failed' } }));
    expect(host?.textContent).toContain('Vorheriger Halt: Synthetic test failed');
  });

  it('keeps the dialog open and reports a rejected start', async () => {
    await mount(() => 'workspace', vi.fn(async () => { throw new Error('Queue is offline'); }));
    await act(async () => button('Starten').click());
    expect(host?.getAttribute('role')).toBeNull();
    expect(host?.querySelector('[role="dialog"]')).not.toBeNull();
    // The buttons stay in view while the rest scrolls, and the reason stays with them.
    expect(button('Starten').closest('footer')!.querySelector('[role="alert"]')?.textContent).toContain('Queue is offline');
  });

  it('lets the user reload a failed rights check before starting', async () => {
    let attempts = 0;
    const studio = await mount(() => {
      attempts += 1;
      if (attempts === 1) throw new Error('Rights unavailable');
      return 'workspace';
    });
    expect(host?.querySelector('[role="alert"]')?.textContent).toContain('Rights unavailable');
    expect(button('Starten').disabled).toBe(true);
    await act(async () => button('Erneut laden').click());
    expect(host?.textContent).toContain('Codex: Projektmodus');
    expect(studio.setProjectQueue).not.toHaveBeenCalled();
  });

  it('closes with Escape without starting the queue', async () => {
    const onClose = vi.fn();
    const studio = await mount(() => 'workspace', vi.fn(async () => snapshot.queue), onClose);
    await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
    expect(onClose).toHaveBeenCalledOnce();
    expect(studio.setProjectQueue).not.toHaveBeenCalled();
  });

  it('keeps keyboard focus within the start review', async () => {
    await mount(() => 'workspace');
    button('Starten').focus();
    await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })));
    expect(document.activeElement).toBe(host?.querySelector('[aria-label="Schließen"]'));
  });

  it('opens the review from the workflow page before any queue start', async () => {
    const todo = { ...snapshot.columns[0]!, id: 'todo', name: 'To Do', position: -1 };
    const board = { ...snapshot, columns: [todo, ...snapshot.columns], cards: [{ ...candidate, columnId: 'todo' }] };
    const start = vi.fn(async () => snapshot.queue);
    vi.stubGlobal('studio', {
      snapshot: vi.fn(async () => board), queueOutlook: vi.fn(async () => outlook),
      queueStartPreview: vi.fn(async () => queueStartReview(board, route.id, [{ ...candidate, columnId: 'todo' }],
        { projectId: 'project', mode: 'workspace' }, { projectId: 'project', mode: 'manual', updatedAt: null }, 0, 'synthetic-token')),
      setProjectQueue: start, queueResults: vi.fn(async () => ({ projectId: 'project', total: 0, truncated: false,
        counts: { done: 0, 'needs-attention': 0, running: 0, skipped: 0, pending: 0 }, items: [], latestActivation: null,
        latestItems: [], latestTruncated: false })),
      workflowAgentSettings: vi.fn(async () => ({ agentId: null, model: null, effort: null })),
      detectAgents: vi.fn(async () => []), reviewedPlans: vi.fn(async () => []), reviewRules: vi.fn(async () => []),
    });
    host = document.createElement('div'); document.body.append(host);
    root = createRoot(host);
    await act(async () => root?.render(<WorkflowView snapshot={board} mutate={async <T,>(action: () => Promise<T>) => action()} />));
    await act(async () => button('Queue aktivieren').click());
    expect(host?.textContent).toContain('Projektlauf prüfen');
    expect(start).not.toHaveBeenCalled();
    await act(async () => button('Starten').click());
    expect(start).toHaveBeenCalledOnce();
  });

  it.each([
    ['arbeite bis 20 Uhr', 0, 'de', '20:00'],
    ['Arbeite vier Stunden weiter', 4, 'de', '4 Stunden ab Bestätigung'],
    ['Work for an hour', 1, 'en', '1 hour from confirmation'],
    ['arbeite 8h', 8, 'de', '8 Stunden ab Bestätigung'],
  ] as const)('reviews “%s” without starting the queue until confirmed', async (text, hours, language, period) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 10, 26, 15));
    const todo = { ...snapshot.columns[0]!, id: 'todo', name: 'To Do', position: -1 };
    const board = { ...snapshot, columns: [todo, ...snapshot.columns], cards: [{ ...candidate, columnId: 'todo' }] };
    const start = vi.fn(async () => snapshot.queue);
    const preview = vi.fn(async (input: { endAt?: string; durationHours: 0 | 1 | 4 | 8 }) => queueStartReview(board, route.id, board.cards,
      { projectId: 'project', mode: 'workspace' }, { projectId: 'project', mode: 'manual', updatedAt: null }, input.durationHours,
      'synthetic-token', input.endAt));
    vi.stubGlobal('studio', { queueOutlook: vi.fn(async () => outlook), queueResults: vi.fn(async () => ({
      projectId: 'project', total: 0, truncated: false, counts: { done: 0, 'needs-attention': 0, running: 0, skipped: 0, pending: 0 },
      items: [], latestActivation: null, latestItems: [], latestTruncated: false })), queueStartPreview: preview,
      setProjectQueue: start, workflowAgentSettings: vi.fn(async () => ({ agentId: null, model: null, effort: null })),
      detectAgents: vi.fn(async () => []), reviewedPlans: vi.fn(async () => []), reviewRules: vi.fn(async () => []) });
    host = document.createElement('div'); document.body.append(host);
    root = createRoot(host);
    const handled = vi.fn();
    await act(async () => root?.render(<WorkflowView snapshot={board} mutate={async <T,>(action: () => Promise<T>) => action()}
      language={language} queueCommand={{ text, token: 1 }} onQueueCommandHandled={handled} />));
    expect(handled).toHaveBeenCalledOnce();
    expect(host?.textContent).toContain(language === 'de' ? 'Projektlauf prüfen' : 'Check the project run');
    expect(host?.textContent).toContain(period);
    expect(host?.textContent).toContain(language === 'de' ? 'keine weiteren Schritte oder Karten' : 'no more steps or cards');
    const endAt = hours ? undefined : new Date(2026, 10, 26, 20).toISOString();
    expect(preview).toHaveBeenCalledWith({ projectId: 'project', templateWorkflowId: route.id, durationHours: hours, endAt });
    expect(start).not.toHaveBeenCalled();
    vi.setSystemTime(new Date(2026, 10, 26, 16));
    await act(async () => button(language === 'de' ? 'Starten' : 'Start').click());
    expect(start).toHaveBeenCalledWith({ projectId: 'project', state: 'running', templateWorkflowId: route.id,
      durationHours: hours, endAt, reviewToken: 'synthetic-token' });
  });
});
