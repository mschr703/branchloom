// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { TechnicalDecision } from '../../src/renderer/components/TechnicalDecision';
import type { Detail } from '../../src/shared/topic-delegation';

it.each(['closed', 'hidden', 'frozen'])('does not rearm an overdue decision after the manager was %s', async mode => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div'), root = createRoot(host);
  document.body.append(host);
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  onTestFinished(async () => {
    await act(async () => root.unmount());
    hidden.mockRestore();
    host.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const detail: Detail = { groupId: 'group', revision: 1, checkRevision: 2, checkedAt: new Date().toISOString(),
    commit: 'a'.repeat(40), runs: ['first', 'second'] };
  const scope = { projectId: 'p', memberId: 'm', workspaceId: 'w' };
  const answer = (state: string, remaining = 0) => ({ topics: { rules: [], canDelegate: true,
    questions: [{ id: 'joint', deadline: { groupId: 'group', state, due: 100, remaining } }] } });
  let release!: (response: ReturnType<typeof answer>) => void;
  const refresh = new Promise<ReturnType<typeof answer>>(resolve => { release = resolve; });
  const load = vi.fn().mockResolvedValueOnce(answer('pending', 1_000)).mockReturnValueOnce(refresh);
  const submitted = vi.fn();
  vi.stubGlobal('studio', { teamDecisions: load, decideForTeam: submitted });
  const view = <TechnicalDecision scope={scope} detail={detail} areas={['Rails']} reload={vi.fn()} />;
  await act(async () => root.render(view));
  expect(host.querySelectorAll('button')).toHaveLength(2);
  await act(async () => {
    if (mode === 'closed') root.render(null);
    if (mode === 'hidden') { hidden.mockReturnValue(true); document.dispatchEvent(new Event('visibilitychange')); }
    if (mode === 'frozen') window.dispatchEvent(new Event('pagehide'));
  });
  await act(async () => {
    if (mode === 'closed') root.render(view);
    if (mode === 'hidden') { hidden.mockReturnValue(false); document.dispatchEvent(new Event('visibilitychange')); }
    if (mode === 'frozen') window.dispatchEvent(new Event('pageshow'));
  });
  expect(load).toHaveBeenCalledTimes(2);
  // A slow reply cannot keep an earlier timeout alive during the delivery window.
  await act(async () => { await vi.advanceTimersByTimeAsync(1_001); });
  expect(submitted).not.toHaveBeenCalled();
  await act(async () => { release(answer('expired')); });
  expect(host.textContent).toMatch(/abgelaufen|expired|elapsed/i);
  await act(async () => { await vi.advanceTimersByTimeAsync(61_000); });
  expect(submitted).not.toHaveBeenCalled();
});

it('needs one click for a delegated detail and respects the timer in an open manager', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div'), root = createRoot(host);
  document.body.append(host);
  onTestFinished(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const detail: Detail = { groupId: 'group', revision: 1, checkRevision: 2, checkedAt: new Date().toISOString(),
    commit: 'a'.repeat(40), runs: ['first', 'second'] };
  const scope = { projectId: 'project', memberId: 'lead', workspaceId: 'workspace' };
  const rules = [{ id: 'rail', topic: 'Rails', members: ['lead'], delegation: { now: true, minutes: 1 } }];
  const known = { topics: { rules, canDelegate: true, questions: [] } };
  // The coordinator owns the delay. The device clock may be many hours ahead.
  const due = Date.now() - 3_600_000;
  const submitted = vi.fn(async () => ({ topics: { ...known.topics,
    questions: [{ id: 'joint', deadline: { groupId: 'group', state: 'pending', due, remaining: 60_000 } }] } }));
  vi.stubGlobal('studio', { teamDecisions: async () => known, decideForTeam: submitted });
  const reload = vi.fn();
  const view = <TechnicalDecision scope={scope} detail={detail} areas={['Rails']} reload={reload} />;
  await act(async () => root.render(view));
  expect(submitted).not.toHaveBeenCalled();
  await act(async () => host.querySelector<HTMLButtonElement>('button.secondary-button')!.click());
  expect(submitted).toHaveBeenCalledExactlyOnceWith({ ...scope, action: 'topic', change: { kind: 'detail', detail, timing: 'now', rule: 'rail' } });
  await act(async () => { await vi.advanceTimersByTimeAsync(59_999); });
  expect(submitted).toHaveBeenCalledTimes(1);
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(submitted).toHaveBeenLastCalledWith({ ...scope, action: 'topic', change: { kind: 'settle', id: 'joint' } });
});
