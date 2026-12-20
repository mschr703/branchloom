// @vitest-environment jsdom
import { act, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { TeamCardRunUpdates } from '../../src/renderer/components/TeamCardRunUpdates';

it.each(['revoked', 'timeout', 'older page', 'hidden', 'strict'])(
  'revalidates private run details separately from public events (%s)', async mode => {
    vi.useFakeTimers();
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const scope = { projectId: 'game', workspaceId: 'team', expectedMemberId: 'reader', cardId: 'shop' };
    const runId = 'running-1';
    const occurredAt = new Date().toISOString();
    const event = { projectId: scope.projectId, cardId: scope.cardId, cardTitle: 'Shop', runId, actorId: 'worker',
      actorName: 'Alex', kind: 'succeeded', occurredAt, sequence: 2 };
    const page = { events: [event], hasMore: mode === 'older page', observedAt: occurredAt };
    const report = { ...scope, runId, requestId: 'request', state: 'review', text: 'Private request', createdAt: occurredAt,
      canRelease: true, reply: { outcome: 'question', text: 'Private reply', at: occurredAt } };
    let release!: () => void;
    const pending = new Promise(resolve => { release = () => resolve(report); });
    const status = vi.fn().mockResolvedValueOnce(report);
    if (mode === 'strict') status.mockResolvedValueOnce(report);
    if (mode === 'timeout') status.mockReturnValue(pending);
    else status.mockRejectedValue(Error('denied'));
    const events = vi.fn().mockResolvedValueOnce(page).mockImplementation(async (input: { beforeSequence?: number }) =>
      input.beforeSequence ? { ...page, events: [{ ...event, sequence: 1 }], hasMore: false } : page);
    vi.stubGlobal('studio', { teamManagerSettings: async () => ({ initiative: 'attentive' }),
      teamCardRunEvents: events, teamRunSupplement: status });
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    onTestFinished(async () => {
      await act(async () => root.unmount());
      host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers();
    });
    const updates = <TeamCardRunUpdates {...scope} active focusRun={{ runId, token: 1 }} />;
    await act(async () => root.render(mode === 'strict' ? <StrictMode>{updates}</StrictMode> : updates));
    expect(status).toHaveBeenCalledWith({ ...scope, runId, action: 'status' });
    expect(host.textContent).toContain('Private request');
    expect(host.textContent).toContain('Private reply');
    expect(host.textContent).not.toContain('Für meinen laufenden Agenten freigeben');
    if (mode === 'older page') {
      const more = [...host.querySelectorAll('button')].find(button => /älter/i.test(button.textContent ?? ''))!;
      await act(async () => more.click());
      expect(events).toHaveBeenLastCalledWith({ ...scope, runId, beforeSequence: 2 });
    }
    const before = events.mock.calls.length;
    if (mode === 'hidden') {
      vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
      await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    } else {
      await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
      expect(status).toHaveBeenCalledTimes(mode === 'strict' ? 3 : 2);
      if (mode === 'timeout') {
        await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
        expect(host.textContent).not.toContain('Private');
        expect(status).toHaveBeenCalledTimes(2);
        await act(async () => release());
      }
    }
    if (mode === 'older page') expect(events).toHaveBeenCalledTimes(before);
    expect(host.textContent).toContain('Quelle #2');
    expect(host.textContent).not.toContain('Private');
    expect(host.querySelector('.team-run-supplement')).toBeNull();
  });
