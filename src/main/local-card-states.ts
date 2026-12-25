import type { ProjectSnapshot, Session, SessionState } from '../shared/types';
import { waitingQuestionCards } from './agent-questions';
import { cardWaits } from './card-waits';
import { managerCards, managerGaps } from './manager-action-store';
import { runEnd } from './project-agent-context';
import { modelText } from './project-board-context';
import { memberRunState, NEEDS, runsPausedPrompt, type CardState, type CardStates } from './project-card-states';
import { needsPerson } from './queue-outlook';
import { standstillOf } from './standstills';
import type { StudioStore } from './store';
import { memberReports } from './team-card-states';
import { limitedWorkflows } from './usage-limit-route';
import { limitWaits } from './usage-limit-wait';

const STEPS = { approval: NEEDS.leave, manual: NEEDS.hand, review: NEEDS.look, wireframe: NEEDS.wireframe } as const;

/** What this device recorded about the cards of a project: their order, the last run and what waits for the person. */
export function localCardStates(store: StudioStore, { project, phaseWaits = {}, workflows }: Pick<ProjectSnapshot, 'project' | 'phaseWaits' | 'workflows'>): CardStates {
  const { db } = store, states = new Map<string, { waits: NonNullable<CardState['waits']>; run?: CardState['run']; still?: CardState['still']; needs: string[] }>();
  const of = (id: string) => states.get(id) ?? states.set(id, { waits: [], needs: [] }).get(id)!;
  const need = (id: string, what: string) => { const { needs } = of(id); if (!needs.includes(what)) needs.push(what); };
  for (const [id, waits] of Object.entries(cardWaits(store, project.id))) of(id).waits = waits;

  const reports = memberReports(store, project.id), now = new Date().toISOString(), limits = new Map(limitWaits(db).map(limit => [limit.sessionId, limit]));
  const last = db.prepare(`SELECT s.id, s.card_id AS cardId, s.state, s.exit_code AS exitCode, s.started_at AS startedAt, s.interrupted_at AS interruptedAt FROM sessions s
    WHERE s.project_id = ? AND s.rowid = (SELECT rowid FROM sessions WHERE card_id = s.card_id ORDER BY started_at DESC, rowid DESC LIMIT 1)`).all(project.id) as
    (Pick<Session, 'id' | 'cardId' | 'startedAt' | 'exitCode'> & { state: SessionState; interruptedAt: string | null })[];
  const stands = standstillOf(db, last.filter(run => run.state === 'running').map(run => run.id));
  for (const { id, cardId, state, exitCode, startedAt, interruptedAt } of last) {
    if ((reports.get(cardId)?.createdAt ?? '') > startedAt) continue;
    reports.delete(cardId);
    const limit = limits.get(id), end = state === 'running' ? 'running' : limit ? 'limit' : interruptedAt ? 'interrupted' : runEnd(state, exitCode);
    if (end !== 'finished') of(cardId).run = end;
    if (stands.has(id)) of(cardId).still = stands.get(id);
    if (limit?.ask) need(cardId, NEEDS.limit);
  }
  for (const [id, report] of reports) of(id).run = memberRunState(report, now);

  for (const [id, { kind }] of Object.entries(phaseWaits)) need(id, NEEDS[kind]);
  for (const id of waitingQuestionCards(store, project.id)) need(id, NEEDS.answer);
  for (const [id, { held }] of Object.entries(managerCards(db, project.id))) if (held) need(id, NEEDS.start);
  for (const id of Object.keys(managerGaps(db, project.id))) need(id, NEEDS.look);
  const limited = new Set(db.prepare(limitedWorkflows).pluck().all());
  for (const flow of workflows) if (needsPerson(flow) && !flow.queueReturned && !limited.has(flow.id)) for (const id of flow.cardIds) need(id, STEPS[flow.pauseReason as keyof typeof STEPS]);
  for (const id of db.prepare(`SELECT q.card_id FROM card_qa_reports q WHERE q.project_id = ? AND q.status IN ('failed','error')
    AND q.rowid = (SELECT rowid FROM card_qa_reports WHERE card_id = q.card_id ORDER BY ended_at DESC, rowid DESC LIMIT 1)
    AND NOT EXISTS (SELECT 1 FROM qa_inbox_acknowledgements a WHERE a.project_id = q.project_id AND a.report_id = q.id)`).pluck().all(project.id) as string[]) need(id, NEEDS.check);
  return states;
}

/** Why no agent starts by itself at the moment. */
export function pausedPrompt({ queue, runPause }: Pick<ProjectSnapshot, 'queue' | 'runPause'>): string[] {
  const all = runsPausedPrompt({ runPause }), reason = queue.pauseReason && modelText(queue.pauseReason);
  if (all.length) return all;
  return queue.state === 'paused' ? [`The automatic queue of this project is paused and starts no further card.${reason ? ` Its saved reason: ${JSON.stringify(reason)}` : ''} Cite "board" for that.`] : [];
}
