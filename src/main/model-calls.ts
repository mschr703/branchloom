import { AsyncLocalStorage } from 'node:async_hooks';
import type Database from 'better-sqlite3';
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
  boardReviews: 'review', startCardSpecialists: 'review', managerReviewTask: 'review', startVisualCheck: 'review', designCheck: 'review', teamCardCheck: 'review',
};

interface Scope { db: Database.Database; projectId: string; purpose: ModelCallPurpose }
const scope = new AsyncLocalStorage<Scope | null>();

export function installModelCalls(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS model_calls (
    id INTEGER PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    purpose TEXT NOT NULL, started_at TEXT NOT NULL, duration_ms INTEGER NOT NULL, completed INTEGER NOT NULL,
    input_tokens INTEGER, cached_input_tokens INTEGER, output_tokens INTEGER
  );
  CREATE INDEX IF NOT EXISTS model_calls_recent ON model_calls(project_id, started_at)`);
}

/** Every model call inside of run belongs to this request, also after waiting. The request itself is never stored. */
export function withModelCalls<T>(db: Database.Database, request: string, input: unknown, run: () => T): T {
  const projectId = typeof input === 'string' ? input : (input as { projectId?: unknown } | null | undefined)?.projectId;
  return scope.run(typeof projectId === 'string' ? { db, projectId, purpose: purposes[request] ?? 'other' } : null, run);
}

/** Call when the process starts. Counting is optional and never fails the call itself. */
export function beginModelCall(): { end: (completed: boolean, tokens: CodexTokenUsage | null) => void } {
  const owner = scope.getStore();
  const startedAt = new Date().toISOString();
  const start = performance.now();
  let open = Boolean(owner);
  return { end: (completed, tokens) => {
    if (!open || !owner) return;
    open = false;
    try {
      const { db, projectId, purpose } = owner;
      db.prepare('DELETE FROM model_calls WHERE started_at < ?').run(new Date(Date.now() - USAGE_DAYS * 86_400_000).toISOString());
      db.prepare(`INSERT INTO model_calls (project_id, purpose, started_at, duration_ms, completed, input_tokens, cached_input_tokens, output_tokens)
        SELECT id, ?, ?, ?, ?, ?, ?, ? FROM projects WHERE id = ?`).run(purpose, startedAt, Math.round(performance.now() - start), Number(completed),
        tokens?.inputTokens ?? null, tokens?.cachedInputTokens ?? null, tokens?.outputTokens ?? null, projectId);
    } catch { /* The answer matters more than its receipt. */ }
  } };
}

export function readModelCalls(db: Database.Database, projectId: string, since: string): ModelCall[] {
  const rows = db.prepare(`SELECT purpose, started_at AS startedAt, duration_ms AS durationMs, completed, input_tokens, cached_input_tokens, output_tokens
    FROM model_calls WHERE project_id = ? AND started_at >= ? ORDER BY started_at DESC, id DESC LIMIT ?`).all(projectId, since, MAX_CALLS) as Array<
      Omit<ModelCall, 'completed' | 'tokens'> & { completed: number; input_tokens: number | null; cached_input_tokens: number | null; output_tokens: number | null }>;
  return rows.map(({ completed, input_tokens, cached_input_tokens, output_tokens, ...call }) => {
    const tokens = codexTokenUsage(input_tokens, cached_input_tokens, output_tokens);
    return { ...call, completed: completed === 1, ...(tokens ? { tokens } : {}) };
  });
}
