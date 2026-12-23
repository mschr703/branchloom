import type Database from 'better-sqlite3';
import type { AgentBrowserLivePage, AgentBrowserRights, AgentBrowserStep, AgentBrowserStepRecord } from '../shared/agent-browser';
import { checkedAgentBrowserPath } from './agent-browser-policy';
import type { StudioStore } from './store';

export const MAX_STEPS_PER_SESSION = 60;
export const MAX_STEP_BYTES = 8 * 1024;
const MAX_RECORDS = 500;

export interface LiveRun { sessionId: string; origin: string; rights: AgentBrowserRights; foreign: (port: number) => boolean }
export interface LiveBrowser {
  /** `name` is what the agent touched, as the page calls it. */
  run(run: LiveRun, step: AgentBrowserStep, allowed: () => boolean): Promise<{ page: AgentBrowserLivePage; name: string }>;
  /** Without an id every page closes. */
  close(sessionId?: string): void;
}
type Scope = Pick<LiveRun, 'origin' | 'rights' | 'foreign'>;

function place(address: string): { origin: string; device: boolean; port: number } | null {
  let url: URL;
  try { url = new URL(address.replace(/^ws/u, 'http')); } catch { return null; }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  return { origin: url.origin, device: url.protocol === 'http:' && url.hostname === '127.0.0.1', port: Number(url.port) };
}

function reachable({ origin, rights, foreign }: Scope, address: string): ReturnType<typeof place> {
  const target = place(address);
  return target && (target.origin === origin || rights.targets.includes(target.origin)) && !(target.device && foreign(target.port)) ? target : null;
}

/** Sending data needs a right to act, and it never leaves this device. */
export function pageMayAsk(scope: Scope, address: string, method: string): boolean {
  const target = reachable(scope, address);
  return target !== null && (method === 'GET' || method === 'HEAD' || target.device && (scope.rights.click || scope.rights.type));
}

/** Links, forms and scripts of the page may not do what the agent itself may not do. */
export function pageMayGo(scope: Scope, from: string, to: string): boolean {
  return reachable(scope, to) !== null && (scope.rights.navigate || from.split('#')[0] === to.split('#')[0]);
}

export function checkedAgentBrowserStep(value: unknown): AgentBrowserStep {
  const wrong = () => new Error('Unknown browser step.');
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw wrong();
  const step = value as Record<string, unknown>, keys = Object.keys(step).sort().join();
  if ((step.action === 'open' || step.action === 'navigate') && keys === 'action,path') return { action: step.action, path: checkedAgentBrowserPath(step.path as string) };
  if (step.action === 'reload' && keys === 'action') return { action: 'reload' };
  const { state, element, text } = step;
  if (typeof state !== 'string' || !/^[a-z0-9]{12}$/u.test(state) || !Number.isInteger(element) || (element as number) < 0) throw wrong();
  if (step.action === 'click' && keys === 'action,element,state') return { action: 'click', state, element: element as number };
  if (step.action === 'type' && keys === 'action,element,state,text' && typeof text === 'string' && text.length <= 1000 && !/[\u0000-\u0008\u000b-\u001f]/u.test(text)) return { action: 'type', state, element: element as number, text };
  throw wrong();
}

export const stepAllowed = (rights: AgentBrowserRights, { action }: AgentBrowserStep): boolean => action === 'open' || rights[action];

export function installAgentBrowserSteps(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS agent_browser_steps (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    at TEXT NOT NULL, action TEXT NOT NULL, path TEXT NOT NULL, name TEXT NOT NULL, typed INTEGER,
    outcome TEXT NOT NULL CHECK (outcome IN ('done', 'held', 'refused', 'failed'))
  );
  CREATE INDEX IF NOT EXISTS idx_agent_browser_steps_session ON agent_browser_steps(session_id, id);`);
}

/** Keeps what was touched and how long the text was, never the text or the query of an address. */
export function recordAgentBrowserStep(store: StudioStore, sessionId: string, step: AgentBrowserStep, outcome: AgentBrowserStepRecord['outcome'], done?: { page: AgentBrowserLivePage; name: string }): void {
  const path = done ? new URL(done.page.url).pathname.slice(0, 300) : 'path' in step ? step.path : '';
  store.db.prepare('INSERT INTO agent_browser_steps (session_id, at, action, path, name, typed, outcome) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(sessionId, new Date().toISOString(), step.action, path, done?.name.slice(0, 80) ?? '', step.action === 'type' ? step.text.length : null, outcome);
  store.db.prepare('DELETE FROM agent_browser_steps WHERE id <= (SELECT MAX(id) FROM agent_browser_steps) - ?').run(MAX_RECORDS);
}

/** The steps of the newest run of a card, oldest first. */
export function agentBrowserSteps(store: StudioStore, cardId: string): AgentBrowserStepRecord[] {
  store.card(cardId);
  return store.db.prepare(`SELECT id, session_id AS sessionId, at, action, path, name, typed, outcome FROM agent_browser_steps
    WHERE session_id = (SELECT s.id FROM sessions s WHERE s.card_id = ? ORDER BY s.started_at DESC, s.rowid DESC LIMIT 1) ORDER BY id`).all(cardId) as AgentBrowserStepRecord[];
}

/** Names only what is on. The agent learns the rest as not allowed, so it asks instead of trying. */
export function stepInstructions(rights: AgentBrowserRights): string {
  const lines = { navigate: '{"action":"navigate","path":"/account"} goes to another page and keeps what happened so far', reload: '{"action":"reload"} loads the open page again',
    click: '{"action":"click","state":"<state>","element":3} clicks one element', type: '{"action":"type","state":"<state>","element":4,"text":"..."} replaces the content of a field or chooses an option' };
  const names = Object.keys(lines) as (keyof typeof lines)[], on = names.filter(name => rights[name]), off = names.filter(name => !rights[name]);
  if (!on.length) return '';
  return `\nThe user also allowed steps on one page that stays open during this run. POST one JSON object to $BRANCHLOOM_AGENT_BROWSER_URL/step with the same Authorization header:
- {"action":"open","path":"/"} starts over with an empty page
${on.map(name => `- ${lines[name]}`).join('\n')}
Every answer has title, text, "state" and numbered "elements". Use the newest state and its numbers. At most ${MAX_STEPS_PER_SESSION} steps, one at a time.${off.length ? ` Not allowed: ${off.join(', ')}.` : ''} Scripts are never accepted. Password and file fields stay with the user.${rights.targets.length ? ` The page may also load from ${rights.targets.join(', ')}.` : ''} "blocked" says what the page wanted and was not allowed.`;
}
