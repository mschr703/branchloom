import type Database from 'better-sqlite3';
import type { ProviderUsage } from '../shared/team-providers';
import { codexRecordFile, recordedCodexConversation } from './codex-conversation-record';
import { lastLines, windowsOf, type LimitWindow } from './codex-usage-limit';

export interface CodexUsageLevel { measuredAt: string; windows: LimitWindow[] }

/** Running runs first, then the ones that ended last. The limit belongs to the account, so one new reading is enough. */
const LATEST = 5;

/** Codex notes how much of each window is used after every answer. Only the end of its record is read, and no text of it. */
export async function codexUsageLevel(run: { conversation: string; since: string }, options: { home?: string } = {}): Promise<CodexUsageLevel | null> {
  const file = await codexRecordFile(run, options);
  let level: CodexUsageLevel | null = null;
  for (const line of file ? await lastLines(file) : []) {
    if (!line.startsWith('{') || !line.includes('"token_count"')) continue;
    let entry: { type?: unknown; timestamp?: unknown; payload?: { type?: unknown; rate_limits?: Record<string, unknown> | null } | null };
    try { entry = JSON.parse(line); } catch { continue; }
    const limits = entry.type === 'event_msg' && entry.payload?.type === 'token_count' ? entry.payload.rate_limits : null;
    // A single model can have a limit of its own. Shown as the rest of the provider it would mislead.
    if (!limits || typeof limits !== 'object' || (limits.limit_id ?? 'codex') !== 'codex') continue;
    const time = typeof entry.timestamp === 'string' ? Date.parse(entry.timestamp) : NaN;
    const windows = windowsOf(limits);
    if (Number.isFinite(time) && windows.length && windows.every(w => w.usedPercent >= 0) &&
        (!level || time >= Date.parse(level.measuredAt))) level = { measuredAt: new Date(time).toISOString(), windows };
  }
  return level;
}

/** What may leave this device after a consent. A window that was reset, or never says when it will be, is no longer known. */
export function leftOver(level: CodexUsageLevel | null, now: number): ProviderUsage | null {
  const windows = level?.windows.flatMap(({ usedPercent, minutes, resetsAt }) => resetsAt && Date.parse(resetsAt) > now
    ? [{ leftPercent: Math.min(100, Math.max(0, Math.floor(100 - usedPercent))), minutes, resetsAt }] : []) ?? [];
  return level && windows.length ? { measuredAt: level.measuredAt, windows } : null;
}

/** The newest reading of the runs of this app. A one-time run leaves no record. */
export function ownCodexUsage(db: Database.Database): () => Promise<ProviderUsage | null> {
  // The record of an ended run stays as it is, so it is searched and read only once.
  let ended = new Map<string, CodexUsageLevel | null>();
  return async () => {
    const runs = db.prepare(`SELECT s.id, s.codex_thread_id AS known, s.started_at AS startedAt, s.ended_at AS endedAt, p.cwd FROM sessions s
      JOIN agents a ON a.id = s.agent_id JOIN session_processes p ON p.session_id = s.id
      LEFT JOIN session_run_evidence e ON e.session_id = s.id
      WHERE COALESCE(e.agent_kind, a.kind) = 'codex' AND (s.codex_ephemeral = 0 OR s.codex_thread_id IS NOT NULL) ORDER BY s.ended_at IS NOT NULL, coalesce(s.ended_at, s.started_at) DESC LIMIT ${LATEST}`)
      .all() as Array<{ id: string; known: string | null; startedAt: string; endedAt: string | null; cwd: string }>;
    const kept: typeof ended = new Map();
    let newest: CodexUsageLevel | null = null;
    for (const { id, known, startedAt, endedAt, cwd } of runs) {
      let level = ended.get(id);
      if (level === undefined) {
        const conversation = await recordedCodexConversation({ cwd, startedAt, until: endedAt ?? new Date().toISOString(), known });
        level = conversation ? await codexUsageLevel({ conversation, since: startedAt }) : null;
      }
      if (endedAt) kept.set(id, level);
      if (level && !(newest && newest.measuredAt >= level.measuredAt)) newest = level;
    }
    ended = kept;
    return leftOver(newest, Date.now());
  };
}
