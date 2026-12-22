import { randomUUID } from 'node:crypto';
import { proofId } from '../shared/team-design-proofs';
import { LIVE_CHANGED, LIVE_DENIED, LIVE_FRAME_MS, LIVE_LIMIT, LIVE_TTL_MS,
  type LiveCommand, type LiveScope, type LiveState, type LiveStream } from '../shared/team-live-preview';
import { projectPauseRequested } from './project-pause';
import { sharedTeamTitle } from './sensitive-content';
import type { StudioStore } from './store';
import { unpackPixels } from './team-live-pixels';
import { requireTeamProjectCapability, teamMemberHasProjectCapability } from './team-workspace';

type Frame = Omit<LiveStream, 'remainingMs'> & {
  picture: string; workspaceId: string; listener: string; publisherId: string;
  binding: string; changedAt: number; expiresAt: number; projectRevision?: string;
};
const invalid = 'Invalid request body';
const validCommit = (id: unknown): id is string => typeof id === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(id);

function commandShape(command: LiveCommand, extraKeys = 0) {
  if (!command || typeof command !== 'object' || Array.isArray(command)) throw Error(invalid);
  const count = Object.keys(command).length - extraKeys;
  if (command.action === 'start' || command.action === 'update') {
    if (count !== 4 || !validCommit(command.commit) || typeof command.picture !== 'string' ||
      (command.action === 'start' ? command.confirmed !== true : !proofId(command.streamId))) throw Error(invalid);
  } else if (count !== 2 || !['keep', 'stop'].includes(command.action) || !proofId(command.streamId)) throw Error(invalid);
}

/** Rebuild the envelope, never forwarding other fields from an IPC scope. */
export function liveRequest(scope: LiveScope, publisherId: string, command?: LiveCommand, knownFrameId?: string) {
  if (![scope?.workspaceId, scope?.projectId, scope?.expectedMemberId].every(proofId) ||
    (knownFrameId !== undefined && (!proofId(knownFrameId) || command !== undefined))) throw Error(invalid);
  if (command === undefined) return;
  commandShape(command);
  const { workspaceId, projectId, expectedMemberId } = scope;
  return { ...command, workspaceId, projectId, expectedMemberId, publisherId };
}

// Pin the current role, hosted identity and credential generation without storing the bearer.
function presenterBinding(store: StudioStore, workspaceId: string, id: string) {
  const row = store.db.prepare(`SELECT role_revision, role, credential_hash, hosted_account_id FROM team_members
    WHERE id = ? AND workspace_id = ? AND revoked_at IS NULL AND role <> 'viewer'`).get(id, workspaceId);
  return row ? JSON.stringify(row) : '';
}

/** One replaceable frame per project, owned by one main-process instance. Nothing enters SQLite or backups. */
export class TeamLivePreviews {
  private readonly frames = new Map<string, Frame>();
  private watching = false;

  /** A revoke followed by a new grant between two polls must never resume an old presentation.
   * These hooks are local to the coordinator connection. Only project and member IDs cross them. */
  private watchAccess(store: StudioStore) {
    if (this.watching) return;
    store.db.function('withdraw_live_preview', (projectId: string | null, memberId: string | null) => {
      for (const [id, frame] of this.frames) {
        if ((!projectId || projectId === id) && (!memberId || memberId === frame.presenterId)) this.frames.delete(id);
      }
      return null;
    });
    store.db.exec(`CREATE TEMP TRIGGER IF NOT EXISTS live_preview_grant AFTER DELETE ON main.team_project_capability_grants
      WHEN OLD.capability = 'share_result' BEGIN SELECT withdraw_live_preview(OLD.project_id, OLD.member_id); END;
      CREATE TEMP TRIGGER IF NOT EXISTS live_preview_access_insert AFTER INSERT ON main.team_project_permissions
      WHEN NEW.access <> 'edit' BEGIN SELECT withdraw_live_preview(NEW.project_id, NEW.member_id); END;
      CREATE TEMP TRIGGER IF NOT EXISTS live_preview_access_update AFTER UPDATE OF access ON main.team_project_permissions
      WHEN NEW.access <> 'edit' BEGIN SELECT withdraw_live_preview(NEW.project_id, NEW.member_id); END;
      CREATE TEMP TRIGGER IF NOT EXISTS live_preview_access_delete AFTER DELETE ON main.team_project_permissions
      WHEN EXISTS (SELECT 1 FROM team_project_defaults WHERE project_id = OLD.project_id AND access <> 'edit')
      BEGIN SELECT withdraw_live_preview(OLD.project_id, OLD.member_id); END;
      CREATE TEMP TRIGGER IF NOT EXISTS live_preview_pause AFTER INSERT ON main.project_run_pauses
      BEGIN SELECT withdraw_live_preview(NEW.project_id, NULL); END;
      CREATE TEMP TRIGGER IF NOT EXISTS live_preview_member
      AFTER UPDATE OF revoked_at, role, credential_hash, hosted_account_id ON main.team_members
      BEGIN SELECT withdraw_live_preview(NULL, NEW.id); END;
      CREATE TEMP TRIGGER IF NOT EXISTS live_preview_account AFTER UPDATE OF disabled_at ON main.hosted_accounts
      WHEN NEW.disabled_at IS NOT NULL BEGIN
        SELECT withdraw_live_preview(NULL, id) FROM team_members WHERE hosted_account_id = NEW.id;
      END;`);
    this.watching = true;
  }

  close(listener: string) {
    for (const [id, frame] of this.frames) if (frame.listener === listener) this.frames.delete(id);
  }

  expire(now: number) {
    for (const [id, frame] of this.frames) if (frame.expiresAt <= now || frame.changedAt > now) this.frames.delete(id);
  }

  exchange(store: StudioStore, credential: string, listener: string, projectId: string, now: number,
    body?: Record<string, unknown>, knownFrameId?: string, projectRevision?: string): LiveState {
    this.expire(now);
    const actor = requireTeamProjectCapability(store.db, credential, projectId, 'read_code');
    const owner = actor.role === 'owner', paused = projectPauseRequested(store, projectId);
    const canShare = !paused && actor.role !== 'viewer' &&
      teamMemberHasProjectCapability(store.db, actor.id, projectId, 'share_result');
    const state: LiveState = { workspaceId: actor.workspaceId, expectedMemberId: actor.id, projectId, owner, canShare, stream: null };
    let active = this.frames.get(projectId);
    if (active && (paused || active.workspaceId !== actor.workspaceId || active.projectRevision !== projectRevision ||
      presenterBinding(store, active.workspaceId, active.presenterId) !== active.binding ||
      !teamMemberHasProjectCapability(store.db, active.presenterId, projectId, 'share_result'))) {
      this.frames.delete(projectId);
      active = undefined;
    }
    if (body) {
      if (body.workspaceId !== actor.workspaceId || body.projectId !== projectId || body.expectedMemberId !== actor.id)
        throw Error(LIVE_DENIED);
      if (!proofId(body.publisherId)) throw Error(invalid);
      const command = body as LiveCommand;
      commandShape(command, 4);
      if (command.action === 'start') {
        if (!canShare) throw Error(LIVE_DENIED);
        if (active) throw Error(LIVE_CHANGED);
        if (this.frames.size >= 32) throw Error(LIVE_LIMIT);
        unpackPixels(command.picture);
        this.watchAccess(store);
        active = { streamId: randomUUID(), presenterId: actor.id, presenterName: sharedTeamTitle(actor.displayName),
          frameId: randomUUID(), commit: command.commit, picture: command.picture, listener, publisherId: body.publisherId,
          binding: presenterBinding(store, actor.workspaceId, actor.id), workspaceId: actor.workspaceId,
          changedAt: now, expiresAt: now + LIVE_TTL_MS, projectRevision };
        this.frames.set(projectId, active);
      } else {
        if (!active || active.streamId !== command.streamId) throw Error(LIVE_CHANGED);
        if (command.action === 'stop') {
          if (!owner && active.presenterId !== actor.id) throw Error(LIVE_DENIED);
          this.frames.delete(projectId);
          return state;
        }
        if (!canShare || active.presenterId !== actor.id || active.publisherId !== body.publisherId) throw Error(LIVE_DENIED);
        if (command.action === 'update') {
          if (command.commit !== active.commit) throw Error(LIVE_CHANGED);
          if (command.picture !== active.picture) {
            if (now - active.changedAt < LIVE_FRAME_MS) throw Error(LIVE_LIMIT);
            unpackPixels(command.picture);
            active.picture = command.picture;
            active.frameId = randomUUID();
            active.changedAt = now;
          }
        }
        active.expiresAt = now + LIVE_TTL_MS;
      }
    }
    if (active) {
      const { streamId, presenterId, presenterName, frameId, commit, expiresAt, picture } = active;
      state.stream = { streamId, presenterId, presenterName, frameId, commit, remainingMs: expiresAt - now,
        ...(!body && knownFrameId !== frameId && { picture }) };
    }
    return state;
  }
}

/** Bound every response to this account and request. Never pass extra coordinator fields to the UI. */
export function checkedLiveState(value: unknown, scope: LiveScope, command: LiveCommand | undefined,
  knownFrameId: string | undefined, elapsed: number): LiveState {
  const data = value as LiveState;
  const { workspaceId, projectId, expectedMemberId } = scope;
  if (!data || data.workspaceId !== workspaceId || data.projectId !== projectId ||
    data.expectedMemberId !== expectedMemberId || typeof data.canShare !== 'boolean' || typeof data.owner !== 'boolean')
    throw Error(LIVE_DENIED);
  const result: LiveState = { workspaceId, projectId, expectedMemberId, owner: data.owner, canShare: data.canShare, stream: null };
  if (data.stream === null) {
    if (command && command.action !== 'stop') throw Error(LIVE_CHANGED);
    return result;
  }
  if (!data.stream || command?.action === 'stop') throw Error(LIVE_CHANGED);
  const { streamId, presenterId, presenterName, frameId, commit, remainingMs, picture } = data.stream;
  if (![streamId, presenterId, frameId].every(proofId) || !validCommit(commit) || typeof presenterName !== 'string' ||
    !presenterName || presenterName.length > 160 || !Number.isSafeInteger(remainingMs) || remainingMs > LIVE_TTL_MS ||
    (command && (!data.canShare || presenterId !== expectedMemberId ||
      (command.action !== 'start' && command.streamId !== streamId) ||
      ('commit' in command && command.commit !== commit)))) throw Error(LIVE_CHANGED);
  const left = remainingMs - Math.ceil(elapsed);
  if (left <= 0) {
    if (command) throw Error(LIVE_CHANGED);
    return result;
  }
  const changed = !command && knownFrameId !== frameId;
  if (changed) unpackPixels(picture);
  else if (picture !== undefined) throw Error(LIVE_CHANGED);
  result.stream = { streamId, presenterId, presenterName: sharedTeamTitle(presenterName), frameId, commit,
    remainingMs: left, ...(changed && { picture }) };
  return result;
}
