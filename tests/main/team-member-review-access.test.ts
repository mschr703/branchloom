import { describe, expect, it, vi } from 'vitest';
import { hostedMemberReceiptForReview, hostedMemberReceipts, openHostedMemberReview } from '../../src/main/team-member-review-access';
import type { MemberTransferReceipt } from '../../src/main/team-member-transfer-store';

const projectId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const workspaceId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const transferId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const receipt = { manifest: { projectId, workspaceId, transferId } } as MemberTransferReceipt;

describe('owner-side member result access', () => {
  it('denies a non-host before reading any receipt', async () => {
    const hosted = vi.fn().mockResolvedValue(null);
    const store = { listProjectReceipts: vi.fn(), receipt: vi.fn() };
    await expect(hostedMemberReceipts(projectId, hosted, store)).rejects.toThrow('not hosted');
    await expect(hostedMemberReceiptForReview({ projectId, transferId }, hosted, store)).rejects.toThrow('not hosted');
    expect(store.listProjectReceipts).not.toHaveBeenCalled();
    expect(store.receipt).not.toHaveBeenCalled();
  });

  it('rejects a receipt from another project or workspace, including the list', async () => {
    const hosted = vi.fn().mockResolvedValue({ workspaceId });
    const wrong = { ...receipt, manifest: { ...receipt.manifest, projectId: 'different' } };
    await expect(hostedMemberReceipts(projectId, hosted, { listProjectReceipts: () => [wrong] }))
      .rejects.toThrow('another workspace or project');
    await expect(hostedMemberReceiptForReview({ projectId, transferId }, hosted, { receipt: () => wrong }))
      .rejects.toThrow('does not belong');
    const wrongWorkspace = { ...receipt, manifest: { ...receipt.manifest, workspaceId: 'different' } };
    await expect(hostedMemberReceiptForReview({ projectId, transferId }, hosted, { receipt: () => wrongWorkspace }))
      .rejects.toThrow('does not belong');
  });

  it('allows the owner to inspect only an exact matching transfer', async () => {
    const hosted = vi.fn().mockResolvedValue({ workspaceId });
    expect(await hostedMemberReceipts(projectId, hosted, { listProjectReceipts: () => [receipt] })).toEqual([receipt]);
    expect(await hostedMemberReceiptForReview({ projectId, transferId }, hosted,
      { receipt: (id) => id === transferId ? receipt : null })).toBe(receipt);
    await expect(hostedMemberReceiptForReview({ projectId, transferId: 'different' }, hosted,
      { receipt: () => receipt })).rejects.toThrow('does not belong');
    await expect(hostedMemberReceiptForReview({ projectId, transferId }, hosted,
      { receipt: () => null })).rejects.toThrow('does not belong');
  });

  it('never opens the OS folder when authorization or import fails', async () => {
    const hosted = vi.fn().mockResolvedValue({ workspaceId });
    const openPath = vi.fn().mockResolvedValue('');
    const importResult = vi.fn().mockImplementation(() => { throw new Error('Invalid bundle'); });
    await expect(openHostedMemberReview({ projectId, transferId }, hosted,
      { receipt: () => null }, importResult, openPath)).rejects.toThrow('does not belong');
    expect(importResult).not.toHaveBeenCalled();
    await expect(openHostedMemberReview({ projectId, transferId }, hosted,
      { receipt: () => receipt }, importResult, openPath)).rejects.toThrow('Invalid bundle');
    expect(openPath).not.toHaveBeenCalled();
  });
});
