// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { TeamManagerActivity } from '../../src/renderer/components/TeamManagerActivity';

const event = { sequence: 7, projectId: 'project', cardId: 'card', cardTitle: 'Synthetic card',
  runId: 'run', actorId: 'member', actorName: 'Colleague', kind: 'failed' as const,
  occurredAt: new Date().toISOString() };
const settings = { workspaceId: 'workspace', agentId: 'agent', agentName: 'Codex',
  model: null, effort: null, initiative: 'attentive', revision: 1, updatedAt: new Date().toISOString() };

afterEach(() => {
  document.body.replaceChildren();
  Reflect.deleteProperty(window, 'studio');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

async function activityView(events: Array<Omit<typeof event, 'kind'> & {
  kind: 'running' | 'succeeded' | 'failed';
}>, options: { quiet?: boolean; offline?: boolean } = {}) {
  const teamActiveMemberRuns = options.offline ? vi.fn().mockRejectedValue(new Error('Unavailable'))
    : vi.fn().mockResolvedValue({ observedAt: event.occurredAt, truncated: false, runs: [] });
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    teamManagerSettings: vi.fn().mockResolvedValue({ ...settings, agentId: null, agentName: null,
      initiative: options.quiet ? 'quiet' : 'attentive', repliesSupported: false }),
    teamMemberRunEvents: vi.fn().mockResolvedValue({ events, hasMore: false }),
    teamActiveMemberRuns,
  } });
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  await act(async () => { root.render(<TeamManagerActivity workspaceId="workspace" expectedMemberId="reader"
    projectId="project" visibleCards={['card']} isOwner onOpenCard={vi.fn()} onOpenRun={vi.fn()} />); });
  return { host, unmount: async () => act(async () => { root.unmount(); }) };
}

it('gives an empty hosted project one status, a reachable calendar and optional source details', async () => {
  const view = await activityView([]);
  try {
    const { host } = view;
    const visibleParagraphs = [...host.querySelectorAll('p')].filter((p) => !p.closest('details:not([open])'));
    expect(visibleParagraphs.map((p) => p.textContent)).toEqual(['Keine aktiven Mitgliederläufe gemeldet.']);
    expect(host.querySelector('.team-manager-calendar button')?.textContent).toBe('Kalenderausblick abrufen');
    expect(host.querySelector('.team-manager-brief-action, .team-member-run-counts, .team-manager-update-list')).toBeNull();
    expect(host.querySelectorAll('summary')).toHaveLength(1);
    expect(host.querySelector('details:not([open]) summary')?.textContent).toBe('Quelle und Abrufzeit');
    expect(host.querySelector('details time')?.dateTime).toBe(event.occurredAt);
  } finally { await view.unmount(); }
});

it('orders the latest person, card and event by source time even across a 15 minute group boundary', async () => {
  const period = 15 * 60_000;
  const start = Math.floor(Date.now() / period) * period - period;
  const first = { ...event, kind: 'running' as const, occurredAt: new Date(start + 60_000).toISOString() };
  const last = { ...event, sequence: 8, runId: 'other', occurredAt: new Date(start + 120_000).toISOString() };
  const view = await activityView([first, last]);
  try {
    const { host } = view;
    const rows = [...host.querySelectorAll('.team-manager-update-list li')];
    expect(rows.map((row) => row.querySelector('time')?.dateTime)).toEqual([last.occurredAt, first.occurredAt]);
    expect(rows[0]?.querySelector('strong')?.textContent).toBe(event.actorName);
    expect(rows[0]?.querySelector('button')?.textContent).toBe(event.cardTitle);
    expect(rows[0]?.textContent).toContain('Fehler gemeldet');
    expect(rows[1]?.textContent).toContain('Lauf als aktiv gemeldet');
    expect(rows[1]?.textContent).toContain('Quelle #7');
    expect(host.querySelector('.team-manager-event-details:not([open])')?.textContent).toContain('#8');
    expect(host.querySelector('.team-member-run-counts:not([open])')).toBeTruthy();
  } finally { await view.unmount(); }
});

it('keeps current read errors visible alongside quiet history and exposes the remaining reports on request', async () => {
  const events = Array.from({ length: 5 }, (_, i) => ({ ...event, sequence: i + 1, runId: 'run-' + i }));
  const view = await activityView([...events, { ...event, kind: 'succeeded' }], { quiet: true, offline: true });
  try {
    const { host } = view;
    const status = host.querySelector('[role="status"]')!;
    expect(status.closest('details')).toBeNull();
    expect(status.textContent).toContain('Aktuelle Host-Meldungen nicht erreichbar');
    expect(host.textContent).not.toContain('Keine aktiven Mitgliederläufe');
    expect(host.querySelector('.team-active-member-runs > button')?.textContent).toContain('Erneut abrufen');
    expect(host.querySelectorAll('.team-activity-recent > .team-manager-update-list li')).toHaveLength(3);
    expect(host.querySelector('.team-activity-recent')?.textContent).not.toContain('Erfolg gemeldet');
    const more = host.querySelector<HTMLDetailsElement>('.team-activity-recent details')!;
    expect(more.open).toBe(false);
    more.querySelector('summary')!.click();
    expect(more.open).toBe(true);
    expect(more.querySelectorAll('li')).toHaveLength(2);
    expect(host.querySelector('.team-member-run-counts')?.textContent).toContain('1 erfolgreich gemeldet');
  } finally { await view.unmount(); }
});

it('lets the owner explicitly request a brief, inspect source events, and open the cited card', async () => {
  const teamManagerBrief = vi.fn().mockResolvedValue({ projectId: 'project', generated: true,
    summary: 'A member reported a failed run.', language: 'en', sources: [event], observedAt: event.occurredAt });
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    teamManagerSettings: vi.fn().mockResolvedValue(settings),
    teamMemberRunEvents: vi.fn().mockResolvedValue({ events: [event], hasMore: false }),
    teamManagerBrief,
  } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const onOpenCard = vi.fn();
  const onOpenRun = vi.fn();
  try {
    await act(async () => { root.render(<TeamManagerActivity workspaceId="workspace" expectedMemberId="reader"
      projectId="project" visibleCards={['card']} isOwner onOpenCard={onOpenCard} onOpenRun={onOpenRun} />); });
    const request = [...host.querySelectorAll('button')].find((button) =>
      button.textContent?.includes('Aktivität zusammenfassen'));
    expect(request).toBeTruthy();
    expect(host.querySelector('.team-manager-update-list')?.textContent).toContain('Fehler gemeldet');
    const updateRun = [...host.querySelectorAll<HTMLButtonElement>('.team-manager-update-list button')]
      .find((button) => button.textContent === 'Lauf öffnen');
    await act(async () => { updateRun!.click(); });
    expect(onOpenRun).toHaveBeenCalledWith('card', 'run');
    await act(async () => { request!.click(); });
    expect(teamManagerBrief).toHaveBeenCalledWith({ workspaceId: 'workspace', projectId: 'project', expectedMemberId: 'reader', language: 'de' });
    expect(host.querySelector('.team-manager-brief p[lang="en"]')?.textContent).toBe('A member reported a failed run.');
    expect(host.querySelector('.team-manager-brief')?.textContent).toContain('Belege (1)');
    const source = host.querySelector('.team-manager-brief .text-button') as HTMLButtonElement;
    await act(async () => { source.click(); });
    expect(onOpenCard).toHaveBeenCalledWith('card');
    const briefRun = [...host.querySelectorAll<HTMLButtonElement>('.team-manager-brief button')]
      .find((button) => button.textContent === 'Lauf öffnen');
    await act(async () => { briefRun!.click(); });
    expect(onOpenRun).toHaveBeenCalledTimes(2);
    expect(onOpenRun).toHaveBeenLastCalledWith('card', 'run');
    await act(async () => { root.render(<TeamManagerActivity workspaceId="workspace" expectedMemberId="reader"
      projectId="project" visibleCards={['card']} isOwner={false} onOpenCard={onOpenCard} onOpenRun={onOpenRun} />); });
    expect(host.querySelector('.team-manager-brief')).toBeNull();
    expect(host.querySelector('.team-manager-brief-action')).toBeNull();
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('marks a cited brief as older when a new confirmed run event arrives and stays stable on reconnect', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  const source = { ...event, occurredAt: new Date(Date.now() - 20_000).toISOString() };
  const newer = { ...source, sequence: 8, kind: 'succeeded' as const,
    occurredAt: new Date(Date.now() - 5_000).toISOString() };
  const observedAt = new Date(Date.now() - 10_000).toISOString();
  const teamMemberRunEvents = vi.fn().mockResolvedValueOnce({ events: [source], hasMore: false })
    .mockResolvedValue({ events: [source, newer], hasMore: false });
  const teamManagerBrief = vi.fn().mockResolvedValueOnce({ projectId: 'project', generated: true,
    summary: 'First reported run.', sources: [source], observedAt })
    .mockResolvedValue({ projectId: 'project', generated: true,
      summary: 'Both reported runs.', sources: [source, newer], observedAt: new Date().toISOString() });
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    teamManagerSettings: vi.fn().mockResolvedValue(settings), teamMemberRunEvents, teamManagerBrief,
  } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<TeamManagerActivity workspaceId="workspace" expectedMemberId="reader"
      projectId="project" visibleCards={['card']} isOwner onOpenCard={() => undefined} />); });
    const action = () => host.querySelector<HTMLButtonElement>('.team-manager-brief-action')!;
    await act(async () => { action().click(); });
    expect(host.querySelector('.team-manager-brief')?.textContent).toContain('First reported run.');
    expect(host.textContent).not.toContain('Seit dieser Zusammenfassung');
    await act(async () => { vi.advanceTimersByTime(5_000); await Promise.resolve(); });
    expect(host.querySelector('.team-manager-brief')?.textContent).toContain('First reported run.');
    expect(host.querySelector('.team-manager-brief')?.textContent).toContain('Seit dieser Zusammenfassung');
    expect(action().textContent).toContain('erneut zusammenfassen');
    await act(async () => { vi.advanceTimersByTime(5_000); await Promise.resolve(); });
    expect(teamMemberRunEvents).toHaveBeenCalledTimes(3);
    expect(host.querySelectorAll('.team-manager-brief')).toHaveLength(1);
    await act(async () => { action().click(); });
    expect(host.querySelector('.team-manager-brief')?.textContent).toContain('Both reported runs.');
    expect(host.textContent).not.toContain('Seit dieser Zusammenfassung');
  } finally { await act(async () => { root.unmount(); }); host.remove(); vi.useRealTimers(); }
});

it('does not call a fresh brief stale because its source is newer than the previous UI poll', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  const newer = { ...event, sequence: 8, occurredAt: new Date(Date.now() - 2_000).toISOString() };
  const teamMemberRunEvents = vi.fn().mockResolvedValueOnce({ events: [event], hasMore: false })
    .mockResolvedValue({ events: [event, newer], hasMore: false });
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    teamManagerSettings: vi.fn().mockResolvedValue(settings), teamMemberRunEvents,
    teamManagerBrief: vi.fn().mockResolvedValue({ projectId: 'project', generated: true,
      summary: 'New run was checked on the host.', sources: [newer], observedAt: new Date().toISOString() }),
  } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<TeamManagerActivity workspaceId="workspace" expectedMemberId="reader"
      projectId="project" visibleCards={['card']} isOwner onOpenCard={() => undefined} />); });
    await act(async () => { host.querySelector<HTMLButtonElement>('.team-manager-brief-action')!.click(); });
    expect(host.querySelector('.team-manager-brief')?.textContent).toContain('New run was checked on the host.');
    expect(host.textContent).not.toContain('Quellen der letzten Manager-Zusammenfassung');
    await act(async () => { vi.advanceTimersByTime(5_000); await Promise.resolve(); });
    expect(host.querySelector('.team-manager-brief')?.textContent).toContain('New run was checked on the host.');
    expect(host.textContent).not.toContain('Quellen der letzten Manager-Zusammenfassung');
  } finally { await act(async () => { root.unmount(); }); host.remove(); vi.useRealTimers(); }
});

it.each(['changed', 'missing'] as const)(
  'hides a brief whose cited event is %s and clears it after access loss', async (sourceState) => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  const refreshed = sourceState === 'changed' ? [{ ...event, cardTitle: 'Renamed synthetic card' }] : [];
  const teamMemberRunEvents = vi.fn().mockResolvedValueOnce({ events: [event], hasMore: false })
    .mockResolvedValueOnce({ events: refreshed, hasMore: false })
    .mockResolvedValueOnce({ events: refreshed, hasMore: false })
    .mockRejectedValueOnce(new Error('Team access was revoked'));
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    teamManagerSettings: vi.fn().mockResolvedValue(settings), teamMemberRunEvents,
    teamManagerBrief: vi.fn().mockResolvedValue({ projectId: 'project', generated: true,
      summary: 'Original card was discussed.', sources: [event], observedAt: event.occurredAt }),
  } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<TeamManagerActivity workspaceId="workspace" expectedMemberId="reader"
      projectId="project" visibleCards={['card']} isOwner onOpenCard={() => undefined} />); });
    await act(async () => { host.querySelector<HTMLButtonElement>('.team-manager-brief-action')!.click(); });
    expect(host.querySelector('.team-manager-brief')?.textContent).toContain('Original card was discussed.');
    await act(async () => { vi.advanceTimersByTime(5_000); await Promise.resolve(); });
    expect(host.querySelector('.team-manager-brief')).toBeNull();
    expect(host.textContent).toContain('Quellen der letzten Manager-Zusammenfassung haben sich geändert');
    expect(host.querySelector('.team-manager-brief-action')?.textContent).toContain('erneut zusammenfassen');
    await act(async () => { vi.advanceTimersByTime(5_000); await Promise.resolve(); });
    expect(host.querySelector('.team-manager-brief')).toBeNull();
    await act(async () => { vi.advanceTimersByTime(5_000); await Promise.resolve(); });
    expect(host.querySelector('.team-manager-brief')).toBeNull();
    expect(host.textContent).not.toContain('Quellen der letzten Manager-Zusammenfassung');
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Team access was revoked');
  } finally { await act(async () => { root.unmount(); }); host.remove(); vi.useRealTimers(); }
});

it('does not offer the model action to a regular project member', async () => {
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    teamManagerSettings: vi.fn().mockResolvedValue(settings),
    teamMemberRunEvents: vi.fn().mockResolvedValue({ events: [event], hasMore: false }),
  } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<TeamManagerActivity workspaceId="workspace" expectedMemberId="reader"
      projectId="project" visibleCards={[]} isOwner={false} onOpenCard={() => undefined}
      onOpenRun={() => undefined} />); });
    expect(host.querySelector('.team-manager-brief-action')).toBeNull();
    expect(host.querySelector('.team-manager-calendar')).toBeNull();
    expect(host.textContent).not.toContain('Lauf öffnen');
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('shows bounded per-member run outcomes to a reader and clears them after access loss', async () => {
  const teamMemberRunEvents = vi.fn().mockResolvedValueOnce({ events: [
    { ...event, sequence: 1, runId: 'running', kind: 'running' },
    { ...event, sequence: 2, runId: 'success', kind: 'succeeded' },
    { ...event, sequence: 3, runId: 'failure', kind: 'failed' },
    { ...event, sequence: 4, runId: 'unknown', kind: 'owner_resolved', actorId: 'owner', actorName: 'Owner' },
  ], hasMore: true }).mockRejectedValueOnce(new Error('Team access was revoked'));
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    teamManagerSettings: vi.fn().mockResolvedValue(settings), teamMemberRunEvents,
  } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<TeamManagerActivity workspaceId="workspace" expectedMemberId="reader"
      projectId="project" visibleCards={['card']} isOwner={false} onOpenCard={() => undefined} />); });
    const summary = host.querySelector('.team-member-run-counts')!;
    expect(summary.textContent).toContain('1 laufend gemeldet');
    expect(summary.textContent).toContain('1 erfolgreich');
    expect(summary.textContent).toContain('1 fehlgeschlagen');
    expect(summary.textContent).toContain('Ausschnitt unvollständig');
    expect(summary.textContent).toContain('ohne belegbaren Ausführenden nicht gezählt');
    expect([...summary.querySelectorAll('li')].map((row) => row.querySelector('strong')?.textContent)).toEqual(['Colleague']);
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(host.querySelector('.team-member-run-counts')).toBeNull();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Team access was revoked');
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('loads bounded older coordinator history separately from current activity and clears it on revoked access', async () => {
  let resolveLate!: (page: { events: Array<typeof event>; hasMore: boolean }) => void;
  const late = new Promise<{ events: Array<typeof event>; hasMore: boolean }>((resolve) => { resolveLate = resolve; });
  const teamMemberRunEvents = vi.fn()
    .mockResolvedValueOnce({ events: [{ ...event, sequence: 200 }], hasMore: true })
    .mockResolvedValueOnce({ events: [{ ...event, sequence: 99, kind: 'succeeded' }], hasMore: true })
    .mockImplementationOnce(() => late)
    .mockRejectedValueOnce(new Error('Team access was revoked'));
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    teamManagerSettings: vi.fn().mockResolvedValue(settings), teamMemberRunEvents,
  } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<TeamManagerActivity workspaceId="workspace" expectedMemberId="reader"
      projectId="project" visibleCards={['card']} isOwner={false} onOpenCard={() => undefined} />); });
    const older = () => host.querySelector<HTMLButtonElement>('.team-manager-event-history button.secondary-button');
    expect(older()).toBeTruthy();
    await act(async () => { older()!.click(); });
    expect(teamMemberRunEvents).toHaveBeenNthCalledWith(2,
      { workspaceId: 'workspace', projectId: 'project', expectedMemberId: 'reader', beforeSequence: 200 });
    expect(host.querySelector('.team-manager-event-history')?.textContent).toContain('#99');
    expect(host.querySelector('.team-member-run-counts')?.textContent).toContain('Ausschnitt unvollständig');
    expect(host.querySelector('.team-manager-event-history')?.textContent).toContain('nicht als aktuelle Live-Aktivität');
    await act(async () => { older()!.click(); await Promise.resolve(); });
    expect(teamMemberRunEvents).toHaveBeenNthCalledWith(3,
      { workspaceId: 'workspace', projectId: 'project', expectedMemberId: 'reader', beforeSequence: 99 });
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(host.querySelector('.team-manager-event-history')).toBeNull();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Team access was revoked');
    await act(async () => { resolveLate({ events: [{ ...event, sequence: 8 }], hasMore: false }); });
    expect(host.querySelector('.team-manager-event-history')).toBeNull();
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('clears loaded and pending history when a remote manager settings revision arrives', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  let resolveLate!: (page: { events: Array<typeof event>; hasMore: boolean }) => void;
  const late = new Promise<{ events: Array<typeof event>; hasMore: boolean }>((resolve) => { resolveLate = resolve; });
  const teamManagerSettings = vi.fn().mockResolvedValueOnce(settings)
    .mockResolvedValue({ ...settings, revision: 2 });
  const teamMemberRunEvents = vi.fn()
    .mockResolvedValueOnce({ events: [{ ...event, sequence: 200 }], hasMore: true })
    .mockResolvedValueOnce({ events: [{ ...event, sequence: 99 }], hasMore: true })
    .mockImplementationOnce(() => late)
    .mockResolvedValue({ events: [{ ...event, sequence: 200 }], hasMore: true });
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    teamManagerSettings, teamMemberRunEvents,
  } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<TeamManagerActivity workspaceId="workspace" expectedMemberId="reader"
      projectId="project" visibleCards={['card']} isOwner={false} onOpenCard={() => undefined} />); });
    const older = () => host.querySelector<HTMLButtonElement>('.team-manager-event-history button.secondary-button');
    await act(async () => { older()!.click(); });
    expect(host.querySelector('.team-manager-event-history')?.textContent).toContain('#99');
    await act(async () => { older()!.click(); await Promise.resolve(); });
    await act(async () => { vi.advanceTimersByTime(5_000); await Promise.resolve(); });
    expect(teamManagerSettings).toHaveBeenCalledTimes(2);
    expect(host.querySelector('.team-manager-event-history')?.textContent).not.toContain('#99');
    await act(async () => { resolveLate({ events: [{ ...event, sequence: 8 }], hasMore: false }); });
    expect(host.querySelector('.team-manager-event-history')?.textContent).not.toContain('#8');
  } finally { await act(async () => { root.unmount(); }); host.remove(); vi.useRealTimers(); }
});

it('drops an owner brief on return and ignores an older read after access is revoked', async () => {
  let resolveOldRead!: (value: { events: Array<typeof event>; hasMore: boolean }) => void;
  const oldRead = new Promise<{ events: Array<typeof event>; hasMore: boolean }>((resolve) => { resolveOldRead = resolve; });
  const teamMemberRunEvents = vi.fn()
    .mockResolvedValueOnce({ events: [event], hasMore: false })
    .mockImplementationOnce(() => oldRead)
    .mockRejectedValueOnce(new Error('Team access was revoked'));
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    teamManagerSettings: vi.fn().mockResolvedValue(settings), teamMemberRunEvents,
    teamManagerBrief: vi.fn().mockResolvedValue({ projectId: 'project', generated: true,
      summary: 'Cited owner brief.', sources: [event], observedAt: event.occurredAt }),
  } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<TeamManagerActivity workspaceId="workspace" expectedMemberId="reader"
      projectId="project" visibleCards={['card']} isOwner onOpenCard={() => undefined} />); });
    await act(async () => { host.querySelector<HTMLButtonElement>('.team-manager-brief-action')!.click(); });
    expect(host.querySelector('.team-manager-brief')?.textContent).toContain('Cited owner brief.');
    expect(host.querySelector('.team-manager-update-list')?.textContent).toContain('Fehler gemeldet');

    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(teamMemberRunEvents).toHaveBeenCalledTimes(2);
    expect(host.querySelector('.team-manager-brief')).toBeNull();
    expect(host.querySelector('.team-manager-update-list')).toBeNull();
    expect(host.textContent).toContain('Lade Aktivität');

    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(teamMemberRunEvents).toHaveBeenCalledTimes(3);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Team access was revoked');
    expect(host.querySelector('.team-manager-brief')).toBeNull();

    await act(async () => { resolveOldRead({ events: [event], hasMore: false }); });
    expect(host.querySelector('.team-manager-brief')).toBeNull();
    expect(host.querySelector('.team-manager-update-list')).toBeNull();
    expect(host.querySelector('.team-manager-event-details')).toBeNull();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Team access was revoked');
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('does not show a late owner brief after a fresh access check fails', async () => {
  let resolveBrief!: (value: { projectId: string; generated: boolean; summary: string;
    sources: Array<typeof event>; observedAt: string }) => void;
  const pendingBrief = new Promise<{ projectId: string; generated: boolean; summary: string;
    sources: Array<typeof event>; observedAt: string }>((resolve) => { resolveBrief = resolve; });
  const teamMemberRunEvents = vi.fn().mockResolvedValueOnce({ events: [event], hasMore: false })
    .mockRejectedValueOnce(new Error('Team access was revoked'));
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    teamManagerSettings: vi.fn().mockResolvedValue(settings), teamMemberRunEvents,
    teamManagerBrief: vi.fn(() => pendingBrief),
  } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<TeamManagerActivity workspaceId="workspace" expectedMemberId="reader"
      projectId="project" visibleCards={['card']} isOwner onOpenCard={() => undefined} />); });
    await act(async () => { host.querySelector<HTMLButtonElement>('.team-manager-brief-action')!.click(); });
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Team access was revoked');
    await act(async () => { resolveBrief({ projectId: 'project', generated: true,
      summary: 'Late private brief.', sources: [event], observedAt: event.occurredAt }); });
    expect(host.querySelector('.team-manager-brief')).toBeNull();
    expect(host.textContent).not.toContain('Late private brief.');
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('reads the authenticated team calendar on explicit request and links to the full calendar', async () => {
  const startsAt = new Date(Date.now() + 60 * 60_000).toISOString();
  const teamCalendarEvents = vi.fn().mockResolvedValue({ projectId: 'project', observedAt: new Date().toISOString(),
    truncated: false, events: [{ id: 'meeting', projectId: 'project', kind: 'meeting', title: 'Synthetic planning',
      startsAt, endsAt: new Date(Date.parse(startsAt) + 60 * 60_000).toISOString(), timeZone: 'Europe/Berlin',
      agenda: '', participantIds: [], cardId: null, revision: 1, cancelledAt: null,
      createdBy: 'owner', createdAt: startsAt, updatedAt: startsAt }] });
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    teamManagerSettings: vi.fn().mockResolvedValue(settings),
    teamMemberRunEvents: vi.fn().mockResolvedValue({ events: [], hasMore: false }),
    teamCalendarEvents,
  } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host); const onOpenCalendar = vi.fn(); const onOpenCalendarEvent = vi.fn();
  try {
    await act(async () => { root.render(<TeamManagerActivity workspaceId="workspace" expectedMemberId="reader"
      projectId="project" visibleCards={[]} isOwner onOpenCard={() => undefined}
      onOpenCalendar={onOpenCalendar} onOpenCalendarEvent={onOpenCalendarEvent} />); });
    expect(teamCalendarEvents).not.toHaveBeenCalled();
    await act(async () => { (host.querySelector('.team-manager-calendar button') as HTMLButtonElement).click(); });
    expect(teamCalendarEvents).toHaveBeenCalledWith({ workspaceId: 'workspace', projectId: 'project', expectedMemberId: 'reader' });
    expect(host.querySelector('.team-manager-calendar-outlook')?.textContent).toContain('Synthetic planning');
    expect(host.querySelector('.team-manager-calendar-outlook')?.textContent).toContain('Quelle: aktueller Teamkalender');
    const buttons = [...host.querySelectorAll<HTMLButtonElement>('.team-manager-calendar-outlook button')];
    await act(async () => { buttons.find((button) => button.textContent?.includes('Synthetic planning'))!.click(); });
    expect(onOpenCalendarEvent).toHaveBeenCalledWith({ id: 'meeting', startsAt });
    await act(async () => { buttons.find((button) => button.textContent === 'Teamkalender öffnen')!.click(); });
    expect(onOpenCalendar).toHaveBeenCalledOnce();
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('clears calendar facts after a failed current read', async () => {
  const teamCalendarEvents = vi.fn().mockRejectedValue(new Error('Access was revoked'));
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    teamManagerSettings: vi.fn().mockResolvedValue(settings),
    teamMemberRunEvents: vi.fn().mockResolvedValue({ events: [], hasMore: false }),
    teamCalendarEvents,
  } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<TeamManagerActivity workspaceId="workspace" expectedMemberId="reader"
      projectId="project" visibleCards={[]} isOwner onOpenCard={() => undefined} />); });
    await act(async () => { (host.querySelector('.team-manager-calendar button') as HTMLButtonElement).click(); });
    expect(host.querySelector('.team-manager-calendar-outlook')).toBeNull();
    expect(host.querySelector('.team-manager-calendar [role="alert"]')?.textContent).toContain('Access was revoked');
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});
