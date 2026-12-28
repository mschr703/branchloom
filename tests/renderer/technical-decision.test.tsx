// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { TechnicalDecision } from '../../src/renderer/components/TechnicalDecision';
import type { Detail } from '../../src/shared/topic-delegation';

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
