import { codexTokenUsage, USAGE_PAGE_LIMIT, type UsageSession, type UsageSessionPage } from '../shared/usage';
import type { StudioStore } from './store';

type UsageRow = Omit<UsageSession, 'tokens' | 'memory' | 'work' | 'launch'> & {
  provider: string | null; model: string | null; effort: string | null;
  input_tokens: number | null; cached_input_tokens: number | null; output_tokens: number | null;
  sources: number; characters: number | null;
  commands: number | null; file_changes: number; tools: number; subagents: number; cache_write_tokens: number | null; partial: number;
};

/** One row per stored session. Never read a terminal transcript, raw log, note or prompt for usage. */
export function readUsageSessions(store: StudioStore, input: { projectId: string; since: string }): UsageSessionPage {
  if (!input || typeof input.projectId !== 'string' || typeof input.since !== 'string'
    || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(input.since)) throw new Error('Invalid usage request.');
  const sinceMs = Date.parse(input.since);
  if (!Number.isFinite(sinceMs) || sinceMs > Date.now() || Date.now() - sinceMs > 35 * 86_400_000)
    throw new Error('Usage range must be within 35 days.');
  store.project(input.projectId);
  const rows = store.db.prepare(`SELECT s.id, s.card_id AS cardId, c.title AS cardTitle, s.agent_id AS agentId, s.state,
      s.started_at AS startedAt, s.ended_at AS endedAt, s.exit_code AS exitCode,
      COALESCE(u.origin, 'unknown') AS origin, u.workflow_id AS workflowId, u.workflow_name AS workflowName,
      t.input_tokens, t.cached_input_tokens, t.output_tokens,
      w.commands, w.file_changes, w.tools, w.subagents, w.cache_write_tokens, w.partial,
      e.agent_kind AS provider, e.configured_model AS model, e.configured_effort AS effort,
      (SELECT COUNT(*) FROM session_run_memory m WHERE m.session_id = s.id) AS sources,
      (SELECT SUM(m.characters) FROM session_run_memory m WHERE m.session_id = s.id) AS characters
    FROM sessions s JOIN cards c ON c.id = s.card_id AND c.project_id = s.project_id
    LEFT JOIN session_usage_origins u ON u.session_id = s.id
    LEFT JOIN session_codex_usage t ON t.session_id = s.id
    LEFT JOIN session_codex_work w ON w.session_id = s.id
    LEFT JOIN session_run_evidence e ON e.session_id = s.id
    WHERE s.project_id = ? AND s.started_at >= ? ORDER BY s.started_at DESC, s.id DESC LIMIT ?`)
    .all(input.projectId, input.since, USAGE_PAGE_LIMIT + 1) as UsageRow[];
  return {
    truncated: rows.length > USAGE_PAGE_LIMIT,
    sessions: rows.slice(0, USAGE_PAGE_LIMIT).map(({ input_tokens, cached_input_tokens, output_tokens, sources, characters,
      commands, file_changes, tools, subagents, cache_write_tokens, partial, provider, model, effort, ...session }) => {
      const tokens = codexTokenUsage(input_tokens, cached_input_tokens, output_tokens);
      return { ...session, ...(tokens ? { tokens } : {}),
        ...(sources && characters ? { memory: { sources, excerptCharacters: characters } } : {}),
        ...(commands === null ? {} : { work: { commands, fileChanges: file_changes, tools, subagents, cacheWriteTokens: cache_write_tokens, partial: partial === 1 } }),
        ...(provider === null ? {} : { launch: { provider, model, effort } }) };
    }),
  };
}
