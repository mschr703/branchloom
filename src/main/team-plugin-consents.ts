import type Database from 'better-sqlite3';
import { pluginConsentMissing, validTeamExtensionItem } from '../shared/team-extensions';

export function installPluginConsents(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS team_plugin_consents (
    project_id TEXT NOT NULL REFERENCES team_projects(project_id) ON DELETE CASCADE,
    plugin_id TEXT NOT NULL, member_id TEXT NOT NULL REFERENCES team_members(id) ON DELETE CASCADE,
    version TEXT NOT NULL, given_at INTEGER NOT NULL, PRIMARY KEY (project_id, plugin_id, member_id)
  )`);
}

export type RequiredPlugin = { id: string; version: string };
export const requiredPlugins = (db: Database.Database, projectId: string): RequiredPlugin[] => (db.prepare(`SELECT content_json FROM team_project_extensions
  WHERE project_id = ? AND kind = 'plugin' ORDER BY item_key`).pluck().all(projectId) as string[]).flatMap(text => {
  const item: unknown = JSON.parse(text);
  return validTeamExtensionItem(item) && item.kind === 'plugin' && item.required ? [{ id: item.id, version: item.version }] : [];
});
export const consented = (db: Database.Database, projectId: string, plugin: RequiredPlugin, memberId: string) => db.prepare(`SELECT 1 FROM team_plugin_consents
  WHERE project_id = ? AND plugin_id = ? AND member_id = ? AND version = ?`).get(projectId, plugin.id, memberId, plugin.version) !== undefined;

/** The owner decides what is required and is never held up by it. Everybody else starts no agents before they agreed. */
export function requirePluginConsent(db: Database.Database, projectId: string, member: { id: string; role: string }): void {
  if (member.role !== 'owner' && requiredPlugins(db, projectId).some(plugin => !consented(db, projectId, plugin, member.id))) throw Error(pluginConsentMissing);
}
