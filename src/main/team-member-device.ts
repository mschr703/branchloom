import { createHash, randomUUID } from 'node:crypto';
import { existsSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import type Database from 'better-sqlite3';
import type { TeamAgentScope } from '../shared/team-agent-setup';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Member checkout paths and the worker identity remain in this device's local database. */
export class TeamMemberDevice {
  /** Synchronous, in the same local transaction as the change of folder. */
  onCheckoutChange?: (scope: Required<TeamAgentScope>) => void;

  constructor(private readonly db: Database.Database) {
    // Older team_member_checkouts rows contain no member identity. Leave those
    // rows and folders intact, but never guess who selected one of them.
    db.exec(`CREATE TABLE IF NOT EXISTS team_member_device (
      id INTEGER PRIMARY KEY CHECK(id = 1), device_id TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS team_member_checkouts_by_member (
      workspace_id TEXT NOT NULL, project_id TEXT NOT NULL, member_id TEXT NOT NULL, checkout_path TEXT NOT NULL,
      PRIMARY KEY(workspace_id, project_id, member_id)
    );`);
  }

  deviceId(): string {
    const existing = this.db.prepare('SELECT device_id AS id FROM team_member_device WHERE id = 1')
      .get() as { id: string } | undefined;
    if (existing) return existing.id;
    const id = randomUUID();
    this.db.prepare('INSERT INTO team_member_device (id, device_id) VALUES (1, ?)').run(id);
    return id;
  }

  checkout(workspaceId: string, projectId: string, memberId: string): string | null {
    this.checkIds(workspaceId, projectId, memberId);
    const row = this.db.prepare(`SELECT checkout_path AS path FROM team_member_checkouts_by_member
      WHERE workspace_id = ? AND project_id = ? AND member_id = ?`)
      .get(workspaceId, projectId, memberId) as { path: string } | undefined;
    return row?.path ?? null;
  }

  setCheckout(workspaceId: string, projectId: string, memberId: string, path: string): string {
    this.checkIds(workspaceId, projectId, memberId);
    if (typeof path !== 'string' || !isAbsolute(path) || path.includes('\0')) throw new Error('Choose an absolute local checkout path.');
    const normalized = resolve(path);
    this.db.transaction(() => {
      const previous = this.checkout(workspaceId, projectId, memberId);
      this.db.prepare(`INSERT INTO team_member_checkouts_by_member (workspace_id, project_id, member_id, checkout_path)
        VALUES (?, ?, ?, ?) ON CONFLICT(workspace_id, project_id, member_id) DO UPDATE SET checkout_path = excluded.checkout_path`)
        .run(workspaceId, projectId, memberId, normalized);
      if (previous && previous !== normalized)
        this.onCheckoutChange?.({ workspaceId, projectId, expectedMemberId: memberId });
    }).immediate();
    return normalized;
  }

  private checkIds(workspaceId: string, projectId: string, memberId: string): void {
    if (![workspaceId, projectId, memberId].every(value => typeof value === 'string' && UUID.test(value)))
      throw new Error('Invalid team checkout target.');
  }
}

/** Bound the linked worktree's own path too, without renaming any previous run. */
export function memberWorktreeDestination(base: string, projectId: string, runId: string): string {
  if (!UUID.test(projectId) || !UUID.test(runId) || !isAbsolute(base)) throw new Error('Invalid local member worktree.');
  if (process.platform !== 'win32' || base.length <= 135) return join(base, projectId, runId);
  const key = createHash('sha256').update((projectId + '/' + runId).toLowerCase()).digest('hex').slice(0, 24);
  return join(base, 'm-' + key);
}

/** Reopen only a worktree under this device's app-data root, never a host-supplied path. */
export function localMemberWorktreePath(worktreeBase: string, projectId: string, runId: string): string | null {
  if (!UUID.test(projectId) || !UUID.test(runId) || !isAbsolute(worktreeBase)) throw new Error('Invalid local member worktree.');
  const parent = resolve(worktreeBase);
  if (!existsSync(parent)) return null;
  const root = realpathSync.native(parent);
  const current = memberWorktreeDestination(root, projectId, runId);
  const candidate = existsSync(current) ? current : join(root, projectId, runId);
  if (!existsSync(candidate)) return null;
  const actual = realpathSync.native(candidate);
  const child = relative(root, actual);
  if (!child || child.startsWith('..') || isAbsolute(child)) throw new Error('Member worktree escaped the local app-data root.');
  // A junction within the root can point at a different member's run as well.
  if (relative(candidate, actual)) throw new Error('Member worktree was redirected.');
  return actual;
}
