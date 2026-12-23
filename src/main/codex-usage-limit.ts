import { open } from 'node:fs/promises';
import { CONTINUE_GRACE, type LimitAsk } from '../shared/usage-limit';
import { codexRecordFile } from './codex-conversation-record';

/** A turn at its limit ends with a few short lines. Everything before them is not read. */
const TAIL = 512 * 1024;
const DAY_MINUTES = 24 * 60;
/** Continuations in a row without a decision of the person. */
const MAX_ROUNDS = 3;

export interface LimitWindow { usedPercent: number; minutes: number | null; resetsAt: string | null }
/** What Codex recorded about the turn that ended at a usage limit. */
export interface CodexUsageLimit { reachedAt: string; reachedType: string | null; windows: LimitWindow[] }

type Json = Record<string, unknown>;
const object = (value: unknown): Json | null => value && typeof value === 'object' && !Array.isArray(value) ? value as Json : null;
const number = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : null;

export async function lastLines(file: string): Promise<string[]> {
  const handle = await open(file, 'r');
  try {
    const { size } = await handle.stat();
    const from = Math.max(0, size - TAIL);
    const part = Buffer.alloc(size - from);
    const { bytesRead } = await handle.read(part, 0, part.length, from);
    const lines = part.subarray(0, bytesRead).toString('utf8').split('\n');
    return from ? lines.slice(1) : lines;
  } finally { await handle.close(); }
}

export function windowsOf(limits: Json): LimitWindow[] {
  return [limits.primary, limits.secondary].flatMap(value => {
    const window = object(value);
    const usedPercent = number(window?.used_percent);
    if (!window || usedPercent === null) return [];
    const reset = number(window.resets_at);
    const date = reset !== null && reset > 0 ? new Date(reset * 1000) : null;
    return [{ usedPercent, minutes: number(window.window_minutes), resetsAt: date && Number.isFinite(date.getTime()) ? date.toISOString() : null }];
  });
}

/**
 * Codex names its limit with a fixed code in the record of the conversation. The text in the terminal changes with the
 * plan and the language and could also come from a model, so it proves nothing. Null: the last turn did not end that way.
 */
export async function codexUsageLimit(run: { conversation: string; since: string }, options: { home?: string } = {}): Promise<CodexUsageLimit | null> {
  const file = await codexRecordFile(run, options);
  if (!file) return null;
  let limits: Json | null = null;
  let reachedAt: string | null = null;
  for (const line of await lastLines(file)) {
    if (!line.startsWith('{') || !line.includes('"event_msg"')) continue;
    let entry: Json | null;
    try { entry = object(JSON.parse(line)); } catch { continue; }
    const payload = entry?.type === 'event_msg' ? object(entry.payload) : null;
    if (!payload) continue;
    if (payload.type === 'task_started') reachedAt = null;
    else if (payload.type === 'token_count') limits = object(payload.rate_limits) ?? limits;
    else if (payload.type === 'task_complete' || payload.type === 'error') {
      const code = payload.type === 'error' ? payload.codex_error_info : object(payload.error)?.codex_error_info;
      if (code === 'usage_limit_exceeded' && typeof entry!.timestamp === 'string' && Number.isFinite(Date.parse(entry!.timestamp)))
        reachedAt = new Date(entry!.timestamp).toISOString();
    }
  }
  if (!reachedAt) return null;
  return { reachedAt, reachedType: typeof limits?.rate_limit_reached_type === 'string' ? limits.rate_limit_reached_type : null,
    windows: limits ? windowsOf(limits) : [] };
}

/** When the conversation may continue by itself, or why a person has to decide. A missing time is never guessed. */
export function limitPlan(limit: CodexUsageLimit, round: number): { resetsAt: string | null; resumeAt: string | null; ask: LimitAsk | null } {
  const reached = Date.parse(limit.reachedAt);
  const ask = (reason: LimitAsk, resetsAt: string | null = null) => ({ resetsAt, resumeAt: null, ask: reason });
  if (limit.reachedType !== null && limit.reachedType !== 'rate_limit_reached') return ask('account');
  const full = limit.windows.filter(window => window.usedPercent >= 100);
  if (!full.length || full.some(window => !window.resetsAt || Date.parse(window.resetsAt) <= reached)) return ask('time');
  const reset = Math.max(...full.map(window => Date.parse(window.resetsAt!)));
  const resetsAt = new Date(reset).toISOString();
  if (full.some(window => (window.minutes ?? (Date.parse(window.resetsAt!) - reached) / 60_000) > DAY_MINUTES)) return ask('weekly', resetsAt);
  if (round > MAX_ROUNDS) return ask('rounds', resetsAt);
  return { resetsAt, resumeAt: new Date(reset + CONTINUE_GRACE).toISOString(), ask: null };
}
