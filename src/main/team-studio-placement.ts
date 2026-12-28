import { randomBytes } from 'node:crypto';
import { blockModel } from '../shared/block-model';
import type { TeamStudioResult } from '../shared/team-studio-placement';
import { approvedDesignContext } from './design-guide';
import { managerRevisionBlocker, teamDecisionStale } from './manager-run-decisions';
import { projectPauseRequested } from './project-pause';
import type { StudioStore } from './store';
import { teamDecisionMessages } from './team-decision-messages';
import { releasedRules } from './team-project-context';
import { studioCommand, studioDigest, studioReplyTo, type StudioCommand } from './team-studio-wire';
import { requireTeamProjectCapability, teamMemberHasProjectCapability } from './team-workspace';

type Target = { workspace_id: string; game_id: string; place_id: string; owner_id: string; confirmed_at: number };
type Receipt = { creation_id: string; model_hash: string; anchor_hash: string; placement: string };
type Model = { name: string; content: string; created_at: string; series_id: string | null; number: number | null };
const lifetime = 120_000;

function current(store: StudioStore, q: StudioCommand, hosted: boolean) {
  const { db } = store;
  const model = db.prepare(`SELECT c.name,c.content,c.created_at,v.series_id,v.number FROM project_creations c
    LEFT JOIN creation_versions v ON v.creation_id=c.id
    WHERE c.project_id=? AND c.id=? AND c.kind IN ('model','map') AND c.content LIKE '[%'
      AND NOT EXISTS (SELECT 1 FROM creation_checks WHERE creation_id=c.id)
      AND coalesce(v.archived,0)=0 AND NOT EXISTS (
        SELECT 1 FROM creation_versions newer WHERE newer.series_id=v.series_id AND newer.archived=0 AND newer.number>v.number)`)
    .get(q.projectId, q.creationId) as Model | undefined;
  if (!model || studioDigest([blockModel(model.content), model.name]) !== q.modelHash) return null;
  const cards = db.prepare(`SELECT c.id,c.content_revision,c.archived_at,g.id AS agreement,g.revision,
    (SELECT r.id FROM team_member_runs r WHERE r.card_id=c.id ORDER BY r.created_at DESC,r.rowid DESC LIMIT 1) AS run
    FROM creation_cards l JOIN cards c ON c.id=l.card_id AND c.project_id=?
    LEFT JOIN team_coordination_cards m ON m.card_id=c.id LEFT JOIN team_coordination_groups g ON g.id=m.group_id
    WHERE l.creation_id=? ORDER BY c.id`).all(q.projectId, q.creationId) as Array<{
      id: string; archived_at: string | null; run: string | null;
    }>;
  for (const card of cards) {
    if (card.archived_at || managerRevisionBlocker(store, card.id) ||
      card.run && teamDecisionStale(db, q.projectId, card.id, card.run, true)) return null;
  }
  // No local prompt, role grant or game data is sent back to a client as evidence.
  const evidence = studioDigest([q.workspaceId, q.projectId, q.gameId, q.placeId, q.creationId, q.modelHash, q.anchorHash,
    model.created_at, model.series_id, model.number, cards, releasedRules(db, q.projectId, hosted),
    approvedDesignContext(store, q.projectId), teamDecisionMessages(db, q.projectId)]);
  return { evidence, series: model.series_id, content: studioDigest([model.content]) };
}

/** A seal is a short-lived preview, never a lease on an edit. One SQLite transaction
 * consumes it and records the only dispatch before any successful HTTP response. */
export function teamStudioPlacement(store: StudioStore, credential: string, projectId: string,
  value: unknown, now: number, listener: string, hosted: boolean, projectRevision?: string) {
  const q = studioCommand(value), { db } = store;
  const result = db.transaction((): TeamStudioResult => {
    const actor = requireTeamProjectCapability(db, credential, projectId, 'read');
    if (actor.workspaceId !== q.workspaceId || actor.id !== q.expectedMemberId || q.projectId !== projectId)
      throw Error('Team member is not permitted for this project action.');
    if (actor.role === 'viewer' || projectPauseRequested(store, projectId) ||
      !teamMemberHasProjectCapability(db, actor.id, projectId, 'read_code') ||
      !teamMemberHasProjectCapability(db, actor.id, projectId, 'start_agent') ||
      !teamMemberHasProjectCapability(db, actor.id, projectId, 'accept_plan')) return { status: 'blocked' };
    const target = db.prepare('SELECT * FROM team_studio_targets WHERE project_id=?').get(projectId) as Target | undefined;
    if (target && (target.workspace_id !== q.workspaceId || target.game_id !== q.gameId || target.place_id !== q.placeId))
      return { status: 'conflict' };
    if (!target && actor.role !== 'owner') return { status: 'owner' };
    const item = current(store, q, hosted);
    if (!item) return { status: 'changed' };
    const prior = db.prepare(`SELECT creation_id,model_hash,anchor_hash,placement FROM team_studio_deliveries
      WHERE project_id=? AND (creation_id=? OR series_id=? OR content_hash=?)`)
      .all(projectId, q.creationId, item.series, item.content) as Receipt[];
    if (prior.length) {
      const first = prior[0]!;
      return prior.length === 1 && first.creation_id === q.creationId && first.model_hash === q.modelHash && first.anchor_hash === q.anchorHash
        ? { status: 'verify', id: first.placement } : { status: 'conflict' };
    }
    const role = db.prepare('SELECT role_revision FROM team_members WHERE id=?').pluck().get(actor.id);
    // Keep only the digest. A different account, client, listener, project generation,
    // target, model or anchor cannot spend this preview, even with its token.
    const key = (action: string, seal: string) => studioDigest([action, seal, listener, projectRevision,
      credential, actor.id, role, q.device, item.evidence]);
    db.prepare('DELETE FROM team_studio_previews WHERE issued_at<=? OR issued_at>?').run(now - lifetime, now);
    const preview = (status: 'bind' | 'ready'): TeamStudioResult => {
      db.prepare(`DELETE FROM team_studio_previews WHERE rowid IN (SELECT rowid FROM team_studio_previews
        WHERE project_id=? AND member_id=? ORDER BY rowid DESC LIMIT -1 OFFSET 63)`).run(projectId, actor.id);
      const seal = randomBytes(32).toString('hex');
      db.prepare('INSERT INTO team_studio_previews VALUES (?,?,?,?,?)')
        .run(key(status === 'ready' ? 'deliver' : 'bind', seal), projectId, actor.id, q.creationId, now);
      return { status, seal };
    };
    if (q.action === 'inspect') return preview(target ? 'ready' : 'bind');
    if (!!target !== (q.action === 'deliver') ||
      !db.prepare('DELETE FROM team_studio_previews WHERE seal=?').run(key(q.action, q.seal)).changes)
      return { status: 'changed' };
    if (q.action === 'bind') {
      db.prepare('INSERT INTO team_studio_targets VALUES (?,?,?,?,?,?)')
        .run(projectId, q.workspaceId, q.gameId, q.placeId, actor.id, now);
      return preview('ready');
    }
    const id = randomBytes(16).toString('hex');
    db.prepare('INSERT INTO team_studio_deliveries VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(projectId, q.creationId, item.series, item.content, q.modelHash, q.anchorHash, item.evidence, id, actor.id, now);
    return { status: 'deliver', id };
  }).immediate();
  return { result, replyTo: studioReplyTo(q) };
}
