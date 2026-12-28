import { createHash, randomUUID } from 'node:crypto';
import type { PlanningChange, PlanningInventory } from '../shared/project-planning';
import { TEAM_ORDER_DENIED, TEAM_ORDER_INVALID, TEAM_ORDER_LOCKED } from '../shared/team-run-order';
import { markCardReferences } from './card-reference';
import { ideaDestinations, ideaPlaces, settleIdeaCards } from './idea-columns';
import type { TransferredCard } from './idea-transfer';
import { insertManualRunDependency } from './parallel-runs';
import { withPurpose } from './planning-board-columns';
import { planningDescription, planningTexts } from './planning-description';
import { projectPauseRequested } from './project-pause';
import { sharedTeamTitle } from './sensitive-content';
import type { StudioStore } from './store';
import { arrangeTeamIdeas } from './team-idea-order';
import { dividedTeamIdeas } from './team-idea-split';
import { suspiciousTeamPlanText } from './team-plan-snapshot';
import { acceptTeamWhiteboardPromotion, previewTeamWhiteboardPromotion, readTeamWhiteboard } from './team-whiteboard';
import { requireTeamProjectCapability, teamMemberHasProjectCapability } from './team-workspace';

const changed = 'Team data changed. Reload before retrying.';
type TrelloIdea = { id: string; source_id: string; title: string; description: string; list_name: string | null;
  promoted_at: string | null; card_id: string | null; imported: string | null };

function inventory(store: StudioStore, projectId: string, credential: string, includeDescriptions = false, whole = false) {
  const { db } = store;
  const actor = requireTeamProjectCapability(db, credential, projectId, 'accept_plan');
  if ((actor.role !== 'owner' && actor.role !== 'admin') ||
      !teamMemberHasProjectCapability(db, actor.id, projectId, 'manage_task')) throw Error(TEAM_ORDER_DENIED);

  // SharedIdeaList shows shared Whiteboard text. There is no reliable origin flag
  // for the capture dialog. Never open a local idea or guess matches by title.
  const board = readTeamWhiteboard(store, { projectId, credential, levels: true });
  const columns = db.prepare('SELECT id, name, auto_start, position FROM columns WHERE project_id=? ORDER BY position, id')
    .all(projectId) as { id: string; name: string; auto_start: number }[];
  const { ideaColumns, boardColumns } = ideaDestinations(columns.filter(c => !c.auto_start && !suspiciousTeamPlanText(c.name))
    .map(c => ({ id: c.id, name: sharedTeamTitle(c.name) })));
  const destinations = db.prepare(`SELECT id, column_id, position, content_revision, updated_at, archived_at, completed_at
    FROM cards WHERE project_id=? ORDER BY column_id, position, id`).all(projectId);
  // An individual request or a two-box bundle needs its own separate decision.
  // The promotion receipt also survives the loss of the original card reference.
  const claims = db.prepare(`SELECT node_id AS id, 'approved' AS status FROM team_whiteboard_promotions WHERE project_id=@id
    UNION SELECT node_id, status FROM team_plan_requests WHERE project_id=@id AND status IN ('pending','approved')
    UNION SELECT source_node_id, status FROM team_plan_bundles WHERE project_id=@id AND status IN ('pending','approved')
    UNION SELECT target_node_id, status FROM team_plan_bundles WHERE project_id=@id AND status IN ('pending','approved')
    ORDER BY id, status`).all({ id: projectId }) as { id: string; status: 'pending' | 'approved' }[];
  const pending = new Set(claims.filter(c => c.status === 'pending').map(c => c.id));
  const accepted = new Set(claims.filter(c => c.status === 'approved').map(c => c.id));
  const excluded = { archived: 0, completed: 0, locked: 0 };
  const cards: PlanningInventory['cards'] = [], bytes = new Map<string, number>(), texts = new Map<string, string>();
  const describe = (id: string, text: string) => { bytes.set(id, Buffer.byteLength(text)); if (includeDescriptions) texts.set(id, text); };
  for (const node of board.nodes) {
    // A place for ideas, not one of them.
    if (node.subBoard) continue;
    if (node.reference?.kind === 'card' || node.linkedTask || accepted.has(node.id)) {
      excluded.completed++;
    } else if (node.planState !== 'draft' || (node.shape !== 'card' && node.shape !== 'step') ||
        node.reference || node.sourceIdeaId || node.localAttachment || node.materialUrl || node.contentKind !== 'plain' ||
        pending.has(node.id) || suspiciousTeamPlanText(node.title)) {
      excluded.locked++;
    } else {
      cards.push({ id: node.id, title: sharedTeamTitle(node.title), columnId: 'ideas', column: 'Whiteboard',
        priority: 'none', after: [] });
      describe(node.id, node.description);
    }
  }
  const paused = projectPauseRequested(store, projectId);
  const queue = store.projectQueue(projectId);
  const canApply = !paused && queue.state !== 'running' && ideaColumns.length > 0;
  const reads = teamMemberHasProjectCapability(db, actor.id, projectId, 'start_agent'), canPlan = canApply && reads;
  const hash = createHash('sha256').update(JSON.stringify(['team-ideas', actor.workspaceId, actor.id, actor.role,
    projectId, board.revision, board.nodes, claims, columns, destinations, paused, queue.state, queue.updatedAt, canPlan]));
  const sources = db.prepare(`SELECT t.id, t.source_id, t.title, t.description, t.list_name, t.actor_id, t.created_at,
      t.promoted_at, t.card_id, i.card_id AS imported
    FROM team_trello_ideas t LEFT JOIN trello_imports i ON i.project_id=t.project_id AND i.source_id=t.source_id
    WHERE t.project_id=? ORDER BY t.rowid`);
  const trello = new Map<string, TrelloIdea>();
  const boardIds = new Set(board.nodes.map(node => node.id)), divided = dividedTeamIdeas(db, projectId);
  for (const row of sources.iterate(projectId) as Iterable<TrelloIdea>) {
    hash.update(JSON.stringify(row));
    // Its two parts stand for the original. It is no confirmed transfer.
    if (divided.has(row.id)) { excluded.locked++; continue; }
    if (row.promoted_at || row.card_id || row.imported) { excluded.completed++; continue; }
    if (boardIds.has(row.id)) throw Error(TEAM_ORDER_INVALID);
    if (suspiciousTeamPlanText(row.title) || (row.list_name && suspiciousTeamPlanText(row.list_name))) {
      excluded.locked++;
      continue;
    }
    trello.set(row.id, row);
    cards.push({ id: row.id, title: sharedTeamTitle(row.title), columnId: 'ideas',
      column: row.list_name ? sharedTeamTitle(row.list_name) : 'Trello', priority: 'none', after: [] });
    describe(row.id, row.description);
  }
  const { textLimit, sizeOf } = planningTexts(bytes);
  // Whoever may not read the texts learns nothing about them, not even their size.
  for (const card of cards) Object.assign(card, whole && { size: reads ? sizeOf(card.id) : 0 },
    includeDescriptions && planningDescription(texts.get(card.id)!, whole ? textLimit : undefined));
  const result = { cards: arrangeTeamIdeas(db, projectId, cards), ...(whole && { textLimit }), ideaColumns, digest: hash.digest('hex'), excluded, canPlan, canApply };
  if (includeDescriptions && Buffer.byteLength(JSON.stringify(result)) > 32 * 1024 * 1024)
    throw Error(TEAM_ORDER_INVALID);
  return { trello, actorId: actor.id, boardColumns, result, canDraft: !paused && reads };
}

/** projectPlanningData validates the selected DAG and holds the write lock across every promotion and link. */
export function teamIdeaPlanning(store: StudioStore, projectId: string, change: PlanningChange,
  credential: string): PlanningInventory {
  if (change.source !== 'ideas') throw Error(TEAM_ORDER_INVALID);
  const quoted = change.action === 'apply' && change.edits.some(edit => edit.passage);
  const { result: before, trello, actorId, boardColumns, canDraft } = change.action === 'read' ?
    inventory(store, projectId, credential, change.includeDescriptions, change.whole) : inventory(store, projectId, credential, quoted, quoted);
  // An older app expects exactly the fields it knows.
  if (change.action === 'read') return { ...before, ...(change.taskDraft && { canPlan: canDraft }),
    ...(change.sorting && { boardColumns: withPurpose(store.db, projectId, boardColumns) }) };
  if (!before.canApply) throw Error(TEAM_ORDER_LOCKED);
  if (change.digest !== before.digest) throw Error(changed);
  const eligible = new Set(before.cards.map(c => c.id));
  if (!store.db.inTransaction || !change.confirmed || !change.reorder ||
      !before.ideaColumns.some(c => c.id === change.columnId) || change.edits.some(e => !eligible.has(e.id) ||
        e.area && suspiciousTeamPlanText(e.area)))
    throw Error(TEAM_ORDER_INVALID);
  const placeOf = ideaPlaces(change, boardColumns, before.cards, quoted ? inventory(store, projectId, credential, true).result.cards : []);
  const ids = new Map<string, string>();
  const mark = store.db.prepare(`UPDATE team_trello_ideas SET card_id=?, promoted_by=?, promoted_at=?
    WHERE project_id=? AND id=? AND source_id=? AND card_id IS NULL AND promoted_at IS NULL`);
  const link = store.db.prepare('INSERT INTO trello_imports (project_id, source_id, card_id, imported_at) VALUES (?,?,?,?)');
  const stamp = new Date().toISOString();
  for (const edit of change.edits) {
    const source = trello.get(edit.id);
    if (source) {
      // The model receives an optional excerpt. The card receives the full confirmed text.
      const card = store.createCard({ projectId, columnId: placeOf(edit), title: source.title,
        description: source.description, priority: edit.priority });
      if (edit.area) store.updateCard({ id: card.id, planningArea: edit.area });
      if (mark.run(card.id, actorId, stamp, projectId, source.id, source.source_id).changes !== 1) throw Error(changed);
      link.run(projectId, source.source_id, card.id, stamp);
      ids.set(edit.id, card.id);
      continue;
    }
    const target = { credential, projectId, nodeId: edit.id, targetColumnId: placeOf(edit) };
    const preview = previewTeamWhiteboardPromotion(store, target);
    const receipt = acceptTeamWhiteboardPromotion(store, { ...target,
      mutationId: randomUUID(), previewToken: preview.previewToken });
    if (receipt.repeated || receipt.nodeId !== edit.id) throw Error(changed);
    ids.set(edit.id, receipt.cardId);
    if (edit.priority !== 'none' || edit.area) store.updateCard({ id: receipt.cardId, priority: edit.priority,
      ...(edit.area && { planningArea: edit.area }) });
  }
  for (const edit of change.edits) for (const parent of edit.after)
    insertManualRunDependency(store, ids.get(edit.id)!, ids.get(parent)!);
  markCardReferences(store, change.edits.flatMap(edit => edit.reference ? ids.get(edit.id)! : []));
  const created = [...ids.values()];
  settleIdeaCards(store, change, placeOf, ids);
  // The state of each card right now is what an undo compares with.
  const revision = store.db.prepare('SELECT content_revision FROM cards WHERE id=?').pluck();
  const rows = change.edits.map(({ id, reference, after }): TransferredCard => {
    const cardId = ids.get(id)!;
    return { ideaId: id, cardId, updatedAt: store.card(cardId).updatedAt, revision: revision.get(cardId) as number, reference: !!reference,
      after: after.map(parent => ids.get(parent)!) };
  });
  store.db.prepare(`INSERT INTO team_idea_transfers(project_id,actor_id,transferred_at,rows_json) VALUES(?,?,?,?)
    ON CONFLICT(project_id) DO UPDATE SET actor_id=excluded.actor_id, transferred_at=excluded.transferred_at, rows_json=excluded.rows_json`)
    .run(projectId, actorId, new Date().toISOString(), JSON.stringify(rows));
  return { ...inventory(store, projectId, credential).result, created: created.length, cardIds: created };
}
