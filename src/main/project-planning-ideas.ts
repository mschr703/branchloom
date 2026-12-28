import { createHash } from 'node:crypto';
import type { PlanningCard, PlanningChange, PlanningChoice, PlanningEdit, PlanningInventory } from '../shared/project-planning';
import { planningTextLimit } from '../shared/project-planning';
import { TEAM_ORDER_INVALID, TEAM_ORDER_LOCKED } from '../shared/team-run-order';
import { markCardReferences } from './card-reference';
import { linkedDescription, planningDescription } from './planning-description';
import { ideaDestinations, ideaPlaces, settleIdeaCards } from './idea-columns';
import { divideIdea, divisiblePassages } from './idea-division';
import { arrangedIdeas } from './idea-order';
import { ideaSplitRoles } from './idea-split';
import { linkSynthesisSourcesToCard } from './ideas';
import { insertManualRunDependency } from './parallel-runs';
import { withPurpose } from './planning-board-columns';
import { projectPauseRequested } from './project-pause';
import { knownChoices } from './project-planning-held';
import type { StudioStore } from './store';

const changed = 'Team data changed. Reload before retrying.';
type Source = {
  id: string; title: string; body: string; updated_at: string; card_id: string | null;
  synthesis_sources_json: string; merged: string | null; reference_kind: string | null;
  plan_state: string | null; placed_card: string | null; placed: string | null;
};
type Import = { idea_id: string; source_body: string | null; card_id: string | null };

function inventory(store: StudioStore, projectId: string, includeDescriptions = false, whole = true) {
  const { db } = store;
  const queue = store.projectQueue(projectId);
  const paused = projectPauseRequested(store, projectId);
  const columns = db.prepare('SELECT id, name, auto_start, position FROM columns WHERE project_id=? ORDER BY position, id')
    .all(projectId) as { id: string; name: string; auto_start: number }[];
  const { ideaColumns, boardColumns } = ideaDestinations(columns.filter(c => !c.auto_start).map(({ id, name }) => ({ id, name })));
  // Bind the entire append destination once. Single-card conversion previews would rescan a growing column per idea.
  const board = db.prepare('SELECT id, column_id, position, title, updated_at, archived_at, completed_at, content_revision ' +
    'FROM cards WHERE project_id=? ORDER BY column_id, position, id').all(projectId);
  const canApply = !paused && queue.state !== 'running' && ideaColumns.length > 0;
  const digest = createHash('sha256').update(JSON.stringify(['ideas', projectId, paused, queue.state, queue.updatedAt, columns, board]));
  const imported = new Map<string, Import>();
  const ambiguous = new Set<string>();
  const sources = db.prepare('SELECT t.idea_id, t.source_id, t.source_body, t.source_title, c.card_id ' +
    'FROM trello_idea_imports t LEFT JOIN trello_imports c ON c.project_id=t.project_id AND c.source_id=t.source_id ' +
    'WHERE t.project_id=? ORDER BY t.source_id');
  for (const source of sources.iterate(projectId) as Iterable<Import>) {
    digest.update(JSON.stringify(source));
    if (imported.has(source.idea_id)) ambiguous.add(source.idea_id);
    imported.set(source.idea_id, source);
  }

  const rows = db.prepare('SELECT i.id, i.title, i.body, i.category, i.updated_at, i.card_id, i.synthesis_sources_json, ' +
    'm.idea_id AS merged, n.id AS placed, n.reference_kind, n.plan_state, n.card_id AS placed_card, ' +
    'n.content_revision, n.updated_at AS placed_at FROM ideas i ' +
    "LEFT JOIN idea_match_links m ON m.project_id=i.project_id AND m.source_kind='idea' AND m.source_id=i.id " +
    'LEFT JOIN whiteboard_nodes n ON n.project_id=i.project_id AND n.idea_id=i.id ' +
    'WHERE i.project_id=? ORDER BY i.created_at, i.id');
  const splits = ideaSplitRoles(db, projectId);
  // Kept out of the digest, so choices that were saved before stay valid.
  const collecting = new Set(db.prepare('SELECT idea_id FROM idea_match_links WHERE project_id=?').pluck().all(projectId));
  const excluded = { archived: 0, completed: 0, locked: 0 };
  const open = new Map<string, Source>();
  const cards: PlanningInventory['cards'] = [], bytes = new Map<string, number>();
  for (const row of rows.iterate(projectId) as Iterable<Source>) {
    digest.update(JSON.stringify(row));
    if (row.card_id || row.placed_card || row.reference_kind === 'idea' && row.plan_state === 'accepted') {
      excluded.completed++;
      continue;
    }
    const source = imported.get(row.id);
    // A synthesis can absorb other notes. Preserve its separate source-by-source confirmation.
    if (row.merged || row.synthesis_sources_json !== '[]' || ambiguous.has(row.id) || source?.card_id) {
      excluded.locked++;
      continue;
    }
    // Read only the metadata suffix recorded by the importer, never text typed into the local note.
    const split = splits.get(row.id);
    const origin = split && split.role !== 'source' ? imported.get(split.sourceId) : source;
    const list = origin?.source_body?.match(/(?:^|\n\n)Trello-Liste: ([^\r\n]+)(?:\nTrello-Labels: [^\r\n]*)?$/u)?.[1]?.trim();
    open.set(row.id, row);
    const body = list && source?.source_body === row.body ? row.body.replace(/(?:^|\n\n)Trello-Liste: [^\r\n]+(?:\nTrello-Labels: [^\r\n]*)?$/u,'') : row.body;
    const shown = includeDescriptions ? planningDescription(body, whole ? planningTextLimit : undefined) : {};
    const card: PlanningCard = { id: row.id, title: row.title, columnId: 'ideas', column: list || 'Ideenraum', priority: 'none', after: [], ...shown };
    bytes.set(row.id, Buffer.byteLength(row.body));
    const passages = row.placed || split || collecting.has(row.id) ? undefined : divisiblePassages({ ...card, ...linkedDescription(body, shown) });
    cards.push({ ...card, ...(passages && { passages }) });
  }
  // These texts never travel, so no sum shortens them.
  for (const card of whole ? cards : []) card.size = Math.min(bytes.get(card.id)!, 3 * planningTextLimit);
  // The digest above ignores the place. Arranging the list must not void a reviewed proposal.
  const places = new Map(arrangedIdeas(db, projectId).map((row, index) => [row.id, index]));
  if (places.size) cards.sort((a, b) => places.get(a.id)! - places.get(b.id)!);
  return { open, canDraft: !paused, result: { cards, ...(whole && { textLimit: planningTextLimit }), ideaColumns, boardColumns: withPurpose(db, projectId, boardColumns), areas: true as const, placement: true as const, cardReferences: true as const,
    digest: digest.digest('hex'), excluded, canPlan: canApply, canApply } };
}

/** What the last transfer made. Identifiers and classifications only, never a title or text. */
export type TransferredIdea = { ideaId: string; cardId: string; updatedAt: string; reference: boolean; after: string[]; choice?: PlanningChoice };

/** Only the last confirmed set can be taken back. The state of each card right now is what an undo compares with. */
function rememberLast(store: StudioStore, projectId: string, edits: PlanningEdit[], cardIds: Map<string, string>, known: Map<string, PlanningChoice>,
  noteOf: (id: string) => string) {
  const rows = edits.map(({ id: chosen, reference, priority, area, after }): TransferredIdea => {
    const cardId = cardIds.get(chosen)!, earlier = known.get(chosen), id = noteOf(chosen);
    const kind = !reference ? 'task' : earlier?.kind === 'concept' ? 'concept' : 'reference';
    return { ideaId: id, cardId, updatedAt: store.card(cardId).updatedAt, reference: !!reference, after: after.map(parent => cardIds.get(parent)!),
      ...((earlier || reference || area || priority !== 'none') && { choice: { id, kind, timing: 'now', priority, ...(area && { area }) } }) };
  });
  store.db.prepare(`INSERT INTO idea_transfers(project_id,transferred_at,rows_json) VALUES(?,?,?)
    ON CONFLICT(project_id) DO UPDATE SET transferred_at=excluded.transferred_at, rows_json=excluded.rows_json`)
    .run(projectId, new Date().toISOString(), JSON.stringify(rows));
}

/** The caller validates the selected dependency graph and holds an immediate transaction for the entire conversion. */
export function localIdeaPlanning(store: StudioStore, projectId: string, change: PlanningChange): PlanningInventory {
  if (change.source !== 'ideas') throw Error(TEAM_ORDER_INVALID);
  const { open, result, canDraft } = inventory(store, projectId,
    change.action === 'read' ? change.includeDescriptions : change.edits.some(edit => edit.passage || edit.division),
    change.action !== 'read' || change.whole);
  if (change.action === 'read') return change.taskDraft ? { ...result, canPlan: canDraft } : result;
  if (!result.canApply) throw Error(TEAM_ORDER_LOCKED);
  if (result.digest !== change.digest) throw Error(changed);
  if (!store.db.inTransaction || change.confirmed !== true || change.reorder !== true ||
      !result.ideaColumns.some(c => c.id === change.columnId) || change.edits.some(e => !open.has(e.id)))
    throw Error(TEAM_ORDER_INVALID);
  const placeOf = ideaPlaces(change, result.boardColumns, result.cards);
  const cardIds = new Map<string, string>();
  const known = new Map(knownChoices(store, { projectId, source: 'ideas' }).map(row => [row.id, row]));
  /** The task of a divided note takes its place. Everything else in this change still names the original. */
  const tasks = new Map<string, string>(), entries = new Map(result.cards.map(card => [card.id, card]));
  const noteOf = (id: string) => tasks.get(id) ?? id;
  const read = store.db.prepare('SELECT id, title, body, updated_at FROM ideas WHERE project_id=? AND id=?');
  const stamp = store.db.prepare('UPDATE ideas SET updated_at=? WHERE project_id=? AND id=? AND card_id=?');
  for (const edit of change.edits) {
    if (edit.division) tasks.set(edit.id, divideIdea(store, projectId, entries.get(edit.id)!, open.get(edit.id)!.updated_at, edit.division));
    const row = edit.division ? read.get(projectId, noteOf(edit.id)) as Source : open.get(edit.id)!;
    const card = store.createCard({ projectId, columnId: placeOf(edit), title: row.title, description: row.body,
      priority: edit.priority });
    if (edit.area) store.updateCard({ id: card.id, planningArea: edit.area });
    // The existing source attachment keeps Trello deduplication and any draft Whiteboard node on this same card.
    linkSynthesisSourcesToCard(store, projectId, [{ id: row.id, title: row.title, reviewedUpdatedAt: row.updated_at,
      currentUpdatedAt: row.updated_at, currentDisposition: 'open' }], card.id);
    const updated = new Date(Math.max(Date.now(), Date.parse(row.updated_at) + 1)).toISOString();
    if (stamp.run(updated, projectId, row.id, card.id).changes !== 1) throw Error(changed);
    cardIds.set(edit.id, card.id);
  }
  for (const edit of change.edits) for (const parent of edit.after)
    insertManualRunDependency(store, cardIds.get(edit.id)!, cardIds.get(parent)!);
  const created = [...cardIds.values()];
  markCardReferences(store, change.edits.flatMap(edit => edit.reference ? cardIds.get(edit.id)! : []));
  settleIdeaCards(store, change, placeOf, cardIds);
  rememberLast(store, projectId, change.edits, cardIds, known, noteOf);
  return { ...inventory(store, projectId).result, created: created.length, cardIds: created };
}
