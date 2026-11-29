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

async function render(fetchReceipts = vi.fn().mockResolvedValue([receipt]),
  openReview = vi.fn().mockResolvedValue({ transferId, hostAdvancedSinceBase: false })) {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    hostedTeamMemberReceipts: fetchReceipts, openHostedTeamMemberReview: openReview,
  } });
  await act(async () => { root.render(<TeamMemberReviewInbox hosted={hosted} board={null} />); });
  return { host, root, fetchReceipts, openReview };
}

afterEach(() => { document.body.replaceChildren(); });

describe('host member result inbox', () => {
  it('shows quarantined results and only imports after an explicit click', async () => {
    const { host, root, fetchReceipts, openReview } = await render();
    try {
      expect(fetchReceipts).toHaveBeenCalledWith(projectId);
      expect(host.textContent).toContain('Dana Dev');
      expect(host.textContent).toContain('Empfangen, noch nicht integriert');
      expect(openReview).not.toHaveBeenCalled();
      await act(async () => { (host.querySelector('button.secondary-button') as HTMLButtonElement).click(); });
      expect(openReview).toHaveBeenCalledWith({ projectId, transferId });
      expect(host.textContent).toContain('Der Projektstand wurde nicht geändert');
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
});
