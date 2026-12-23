import type Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import type { SharedBaseChoice } from '../shared/card-workspace';
import { checkedTeamBase, sameTeamBase, teamBranchName, TEAM_BASE_BUSY, TEAM_BASE_GROUPED, TEAM_BASE_REPOSITORIES, TEAM_BASE_REUSED, TEAM_BASE_UNCHANGED, TEAM_BASE_UNKNOWN, TEAM_BASE_WORKED,
  type TeamBaseSetting, type TeamCardBase, type TeamCardBaseChange, type TeamCardBaseReceipt } from '../shared/team-card-base';
import { validManagerId } from '../shared/team-manager-check-validation';
import { saveCardWorkspace, savedCardWorkspace } from './card-workspace';
import { commitOf, isBranch, repositoryOf } from './git-defaults';
import { repositoryRequired } from './project-repository-run';
import { redactSensitiveText } from './sensitive-content';
import type { StudioStore } from './store';
import { hostKnowsCommit, resolveTeamAgentBase } from './team-agent-base';
import { runCardCommand } from './team-card-command';

/** The commit is fixed. When its branch moves on, a person decides whether the card follows. */
export function installTeamCardBases(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS team_card_bases (
    card_id TEXT PRIMARY KEY REFERENCES cards(id) ON DELETE CASCADE,
    branch TEXT NOT NULL,
    commit_id TEXT NOT NULL,
    chosen_by TEXT NOT NULL,
    chosen_at TEXT NOT NULL
  )`);
}

const read = 'SELECT x.card_id AS cardId, x.branch, x.commit_id AS "commit", x.chosen_by AS by, x.chosen_at AS at FROM team_card_bases x';

export function sharedCardBases(db: Database.Database, projectId: string): Map<string, TeamCardBase> {
  const rows = db.prepare(read + ' JOIN cards c ON c.id = x.card_id WHERE c.project_id = ?').all(projectId) as Array<TeamCardBase & { cardId: string }>;
  return new Map(rows.map(({ cardId, ...base }) => [cardId, base]));
}

export function teamCardBase(db: Database.Database, cardId: string): TeamCardBase | null {
  const row = db.prepare(read + ' WHERE x.card_id = ?').get(cardId) as (TeamCardBase & { cardId: string }) | undefined;
  return row ? { branch: row.branch, commit: row.commit, by: row.by, at: row.at } : null;
}

export interface RunBase { commit: string | null; revision: number; branch: string | null }

/** Where a run of this card starts. Every check of a reservation, a claim or a result asks here. An own base has no project revision. */
export function resolveCardRunBase(store: StudioStore, projectId: string, cardId: string, hosted: boolean): RunBase {
  const own = teamCardBase(store.db, cardId);
  if (own) return { commit: own.commit, revision: 0, branch: own.branch };
  const { commit, revision } = resolveTeamAgentBase(store, projectId, hosted);
  return { commit, revision, branch: null };
}

/** Call inside the change of an agreement. Its cards hand their files on, so they need one common base. */
export function assertCommonBase(db: Database.Database, cardIds: readonly string[]): void {
  if (db.prepare('SELECT 1 FROM team_card_bases WHERE card_id IN (SELECT value FROM json_each(?)) LIMIT 1').get(JSON.stringify(cardIds))) throw Error(TEAM_BASE_GROUPED);
}

function checkedChange(input: unknown): TeamCardBaseChange {
  const fields = ['workspaceId', 'projectId', 'expectedMemberId', 'cardId', 'expectedRevision', 'mutationId', 'base'];
  const item = input as TeamCardBaseChange | null;
  if (!item || typeof item !== 'object' || Object.keys(item).length !== fields.length || !fields.every(key => Object.hasOwn(item, key))
    || ![item.workspaceId, item.projectId, item.expectedMemberId, item.cardId, item.mutationId].every(validManagerId)
    || !Number.isSafeInteger(item.expectedRevision) || item.expectedRevision < 0) throw Error('Invalid request body');
  const base = item.base === null ? null : checkedTeamBase(item.base);
  if (base && redactSensitiveText(base.branch).redacted) throw Error('Invalid team card base.');
  return { ...item, base };
}

/** The owner's own choice on the device that hosts the project. A branch becomes the commit it stands on now. */
export function setHostCardBase(store: StudioStore, owner: { credential: string; workspaceId: string; memberId: string },
  input: SharedBaseChoice & { projectId: string; cardId: string }): TeamCardBaseReceipt {
  const { projectId, cardId, ref, seenAt } = input, { db } = store;
  let base: TeamBaseSetting | null = null;
  if (ref !== null) {
    const commit = isBranch(ref) ? commitOf(repositoryOf(store.project(projectId).path).root, ref) : null;
    if (!commit) throw Error('Diesen Branch gibt es nicht.');
    base = { branch: teamBranchName(ref), commit };
  }
  return db.transaction(() => {
    if ((teamCardBase(db, cardId)?.at ?? null) !== seenAt) throw Error('Card changed. Reload before applying this team action.');
    const revision = db.prepare('SELECT content_revision FROM cards WHERE id = ?').pluck().get(cardId) as number | undefined;
    if (revision === undefined) throw Error('Team card is unavailable.');
    const saved = setTeamCardBase(store, owner.credential, { workspaceId: owner.workspaceId, projectId, expectedMemberId: owner.memberId,
      cardId, expectedRevision: revision, mutationId: randomUUID(), base }, false);
    // The owner decided. What this device had saved before the project was shared is no longer offered.
    saveCardWorkspace(db, cardId, { folder: savedCardWorkspace(db, cardId)?.folder ?? null, baseRef: null });
    return saved;
  }).immediate();
}

/** Fixes where later runs of a team card start, or returns to the base of the project. It touches neither a branch nor a folder. */
export function setTeamCardBase(store: StudioStore, credential: string, input: unknown, hosted: boolean): TeamCardBaseReceipt {
  const { base, ...change } = checkedChange(input);
  const { projectId, cardId } = change, { db } = store;
  const saved = runCardCommand(store, credential, change, { command: 'set_base', payload: JSON.stringify({ base }), reused: TEAM_BASE_REUSED, busy: TEAM_BASE_BUSY }, (actor, at) => {
    const now: TeamBaseSetting | null = teamCardBase(db, cardId);
    if (sameTeamBase(now, base)) throw Error(TEAM_BASE_UNCHANGED);
    if (store.cardWorktree(cardId)) throw Error(TEAM_BASE_WORKED);
    if (!base) { db.prepare('DELETE FROM team_card_bases WHERE card_id = ?').run(cardId); return; }
    if (db.prepare('SELECT 1 FROM team_coordination_cards WHERE card_id = ?').get(cardId)) throw Error(TEAM_BASE_GROUPED);
    if (repositoryRequired(db, projectId)) throw Error(TEAM_BASE_REPOSITORIES);
    if (!hostKnowsCommit(store, projectId, hosted, base.commit)) throw Error(TEAM_BASE_UNKNOWN);
    db.prepare(`INSERT INTO team_card_bases (card_id, branch, commit_id, chosen_by, chosen_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(card_id) DO UPDATE SET branch = excluded.branch, commit_id = excluded.commit_id, chosen_by = excluded.chosen_by, chosen_at = excluded.chosen_at`)
      .run(cardId, base.branch, base.commit, actor.id, at);
  });
  return { cardId, base, ...saved };
}
