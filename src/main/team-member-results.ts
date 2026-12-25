import type Database from 'better-sqlite3';
import type { TeamMemberTransferStore, MemberTransferReceipt } from './team-member-transfer-store';
import { daysLeft, type ResultRetention } from './team-member-result-cleaning';
import { requireTeamProjectCapability } from './team-workspace';

export type MemberResultDecision = 'adopted' | 'declined';
/** `taken-back` says that an adopted result left the project again. Everybody then reads it as declined. */
export type MemberResultAnswer = MemberResultDecision | 'taken-back';
/** A result a member handed over, and what the owner made of it. */
export interface MemberResult extends MemberTransferReceipt {
  decision: MemberResultDecision | null;
  decidedAt: string | null;
  /** The package is no longer there, so nobody can pick it up any more. */
  missing?: true;
  /** It is gone because the time after the decision was over. */
  removed?: true;
  /** Until then the owner can still adopt what they declined. */
  daysLeft?: number;
}
/** What everyone in the project sees at the card. Only the owner and the sender see more. */
export interface MemberResultDecisionReceipt { transferId: string; decision: MemberResultDecision; decidedAt: string }
export interface CardResult { transferId: string; runId: string; memberId: string; receivedAt: string; decision: MemberResultDecision | null }

export const RESULT_GONE = 'The team server no longer has this result.';
export const RESULT_ADOPTED = 'This result is already in the project.';
export const RESULT_DENIED = 'Only the owner of the project decides about results.';
const MAX_LISTED = 50;

/** Only a hosted team server fills this. On the device of the owner the line of cards says the same. */
export function installMemberResults(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS team_member_result_decisions (
    transfer_id TEXT PRIMARY KEY REFERENCES team_member_result_transfers(transfer_id) ON DELETE CASCADE,
    decision TEXT NOT NULL CHECK (decision IN ('adopted','declined')), decided_at TEXT NOT NULL, decided_by TEXT NOT NULL
  )`);
}

function requireOwner(db: Database.Database, credential: string, projectId: string): string {
  const actor = requireTeamProjectCapability(db, credential, projectId, 'read_code');
  if (actor.role !== 'owner') throw new Error(RESULT_DENIED);
  return actor.id;
}

const decided = (row: { decision: MemberResultDecision | null; decidedAt: string | null }) => ({ decision: row.decision ?? null, decidedAt: row.decidedAt ?? null });

/** The owner sees every result of the project, anybody else who may send only the own ones. Undecided ones come first. */
export function listMemberResults(db: Database.Database, transfers: TeamMemberTransferStore, credential: string, projectId: string, keep: ResultRetention | null = null): MemberResult[] {
  const actor = requireTeamProjectCapability(db, credential, projectId, 'read');
  if (actor.role === 'owner') requireOwner(db, credential, projectId);
  else requireTeamProjectCapability(db, credential, projectId, 'share_result');
  const rows = db.prepare(`SELECT transfer.transfer_id AS id, decision.decision, decision.decided_at AS decidedAt FROM team_member_result_transfers transfer
    LEFT JOIN team_member_result_decisions decision ON decision.transfer_id = transfer.transfer_id
    WHERE json_extract(manifest_json, '$.projectId') = ? AND json_extract(manifest_json, '$.workspaceId') = ? AND (? OR json_extract(manifest_json, '$.memberId') = ?)
    ORDER BY decision.decision IS NOT NULL, received_at DESC, transfer.transfer_id DESC LIMIT ?`)
    .all(projectId, actor.workspaceId, actor.role === 'owner' ? 1 : 0, actor.id, MAX_LISTED) as { id: string; decision: MemberResultDecision | null; decidedAt: string | null }[];
  return rows.map(row => {
    const left = keep && row.decision === 'declined' ? daysLeft(db, keep, row.id) : null;
    return { ...transfers.listed(row.id), ...decided(row), ...(left !== null && { daysLeft: left }) };
  });
}

/** The bytes for the owner's own device. They are compared with the receipt before they leave. */
export function memberResultPackage(db: Database.Database, transfers: TeamMemberTransferStore, credential: string, projectId: string, transferId: string): { receipt: MemberTransferReceipt; path: string } {
  requireOwner(db, credential, projectId);
  if (!belongs(db, projectId, transferId)) throw new Error(RESULT_GONE);
  let found: ReturnType<TeamMemberTransferStore['bundleForImport']> = null;
  try { found = transfers.bundleForImport(transferId); } catch { /* Lost or changed. */ }
  if (!found) throw new Error(RESULT_GONE);
  return found;
}

const belongs = (db: Database.Database, projectId: string, transferId: string) =>
  !!db.prepare("SELECT 1 FROM team_member_result_transfers WHERE transfer_id = ? AND json_extract(manifest_json, '$.projectId') = ?").get(transferId, projectId);

/** Says what the owner's device did with the result. Another device may still show an adopted one as open, so declining it needs the word that it is out. */
export function decideMemberResult(db: Database.Database, credential: string, projectId: string, transferId: string, answer: unknown, at: string): MemberResultDecisionReceipt {
  if (answer !== 'adopted' && answer !== 'declined' && answer !== 'taken-back') throw new Error('Invalid request body');
  const decision = answer === 'adopted' ? answer : 'declined';
  return db.transaction(() => {
    const owner = requireOwner(db, credential, projectId);
    if (!belongs(db, projectId, transferId)) throw new Error(RESULT_GONE);
    const saved = db.prepare('SELECT decision, decided_at AS decidedAt FROM team_member_result_decisions WHERE transfer_id = ?').get(transferId) as { decision: MemberResultDecision; decidedAt: string } | undefined;
    if (saved?.decision === decision) return { transferId, ...saved };
    if (saved?.decision === 'adopted' && answer !== 'taken-back') throw new Error(RESULT_ADOPTED);
    db.prepare(`INSERT INTO team_member_result_decisions (transfer_id, decision, decided_at, decided_by) VALUES (?, ?, ?, ?)
      ON CONFLICT(transfer_id) DO UPDATE SET decision = excluded.decision, decided_at = excluded.decided_at, decided_by = excluded.decided_by`).run(transferId, decision, at, owner);
    return { transferId, decision, decidedAt: at } as const;
  }).immediate();
}

/** The newest result of every card. */
export function lastCardResults(db: Database.Database, projectId: string, cardIds: ReadonlySet<string>): Map<string, CardResult> {
  const rows = db.prepare(`SELECT transfer.transfer_id AS transferId, json_extract(manifest_json, '$.cardId') AS cardId, json_extract(manifest_json, '$.runId') AS runId,
      json_extract(manifest_json, '$.memberId') AS memberId, received_at AS receivedAt, decision.decision
    FROM team_member_result_transfers transfer LEFT JOIN team_member_result_decisions decision ON decision.transfer_id = transfer.transfer_id
    WHERE json_extract(manifest_json, '$.projectId') = ? ORDER BY received_at, transfer.transfer_id`).all(projectId) as (CardResult & { cardId: string })[];
  return new Map(rows.filter(row => cardIds.has(row.cardId)).map(({ cardId, ...result }) => [cardId, result]));
}
