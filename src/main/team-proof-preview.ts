import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { proofId, PROOF_DENIED, PROOF_TTL, PROOF_UNAVAILABLE, validProofPixels,
  type ProofKey, type ProofPreview, type ProofShare } from '../shared/team-design-proofs';
import type { TeamRemoteClient } from './team-remote-client';

type Session = { memberId: string; fingerprint: string };
type Ticket = { token: string; expiresAt: number; command: ProofShare; session: Session };
type Stored = { png: Buffer; cardId: string; cardTitle: string; revision: number; capturedAt: string };

/** No renderer-supplied pixels, paths, credentials or upload command ever cross this boundary. */
export class TeamProofPreview {
  private pending?: Ticket;
  private timer?: ReturnType<typeof setTimeout>;
  constructor(private readonly db: Database.Database, private readonly remote: TeamRemoteClient,
    private readonly deviceId: () => string, private readonly rgb: (png: Buffer) => string) {}

  private async eligible(key: ProofKey, revision: number, session: Session) {
    const list = await this.remote.sharedProofs(key, undefined, session);
    if (!list.canShare) throw new Error(PROOF_DENIED);
    if (!this.db.prepare(`SELECT 1 FROM design_card_proofs WHERE run_id = ? AND project_id = ? AND workspace_id = ?
      AND member_id = ? AND revision = ? AND png IS NOT NULL`).get(key.runId, key.projectId, key.workspaceId,
        key.expectedMemberId, revision)) throw new Error(PROOF_UNAVAILABLE);
    if (revision !== list.approvedRevision || list.items.some(item => item.runId === key.runId))
      throw new Error(PROOF_UNAVAILABLE);
  }

  async preview({ workspaceId, projectId, expectedMemberId, runId }: ProofKey): Promise<ProofPreview> {
    if (![workspaceId, projectId, expectedMemberId, runId].every(proofId)) throw new Error(PROOF_DENIED);
    const session = await this.remote.checkoutSession(workspaceId);
    if (expectedMemberId !== session.memberId) throw new Error(PROOF_DENIED);
    const row = this.db.prepare(`SELECT card_id AS cardId, card_title AS cardTitle, revision, png, captured_at AS capturedAt
      FROM design_card_proofs WHERE workspace_id = ? AND project_id = ? AND member_id = ? AND run_id = ?
      AND session_id IS NULL AND source = 'agent' AND png IS NOT NULL`)
      .get(workspaceId, projectId, expectedMemberId, runId) as Stored | undefined;
    if (!row || !(Date.parse(row.capturedAt) + PROOF_TTL > Date.now())) throw new Error(PROOF_UNAVAILABLE);
    const key = { workspaceId, projectId, expectedMemberId, runId };
    await this.eligible(key, row.revision, session);
    const picture = this.rgb(row.png);
    if (!validProofPixels(picture)) throw new Error(PROOF_UNAVAILABLE);
    const command: ProofShare = { ...key, action: 'share', revision: row.revision, picture,
      cardId: row.cardId, deviceId: this.deviceId() };
    const token = randomUUID(), expiresAt = Date.now() + 300_000;
    if (this.pending) this.cancel(this.pending.token);
    this.pending = { command, session, token, expiresAt };
    this.timer = setTimeout(() => this.cancel(token), 300_000);
    this.timer.unref();
    return { token, picture, revision: row.revision, cardTitle: row.cardTitle, expiresAt };
  }

  cancel(token: string) {
    if (!this.pending || this.pending.token !== token) return;
    this.pending = undefined;
    clearTimeout(this.timer);
  }

  async publish(token: string) {
    const pending = this.pending;
    if (!pending || pending.token !== token) throw new Error(PROOF_UNAVAILABLE);
    this.cancel(token);
    const { command, session, expiresAt } = pending;
    if (expiresAt <= Date.now()) throw new Error(PROOF_UNAVAILABLE);
    await this.eligible(command, command.revision, session);
    if (expiresAt <= Date.now()) throw new Error(PROOF_UNAVAILABLE);
    return this.remote.sharedProofs(command, command, session);
  }

  async remove({ workspaceId, projectId, expectedMemberId, runId }: ProofKey) {
    if (!proofId(runId)) throw new Error(PROOF_DENIED);
    const key = { workspaceId, projectId, expectedMemberId, runId };
    return this.remote.sharedProofs(key, { ...key, action: 'remove' });
  }
}
