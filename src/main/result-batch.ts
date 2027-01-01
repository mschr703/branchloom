import { gitPathOptions } from './git-long-paths';
import { requireRoleChecks } from './custom-roles';
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ResultBatchApproval, ResultBatchCard, ResultBatchPreview, ResultBatchReceipt, ResultBatchSelection } from '../shared/result-batch';
import { BATCH_QUEUE_WAIT, type ResultBatchComparison, type ResultTrial, type ResultTrialApproval } from '../shared/result-batch';
import { StaticSite } from './team-joint-project';
import { saveRoundTrial } from './workflow-round-trial';
import { beginTrial, collectTrialSite, lastResultTrial } from './result-trial';
import { containsKnownCredential, sensitivePath } from './team-member-content-scan';
import { localProject } from './worktree-basis';
import { saveCardWork } from './card-work-commit';
import { previewCardDiff } from './diff-review';
import { reviewCardWorktree, worktreeRepositoryKey } from './git-worktree';
import { integrationScriptDefinition, npmScriptApprovalHash, runNpm, TEST_TIMEOUT_MS } from './integration-evidence';
import { cardFingerprint, insertLocalIntegration, reconcileIntegration, recoveryGitEnvironment, settleBatchReservation } from './integration-queue';
import { terminalOccupied } from './local-launch-observations';
import { CHANGES, moveForward, OPEN_OVERLAP, openFiles, overlap, overlapReason, projectStamp, readChanges } from './open-project-files';
import { standingOf } from './project-git';
import { checkFullCopy } from './worktree-space';
import { deviceRunCount } from './device-runs';
import { assertProjectCanStart, projectRunPause } from './project-pause';
import { removeFolder } from './remove-folder';
import { RUN_SAVE } from './run-saves';
import { runSourceLost } from './run-source-access';
import { basisSessionBlocker } from './worktree-basis-receipts';
import { requireCurrentManagerRevision, requirementChanges } from './manager-run-decisions';
import { openRoundQuestion, requireBatchPlanResult } from './workflow-plan-inputs';
import type { StudioStore } from './store';
import { hasProjectTest } from './untested-result';

const changed = 'Der Stand hat sich geändert. Prüfe die gemeinsame Vorschau erneut.';
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const now = () => new Date().toISOString();
const oid = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u;

/** `atWork` lets other cards go on meanwhile. Without a common test each card goes in by itself, which never had to wait for them. */
function checkProject(store: StudioStore, projectId: string, atWork = false): void {
  store.project(projectId);
  assertProjectCanStart(store, projectId);
  if (!localProject(store, projectId))
    throw Error('Gemeinsame Integration ist nur für lokale Projekte verfügbar.');
  if (atWork) return;
  if (store.projectQueue(projectId).state === 'running' ||
    projectRunPause(store, projectId).running.some(item => item.kind === 'agent' || item.kind === 'team-agent') ||
    store.db.prepare("SELECT 1 FROM workflows WHERE project_id=? AND state='running'").get(projectId) ||
    terminalOccupied(store.db, projectId))
    throw Error('Warte, bis die laufenden Arbeiten im Projekt beendet sind.');
}

/** Only for display. The fingerprint of the card already covers it. */
function requirements(store: StudioStore, cardId: string): Pick<ResultBatchCard, 'requirements'> {
  const found = requirementChanges(store, cardId);
  return found.changed.length || found.nearby.length ? { requirements: found } : {};
}

/** No board column or successful process exit by itself establishes who produced a commit. */
function sourceRun(store: StudioStore, projectId: string, cardId: string, onlyShown = false) {
  const card = store.card(cardId);
  if (card.projectId !== projectId || card.archivedAt) throw Error('Wähle aktive Karten aus demselben lokalen Projekt.');
  store.assertLocalWorkflowCards([cardId]);
  if (!onlyShown) requireCurrentManagerRevision(store, cardId);
  const run = store.db.prepare(`SELECT s.id, s.ended_at, s.worktree_path, COALESCE(${RUN_SAVE}, g.git_head) AS git_head,
      g.git_dirty AND ${RUN_SAVE} IS NULL AS open FROM sessions s
    JOIN cards c ON c.id=s.card_id
    JOIN session_card_revisions r ON r.session_id=s.id AND r.card_id=c.id AND r.content_revision=c.content_revision
    JOIN session_run_git_result g ON g.session_id=s.id AND g.git_scope='card-worktree' AND g.preexisting_changes=0
    WHERE s.id=(SELECT id FROM sessions WHERE card_id=? ORDER BY started_at DESC, rowid DESC LIMIT 1)
      AND s.state='exited' AND s.exit_code=0 AND s.ended_at IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM workflow_progress p JOIN workflows w ON w.id=p.workflow_id
        WHERE p.session_id=s.id AND (p.state<>'complete' OR w.state<>'done'))
      AND NOT EXISTS (SELECT 1 FROM manual_file_revisions WHERE card_id=c.id AND applied_at IS NULL)
      AND NOT EXISTS (SELECT 1 FROM team_member_runs WHERE card_id=c.id AND state IN ('reserved','dispatching','running'))
      AND coalesce((SELECT status FROM card_qa_reports WHERE card_id=c.id ORDER BY rowid DESC LIMIT 1),'passed')='passed'`)
    .get(cardId) as { id: string; ended_at: string; worktree_path: string; git_head: string; open: number } | undefined;
  if (!run || basisSessionBlocker(store, run.id) || openRoundQuestion(store, run.id))
    throw Error('Für „' + card.title + '“ fehlt ein aktuelles, erfolgreiches Ergebnis ohne offene Fragen.');
  requireBatchPlanResult(store, projectId, cardId, run);
  return { card, run };
}

function source(store: StudioStore, projectId: string, cardId: string) {
  const { card, run } = sourceRun(store, projectId, cardId);
  const review = reviewCardWorktree(store, cardId);
  if (run.open || !review || !review.targetBranch || review.ahead < 1 || review.sourceHead !== run.git_head ||
    review.path !== run.worktree_path || !oid.test(review.sourceHead) || !oid.test(review.targetHead)) throw Error(changed);
  const blocker = review.blockers.find(reason => !reason.startsWith('Branches sind auseinander'));
  if (blocker) throw Error(blocker === OPEN_OVERLAP ? overlapReason(review.overlap) : blocker);
  return { card: { cardId, title: card.title, sourceHead: review.sourceHead }, sessionId: run.id,
    endedAt: run.ended_at, fingerprint: cardFingerprint(store, cardId), targetBranch: review.targetBranch,
    targetHead: review.targetHead, targetPath: review.targetPath };
}

/** A new task, session, checkout or target branch invalidates an old feedback destination. */
export function requireTrialTarget(store: StudioStore, trial: ResultTrial, cardId: string) {
  checkProject(store, trial.projectId);
  const card = trial.cards.find(row => row.cardId === cardId);
  if (!card || !trial.feedbackSources?.[cardId]) throw Error(changed);
  const current = source(store, trial.projectId, cardId);
  if (current.card.sourceHead !== card.sourceHead || current.targetHead !== trial.targetHead ||
    current.targetBranch !== trial.targetBranch || digest(current) !== trial.feedbackSources[cardId]) throw Error(changed);
  requireRoleChecks(store, trial.projectId, cardId, card.sourceHead, true);
}

function openResult(store: StudioStore, cardId: string, run: ReturnType<typeof sourceRun>['run']) {
  const patch = previewCardDiff(store, cardId);
  if (!patch?.open || patch.sourceHead !== run.git_head) throw Error(changed);
  const picked = { sessionId: run.id, fingerprint: patch.fingerprint };
  return { cardId, picked, token: digest([cardId, cardFingerprint(store, cardId), run.git_head, picked]) };
}

/** A plain queue reservation can still join the batch. Reviews, tests and merges
 * already started for one card stay there. A failed batch has its own retry. */
export function individualPending(store: StudioStore, projectId: string, cardId: string): boolean {
  return !!store.db.prepare(`SELECT 1 FROM integration_items i
    WHERE i.project_id=? AND i.card_id=? AND i.source_kind='local-run'
      AND i.state IN ('queued','ready','blocked')
      AND NOT EXISTS (SELECT 1 FROM integration_batches WHERE id=i.preview_token)
      AND (i.state='blocked' OR EXISTS (SELECT 1 FROM integration_reviews WHERE item_id=i.id)
        OR EXISTS (SELECT 1 FROM integration_test_runs WHERE item_id=i.id)
        OR EXISTS (SELECT 1 FROM divergent_integration_attempts WHERE item_id=i.id))`).get(projectId, cardId);
}

export function resultBatchCandidates(store: StudioStore, projectId: string): ResultBatchCard[] {
  try { checkProject(store, projectId, true); } catch { return []; }
  const trees = store.cardWorktreesForProject(projectId);
  if (!trees.length) return [];
  const repo = store.project(projectId).path;
  let target: string;
  try {
    target = git(repo, ['rev-parse', '--verify', 'HEAD']).trim();
    if (hasProjectTest(store, projectId, repo, target)) checkProject(store, projectId);
  } catch { return []; }
  // Keep the chooser inexpensive. The explicit preview and final write both perform
  // the complete checkout identity, file collision and queue order checks.
  return trees.flatMap(({ cardId, path, branch }) => {
    try {
      if (store.db.prepare(`SELECT 1 FROM integration_items WHERE card_id=? AND state<>'integrated'
        AND (source_kind='member-transfer' OR state='integrating')`).get(cardId)) return [];
      const { card, run } = sourceRun(store, projectId, cardId, true);
      if (path !== run.worktree_path || !oid.test(run.git_head) || lstatSync(path).isSymbolicLink() ||
        !run.open && !git(repo, ['rev-list', '--max-count=1', run.git_head, '^' + target]).trim()) return [];
      const status = git(path, ['status', '--porcelain=v2', '--branch', '--no-ahead-behind', '--untracked-files=all']);
      const clean = '# branch.oid ' + run.git_head + '\n# branch.head ' + branch;
      if (run.open ? !status.startsWith(clean + '\n') || status.trimEnd() === clean : status.trimEnd() !== clean) return [];
      return [{ cardId, title: card.title, sourceHead: run.git_head,
        ...(individualPending(store, projectId, cardId) && { individualPending: true as const }), ...requirements(store, cardId),
        ...(run.open && { openToken: openResult(store, cardId, run).token }) }];
    } catch { return []; }
  });
}

function checkSelection(store: StudioStore, input: ResultBatchSelection, atWork = false): void {
  if (!input || typeof input.projectId !== 'string' || !Array.isArray(input.cardIds) || input.cardIds.length < 2 ||
    input.cardIds.length > 20 || new Set(input.cardIds).size !== input.cardIds.length ||
    !Array.from(input.cardIds).every(id => typeof id === 'string' && id.length > 0 && id.length <= 64))
    throw Error('Wähle zwei bis zwanzig unterschiedliche Karten.');
  checkProject(store, input.projectId, atWork);
}

function selection(store: StudioStore, input: ResultBatchSelection, atWork = false) {
  checkSelection(store, input, atWork);
  const sources = input.cardIds.map(id => source(store, input.projectId, id));
  const { targetBranch, targetHead, targetPath } = sources[0]!;
  if (sources.some(s => s.targetHead !== targetHead || s.targetBranch !== targetBranch || s.targetPath !== targetPath))
    throw Error(changed);
  const repository = worktreeRepositoryKey(targetPath);
  // Suggest the standard test only for this exact review. Never change persistent queue policy.
  const name = store.db.prepare('SELECT script_name FROM integration_test_config WHERE project_id=?').pluck().get(input.projectId) ?? 'test';
  if (typeof name !== 'string' || !/^[a-zA-Z0-9_:][a-zA-Z0-9:_-]{0,63}$/u.test(name))
    throw Error('Lege zuerst in einer Karte ein npm-Skript für den Integrationstest fest.');
  return { sources, targetBranch, targetHead, targetPath, repository, name, stamp: projectStamp(targetPath) };
}

type Scope = ReturnType<typeof selection>;

/** Keep the same per-card sessions first for the feedback receipt. A later clean run can
 * observe the same head without inheriting the writer's references. These additional IDs
 * constrain access to the trial and adoption, never authorship or attribution to a round. */
function trialSessions(store: StudioStore, scope: Scope) {
  // A known save still carries its references if the earlier launch or exit snapshot was unavailable.
  const prior = store.db.prepare(`SELECT s.id, CASE WHEN e.git_head IS NOT g.git_head THEN g.git_head END AS committed,
      v.head AS saved
    FROM sessions latest JOIN sessions s ON s.project_id=latest.project_id AND s.card_id=latest.card_id
      AND s.worktree_path=latest.worktree_path AND s.id<>latest.id
    LEFT JOIN session_run_evidence e ON e.session_id=s.id AND e.git_scope='card-worktree'
    LEFT JOIN session_run_git_result g ON g.session_id=s.id AND g.git_scope='card-worktree'
    LEFT JOIN session_run_saves v ON v.session_id=s.id
    WHERE latest.id=? AND ((g.git_head IS NOT NULL AND e.git_head IS NOT g.git_head) OR v.head IS NOT NULL)
    ORDER BY s.rowid,v.rowid`);
  // The target and source commits are pinned by the preview. Read each range at most once,
  // and only if a previous writer finished on a different commit.
  const ranges = new Map<string, Set<string>>();
  return () => {
    const ids = new Set(scope.sources.map(row => row.sessionId));
    for (const { sessionId, card: { sourceHead } } of scope.sources) {
      const contributes = (head: string | null) => {
        if (!head || head === scope.targetHead) return false;
        if (head === sourceHead) return true;
        if (!ranges.has(sourceHead)) ranges.set(sourceHead,
          new Set(git(scope.targetPath, ['rev-list', scope.targetHead + '..' + sourceHead]).trim().split(/\r?\n/)));
        return ranges.get(sourceHead)!.has(head);
      };
      for (const row of prior.all(sessionId) as Array<{ id: string; committed: string | null; saved: string | null }>)
        if (contributes(row.committed) || contributes(row.saved)) ids.add(row.id);
    }
    const sessions = [...ids];
    if (sessions.some(id => runSourceLost(store.db, id, false))) throw Error(changed);
    return sessions;
  };
}

/** Only unpublished, untouched queue entries or a prior stopped batch can join a new approval.
 * Another card counts only while it is moving the same branch, also one from a different project. */
function queuePositions(store: StudioStore, scope: Scope) {
  const entries = store.db.prepare(`SELECT i.id, i.card_id, i.project_id, i.repository_key, i.source_kind, i.state, i.updated_at, i.preview_token,
      i.target_branch, i.target_head, i.source_head, i.card_fingerprint, b.cards,
      EXISTS (SELECT 1 FROM integration_reviews WHERE item_id=i.id) AS reviewed,
      EXISTS (SELECT 1 FROM integration_test_runs WHERE item_id=i.id) AS tested,
      EXISTS (SELECT 1 FROM divergent_integration_attempts WHERE item_id=i.id) AS divergent
    FROM integration_items i LEFT JOIN integration_batches b ON i.preview_token=b.id
    WHERE i.state<>'integrated' AND ((i.repository_key=? AND i.target_branch=? AND i.state='integrating') OR
      i.card_id IN (SELECT value FROM json_each(?))) ORDER BY i.id`)
    .all(scope.repository, scope.targetBranch, JSON.stringify(scope.sources.map(s => s.card.cardId))) as Array<{
      id: number; card_id: string; repository_key: string; source_kind: string; state: string; target_branch: string;
      target_head: string; source_head: string; card_fingerprint: string; cards: string | null;
      reviewed: number; tested: number; divergent: number;
    }>;
  const earlier = new Set<string>();
  for (const row of entries) {
    const s = scope.sources.find(item => item.card.cardId === row.card_id);
    const retry = row.cards && row.state === 'blocked' &&
      (JSON.parse(row.cards) as ResultBatchCard[]).some(c => c.cardId === row.card_id && c.sourceHead === s?.card.sourceHead);
    if (!s || row.repository_key !== scope.repository || row.target_branch !== scope.targetBranch ||
      row.source_kind !== 'local-run' || row.divergent ||
      row.card_fingerprint !== s.fingerprint || (!retry && (row.reviewed || row.tested || row.source_head !== s.card.sourceHead ||
        !['queued', 'ready'].includes(row.state))))
      throw Error(BATCH_QUEUE_WAIT);
    // Earlier cards may have advanced the same branch. Only a bare place in line can follow
    // them into a fresh preview. An existing batch and its evidence stay on their original target.
    if (row.target_head !== scope.targetHead) {
      if (retry || !oid.test(row.target_head)) throw Error(BATCH_QUEUE_WAIT);
      earlier.add(row.target_head);
    }
  }
  if (earlier.size && git(scope.targetPath, ['rev-list', '--max-count=1', ...earlier, '^' + scope.targetHead, '--']).trim())
    throw Error(BATCH_QUEUE_WAIT);
  return entries;
}

function git(cwd: string, args: string[], env: NodeJS.ProcessEnv = recoveryGitEnvironment(), conflict = false) {
  const result = spawnSync('git', [...gitPathOptions, '-c', 'core.hooksPath=' + (process.platform === 'win32' ? 'NUL' : '/dev/null'),
    '-c', 'core.fsmonitor=false', '-c', 'core.autocrlf=false', ...args], {
    cwd, encoding: 'utf8', env: { ...env, GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1' },
    timeout: 30_000, maxBuffer: 2 * 1024 * 1024, windowsHide: true,
  });
  if (conflict && result.status === 1)
    throw Error('Konflikt beim Zusammenführen. Prüfe die betroffenen Dateien im Worktree. Das Projekt bleibt unverändert.');
  if (result.error || result.status !== 0) throw Error('Git konnte den gemeinsamen Stand nicht sicher prüfen (' + args[0] + ').');
  return result.stdout;
}

export function scratch() {
  const path = mkdtempSync(join(tmpdir(), 'branchloom-batch-'));
  const root = lstatSync(path, { bigint: true });
  return { path, remove: () => {
    try {
      const current = lstatSync(path, { bigint: true });
      if (!current.isDirectory() || current.dev !== root.dev || current.ino !== root.ino) return;
      removeFolder(path);
    } catch {
      // An OS lock on a disposable directory cannot undo a completed Git write.
      console.warn('[Branchloom] Temporary result checkout could not be removed.');
    }
  } };
}

/** Resolve merges using a private object database, without repository hooks, rerere or custom merge drivers.
 * The same parent order, tree and committed run time give the same object ID on every verification. */
function combine(path: string, scope: Scope, publish = false) {
  const env = recoveryGitEnvironment();
  const objects = join(scope.repository, 'objects');
  if (publish) env.GIT_OBJECT_DIRECTORY = objects;
  let head = scope.targetHead;
  for (const s of scope.sources) {
    if (head === scope.targetHead && !git(path, ['rev-list', '--max-count=1', head, '^' + s.card.sourceHead], env).trim()) {
      head = s.card.sourceHead;
      continue;
    }
    const tree = git(path, ['merge-tree', '--write-tree', '--name-only', head, s.card.sourceHead], env, true).trim();
    if (!oid.test(tree)) throw Error(changed);
    env.GIT_AUTHOR_DATE = env.GIT_COMMITTER_DATE = s.endedAt;
    env.GIT_AUTHOR_NAME = env.GIT_COMMITTER_NAME = 'Branchloom';
    env.GIT_AUTHOR_EMAIL = env.GIT_COMMITTER_EMAIL = 'integration@branchloom.invalid';
    head = git(path, ['commit-tree', tree, '-p', head, '-p', s.card.sourceHead, '-m', 'Merge reviewed parallel card'], env).trim();
    if (!oid.test(head)) throw Error(changed);
  }
  return head;
}

/** The person has to see all of it before it goes in. One screen of the app still shows this much. */
const LARGEST_DIFF = 1_000_000;

function prepare(store: StudioStore, input: ResultBatchSelection, path: string, atWork = false) {
  const scope = selection(store, input, atWork);
  const positions = queuePositions(store, scope);
  const contributors = trialSessions(store, scope), sessions = contributors();
  const { targetBranch, targetHead, name } = scope;
  git(path, ['init', '--quiet', '--template=', '--object-format=' + (targetHead.length === 64 ? 'sha256' : 'sha1')]);
  const objects = join(scope.repository, 'objects').replace(/\\/g, '/');
  if (/[\r\n]/u.test(objects)) throw Error('Der Git-Objektpfad ist ungültig.');
  writeFileSync(join(path, '.git', 'objects', 'info', 'alternates'), objects + '\n');
  const resultHead = combine(path, scope);
  const range = targetHead + '..' + resultHead;
  const diff = git(path, ['diff', '--binary', '--full-index', '--no-ext-diff', '--no-textconv', '--no-color', range, '--']);
  if (diff.length > LARGEST_DIFF) throw Error('Zusammen sind diese Änderungen zu groß für eine Ansicht. Wähle weniger Karten.');
  if (!diff || diff.includes('\uFFFD')) throw Error('Der gemeinsame Diff ist leer oder nicht vollständig darstellbar. Prüfe die Karten einzeln.');
  const changes = readChanges(git(path, [...CHANGES, range, '--']));
  const open = openFiles(scope.targetPath), inTheWay = overlap(scope.targetPath, open, changes);
  if (inTheWay.length) throw Error(overlapReason(inTheWay));
  const tested = hasProjectTest(store, input.projectId, path, resultHead);
  // One of the cards brings the first test along. It runs for all of them, so nothing else may change meanwhile.
  if (tested && atWork) checkProject(store, input.projectId);
  if (tested && !/^100(644|755) blob /u.test(git(path, ['ls-tree', resultHead, '--', 'package.json']))) throw Error('Dem Ergebnis fehlt eine reguläre package.json.');
  const test = tested ? integrationScriptDefinition(git(path, ['show', resultHead + ':package.json']), name) : null;
  const data = { projectId: input.projectId, cardIds: [...input.cardIds], targetBranch, targetHead, resultHead,
    cards: scope.sources.map(s => s.card), diff, script: test && { name, body: test.body, pre: test.pre, post: test.post } };
  // The chosen sessions are in scope already. Bind any earlier writers to this exact preview too.
  const previewToken = digest([data, scope, positions, ...sessions.slice(scope.sources.length)]);
  const preview: ResultBatchPreview = { ...data, previewToken, ...(open.length > 0 && { openFiles: true }) };
  return { scope, positions, preview, lifecycleHash: test?.lifecycleHash ?? null, changes, contributors, sessions };
}

export function previewResultBatch(store: StudioStore, input: ResultBatchComparison): ResultBatchPreview {
  checkSelection(store, input, true);
  // A review may have started since the picker opened. Refuse before even saving
  // a sibling's open edits. queuePositions still validates the full live selection.
  if (input.cardIds.some(id => individualPending(store, input.projectId, id))) throw Error(BATCH_QUEUE_WAIT);
  // Comparing does not authorize committing work that became open since the picker was shown.
  const open = input.cardIds.flatMap(cardId => {
    const { run } = sourceRun(store, input.projectId, cardId);
    return run.open ? [openResult(store, cardId, run)] : [];
  });
  if (digest(open.map(item => item.token)) !== digest(input.saveOpenCards ?? [])) throw Error(changed);
  for (const { cardId, picked } of open) {
    if (!saveCardWork(store, { cardId }, picked).same) throw Error(changed);
  }
  const temp = scratch();
  try {
    const { preview } = prepare(store, input, temp.path, true);
    return { ...preview, cards: preview.cards.map(card => ({ ...card, ...requirements(store, card.cardId) })) };
  } finally { temp.remove(); }
}

type Prepared = ReturnType<typeof prepare>;

function checkContributors(plan: Prepared) {
  if (digest(plan.contributors()) !== digest(plan.sessions)) throw Error(changed);
}

function reserve(store: StudioStore, plan: Prepared) {
  const { preview, scope, positions, lifecycleHash } = plan;
  const db = store.db;
  return db.transaction(() => {
    checkContributors(plan);
    if (digest(selection(store, preview)) !== digest(scope) || digest(queuePositions(store, scope)) !== digest(positions))
      throw Error(changed);
    const id = randomUUID();
    const at = now();
    const items = scope.sources.map(s => {
      const queued = positions.find(row => row.card_id === s.card.cardId);
      if (queued) return queued.id;
      return insertLocalIntegration(store, s.card.cardId, scope.repository, scope.targetBranch, s.card.sourceHead, scope.targetHead).id;
    });
    const first = Math.min(...items);
    db.prepare(`INSERT INTO integration_batches
      (id, project_id, first_item_id, item_ids, cards, target_branch, target_head, result_head, script_name)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(id, preview.projectId, first, JSON.stringify(items), JSON.stringify(preview.cards), scope.targetBranch,
        scope.targetHead, preview.resultHead, scope.name);
    const tests = items.map((item, index) => {
      const s = scope.sources[index]!;
      db.prepare(`UPDATE integration_items SET source_head=?, target_head=?, preview_token=?, state=?, reason=?, updated_at=?,
        owner_pid=?, approval_mode='manual', review_mode='human' WHERE id=?`)
        .run(preview.resultHead, scope.targetHead, id, first === item ? 'integrating' : 'blocked',
          'Gemeinsame Prüfung läuft.', at, first === item ? process.pid : null, item);
      const values = [item, s.card.cardId, preview.resultHead, scope.targetHead, s.fingerprint];
      db.prepare(`INSERT INTO integration_reviews (item_id, card_id, source_head, target_head, card_fingerprint, reviewed_at)
        VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(item_id) DO UPDATE SET source_head=excluded.source_head,
        target_head=excluded.target_head, card_fingerprint=excluded.card_fingerprint, reviewed_at=excluded.reviewed_at`)
        .run(...values, at);
      return Number(db.prepare(`INSERT INTO integration_test_runs (item_id, card_id, source_head, target_head,
        card_fingerprint, script_name, script_hash, state, output_tail, started_at, owner_pid)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'running', '', ?, ?)`)
        .run(...values, scope.name, lifecycleHash, at, process.pid).lastInsertRowid);
    });
    return { id, tests, first, firstCardId: scope.sources[items.indexOf(first)]!.card.cardId };
  }).immediate();
}

type Reservation = ReturnType<typeof reserve>;

function finishTests(store: StudioStore, reservation: Reservation, state: 'passed' | 'stale' | 'failed',
  exitCode: number | null, output: string) {
  const at = now();
  const updated = store.db.prepare(`UPDATE integration_test_runs SET state=?, exit_code=?, output_tail=?, ended_at=?, owner_pid=NULL
    WHERE id IN (SELECT value FROM json_each(?)) AND owner_pid=? AND state='running'`)
    .run(state, exitCode, output.slice(-8000), at, JSON.stringify(reservation.tests), process.pid);
  if (state === 'passed') {
    if (updated.changes !== reservation.tests.length) throw Error(changed);
    store.db.prepare('UPDATE integration_batches SET tested_at=? WHERE id=?').run(at, reservation.id);
  }
  return at;
}

/** Check the durable slot again, including all participants, before the one and only target write. */
function promote(store: StudioStore, plan: Prepared, reservation: Reservation) {
  const { scope, preview } = plan;
  const { id, first, tests } = reservation;
  const db = store.db;
  const temp = scratch();
  let writing = false;
  try {
    git(temp.path, ['init', '--quiet', '--template=', '--object-format=' + (scope.targetHead.length === 64 ? 'sha256' : 'sha1')]);
    return db.transaction(() => {
      checkContributors(plan);
      if (digest(selection(store, preview)) !== digest(scope)) throw Error(changed);
      const count = db.prepare(`SELECT COUNT(*) FROM integration_items i
        JOIN integration_reviews r ON r.item_id=i.id AND r.source_head=i.source_head
          AND r.target_head=i.target_head AND r.card_fingerprint=i.card_fingerprint
        JOIN integration_test_runs t ON t.item_id=i.id AND t.id=(SELECT MAX(id) FROM integration_test_runs WHERE item_id=i.id)
          AND t.source_head=i.source_head AND t.target_head=i.target_head AND t.card_fingerprint=i.card_fingerprint
        WHERE i.preview_token=? AND i.repository_key=? AND i.target_branch=? AND i.source_head=? AND i.target_head=?
          AND i.source_kind='local-run' AND i.project_id=? AND i.approval_mode='manual' AND i.review_mode='human'
          AND ((i.id=? AND i.state='integrating' AND i.owner_pid=?) OR (i.id<>? AND i.state='blocked'))
          AND t.id IN (SELECT value FROM json_each(?)) AND t.state='passed' AND t.exit_code=0
          AND t.script_hash=? AND t.script_name=?`).pluck()
        .get(id, scope.repository, scope.targetBranch, preview.resultHead, scope.targetHead, preview.projectId,
          first, process.pid, first, JSON.stringify(tests), plan.lifecycleHash, scope.name);
      if (count !== tests.length) throw Error(changed);
      // Re-create the reviewed objects independently. Never import an object or configuration
      // from the working directory in which the user-approved npm script just ran.
      if (combine(temp.path, scope, true) !== preview.resultHead) throw Error(changed);
      const now = standingOf(scope.targetPath);
      if (now.branch !== scope.targetBranch || now.head !== scope.targetHead) throw Error(changed);
      moveForward(scope.targetPath, scope.targetHead, preview.resultHead, args => { writing = true; git(scope.targetPath, args); }, undefined,
        { branch: scope.targetBranch, stamp: scope.stamp });
      if (git(scope.targetPath, ['rev-parse', 'HEAD']).trim() !== preview.resultHead) throw Error(changed);
      settleBatchReservation(store, id, null);
    }).immediate();
  } catch (error) {
    if (writing) {
      // Git can update the ref before the client observes an error or SQLite rolls back.
      // Leave unverifiable outcomes reserved instead of making them eligible for another write.
      db.prepare('UPDATE integration_items SET owner_pid=NULL WHERE id=? AND preview_token=? AND owner_pid=?')
        .run(first, id, process.pid);
      if (reconcileIntegration(store, reservation.firstCardId)?.state === 'integrated') return;
    }
    throw error;
  } finally { temp.remove(); }
}

function checkout(store: StudioStore, input: ResultBatchApproval | ResultTrialApproval, path: string) {
  if (typeof input.previewToken !== 'string' || !/^[0-9a-f]{64}$/u.test(input.previewToken)) throw Error(changed);
  const plan = prepare(store, input, path);
  if (plan.preview.previewToken !== input.previewToken) throw Error(changed);
  if (!plan.lifecycleHash) throw Error('Dieses Projekt hat keinen Test. Übernimm die Karten nacheinander.');
  checkFullCopy(path, plan.preview.resultHead, path, deviceRunCount(store.db));
  git(path, ['checkout', '--quiet', '--detach', plan.preview.resultHead]);
  if (npmScriptApprovalHash(path, plan.scope.name) !== plan.lifecycleHash) throw Error(changed);
  return plan;
}

function checkTestedCopy(path: string, plan: Prepared) {
  if (!lstatSync(join(path, '.git')).isDirectory() ||
    git(path, ['rev-parse', 'HEAD']).trim() !== plan.preview.resultHead ||
    git(path, ['status', '--porcelain', '--untracked-files=normal']) ||
    npmScriptApprovalHash(path, plan.scope.name) !== plan.lifecycleHash) throw Error(changed);
}

/** Materialize only the tested tree. No working files, .git, filters, link targets or dependencies.
 * The path comes from scratch() in the main process, never from renderer input. */
export function exportTrialApp(store: StudioStore, input: { projectId: string; id: string }, path: string) {
  const { projectId, id } = input;
  const report = lastResultTrial(store, projectId);
  if (!report || report.id !== id || !report.feedbackSources || !lstatSync(path).isDirectory() || readdirSync(path).length)
    throw Error(changed);
  const target = { projectId, cardIds: report.cards.map(card => card.cardId) };
  const working = scratch();
  try {
    const { scope, preview } = prepare(store, target, working.path);
    if (preview.resultHead !== report.resultHead || scope.targetHead !== report.targetHead ||
      scope.targetBranch !== report.targetBranch || scope.name !== report.scriptName ||
      scope.sources.some(row => report.feedbackSources?.[row.card.cardId] !== digest(row))) throw Error(changed);
    for (const card of report.cards) requireRoleChecks(store, projectId, card.cardId, card.sourceHead, true);
    checkFullCopy(working.path, report.resultHead, path, deviceRunCount(store.db));
    const tree = git(working.path, ['ls-tree', '-r', '-z', '--long', report.resultHead]).split('\0').filter(Boolean);
    let remaining = 32 * 1024 * 1024;
    const unsafe = 'Die App-Probe braucht eine kleine Fassung ohne Verknüpfungen, private Dateien oder installierte Pakete.';
    if (!tree.length || tree.length > 2000) throw Error(unsafe);
    for (const entry of tree) {
      const match = /^100(?:644|755) blob [a-f0-9]+ +(\d+)\t([^\x00-\x1f\\:\uFFFD]+)$/u.exec(entry);
      const file = match?.[2];
      if (!match || !file || sensitivePath(file) || (remaining -= Number(match[1])) < 0 ||
          file.split('/').some(part => !part || part === '..' || part === '.' || /[ .]$/u.test(part) ||
            /^(?:node_modules|\.git|\.ssh|\.aws|\.config|\.yarn|\.venv|\.vscode|\.idea|\.claude|\.codex)$/i.test(part)))
        throw Error(unsafe);
    }
    // Git uses a private, hook-free index. Disallow symlinks and submodules before any checkout.
    git(working.path, ['read-tree', report.resultHead]);
    git(working.path, ['checkout-index', '--all', '--prefix=' + path.replace(/\\/g, '/') + '/']);
    for (const entry of tree) {
      const file = entry.slice(entry.indexOf('\t') + 1);
      const name = join(path, file), stat = lstatSync(name);
      if (!stat.isFile() || stat.nlink !== 1 || stat.size > 32 * 1024 * 1024) throw Error(unsafe);
      const bytes = readFileSync(name);
      const hash = createHash(report.resultHead.length === 64 ? 'sha256' : 'sha1').update('blob ' + bytes.length + '\0').update(bytes).digest('hex');
      if (hash !== entry.split(' ')[2] || containsKnownCredential(bytes.toString('utf8'))) throw Error(unsafe);
    }
    if (lastResultTrial(store, projectId)?.id !== id || digest(selection(store, target)) !== digest(scope)) throw Error(changed);
    for (const card of report.cards) requireRoleChecks(store, projectId, card.cardId, card.sourceHead, true);
    return report;
  } finally { working.remove(); }
}

/** Rehearse a reviewed combination. No queue reservations, approvals, Git publication or board writes. */
export async function testResultBatch(store: StudioStore, input: ResultTrialApproval): Promise<ResultTrial> {
  if (input?.testOnly !== true || 'confirm' in input) throw Error('Bestätige den getrennten Testlauf.');
  const temp = scratch();
  try {
    const plan = checkout(store, input, temp.path);
    const { scope, preview, positions, sessions } = plan;
    const { projectId, cards, targetBranch, targetHead, resultHead } = preview;
    const save = beginTrial(store, projectId, sessions);
    const validate = () => {
      checkContributors(plan);
      if (digest(selection(store, preview)) !== digest(scope) || digest(queuePositions(store, scope)) !== digest(positions))
        throw Error(changed);
    };
    const index = git(temp.path, ['ls-tree', resultHead, '--', 'index.html']);
    const site = index ? await collectTrialSite(temp.path, resultHead) : new StaticSite();
    if (index) {
      validate();
      checkTestedCopy(temp.path, plan);
    }
    const result = await runNpm(temp.path, scope.name, TEST_TIMEOUT_MS);
    if (result.timedOut || result.exitCode !== 0) throw Error('Der gemeinsame Test ist fehlgeschlagen. Keine Änderungen übernommen.');
    checkTestedCopy(temp.path, plan);
    // Reconstruct from the original branches, never from the test script's writable checkout.
    const fresh = scratch();
    try {
      if (prepare(store, preview, fresh.path).preview.previewToken !== preview.previewToken) throw Error(changed);
    } finally { fresh.remove(); }
    const testedAt = now();
    return save({ projectId, cards, targetBranch, targetHead, resultHead, testedAt, scriptName: scope.name,
      feedbackSources: Object.fromEntries(scope.sources.map(item => [item.card.cardId, digest(item)])),
      ...(preview.openFiles && { openFiles: true }), changes: plan.changes.map(({ path, added, object }) =>
        ({ path, kind: added ? 'added' : object ? 'modified' : 'deleted' })) }, site, () => {
      validate();
      for (const card of cards) requireRoleChecks(store, projectId, card.cardId, card.sourceHead, true);
      // The proof and both sets of assets commit or roll back together.
      saveRoundTrial(store, { projectId, targetHead, resultHead, testedAt, sources: scope.sources }, site, sessions);
    });
  } finally { temp.remove(); }
}

export async function integrateResultBatch(store: StudioStore, input: ResultBatchApproval): Promise<ResultBatchReceipt> {
  if (input?.confirm !== true || 'testOnly' in input || typeof input.previewToken !== 'string' || !/^[0-9a-f]{64}$/u.test(input.previewToken))
    throw Error('Bestätige die angezeigten Änderungen und das konkrete npm-Testskript.');
  const temp = scratch();
  try {
    const plan = checkout(store, input, temp.path);
    const { preview, scope } = plan;
    const reservation = reserve(store, plan);
    let output = '';
    let exitCode: number | null = null;
    try {
      const result = await runNpm(temp.path, scope.name, TEST_TIMEOUT_MS);
      exitCode = result.exitCode;
      // Do not record a pass or retain test output when a source was withdrawn during npm.
      checkContributors(plan);
      output = result.output;
      if (result.timedOut || exitCode !== 0)
        throw Error('Der gemeinsame Test „npm run ' + scope.name + '“ ist fehlgeschlagen. Keine Änderungen übernommen.');
      checkTestedCopy(temp.path, plan);
      const testedAt = store.db.transaction(() => finishTests(store, reservation, 'passed', exitCode, output)).immediate();
      for (const card of preview.cards) requireRoleChecks(store, preview.projectId, card.cardId, card.sourceHead, true);
      promote(store, plan, reservation);
      const integratedAt = store.db.prepare('SELECT integrated_at FROM integration_batches WHERE id=?').pluck()
        .get(reservation.id) as string;
      return { projectId: preview.projectId, cardIds: preview.cardIds, targetBranch: scope.targetBranch,
        targetHead: scope.targetHead, integratedHead: preview.resultHead, scriptName: scope.name, testedAt, integratedAt };
    } catch (error) {
      const reason = error instanceof Error ? error.message : changed;
      store.db.transaction(() => {
        finishTests(store, reservation, exitCode === 0 ? 'stale' : 'failed', exitCode, output || reason);
        if (store.db.prepare("SELECT 1 FROM integration_items WHERE id=? AND owner_pid=? AND state='integrating'")
          .get(reservation.first, process.pid)) settleBatchReservation(store, reservation.id, reason);
      }).immediate();
      throw error;
    }
  } finally { temp.remove(); }
}

export function resultBatchHistory(store: StudioStore, projectId: string): ResultBatchReceipt[] {
  store.project(projectId);
  const rows = store.db.prepare(`SELECT cards, target_branch AS targetBranch, target_head AS targetHead,
    result_head AS integratedHead, script_name AS scriptName, tested_at AS testedAt, integrated_at AS integratedAt
    FROM integration_batches WHERE project_id=? AND tested_at IS NOT NULL AND integrated_at IS NOT NULL
    ORDER BY integrated_at DESC, rowid DESC LIMIT 10`).all(projectId) as Array<
      Omit<ResultBatchReceipt, 'projectId' | 'cardIds'> & { cards: string }>;
  return rows.map(({ cards, ...row }) => ({
    ...row, projectId, cardIds: (JSON.parse(cards) as ResultBatchCard[]).map(c => c.cardId),
  }));
}
