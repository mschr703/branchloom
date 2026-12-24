import type Database from 'better-sqlite3';
import type { AgentUse } from '../shared/agent-removal';
import type { StudioStore } from './store';

/** Finished runs keep naming their agent. A removed profile therefore stays readable and can be brought back. */
export function installAgentRemoval(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS agent_profile_removals (
    agent_id TEXT PRIMARY KEY REFERENCES agents(id) ON DELETE CASCADE,
    was_enabled INTEGER NOT NULL CHECK (was_enabled IN (0, 1)), removed_at TEXT NOT NULL
  );`);
}

export const isRemovedAgent = (db: Database.Database, id: string): boolean =>
  Boolean(db.prepare('SELECT 1 FROM agent_profile_removals WHERE agent_id = ?').get(id));

/** Work that would start or go on with this profile. Finished runs and workflows do not count. */
export function agentUses(db: Database.Database, id: string): AgentUse[] {
  return db.prepare(`
    SELECT 'run' AS kind, p.name AS project, c.title AS name FROM sessions s JOIN projects p ON p.id = s.project_id JOIN cards c ON c.id = s.card_id
      WHERE s.agent_id = @id AND s.state = 'running'
    UNION ALL SELECT 'column', p.name, c.name FROM columns c JOIN projects p ON p.id = c.project_id WHERE c.agent_id = @id
    UNION ALL SELECT 'workflow', p.name, w.name FROM workflows w JOIN projects p ON p.id = w.project_id
      WHERE w.state NOT IN ('done', 'cancelled') AND EXISTS (SELECT 1 FROM json_each(w.steps_json) step WHERE json_extract(step.value, '$.agentId') = @id)
    LIMIT 50`).all({ id }) as AgentUse[];
}

/** Changes nothing while the profile is still in use. The caller shows where. */
export function removeAgent(store: StudioStore, id: string): { removed: boolean; uses: AgentUse[] } {
  const { db } = store;
  return db.transaction(() => {
    const agent = store.agent(id);
    if (isRemovedAgent(db, id)) return { removed: true, uses: [] };
    const uses = agentUses(db, id);
    if (uses.length) return { removed: false, uses };
    db.prepare('INSERT INTO agent_profile_removals (agent_id, was_enabled, removed_at) VALUES (?, ?, ?)')
      .run(id, Number(agent.enabled), new Date().toISOString());
    db.prepare('UPDATE agents SET enabled = 0 WHERE id = ?').run(id);
    return { removed: true, uses: [] };
  }).immediate();
}

export function restoreAgent(store: StudioStore, id: string) {
  const { db } = store;
  return db.transaction(() => {
    const row = db.prepare('SELECT was_enabled FROM agent_profile_removals WHERE agent_id = ?').get(id) as { was_enabled: number } | undefined;
    if (row) {
      db.prepare('UPDATE agents SET enabled = ? WHERE id = ?').run(row.was_enabled, id);
      db.prepare('DELETE FROM agent_profile_removals WHERE agent_id = ?').run(id);
    }
    return store.agent(id);
  }).immediate();
}
