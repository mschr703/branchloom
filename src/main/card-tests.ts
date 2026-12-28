import type Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CardTest, TestApproval, TestCommand, TestProblem } from '../shared/card-test';
import { clearWorkCopies, withWorkCopy } from './card-test-copy';
import { holdReview } from './device-runs';
import { finishedWork, type FinishedWork } from './finished-work';
import { assertAtRest, endsLook, missingWork } from './finished-work-guard';
import { configuredScript, integrationEvidence, integrationScriptDefinition, runNpm } from './integration-evidence';
import type { StudioStore } from './store';
import { NO_TEST } from './untested-result';
import type { EndedTest } from './test-review-material';

const KEPT = 10;
const TIME = 10 * 60_000;
export const COMMAND_CHANGED = 'Der Testbefehl wurde inzwischen geändert. Sieh ihn dir noch einmal an.';

function readPackage(folder: string): string | null {
  try { return readFileSync(join(folder, 'package.json'), 'utf8'); } catch { return null; }
}
function testCommand(folder: string, name: string | null): TestCommand | null {
  const json = name && readPackage(folder);
  if (!json) return null;
  try {
    const { pre, body, post, lifecycleHash } = integrationScriptDefinition(json, name);
    return { name, steps: [pre, body, post].filter(step => step !== null), fingerprint: lifecycleHash };
  } catch { return null; }
}
function scriptNames(folder: string): string[] {
  try {
    const { scripts } = JSON.parse(readPackage(folder) ?? '{}') as { scripts?: Record<string, unknown> };
    return Object.keys(scripts ?? {}).filter(name => typeof scripts![name] === 'string' && /^(?!-)[a-zA-Z0-9:_-]{1,64}$/.test(name));
  } catch { return []; }
}

/** `chosen` is what the project says: a fingerprint, 'off', or null as long as nobody decided. Then the approval of the queue counts. */
export function testApproval(store: StudioStore, projectId: string, chosen: string | null): TestApproval {
  const { path } = store.project(projectId), scripts = scriptNames(path), script = scripts.length ? configuredScript(store, projectId) : null, command = testCommand(path, script);
  const offer = !script && scripts.includes('test') ? testCommand(path, 'test') : null;
  const queue = store.db.prepare('SELECT auto_test_script_hash FROM project_queues WHERE project_id = ? AND auto_test = 1').pluck().get(projectId) as string | null | undefined;
  const approved = chosen ?? queue ?? 'off';
  return { state: !command || approved === 'off' ? 'off' : approved === command.fingerprint ? 'on' : 'changed', script, command, scripts,
    ...(offer && !NO_TEST.test(offer.steps.join('\n')) && { offer }) };
}

export function installCardTests(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS card_test_runs (
    id TEXT PRIMARY KEY, card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    origin TEXT NOT NULL, script TEXT NOT NULL, work TEXT NOT NULL, state TEXT NOT NULL CHECK (state IN ('running', 'passed', 'failed', 'none')), problem TEXT,
    timeout INTEGER NOT NULL DEFAULT 0, exit_code INTEGER, output TEXT NOT NULL DEFAULT '', started_at TEXT NOT NULL, finished_at TEXT);
  CREATE INDEX IF NOT EXISTS card_test_runs_card ON card_test_runs(card_id, started_at);`);
}

/** `now` is the fingerprint of the work at this moment. Without it nothing is claimed about later changes. */
export function latestTest(db: Database.Database, cardId: string, now: string | null = null): CardTest | null {
  const row = db.prepare(`SELECT id, origin, script, work, state, problem, timeout, exit_code exitCode, output, started_at startedAt, finished_at finishedAt
    FROM card_test_runs WHERE card_id = ? ORDER BY started_at DESC, rowid DESC LIMIT 1`).get(cardId) as (Omit<CardTest, 'timeout' | 'current'> & { work: string; timeout: number }) | undefined;
  if (!row) return null;
  const { work, timeout, ...test } = row;
  return { ...test, timeout: timeout === 1, current: now ? work === now : null };
}

/** The newest test that ran to its end on exactly this work, by itself, by hand or in the queue. */
export function endedTest(store: StudioStore, cardId: string, work: string): EndedTest | null {
  const own = latestTest(store.db, cardId, work), queue = integrationEvidence(store, cardId).test;
  const found = [own?.current && own, queue?.current && { ...queue, script: queue.scriptName, output: queue.outputTail, timeout: false }]
    .flatMap(test => test && (test.state === 'passed' || test.state === 'failed') ? [{ ...test, state: test.state }] : []);
  const last = found.sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0];
  return last ? { script: last.script, state: last.state, exitCode: last.exitCode, timeout: last.timeout, output: last.output } : null;
}

interface Active { projectId: string; cardId: string; controller: AbortController; problem?: TestProblem }
export interface CardTestStart {
  projectId: string; cardId: string;
  /** The command that was approved, or shown to whoever clicked. */
  fingerprint: string;
  /** Nobody clicked. What the work really changed decides. */
  wanted?: (work: FinishedWork) => boolean;
  /** Automatic approval can be withdrawn while the test copy is being prepared. */
  stillApproved?: () => boolean;
  /** Called once the place is free again and before anybody else gets it. Null when no test was made. */
  ended?: (test: CardTest | null) => void;
}
type Outcome = Pick<CardTest, 'state' | 'problem' | 'timeout' | 'exitCode' | 'output'>;
const without = (problem: TestProblem): Outcome => ({ state: 'none', problem, timeout: false, exitCode: null, output: '' });

/** Runs the test of the project on finished work, in a copy and without a model. */
export class CardTests {
  private active = new Map<string, Active>();
  private closed = false;

  constructor(private store: StudioStore, private services: { run?: typeof runNpm; every?: number; onFree?: (projectId: string) => void } = {}) {
    // A test lives in this process only. Whatever is still marked as running ended with it.
    const tested = store.db.prepare('SELECT DISTINCT projects.path FROM card_test_runs JOIN projects ON projects.id = project_id').pluck().all() as string[];
    if (tested.length) void clearWorkCopies(tested).catch(() => {});
    store.db.prepare("UPDATE card_test_runs SET state = 'none', problem = 'interrupted', finished_at = ? WHERE state = 'running'").run(new Date().toISOString());
  }

  /** Returns once the test runs. False when one is already there. */
  async start({ projectId, cardId, fingerprint, wanted, stillApproved, ended }: CardTestStart): Promise<boolean> {
    if (this.closed) throw new Error('Branchloom wird gerade beendet.');
    assertAtRest(this.store, projectId, cardId);
    if (this.active.has(cardId)) return false;
    const { command } = testApproval(this.store, projectId, null);
    if (command?.fingerprint !== fingerprint) throw new Error(COMMAND_CHANGED);
    const id = randomUUID(), startedAt = new Date().toISOString(), controller = new AbortController(), active: Active = { projectId, cardId, controller };
    const release = holdReview(this.store.db, { id, projectId, cardId, agentName: `npm run ${command.name}`, startedAt, look: 'npm', stopping: () => controller.signal.aborted });
    this.active.set(cardId, active);
    let made = false;
    const end = () => {
      this.active.delete(cardId); release();
      if (this.closed) return;
      ended?.(made ? latestTest(this.store.db, cardId) : null);
      this.services.onFree?.(projectId);
    };
    try {
      const work = await finishedWork(this.store, cardId);
      if ('missing' in work) throw new Error(missingWork[work.missing]);
      if ((wanted && !wanted(work)) || controller.signal.aborted) { end(); return true; }
      assertAtRest(this.store, projectId, cardId);
      this.store.db.transaction(() => {
        this.store.db.prepare(`INSERT INTO card_test_runs (id, card_id, project_id, origin, script, work, state, started_at) VALUES (?, ?, ?, ?, ?, ?, 'running', ?)`)
          .run(id, cardId, projectId, wanted ? 'auto' : 'person', command.name, work.fingerprint, startedAt);
        this.store.db.prepare(`DELETE FROM card_test_runs WHERE card_id = ? AND id NOT IN (
          SELECT id FROM card_test_runs WHERE card_id = ? ORDER BY started_at DESC, rowid DESC LIMIT ${KEPT})`).run(cardId, cardId);
      }).immediate();
      made = true;
      void this.run(id, active, work, command, stillApproved).finally(end);
      return true;
    } catch (error) { end(); throw error; }
  }

  private async run(id: string, active: Active, work: FinishedWork, command: TestCommand, stillApproved?: () => boolean): Promise<void> {
    const { signal } = active.controller;
    const watch = setInterval(() => { const problem = endsLook(this.store, active.projectId, active.cardId); if (problem) this.cancel(active, problem); }, this.services.every ?? 2_000);
    const outcome = await withWorkCopy(this.store, work, async (folder): Promise<Outcome> => {
      signal.throwIfAborted();
      const problem = endsLook(this.store, active.projectId, active.cardId);
      if (problem) return without(problem);
      if (stillApproved && !stillApproved()) return without('stopped');
      // Check both sides. A card can change the copied script, or the user can change the project while copying.
      if (testApproval(this.store, active.projectId, null).command?.fingerprint !== command.fingerprint ||
          testCommand(folder, command.name)?.fingerprint !== command.fingerprint) return without('command');
      const { exitCode, output, timedOut } = await (this.services.run ?? runNpm)(folder, command.name, TIME, signal);
      return { state: exitCode === 0 && !timedOut ? 'passed' : 'failed', problem: null, timeout: timedOut, exitCode, output };
    }).catch(() => without('copy')).finally(() => clearInterval(watch));
    if (this.closed || !this.store.db.open) return;
    const { state, problem, timeout, exitCode, output } = signal.aborted ? without(active.problem ?? 'stopped') : outcome;
    this.store.db.prepare('UPDATE card_test_runs SET state = ?, problem = ?, timeout = ?, exit_code = ?, output = ?, finished_at = ? WHERE id = ?')
      .run(state, problem, timeout ? 1 : 0, exitCode, output, new Date().toISOString(), id);
  }

  private cancel(active: Active, problem: TestProblem): void {
    active.problem ??= problem;
    active.controller.abort();
  }
  stop(cardId: string): void { const active = this.active.get(cardId); if (active) this.cancel(active, 'stopped'); }
  cancelProject(projectId: string): void { for (const active of this.active.values()) if (active.projectId === projectId) this.cancel(active, 'stopped'); }
  dispose(): void { this.closed = true; for (const active of this.active.values()) this.cancel(active, 'stopped'); }
}
