import type Database from 'better-sqlite3';
import { checkedProviderChange, type MemberProvider, type ProviderKind, type ProviderReport, type ProviderSharing } from '../shared/team-providers';
import { FIXABLE_KINDS, type AgentKind } from '../shared/team-card-agent';
import { requireTeamProjectCapability } from './team-workspace';

/** A device reports at least once a day while a team project is open. After this time its report proves nothing any more. */
const REPORT_LIFE = 30 * 24 * 60 * 60_000;
const DEVICES = 10;

export function installTeamProviders(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS team_member_providers (
    member_id TEXT NOT NULL REFERENCES team_members(id) ON DELETE CASCADE,
    device_id TEXT NOT NULL,
    kinds_json TEXT NOT NULL,
    reported_at TEXT NOT NULL,
    PRIMARY KEY (member_id, device_id)
  );
  CREATE TABLE IF NOT EXISTS team_member_provider_usage (
    member_id TEXT NOT NULL,
    device_id TEXT NOT NULL,
    usage_json TEXT NOT NULL,
    PRIMARY KEY (member_id, device_id),
    FOREIGN KEY (member_id, device_id) REFERENCES team_member_providers(member_id, device_id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS team_hidden_providers (
    member_id TEXT PRIMARY KEY REFERENCES team_members(id) ON DELETE CASCADE
  );
  CREATE TRIGGER IF NOT EXISTS clear_member_providers AFTER UPDATE OF revoked_at ON team_members WHEN NEW.revoked_at IS NOT NULL BEGIN
    DELETE FROM team_member_providers WHERE member_id = NEW.id;
  END;`);
}

const since = (now: Date) => new Date(now.getTime() - REPORT_LIFE).toISOString();

/** For the roster of one project. Runs count from their real start. The host device keeps its own runs of a shared project as sessions. */
export function memberProviders(db: Database.Database, projectId: string, now = new Date()): Map<string, MemberProvider[]> {
  const people = new Map<string, Map<AgentKind, MemberProvider>>();
  const entry = (memberId: string, kind: AgentKind) => {
    const kinds = people.get(memberId) ?? new Map<AgentKind, MemberProvider>();
    people.set(memberId, kinds);
    const provider = kinds.get(kind) ?? { kind, setUpAt: null, usedAt: null };
    kinds.set(kind, provider);
    return provider;
  };
  const newer = (a: string | null, b: string) => a && a > b ? a : b;
  const reports = db.prepare(`SELECT r.member_id AS memberId, r.kinds_json AS kinds, r.reported_at AS at, u.usage_json AS usage FROM team_member_providers r
    LEFT JOIN team_member_provider_usage u ON u.member_id = r.member_id AND u.device_id = r.device_id
    JOIN team_members m ON m.id = r.member_id JOIN team_projects p ON p.workspace_id = m.workspace_id
    WHERE p.project_id = ? AND r.reported_at > ?`).all(projectId, since(now)) as Array<{ memberId: string; kinds: string; at: string; usage: string | null }>;
  for (const { memberId, kinds, at, usage } of reports) {
    for (const kind of JSON.parse(kinds) as ProviderKind[]) {
      const provider = entry(memberId, kind);
      provider.setUpAt = newer(provider.setUpAt, at);
    }
    if (!usage) continue;
    const { kind, measuredAt, windows } = JSON.parse(usage) as NonNullable<ProviderReport['usage']>;
    // After its reset nobody knows the rest of a window.
    const open = windows.filter(window => Date.parse(window.resetsAt) > now.getTime());
    const provider = entry(memberId, kind);
    if (open.length && !(provider.usage && provider.usage.measuredAt > measuredAt)) provider.usage = { measuredAt, windows: open };
  }
  const uses = db.prepare(`SELECT r.actor_id AS memberId, json_extract(r.agent_json, '$.kind') AS kind, MAX(e.occurred_at) AS at
      FROM team_member_runs r JOIN team_member_run_events e ON e.run_id = r.id AND e.kind = 'running'
      WHERE r.project_id = @projectId AND r.agent_json IS NOT NULL GROUP BY 1, 2
    UNION ALL SELECT m.id, l.agent_kind, MAX(s.started_at) FROM sessions s
      JOIN session_run_evidence l ON l.session_id = s.id
      JOIN team_projects p ON p.project_id = s.project_id AND s.started_at >= p.added_at
      JOIN team_members m ON m.workspace_id = p.workspace_id AND m.role = 'owner' AND m.revoked_at IS NULL
      WHERE s.project_id = @projectId AND NOT EXISTS (SELECT 1 FROM local_unstarted_sessions u WHERE u.session_id = s.id) GROUP BY 1, 2`)
    .all({ projectId }) as Array<{ memberId: string; kind: AgentKind; at: string }>;
  for (const { memberId, kind, at } of uses) {
    const provider = entry(memberId, kind);
    provider.usedAt = newer(provider.usedAt, at);
  }
  for (const id of db.prepare('SELECT member_id FROM team_hidden_providers').pluck().all() as string[]) people.delete(id);
  const order: readonly AgentKind[] = [...FIXABLE_KINDS, 'custom'];
  return new Map([...people].map(([id, kinds]) => [id, [...kinds.values()].sort((a, b) =>
    (b.usedAt ?? '').localeCompare(a.usedAt ?? '') || order.indexOf(a.kind) - order.indexOf(b.kind))]));
}

export const providersHidden = (db: Database.Database, memberId: string): boolean =>
  !!db.prepare('SELECT 1 FROM team_hidden_providers WHERE member_id = ?').get(memberId);
const sharing = (db: Database.Database, memberId: string): ProviderSharing => ({ shown: !providersHidden(db, memberId) });

/** Only the member itself may read or change what its devices report. */
function own(db: Database.Database, credential: string, projectId: string, memberId: string) {
  const actor = requireTeamProjectCapability(db, credential, projectId, 'read');
  if (actor.id !== memberId) throw Error('Team member is not permitted for this project action.');
}

export function teamProviderSharing(db: Database.Database, credential: string, projectId: string, memberId: string): ProviderSharing {
  own(db, credential, projectId, memberId);
  return sharing(db, memberId);
}

export function saveTeamProviders(db: Database.Database, credential: string, projectId: string, memberId: string,
  input: Record<string, unknown>, now = new Date()): ProviderSharing {
  const change = checkedProviderChange(input);
  return db.transaction(() => {
    own(db, credential, projectId, memberId);
    if ('shown' in change) {
      if (change.shown) db.prepare('DELETE FROM team_hidden_providers WHERE member_id = ?').run(memberId);
      else {
        db.prepare('INSERT OR IGNORE INTO team_hidden_providers (member_id) VALUES (?)').run(memberId);
        db.prepare('DELETE FROM team_member_providers WHERE member_id = ?').run(memberId);
      }
      return sharing(db, memberId);
    }
    if (!sharing(db, memberId).shown) return { shown: false };
    db.prepare(`INSERT INTO team_member_providers (member_id, device_id, kinds_json, reported_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(member_id, device_id) DO UPDATE SET kinds_json = excluded.kinds_json, reported_at = excluded.reported_at`)
      .run(memberId, change.deviceId, JSON.stringify(change.kinds), now.toISOString());
    db.prepare('DELETE FROM team_member_provider_usage WHERE member_id = ? AND device_id = ?').run(memberId, change.deviceId);
    if (change.usage) {
      // The clock of a device can be fast. A value from the future would beat every later one.
      const measuredAt = new Date(Math.min(now.getTime(), Date.parse(change.usage.measuredAt))).toISOString();
      db.prepare('INSERT INTO team_member_provider_usage (member_id, device_id, usage_json) VALUES (?, ?, ?)')
        .run(memberId, change.deviceId, JSON.stringify({ ...change.usage, measuredAt }));
    }
    db.prepare('DELETE FROM team_member_providers WHERE reported_at <= ?').run(since(now));
    db.prepare(`DELETE FROM team_member_providers WHERE member_id = @memberId AND device_id NOT IN (
      SELECT device_id FROM team_member_providers WHERE member_id = @memberId ORDER BY reported_at DESC, device_id LIMIT ${DEVICES})`).run({ memberId });
    return { shown: true };
  }).immediate();
}
