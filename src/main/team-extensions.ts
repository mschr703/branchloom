import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { mayShareSkill } from '../shared/skill-library';
import { checkedPluginConsentRequest, checkedTeamExtensionList, checkedTeamExtensionRequest, sameTeamExtension, teamExtensionConflict, teamExtensionFull,
  teamExtensionKey, teamExtensionLimit, teamExtensionUnsafe, teamExtensionUnsupported, validTeamExtensionItem, type PluginConsentList, type PluginConsentRequest, type TeamExtensionEntry,
  type TeamExtensionItem, type TeamExtensionList, type TeamExtensionRequest, type TeamExtensionResult } from '../shared/team-extensions';
import { validProfileName } from '../shared/team-profile';
import { assertShareableCriteria } from './review-skills';
import { consented, installPluginConsents, requiredPlugins } from './team-plugin-consents';
import { sensitivePromptText } from './team-prompts-safety';
import { requireTeamProjectCapability, teamMemberHasProjectCapability } from './team-workspace';

const table = (name: string) => `CREATE TABLE IF NOT EXISTS ${name} (
    project_id TEXT NOT NULL REFERENCES team_projects(project_id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK(kind IN ('plugin','agent-skill','role','skill')), item_key TEXT NOT NULL, content_json TEXT NOT NULL,
    stamp TEXT NOT NULL, member_id TEXT REFERENCES team_members(id) ON DELETE SET NULL, updated_at INTEGER NOT NULL,
    PRIMARY KEY (project_id, kind, item_key)
  )`;

export function installTeamExtensions(db: Database.Database): void {
  const saved = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'team_project_extensions'").pluck().get() as string | undefined;
  // The first version of the table refuses the kind for skills. SQLite can only change that with a new table.
  if (saved && !saved.includes("'agent-skill'")) db.transaction(() => {
    db.exec(`${table('team_project_extensions_next')};
      INSERT INTO team_project_extensions_next SELECT project_id, kind, item_key, content_json, stamp, member_id, updated_at FROM team_project_extensions;
      DROP TABLE team_project_extensions;
      ALTER TABLE team_project_extensions_next RENAME TO team_project_extensions`);
  }).immediate();
  else db.exec(table('team_project_extensions'));
  installPluginConsents(db);
}

/** Check both sides of the connection. A rejected text is never echoed. */
export function assertShareableExtension(item: TeamExtensionItem): void {
  try {
    if (item.kind === 'skill') assertShareableCriteria(item.role, item.criteria);
    // The text stays with its author, so only a licence that allows passing it on counts here.
    else if (item.kind === 'agent-skill') { if (!mayShareSkill(item) || sensitivePromptText(item.title)) throw Error(); }
    else for (const text of item.kind === 'role' ? [item.name, item.mission] : [item.name]) {
      if (sensitivePromptText(text) || /\bbranchloom:\/\/|\b[^\s@]+@[^\s@]+\.[^\s@]+/iu.test(text)) throw Error();
    }
  } catch { throw Error(teamExtensionUnsafe); }
}

type Row = { content: string; stamp: string; memberId: string | null; name: string | null; updatedAt: number };

/** What counts for everybody in the project. Owners and admins decide about it. Nothing here starts a program or grants rights on a device. */
export function teamExtensions(db: Database.Database, credential: string, value: TeamExtensionRequest, now = Date.now()): TeamExtensionList {
  const input = checkedTeamExtensionRequest(value);
  const { projectId, workspaceId, expectedMemberId, operation: op } = input;
  const perform = db.transaction((): TeamExtensionList => {
    const actor = requireTeamProjectCapability(db, credential, projectId, 'read');
    if (actor.workspaceId !== workspaceId || actor.id !== expectedMemberId) throw Error('Team action is not permitted.');
    const works = teamMemberHasProjectCapability(db, actor.id, projectId, 'edit_draft');
    const canAdd = works && (actor.role === 'owner' || actor.role === 'admin');
    // Earlier versions let every member add something. Whoever did can still take it back.
    const canEdit = (memberId: string | null) => canAdd || works && memberId === actor.id;
    if (op.action !== 'read') {
      if (!(op.action === 'put' ? canAdd : works)) throw Error('Team action is not permitted.');
      const [kind, key] = op.action === 'put' ? [op.item.kind, teamExtensionKey(op.item)] : [op.kind, op.key];
      const current = db.prepare(`SELECT content_json AS content, stamp, member_id AS memberId FROM team_project_extensions
        WHERE project_id = ? AND kind = ? AND item_key = ?`).get(projectId, kind, key) as Omit<Row, 'name' | 'updatedAt'> | undefined;
      // Repeating a request after a lost answer must not fail or change who added the entry.
      const settled = op.action === 'remove' ? !current : !!current && matches(current.content, op.item);
      if (!settled) {
        if (current && !canEdit(current.memberId)) throw Error('Team action is not permitted.');
        if ((current?.stamp ?? null) !== op.expected) throw Error(teamExtensionConflict);
        if (op.action === 'remove') {
          db.prepare('DELETE FROM team_project_extensions WHERE project_id = ? AND kind = ? AND item_key = ?').run(projectId, kind, key);
        } else {
          assertShareableExtension(op.item);
          const count = db.prepare('SELECT count(*) FROM team_project_extensions WHERE project_id = ?').pluck().get(projectId) as number;
          if (!current && count >= teamExtensionLimit) throw Error(teamExtensionFull);
          db.prepare(`INSERT INTO team_project_extensions (project_id, kind, item_key, content_json, stamp, member_id, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(project_id, kind, item_key) DO UPDATE SET content_json = excluded.content_json,
            stamp = excluded.stamp, member_id = excluded.member_id, updated_at = excluded.updated_at`)
            .run(projectId, kind, key, JSON.stringify(op.item), randomUUID(), actor.id, now);
        }
      }
    }
    const rows = db.prepare(`SELECT e.content_json AS content, e.stamp, e.member_id AS memberId, m.display_name AS name, e.updated_at AS updatedAt
      FROM team_project_extensions e LEFT JOIN team_members m ON m.id = e.member_id
      WHERE e.project_id = ? ORDER BY e.updated_at DESC, e.kind, e.item_key`).all(projectId) as Row[];
    const entries = rows.map(({ content, stamp, memberId, name, updatedAt }): TeamExtensionEntry => ({
      item: JSON.parse(content), stamp, addedBy: validProfileName(name) ? name : null, updatedAt, canEdit: canEdit(memberId) }));
    return { workspaceId, projectId, expectedMemberId, canAdd, entries };
  });
  return op.action === 'read' ? perform() : perform.immediate();
}

function matches(content: string, item: TeamExtensionItem) {
  const saved: unknown = JSON.parse(content);
  return validTeamExtensionItem(saved) && sameTeamExtension(saved, item);
}

/** The reader keeps its own screening. Another member's entry with private text stays hidden here. */
export function readableTeamExtensions(value: unknown, input: TeamExtensionRequest) {
  const { list, hidden } = checkedTeamExtensionList(value, input);
  const entries = list.entries.filter(entry => {
    try { assertShareableExtension(entry.item); return true; } catch { return false; }
  });
  return { list: { ...list, entries }, hidden: hidden + list.entries.length - entries.length };
}

const failures: Array<[string, Extract<TeamExtensionResult, { error: string }>['error']]> = [
  [teamExtensionUnsupported, 'unsupported'], [teamExtensionConflict, 'changed'], [teamExtensionUnsafe, 'unsafe'], [teamExtensionFull, 'full']];

/** The window gets a short reason instead of a server message. */
export async function desktopTeamExtensions(remote: { teamExtensions(input: TeamExtensionRequest): Promise<TeamExtensionResult> },
  input: TeamExtensionRequest): Promise<TeamExtensionResult> {
  try { return await remote.teamExtensions(checkedTeamExtensionRequest(input)); }
  catch (reason) {
    const message = reason instanceof Error ? reason.message : '';
    return { error: failures.find(([text]) => text === message)?.[1] ??
      ((reason as { status?: number } | null)?.status === 403 ? 'denied' : 'failed') };
  }
}

/** Who already allowed the plugins this project requires. Everybody speaks for themselves only, and never says which device it was. */
export function pluginConsents(db: Database.Database, credential: string, value: PluginConsentRequest, now = Date.now()): PluginConsentList {
  const { projectId, workspaceId, expectedMemberId, operation: op } = checkedPluginConsentRequest(value);
  return db.transaction((): PluginConsentList => {
    const actor = requireTeamProjectCapability(db, credential, projectId, 'read');
    if (actor.workspaceId !== workspaceId || actor.id !== expectedMemberId) throw Error('Team action is not permitted.');
    const plugins = requiredPlugins(db, projectId);
    if (op.action === 'consent' && plugins.some(plugin => plugin.id === op.plugin)) {
      if (op.given) db.prepare(`INSERT INTO team_plugin_consents (project_id, plugin_id, member_id, version, given_at) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(project_id, plugin_id, member_id) DO UPDATE SET version = excluded.version, given_at = excluded.given_at`).run(projectId, op.plugin, actor.id, op.version, now);
      else db.prepare('DELETE FROM team_plugin_consents WHERE project_id = ? AND plugin_id = ? AND member_id = ?').run(projectId, op.plugin, actor.id);
    }
    const leads = actor.role === 'owner' || actor.role === 'admin';
    const people = !leads || !plugins.length ? [] : (db.prepare(`SELECT id, display_name AS name FROM team_members WHERE workspace_id = ? AND revoked_at IS NULL AND role != 'owner'
      ORDER BY display_name, id`).all(workspaceId) as Array<{ id: string; name: string }>).filter(person => teamMemberHasProjectCapability(db, person.id, projectId, 'edit_draft'));
    return { workspaceId, projectId, expectedMemberId, exempt: actor.role === 'owner', plugins: plugins.map(plugin => ({ ...plugin, given: actor.role === 'owner' || consented(db, projectId, plugin, actor.id),
      waiting: people.filter(person => !consented(db, projectId, plugin, person.id)).map(({ name }) => validProfileName(name) ? name : '?') })) };
  }).immediate();
}
