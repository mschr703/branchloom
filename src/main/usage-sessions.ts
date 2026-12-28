import { codexTokenUsage, USAGE_DAYS, USAGE_PAGE_LIMIT, type RunTime, type UsageSession, type UsageSessionPage } from '../shared/usage';
import { readModelCalls } from './model-calls';
import { RUN_SAVE } from './run-saves';
import type { StudioStore } from './store';

type UsageRow = Omit<UsageSession, 'tokens' | 'memory' | 'work' | 'launch' | 'changes' | 'time'> & {
  mode: string | null;
  is_review: number;
  agent_name: string | null; agent_role: UsageSession['role'] | null;
  provider: string | null; model: string | null; effort: string | null;
  reported_model: string | null; cost_usd: number | null;
  input_tokens: number | null; cached_input_tokens: number | null; output_tokens: number | null;
  sources: number; characters: number | null;
  commands: number | null; file_changes: number; tools: number; subagents: number; cache_write_tokens: number | null; partial: number;
  git_base: string | null; git_head: string | null; git_dirty: number; file_count: number; preexisting_changes: number;
  added: number | null; removed: number | null; uncounted: number | null; mixed: number | null; keys_json: string | null;
};

/** A page keeps at most this many file marks, newest runs first. Without its marks a run still has its own file count. */
const MAX_PAGE_KEYS = 50_000;

interface QuestionRow { session_id: string; asked_at: string; answered_at: string | null }

/** Several open questions at once are one wait. An answer after the end cannot make the wait longer than the run. */
function runTime(row: UsageRow, questions: readonly QuestionRow[]): RunTime | undefined {
  const start = Date.parse(row.startedAt);
  const end = row.endedAt ? Date.parse(row.endedAt) : NaN;
  const single = row.mode === 'one-shot';
  if (row.state === 'running' || !(end >= start) || !single && !questions.length) return undefined;
  let waitingMs = 0;
  let covered = start;
  for (const question of questions) {
    const until = Math.min(end, question.answered_at ? Date.parse(question.answered_at) : end);
    waitingMs += Math.max(0, until - Math.max(covered, Date.parse(question.asked_at)));
    covered = Math.max(covered, until);
  }
  return { activeMs: single ? end - start - waitingMs : null, waitingMs, questions: questions.length };
}

/** After a crash the next start closes the run. Only an orderly exit knows when the run really ended. */
const KNOWN_END = `CASE WHEN s.interrupted_at IS NULL OR instr(substr(s.output, -200), '[Branchloom closed while this session was running') > 0
  THEN s.ended_at END`;

/** One row per stored session. Never read a terminal transcript, raw log, note or prompt for usage. */
export function readUsageSessions(store: StudioStore, input: { projectId: string; since: string }): UsageSessionPage {
  if (!input || typeof input.projectId !== 'string' || typeof input.since !== 'string'
    || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(input.since)) throw new Error('Invalid usage request.');
  const sinceMs = Date.parse(input.since);
  if (!Number.isFinite(sinceMs) || sinceMs > Date.now() || Date.now() - sinceMs > USAGE_DAYS * 86_400_000)
    throw new Error('Usage range must be within 170 days.');
  store.project(input.projectId);
  const rows = store.db.prepare(`SELECT s.id, EXISTS(SELECT 1 FROM queue_review_launches q WHERE q.session_id = s.id) AS is_review, s.card_id AS cardId, c.title AS cardTitle, s.agent_id AS agentId, s.state,
      s.started_at AS startedAt, ${KNOWN_END} AS endedAt, s.exit_code AS exitCode,
      COALESCE(u.origin, 'unknown') AS origin, u.workflow_id AS workflowId, u.workflow_name AS workflowName,
      u.agent_name, u.agent_role,
      r.model AS reported_model, r.cost_usd,
      t.input_tokens, t.cached_input_tokens, t.output_tokens,
      w.commands, w.file_changes, w.tools, w.subagents, w.cache_write_tokens, w.partial,
      e.mode, e.agent_kind AS provider, e.configured_model AS model, e.configured_effort AS effort,
      e.git_head AS git_base, COALESCE(${RUN_SAVE}, g.git_head) AS git_head, g.git_dirty AND ${RUN_SAVE} IS NULL AS git_dirty, g.file_count, g.preexisting_changes, l.added, l.removed, l.uncounted, l.mixed, l.keys_json,
      (SELECT COUNT(*) FROM session_run_memory m WHERE m.session_id = s.id) AS sources,
      (SELECT SUM(m.characters) FROM session_run_memory m WHERE m.session_id = s.id) AS characters
    FROM sessions s JOIN cards c ON c.id = s.card_id AND c.project_id = s.project_id
    LEFT JOIN session_usage_origins u ON u.session_id = s.id
    LEFT JOIN session_codex_usage t ON t.session_id = s.id
    LEFT JOIN session_codex_work w ON w.session_id = s.id
    LEFT JOIN session_run_receipt r ON r.session_id = s.id
    LEFT JOIN session_run_evidence e ON e.session_id = s.id
    LEFT JOIN session_run_git_result g ON g.session_id = s.id
    LEFT JOIN session_run_git_lines l ON l.session_id = s.id
    WHERE s.project_id = ? AND s.started_at >= ? ORDER BY s.started_at DESC, s.id DESC LIMIT ?`)
    .all(input.projectId, input.since, USAGE_PAGE_LIMIT + 1) as UsageRow[];
  const questions = new Map<string, QuestionRow[]>();
  for (const question of store.db.prepare(`SELECT q.session_id, q.asked_at, a.created_at AS answered_at FROM agent_questions q
    JOIN sessions s ON s.id = q.session_id LEFT JOIN agent_question_answers a ON a.id = q.answer_id
    WHERE s.project_id = ? AND s.started_at >= ? ORDER BY q.asked_at`).all(input.projectId, input.since) as QuestionRow[])
    questions.set(question.session_id, [...questions.get(question.session_id) ?? [], question]);
  let keysLeft = MAX_PAGE_KEYS;
  const fileKeys = (json: string | null): string[] => {
    const keys = json ? JSON.parse(json) as string[] : [];
    if (keys.length > keysLeft) return [];
    keysLeft -= keys.length;
    return keys;
  };
  return {
    truncated: rows.length > USAGE_PAGE_LIMIT,
    calls: readModelCalls(store.db, input.projectId, input.since),
    sessions: rows.slice(0, USAGE_PAGE_LIMIT).map(row => {
      const { mode: _mode, is_review, agent_name, agent_role, input_tokens, cached_input_tokens, output_tokens, sources, characters,
      commands, file_changes, tools, subagents, cache_write_tokens, partial, provider, model, effort, reported_model, cost_usd,
      git_base, git_head, git_dirty, file_count, preexisting_changes, added, removed, uncounted, mixed, keys_json, ...session } = row;
      const tokens = codexTokenUsage(input_tokens, cached_input_tokens, output_tokens);
      const time = runTime(row, questions.get(session.id) ?? []);
      return { ...session, ...(is_review && { review: true as const }), ...(agent_name && { agentName: agent_name }), ...(agent_role && { role: agent_role }), ...(tokens ? { tokens } : {}),
        ...(sources && characters ? { memory: { sources, excerptCharacters: characters } } : {}),
        ...(commands === null ? {} : { work: { commands, fileChanges: file_changes, tools, subagents, cacheWriteTokens: cache_write_tokens, partial: partial === 1 } }),
        ...(provider === null ? {} : { launch: { provider, model: reported_model ?? model, effort } }), ...(cost_usd === null ? {} : { reportedCost: cost_usd }), ...(time ? { time } : {}),
        ...(git_base && git_head ? { changes: { base: git_base, head: git_head, open: git_dirty === 1, files: file_count, added, removed,
          uncounted: uncounted ?? 0, mixed: preexisting_changes === 1 || mixed === 1, keys: fileKeys(keys_json) } } : {}) };
    }),
  };
}
