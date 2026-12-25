import { SILENT_MINUTES, type EventKind, type EventNoticeTarget } from '../shared/event-notices';
import { finishedCard } from '../shared/queue-cards';
import { freeCards } from './card-waits';
import { projectPauseRequested } from './project-pause';
import type { FinishedProposal } from './project-planning-service';
import { IDLE_QUEUE_RESTART_PAUSE_REASON, IDLE_RECONNECT_PAUSE_REASON } from './queue-activations';
import type { StudioStore } from './store';
import { teamStandstills } from './team-standstills';
import { teamLooks } from './team-chat-watch';
import { returnedQueueRuns } from './queue-holds';
import { limitedQueues, limitedWorkflows } from './usage-limit-route';
import { undecidedLimits } from './usage-limit-wait';

export interface NoticeSource {
  key: string;
  projectId: string;
  projectName: string;
  title: string;
  at: string;
  agentId: string | null;
  /** The cards behind this event. They connect a failed run with the workflow it stopped. */
  cards: string[];
  open: EventNoticeTarget;
  /** The same event under its own kind. Whoever hears about that one is not told twice. */
  same?: { kind: EventKind; key: string };
}
type Row = { id: string; projectId: string; projectName: string; title: string; at: string; agentId: string | null; cardId: string };

const LIMIT = 200;
/** The person chose these pauses, or the queue continues without them. */
const OWN_PAUSES = ['Vom Nutzer pausiert', 'Projektweite sichere Pause', IDLE_QUEUE_RESTART_PAUSE_REASON, IDLE_RECONNECT_PAUSE_REASON];

/** Saved facts only. `since` limits finished events, everything else describes what is true right now. */
export function noticeSources(store: StudioStore, kind: EventKind, since: string, now: Date, plans: ReadonlySet<string>,
  proposals: readonly FinishedProposal[]): NoticeSource[] {
  // After a transfer the local project is only a private backup.
  const moved = store.db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'project_team_transfers'").get()
    ? 'AND NOT EXISTS (SELECT 1 FROM project_team_transfers t WHERE t.project_id = p.id AND t.remote_id IS NOT NULL)' : '';
  const read = (columns: string, from: string, where: string, ...values: unknown[]) => store.db.prepare(
    `SELECT p.id AS projectId, p.name AS projectName, ${columns} FROM ${from} WHERE ${where} ${moved} ORDER BY at DESC LIMIT ${LIMIT}`).all(...values) as Row[];
  const card = (row: Row, key: string, open: EventNoticeTarget['kind'] = 'card', openId = `card:${row.cardId}`): NoticeSource => ({
    key, projectId: row.projectId, projectName: row.projectName, title: row.title, at: row.at, agentId: row.agentId, cards: [row.cardId],
    open: { kind: open, id: openId, projectId: row.projectId, sourceId: row.cardId } });
  const runs = `sessions s JOIN projects p ON p.id = s.project_id JOIN cards c ON c.id = s.card_id AND c.project_id = p.id AND c.archived_at IS NULL`;
  const run = (at: string) => `s.id, c.title, ${at} AS at, s.agent_id AS agentId, c.id AS cardId`;

  switch (kind) {
    case 'question':
      return read(`q.id, c.title, q.asked_at AS at, s.agent_id AS agentId, c.id AS cardId`, `${runs} JOIN agent_questions q ON q.session_id = s.id`,
        "q.delivery = 'open' AND q.answer_id IS NULL AND s.state = 'running'").map((row) => card(row, `question:${row.id}`));
    case 'crash':
      // An interrupted run belongs to a closed app. The inbox lists it after the next start.
      // A run of a workflow counts once the workflow knows about it. Until then it may still turn out to be a usage limit.
      return read(run('s.ended_at'), runs, `s.state = 'failed' AND s.ended_at >= ? AND s.interrupted_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM workflow_progress w WHERE w.session_id = s.id AND w.state = 'running')`, since)
        .map((row) => card(row, `crash:${row.id}`));
    case 'free': {
      const free = freeCards(store);
      return read('c.id, c.title, c.updated_at AS at, NULL AS agentId, c.id AS cardId', 'cards c JOIN projects p ON p.id = c.project_id',
        'c.id IN (SELECT value FROM json_each(?))', JSON.stringify([...free.keys()])).map((row) => card({ ...row, at: free.get(row.cardId)! }, `free:${row.id}`));
    }
    case 'done':
      return read(run('s.ended_at'), runs, "s.state = 'exited' AND s.ended_at >= ?", since).map((row) => card(row, `done:${row.id}`, 'card', `look:${row.id}`));
    case 'silent':
      return read(run('COALESCE(s.last_output_at, s.started_at)'), runs, `s.state = 'running' AND COALESCE(s.last_output_at, s.started_at) <= ?
        AND NOT EXISTS (SELECT 1 FROM agent_questions q WHERE q.session_id = s.id AND q.delivery = 'open' AND q.answer_id IS NULL)`,
      new Date(now.getTime() - SILENT_MINUTES * 60_000).toISOString()).map((row) => card(row, `silent:${row.id}:${row.at}`))
        .concat(teamStandstills(store.db).map(({ runId, workspaceId, projectId, memberId, title, at }) => ({ key: `team-silent:${runId}:${at}`, projectId, projectName: '', title, at, agentId: null, cards: [],
          open: { kind: 'manager', id: `team-silent:${runId}`, projectId, sourceId: projectId, team: { workspaceId, expectedMemberId: memberId } } })));
    case 'check': {
      const inProject = 'JOIN cards c ON c.id = x.card_id AND c.archived_at IS NULL JOIN projects p ON p.id = c.project_id';
      return [
        ...read('x.id, c.title, x.ended_at AS at, NULL AS agentId, c.id AS cardId', `card_qa_reports x ${inProject}`,
          `x.status IN ('failed', 'error') AND x.ended_at >= ?
          AND NOT EXISTS (SELECT 1 FROM qa_inbox_acknowledgements a WHERE a.project_id = p.id AND a.report_id = x.id)`, since)
          .map((row) => card(row, `check:qa:${row.id}`, 'qa', `qa:${row.id}`)),
        ...read('x.id, c.title, x.ended_at AS at, NULL AS agentId, c.id AS cardId', `integration_test_runs x ${inProject}`,
          "x.state = 'failed' AND x.ended_at >= ?", since).map((row) => card(row, `check:test:${row.id}`)),
      ];
    }
    case 'report': {
      const found = (row: Row, key: string): NoticeSource => ({ ...card(row, key), title: row.projectName, cards: [], open: { kind: 'manager', id: `manager:${row.projectId}`, projectId: row.projectId, sourceId: row.projectId } });
      return [
        ...read("r.id, '' AS title, r.ended_at AS at, NULL AS agentId, '' AS cardId", 'manager_watch_reports r JOIN projects p ON p.id = r.project_id',
          "r.state = 'done' AND r.origin <> 'notice' AND r.attention > 0 AND r.seen = 0 AND r.ended_at >= ?", since).map(row => found(row, `report:${row.id}`)),
        ...(read("k.key AS id, c.title, r.ended_at AS at, s.agent_id AS agentId, c.id AS cardId, json_extract(h.value, '$.kind') AS kind",
          `manager_watch_reports r JOIN projects p ON p.id = r.project_id JOIN json_each(r.result_json, '$.hints') h JOIN run_standstills k ON k.key = json_extract(h.value, '$.key')
          JOIN sessions s ON s.id = k.session_id JOIN cards c ON c.id = s.card_id AND c.archived_at IS NULL`,
          "r.state = 'done' AND r.origin = 'notice' AND r.seen = 0 AND k.ended_at IS NULL AND r.ended_at >= ?", since) as Array<Row & { kind: EventKind }>)
          .map(row => ({ ...found(row, `report:${row.id}`), title: row.title, cards: [row.cardId], same: { kind: row.kind, key: row.id } })),
        ...read("w.question AS id, '' AS title, w.next_at AS at, NULL AS agentId, '' AS cardId", 'manager_watch w JOIN projects p ON p.id = w.project_id', "w.state = 'asks'")
          .map(row => found(row, `report:${row.id}:${row.projectId}`)),
        ...teamLooks(store, since).map(({ workspaceId, projectId, memberId, at }): NoticeSource => ({ key: `team-report:${projectId}:${at}`, projectId, projectName: '', title: '', at, agentId: null, cards: [],
          open: { kind: 'manager', id: `team-report:${projectId}`, projectId, sourceId: projectId, team: { workspaceId, expectedMemberId: memberId } } })),
      ];
    }
    case 'plan':
      return [...proposals.map(({ id, projectId, projectName = '', source, team, agentId, at }): NoticeSource => ({
        key: `proposal:${id}`, projectId, projectName, title: '', at, agentId, cards: [],
        open: { kind: 'proposal', id: `proposal:${id}`, projectId, sourceId: source ?? 'board', ...(team && { team }) } })),
      ...read("r.id, r.request AS title, r.created_at AS at, NULL AS agentId, '' AS cardId", 'reviewed_plans r JOIN projects p ON p.id = r.project_id',
        "r.state = 'open' AND r.id IN (SELECT value FROM json_each(?))", JSON.stringify([...plans])).map((row) => ({ ...card(row, `plan:${row.id}`),
        cards: [], open: { kind: 'plan' as const, id: `plan:${row.id}`, projectId: row.projectId, sourceId: row.id } }))];
    case 'waiting': {
      const paused = (row: Row) => projectPauseRequested(store, row.projectId);
      const flows = read("w.id, w.name AS title, w.updated_at AS at, NULL AS agentId, '' AS cardId", 'workflows w JOIN projects p ON p.id = w.project_id',
        `w.state = 'paused' AND NOT EXISTS (SELECT 1 FROM queue_run_skips k WHERE k.workflow_id = w.id) AND w.id NOT IN (${limitedWorkflows}) AND w.id NOT IN (${returnedQueueRuns})`).filter((row) => !paused(row)).flatMap((row) => {
        const flow = store.workflow(row.id);
        // Pausing or stopping a run also leaves the step for review. The person already knows about that.
        const stopped = flow.pauseReason === 'review' && store.workflowProgress(flow.id, flow.currentStep)
          .every((step) => step.state !== 'needs_review' || Boolean(step.sessionId) && store.session(step.sessionId!).state === 'stopped');
        if (finishedCard(flow)) {
          const done = store.card(flow.cardIds[0]!);
          return done.archivedAt ? [] : [{ ...card({ ...row, title: done.title, cardId: done.id }, `waiting:look:${row.id}`, 'card', `look:${row.id}`) }];
        }
        return (flow.pauseReason === 'user' || stopped) && !flow.startError ? [] : [{ ...card(row, `waiting:workflow:${row.id}:${flow.currentStep}`), cards: flow.cardIds,
          open: { kind: 'workflow' as const, id: `workflow:${row.id}`, projectId: row.projectId, sourceId: row.id } }];
      });
      const open = new Set(flows.map((flow) => flow.open.sourceId));
      const queues = (read("COALESCE(q.active_workflow_id, '') AS id, COALESCE(q.pause_reason, '') AS title, q.updated_at AS at, NULL AS agentId, '' AS cardId",
        'project_queues q JOIN projects p ON p.id = q.project_id', `q.state = 'paused' AND q.project_id NOT IN (${limitedQueues})`))
        // The workflow in front of the queue already says what is needed.
        .filter((row) => !paused(row) && !open.has(row.id) && !OWN_PAUSES.some((reason) => row.title.startsWith(reason)))
        .map((row): NoticeSource => ({ ...card(row, `waiting:queue:${row.projectId}`), title: row.projectName, cards: row.id ? store.workflow(row.id).cardIds : [],
          open: { kind: 'queue', id: `queue:${row.projectId}`, projectId: row.projectId, sourceId: row.projectId } }));
      const limits = read('q.session_id AS id, q.title, q.reached_at AS at, q.agent_id AS agentId, q.card_id AS cardId',
        `(${undecidedLimits}) q JOIN projects p ON p.id = q.project_id`, '1').filter((row) => !paused(row)).map((row) => card(row, `waiting:limit:${row.id}`));
      return [...flows, ...queues, ...limits];
    }
  }
}
