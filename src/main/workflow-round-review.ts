import { createHash } from 'node:crypto';
import { existsSync, realpathSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { cardBases, git } from './git-defaults';
import { oid } from './worktree-inspection';
import type { Workflow } from '../shared/types';
import { MAX_ROUND_STARTS, type WorkflowRoundLimits, type WorkflowRoundTask } from '../shared/workflow-round';
import { validateQueueDeadline } from '../shared/queue-deadline';
import { cardRunGate, runDependencyRows } from './parallel-runs';
import { projectRunPause } from './project-pause';
import { profileReader } from './workflow-plan';
import { latestWorkflowRound, workflowRoundGeneration } from './workflow-round-ledger';
import { savedIntegration } from './workflow-round-results';
import { studioPlace } from './roblox-studio';
import { terminalOccupied } from './local-launch-observations';
import { localProject } from './worktree-basis';
import { stepNeedsApproval } from './phase-rules';
import { planInputBlocker } from './workflow-manual-review';
import { checkPlanInputs } from './workflow-plan-inputs';
export { openRoundQuestion } from './workflow-plan-inputs';
import { wireframeStartBlockReason } from './card-wireframe-gate';
import type { StudioStore } from './store';

export function digest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

export function roundLimits(input: WorkflowRoundLimits): WorkflowRoundLimits {
  if (!input || typeof input.endAt !== 'string' || typeof input.approveSteps !== 'boolean'
    || typeof input.continueIndependent !== 'boolean' || !Number.isSafeInteger(input.maxStarts)
    || input.maxStarts < 1 || input.maxStarts > MAX_ROUND_STARTS) throw new Error('Ungültige Grenzen für die Arbeitsrunde.');
  return { endAt: validateQueueDeadline(input.endAt), maxStarts: input.maxStarts,
    approveSteps: input.approveSteps, continueIndependent: input.continueIndependent };
}

export function checkRoundProject(store: StudioStore, projectId: string): void {
  const db = store.db;
  if (!localProject(store, projectId))
    throw new Error('Arbeitsrunden sind nur für lokale Projekte verfügbar.');
  if (studioPlace(db, projectId))
    throw new Error('Für Projekte mit Roblox Studio sind automatische Arbeitsrunden gesperrt.');
  if (store.projectQueue(projectId).state !== 'off') throw new Error('Schalte zuerst die Projektwarteschlange aus.');
  const pause = projectRunPause(store, projectId);
  if (pause.state !== 'active' || pause.running.length || terminalOccupied(db, projectId))
    throw new Error('Das Projekt ist pausiert oder noch beschäftigt.');
  if (store.interruptedSessions(projectId).length) throw new Error('Prüfe zuerst die unterbrochenen Sitzungen.');
}

/** Expected automatic column changes are checked separately from the authorized task content. */
export function taskScope(store: StudioStore, flow: Workflow): string {
  const card = store.card(flow.cardIds[0]!);
  if (card.projectId !== flow.projectId || flow.cardIds.length !== 1 || !flow.plan)
    throw new Error('Die Karte gehört nicht zu diesem Ablauf.');
  const work = store.db.prepare('SELECT work_revision FROM cards WHERE id = ?').pluck();
  // Sorting a card does not change work_revision and keeps the approval. Nor does finishing and reopening it, but that never revives the old one.
  const completionEvent = store.db.prepare(`SELECT id FROM card_schedule_events WHERE card_id=? AND kind='completion'
    ORDER BY rowid DESC LIMIT 1`).pluck().get(card.id);
  const profiles = store.db.prepare(`SELECT step_index, digest FROM workflow_plan_step_profiles
    WHERE workflow_id = ? ORDER BY step_index`).all(flow.id);
  const rules = store.db.prepare(`SELECT column_id, access, next, next_column_id, revision FROM phase_rules
    WHERE column_id IN (SELECT value FROM json_each(?)) ORDER BY column_id`).all(JSON.stringify(flow.steps.map(step => step.columnId)));
  return digest([flow.id, flow.projectId, flow.name, flow.plan, flow.steps, profiles, rules,
    card.id, card.archivedAt, card.completedAt, completionEvent, card.assigneeMemberId, work.get(card.id),
    // The same goes for the cards it waits for. Whether they still are finished gets asked before every start.
    runDependencyRows(store, [card.id]).map(row => ({ ...row, content_revision: work.get(row.prerequisite_id) })),
    store.db.prepare('SELECT digest FROM workflow_plan_manual_results WHERE workflow_id=?').pluck().get(flow.id)]);
}

/** A separate launch, a replaced checkout or a move there and back may leave the card text and the workflow draft untouched. */
export function draftEvidence(store: StudioStore, cardId: string) {
  const last = store.db.prepare('SELECT id FROM sessions WHERE card_id=? ORDER BY started_at DESC, rowid DESC LIMIT 1')
    .pluck().get(cardId);
  const moved = store.db.prepare('SELECT id FROM card_column_events WHERE card_id=? ORDER BY rowid DESC LIMIT 1').pluck().get(cardId);
  return digest([last, moved, store.cardWorktree(cardId)]);
}

const changedBase = 'Die Git-Basis hat sich geändert oder ist nicht lesbar. Prüfe den Projektstand und plane die Arbeitsrunde neu.';

/** A Git project may be a subfolder or a linked checkout. Do not treat an
 * unreadable Git marker as an ordinary folder or persist paths in receipts. */
function checkout(path: string) {
  let dir = realpathSync.native(path);
  while (!existsSync(join(dir, '.git'))) {
    const parent = dirname(dir);
    if (parent === dir) return;
    dir = parent;
  }
  const [root, common, head, branch, extra] = git(path, 'rev-parse', '--path-format=absolute', '--show-toplevel',
    '--git-common-dir', 'HEAD^{commit}', '--symbolic-full-name', 'HEAD').split(/\r?\n/);
  if (!root || !common || !head || !oid.test(head) || !branch || extra !== undefined) throw Error(changedBase);
  const stat = statSync(common, { bigint: true });
  const repository = digest([realpathSync.native(common), String(stat.dev), String(stat.ino), String(stat.birthtimeNs)]);
  return { repository, root: realpathSync.native(root), folder: realpathSync.native(path), head, branch };
}

type RoundBase = NonNullable<ReturnType<typeof checkout>> & { fixed: string | null };

/** Read the project once per review. Existing card branches, including a branch
 * kept after cleanup, take precedence over the choice for a new checkout. */
function roundBases(store: StudioStore, projectId: string) {
  const path = store.project(projectId).path, project = checkout(path), chosen = cardBases(store, projectId);
  let kept: Map<string, string> | undefined;
  return (cardId: string, isolated: boolean): RoundBase | undefined => {
    if (!project) return;
    let fixed: string | null = null;
    if (isolated) {
      if (store.cardWorktree(cardId)) {
        kept ??= new Map(git(path, 'for-each-ref', '--format=%(refname)%09%(objectname)', 'refs/heads/jarvis/card-*')
          .split(/\r?\n/).filter(Boolean).map(line => {
            const [ref, head] = line.split('\t');
            if (!ref || !head || !oid.test(head)) throw Error(changedBase);
            return [ref, head] as const;
          }));
        fixed = kept.get('refs/heads/jarvis/card-' + cardId) ?? null;
      }
      fixed ??= chosen(cardId)?.commit ?? null;
    }
    return { ...project, fixed };
  };
}

/** A person may adopt a finished card while the round goes on. Follow only the commits
 * Branchloom recorded for that. Any other new commit still ends the round. */
function adoptedSince(store: StudioStore, projectId: string, { head: approved, branch }: RoundBase, head: string): boolean {
  if (head === approved) return true;
  const after = store.db.prepare(`SELECT integrated_head FROM integration_items WHERE project_id=@projectId
      AND state='integrated' AND target_head=@at AND 'refs/heads/' || target_branch=@branch
    UNION SELECT result_head FROM integration_batches WHERE project_id=@projectId
      AND integrated_at IS NOT NULL AND target_head=@at AND 'refs/heads/' || target_branch=@branch`).pluck();
  const seen = new Set([approved]);
  for (const at of seen) for (const next of after.all({ projectId, at, branch })) {
    if (next === head) return true;
    if (typeof next === 'string') seen.add(next);
  }
  return false;
}

/** Advance only this card's next step, using the revision observed by the
 * launcher at exit. Never adopt the live HEAD at the time of the next start. */
export function continuedRoundBase(store: StudioStore, sessionId: string, expected: RoundBase): RoundBase {
  const result = store.db.prepare(`SELECT s.project_id AS projectId, e.git_scope AS scope, e.git_head AS before, r.git_head AS after
    FROM session_run_evidence e JOIN session_run_git_result r ON r.session_id=e.session_id AND r.git_scope=e.git_scope
    JOIN sessions s ON s.id=e.session_id WHERE e.session_id=?`).get(sessionId) as
    { projectId: string; scope: string; before: string | null; after: string | null } | undefined;
  if (!result?.before || !result.after || !oid.test(result.after)) return expected;
  // The folder of a card may have been created after an adoption.
  const known = result.scope === 'card-worktree' && expected.fixed ? result.before === expected.fixed
    : adoptedSince(store, result.projectId, expected, result.before);
  if (known && result.scope === 'project') return { ...expected, head: result.after };
  if (known && result.scope === 'card-worktree') return { ...expected, fixed: result.after };
  return expected;
}

/** A successful exit cannot identify the author of an intervening commit. Only an adoption
 * recorded by Branchloom carries the approval on, anything else needs a fresh preview. */
export function checkRoundBase(store: StudioStore, flow: Workflow, approved: RoundBase | undefined, prepared: boolean) {
  const cardId = flow.cardIds[0]!, index = flow.currentStep;
  const isolated = !!flow.steps[index]!.useWorktree;
  const since = (head: string | undefined) => approved && head && adoptedSince(store, flow.projectId, approved, head) ? { ...approved, head } : approved;
  if (!prepared && index === 0) {
    const next = roundBases(store, flow.projectId)(cardId, flow.steps.some(step => step.useWorktree));
    if (digest(next ?? null) !== digest(since(next?.head) ?? null)) throw Error(changedBase);
    return;
  }
  const project = checkout(store.project(flow.projectId).path), expected = since(project?.head);
  if (!expected && !project) return;
  if (!expected || !project || expected.repository !== project.repository || expected.root !== project.root ||
      expected.folder !== project.folder || expected.branch !== project.branch || expected.head !== project.head)
    throw Error(changedBase);
  const workedInCopy = flow.steps.slice(0, index).some(step => step.useWorktree);
  if (isolated && (prepared || workedInCopy)) {
    const tree = store.cardWorktree(cardId), actual = tree && checkout(tree.path);
    if (!actual || actual.repository !== project.repository || actual.branch !== 'refs/heads/jarvis/card-' + cardId ||
        actual.head !== (expected.fixed ?? expected.head)) throw Error(changedBase);
  }
}

export function reviewRound(store: StudioStore, projectId: string, runId: string, limits: WorkflowRoundLimits) {
  checkRoundProject(store, projectId);
  if (store.db.prepare("SELECT 1 FROM workflows WHERE project_id = ? AND state = 'running'").get(projectId))
    throw new Error('Warte, bis der laufende Workflow beendet ist.');
  const rows = store.db.prepare(`SELECT workflow_id, card_id FROM workflow_plan_members
    WHERE run_id = ? ORDER BY rowid`).all(runId) as Array<{ workflow_id: string; card_id: string }>;
  if (!rows.length) throw new Error('Wähle einen übernommenen Ablauf.');
  const readProfile = profileReader(store, projectId);
  const tasks: WorkflowRoundTask[] = [];
  const state = new Map<string, { scope: string; columnId: string; updatedAt: string; evidence: string; basis?: RoundBase }>();
  const bindings = store.db.prepare('SELECT digest FROM workflow_plan_step_profiles WHERE workflow_id = ? AND step_index = ?').pluck();
  const basis = roundBases(store, projectId);
  let stopping = false;
  for (const row of rows) {
    const flow = store.workflow(row.workflow_id);
    if (flow.state === 'cancelled') throw new Error('Dieser Ablauf wurde beendet. Wähle eine neue Vorlage.');
    if (flow.projectId !== projectId || flow.cardIds[0] !== row.card_id || flow.plan?.runId !== runId
      || flow.plan.after.some(id => !state.has(id))) throw new Error('Der Ablauf ist nicht mehr vollständig.');
    const card = store.card(row.card_id);
    state.set(flow.id, { scope: taskScope(store, flow), columnId: card.columnId, updatedAt: flow.updatedAt,
      evidence: draftEvidence(store, card.id) });
    const task: WorkflowRoundTask = { workflowId: flow.id, cardId: card.id, title: card.title, description: card.description,
      after: flow.plan.after, boundary: null, steps: [] };
    tasks.push(task);
    // Never call a resume path here. Resume can approve a manual action or repeat prior work.
    if (flow.state === 'done') task.boundary = 'done';
    else if (stopping || planInputBlocker(store, flow)) task.boundary = 'blocked';
    else if (flow.state !== 'draft' || flow.currentStep !== 0 || card.archivedAt || card.completedAt
      || store.db.prepare('SELECT 1 FROM workflow_progress WHERE workflow_id = ?').get(flow.id)) task.boundary = 'paused';
    else if (flow.plan.after.some(id => {
      const parent = tasks.find(item => item.workflowId === id)!;
      return parent.boundary && parent.boundary !== 'done';
    })) task.boundary = 'blocked';
    else for (const [index, step] of flow.steps.entries()) {
      if (!step.agentId) { task.boundary = 'manual'; break; }
      const requireApproval = stepNeedsApproval(store, flow, index);
      if (requireApproval && !limits.approveSteps) { task.boundary = 'approval'; break; }
      const profile = readProfile(step);
      if (!profile || profile.digest !== bindings.get(flow.id, index))
        throw new Error('Prüfe zuerst die Profilzuordnung für „' + card.title + '“.');
      task.steps.push({ stage: store.column(step.columnId).name, profile, instruction: flow.plan.instructions[index] ?? '',
        useWorktree: !!step.useWorktree, requireApproval });
      if (flow.haltpoint?.afterStepIndex === index) { task.boundary = 'haltpoint'; break; }
    }
    if (task.steps.length) state.get(flow.id)!.basis = basis(card.id, flow.steps.some(step => step.useWorktree));
    if (task.boundary === 'haltpoint' || (!limits.continueIndependent && task.boundary && task.boundary !== 'done')) stopping = true;
  }
  const preview = { name: store.workflow(rows[0]!.workflow_id).plan!.name, path: store.project(projectId).path, tasks, limits };
  // A command between checks may also have changed uncommitted inputs.
  const terminal = store.db.prepare('SELECT id FROM command_terminals WHERE project_id=? ORDER BY rowid DESC LIMIT 1')
    .pluck().get(projectId) as string | undefined;
  // The click needs exactly the cards that were on the screen. Only the running round lets somebody sort them.
  const shown = tasks.map(task => store.db.prepare('SELECT content_revision, updated_at FROM cards WHERE id=?').get(task.cardId));
  return { preview, state, terminal, seal: digest([projectId, runId, workflowRoundGeneration(store.db, projectId), preview, [...state], terminal, shown]) };
}

type Review = ReturnType<typeof reviewRound>;

/** The receipt contains only fingerprints, never prompts, paths or an executable grant. */
function draftScope(review: Review, task: WorkflowRoundTask) {
  return digest([task, review.state.get(task.workflowId)]);
}

function receiptScope(store: StudioStore, projectId: string, runId: string, id: string, review: Review,
  limits: WorkflowRoundLimits, drafts: string[]) {
  return digest([id, projectId, runId, workflowRoundGeneration(store.db, projectId), review.preview.path,
    limits, drafts, ...(review.terminal ? [review.terminal] : []), [...review.state].map(([key, task]) => [key, task.scope])]);
}

export function roundReceipt(store: StudioStore, projectId: string, runId: string, id: string, review: Review) {
  const drafts = review.preview.tasks.filter(task => task.steps.length).map(task => draftScope(review, task));
  return JSON.stringify({ drafts, scope: receiptScope(store, projectId, runId, id, review, review.preview.limits, drafts) });
}

/** Never resume a process or trust the renderer for the prior grant. Repeat the check at confirmation. */
export function reviewRemaining(store: StudioStore, projectId: string, runId: string, id: string): Review {
  const changed = 'Prüfe die Arbeitsrunde neu. Der Umfang, die Rechte oder die Restzeit haben sich geändert.';
  const last = latestWorkflowRound(store.db, projectId);
  if (!last?.canReviewRemaining || last.id !== id || last.runId !== runId || !last.limits
    || !last.endedAt || !(Date.parse(last.endedAt) >= Date.parse(last.startedAt) && Date.parse(last.endedAt) <= Date.now()))
    throw Error(changed);
  const limits = roundLimits({ ...last.limits, maxStarts: last.limits.maxStarts - last.attempts.length });
  const review = reviewRound(store, projectId, runId, limits);
  // A registered path alone cannot attest the actual Git HEAD or open files after an interruption.
  if (review.preview.tasks.some(task => task.steps.length && store.cardWorktree(task.cardId)))
    throw Error('Prüfe zuerst den vorhandenen Worktree und plane dann eine neue Arbeitsrunde.');
  const json = store.db.prepare('SELECT remainder_json FROM workflow_rounds WHERE id=?').pluck().get(id);
  let saved: { drafts: string[]; scope: string };
  try { saved = JSON.parse(String(json)); } catch { throw Error(changed); }
  if (!Array.isArray(saved?.drafts) || saved.scope !== receiptScope(store, projectId, runId, id, review, last.limits, saved.drafts)
    || review.preview.tasks.some(task => task.steps.length && (!saved.drafts.includes(draftScope(review, task))
      || last.attempts.some(attempt => attempt.workflowId === task.workflowId)))) throw Error(changed);
  return { ...review, seal: digest([id, review.seal, last.attempts]) };
}

export function checkRoundTests(store: StudioStore, flow: Workflow, parents: Set<string>) {
  for (const cardId of parents) {
    if (cardId !== flow.cardIds[0] && savedIntegration(store, flow.projectId, cardId) === 'testFailed')
      throw Error('Die Prüfung einer Vorgängerkarte ist fehlgeschlagen oder wurde unterbrochen. Prüfe zuerst die Übernahme.');
  }
}

/** Reuse the project checkout as the join point. Never merge, push or run a repository script here. */
export function checkRoundInputs(store: StudioStore, flow: Workflow) {
  const cardId = flow.cardIds[0]!;
  const gate = cardRunGate(store, cardId);
  if (!gate.canStart) throw new Error(gate.blockers[0]);
  const wireframe = wireframeStartBlockReason(store, cardId);
  if (wireframe) throw new Error(wireframe);
  const parents = new Set(gate.dependencies.map(item => item.prerequisiteCardId));
  checkPlanInputs(store, flow, !!flow.steps[flow.currentStep]!.useWorktree, parents);
  // checkPlanInputs includes indirect ancestors in the same set as board edges.
  checkRoundTests(store, flow, parents);
  return parents;
}
