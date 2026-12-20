import { validManagerId } from './team-manager-check-validation';
import { memberRunFreshness } from './member-run-freshness';

export const supplementInvalid = 'Invalid run supplement.';
export const supplementDenied = 'Run supplement access denied.';
export const supplementChanged = 'Run supplement no longer current.';
export const supplementOutcomes = ['considered', 'question', 'blocked'] as const;
export type SupplementOutcome = typeof supplementOutcomes[number];
export type SupplementScope = { workspaceId: string; expectedMemberId: string; projectId: string; cardId: string; runId: string };
export type SupplementAction = SupplementScope & (
  { action: 'status' } |
  { action: 'offer'; confirmed: true; requestId: string; actorId: string; revision: number; text: string;
    assignmentId?: string; assignmentRevision?: number } |
  { action: 'release' | 'decline' | 'withdraw'; confirmed: true; requestId: string } |
  { action: 'review'; confirmed: true; requestId: string; accepted: boolean; note: string; evidence: string }
);
export type SupplementReply = { requestId: string; receipt: string; outcome: SupplementOutcome; text: string };
export type SupplementWorker = SupplementScope & { deviceId: string; proof: string } & (
  { action: 'register' } | { action: 'read' } | { action: 'reply' } & SupplementReply);
export type SupplementCommand = SupplementAction | SupplementWorker | (SupplementAction & { deviceId: string; proof: string });
export type SupplementDelivery = { requestId: string; receipt: string; text: string };
export type SupplementReceipt = { confirmed: true } | { request: SupplementDelivery | null };
export type SupplementLink = { runId: string; state: 'available' | 'offered' | 'released' | 'fetched' | 'answered' |
  'expired' | 'declined' | 'withdrawn' | 'review' | 'approved' | 'rework' };
export type SupplementReport = SupplementScope & SupplementLink & {
  requestId: string; senderId: string; actorId: string; revision: number; text: string; createdAt: string;
  releasedAt: string | null; fetchedAt: string | null; closedAt: string | null;
  reply: { outcome: SupplementOutcome; text: string; at: string } | null;
  review: { accepted: boolean; note: string; reviewerId: string; at: string } | null;
  evidence?: string;
  canRelease: boolean; canWithdraw: boolean;
};

export function liveSupplement(card: { id: string; revision: number; completedAt: string | null;
  supplement?: SupplementLink; memberRun: { runId: string; state: 'running' | 'dispatching' | 'reserved';
    stopRequestedAt: string | null; updatedAt: string } | null }, observedAt: string) {
  const run = card.memberRun;
  return !!(card.supplement?.state === 'available' && !card.completedAt && run && run.runId === card.supplement.runId
    && run.state === 'running' && !run.stopRequestedAt && memberRunFreshness(run.state, run.updatedAt, observedAt) === 'fresh');
}

export function checkedSupplementLink(value: unknown): SupplementLink {
  const link = value as SupplementLink;
  if (!link || !validManagerId(link.runId) || !['available','offered','released','fetched','answered','expired',
    'declined','withdrawn','review','approved','rework'].includes(link.state)) throw Error(supplementInvalid);
  return { runId: link.runId, state: link.state };
}

export function supplementScope(input: SupplementScope): SupplementScope {
  const { workspaceId, projectId, expectedMemberId, cardId, runId } = input;
  if (![workspaceId, projectId, expectedMemberId, cardId, runId].every(validManagerId)) throw Error(supplementInvalid);
  return { workspaceId, projectId, expectedMemberId, cardId, runId };
}

export function validSupplementReply(reply: SupplementReply): boolean {
  return validManagerId(reply.requestId) && validManagerId(reply.receipt) && supplementOutcomes.includes(reply.outcome)
    && typeof reply.text === 'string' && !!reply.text.trim() && reply.text.length <= 240;
}

/** Never forward worker-only credentials or operations from the renderer. */
export function checkSupplementAction(input: SupplementAction) {
  const keys = Object.keys(supplementScope(input));
  if (input.action !== 'status') {
    if (input.confirmed !== true || !validManagerId(input.requestId)) throw Error(supplementInvalid);
    keys.push('confirmed', 'requestId');
    if (input.action === 'offer') {
      if (!validManagerId(input.actorId) || !Number.isSafeInteger(input.revision) || input.revision < 0 ||
        typeof input.text !== 'string' || !input.text.trim() || input.text.length > 240) throw Error(supplementInvalid);
      keys.push('actorId', 'revision', 'text');
      if (input.assignmentId !== undefined || input.assignmentRevision !== undefined) {
        if (!validManagerId(input.assignmentId) || !Number.isSafeInteger(input.assignmentRevision) ||
          !(input.assignmentRevision! > 0)) throw Error(supplementInvalid);
        keys.push('assignmentId', 'assignmentRevision');
      }
    } else if (input.action === 'review') {
      if (typeof input.note !== 'string' || !input.note.trim() || input.note.length > 240 ||
        typeof input.accepted !== 'boolean' || typeof input.evidence !== 'string' ||
        !/^[a-f0-9]{64}$/.test(input.evidence)) throw Error(supplementInvalid);
      keys.push('accepted', 'note', 'evidence');
    } else if (!['release', 'decline', 'withdraw'].includes(input.action)) throw Error(supplementInvalid);
  }
  if (Object.keys(input).some(k => k !== 'action' && !keys.includes(k))) throw Error(supplementInvalid);
}
