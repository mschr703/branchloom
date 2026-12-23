import type Database from 'better-sqlite3';
import { BROWSER_STEP_RIGHTS, NO_BROWSER_RIGHTS, type AgentBrowserPolicy, type AgentBrowserRights } from '../shared/agent-browser';
import type { StudioStore } from './store';

export function checkedAgentBrowserOrigin(value: string): string {
  if (typeof value !== 'string' || value.length > 160 || /[\s\u0000-\u001f]/u.test(value)) throw new Error('Enter a local development origin.');
  let url: URL;
  try { url = new URL(value); } catch { throw new Error('Enter a valid local development origin.'); }
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port || url.pathname !== '/' || url.search || url.hash || url.username || url.password) {
    throw new Error('Only an exact http://127.0.0.1:port origin is supported.');
  }
  return url.origin;
}

export function checkedAgentBrowserPath(value: string): string {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//') || value.length > 300 || /[\s\u0000-\u001f?#]/u.test(value)) {
    throw new Error('Use a local path beginning with /, without a query or fragment.');
  }
  return value;
}

const MAX_TARGETS = 8;

/** An address the page may load from besides its own. Exact and without a pattern, and unencrypted only on this device. */
export function checkedAgentBrowserTarget(value: string): string {
  if (typeof value !== 'string' || value.length > 160 || /[\s\u0000-\u001f*]/u.test(value)) throw new Error('Enter an exact address such as https://fonts.example.');
  let url: URL;
  try { url = new URL(value); } catch { throw new Error('Enter an exact address such as https://fonts.example.'); }
  if (url.protocol === 'http:') return checkedAgentBrowserOrigin(value);
  if (url.protocol !== 'https:' || !url.hostname || url.pathname !== '/' || url.search || url.hash || url.username || url.password) throw new Error('Only an exact https address or a local port is supported.');
  return url.origin;
}

function checkedRights(value: AgentBrowserRights | undefined, origin: string): AgentBrowserRights {
  if (value === undefined) return { ...NO_BROWSER_RIGHTS, targets: [] };
  if (!value || typeof value !== 'object' || !Array.isArray(value.targets) || value.targets.length > MAX_TARGETS || Object.keys(value).length !== BROWSER_STEP_RIGHTS.length + 1
    || BROWSER_STEP_RIGHTS.some(right => typeof value[right] !== 'boolean')) throw new Error('Agent browser rights are invalid.');
  const { navigate, reload, click, type } = value;
  return { navigate, reload, click, type, targets: [...new Set(value.targets.map(checkedAgentBrowserTarget))].filter(target => target !== origin) };
}

export function installAgentBrowserPolicy(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS agent_browser_policy (
    project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
    enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
    origin TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS agent_browser_rights (
    project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
    origin TEXT NOT NULL,
    rights TEXT NOT NULL
  );`);
}

/** Rights count only for the address they were given for. */
function savedRights(store: StudioStore, projectId: string, origin: string): AgentBrowserRights {
  const row = store.db.prepare('SELECT rights FROM agent_browser_rights WHERE project_id = ? AND origin = ?').get(projectId, origin) as { rights: string } | undefined;
  try { return checkedRights(row && JSON.parse(row.rights) as AgentBrowserRights, origin); } catch { return checkedRights(undefined, origin); }
}

export function agentBrowserPolicy(store: StudioStore, projectId: string): AgentBrowserPolicy {
  store.project(projectId);
  const row = store.db.prepare('SELECT enabled, origin FROM agent_browser_policy WHERE project_id = ?').get(projectId) as { enabled: number; origin: string } | undefined;
  const enabled = row?.enabled === 1, origin = row?.origin ?? '';
  return { projectId, enabled, origin, rights: enabled ? savedRights(store, projectId, origin) : checkedRights(undefined, origin) };
}

export function setAgentBrowserPolicy(store: StudioStore, input: AgentBrowserPolicy): AgentBrowserPolicy {
  if (!input || typeof input.enabled !== 'boolean' || typeof input.origin !== 'string') throw new Error('Agent browser policy is invalid.');
  store.project(input.projectId);
  const origin = input.origin.trim() ? checkedAgentBrowserOrigin(input.origin.trim()) : '';
  if (input.enabled && !origin) throw new Error('Set a local development origin before enabling agent inspection.');
  const rights = checkedRights(input.rights, origin);
  store.db.transaction(() => {
    store.db.prepare('INSERT INTO agent_browser_policy (project_id, enabled, origin) VALUES (?, ?, ?) ON CONFLICT(project_id) DO UPDATE SET enabled = excluded.enabled, origin = excluded.origin')
      .run(input.projectId, input.enabled ? 1 : 0, origin);
    store.db.prepare('DELETE FROM agent_browser_rights WHERE project_id = ?').run(input.projectId);
    if (input.enabled) store.db.prepare('INSERT INTO agent_browser_rights (project_id, origin, rights) VALUES (?, ?, ?)').run(input.projectId, origin, JSON.stringify(rights));
  })();
  return agentBrowserPolicy(store, input.projectId);
}
