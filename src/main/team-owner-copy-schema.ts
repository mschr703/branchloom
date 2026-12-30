import type Database from 'better-sqlite3';
import type { MemberTransferManifest } from './team-member-transfer-store';

/** Only the first upload can opt in. This is separate from sharing a reviewed
 * copy with a named recipient. Neither decision is a project capability. */
export function mayOfferCopy(db: Database.Database, ownerId: string, manifest: MemberTransferManifest): boolean {
  return manifest.memberId === ownerId || !!db.prepare(`SELECT 1 FROM team_copy_consents
    WHERE transfer_id=? AND project_id=? AND member_id=?`).get(manifest.transferId, manifest.projectId, manifest.memberId);
}

export function installOwnerCopies(db: Database.Database) {
  // The enclosing permissions upsert can override OR REPLACE inside a trigger.
  // Refresh only the earlier trigger definitions. Keep all existing grant rows.
  const legacy = db.prepare("SELECT name FROM sqlite_schema WHERE type='trigger' AND instr(sql, 'INSERT OR REPLACE INTO team_copy_access_changes')>0").pluck().all();
  for (const name of legacy) {
    if (typeof name === 'string' && /^expire_(?:owner_copy_(?:account|start|code)|copy_list_team_project_(?:permissions|defaults)_(?:INSERT|UPDATE|DELETE))$/.test(name))
      db.exec('DROP TRIGGER "' + name + '"');
  }
  db.exec(`CREATE TABLE IF NOT EXISTS team_copy_consents (
      transfer_id TEXT PRIMARY KEY REFERENCES team_correction_grants(transfer_id) ON DELETE CASCADE,
      project_id TEXT NOT NULL, member_id TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS team_owner_copy_grants (
      transfer_id TEXT NOT NULL REFERENCES team_correction_grants(transfer_id) ON DELETE CASCADE,
      project_id TEXT NOT NULL, member_id TEXT NOT NULL REFERENCES team_members(id) ON DELETE CASCADE,
      owner_id TEXT NOT NULL REFERENCES team_members(id) ON DELETE CASCADE,
      member_role_revision INTEGER NOT NULL, grant_id TEXT NOT NULL UNIQUE,
      PRIMARY KEY(transfer_id,member_id));
    CREATE INDEX IF NOT EXISTS idx_owner_copy_grants ON team_owner_copy_grants(project_id,member_id);
    -- A list loaded before an allow/revoke cycle cannot enable the old access again.
    CREATE TABLE IF NOT EXISTS team_copy_choice_versions (
      transfer_id TEXT NOT NULL REFERENCES team_correction_grants(transfer_id) ON DELETE CASCADE,
      member_id TEXT NOT NULL REFERENCES team_members(id) ON DELETE CASCADE,
      epoch TEXT NOT NULL, PRIMARY KEY(transfer_id,member_id));
    -- A list has no side effects. Keep a nonce only when a member actually
    -- loses access, including before anyone has ever shared with this person.
    CREATE TABLE IF NOT EXISTS team_copy_access_changes (
      member_id TEXT PRIMARY KEY REFERENCES team_members(id) ON DELETE CASCADE,
      epoch TEXT NOT NULL);
    CREATE TRIGGER IF NOT EXISTS expire_owner_copy_approval AFTER DELETE ON team_owner_copy_grants BEGIN
      UPDATE team_copy_choice_versions SET epoch=hex(randomblob(16))
        WHERE transfer_id=OLD.transfer_id AND member_id=OLD.member_id;
    END;
    CREATE TRIGGER IF NOT EXISTS expire_owner_copies_on_base AFTER UPDATE OF revision,base_commit ON team_project_agent_bases
      WHEN OLD.revision<>NEW.revision OR OLD.base_commit<>NEW.base_commit BEGIN
        DELETE FROM team_owner_copy_grants WHERE project_id=OLD.project_id;
      END;
    CREATE TRIGGER IF NOT EXISTS expire_owner_copy_consent AFTER DELETE ON team_copy_consents BEGIN
      DELETE FROM team_owner_copy_grants WHERE transfer_id=OLD.transfer_id;
    END;
    CREATE TRIGGER IF NOT EXISTS expire_owner_copy_member AFTER UPDATE OF role,role_revision,revoked_at,hosted_account_id ON team_members
      WHEN NEW.role IS NOT OLD.role OR NEW.role_revision IS NOT OLD.role_revision OR
        NEW.revoked_at IS NOT OLD.revoked_at OR NEW.hosted_account_id IS NOT OLD.hosted_account_id BEGIN
        DELETE FROM team_owner_copy_grants WHERE member_id=OLD.id OR owner_id=OLD.id;
      END;
    CREATE TRIGGER IF NOT EXISTS expire_owner_copy_account AFTER UPDATE OF disabled_at ON hosted_accounts
      WHEN NEW.disabled_at IS NOT NULL BEGIN
        INSERT INTO team_copy_access_changes SELECT id,hex(randomblob(16)) FROM team_members WHERE hosted_account_id=OLD.id
          ON CONFLICT(member_id) DO UPDATE SET epoch=excluded.epoch;
        DELETE FROM team_owner_copy_grants WHERE member_id IN (SELECT id FROM team_members WHERE hosted_account_id=OLD.id)
          OR owner_id IN (SELECT id FROM team_members WHERE hosted_account_id=OLD.id);
      END;
    CREATE TRIGGER IF NOT EXISTS expire_owner_copy_start AFTER DELETE ON team_project_capability_grants
      WHEN OLD.capability='start_agent' BEGIN
        INSERT INTO team_copy_access_changes SELECT id,hex(randomblob(16)) FROM team_members WHERE id=OLD.member_id
          ON CONFLICT(member_id) DO UPDATE SET epoch=excluded.epoch;
        DELETE FROM team_owner_copy_grants WHERE project_id=OLD.project_id AND member_id=OLD.member_id;
      END;
    CREATE TRIGGER IF NOT EXISTS expire_owner_copy_code AFTER INSERT ON team_member_code_access BEGIN
      INSERT INTO team_copy_access_changes VALUES(NEW.member_id,hex(randomblob(16)))
        ON CONFLICT(member_id) DO UPDATE SET epoch=excluded.epoch;
      DELETE FROM team_owner_copy_grants WHERE member_id=NEW.member_id;
    END;`);
  for (const change of ['INSERT', 'UPDATE', 'DELETE']) {
    const row = change === 'DELETE' ? 'OLD' : 'NEW';
    for (const table of ['team_project_permissions', 'team_project_defaults']) db.exec(`
      CREATE TRIGGER IF NOT EXISTS expire_copy_list_${table}_${change} AFTER ${change} ON ${table} BEGIN
        INSERT INTO team_copy_access_changes
          SELECT m.id,hex(randomblob(16)) FROM team_members m
          JOIN team_project_agent_bases b ON b.project_id=${row}.project_id
          JOIN team_member_corrections c ON c.project_id=b.project_id AND c.base_revision=b.revision
          JOIN team_member_runs r ON r.id=c.run_id AND r.workspace_id=m.workspace_id
          WHERE ${table === 'team_project_permissions' ? 'm.id=' + row + '.member_id' : 'm.revoked_at IS NULL'}
          ON CONFLICT(member_id) DO UPDATE SET epoch=excluded.epoch;
      END;`);
    for (const table of ['team_project_permissions', 'team_project_defaults']) db.exec(`
      CREATE TRIGGER IF NOT EXISTS expire_owner_copies_${table}_${change} AFTER ${change} ON ${table} BEGIN
        DELETE FROM team_owner_copy_grants WHERE project_id=${row}.project_id AND member_id IN (
          SELECT m.id FROM team_members m
          LEFT JOIN team_project_permissions p ON p.member_id=m.id AND p.project_id=${row}.project_id
          LEFT JOIN team_project_defaults d ON d.project_id=${row}.project_id
          WHERE coalesce(p.access,d.access,'edit')<>'edit');
      END;`);
  }
}
