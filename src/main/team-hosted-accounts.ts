import { closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readdirSync, realpathSync, unlinkSync, writeSync, chmodSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { isAbsolute, join, resolve } from 'node:path';
import type Database from 'better-sqlite3';
import type { StudioStore } from './store';
import { authenticateTeamMember, claimTeamMemberInvite, createTeamWorkspace } from './team-workspace';

export function installHostedAccounts(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS hosted_accounts (
    id TEXT PRIMARY KEY, display_name TEXT NOT NULL, created_at TEXT NOT NULL, disabled_at TEXT
  );`);
  const memberColumns = db.pragma('table_info(team_members)') as Array<{ name: string }>;
  if (!memberColumns.some((column) => column.name === 'hosted_account_id')) {
    db.exec('ALTER TABLE team_members ADD COLUMN hosted_account_id TEXT REFERENCES hosted_accounts(id) ON DELETE SET NULL');
  }
  db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_hosted_account_workspace
    ON team_members(workspace_id, hosted_account_id)
    WHERE hosted_account_id IS NOT NULL AND revoked_at IS NULL`);
}

/** Hosted bearer access requires a durable, active account link; local team previews do not. */
export function requireHostedAccount(db: Database.Database, credential: string): { accountId: string; memberId: string } {
  const actor = authenticateTeamMember(db, credential);
  const row = db.prepare(`SELECT account.id AS account_id FROM team_members member
    JOIN hosted_accounts account ON account.id = member.hosted_account_id
    WHERE member.id = ? AND account.disabled_at IS NULL`).get(actor.id) as { account_id: string } | undefined;
  if (!row) throw new Error('Hosted account is unavailable.');
  return { accountId: row.account_id, memberId: actor.id };
}

/** Existing invitation semantics stay retryable; hosted claims also create one account per member. */
export function claimHostedTeamInvite(db: Database.Database, input: {
  inviteSecret: string; displayName: string; credential: string; requestId: string;
}): { member: ReturnType<typeof claimTeamMemberInvite>; accountId: string } {
  return db.transaction(() => {
    const member = claimTeamMemberInvite(db, input);
    const existing = db.prepare('SELECT hosted_account_id FROM team_members WHERE id = ?')
      .get(member.id) as { hosted_account_id: string | null };
    if (existing.hosted_account_id) {
      const active = db.prepare('SELECT 1 FROM hosted_accounts WHERE id = ? AND disabled_at IS NULL')
        .get(existing.hosted_account_id);
      if (!active) throw new Error('Hosted account is unavailable.');
      return { member, accountId: existing.hosted_account_id };
    }
    const accountId = randomUUID();
    db.prepare('INSERT INTO hosted_accounts (id, display_name, created_at) VALUES (?, ?, ?)')
      .run(accountId, member.displayName, new Date().toISOString());
    db.prepare('UPDATE team_members SET hosted_account_id = ? WHERE id = ? AND hosted_account_id IS NULL')
      .run(accountId, member.id);
    return { member, accountId };
  }).immediate();
}

/** One-time offline bootstrap. It creates no synthetic cards, Git history, or provider credentials. */
export function bootstrapHostedWorkspace(store: StudioStore, input: {
  dataDirectory: string; workspaceName: string; projectName: string; ownerName: string;
}): { workspaceId: string; projectId: string; ownerAccountId: string; credentialFile: string } {
  if (!input || !isAbsolute(input.dataDirectory)) throw new Error('Hosted data directory must be absolute.');
  for (const value of [input.workspaceName, input.projectName, input.ownerName]) {
    if (typeof value !== 'string' || !value.trim() || value.trim().length > 80 || /[\x00-\x1f\x7f]/.test(value)) {
      throw new Error('Hosted names must be 1-80 printable characters.');
    }
  }
  const info = lstatSync(input.dataDirectory);
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('Hosted data directory must be a real directory.');
  const dataDirectory = realpathSync(input.dataDirectory);
  if (process.platform !== 'win32') chmodSync(dataDirectory, 0o700);
  if (resolve(store.db.name) !== resolve(join(dataDirectory, 'team.sqlite'))) {
    throw new Error('Hosted database does not match the data directory.');
  }
  const projectDirectory = join(dataDirectory, 'project');
  if (existsSync(projectDirectory)) {
    const projectInfo = lstatSync(projectDirectory);
    if (!projectInfo.isDirectory() || projectInfo.isSymbolicLink()) throw new Error('Hosted project directory must be a real directory.');
    if (readdirSync(projectDirectory).length) throw new Error('Hosted bootstrap requires an empty project directory.');
  } else mkdirSync(projectDirectory, { mode: 0o700 });
  if (process.platform !== 'win32') chmodSync(projectDirectory, 0o700);
  const credentialFile = join(dataDirectory, 'owner-bootstrap.secret');
  const file = openSync(credentialFile, 'wx', 0o600);
  let committed = false;
  try {
    const created = store.db.transaction(() => {
      const projects = store.db.prepare('SELECT 1 FROM projects LIMIT 1').get();
      const workspaces = store.db.prepare('SELECT 1 FROM team_workspaces LIMIT 1').get();
      const accounts = store.db.prepare('SELECT 1 FROM hosted_accounts LIMIT 1').get();
      if (projects || workspaces || accounts) throw new Error('Hosted bootstrap requires an empty database.');
      const project = store.createProject({ name: input.projectName, path: projectDirectory });
      const workspace = createTeamWorkspace(store.db, { workspaceName: input.workspaceName,
        projectId: project.id, ownerName: input.ownerName });
      const accountId = randomUUID();
      store.db.prepare('INSERT INTO hosted_accounts (id, display_name, created_at) VALUES (?, ?, ?)')
        .run(accountId, workspace.owner.displayName, new Date().toISOString());
      store.db.prepare('UPDATE team_members SET hosted_account_id = ? WHERE id = ?')
        .run(accountId, workspace.owner.id);
      const credentialBytes = Buffer.from(`${workspace.credential}\n`);
      if (writeSync(file, credentialBytes) !== credentialBytes.length) throw new Error('Owner credential file could not be written.');
      fsyncSync(file);
      return { workspaceId: workspace.workspaceId, projectId: project.id, ownerAccountId: accountId, credentialFile };
    }).immediate();
    committed = true;
    return created;
  } finally {
    try { closeSync(file); } finally { if (!committed) unlinkSync(credentialFile); }
  }
}
