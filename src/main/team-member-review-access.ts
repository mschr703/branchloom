import type { HostedTeamWorkspace } from './team-local-service';
import type { MemberTransferReceipt, TeamMemberTransferStore } from './team-member-transfer-store';
import type { TeamMemberReviewImport } from './team-member-review-import';

type HostedProject = (projectId: string) => Promise<Pick<HostedTeamWorkspace, 'workspaceId'> | null>;

/** Require the local owner credential before exposing host-only transfer metadata. */
export async function hostedMemberReceipts(projectId: string, hostedProject: HostedProject,
  store: Pick<TeamMemberTransferStore, 'listProjectReceipts'>): Promise<MemberTransferReceipt[]> {
  if (typeof projectId !== 'string') throw new Error('Invalid member result project.');
  const hosted = await hostedProject(projectId);
  if (!hosted) throw new Error('This project is not hosted on this device.');
  const receipts = store.listProjectReceipts(projectId);
  if (receipts.some((receipt) => receipt.manifest.projectId !== projectId ||
    receipt.manifest.workspaceId !== hosted.workspaceId)) {
    throw new Error('A received member result belongs to another workspace or project.');
  }
  return receipts;
}

/** The caller may import only this exact receipt, after the owner check. */
export async function hostedMemberReceiptForReview(input: { projectId: string; transferId: string },
  hostedProject: HostedProject,
  store: Pick<TeamMemberTransferStore, 'receipt'>): Promise<MemberTransferReceipt> {
  if (!input || typeof input.projectId !== 'string' || typeof input.transferId !== 'string') {
    throw new Error('Invalid member review request.');
  }
  const hosted = await hostedProject(input.projectId);
  if (!hosted) throw new Error('This project is not hosted on this device.');
  const receipt = store.receipt(input.transferId);
  if (!receipt || receipt.manifest.projectId !== input.projectId ||
    receipt.manifest.workspaceId !== hosted.workspaceId || receipt.manifest.transferId !== input.transferId) {
    throw new Error('This result does not belong to the hosted project.');
  }
  return receipt;
}

/** Keep authorization, validation, import and OS open in that order. */
export async function openHostedMemberReview(input: { projectId: string; transferId: string },
  hostedProject: HostedProject, store: Pick<TeamMemberTransferStore, 'receipt'>,
  importResult: () => TeamMemberReviewImport, openPath: (path: string) => Promise<string>): Promise<TeamMemberReviewImport> {
  await hostedMemberReceiptForReview(input, hostedProject, store);
  const imported = importResult();
  const error = await openPath(imported.reviewPath);
  if (error) throw new Error(`Could not open the isolated review folder: ${error}`);
  return imported;
}
