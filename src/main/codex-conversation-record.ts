import { open, readdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

const FILE = /^rollout-.+-([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.jsonl$/i;
/** The first line carries the base instructions of the CLI as well. Longer lines are not read. */
const MAX_FIRST_LINE = 1024 * 1024;
const CLOCK_TOLERANCE = 2_000;

/**
 * `known`: the conversation that this run is already linked to, for example because it was continued.
 * `beganWithin`: without other proof of a turn in this run, only a conversation that began this soon after it (in ms) counts.
 */
export interface CodexRun { cwd: string; startedAt: string; until: string; known?: string | null; beganWithin?: number }

export const codexHome = () => process.env.CODEX_HOME || join(homedir(), '.codex');

function folderKey(value: string, platform: NodeJS.Platform): string {
  if (platform !== 'win32') return value.replace(/(.)\/+$/, '$1');
  return value.replace(/\//g, '\\').replace(/^\\\\\?\\/, '').replace(/(.)\\+$/, '$1').toLowerCase();
}

async function firstLine(file: string): Promise<string | null> {
  const handle = await open(file, 'r');
  try {
    let text = Buffer.alloc(0);
    while (text.length < MAX_FIRST_LINE) {
      const part = Buffer.alloc(64 * 1024);
      const { bytesRead } = await handle.read(part, 0, part.length, text.length);
      if (!bytesRead) return null;
      const end = part.subarray(0, bytesRead).indexOf(10);
      if (end >= 0) return Buffer.concat([text, part.subarray(0, end)]).toString('utf8');
      text = Buffer.concat([text, part.subarray(0, bytesRead)]);
    }
    return null;
  } finally { await handle.close(); }
}

async function touchedSince(folder: string, since: number, depth: number): Promise<string[]> {
  const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
  const files: string[] = [];
  for (const entry of entries) {
    const path = join(folder, entry.name);
    if (depth > 0) { if (entry.isDirectory() && /^\d{2,4}$/.test(entry.name)) files.push(...await touchedSince(path, since, depth - 1)); }
    else if (entry.isFile() && FILE.test(entry.name) && (await stat(path).catch(() => null))?.mtimeMs! >= since) files.push(path);
  }
  return files;
}

/** The record of a known conversation, if it was written to since then. Continued conversations keep their first file. */
export async function codexRecordFile(run: { conversation: string; since: string }, options: { home?: string } = {}): Promise<string | null> {
  const since = Date.parse(run.since) - CLOCK_TOLERANCE;
  if (!Number.isFinite(since)) return null;
  const files = await touchedSince(join(options.home ?? codexHome(), 'sessions'), since, 3);
  return files.find(file => file.toLowerCase().endsWith(`-${run.conversation.toLowerCase()}.jsonl`)) ?? null;
}

/**
 * An interactive Codex run does not name its conversation in the terminal, but the CLI records it on this computer.
 * Only the header of each record is read. The answer is given only when exactly one conversation of this folder
 * began during the run, or is the known one, and no other one was used meanwhile. Everything else counts as unknown.
 */
export async function recordedCodexConversation(run: CodexRun, options: { home?: string; platform?: NodeJS.Platform } = {}): Promise<string | null> {
  const platform = options.platform ?? process.platform;
  const since = Date.parse(run.startedAt) - CLOCK_TOLERANCE;
  const until = Date.parse(run.until) + CLOCK_TOLERANCE;
  if (!Number.isFinite(since) || !Number.isFinite(until)) return null;
  const cwd = folderKey(run.cwd, platform);
  const known = run.known?.toLowerCase();
  const own: string[] = [];
  const sessions = join(options.home ?? codexHome(), 'sessions');
  for (const file of await touchedSince(sessions, since, 3)) {
    let meta: { id?: unknown; cwd?: unknown; timestamp?: unknown; source?: unknown; thread_source?: unknown } | undefined;
    try {
      const line = JSON.parse(await firstLine(file) ?? '') as { type?: unknown; payload?: typeof meta };
      meta = line.type === 'session_meta' ? line.payload : undefined;
    } catch { return null; }
    const id = FILE.exec(file.split(/[\\/]/).at(-1)!)![1]!.toLowerCase();
    if (!meta || typeof meta.cwd !== 'string' || typeof meta.timestamp !== 'string' || typeof meta.id !== 'string' || meta.id.toLowerCase() !== id) return null;
    if (folderKey(meta.cwd, platform) !== cwd) continue;
    // Helper threads of the CLI are not the conversation that a person continues.
    if (meta.thread_source === 'subagent' || (meta.source && typeof meta.source === 'object')) continue;
    const created = Date.parse(meta.timestamp);
    if (created > until) continue;
    if (!(created >= since) && id !== known) return null;
    if (run.beganWithin !== undefined && created > Date.parse(run.startedAt) + run.beganWithin) return null;
    own.push(id);
  }
  // Nothing was written since the start. The known record has to exist, or there is nothing to continue.
  if (!own.length && known && (await touchedSince(sessions, 0, 3)).some(file => file.toLowerCase().endsWith(`${known}.jsonl`))) return known;
  return own.length === 1 && (!known || own[0] === known) ? own[0]! : null;
}
