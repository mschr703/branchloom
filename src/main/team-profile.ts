import type Database from 'better-sqlite3';
import { profileNameKey, checkedProfileChange, profileChanged, profileTaken, type MemberProfile } from '../shared/team-profile';
import { listTeamProjectMembers, requireTeamProjectCapability } from './team-workspace';

function stored(db: Database.Database, memberId: string) {
  return db.prepare('SELECT revision, picture FROM team_member_profiles WHERE member_id = ?')
    .get(memberId) as { revision: number; picture: string | null } | undefined;
}

export function teamProfile(db: Database.Database, credential: string, projectId: string, memberId: string): MemberProfile {
  return db.transaction(() => {
    const member = listTeamProjectMembers(db, credential, projectId).find(row => row.id === memberId);
    if (!member) throw Error('Team member is not permitted for this project action.');
    const row = stored(db, memberId);
    return { memberId, displayName: member.displayName, revision: row?.revision ?? 0, picture: row?.picture ?? null };
  })();
}

export function saveTeamProfile(db: Database.Database, credential: string, projectId: string, memberId: string,
  input: Record<string, unknown>): MemberProfile {
  const change = checkedProfileChange(input);
  return db.transaction(() => {
    const actor = requireTeamProjectCapability(db, credential, projectId, 'read');
    if (memberId !== actor.id) throw Error('Team member is not permitted for this project action.');
    const row = stored(db, memberId);
    const revision = row?.revision ?? 0;
    const { displayName, picture } = change;
    if (actor.displayName === displayName && (row?.picture ?? null) === picture) {
      return { memberId, displayName, revision, picture };
    }
    if (revision !== change.expectedRevision) throw Error(profileChanged);
    if (displayName !== actor.displayName) {
      const peers = db.prepare('SELECT display_name FROM team_members WHERE workspace_id = ? AND revoked_at IS NULL AND id <> ?')
        .all(actor.workspaceId, memberId) as Array<{ display_name: string }>;
      if (peers.some(peer => profileNameKey(peer.display_name) === profileNameKey(displayName))) throw Error(profileTaken);
      db.prepare('UPDATE team_members SET display_name = ? WHERE id = ? AND workspace_id = ?')
        .run(displayName, memberId, actor.workspaceId);
    }
    db.prepare(`INSERT INTO team_member_profiles (member_id, picture, revision) VALUES (?, ?, ?)
      ON CONFLICT(member_id) DO UPDATE SET picture = excluded.picture, revision = excluded.revision`)
      .run(memberId, picture, revision + 1);
    return { memberId, displayName, revision: revision + 1, picture };
  }).immediate();
}
