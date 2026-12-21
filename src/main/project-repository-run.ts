import type Database from 'better-sqlite3';
import { createHash } from 'node:crypto';
import { publicResultPathsAllowed } from './project-git-local-preview';
import { numericId, uuid, type RepoData } from './project-repository-data';

export type RunRepository = { id: string; revision: number; commit: string };
type Row = { id: string; base_commit: string; base_revision: number };
type Pin = RunRepository & { fingerprint: string };
export const repositoryChanged = 'Team repository or access changed. Check the selected repository.';

export function checkedRunRepository(value: unknown): RunRepository | undefined {
  if (value === undefined) return;
  const item = value as RunRepository;
  if (!item || typeof item !== 'object' || Object.keys(item).length !== 3 ||
    !numericId(item.id) || !Number.isSafeInteger(item.revision) || item.revision < 1 ||
    typeof item.commit !== 'string' || !/^[a-f0-9]{40}$/.test(item.commit) || /^0+$/.test(item.commit))
    throw new Error('Invalid team member run repository.');
  return { id: item.id, revision: item.revision, commit: item.commit };
}

/** A matching SHA alone is insufficient. Old servers that ignore the field must never authorize a launch. */
export function requireRunRepository(expected: RunRepository | undefined, received: unknown, base: string) {
  const actual = checkedRunRepository(received);
  if (expected?.id !== actual?.id || expected?.revision !== actual?.revision ||
    expected?.commit !== actual?.commit || (actual && actual.commit !== base)) throw new Error(repositoryChanged);
}

export function repositoryRequired(db: Database.Database, projectId: string): boolean {
  // A member's filtered list can be empty even when the owner has configured repositories.
  return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='project_repositories'").get() &&
    !!db.prepare('SELECT 1 FROM project_repositories WHERE project_id=? LIMIT 1').get(projectId);
}

function fingerprint(pin: RunRepository, data: RepoData): string {
  const repo = data.repositories.find(r => r.id === pin.id);
  if (!repo || repo.revision !== pin.revision || repo.commit !== pin.commit) throw new Error(repositoryChanged);
  const grant = data.owner ? null : data.grants.find(g => g.repositoryId === pin.id && g.memberId === data.memberId &&
    (g.access === 'write' || g.access === 'read') && ['existing', 'invited', 'untracked'].includes(g.status));
  if (!data.owner && (!grant || !uuid(grant.key))) throw new Error(repositoryChanged);
  // A revoked and reissued grant must not revive an old reservation. Avoid copying policy text into run history.
  return createHash('sha256').update(JSON.stringify([data.projectId, data.memberId, repo, grant?.key ?? null])).digest('hex');
}

/** Persist with the reservation. Negative base revisions can never match legacy host or hosted review bases. */
export function saveRunRepository(db: Database.Database, runId: string, pin: RunRepository, data: RepoData) {
  const seal = fingerprint(pin, data);
  // Deleting and later reconnecting an identical source must not restore an outstanding permission.
  db.exec(`CREATE TABLE IF NOT EXISTS project_repository_runs (
    run_id TEXT PRIMARY KEY REFERENCES team_member_runs(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL, repository_id TEXT NOT NULL, revision INTEGER NOT NULL,
    commit_id TEXT NOT NULL, fingerprint TEXT NOT NULL,
    FOREIGN KEY(project_id,repository_id) REFERENCES project_repositories(project_id,repository_id) ON DELETE CASCADE)`);
  db.prepare(`INSERT INTO project_repository_runs (run_id,project_id,repository_id,revision,commit_id,fingerprint)
    VALUES (?,?,?,?,?,?)`).run(runId, data.projectId, pin.id, pin.revision, pin.commit, seal);
}

export function readRunRepository(db: Database.Database, row: Row, read: () => RepoData,
  sharedPaths?: string[]): RunRepository | undefined {
  if (row.base_revision >= 0) return;
  const pin = db.prepare('SELECT repository_id AS id, revision, commit_id AS "commit", fingerprint ' +
    'FROM project_repository_runs WHERE run_id=?').get(row.id) as Pin | undefined;
  const data = read();
  if (!pin || pin.commit !== row.base_commit || pin.revision !== -row.base_revision ||
    fingerprint(pin, data) !== pin.fingerprint) throw new Error(repositoryChanged);
  if (sharedPaths?.length) {
    const repo = data.repositories.find(r => r.id === pin.id);
    if (repo?.visibility !== 'public' || !publicResultPathsAllowed(sharedPaths, repo.privatePaths))
      throw new Error('Invalid team member run report.');
  }
  return { id: pin.id, revision: pin.revision, commit: pin.commit };
}
