import type Database from 'better-sqlite3';
import { codexTokenUsage, type CodexTokenUsage, type RunReceipt, type RunWorkCounts } from '../shared/usage';
import { installLocalTeamUsage } from './local-team-usage';
import type { StudioStore } from './store';

export type CodexObservedKind = 'turn-started' | 'turn-completed' | 'command-started' | 'command-finished' | 'file-change' | 'error';
export type CodexObservedResult = 'completed' | 'failed' | 'unknown';

/** Metadata decoded from one-shot Codex JSONL. It contains no prompt, command, path, output or error text. */
export interface CodexMachineEvent {
  kind: CodexObservedKind;
  result?: CodexObservedResult;
  exitCode?: number | null;
  fileCount?: number | null;
  tokens?: CodexTokenUsage;
  mainUpdate?: { before: string; after: string };
}

/** A bounded batch can lose completed turns. Carry the decoder's one-shot receipt separately
 * in that case. An explicit null marks conflicting measurements, absent means no overflow. */
export interface CodexEventBatch extends Array<CodexMachineEvent> {
  usageAfterTrim?: CodexTokenUsage | null;
  /** Totals of the whole process, not of this batch. Absent when nothing changed. */
  counts?: RunWorkCounts;
  /** The model and the cost that the program named itself. Absent when nothing changed. */
  receipt?: RunReceipt;
}

export const batchIsEmpty = (events: CodexEventBatch) =>
  !events.length && !events.counts && !events.receipt && events.usageAfterTrim === undefined;

const MAX_SAVED_PER_SESSION = 200;
const allowedKinds = new Set<CodexObservedKind>(['turn-started', 'turn-completed', 'command-started', 'command-finished', 'file-change', 'error']);
const allowedResults = new Set<CodexObservedResult>(['completed', 'failed', 'unknown']);

export function installCodexObservedEvents(db: Database.Database): void {
  installLocalTeamUsage(db);
  db.exec(`CREATE TABLE IF NOT EXISTS codex_observed_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK(kind IN ('turn-started','turn-completed','command-started','command-finished','file-change','error')),
    result TEXT CHECK(result IS NULL OR result IN ('completed','failed','unknown')),
    exit_code INTEGER, file_count INTEGER, observed_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_codex_observed_events_session ON codex_observed_events(session_id, id DESC);
  CREATE INDEX IF NOT EXISTS idx_codex_observed_events_time ON codex_observed_events(observed_at DESC, id DESC);
  CREATE TABLE IF NOT EXISTS codex_main_updates (
    event_id INTEGER PRIMARY KEY REFERENCES codex_observed_events(id) ON DELETE CASCADE,
    before_hash TEXT NOT NULL, after_hash TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS session_codex_usage (
    session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
    input_tokens INTEGER, cached_input_tokens INTEGER, output_tokens INTEGER
  );
  CREATE TABLE IF NOT EXISTS session_codex_work (
    session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
    commands INTEGER NOT NULL, file_changes INTEGER NOT NULL, tools INTEGER NOT NULL, subagents INTEGER NOT NULL,
    cache_write_tokens INTEGER, partial INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS session_run_receipt (
    session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
    model TEXT, cost_usd REAL
  );`);
}

/** Keep the latest observed events for this exact stored session; never persist raw JSONL fields. */
export function recordCodexObservedEvents(store: StudioStore, sessionId: string, events: CodexEventBatch): number {
  if (batchIsEmpty(events)) return 0;
  if (!store.db.prepare('SELECT 1 FROM sessions WHERE id = ?').get(sessionId)) throw new Error('Session not found');
  if (events.length > 100) throw new Error('Zu viele Codex-Ereignisse in einem Paket.');
  const insert = store.db.prepare(`INSERT INTO codex_observed_events
    (session_id, kind, result, exit_code, file_count, observed_at) VALUES (?, ?, ?, ?, ?, ?)`);
  const trim = store.db.prepare(`DELETE FROM codex_observed_events WHERE session_id = ? AND id NOT IN
    (SELECT id FROM codex_observed_events WHERE session_id = ? ORDER BY id DESC LIMIT ?)`);
  const saveReceipt = (tokens: CodexTokenUsage | null) => {
    const usage = tokens && codexTokenUsage(tokens.inputTokens, tokens.cachedInputTokens, tokens.outputTokens);
    if (tokens !== null && !usage) return;
    // A one-shot session has one completion. Replays are idempotent and conflicting receipts stay unknown.
    store.db.prepare(`INSERT INTO session_codex_usage
      (session_id, input_tokens, cached_input_tokens, output_tokens) VALUES (?, ?, ?, ?)
      ON CONFLICT(session_id) DO UPDATE SET input_tokens = NULL, cached_input_tokens = NULL, output_tokens = NULL
      WHERE input_tokens IS NOT excluded.input_tokens OR cached_input_tokens IS NOT excluded.cached_input_tokens
        OR output_tokens IS NOT excluded.output_tokens`)
      .run(sessionId, usage?.inputTokens ?? null, usage?.cachedInputTokens ?? null, usage?.outputTokens ?? null);
  };
  return store.db.transaction(() => {
    const observedAt = new Date().toISOString();
    if (events.counts) {
      const { commands, fileChanges, tools, subagents, cacheWriteTokens, partial } = events.counts;
      if ([commands, fileChanges, tools, subagents, cacheWriteTokens ?? 0].some(value => !Number.isSafeInteger(value) || value < 0))
        throw new Error('Ungültige Codex-Zählung.');
      store.db.prepare(`INSERT OR REPLACE INTO session_codex_work
        (session_id, commands, file_changes, tools, subagents, cache_write_tokens, partial) VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .run(sessionId, commands, fileChanges, tools, subagents, cacheWriteTokens, Number(partial));
    }
    if (events.receipt) store.db.prepare('INSERT OR REPLACE INTO session_run_receipt (session_id, model, cost_usd) VALUES (?, ?, ?)')
      .run(sessionId, events.receipt.model, events.receipt.reportedCost);
    if (events.usageAfterTrim !== undefined) saveReceipt(events.usageAfterTrim);
    for (const event of events) {
      if (!allowedKinds.has(event.kind) || event.result !== undefined && !allowedResults.has(event.result))
        throw new Error('Ungültiges Codex-Ereignis.');
      const exitCode = event.exitCode === undefined || event.exitCode === null ? null : event.exitCode;
      const fileCount = event.fileCount === undefined || event.fileCount === null ? null : event.fileCount;
      if (exitCode !== null && (!Number.isInteger(exitCode) || exitCode < -32768 || exitCode > 65535)
        || fileCount !== null && (!Number.isInteger(fileCount) || fileCount < 0 || fileCount > 999))
        throw new Error('Ungültige Codex-Ereignisdaten.');
      const saved = insert.run(sessionId, event.kind, event.result ?? null, exitCode, fileCount, observedAt);
      const update = event.mainUpdate;
      if (event.kind === 'command-finished' && exitCode === 0 && event.result === 'completed' && update &&
        typeof update.before === 'string' && typeof update.after === 'string' && update.before !== update.after &&
        /^[0-9a-f]{7,64}$/.test(update.before) && /^[0-9a-f]{7,64}$/.test(update.after)) {
        store.db.prepare('INSERT INTO codex_main_updates (event_id, before_hash, after_hash) VALUES (?, ?, ?)')
          .run(saved.lastInsertRowid, update.before, update.after);
      }
      if (event.kind === 'turn-completed' && event.tokens) saveReceipt(event.tokens);
    }
    trim.run(sessionId, sessionId, MAX_SAVED_PER_SESSION);
    return events.length;
  })();
}
