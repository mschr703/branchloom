import { AsyncLocalStorage } from 'node:async_hooks';
import type Database from 'better-sqlite3';
import type { AgentPreset } from '../shared/types';
import { codexTokenUsage, USAGE_DAYS, type CodexTokenUsage, type ModelCall, type ModelCallPurpose } from '../shared/usage';

const MAX_CALLS = 5_000;

/** What a person asked for, named by the request that leads to the call. Anything new stays visible as "other". */
const purposes: Record<string, ModelCallPurpose> = {
  discussProject: 'manager', startDeviceManager: 'manager', deviceManagerFollowup: 'manager', cloudPrivateChat: 'manager',
  requestTeamManagerReply: 'manager', teamManagerBrief: 'manager', teamManagerCoordination: 'manager', answerTeamManagerQuestion: 'manager', managerWatch: 'manager',
  proposeWorkflow: 'planning', proposeReviewedWorkflow: 'planning', reviseReviewedPlan: 'planning', suggestWorkflowPlan: 'planning',
  projectPlanning: 'planning', discussTaskDraft: 'planning', proposeCriteria: 'planning', cardQuestions: 'planning', feedbackRound: 'planning',
  brainstormIdeas: 'ideas', discussIdea: 'ideas', discussIdeaSelection: 'ideas',
  discussWhiteboardSelection: 'whiteboard', discussTeamWhiteboardSelection: 'whiteboard', discussWhiteboardLevel: 'whiteboard', discussTeamWhiteboardLevel: 'whiteboard',
  discussDesign: 'design', discussTeamDesign: 'design', projectStyle: 'design', creations: 'design', proposeCardWireframe: 'design',
  runExplanation: 'results',
  projectCheck: 'review', boardReviews: 'review', startCardSpecialists: 'review', managerReviewTask: 'review', startVisualCheck: 'review', designCheck: 'review', teamCardCheck: 'review',
};

interface Scope { db: Database.Database; projectId: string; purpose: ModelCallPurpose; cardId?: string }
const scope = new AsyncLocalStorage<Scope | null>();

/** Only this small projection follows an invocation. No arguments, prompt, credentials or command path. */
export type CallProfile = Pick<AgentPreset, 'kind' | 'model'> & Partial<Pick<AgentPreset, 'id' | 'name' | 'role'>>;
export function callProfile({ id, name, kind, role, model }: CallProfile, selected?: string | null): CallProfile {
  return { id, name, kind, role, model: selected ?? model };
}

export function installModelCalls(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS model_calls (
    id INTEGER PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    purpose TEXT NOT NULL, started_at TEXT NOT NULL, duration_ms INTEGER NOT NULL, completed INTEGER NOT NULL,
    input_tokens INTEGER, cached_input_tokens INTEGER, output_tokens INTEGER
  );
  CREATE INDEX IF NOT EXISTS model_calls_recent ON model_calls(project_id, started_at)`);
  const columns = db.pragma('table_info(model_calls)') as Array<{ name: string }>;
  for (const column of ['agent_id', 'agent_name', 'agent_role', 'provider', 'model', 'card_id']) {
    if (!columns.some(field => field.name === column)) db.exec(`ALTER TABLE model_calls ADD COLUMN ${column} TEXT`);
  }
}

/** Every model call inside of run belongs to this request, also after waiting. The request itself is never stored. */
export function withModelCalls<T>(db: Database.Database, request: string, input: unknown, run: () => T): T {
  const value = input as { projectId?: unknown; cardId?: unknown; focus?: { cardId?: unknown }; run?: { cardId?: unknown } } | null;
  const projectId = typeof input === 'string' ? input : value?.projectId;
  const card = value?.cardId ?? (request === 'startDeviceManager' ? value?.focus?.cardId : request === 'discussProject' ? value?.run?.cardId : undefined);
  return scope.run(typeof projectId === 'string' ? { db, projectId, purpose: purposes[request] ?? 'other',
    cardId: typeof card === 'string' ? card : undefined } : null, run);
}

/** Change only the scope of the delegated call. Its parent will have its own single receipt. */
export function withSpecialistCall<T>(role: 'design' | 'disclosure', cardId: string | undefined, run: () => T): T {
  const owner = scope.getStore();
  return owner ? scope.run({ ...owner, purpose: role === 'design' ? 'design' : 'review', cardId }, run) : run();
}

let answering = 0;
/** Whether an agent is answering anywhere in the app right now, also without a project. */
export const modelCalls = { get busy() { return answering > 0; } };

/** Only once the process has started, because a call without an end holds back every update. The receipt is optional and never fails the call itself. */
export function beginModelCall(agent?: CallProfile, topicCardId?: string | null): { end: (completed: boolean, tokens: CodexTokenUsage | null) => void } {
  const owner = scope.getStore();
  const profile = agent && callProfile(agent);
  const card = topicCardId === undefined ? owner?.cardId : topicCardId;
  let cardId: string | null = null;
  if (owner && card) {
    try {
      if (owner.db.prepare('SELECT 1 FROM cards WHERE id = ? AND project_id = ?').get(card, owner.projectId)) cardId = card;
    } catch { /* No verified local card. */ }
  }
  const startedAt = new Date().toISOString();
  const start = performance.now();
  let open = true;
  answering++;
  return { end: (completed, tokens) => {
    if (!open) return;
    open = false;
    answering--;
    if (!owner) return;
    try {
      const { db, projectId, purpose } = owner;
      db.prepare('DELETE FROM model_calls WHERE started_at < ?').run(new Date(Date.now() - USAGE_DAYS * 86_400_000).toISOString());
      db.prepare(`INSERT INTO model_calls (project_id, purpose, started_at, duration_ms, completed, input_tokens, cached_input_tokens, output_tokens,
          agent_id, agent_name, agent_role, provider, model, card_id)
        SELECT id, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? FROM projects WHERE id = ?`).run(purpose, startedAt, Math.round(performance.now() - start), Number(completed),
        tokens?.inputTokens ?? null, tokens?.cachedInputTokens ?? null, tokens?.outputTokens ?? null,
        profile?.id ?? null, profile?.name ?? null, profile?.role ?? null, profile?.kind ?? null, profile?.model || null, cardId, projectId);
    } catch { /* The answer matters more than its receipt. */ }
  } };
}

export function readModelCalls(db: Database.Database, projectId: string, since: string): ModelCall[] {
  const rows = db.prepare(`SELECT purpose, started_at AS startedAt, duration_ms AS durationMs, completed, input_tokens, cached_input_tokens, output_tokens,
      agent_id AS agentId, agent_name AS agentName, agent_role AS role, provider, model, card_id AS cardId
    FROM model_calls WHERE project_id = ? AND started_at >= ? ORDER BY started_at DESC, id DESC LIMIT ?`).all(projectId, since, MAX_CALLS) as Array<
      Omit<ModelCall, 'completed' | 'tokens'> & { completed: number; input_tokens: number | null; cached_input_tokens: number | null; output_tokens: number | null }>;
  return rows.map(({ completed, input_tokens, cached_input_tokens, output_tokens, agentId, agentName, role, provider, model, cardId, ...call }) => {
    const tokens = codexTokenUsage(input_tokens, cached_input_tokens, output_tokens);
    return { ...call, completed: completed === 1, ...(tokens ? { tokens } : {}),
      ...(agentId && { agentId }), ...(agentName && { agentName }), ...(role && { role }),
      ...(provider && { provider }), ...(model && { model }), ...(cardId && { cardId }) };
  });
}
