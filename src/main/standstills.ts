import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import { COMMAND_AFTER, REPEATED, RUNNING_STANDSTILLS, SILENT_AFTER, type Standstill, type StandstillKind, type StandstillOver } from '../shared/standstill';
import type { Session } from '../shared/types';
import { openAgentQuestions } from './agent-questions';
import { noticeSources } from './event-notice-source';
import type { RunSign } from './open-commands';
import { redactSensitiveText } from './sensitive-content';
import { errorStreak, oneShotRuns } from './stuck-runs';
import type { StudioStore } from './store';
import { limitWaits } from './usage-limit-wait';

const MINUTE = 60_000;
/** Whoever sits at the card has answered by then, and a failed run that starts again by itself has done so. */
const QUESTION_AFTER = 2 * MINUTE, CRASH_AFTER = MINUTE;
const MAX_TEXT = 300, TAIL = 200_000;

/** What the manager noticed about runs, once for every time it happened. The key of silence is the one of its notification. */
export function installStandstills(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS run_standstills (
    key TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    kind TEXT NOT NULL, since TEXT NOT NULL, text TEXT NOT NULL, times INTEGER, output_at TEXT NOT NULL, ended_at TEXT
  );
  CREATE INDEX IF NOT EXISTS run_standstills_session ON run_standstills(session_id)`);
}

export interface FoundStandstill extends Standstill { key: string; sessionId: string; projectId: string; cardId: string; title: string; /** Not said now, because the person paused the project or the manager takes care of it. */ quiet?: true }
export interface Awake {
  now: number;
  /** Since when this app looks. What happened before is not its news. */
  begun: number;
  /** Since when the computer has not slept. Nobody works on a computer that sleeps. */
  awake: number;
  sign: (sessionId: string) => RunSign | null;
}

const iso = (time: number) => new Date(time).toISOString();
/** One line without the shell around it. Secrets are not kept. */
const kept = (text: string) => {
  const inner = text.trim().match(/^"?[^"\s]*(?:sh|powershell|pwsh)(?:\.exe)?"? (?:-NoProfile )?-(?:l?c|Command) (['"])([\s\S]*)\1$/i)?.[2] ?? text;
  return redactSensitiveText(inner.trim().split(/\r?\n/)[0]!).text.slice(0, MAX_TEXT);
};

/** One kind of evidence for a run that goes on, the clearest first. A long command explains why nothing else comes. `earlier`: how often it was silent before. */
export function holdsUp({ output, at, sign, earlier }: { output: string; at: string; sign: RunSign | null; earlier: number }, { now, awake }: Pick<Awake, 'now' | 'awake'>): Standstill | null {
  const streak = errorStreak(output);
  if (streak && streak.times >= REPEATED) return { kind: 'repeat', since: at, text: kept(streak.error), times: streak.times };
  // Without its stream of events silence says nothing: some programs only speak at the end.
  if (!sign) return null;
  // Whoever is told again and again stops listening, so the next time it takes twice as long.
  const over = (since: number, minutes: number) => now - Math.max(since, awake) >= minutes * MINUTE * 2 ** Math.min(earlier, 6);
  if (sign.command) return over(sign.command.at, COMMAND_AFTER) ? { kind: 'command', since: iso(sign.command.at), text: kept(sign.command.command) } : null;
  return over(sign.at, SILENT_AFTER) ? { kind: 'silent', since: iso(sign.at), text: '' } : null;
}

interface Run { id: string; projectId: string; cardId: string; title: string; at: string; earlier: number }

function running(store: StudioStore, { sign, ...awake }: Awake): FoundStandstill[] {
  const runs = store.db.prepare(`SELECT s.id, s.project_id AS projectId, s.card_id AS cardId, c.title, COALESCE(s.last_output_at, s.started_at) AS at,
      (SELECT count(*) FROM run_standstills k WHERE k.session_id = s.id AND k.kind IN ('silent', 'command') AND k.output_at <> COALESCE(s.last_output_at, s.started_at)) AS earlier
    FROM sessions s JOIN cards c ON c.id = s.card_id AND c.archived_at IS NULL WHERE s.state = 'running' AND s.id IN (${oneShotRuns})`).all() as Run[];
  const output = store.db.prepare(`SELECT substr(output, -${TAIL}) FROM sessions WHERE id = ?`).pluck();
  return runs.flatMap(({ id, at, earlier, ...run }): FoundStandstill[] => {
    const found = holdsUp({ output: output.get(id) as string, at, sign: sign(id), earlier }, awake);
    return found ? [{ ...run, sessionId: id, key: found.kind === 'repeat' ? `repeat:${id}:${createHash('sha256').update(found.text).digest('hex').slice(0, 16)}` : `silent:${id}:${at}`, ...found }] : [];
  });
}

/** Everything that holds an agent up on this device right now, in every project. No model is asked. `acts`: there the manager starts and stops by itself. */
export function findStandstills(store: StudioStore, awake: Awake, acts: ReadonlySet<string> = new Set()): FoundStandstill[] {
  const { now, begun } = awake, waits = limitWaits(store.db), limited = new Set(waits.map(wait => wait.sessionId));
  const paused = new Set(store.db.prepare('SELECT project_id FROM project_run_pauses').pluck().all());
  const questions = openAgentQuestions(store.db).filter(question => now - Date.parse(question.askedAt) >= QUESTION_AFTER)
    .map(({ id, question, askedAt, ...run }): FoundStandstill => ({ ...run, key: `question:${id}`, kind: 'question', since: askedAt, text: redactSensitiveText(question).text }));
  const asked = new Set(questions.map(question => question.sessionId));
  const crashed = noticeSources(store, 'crash', iso(begun), new Date(now), new Set(), []).flatMap(({ key, projectId, title, at, cards }): FoundStandstill[] => {
    const sessionId = key.slice('crash:'.length), card = store.card(cards[0]!);
    return now - Date.parse(at) < CRASH_AFTER || limited.has(sessionId) || card.completedAt || store.latestSession(card.id)?.id !== sessionId ? []
      : [{ key, sessionId, projectId, cardId: card.id, title, kind: 'crash', since: at, text: '' }];
  });
  const limits = waits.flatMap(({ sessionId, projectId, cardId, title, reachedAt, ask, program }): FoundStandstill[] =>
    ask ? [{ key: `waiting:limit:${sessionId}`, sessionId, projectId, cardId, title, kind: 'limit', since: reachedAt, text: program }] : []);
  return [...questions, ...crashed, ...limits, ...running(store, awake).filter(({ sessionId }) => !asked.has(sessionId))]
    .map(found => paused.has(found.projectId) || (acts.has(found.projectId) && (found.kind === 'repeat' || found.kind === 'crash')) ? { ...found, quiet: true } : found);
}

/** Keeps what was found and closes what is over. `news`: nobody has been told yet. `closed`: the projects where something goes on again. */
export function saveStandstills(db: Database.Database, found: readonly FoundStandstill[], now: number): { news: FoundStandstill[]; closed: string[] } {
  return db.transaction(() => {
    const known = new Set(db.prepare('SELECT key FROM run_standstills').pluck().all()), kept = found.filter(({ key, quiet }) => !quiet || known.has(key));
    const save = db.prepare(`INSERT INTO run_standstills (key, session_id, kind, since, text, times, output_at)
      SELECT @key, id, @kind, @since, @text, @times, COALESCE(last_output_at, started_at) FROM sessions WHERE id = @sessionId
      ON CONFLICT(key) DO UPDATE SET kind = excluded.kind, since = excluded.since, text = excluded.text, times = excluded.times, output_at = excluded.output_at, ended_at = NULL`);
    for (const { key, sessionId, kind, since, text, times = null } of kept) save.run({ key, sessionId, kind, since, text, times });
    const over = 'k.ended_at IS NULL AND k.key NOT IN (SELECT value FROM json_each(?))', still = JSON.stringify(kept.map(({ key }) => key));
    const closed = db.prepare(`SELECT DISTINCT s.project_id FROM run_standstills k JOIN sessions s ON s.id = k.session_id WHERE ${over}`).pluck().all(still) as string[];
    if (closed.length) db.prepare(`UPDATE run_standstills AS k SET ended_at = ? WHERE ${over}`).run(iso(now), still);
    return { news: kept.filter(({ key }) => !known.has(key)), closed };
  })();
}

interface Row extends Standstill { key: string; sessionId: string; endedAt: string | null; outputAt: string; state: Session['state']; lastAt: string; answered: number; again: number; done: number }
const rows = (db: Database.Database, where: string, value: string) => db.prepare(`SELECT k.key, k.session_id AS sessionId, k.kind, k.since, k.text, k.times, k.ended_at AS endedAt, k.output_at AS outputAt, s.state,
    COALESCE(s.last_output_at, s.started_at) AS lastAt, EXISTS (SELECT 1 FROM agent_questions q WHERE 'question:' || q.id = k.key AND q.answer_id IS NOT NULL) AS answered,
    EXISTS (SELECT 1 FROM sessions n WHERE n.card_id = s.card_id AND n.started_at > s.started_at) AS again, c.completed_at IS NOT NULL OR c.archived_at IS NOT NULL AS done
  FROM run_standstills k JOIN sessions s ON s.id = k.session_id JOIN cards c ON c.id = s.card_id WHERE ${where}`).all(value) as Row[];
const isRunning = (kind: StandstillKind) => (RUNNING_STANDSTILLS as readonly StandstillKind[]).includes(kind);

/** Null as long as it holds. It says no more than what was recorded since. */
function overBy({ kind, state, endedAt, outputAt, lastAt, answered, again, done }: Row): StandstillOver | null {
  if (answered) return 'answered';
  if (again) return 'again';
  if (done) return 'done';
  // A failed run stays failed until somebody does something about its card.
  if (!isRunning(kind)) return endedAt && kind !== 'crash' ? 'ended' : null;
  if (state !== 'running') return 'ended';
  return endedAt || (kind !== 'repeat' && lastAt !== outputAt) ? 'moves' : null;
}
const shown = ({ kind, since, text, times }: Row): Standstill => ({ kind, since, text, ...(times && { times }) });

/** How it stands with what was told, by its key. */
export function toldStandstills(db: Database.Database, projectId: string): Map<string, { proof: Standstill; over: StandstillOver | null }> {
  return new Map(rows(db, 's.project_id = ?', projectId).map(row => [row.key, { proof: shown(row), over: overBy(row) }]));
}

/** Runs that go on, but where nothing shows that they get anywhere. */
export function standstillOf(db: Database.Database, sessions: readonly string[]): Map<string, Standstill> {
  return new Map(rows(db, 'k.ended_at IS NULL AND k.session_id IN (SELECT value FROM json_each(?))', JSON.stringify(sessions))
    .filter(row => isRunning(row.kind) && !overBy(row)).map(row => [row.sessionId, shown(row)]));
}
export function markStandstills(db: Database.Database, sessions: Session[]): Session[] {
  const running = sessions.filter(session => session.state === 'running').map(session => session.id);
  const found = running.length ? standstillOf(db, running) : new Map<string, Standstill>();
  return found.size ? sessions.map(session => found.has(session.id) ? { ...session, standstill: found.get(session.id)! } : session) : sessions;
}
