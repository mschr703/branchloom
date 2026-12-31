import type { ExecFileException } from 'node:child_process';
import { createHash } from 'node:crypto';
import { checkedCardDetails } from '../shared/new-card';
import type { ProjectCheckScope } from '../shared/project-check';
import { isTodoColumn, queueTakesFrom } from '../shared/queue-route';
import { finishedColumnName } from '../shared/review-destination';
import { validManagerId } from '../shared/team-manager-check-validation';
import type { QueueState } from '../shared/types';
import { adoptedResultStands } from './adopted-card';
import { SlowGit, unlessSlow } from './git-defaults';
import { repositoryKey } from './git-worktree';
import { requireManualColumn } from './manual-card-column';
import { projectPauseRequested } from './project-pause';
import { scanModelContext } from './sensitive-content';
import type { StudioStore } from './store';
import { withheldCardDescription } from './team-card-brief';
import type { CollaborativeTeamBoard, TeamRemoteClient } from './team-remote-client';
import { localProject } from './worktree-basis';
import { git } from './worktree-inspection';

export interface ProjectCheckBoard {
  key: string;
  /** Private lookup key for this device's project check, never part of a team request. */
  binding?: string;
  title: string;
  canRepair: boolean;
  cards: { id: string; title: string; evidence: string }[];
  paused: boolean;
  /** Bound to the one repair checked with this snapshot. Other cards need their own read. */
  repairPending?: (cardId: string) => boolean;
}

type Remote = Pick<TeamRemoteClient, 'workspace' | 'checkoutSession' | 'sessionGuard' | 'board' | 'teamAgentBase' | 'createCard'>
  & Partial<Pick<TeamRemoteClient, 'memberRunForCard'>>;
type Team = Required<ProjectCheckScope>;
type BoundScope = ProjectCheckScope & { binding?: string };
const denied = 'Project check access unavailable.';
const moved = 'Project check needs a fresh result.';
const digest = (...parts: unknown[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const safe = (text: string) => !withheldCardDescription(text) && !scanModelContext([{ field: 'project', text }]).length;
const label = (text: string) => safe(text) ? text : '';

function teamScope({ projectId, workspaceId, expectedMemberId, binding }: BoundScope): Team | null {
  if (!validManagerId(projectId)) throw Error(denied);
  if (workspaceId === undefined && expectedMemberId === undefined && binding === undefined) return null;
  if (!validManagerId(workspaceId) || !validManagerId(expectedMemberId)) throw Error(denied);
  return { projectId, workspaceId, expectedMemberId };
}

function manualColumn(columns: { id: string; name: string; startsAgent?: boolean | number }[], queue?: QueueState) {
  const quiet = columns.filter(c => (c.startsAgent === false || c.startsAgent === 0) && !finishedColumnName(c.name) && !queueTakesFrom(queue, c));
  return (quiet.find(isTodoColumn) ?? quiet[0])?.id;
}

// Use the coordinator's durable creation receipt even if the caller lost the response and restarted.
function mutationId(key: string) {
  return [key.slice(0, 8), key.slice(8, 12), '8' + key.slice(13, 16), '8' + key.slice(17, 20), key.slice(20, 32)].join('-');
}

function receipts(store: StudioStore, projectId: string) {
  // A combined test has no per-card preview token. Like result-batch.promote, require the
  // same latest successful test and review on *every* participant, or cite it on none.
  return store.db.prepare(`WITH adopted AS (
    SELECT i.*, t.script_name, t.script_hash, t.started_at, t.ended_at, t.preview_token AS test_token
    FROM integration_items i LEFT JOIN integration_test_runs t ON t.id=(
      SELECT id FROM integration_test_runs WHERE item_id=i.id ORDER BY id DESC LIMIT 1
    ) AND t.state='passed' AND t.exit_code=0 AND t.ended_at IS NOT NULL AND t.card_id=i.card_id
      AND t.source_head=i.source_head AND t.target_head=i.target_head
      AND t.card_fingerprint=i.card_fingerprint AND t.transfer_id IS i.transfer_id AND t.manifest_sha256 IS i.manifest_sha256
    WHERE i.project_id=? AND i.state='integrated' AND i.integrated_head IS NOT NULL AND i.approval_mode IS NOT NULL
  ), batches AS (
    SELECT b.id FROM integration_batches b JOIN json_each(b.item_ids) x
    JOIN adopted i ON i.id=x.value AND i.preview_token=b.id AND i.project_id=b.project_id
    JOIN integration_reviews r ON r.item_id=i.id AND r.card_id=i.card_id AND r.card_fingerprint=i.card_fingerprint
      AND r.source_head=i.source_head AND r.target_head=i.target_head AND r.reviewed_at=i.started_at
    WHERE i.source_kind='local-run' AND i.approval_mode='manual' AND i.review_mode='human'
      AND i.card_id=json_extract(b.cards,'$[' || x.key || '].cardId')
      AND i.source_head=b.result_head AND i.integrated_head=b.result_head AND i.target_head=b.target_head
      AND i.target_branch=b.target_branch AND i.test_token IS NULL AND i.script_name=b.script_name
      AND i.ended_at=b.tested_at AND b.integrated_at IS NOT NULL
    GROUP BY b.id HAVING count(DISTINCT i.id)=json_array_length(b.item_ids)
      AND count(*)=json_array_length(b.cards) AND min(i.id)=b.first_item_id
      AND count(DISTINCT i.repository_key)=1 AND count(DISTINCT i.script_hash)=1
  )
  SELECT card_id AS id, repository_key AS repository, source_head AS source, integrated_head AS head,
    CASE WHEN test_token=preview_token OR preview_token IN (SELECT id FROM batches) THEN script_name END AS script
  FROM adopted ORDER BY card_id`).all(projectId) as { id: string; repository: string; source: string; head: string; script: string | null }[];
}

function repairState(repairId: string | undefined, pending: boolean) {
  return repairId === undefined ? {} : { repairPending: (id: string) => id !== repairId || pending };
}

/** A busy computer gets a second try. Any other answer of Git is about the project. */
async function patientGit(path: string, ...question: string[]) {
  for (let again = true; ; again = false) {
    try { return await git(path, question, Date.now() + 4_000); }
    catch (error) {
      if (!((error as Error).cause as ExecFileException | null | undefined)?.killed) throw error;
      if (!again) throw new SlowGit();
    }
  }
}

// Read only accepted commits. No worktree contents, session reports or test logs enter the model.
// One bounded history walk for the entire project, rather than one blocking Git call per card.
async function localSnapshot(store: StudioStore, projectId: string, repairId?: string) {
  if (!localProject(store, projectId)) throw Error(denied);
  const { path } = store.project(projectId);
  const saved = receipts(store, projectId);
  const accepted: string[][] = [];
  const proof = new Map<string, string>();
  if (saved.length) {
    try {
      const repository = repositoryKey((await patientGit(path, 'rev-parse', '--path-format=absolute', '--git-common-dir')).trimEnd());
      const history = new Set((await patientGit(path, 'rev-list', '--max-count=30000', 'HEAD', '--')).trim().split(/\r?\n/));
      for (const row of saved) {
        if (row.repository !== repository || !history.has(row.head) || !history.has(row.source)) continue;
        accepted.push([row.id, row.head, row.source]);
        if (row.script && /^(?!-)[a-zA-Z0-9:_-]{1,64}$/.test(row.script) && safe(row.script)) {
          proof.set(row.id, 'Vor Übernahme von ' + row.source.slice(0, 12) + ' bestand npm run ' + row.script + ' (Exit 0).');
        }
      }
    } catch (error) { throw unlessSlow(error, Error(moved)); }
  }
  return () => {
    if (!localProject(store, projectId)) throw Error(denied);
    const project = store.project(projectId);
    if (project.path !== path || digest(receipts(store, projectId)) !== digest(saved)) throw Error(moved);
    const cards = store.db.prepare(`SELECT id, title FROM cards WHERE project_id=? AND archived_at IS NULL
      AND id NOT IN (SELECT card_id FROM local_card_trash) ORDER BY position, created_at, id`).all(projectId) as { id: string; title: string }[];
    const columns = store.db.prepare('SELECT id, name, auto_start AS startsAgent FROM columns WHERE project_id=? ORDER BY position, id')
      .all(projectId) as { id: string; name: string; startsAgent: number }[];
    const paused = projectPauseRequested(store, projectId);
    const columnId = manualColumn(columns, store.projectQueue(projectId).state);
    const pending = !validManagerId(repairId) || (cards.some(c => c.id === repairId) &&
      (!accepted.some(([id]) => id === repairId) || !adoptedResultStands(store, repairId)));
    const board: ProjectCheckBoard = {
      ...repairState(repairId, pending),
      key: digest('local', projectId, accepted), title: label(project.name), paused, canRepair: !!columnId && !paused,
      cards: cards.map(({ id, title }) => ({ id, title: label(title), evidence: proof.get(id) ?? '' })),
    };
    return { board, columnId };
  };
}

async function teamRepairPending(remote: Remote, scope: Team, actor: Awaited<ReturnType<Remote['checkoutSession']>>,
  data: CollaborativeTeamBoard, cardId: string) {
  // Only a complete snapshot can distinguish a removed repair from a missing page.
  if (data.totalCards !== data.cards.length || new Set(data.cards.map(c => c.id)).size !== data.cards.length) return true;
  const card = data.cards.find(c => c.id === cardId);
  if (!card) return false;
  if (card.settled !== undefined) return !card.settled;
  // An older team server cannot tell sorting from a change of the work. There every edit opens the card again.
  const result = card.lastResult, last = card.lastMemberRun;
  if (!remote.memberRunForCard || card.runningSince || card.memberRun || !result || result.decision !== 'adopted' ||
      result.outdated || !last || last.runId !== result.runId || last.actorId !== result.memberId ||
      last.state !== 'succeeded' || last.exitCode !== 0 || last.stopRequestedAt) return true;
  // The board's last *ended* run omits cancelled and expired attempts and lacks the card revision.
  const { workspaceId, projectId } = scope;
  const run = await remote.memberRunForCard({ workspaceId, projectId, cardId }, actor);
  if (!run || run.id !== result.runId || run.actorId !== result.memberId || run.state !== 'succeeded' ||
      run.exitCode !== 0 || run.stopRequestedAt || run.codeHidden || run.readOnly) return true;
  return (run.reviewMove?.committedRevision ?? run.phaseMove?.committedRevision ?? run.cardRevision) !== card.revision;
}

async function teamSnapshot(remote: Remote, scope: Team, expectedBinding?: string, repairId?: string) {
  const { workspaceId, projectId, expectedMemberId } = scope;
  const guard = remote.sessionGuard(workspaceId);
  const actor = await remote.checkoutSession(workspaceId);
  const binding = digest('project-check-access', actor.fingerprint);
  if (actor.memberId !== expectedMemberId || (expectedBinding !== undefined && binding !== expectedBinding)) throw Error(denied);
  const access = async () => {
    const { member, projects } = await remote.workspace(workspaceId, actor);
    const project = projects.find(p => p.id === projectId);
    await remote.checkoutSession(workspaceId, actor);
    if (guard?.() === false || member.id !== expectedMemberId || member.revokedAt || !project?.canStartAgent ||
        !project.canReadCode || project.archived) throw Error(denied);
    return project.canAcceptPlan && (member.role === 'owner' || member.role === 'admin');
  };
  await access();
  const data = await remote.board({ ...scope, cards: 'all', results: 'all', ...(validManagerId(repairId) && { focusCardId: repairId }) });
  if (data.truncated) throw Error(moved);
  const base = await remote.teamAgentBase(scope, expectedMemberId);
  const pending = !validManagerId(repairId) || await teamRepairPending(remote, scope, actor, data, repairId);
  const mayCreate = await access();
  const paused = data.projectPauseState !== 'active';
  const columnId = manualColumn(data.columns, data.queueState);
  const adopted = data.adoptedResults ?? data.cards.flatMap(({ id, lastResult }) => lastResult?.decision === 'adopted' ? [{ ...lastResult, cardId: id }] : []);
  const accepted = adopted.map(({ cardId, transferId, runId }) => [cardId, transferId, runId]).sort(([a], [b]) => a!.localeCompare(b!));
  const board: ProjectCheckBoard = {
    ...repairState(repairId, pending),
    binding, key: digest('team', workspaceId, projectId, expectedMemberId, base.kind, base.commit, base.revision, accepted),
    title: label(data.projectName), paused,
    canRepair: mayCreate && data.supportsCardDetails === true && !!columnId && !paused,
    // The coordinator confirms the transfer, but the test output belongs to the sender's device.
    cards: data.cards.map(({ id, title }) => ({ id, title: label(title), evidence: '' })),
  };
  return { board, columnId, access, actor };
}

export function createProjectCheckBoard(store: StudioStore, remote: Remote, changed: (projectId: string, cardId: string) => void) {
  return {
    async read(scope: BoundScope, repairId?: string): Promise<ProjectCheckBoard> {
      const team = teamScope(scope);
      if (team) return (await teamSnapshot(remote, team, scope.binding, repairId)).board;
      const look = async () => store.db.transaction(await localSnapshot(store, scope.projectId, repairId))().board;
      // Somebody can accept a card while Git still answers. Only another look then shows the project as it is.
      return look().catch(error => { if ((error as Error).message !== moved) throw error; return look(); });
    },
    async repair(scope: BoundScope, expectedKey: string, title: string, description: string, idempotencyKey: string,
      current: () => boolean = () => true) {
      if (!current()) throw Error(moved);
      const team = teamScope(scope);
      const projectId = scope.projectId;
      if (!idempotencyKey.trim() || !title.trim() || title.length > 160 || /[\x00-\x1f\x7f]/.test(title) ||
          !description.trim() || !safe(title) || !safe(description)) throw Error(denied);
      title = title.trim();
      const details = checkedCardDetails({ description, priority: 'none' });
      const key = digest('project-check', projectId, team?.workspaceId, team?.expectedMemberId, idempotencyKey);
      if (team) {
        const { board, columnId, access, actor } = await teamSnapshot(remote, team, scope.binding);
        if (!board.canRepair || !columnId || board.key !== expectedKey || !current()) throw Error(moved);
        // A nonempty description requires start_agent again inside the coordinator's creation transaction.
        // manualOnly also excludes the active queue and disables the automatic retry outbox.
        const { cardId } = await remote.createCard({ ...team, columnId, title, details, mutationId: mutationId(key), manualOnly: true }, false, actor);
        if (!await access()) throw Error(denied);
        return { id: cardId, title };
      }
      const snapshot = await localSnapshot(store, projectId);
      const result = store.db.transaction(() => {
        const { board, columnId } = snapshot();
        if (!board.canRepair || !columnId || board.key !== expectedKey || !current()) throw Error(moved);
        requireManualColumn(store, projectId, columnId);
        store.db.exec(`CREATE TABLE IF NOT EXISTS project_check_repairs (
          command TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          request TEXT NOT NULL, card_id TEXT NOT NULL)`);
        const request = digest(expectedKey, title, description);
        const prior = store.db.prepare('SELECT request, card_id AS id FROM project_check_repairs WHERE command=? AND project_id=?')
          .get(key, projectId) as { request: string; id: string } | undefined;
        if (prior) {
          if (prior.request !== request || !board.cards.some(card => card.id === prior.id)) throw Error(moved);
          return { id: prior.id, created: false };
        }
        const { id } = store.createCard({ projectId, columnId, title, description });
        store.db.prepare('INSERT INTO project_check_repairs (command, project_id, request, card_id) VALUES (?,?,?,?)')
          .run(key, projectId, request, id);
        return { id, created: true };
      }).immediate();
      if (result.created) changed(projectId, result.id);
      return { id: result.id, title };
    },
  };
}
