// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TeamMemberReviewInbox } from '../../src/renderer/components/TeamMemberReviewInbox';
import type { HostedTeamWorkspace } from '../../src/main/team-local-service';
import type { MemberTransferReceipt } from '../../src/main/team-member-transfer-store';

const workspaceId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const projectId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const memberId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const cardId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const transferId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';

const hosted: HostedTeamWorkspace = {
  workspaceId, projectId, name: 'Example team', coordinatorUrl: 'http://127.0.0.1:5000',
  defaultMemberAccess: 'none', members: [{ id: memberId, workspaceId, displayName: 'Dana Dev',
    role: 'developer', roleRevision: 0, projectAccess: 'edit', extraCapabilities: ['share_result'], revokedAt: null }],
};
const receipt: MemberTransferReceipt = {
  state: 'quarantined', receivedAt: '2026-11-29T00:00:00.000Z',
  manifest: { protocolVersion: 1, workspaceId, projectId, cardId, runId: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
    memberId, deviceId: '11111111-1111-4111-8111-111111111111', transferId,
    baseCommit: 'a'.repeat(40), headCommit: 'b'.repeat(40), bundleBytes: 2048,
    bundleSha256: 'c'.repeat(64), changedPaths: ['src/example.ts'], createdAt: '2026-11-29T00:00:00.000Z' },
};

const diff = { transferId, cardId, baseCommit: 'a'.repeat(40), headCommit: 'b'.repeat(40),
  hostHeadNow: 'a'.repeat(40), hostRelation: 'at-base' as const, fingerprint: 'd'.repeat(64),
  files: [{ path: 'src/example.ts', lines: [
    { kind: 'hunk' as const, text: '@@ -1 +1 @@', oldLine: null, newLine: null },
    { kind: 'removed' as const, text: 'old', oldLine: 1, newLine: null },
    { kind: 'added' as const, text: 'new', oldLine: null, newLine: 1 },
  ] }] };

async function render(fetchReceipts = vi.fn().mockResolvedValue([receipt]),
  openReview = vi.fn().mockResolvedValue({ transferId, hostAdvancedSinceBase: false, reviewPath: 'C:\\reviews\\example' }),
  previewDiff = vi.fn().mockResolvedValue(diff)) {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    hostedTeamMemberReceipts: fetchReceipts, openHostedTeamMemberReview: openReview,
    previewHostedTeamMemberReviewDiff: previewDiff,
  } });
  await act(async () => { root.render(<TeamMemberReviewInbox hosted={hosted} board={null} />); });
  return { host, root, fetchReceipts, openReview, previewDiff };
}

afterEach(() => { document.body.replaceChildren(); });

describe('host member result inbox', () => {
  it('shows quarantined results and only imports after an explicit click', async () => {
    const { host, root, fetchReceipts, openReview, previewDiff } = await render();
    try {
      expect(fetchReceipts).toHaveBeenCalledWith(projectId);
      expect(host.textContent).toContain('Dana Dev');
      expect(host.textContent).toContain('Empfangen, noch nicht integriert');
      expect(openReview).not.toHaveBeenCalled();
      await act(async () => { (host.querySelector('button.secondary-button') as HTMLButtonElement).click(); });
      expect(openReview).toHaveBeenCalledWith({ projectId, transferId });
      expect(previewDiff).toHaveBeenCalledWith({ projectId, transferId });
      expect(host.textContent).toContain('Der Projektstand wurde nicht geändert');
      expect(host.textContent).toContain('Änderungen im isolierten Checkout');
      expect(host.textContent).toContain('Kein Merge, Testnachweis oder Freigabe');
      const file = host.querySelector('.team-member-review-diff-file') as HTMLDetailsElement;
      expect(file.textContent).not.toContain('new');
      await act(async () => { file.open = true; file.dispatchEvent(new Event('toggle')); });
      expect(file.textContent).toContain('+new');
    } finally { await act(async () => root.unmount()); }
  });

  it('does not show another workspace result and reports an import failure', async () => {
    const wrong = { ...receipt, manifest: { ...receipt.manifest, workspaceId: '22222222-2222-4222-8222-222222222222' } };
    const openReview = vi.fn().mockRejectedValue(new Error('Bundle verification failed'));
    const { host, root } = await render(vi.fn().mockResolvedValue([wrong, receipt]), openReview);
    try {
      expect(host.querySelectorAll('.team-member-review-list>li')).toHaveLength(1);
      await act(async () => { (host.querySelector('button.secondary-button') as HTMLButtonElement).click(); });
      expect(host.textContent).toContain('Bundle verification failed');
      expect(host.textContent).not.toContain('Der Projektstand wurde nicht geändert');
    } finally { await act(async () => root.unmount()); }
  });

  it('keeps the isolated review visible when the bounded diff cannot be displayed', async () => {
    const previewDiff = vi.fn().mockRejectedValue(new Error('Member result diff exceeds the 256 KiB preview limit.'));
    const { host, root } = await render(undefined, undefined, previewDiff);
    try {
      await act(async () => { (host.querySelector('button.secondary-button') as HTMLButtonElement).click(); });
      expect(host.textContent).toContain('Review-Checkout geprüft');
      expect(host.textContent).toContain('256 KiB preview limit');
      expect(host.textContent).toContain('C:\\reviews\\example');
      expect(host.querySelector('.team-member-review-diff-file')).toBeNull();
    } finally { await act(async () => root.unmount()); }
  });

  it('warns when the host branch diverged from the imported base', async () => {
    const { host, root } = await render(undefined, undefined,
      vi.fn().mockResolvedValue({ ...diff, hostRelation: 'diverged' }));
    try {
      await act(async () => { (host.querySelector('button.secondary-button') as HTMLButtonElement).click(); });
      expect(host.textContent).toContain('von der reservierten Git-Basis entfernt');
    } finally { await act(async () => root.unmount()); }
  });

  it('ignores a delayed manual refresh from a project that is no longer open', async () => {
    let finishOldRefresh!: (value: MemberTransferReceipt[]) => void;
    const oldRefresh = new Promise<MemberTransferReceipt[]>((resolve) => { finishOldRefresh = resolve; });
    const fetchReceipts = vi.fn().mockResolvedValueOnce([receipt])
      .mockImplementationOnce(() => oldRefresh).mockResolvedValueOnce([]);
    const { host, root } = await render(fetchReceipts);
    try {
      expect(host.textContent).toContain('Dana Dev');
      await act(async () => { (host.querySelector('button.text-button') as HTMLButtonElement).click(); });
      expect(fetchReceipts).toHaveBeenCalledTimes(2);
      const nextProject = { ...hosted, projectId: '22222222-2222-4222-8222-222222222222',
        workspaceId: '33333333-3333-4333-8333-333333333333' };
      await act(async () => { root.render(<TeamMemberReviewInbox hosted={nextProject} board={null} />); });
      expect(fetchReceipts).toHaveBeenLastCalledWith(nextProject.projectId);
      expect(host.textContent).toContain('Noch kein Ergebnis wurde ausdrücklich geteilt');
      await act(async () => { finishOldRefresh([receipt]); });
      expect(host.textContent).not.toContain('Dana Dev');
      expect(host.textContent).toContain('Noch kein Ergebnis wurde ausdrücklich geteilt');
    } finally { await act(async () => root.unmount()); }
  });
});
