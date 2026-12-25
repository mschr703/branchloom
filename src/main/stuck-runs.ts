import type Database from 'better-sqlite3';
import { stripVTControlCharacters } from 'node:util';

/** So often in a row the same command error has to come back. Silence says nothing, because a long test is silent as well. */
const REPEATS = 6;
const TAIL = 200_000, MAX_SIGNATURE = 1_500;
/** Without a message two failures cannot be compared. A search that finds nothing ends like that too. */
const MIN_MESSAGE = 12;

/** Lines that Branchloom writes itself after a command, see codex-jsonl.ts and claude-jsonl.ts. */
const ended = /^(?:Befehl beendet \(Exit (-?\d+)\).*|Befehl (fehlgeschlagen|beendet)\.)$/;
const steady = (text: string) => text.replace(/\b\d+(?:[.,]\d+)?\s?(?:ms|s|sec|seconds|min)\b/g, '#').replace(/\b\d{1,2}:\d{2}(?::\d{2})?(?:[.,]\d+)?\b/g, '#')
  .replace(/\b(?:0x)?[0-9a-f]{8,}\b/gi, '#').replace(/\s+/g, ' ').trim();

/** One command of a run as Branchloom wrote it into the history, with everything it printed. */
export interface CommandRun { command: string; output: string[]; good: boolean }
/** Every command of a run that has ended, in its order. */
export function commandRuns(output: string): CommandRun[] {
  const found: CommandRun[] = [];
  let command = '', message: string[] = [];
  for (const line of stripVTControlCharacters(output).split(/\r?\n/)) {
    if (line.startsWith('> ')) { command = line.slice(2); message = []; continue; }
    const end = line.match(ended);
    if (!end) { message.push(line); continue; }
    found.push({ command, output: message, good: end[1] !== undefined ? end[1] === '0' : end[2] === 'beendet' });
    command = ''; message = [];
  }
  return found;
}

/** The error that a run ran into last and how often it came back in a row. The same command ending well once means that the agent got further. */
export function errorStreak(output: string): { error: string; times: number } | null {
  let last = '', failing = '', shown = '', times = 0;
  for (const { command, output: message, good } of commandRuns(output.slice(-TAIL))) {
    const text = steady(message.join('\n')).slice(-MAX_SIGNATURE);
    if (good) { if (command === failing) { times = 0; last = ''; } }
    else if (text.length >= MIN_MESSAGE) {
      times = text === last ? times + 1 : 1;
      last = text; failing = command;
      shown = message.map(item => item.trim()).filter(Boolean).slice(0, 2).join(' ').slice(0, 240);
    }
  }
  return times ? { error: shown, times } : null;
}
/** The error that a run keeps running into, or null. */
export function repeatedError(output: string): string | null {
  const streak = errorStreak(output);
  return streak && streak.times >= REPEATS ? streak.error : null;
}

/** Runs that work on their own until they end. */
export const oneShotRuns = "SELECT session_id FROM session_run_evidence WHERE mode = 'one-shot'";

/** One-shot runs of a project that keep running into the same error. In a terminal the person is there and sees it. */
export function stuckRuns(db: Database.Database, projectId: string): Array<{ sessionId: string; cardId: string; error: string }> {
  const rows = db.prepare(`SELECT s.id AS sessionId, s.card_id AS cardId, substr(s.output, -${TAIL}) AS output FROM sessions s
    WHERE s.project_id = ? AND s.state = 'running' AND s.id IN (${oneShotRuns})`).all(projectId) as Array<{ sessionId: string; cardId: string; output: string }>;
  return rows.flatMap(({ output, ...run }) => { const error = repeatedError(output); return error ? [{ ...run, error }] : []; });
}
