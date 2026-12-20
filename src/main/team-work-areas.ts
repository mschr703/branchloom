import { randomUUID } from 'node:crypto';
import { AREA_CHANGED, AREA_LIMIT, areaCommand, workAreas, type AreaRequest,
  type TeamWorkAreas, type WorkArea, type WorkReason } from '../shared/team-work-areas';
import { obviousTerminalColumnName } from '../shared/review-destination';
import { assertProjectCanStart } from './project-pause';
import type { StudioStore } from './store';
import { requireTeamProjectCapability, teamMemberHasProjectCapability, type TeamMember } from './team-workspace';

const changed = (): never => { throw Error(AREA_CHANGED); };
const denied = (): never => { throw Error('Team area action not permitted.'); };
type Row = { id: string; card_id: string; area: WorkArea; card_revision: number; author_id: string; reason: WorkReason;
  requested_at: number; approved_by: string | null; starts_at: number | null; expires_at: number; invalidated: number;
  current: number; archived_at: string | null; completed_at: string | null; column_name: string };

function canManage(store: StudioStore, projectId: string, memberId: string) {
  const { db } = store;
  return !!db.prepare("SELECT 1 FROM team_members WHERE id=? AND role IN ('owner','admin')").get(memberId)
    && teamMemberHasProjectCapability(db, memberId, projectId, 'accept_plan')
    && teamMemberHasProjectCapability(db, memberId, projectId, 'manage_task');
}

/** Read after project authorization, in the same snapshot as the manager's evidence. */
export function readWorkAreas(store: StudioStore, actor: TeamMember, projectId: string, now: number): TeamWorkAreas {
  const { db } = store;
  const manager = canManage(store, projectId, actor.id);
  const versions = db.prepare('SELECT area,revision FROM team_work_area_versions WHERE project_id=?')
    .all(projectId) as { area: WorkArea; revision: number }[];
  const result: TeamWorkAreas = { workspaceId: actor.workspaceId, projectId, memberId: actor.id, observedAt: now,
    canRequest: actor.role !== 'viewer' && teamMemberHasProjectCapability(db, actor.id, projectId, 'propose_plan'),
    canManage: manager,
    lists: workAreas.map(area => ({ area, revision: versions.find(v => v.area === area)?.revision ?? 0, muted: false, requests: [] })) };
  if (!versions.length) return result;
  const muted = new Set(db.prepare('SELECT topic_key FROM team_project_topic_mutes WHERE project_id=? AND member_id=?')
    .pluck().all(projectId, actor.id));
  const rows = db.prepare(`SELECT w.*,c.content_revision AS current,c.archived_at,c.completed_at,col.name AS column_name
    FROM team_work_area_requests w JOIN cards c ON c.id=w.card_id AND c.project_id=w.project_id
    JOIN columns col ON col.id=c.column_id AND col.project_id=c.project_id
    WHERE w.project_id=? ORDER BY w.starts_at IS NULL,w.requested_at,w.id LIMIT ?`)
    .all(projectId, workAreas.length * AREA_LIMIT) as Row[];
  for (const row of rows) {
    const mine = actor.id === row.author_id;
    const valid = !row.invalidated && row.current === row.card_revision && !row.archived_at && !row.completed_at &&
      !obviousTerminalColumnName(row.column_name) && teamMemberHasProjectCapability(db, row.author_id, projectId, 'propose_plan') &&
      (!row.approved_by || canManage(store, projectId, row.approved_by));
    const expired = row.expires_at <= now;
    if (row.approved_by === null && (!valid || expired)) continue;
    if (!valid && !manager && !mine) continue;
    const state: AreaRequest['state'] = !valid ? 'review' : expired ? 'expired' : row.approved_by ? 'coordinating' : 'requested';
    const list = result.lists.find(item => item.area === row.area)!;
    if (muted.has('general') || muted.has('card:' + row.card_id)) list.muted = true;
    list.requests.push({
      id: row.id, cardId: row.card_id, cardRevision: row.card_revision, mine, reason: row.reason, requestedAt: row.requested_at,
      startsAt: row.starts_at, expiresAt: row.expires_at, state,
    });
  }
  return result;
}

/** Serializes opt-ins. This never updates a task, execution gate, checkout or active process. */
export function changeWorkArea(store: StudioStore, credential: string, projectId: string, value: unknown, now = Date.now()) {
  const command = areaCommand(value);
  const { area, cardId, cardRevision, action } = command;
  const { db } = store;
  return db.transaction(() => {
    const actor = requireTeamProjectCapability(db, credential, projectId, 'read');
    if (actor.id !== command.expectedMemberId || actor.workspaceId !== command.workspaceId || command.projectId !== projectId) denied();
    const before = readWorkAreas(store, actor, projectId, now);
    const list = before.lists.find(a => a.area === area)!;
    if (list.revision !== command.expectedRevision) changed();
    if (action === 'request' || action === 'coordinate') assertProjectCanStart(store, projectId);
    if (action === 'request') {
      if (!before.canRequest) denied();
      const card = db.prepare(`SELECT col.name FROM cards c JOIN columns col ON col.id=c.column_id AND col.project_id=c.project_id
        WHERE c.id=? AND c.project_id=? AND c.content_revision=? AND c.completed_at IS NULL AND c.archived_at IS NULL`)
        .get(cardId, projectId, cardRevision) as { name: string } | undefined;
      if (!card || obviousTerminalColumnName(card.name)) changed();
      db.prepare('DELETE FROM team_work_area_requests WHERE project_id=? AND area=? AND approved_by IS NULL AND expires_at<=?')
        .run(projectId, area, now);
      const previous = db.prepare('SELECT card_id FROM team_work_area_requests WHERE project_id=? AND area=?')
        .all(projectId, area) as { card_id: string }[];
      if (previous.length >= AREA_LIMIT || previous.some(row => row.card_id === cardId)) changed();
      db.prepare(`INSERT INTO team_work_area_requests
        (id,project_id,area,card_id,card_revision,author_id,reason,requested_at,expires_at)
        VALUES(?,?,?,?,?,?,?,?,?)`).run(randomUUID(), projectId, area, cardId, cardRevision, actor.id, command.reason, now, now + 86_400_000);
    } else {
      const row = list.requests.find(item => item.id === command.requestId &&
        item.cardId === cardId && item.cardRevision === cardRevision) ?? changed();
      if (action === 'coordinate') {
        if (!before.canManage) denied();
        if (row.state !== 'requested' || row.requestedAt > now || list.requests.some(item => item.startsAt !== null)) changed();
        db.prepare('UPDATE team_work_area_requests SET approved_by=?, starts_at=?, expires_at=? WHERE id=?')
          .run(actor.id, now, now + command.hours * 3_600_000, row.id);
      } else {
        const own = row.mine && before.canRequest;
        if (action === 'release' ? !before.canManage && !own : action === 'withdraw' ? !own : !before.canManage) denied();
        if ((action === 'release') !== (row.startsAt !== null)) changed();
        db.prepare('DELETE FROM team_work_area_requests WHERE id=?').run(row.id);
      }
    }
    return readWorkAreas(store, actor, projectId, now);
  }).immediate();
}
