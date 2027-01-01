import type { CardRunGate } from '../shared/parallel-runs';
import { finishedColumnName } from '../shared/review-destination';
import type { CardWait, CardWaitChange, CardWaitRelease, CardWaitReleased } from '../shared/card-waits';
import { isCardReference } from './card-reference-lock';
import { dropRelease, handFinish, saveRelease } from './card-releases';
import { SPLIT_CYCLE } from './run-dependency-query';
import { cardSessionOccupied } from './local-session-occupancy';
import { cardRunDependencies, cardRunGate, pendingWorkflowEdges, runDependencyRows, setCardRunDependencies,
  type RunDependencyRow } from './parallel-runs';
import type { StudioStore } from './store';
import { workflowPrerequisites } from './team-workflow-progress';

const shared = (store: StudioStore, projectId: string) => !!store.db.prepare('SELECT 1 FROM team_projects WHERE project_id=?').get(projectId);

/** The runner checks actual Git history just before launch. The board and the
 * free-card notice only need to know that an earlier task in this exact step
 * finished in its own copy, and both cards are still on the route. An adoption
 * removes the first card from that set even though its history is retained. */
function worktreeInput(store: StudioStore) {
  return store.db.prepare(`SELECT 1 FROM workflows w
    JOIN workflow_progress child ON child.workflow_id=w.id AND child.step_index=w.current_step
      AND child.card_id=@child AND child.state='pending'
    JOIN workflow_progress parent ON parent.workflow_id=w.id AND parent.step_index=w.current_step
      AND parent.card_id=@parent AND parent.state='complete'
    JOIN sessions s ON s.id=parent.session_id AND s.project_id=w.project_id AND s.card_id=parent.card_id
    WHERE w.project_id=@project AND w.state IN ('running','paused') AND s.worktree_path<>''
      AND s.state='exited' AND s.exit_code=0
      AND s.id=(SELECT id FROM sessions WHERE card_id=parent.card_id ORDER BY started_at DESC, rowid DESC LIMIT 1)
      AND child.card_id IN (SELECT value FROM json_each(w.card_ids_json))
      AND parent.card_id IN (SELECT value FROM json_each(w.card_ids_json))
      AND NOT EXISTS (SELECT 1 FROM team_projects WHERE project_id=w.project_id)
      AND NOT EXISTS (SELECT 1 FROM workflow_plan_members m WHERE m.workflow_id=w.id)
      AND NOT EXISTS (SELECT 1 FROM queue_runs q WHERE q.workflow_id=w.id)
    LIMIT 1`);
}

/** What every card of a project waits for. Cards without a prerequisite are left out. */
export function cardWaits(store: StudioStore, projectId: string): Record<string, CardWait[]> {
  const ids = store.db.prepare('SELECT id FROM cards WHERE project_id=? AND id NOT IN (SELECT card_id FROM local_card_trash)')
    .pluck().all(projectId) as string[];
  const waits = new Map<string, CardWait[]>();
  const of = (id: string) => waits.get(id) ?? waits.set(id, []).get(id)!;
  const memberName = store.db.prepare('SELECT display_name FROM team_members WHERE id=?').pluck();
  const titles = store.db.prepare('SELECT title, content_revision AS revision FROM cards WHERE id=?');
  // An open plan decides on its own when the next card may start.
  for (const edge of pendingWorkflowEdges(store.db, ids)) if (edge.prerequisite && !of(edge.child).some(item => item.cardId === edge.prerequisite)) {
    const { title, revision } = titles.get(edge.prerequisite) as { title: string; revision: number };
    of(edge.child).push({ cardId: edge.prerequisite, title, source: 'plan', state: 'open', revision });
  }
  // The same goes for the steps a team takes together. Its confirmation decides, not the finished card.
  const steps = new Map(workflowPrerequisites(store.db, ids).map(step => [step.child + '/' + step.parent, step]));
  let worktree: ReturnType<typeof worktreeInput> | undefined;
  const links = new Map<string, RunDependencyRow[]>();
  for (const row of runDependencyRows(store, ids)) links.set(row.child_card_id, [...links.get(row.child_card_id) ?? [], row]);
  for (const [id, rows] of links) {
    const { items, coordination } = cardRunDependencies(store, id, rows);
    items.forEach((item, index) => {
      if (of(id).some(known => known.cardId === item.prerequisiteCardId)) return;
      const reason = coordination.get(item.prerequisiteCardId), step = steps.get(id + '/' + item.prerequisiteCardId);
      const hand = step ? undefined : item.hand, released = hand?.releasedAt;
      // Only display this receipt for withdrawal. It cannot satisfy a cyclic prerequisite.
      const heldRelease = !step && reason === SPLIT_CYCLE ? handFinish(store, rows[index]!)?.releasedAt : null;
      const done = released || (step ? !!step.confirmation && (item.status === 'workflow' || item.status === 'approved' || !!step.manual && item.source === 'manual' && !reason)
        : item.status !== 'blocked');
      const review = !step && item.status === 'workflow' && (worktree ??= worktreeInput(store))
        .get({ project: projectId, child: id, parent: item.prerequisiteCardId });
      of(id).push({ cardId: item.prerequisiteCardId, title: item.prerequisiteTitle, source: step ? 'plan' : item.source,
        ...(rows[index]!.hold_only ? { holdOnly: true as const } : {}),
        ...(review ? { reviewInWorkflow: true as const } : {}),
        state: done ? 'done' : hand ? 'confirm' : 'open', revision: rows[index]!.content_revision,
        ...(heldRelease && { releasedAt: heldRelease }),
        ...(released && item.status === 'released' && { releasedAt: released, ...(hand.by && { by: memberName.get(hand.by) as string }) }),
        ...(item.approvalNote && { approval: item.approvalNote }), ...(!done && hand?.again && { again: true }), ...(reason && { reason }) });
    });
  }
  return Object.fromEntries(waits);
}

/** Cards of this device that waited, wait for nothing any more and were not started yet. Each with the moment of the last proof or release. */
export function freeCards(store: StudioStore): Map<string, string> {
  const projects = store.db.prepare('SELECT id FROM projects').pluck().all() as string[];
  const ahead = store.db.prepare(`SELECT c.id, col.name AS stage, c.updated_at AS changed FROM cards c JOIN columns col ON col.id=c.column_id
    WHERE c.project_id=? AND c.archived_at IS NULL AND c.completed_at IS NULL AND NOT EXISTS (SELECT 1 FROM sessions WHERE card_id=c.id)
      AND NOT EXISTS (SELECT 1 FROM team_member_runs r JOIN team_member_start_scopes s ON s.run_id=r.id WHERE r.card_id=c.id)
      AND NOT EXISTS (SELECT 1 FROM card_references WHERE id=c.id)`);
  const moment = store.db.prepare(`SELECT max(at) FROM (SELECT released_at AS at FROM card_dependency_releases WHERE child_card_id=@id
    UNION ALL SELECT approved_at FROM card_dependency_approvals_v2 WHERE child_card_id=@id
    UNION ALL SELECT ended_at FROM sessions WHERE card_id IN (SELECT value FROM json_each(@first)))`).pluck();
  const free = new Map<string, string>();
  for (const project of projects) {
    const waits = cardWaits(store, project);
    for (const card of ahead.all(project) as { id: string; stage: string; changed: string }[]) {
      const own = waits[card.id];
      if (!own || finishedColumnName(card.stage) || own.some(wait => wait.state !== 'done' || wait.reviewInWorkflow)) continue;
      free.set(card.id, moment.get({ id: card.id, first: JSON.stringify(own.map(wait => wait.cardId)) }) as string | null ?? card.changed);
    }
  }
  return free;
}

/** Changes a single link, so a list someone looked at for a while never replaces a newer one. */
export function changeCardWait(store: StudioStore, input: CardWaitChange): CardRunGate {
  if (typeof input?.cardId !== 'string' || typeof input.prerequisiteCardId !== 'string' || typeof input.waits !== 'boolean') throw new Error('Zuerst eine Karte auswählen.');
  return store.db.transaction(() => {
    // The editor owns the original links, never the projected endpoints of a split.
    const chosen = runDependencyRows(store, [input.cardId], false, false).filter(row => row.source === 'manual').map(row => row.prerequisite_id);
    if (chosen.includes(input.prerequisiteCardId) === input.waits) return cardRunGate(store, input.cardId);
    return setCardRunDependencies(store, { cardId: input.cardId, prerequisiteCardIds: input.waits
      ? [...chosen, input.prerequisiteCardId] : chosen.filter(id => id !== input.prerequisiteCardId) });
  }).immediate();
}

/** The short confirmation behind a card finished by hand, for a project of this device alone. A team saves its own, see `team-card-releases`. All named cards are released together or none. Nothing is started. */
export function releaseCardWaits(store: StudioStore, input: CardWaitRelease): CardWaitReleased {
  if (typeof input?.prerequisiteCardId !== 'string' || !Number.isSafeInteger(input.revision) || typeof input.released !== 'boolean' ||
      !Array.isArray(input.cardIds) || !input.cardIds.length || input.cardIds.some(id => typeof id !== 'string') ||
      new Set(input.cardIds).size !== input.cardIds.length) throw new Error('Die Freigabe ist unvollständig. Bitte erneut versuchen.');
  return store.db.transaction(() => {
    const first = store.card(input.prerequisiteCardId);
    if (shared(store, first.projectId)) throw new Error('In einem Teamprojekt gibt das Team die Karte frei.');
    const free: string[] = [];
    for (const cardId of input.cardIds) {
      const link = runDependencyRows(store, [cardId]).find(row => row.prerequisite_id === first.id);
      if (!link) throw new Error(`„${store.card(cardId).title}“ wartet nicht mehr auf „${first.title}“.`);
      if (link.hold_only) throw new Error(link.split_block ?? 'Prüfe zuerst die Aufteilung.');
      if (!input.released) { dropRelease(store.db, cardId, first.id); continue; }
      if (link.content_revision !== input.revision) throw new Error(`„${first.title}“ wurde inzwischen geändert. Bitte noch einmal prüfen.`);
      if (isCardReference(store.db, first.id)) throw new Error(`„${first.title}“ ist eine Referenz und liefert kein Ergebnis.`);
      if (cardSessionOccupied(store.db, first.id)) throw new Error(`An „${first.title}“ läuft noch ein Agent.`);
      const { items, coordination } = cardRunDependencies(store, cardId, [link]);
      const reason = coordination.get(first.id), item = items[0]!;
      if (reason) throw new Error(reason);
      if (item.status !== 'blocked') throw new Error(`„${store.card(cardId).title}“ ist für „${first.title}“ bereits frei.`);
      if (!item.hand) throw new Error(`„${first.title}“ ist noch nicht erledigt.`);
      saveRelease(store.db, link);
      if (!waiting(store, cardId)) free.push(cardId);
    }
    return { projectId: first.projectId, free };
  }).immediate();
}

const waiting = (store: StudioStore, cardId: string) => pendingWorkflowEdges(store.db, [cardId]).length > 0 ||
  cardRunDependencies(store, cardId).items.some(item => item.status === 'blocked');
