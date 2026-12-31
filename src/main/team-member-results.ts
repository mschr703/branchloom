import type Database from 'better-sqlite3';
import { adoptedResultStands } from './adopted-card';
import { requireMemberResultReviews } from './board-reviews';
import { finishedByHand } from './card-releases';
import { fitsCard } from './card-work-revision';
import { cardSessionOccupied } from './local-session-occupancy';
import type { StudioStore } from './store';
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
  /** A declined correction requires a fresh handover. */
  correction?: true;
  /** A decision is pending for a different revision. Never treat this as an adoption. */
  outdated?: true;
}
/** What everyone in the project sees at the card. Only the owner and the sender see more. */
export interface MemberResultDecisionReceipt { transferId: string; decision: MemberResultDecision; decidedAt: string }
export interface CardResult { outdated?: true; transferId: string; runId: string; memberId: string; receivedAt: string; decision: MemberResultDecision | null }

export interface AdoptedResult { cardId: string; transferId: string; runId: string }
/** With more of them only the newest ones count. */
export const MAX_ADOPTED_RESULTS = 5_000;

export const RESULT_GONE = 'The team server no longer has this result.';
export const RESULT_ADOPTED = 'This result is already in the project.';
export const RESULT_DENIED = 'Only the owner of the project decides about results.';
const MAX_LISTED = 50;

/** A team server is told here what the device of the owner did. Where both are the same device only a refusal stands here, see `ownDecision`. */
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

// An outstanding delivery still belongs to the same card after an unrelated task
// advances the project. Changing the card itself, its worker or its grant invalidates it.
const latestCardRun = `c.archived_at IS NULL
    AND c.title=r.card_title AND c.description=r.card_brief
      AND (c.content_revision=r.card_revision OR EXISTS (
        SELECT 1 FROM team_member_review_candidates moved WHERE moved.run_id=r.id AND moved.moved_at IS NOT NULL
          AND moved.committed_revision=r.card_revision+1 AND moved.committed_revision=c.content_revision
          AND moved.target_column_id=c.column_id))
      AND r.id=(SELECT id FROM team_member_runs WHERE project_id=r.project_id AND card_id=r.card_id
        ORDER BY created_at DESC, rowid DESC LIMIT 1)`;

const visibleCorrection = `AND (decision.decision IS NOT NULL OR EXISTS (
  SELECT 1 FROM team_correction_grants g
    JOIN team_member_runs r ON r.id=json_extract(transfer.manifest_json,'$.runId') AND r.project_id=g.project_id
    JOIN cards c ON c.id=r.card_id AND c.project_id=g.project_id
    WHERE g.transfer_id=transfer.transfer_id AND r.actor_id=g.member_id AND ${latestCardRun}))`;

// Legacy review must not pick up a package from an older, protected project revision.
const ordinaryTransfers = `AND NOT EXISTS (SELECT 1 FROM team_protected_result_runs o
    WHERE o.run_id=json_extract(transfer.manifest_json,'$.runId'))`;

// These SQL fragments only apply on a server that has enabled corrections.
const earlierSubmission = `CASE WHEN decision.decision IS NULL AND EXISTS (
  SELECT 1 FROM team_member_runs r JOIN team_project_agent_bases b ON b.project_id=r.project_id
    WHERE r.id=json_extract(transfer.manifest_json,'$.runId') AND b.revision>r.base_revision)
  THEN 1 ELSE 0 END`;

export function outstandingCorrection(db: Database.Database, projectId: string, transferId: string): boolean {
  return !!db.prepare(`SELECT 1 FROM team_member_result_transfers transfer
    LEFT JOIN team_member_result_decisions decision ON decision.transfer_id=transfer.transfer_id
    WHERE transfer.transfer_id=? AND json_extract(transfer.manifest_json,'$.projectId')=? AND decision.decision IS NULL
    ${visibleCorrection}`).get(transferId, projectId);
}

/** Read the whole set, independently of the inbox's page size. Include successful
 * runs that have not sent a package, without inspecting files on the member's device. */
export function otherCorrectionWork(db: Database.Database, manifest: MemberTransferReceipt['manifest'], revision: number) {
  return db.prepare(`SELECT r.id AS runId, c.title, g.transfer_id AS transferId
    FROM team_member_runs r JOIN team_correction_offers o ON o.run_id=r.id
    JOIN cards c ON c.id=r.card_id AND c.project_id=r.project_id
    JOIN team_members m ON m.id=r.actor_id AND m.revoked_at IS NULL
    LEFT JOIN team_member_result_transfers t ON json_extract(t.manifest_json,'$.runId')=r.id
    LEFT JOIN team_correction_grants g ON g.transfer_id=t.transfer_id AND g.project_id=r.project_id AND g.member_id=r.actor_id
    LEFT JOIN team_member_result_decisions d ON d.transfer_id=g.transfer_id
    WHERE r.project_id=? AND r.base_commit=? AND r.base_revision=? AND r.id<>? AND d.decision IS NULL
      AND (t.transfer_id IS NULL OR g.transfer_id IS NOT NULL) AND ${latestCardRun}
    ORDER BY r.id, g.transfer_id`).all(manifest.projectId, manifest.baseCommit, revision, manifest.runId) as
      { runId: string; transferId: string | null; title: string }[];
}

/** The owner sees every result of the project, anybody else who may send only the own ones. Undecided ones come first. */
export function listMemberResults(db: Database.Database, transfers: TeamMemberTransferStore, credential: string, projectId: string, keep: ResultRetention | null = null, corrections = false, ordinaryOnly = false): MemberResult[] {
  const actor = requireTeamProjectCapability(db, credential, projectId, 'read');
  if (actor.role === 'owner') requireOwner(db, credential, projectId);
  else requireTeamProjectCapability(db, credential, projectId, 'share_result');
  const rows = db.prepare(`SELECT transfer.transfer_id AS id, decision.decision, decision.decided_at AS decidedAt,
      ${corrections ? earlierSubmission : '0'} AS outdated FROM team_member_result_transfers transfer
    LEFT JOIN team_member_result_decisions decision ON decision.transfer_id = transfer.transfer_id
    WHERE json_extract(manifest_json, '$.projectId') = ? AND json_extract(manifest_json, '$.workspaceId') = ? AND (? OR json_extract(manifest_json, '$.memberId') = ?)
    ${corrections ? visibleCorrection : ordinaryOnly ? ordinaryTransfers : ''}
    ORDER BY decision.decision IS NOT NULL, outdated, received_at DESC, transfer.transfer_id DESC LIMIT ?`)
    .all(projectId, actor.workspaceId, actor.role === 'owner' ? 1 : 0, actor.id, MAX_LISTED) as { id: string; outdated: number; decision: MemberResultDecision | null; decidedAt: string | null }[];
  return rows.map(row => {
    const left = keep && row.decision === 'declined' ? daysLeft(db, keep, row.id) : null;
    return { ...transfers.listed(row.id), ...decided(row), ...(row.outdated && { outdated: true as const }), ...(corrections && { correction: true as const }), ...(left !== null && { daysLeft: left }) };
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

/** Resolve the card on the server. An approval for another run or package never releases this one. */
function requireTransferReviews(db: Database.Database, projectId: string, transferId: string, expected?: { cardId: string; runId: string }) {
  const source = db.prepare(`SELECT json_extract(manifest_json, '$.cardId') AS cardId, json_extract(manifest_json, '$.runId') AS runId
    FROM team_member_result_transfers WHERE transfer_id = ? AND json_extract(manifest_json, '$.projectId') = ?`)
    .get(transferId, projectId) as { cardId: string; runId: string } | undefined;
  if (!source || (expected && (expected.cardId !== source.cardId || expected.runId !== source.runId))) throw Error(RESULT_GONE);
  requireMemberResultReviews(db, projectId, source.cardId, source.runId, transferId);
}

/** Read-only check just before the owner's device moves its branch. The decision arrives separately. */
export function checkResultAdoption(db: Database.Database, credential: string, projectId: string,
  cardId: string, runId: string, transferId: string | null): void {
  const owner = requireOwner(db, credential, projectId);
  if (transferId !== null) return requireTransferReviews(db, projectId, transferId, { cardId, runId });
  if (!db.prepare(`SELECT 1 FROM team_member_runs WHERE id = ? AND project_id = ? AND card_id = ? AND actor_id = ?
    AND state IN ('succeeded','failed')`).get(runId, projectId, cardId, owner)) throw Error(RESULT_GONE);
  requireMemberResultReviews(db, projectId, cardId, runId);
}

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
    if (decision === 'adopted') requireTransferReviews(db, projectId, transferId);
    db.prepare(`INSERT INTO team_member_result_decisions (transfer_id, decision, decided_at, decided_by) VALUES (?, ?, ?, ?)
      ON CONFLICT(transfer_id) DO UPDATE SET decision = excluded.decision, decided_at = excluded.decided_at, decided_by = excluded.decided_by`).run(transferId, decision, at, owner);
    return { transferId, decision, decidedAt: at } as const;
  }).immediate();
}

type Decided = { decision: MemberResultDecision | null; decidedAt: string | null };
/**
 * What became of a result in a project that lies on this device. Nobody has to report it here: the line of cards says what came into the
 * project and what left it again, whoever clicked and wherever that was.
 */
export function ownDecision(db: Database.Database, transferId: string, cardId: string): Decided {
  const at = (sql: string) => db.prepare(sql).pluck().get({ transferId, cardId }) as string | undefined;
  const adopted = at("SELECT updated_at FROM integration_items WHERE card_id = @cardId AND transfer_id = @transferId AND state = 'integrated'");
  if (adopted) return { decision: 'adopted', decidedAt: adopted };
  const left = at("SELECT at FROM take_backs WHERE card_id = @cardId AND state = 'back' AND json_extract(item_json, '$.transfer_id') = @transferId ORDER BY id DESC LIMIT 1");
  if (left) return { decision: 'declined', decidedAt: left };
  const earlier = at("SELECT archived_at FROM integration_result_history WHERE card_id = @cardId AND json_extract(snapshot_json, '$.item.transferId') = @transferId ORDER BY item_id DESC LIMIT 1");
  if (earlier) return { decision: 'adopted', decidedAt: earlier };
  return decided((db.prepare('SELECT decision, decided_at AS decidedAt FROM team_member_result_decisions WHERE transfer_id = ?').get(transferId) as Decided | undefined) ?? { decision: null, decidedAt: null });
}
/** Every result of a project on this device. Undecided ones come first. Whoever asks has to be its owner. */
export function ownResults(db: Database.Database, transfers: TeamMemberTransferStore, projectId: string): MemberResult[] {
  const ids = db.prepare("SELECT transfer_id FROM team_member_result_transfers WHERE json_extract(manifest_json, '$.projectId') = ? ORDER BY received_at DESC, transfer_id DESC").pluck().all(projectId) as string[];
  const all = ids.map(id => { const receipt = transfers.listed(id); return { ...receipt, ...ownDecision(db, id, receipt.manifest.cardId) }; });
  return [...all.filter(result => !result.decision), ...all.filter(result => result.decision)].slice(0, MAX_LISTED);
}
/** Only for what the line of cards does not know. */
export function noteOwnDecision(db: Database.Database, { transferId, cardId }: { transferId: string; cardId: string }, decision: MemberResultDecision, by: string): void {
  if (decision === 'declined' && ownDecision(db, transferId, cardId).decision === 'adopted') throw new Error(RESULT_ADOPTED);
  db.prepare(`INSERT INTO team_member_result_decisions (transfer_id, decision, decided_at, decided_by) VALUES (?, ?, ?, ?)
    ON CONFLICT(transfer_id) DO UPDATE SET decision = excluded.decision, decided_at = excluded.decided_at, decided_by = excluded.decided_by`).run(transferId, decision, new Date().toISOString(), by);
}

/** From the oldest to the newest. */
const cardResultRows = (db: Database.Database, projectId: string, corrections: boolean, ordinaryOnly: boolean) =>
  db.prepare(`SELECT transfer.transfer_id AS transferId, json_extract(manifest_json, '$.cardId') AS cardId, json_extract(manifest_json, '$.runId') AS runId,
      json_extract(manifest_json, '$.memberId') AS memberId, received_at AS receivedAt, decision.decision,
      ${corrections ? earlierSubmission : '0'} AS outdated
    FROM team_member_result_transfers transfer LEFT JOIN team_member_result_decisions decision ON decision.transfer_id = transfer.transfer_id
    WHERE json_extract(manifest_json, '$.projectId') = ? ${corrections ? visibleCorrection : ordinaryOnly ? ordinaryTransfers : ''}
    ORDER BY received_at, transfer.transfer_id`).all(projectId) as (Omit<CardResult, 'outdated'> & { cardId: string; outdated: number })[];

/** The newest result of every card. `own`: the project lies on this device. */
export function lastCardResults(db: Database.Database, projectId: string, cardIds: ReadonlySet<string>, own = false, corrections = false, ordinaryOnly = false): Map<string, CardResult> {
  const last = new Map(cardResultRows(db, projectId, corrections, ordinaryOnly).filter(row => cardIds.has(row.cardId)).map(({ cardId, outdated, ...result }) =>
    [cardId, { ...result, ...(outdated && { outdated: true as const }) }] as const));
  return own ? new Map([...last].map(([cardId, result]) => [cardId, { ...result, decision: ownDecision(db, result.transferId, cardId).decision }])) : last;
}

/** What came into the project: the newest adopted result of every card. The archive and a newer result that waits take nothing out of it. */
export function adoptedResults(db: Database.Database, projectId: string, own: boolean, corrections: boolean, ordinaryOnly: boolean): AdoptedResult[] {
  const found = new Map<string, AdoptedResult>();
  for (const { cardId, transferId, runId, decision } of cardResultRows(db, projectId, corrections, ordinaryOnly).reverse()) {
    if (found.size === MAX_ADOPTED_RESULTS) break;
    if (!found.has(cardId) && (own ? ownDecision(db, transferId, cardId).decision : decision) === 'adopted') found.set(cardId, { cardId, transferId, runId });
  }
  return [...found.values()];
}

/**
 * The result of this card is in the project and still is all the card asks for: nobody changed the work, started it again or took the
 * card back since then. How the card is sorted says nothing about that. `last`: its newest result, see `lastCardResults`.
 */
export function cardSettled(store: StudioStore, cardId: string, last: CardResult | undefined, own: boolean): boolean {
  const { db } = store;
  // On the owner's device the line of cards also knows the work of the owner's own agents.
  if (own && adoptedResultStands(store, cardId)) return true;
  if (last?.decision !== 'adopted' || last.outdated || cardSessionOccupied(db, cardId)) return false;
  return !!db.prepare(`SELECT 1 FROM (SELECT id, card_id, card_revision AS content_revision, state, exit_code, stop_requested_at FROM team_member_runs
      WHERE card_id = @cardId ORDER BY created_at DESC, rowid DESC LIMIT 1) run JOIN cards c ON c.id = run.card_id JOIN columns here ON here.id = c.column_id
    WHERE run.id = @runId AND run.state = 'succeeded' AND run.exit_code = 0 AND run.stop_requested_at IS NULL AND ${fitsCard('run')}
      AND NOT EXISTS (SELECT 1 FROM sessions WHERE card_id = c.id AND started_at >= @since)
      -- A joint plan may keep the card where it is. Only the way back to the left opens it again.
      AND (@finished OR NOT EXISTS (SELECT 1 FROM card_column_events e LEFT JOIN columns was ON was.id = e.from_column_id
          WHERE e.card_id = c.id AND e.recorded_at >= @since AND (was.id IS NULL OR was.position > here.position)
        UNION ALL SELECT 1 FROM card_schedule_events WHERE card_id = c.id AND kind = 'completion' AND after_value IS NULL AND recorded_at >= @since))`)
    .get({ cardId, runId: last.runId, since: ownDecision(db, last.transferId, cardId).decidedAt, finished: Number(finishedByHand(db, cardId)) });
}

/** What the pages of the owner need to know about the results of colleagues, without asking the own team server. */
export function snapshotResults(db: Database.Database, projectId: string, cardIds: readonly string[]): { teamResults?: Record<string, CardResult & { memberName: string }> } {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'team_member_result_decisions'").get()) return {};
  const results = lastCardResults(db, projectId, new Set(cardIds), true);
  const name = db.prepare('SELECT display_name FROM team_members WHERE id = ?').pluck();
  return results.size ? { teamResults: Object.fromEntries([...results].map(([id, result]) => [id, { ...result, memberName: (name.get(result.memberId) as string | undefined) ?? '' }])) } : {};
}

/** The newest result of every card on this device as long as nobody has decided about it. Says the same as `ownDecision`, for lists that ask the database once. */
export const waitingResults = `SELECT transfer_id, card_id, project_id, member_id, received_at FROM (
    SELECT transfer_id, received_at, json_extract(manifest_json, '$.cardId') AS card_id, json_extract(manifest_json, '$.projectId') AS project_id, json_extract(manifest_json, '$.memberId') AS member_id,
      row_number() OVER (PARTITION BY json_extract(manifest_json, '$.projectId'), json_extract(manifest_json, '$.cardId') ORDER BY received_at DESC, transfer_id DESC) AS place
    FROM team_member_result_transfers) newest
  WHERE place = 1 AND NOT EXISTS (SELECT 1 FROM team_member_result_decisions told WHERE told.transfer_id = newest.transfer_id)
    AND NOT EXISTS (SELECT 1 FROM integration_items item WHERE item.card_id = newest.card_id AND item.transfer_id = newest.transfer_id AND item.state = 'integrated')
    AND NOT EXISTS (SELECT 1 FROM take_backs back WHERE back.card_id = newest.card_id AND back.state = 'back' AND json_extract(back.item_json, '$.transfer_id') = newest.transfer_id)
    AND NOT EXISTS (SELECT 1 FROM integration_result_history earlier WHERE earlier.card_id = newest.card_id AND json_extract(earlier.snapshot_json, '$.item.transferId') = newest.transfer_id)`;
