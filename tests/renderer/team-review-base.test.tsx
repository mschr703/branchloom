// @vitest-environment jsdom
import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { TeamReviewBaseActions, useReviewPromotion } from '../../src/renderer/components/TeamReviewBaseActions';
import type { JointOverview } from '../../src/shared/team-joint-result';
import type { ReviewBaseSharing } from '../../src/shared/team-review-base';

const id = (n: number) => n.toString().padStart(8, '0') + '-0000-4000-8000-000000000001';
const scope = { workspaceId: id(1), projectId: id(2), groupId: id(3), revision: 1 };
const owner = id(4), peer = id(5);
const commit = 'a'.repeat(40), baseCommit = 'b'.repeat(40), fingerprint = 'c'.repeat(64);
const stamp = '2026-03-10T09:00:00Z', expiresAt = '2026-03-10T10:00:00Z';
const both: ReviewBaseSharing = { commit, baseCommit, peerId: peer, baseRevision: 3, staged: true,
  mine: true, peer: true, seal: 'd'.repeat(64), revision: 1, expiresAt };
const preview = { approval: id(9), branch: 'branchloom/review-' + commit.slice(0, 12), commit, baseCommit,
  fileCount: 3, expectedRevision: 3, expiresAt: '2026-03-10T09:02:00Z' };
const local = { kind: 'commit', ready: true, checkoutPath: '/example/copy', localCommit: commit, commit, revision: 4 };
const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

async function mount(sharing: ReviewBaseSharing | null = both, memberId = owner) {
  vi.useFakeTimers({ now: Date.parse(stamp) });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const api = {
    reviewBaseSharing: vi.fn().mockResolvedValue(sharing),
    prepareReviewBase: vi.fn().mockResolvedValue(preview),
    promoteReviewBase: vi.fn().mockResolvedValue(local),
    setReviewBaseSharing: vi.fn(), stageReviewBase: vi.fn(),
  };
  vi.stubGlobal('studio', api);
  const status: JointOverview = { ...scope, selection: '1'.repeat(64), fingerprint, baseCommit, memberId,
    report: { outcome: 'fields-passed', commit, checkedAt: stamp, sharedAt: stamp }, owner: memberId === owner,
    parts: [owner, peer].map((actorId, i) => ({ actorId, cardId: id(10 + i), runId: id(12 + i), fileCount: i + 1,
      generation: 1, canShare: true, digest: String(i).repeat(64), sharedAt: stamp, branchConsent: { granted: true, revision: 1 } })) };
  const target = { ...scope, memberId, fingerprint, commit, confirmed: true as const };
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const onTransition = vi.fn();
  function Dialog(overrides: Partial<ComponentProps<typeof TeamReviewBaseActions>>) {
    const promotion = useReviewPromotion(onTransition);
    if (promotion.pending) return <p role="status">Pending</p>;
    if (promotion.error) return <p role="alert">{promotion.error}</p>;
    return <TeamReviewBaseActions status={status} target={target} disabled={false} onPromote={promotion.promote}
      paused={false} created={memberId === owner} names={new Map([[peer, 'Ada']])} onTransition={onTransition}
      {...overrides} />;
  }
  const render = (overrides: Partial<ComponentProps<typeof TeamReviewBaseActions>> = {}) => act(async () => {
    root.render(<Dialog {...overrides} />);
  });
  const button = (name: string) => host.querySelector<HTMLButtonElement>('.review-base-' + name);
  const click = async (name: string) => {
    expect(button(name)?.disabled, name).toBe(false);
    await act(async () => button(name)!.click());
  };
  onTestFinished(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  await render();
  await click('toggle');
  return { api, status, target, render, click, host, button, onTransition };
}

it('keeps the existing branch and the proposed base separate until the owner confirms the exact preview', async () => {
  const { api, target, button, host, click, onTransition } = await mount();
  expect(api.prepareReviewBase).not.toHaveBeenCalled();
  await click('prepare');
  expect(api.prepareReviewBase).toHaveBeenCalledExactlyOnceWith(target);
  expect(host.textContent).toContain('3 Dateien');
  expect(host.textContent).toContain('Ada');
  expect(host.querySelectorAll('code[title]')).toHaveLength(2);
  expect(api.promoteReviewBase).not.toHaveBeenCalled();
  expect(button('revoke')).toBeNull();
  await click('promote');
  expect(api.promoteReviewBase).toHaveBeenCalledExactlyOnceWith({ ...target, approval: preview.approval });
  expect(onTransition).toHaveBeenCalledExactlyOnceWith({ commit, revision: 4, local: true });
});

it('withdraws the preview after a consent change or an expired approval', async () => {
  const { api, click, button, host } = await mount();
  await click('prepare');
  api.reviewBaseSharing.mockResolvedValue({ ...both, staged: false, peer: false, seal: 'e'.repeat(64) });
  await tick(7001);
  expect(button('promote')).toBeNull();
  expect(button('prepare')).toBeNull();
  api.reviewBaseSharing.mockResolvedValue(both);
  await tick(7001);
  await click('prepare');
  await tick(106_000);
  expect(button('promote')).toBeNull();
  expect(host.textContent).toContain('abgelaufen');
  expect(api.promoteReviewBase).not.toHaveBeenCalled();
});

it('does not treat a failed promotion receipt as the new active commit', async () => {
  const { api, click, onTransition, host } = await mount();
  api.promoteReviewBase.mockResolvedValue({ ...local, localCommit: baseCommit });
  await click('prepare');
  await click('promote');
  expect(host.querySelector('[role=alert]')?.textContent).toContain('nicht bestätigt');
  expect(onTransition).not.toHaveBeenCalled();
});

it('keeps a second copy opt-in, bound to this contribution pair, without authorizing promotion', async () => {
  const initial = { ...both, peerId: owner, mine: false, staged: false };
  const { api, target, click, onTransition, button } = await mount(initial, peer);
  const granted = { ...initial, mine: true, revision: 2, seal: 'a'.repeat(64) };
  api.setReviewBaseSharing.mockResolvedValue(granted);
  await click('grant');
  expect(api.setReviewBaseSharing).not.toHaveBeenCalled();
  await click('confirm');
  expect(api.setReviewBaseSharing).toHaveBeenCalledExactlyOnceWith({ ...target, expectedRevision: 1, seal: initial.seal, grant: true });
  expect(button('prepare')).toBeNull();
  expect(api.stageReviewBase).not.toHaveBeenCalled();
  api.reviewBaseSharing.mockResolvedValue({ ...granted, staged: true });
  api.stageReviewBase.mockResolvedValue({ commit, expectedRevision: 4, fileCount: 3 });
  await click('stage');
  expect(api.stageReviewBase).toHaveBeenCalledExactlyOnceWith({ ...target, seal: granted.seal });
  expect(onTransition).toHaveBeenCalledWith({ commit, revision: 4, local: false });
  expect(button('stage')).toBeNull();
  expect(api.promoteReviewBase).not.toHaveBeenCalled();
});

it('keeps the existing Git route for a single author and refuses an outdated branch grant', async () => {
  const { api, status, button, render, click } = await mount(null);
  expect(button('grant')).toBeNull();
  await click('prepare');
  expect(button('promote')).not.toBeNull();
  await render({ status: { ...status, parts: status.parts.map(p => ({ ...p, branchConsent: undefined })) } });
  expect(button('toggle')).toBeNull();
  expect(api.promoteReviewBase).not.toHaveBeenCalled();
});

it('drops an outstanding approval after a project switch', async () => {
  const { api, target, status, click, render, button } = await mount();
  let resolve!: (value: typeof preview) => void;
  api.prepareReviewBase.mockReturnValue(new Promise(r => { resolve = r; }));
  await click('prepare');
  await render({ target: { ...target, projectId: id(20) }, status: { ...status, projectId: id(20) } });
  await act(async () => resolve(preview));
  await click('toggle');
  expect(button('promote')).toBeNull();
  expect(api.promoteReviewBase).not.toHaveBeenCalled();
});

it('allows withdrawal while paused but never approval or automatic activation', async () => {
  const { render, click, button, api, target } = await mount();
  await render({ paused: true });
  await click('toggle');
  expect(button('prepare')?.disabled).toBe(true);
  api.setReviewBaseSharing.mockResolvedValue({ ...both, mine: false, staged: false });
  await click('revoke');
  expect(api.setReviewBaseSharing).toHaveBeenCalledExactlyOnceWith({ ...target, seal: both.seal, expectedRevision: 1, grant: false });
  expect(button('grant')?.disabled).toBe(true);
  expect(api.promoteReviewBase).not.toHaveBeenCalled();
});

it('keeps the in-flight confirmation when refreshing the old grants removes the report', async () => {
  const { api, click, render, status, button, onTransition, host } = await mount();
  let resolve!: (value: typeof local) => void;
  api.promoteReviewBase.mockReturnValue(new Promise(r => { resolve = r; }));
  await click('prepare');
  await click('promote');
  await render({ status: { ...status, report: undefined, fingerprint: null } });
  await tick(8_000);
  expect(button('promote')).toBeNull();
  expect(host.querySelector('[role=status]')).not.toBeNull();
  await act(async () => resolve(local));
  expect(onTransition).toHaveBeenCalledExactlyOnceWith({ commit, revision: 4, local: true });
  expect(api.promoteReviewBase).toHaveBeenCalledTimes(1);
});

it.each([{ projectId: id(90) }, { memberId: id(91) }, { fingerprint: '0'.repeat(64) }])(
  'hides copy controls when the report belongs to a different target (%j)', async mismatch => {
    const { render, target, button } = await mount();
    await render({ target: { ...target, ...mismatch } });
    expect(button('toggle')).toBeNull();
  });
