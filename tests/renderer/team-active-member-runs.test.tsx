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

function mount(teamActiveMemberRuns: ReturnType<typeof vi.fn>) {
  Object.defineProperty(window, 'studio', { configurable: true, value: { teamActiveMemberRuns } });
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const onOpenCard = vi.fn();
  return { host, root, onOpenCard, render: async () => act(async () => {
    root.render(<TeamActiveMemberRuns workspaceId="workspace" projectId="project"
      visibleCards={['card-1']} onOpenCard={onOpenCard} />);
  }), unmount: async () => act(async () => { root.unmount(); }) };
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
    expect(teamActiveMemberRuns).toHaveBeenCalledWith({ workspaceId: 'workspace', projectId: 'project' });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.team-active-run-identity button')!.click(); });
    expect(view.onOpenCard).toHaveBeenCalledWith('card-1');
    expect(view.host.querySelectorAll('.team-active-run-identity button')).toHaveLength(1);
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
