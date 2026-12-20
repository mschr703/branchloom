import { createHash, randomBytes } from 'node:crypto';
import { checkedSupplementLink, checkSupplementAction, supplementScope, supplementDenied, supplementInvalid,
  supplementOutcomes, type SupplementAction, type SupplementWorker, type SupplementReport, type SupplementScope,
  type SupplementReceipt, type SupplementReply } from '../shared/team-run-supplement';
import { validManagerId } from '../shared/team-manager-check-validation';
import { supplementText } from './team-run-supplement';

const validTime = (time: unknown) => typeof time === 'string' && time.length === 24 &&
  Number.isFinite(Date.parse(time)) && new Date(time).toISOString() === time;
function invalid(): never { throw Error(supplementInvalid); }

export function checkedSupplementReport(raw: unknown, input: SupplementAction): SupplementReport {
  const view = raw as SupplementReport;
  const scope = supplementScope(input);
  const { reply, review, state } = view;
  checkedSupplementLink(view);
  if (!Object.entries(scope).every(([key, value]) => view[key as keyof SupplementScope] === value) ||
    ![view.requestId,view.actorId,view.senderId].every(validManagerId) ||
    !Number.isSafeInteger(view.revision) || view.revision < 0 || !validTime(view.createdAt) ||
    [view.releasedAt,view.fetchedAt,view.closedAt].some(time => time !== null && !validTime(time)) ||
    typeof view.canRelease !== 'boolean' || typeof view.canWithdraw !== 'boolean' ||
    (view.fetchedAt && (!view.releasedAt || view.closedAt)) || (reply !== null && (!view.fetchedAt ||
      !validTime(reply.at) || !supplementOutcomes.includes(reply.outcome))) ||
    (review !== null && (!validTime(review.at) || !validManagerId(review.reviewerId) ||
      typeof review.accepted !== 'boolean' || reply?.outcome !== 'considered')) ||
    (view.evidence !== undefined && (typeof view.evidence !== 'string' || !/^[a-f0-9]{64}$/.test(view.evidence) ||
      state !== 'review' || reply?.outcome !== 'considered')) ||
    (state === 'offered' && (view.releasedAt || view.closedAt)) || state === 'available' ||
    (state === 'released' && (!view.releasedAt || view.fetchedAt)) || (state === 'fetched' && !view.fetchedAt) ||
    (state === 'answered' && !reply) || (state === 'review' && (!view.releasedAt || review)) ||
    (state === 'approved' && !review?.accepted) || (state === 'rework' && review?.accepted !== false) ||
    (view.canRelease && (state !== 'offered' || view.actorId !== input.expectedMemberId)) ||
    (input.action !== 'status' && input.requestId !== view.requestId) ||
    (input.action === 'offer' && (view.text !== input.text || input.actorId !== view.actorId ||
      view.senderId !== input.expectedMemberId || input.revision !== view.revision)) ||
    (input.action === 'release' && !view.releasedAt) || (input.action === 'withdraw' && state !== 'withdrawn') ||
    (input.action === 'decline' && state !== 'declined') ||
    (input.action === 'review' && (!review || review.accepted !== input.accepted || review.note !== input.note ||
      review.reviewerId !== input.expectedMemberId))) invalid();
  return { ...scope, requestId: view.requestId, state, senderId: view.senderId, actorId: view.actorId,
    revision: view.revision, text: supplementText(view.text), createdAt: view.createdAt, closedAt: view.closedAt,
    releasedAt: view.releasedAt, fetchedAt: view.fetchedAt, canRelease: view.canRelease, canWithdraw: view.canWithdraw,
    reply: reply && { at: reply.at, text: supplementText(reply.text), outcome: reply.outcome },
    review: review && { at: review.at, accepted: review.accepted, reviewerId: review.reviewerId, note: supplementText(review.note) },
    ...(view.evidence && { evidence: view.evidence }) };
}

export function checkedSupplementReceipt(raw: unknown, input: SupplementWorker): SupplementReceipt {
  if (!raw || typeof raw !== 'object') invalid();
  if (input.action !== 'read') {
    if (!('confirmed' in raw) || raw.confirmed !== true) invalid();
    return { confirmed: true };
  }
  if (!('request' in raw)) invalid();
  if (raw.request === null) return { request: null };
  const request = raw.request as import('../shared/team-run-supplement').SupplementDelivery;
  if (!request || !validManagerId(request.requestId) || !validManagerId(request.receipt)) invalid();
  return { request: { requestId: request.requestId, receipt: request.receipt, text: supplementText(request.text) } };
}

export type SupplementExchange = (reply?: SupplementReply) => Promise<SupplementReceipt>;

/** Free-form diagnostics, tool traffic, command output and raw JSON stay outside the activity buffer. */
export function supplementDisplay(event: Record<string, unknown>): string {
  if (event.type === 'turn.started') return 'Codex bearbeitet den Auftrag.\r\n';
  if (event.type === 'turn.failed' || event.type === 'error') return 'Codex meldet einen Fehler.\r\n';
  if (event.type === 'turn.completed') return 'Codex-Durchlauf beendet.\r\n';
  if (event.type !== 'item.completed' || !event.item || typeof event.item !== 'object') return '';
  const item = event.item as Record<string, unknown>;
  if (item.type === 'file_change') return 'Codex meldet eine Dateiänderung.\r\n';
  if (item.type !== 'agent_message' || typeof item.text !== 'string') return '';
  try { return supplementText(item.text.trim().replace(/\s+/gu, ' '), 2000) + '\r\n'; }
  catch { return '[Technische Ausgabe ausgeblendet.]\r\n'; }
}
type Auth = { proof: string; deviceId: string };
type Binding = { key: string; auth: Auth; current: () => Promise<void> };
type Transport = { teamRunSupplement(input: SupplementAction, auth?: Auth): Promise<SupplementReport> };
type WorkerTransport = (input: SupplementWorker) => Promise<SupplementReceipt>;

/** Only the digest is attached to the original, one-shot claim. */
export function newSupplementProof() {
  const proof = randomBytes(32).toString('base64url');
  return { proof, digest: createHash('sha256').update(proof).digest('hex') };
}

/** Only the local main process has the worker proof. It is not the MCP bearer. */
export class RunSupplementChannels {
  private channels = new Map<string, Binding>();

  async register(scope: SupplementScope, deviceId: string, proof: string, remote: WorkerTransport,
    current: () => Promise<void>): Promise<SupplementExchange> {
    await current();
    const target = supplementScope(scope);
    const auth = { deviceId, proof };
    const binding = { key: JSON.stringify(target), auth, current };
    const confirmed = await remote({ ...target, ...auth, action: 'register' });
    if (!('confirmed' in confirmed) || !confirmed.confirmed) invalid();
    await current();
    this.channels.set(scope.runId, binding);
    return async reply => {
      if (reply) supplementText(reply.text);
      await current();
      if (binding !== this.channels.get(scope.runId)) throw Error(supplementDenied);
      const result = await remote(reply ? { ...target, ...auth, ...reply, action: 'reply' } : { ...target, ...auth, action: 'read' });
      await current();
      if (binding !== this.channels.get(scope.runId)) throw Error(supplementDenied);
      return result;
    };
  }

  close(runId: string) { this.channels.delete(runId); }

  async member(remote: Transport, action: SupplementAction) {
    checkSupplementAction(action);
    if (action.action === 'offer') supplementText(action.text);
    if (action.action === 'review') supplementText(action.note);
    const binding = this.channels.get(action.runId);
    const local = binding && binding.key === JSON.stringify(supplementScope(action)) ? binding : null;
    const release = action.action === 'release' || action.action === 'decline';
    if (release && !local) throw Error(supplementDenied);
    if (release) await local!.current();
    const result = await remote.teamRunSupplement(action, release ? local!.auth : undefined);
    if (release) await local!.current();
    return { ...result, canRelease: result.canRelease && !!local && this.channels.get(action.runId) === local };
  }
}
