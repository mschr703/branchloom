// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { TeamActiveMemberRuns } from '../../src/renderer/components/TeamActiveMemberRuns';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const previousStudio = window.studio;
afterEach(() => { Object.defineProperty(window, 'studio', { configurable: true, value: previousStudio });
  document.body.replaceChildren(); });

const report = (sequence: number, state: 'reserved' | 'dispatching' | 'running',
  updatedAt: string, stopRequestedAt: string | null = null) => ({
  runId: `run-${sequence}`, cardId: `card-${sequence}`, cardTitle: `Task ${sequence}`,
  actorId: `member-${sequence}`, actorName: `Member ${sequence}`, state, updatedAt, stopRequestedAt,
});

function mount(teamActiveMemberRuns: ReturnType<typeof vi.fn>, initiative: 'attentive' | 'balanced' | 'quiet' = 'attentive') {
  Object.defineProperty(window, 'studio', { configurable: true, value: { teamActiveMemberRuns } });
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const onOpenCard = vi.fn();
  const onOpenRun = vi.fn();
  return { host, root, onOpenCard, render: async () => act(async () => {
    root.render(<TeamActiveMemberRuns workspaceId="workspace" projectId="project" expectedMemberId="reader"
      visibleCards={['card-1']} onOpenCard={onOpenCard} onOpenRun={onOpenRun} initiative={initiative} />);
  }), onOpenRun, unmount: async () => act(async () => { root.unmount(); }) };
}

it('distinguishes fresh member reports, uncertain starts and an unconfirmed stop request', async () => {
  const observedAt = '2026-12-10T00:01:00.000Z';
  const teamActiveMemberRuns = vi.fn().mockResolvedValue({ observedAt, truncated: true, runs: [
    report(1, 'running', '2026-12-10T00:00:30.000Z'),
    report(2, 'running', '2026-12-10T00:00:14.000Z'),
    report(3, 'dispatching', '2026-12-10T00:00:14.000Z'),
    report(4, 'reserved', '2026-12-10T00:00:10.000Z'),
    report(5, 'running', '2026-12-10T00:00:55.000Z', '2026-12-10T00:00:58.000Z'),
    report(6, 'dispatching', '2026-12-10T00:00:15.000Z'),
  ] });
  const view = mount(teamActiveMemberRuns);
  try {
    await view.render();
    const text = view.host.textContent ?? '';
    expect(text).toContain('Kürzlich vom Mitglied laufend gemeldet');
    expect(text).toContain('Zustand ungewiss · keine aktuelle Meldung');
    expect(text).toContain('Start reserviert');
    expect(text).toContain('Start vom Mitglied beansprucht');
    expect(text).toContain('Stopp angefordert · Bestätigung offen');
    expect(text).toContain('Weitere 1 Meldung');
    expect(text).toContain('Mehr als 50 aktive Läufe');
    expect(text).toContain('keine unabhängige Prüfung des Prozesses');
    expect(view.host.querySelector<HTMLTimeElement>('.team-active-runs-heading time')?.dateTime).toBe(observedAt);
    expect(teamActiveMemberRuns).toHaveBeenCalledWith({ workspaceId: 'workspace', projectId: 'project', expectedMemberId: 'reader' });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.team-active-run-identity button')!.click(); });
    expect(view.onOpenCard).toHaveBeenCalledWith('card-1');
    await act(async () => { [...view.host.querySelectorAll<HTMLButtonElement>('.team-active-run-identity button')]
      .find((button) => button.textContent === 'Lauf run-1 öffnen')!.click(); });
    expect(view.onOpenRun).toHaveBeenCalledWith('card-1', 'run-1');
    await act(async () => { [...view.host.querySelectorAll<HTMLButtonElement>('.team-active-run-identity button')]
      .find((button) => button.textContent === 'Lauf run-2 öffnen')!.click(); });
    expect(view.onOpenRun).toHaveBeenCalledWith('card-2', 'run-2');
    expect(view.host.querySelectorAll('.team-active-run-identity button')).toHaveLength(7);
  } finally { await view.unmount(); }
});

it('hides old host facts on tab return and after denied access, then retries explicitly', async () => {
  const observedAt = '2026-12-10T00:01:00.000Z';
  let rejectRead!: (reason: Error) => void;
  const delayed = new Promise((_, reject) => { rejectRead = reject; });
  const teamActiveMemberRuns = vi.fn()
    .mockResolvedValueOnce({ observedAt, truncated: false, runs: [report(1, 'running', observedAt)] })
    .mockReturnValueOnce(delayed)
    .mockResolvedValueOnce({ observedAt, truncated: false, runs: [] });
  const view = mount(teamActiveMemberRuns);
  try {
    await view.render();
    expect(view.host.textContent).toContain('Task 1');
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(view.host.textContent).not.toContain('Task 1');
    expect(view.host.textContent).toContain('Prüfe Host-Meldungen');
    await act(async () => { rejectRead(new Error('Access revoked')); });
    expect(view.host.textContent).not.toContain('Task 1');
    expect(view.host.textContent).toContain('Aktuelle Host-Meldungen nicht erreichbar');
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.team-active-member-runs > button')!.click(); });
    expect(teamActiveMemberRuns).toHaveBeenCalledTimes(3);
    expect(view.host.textContent).toContain('Keine aktiven Mitgliederläufe');
  } finally { await view.unmount(); }
});

it('shows only received checkpoint sources and removes them while access is rechecked', async () => {
  const observedAt = '2026-12-10T09:00:00.000Z';
  const checkpoint = { sourceId: 7, projectId: 'project', runId: 'run-1', cardId: 'card-1',
    cardTitle: 'Task 1', actorId: 'member-1', actorName: 'Member 1',
    reportedAt: '2026-12-10T08:45:00.000Z' };
  let rejectRead!: (reason: Error) => void;
  const delayed = new Promise((_, reject) => { rejectRead = reject; });
  const page = { observedAt, truncated: false, runs: [],
    checkpoints: [checkpoint], checkpointsTruncated: false };
  const teamActiveMemberRuns = vi.fn()
    .mockResolvedValueOnce(page).mockResolvedValueOnce(page)
    .mockReturnValueOnce(delayed);
  const view = mount(teamActiveMemberRuns);
  try {
    await view.render();
    const summary = view.host.querySelector<HTMLDetailsElement>('.team-active-run-checkpoints')!;
    expect(summary.textContent).toContain('Gespeicherte 15-Minuten-Gerätemeldungen (1)');
    expect(summary.textContent).toContain('Quelle G#7');
    expect(summary.querySelector('time')?.dateTime).toBe(checkpoint.reportedAt);
    await act(async () => { summary.querySelector<HTMLButtonElement>('button')!.click(); });
    expect(view.onOpenCard).toHaveBeenCalledWith('card-1');
    await act(async () => { [...summary.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent === 'Lauf run-1 öffnen')!.click(); });
    expect(view.onOpenRun).toHaveBeenCalledWith('card-1', 'run-1');
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(view.host.querySelectorAll('.team-active-run-checkpoints li')).toHaveLength(1);
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(view.host.textContent).not.toContain('Quelle G#7');
    await act(async () => { rejectRead(new Error('Access revoked')); });
    expect(view.host.textContent).not.toContain('Quelle G#7');
    expect(view.host.textContent).toContain('Aktuelle Host-Meldungen nicht erreichbar');
  } finally { await view.unmount(); }
});

it('respects quieter Manager settings for checkpoint history', async () => {
  const teamActiveMemberRuns = vi.fn().mockResolvedValue({ observedAt: '2026-12-10T09:00:00.000Z',
    truncated: false, runs: [], checkpointsTruncated: false, checkpoints: [{ sourceId: 7,
      projectId: 'project', runId: 'run-1', cardId: 'card-1', cardTitle: 'Task 1',
      actorId: 'member-1', actorName: 'Member 1', reportedAt: '2026-12-10T08:45:00.000Z' }] });
  const view = mount(teamActiveMemberRuns, 'quiet');
  try {
    await view.render();
    expect(view.host.textContent).not.toContain('15-Minuten-Gerätemeldungen');
    expect(view.host.textContent).toContain('Keine aktiven Mitgliederläufe');
  } finally { await view.unmount(); }
});

it('keeps the host timestamp inspectable but retires a stale empty report during a stalled refresh', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'performance'] });
  const observedAt = '2026-12-10T09:00:00.000Z';
  const view = mount(vi.fn().mockResolvedValueOnce({ observedAt, runs: [], truncated: false })
    .mockReturnValue(new Promise(() => {})));
  try {
    await view.render();
    expect(view.host.querySelector('[role="status"]')?.textContent).toContain('Keine aktiven Mitgliederläufe');
    const source = view.host.querySelector<HTMLDetailsElement>('.team-active-runs-source')!;
    expect(source.open).toBe(false);
    const summary = source.querySelector('summary')!;
    summary.focus();
    expect(document.activeElement).toBe(summary);
    summary.click();
    expect(source.open).toBe(true);
    expect(source.querySelector('time')?.dateTime).toBe(observedAt);
    await act(async () => { vi.advanceTimersByTime(50_000); });
    expect(view.host.querySelector('[role="status"]')?.textContent).toContain('Host-Abfrage veraltet');
    expect(view.host.textContent).not.toContain('Keine aktiven Mitgliederläufe');
    expect(source.open).toBe(true);
  } finally { await view.unmount(); vi.useRealTimers(); }
});
