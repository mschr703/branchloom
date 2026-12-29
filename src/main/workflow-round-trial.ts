import { createHash } from 'node:crypto';
import type { StudioStore } from './store';
import type { RoundTrialPage, RoundTrialView, WorkflowRoundResults } from '../shared/workflow-round-results';
import type { ResultTrial, RoundFeedbackTarget } from '../shared/result-batch';
import type { StaticSite } from './team-joint-project';
import { readTrialSite, trialPages, trialSiteFingerprint } from './result-trial';
import { localProject } from './worktree-basis';
import { exactRunSave } from './run-saves';
import { runSourceLost } from './run-source-access';

type Scope = { projectId: string; runId: string; activationId: string };
type Source = { cardId: string; sessionId: string; head: string };
type Proof = { targetHead: string; resultHead: string; testedAt: string; sources: Source[]; pages: string[] };
type Row = { id: string; report: string; manifest: string; incomplete: number };
const changed = 'Diese Probe ist nicht mehr verfügbar. Öffne den Etappenbericht erneut.';
const oid = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const exists = (store: StudioStore, name: string) =>
  !!store.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);

function install(store: StudioStore) {
  store.db.exec(`CREATE TABLE IF NOT EXISTS workflow_round_trials (
    activation_id TEXT PRIMARY KEY REFERENCES workflow_rounds(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    id TEXT NOT NULL, report TEXT NOT NULL, manifest TEXT NOT NULL, incomplete INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS workflow_trials_project ON workflow_round_trials(project_id);
  CREATE TABLE IF NOT EXISTS workflow_round_trial_files (
    activation_id TEXT NOT NULL REFERENCES workflow_round_trials(activation_id) ON DELETE CASCADE,
    path TEXT NOT NULL, content BLOB NOT NULL, PRIMARY KEY (activation_id,path)
  );
  CREATE TRIGGER IF NOT EXISTS workflow_trial_forget_card AFTER DELETE ON cards BEGIN
    DELETE FROM workflow_round_trials WHERE project_id=OLD.project_id AND EXISTS (
      SELECT 1 FROM json_each(report, '$.sources') WHERE json_extract(value, '$.cardId')=OLD.id
    );
  END;
  CREATE TRIGGER IF NOT EXISTS workflow_trial_forget_session AFTER DELETE ON sessions BEGIN
    DELETE FROM workflow_round_trials WHERE project_id=OLD.project_id AND EXISTS (
      SELECT 1 FROM json_each(report, '$.sources') WHERE json_extract(value, '$.sessionId')=OLD.id
    );
  END;
  CREATE TRIGGER IF NOT EXISTS workflow_trial_forget_source AFTER UPDATE OF withdrawn ON run_reference_access
  WHEN NEW.withdrawn=1 AND NEW.member=0 BEGIN
    DELETE FROM workflow_round_trials WHERE activation_id IN (
      SELECT activation_id FROM workflow_round_attempts WHERE session_id=NEW.run_id
    ) AND EXISTS (SELECT 1 FROM json_each(report, '$.sources') WHERE json_extract(value, '$.sessionId')=NEW.run_id);
  END;`);
}

/** Session ids, not card membership or timestamps, bind the tested commits to a closed round.
 * A later save needs a separate byte-for-byte proof. Reading an earlier commit is not authorship. */
function origin(store: StudioStore, projectId: string, proof: Proof) {
  if (!localProject(store, projectId) || !oid.test(proof.targetHead) || !oid.test(proof.resultHead) ||
    proof.sources.length < 2 || proof.sources.length > 20 || new Set(proof.sources.map(s => s.cardId)).size !== proof.sources.length ||
    !exists(store, 'workflow_round_attempts')) return;
  if (new Set(proof.sources.map(s => s.head)).size !== proof.sources.length) return;
  const query = store.db.prepare(`SELECT a.activation_id AS activationId, r.run_id AS runId, g.git_dirty AS saved
    FROM workflow_round_attempts a
    JOIN workflow_rounds r ON r.id=a.activation_id AND r.ended_at IS NOT NULL AND r.project_id=@projectId
    JOIN workflow_plan_members m ON m.run_id=r.run_id AND m.workflow_id=a.workflow_id AND m.card_id=@cardId
    JOIN workflows w ON w.id=m.workflow_id AND w.project_id=r.project_id
    JOIN sessions s ON s.id=a.session_id AND s.project_id=r.project_id AND s.card_id=m.card_id
      AND s.agent_id=json_extract(w.steps_json, '$[' || a.step_index || '].agentId')
    JOIN cards c ON c.id=m.card_id AND c.project_id=r.project_id AND c.archived_at IS NULL
    JOIN session_usage_origins o ON o.session_id=s.id AND o.workflow_id=w.id AND o.origin='workflow'
    JOIN session_run_evidence e ON e.session_id=s.id AND e.git_scope='card-worktree' AND e.git_dirty=0
    JOIN session_run_git_result g ON g.session_id=s.id AND g.git_scope='card-worktree'
      AND g.preexisting_changes=0
    JOIN session_run_git_lines l ON l.session_id=s.id AND l.mixed=0
    LEFT JOIN session_run_saves v ON v.head=@head AND EXISTS (
      SELECT 1 FROM sessions writer WHERE writer.id=v.session_id AND writer.project_id=s.project_id)
    WHERE a.session_id=@sessionId AND a.completed=1 AND s.state='exited' AND s.exit_code=0
      AND s.interrupted_at IS NULL AND s.ended_at IS NOT NULL AND e.git_head=@targetHead
      AND ((g.git_dirty=0 AND e.git_head<>g.git_head AND g.git_head=@head AND v.head IS NULL)
        OR (g.git_dirty=1 AND e.git_head=g.git_head AND v.session_id=s.id))
      AND NOT EXISTS (SELECT 1 FROM run_proofs p WHERE p.session_id=s.id AND p.only_reads=1)
      -- A parallel run can finish first. Compare observations of the commit, never the order of starts.
      AND NOT EXISTS (SELECT 1 FROM sessions other
        LEFT JOIN session_run_evidence seen ON seen.session_id=other.id
        LEFT JOIN session_run_git_result older ON older.session_id=other.id
        WHERE other.project_id=s.project_id AND other.id<>s.id AND (
          (seen.git_head=@head AND seen.git_checked_at<=coalesce(v.saved_at,g.git_checked_at)) OR
          (older.git_head=@head AND older.git_checked_at<=coalesce(v.saved_at,g.git_checked_at))))
      AND NOT EXISTS (SELECT 1 FROM workflow_progress p WHERE p.session_id=s.id AND
        (p.workflow_id<>m.workflow_id OR p.card_id<>m.card_id OR p.step_index<>a.step_index))`);
  let owner: Pick<Scope, 'activationId' | 'runId'> | undefined;
  for (const { cardId, sessionId, head } of proof.sources) {
    if (!oid.test(head) || runSourceLost(store.db, sessionId, false)) return;
    const match = query.get({ projectId, cardId, sessionId, targetHead: proof.targetHead, head }) as
      { activationId: string; runId: string; saved: number } | undefined;
    if (!match || (match.saved && !exactRunSave(store.db, sessionId, head)) ||
      (owner && (owner.activationId !== match.activationId || owner.runId !== match.runId))) return;
    owner = { activationId: match.activationId, runId: match.runId };
  }
  return owner;
}

function stamp(store: StudioStore, scope: Scope, row: Omit<Row, 'id'>) {
  return createHash('sha256').update(JSON.stringify([store.project(scope.projectId).path,
    scope.projectId, scope.runId, scope.activationId, row.report, row.manifest, row.incomplete])).digest('hex');
}

/** Called only inside the successful joint trial transaction. No branch names, paths or prompts in the receipt. */
export function saveRoundTrial(store: StudioStore, input: { projectId: string; targetHead: string; resultHead: string;
  testedAt: string; sources: { sessionId: string; card: { cardId: string; sourceHead: string } }[] },
  site: StaticSite, contributors: readonly string[]) {
  // A joint project trial can include older writers. Such a result must not also be stored
  // as the work of this round alone, where an earlier source withdrawal would miss it.
  if (contributors.length !== input.sources.length ||
      input.sources.some((source, i) => source.sessionId !== contributors[i])) return;
  const { projectId, targetHead, resultHead, testedAt } = input;
  const proof: Proof = { targetHead, resultHead, testedAt, pages: trialPages(site),
    sources: input.sources.map(({ sessionId, card }) => ({ cardId: card.cardId, sessionId, head: card.sourceHead })) };
  const author = origin(store, projectId, proof);
  if (!author) return;
  const { db } = store;
  if (!db.inTransaction) throw Error(changed);
  const scope = { projectId, ...author };
  const row = { report: JSON.stringify(proof), manifest: trialSiteFingerprint(site), incomplete: Number(site.incomplete) };
  install(store);
  db.prepare('DELETE FROM workflow_round_trials WHERE activation_id=?').run(scope.activationId);
  db.prepare('INSERT INTO workflow_round_trials (activation_id,project_id,id,report,manifest,incomplete) VALUES (?,?,?,?,?,?)')
    .run(scope.activationId, projectId, stamp(store, scope, row), row.report, row.manifest, row.incomplete);
  const put = db.prepare('INSERT INTO workflow_round_trial_files (activation_id,path,content) VALUES (?,?,?)');
  for (const [path, { bytes }] of site.files) put.run(scope.activationId, path, bytes);
  // Limit duplicate historical assets to the three latest successful round previews per project.
  db.prepare(`DELETE FROM workflow_round_trial_files WHERE activation_id IN (
    SELECT r.activation_id FROM workflow_round_trials r WHERE r.project_id=? AND
      EXISTS (SELECT 1 FROM workflow_round_trial_files f WHERE f.activation_id=r.activation_id)
    ORDER BY r.rowid DESC LIMIT -1 OFFSET 3)`).run(projectId);
}

function load(store: StudioStore, scope: Scope) {
  if (!exists(store, 'workflow_round_trials')) return;
  const row = store.db.prepare('SELECT id,report,manifest,incomplete FROM workflow_round_trials WHERE project_id=? AND activation_id=?')
    .get(scope.projectId, scope.activationId) as Row | undefined;
  if (!row || row.id !== stamp(store, scope, row)) return;
  const proof: Proof = JSON.parse(row.report);
  const author = origin(store, scope.projectId, proof);
  if (!author || author.activationId !== scope.activationId || author.runId !== scope.runId) return;
  return { proof, id: row.id, manifest: row.manifest, incomplete: !!row.incomplete };
}

export function roundTrial(store: StudioStore, scope: Scope): WorkflowRoundResults['trial'] {
  try {
    const saved = load(store, scope);
    if (!saved) return;
    const { testedAt, resultHead, pages, sources } = saved.proof;
    const retained = pages.length && store.db.prepare('SELECT 1 FROM workflow_round_trial_files WHERE activation_id=? LIMIT 1')
      .get(scope.activationId);
    return { id: saved.id, resultHead, testedAt, cardIds: sources.map(s => s.cardId), pages: retained ? pages : [] };
  } catch { /* A missing or unreadable snapshot must not hide the rest of the report. */ }
}

/** The two receipts use different ids even when written by the very same test.
 * Only identical evidence identifies that test. A later repeat of a commit
 * still gets its own date and target. No page or file is read for a comment. */
export function roundFeedbackTarget(store: StudioStore, scope: Scope, id: string, trial: ResultTrial):
  RoundFeedbackTarget | 'unavailable' | 'unrelated' {
  const saved = load(store, scope);
  if (!saved || saved.id !== id || scope.projectId !== trial.projectId || !trial.feedbackSources) return 'unavailable';
  const { sources, resultHead, testedAt, targetHead } = saved.proof;
  const cards = trial.cards.flatMap(({ cardId, title, sourceHead }) => {
    const original = sources.find(item => item.cardId === cardId);
    return original && trial.feedbackSources?.[cardId] ? [{ cardId, title, sourceHead, roundHead: original.head }] : [];
  });
  if (!cards.length) return trial.cards.some(card => sources.some(s => s.cardId === card.cardId)) ? 'unavailable' : 'unrelated';
  const same = resultHead === trial.resultHead && testedAt === trial.testedAt && targetHead === trial.targetHead &&
    trial.cards.length === sources.length && cards.length === sources.length &&
    cards.every(card => card.sourceHead === card.roundHead) && store.db.prepare(`SELECT 1 FROM result_trials t
      WHERE project_id=? AND id=? AND manifest=? AND incomplete=? AND
      (SELECT count(*) FROM result_trial_sources s WHERE s.project_id=t.project_id)=? AND NOT EXISTS (
        SELECT 1 FROM result_trial_sources s WHERE s.project_id=t.project_id
          AND s.session_id NOT IN (SELECT value FROM json_each(?)))`)
      .get(scope.projectId, trial.id, saved.manifest, Number(saved.incomplete), sources.length,
        JSON.stringify(sources.map(item => item.sessionId)));
  return { projectId: scope.projectId, id: trial.id, resultHead: trial.resultHead, testedAt: trial.testedAt, cards,
    round: { runId: scope.runId, activationId: scope.activationId, id, resultHead, testedAt, kind: same ? 'current' : 'historical' } };
}

// One local capture plus at most the most recent request. A quick change of width
// must not spawn a pile of hidden windows or leave the last selected page blank.
type RenderSlot = { next?: { start: () => void; skip: () => void } };
const rendering = new WeakMap<StudioStore, RenderSlot>();

export async function workflowRoundTrialPage(store: StudioStore, input: RoundTrialPage): Promise<RoundTrialView> {
  const active = rendering.get(store);
  const slot = active ?? {};
  if (!active) rendering.set(store, slot);
  else await new Promise<void>((start, reject) => {
    slot.next?.skip();
    slot.next = { start, skip: () => reject(Error(changed)) };
  });
  try { return await readRoundTrialPage(store, input); }
  finally {
    const next = slot.next;
    if (next) { delete slot.next; next.start(); }
    else rendering.delete(store);
  }
}

async function readRoundTrialPage(store: StudioStore, input: RoundTrialPage): Promise<RoundTrialView> {
  const { projectId, runId, activationId, id, page, viewport } = input;
  const scope = { projectId, runId, activationId };
  const saved = load(store, scope);
  if (!saved || saved.id !== id || !saved.proof.pages.includes(page) ||
    (viewport !== 'desktop' && viewport !== 'mobile')) throw Error(changed);
  const files = store.db.prepare('SELECT path,content FROM workflow_round_trial_files WHERE activation_id=?');
  const site = readTrialSite(files.iterate(activationId) as Iterable<{ path: string; content: Buffer }>, saved, page);
  const frame = await site.frame(page, viewport);
  if (load(store, scope)?.id !== id) throw Error(changed);
  return { ...scope, id, page, viewport, frame };
}
