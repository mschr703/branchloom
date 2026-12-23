import { CARD_PRIORITIES } from '../shared/card-metadata';
import { validCalendarDate } from '../shared/card-schedule';
import { TEAM_AGREEMENT_LIMIT, TEAM_CARD_LIMIT } from '../shared/team-coordination';
import { TEAM_PLAN_SNAPSHOT_LIMIT, type TeamPlanOmission, type TeamPlanSnapshot,
  type TeamPlanSnapshotTarget } from '../shared/team-plan-snapshot';
import { MAX_FULL_TEAM_BOARD_CARDS } from '../shared/whiteboard-board-map';
import { MAX_WHITEBOARD_FREE_LINE_LENGTH } from '../shared/whiteboard-free-line';
import { whiteboardLevelsFit } from '../shared/whiteboard-levels';
import { WHITEBOARD_MAX_POSITION, WHITEBOARD_MIN_WIDTH, WHITEBOARD_MAX_WIDTH,
  WHITEBOARD_MIN_HEIGHT, WHITEBOARD_MAX_HEIGHT } from '../shared/whiteboard-geometry';
import type { StudioStore } from './store';
import { teamBoardSnapshot } from './team-board';
import { checkedTeamLabels } from './team-board-labels';
import { projectCoordinationLinks, teamCoordination } from './team-coordination';
import { suspiciousTeamPlanText } from './team-plan-snapshot';
import { readTeamWhiteboard } from './team-whiteboard';
import { requireTeamProjectCapability } from './team-workspace';

export const SNAPSHOT_TOO_LARGE = 'Team plan snapshot exceeds the reading limit.';
const invalid = 'Invalid team plan snapshot.';
const omissions: TeamPlanOmission[] = ['local-attachments', 'sensitive-text', 'unavailable-links', 'invalid-checklists'];
const placeholder = '[Local attachment]';
const id = (v: unknown): v is string => typeof v === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(v);
const stamp = (value: string) => typeof value === 'string' && value.length === 24 &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
const position = (v: number) => Number.isFinite(v) && Math.abs(v) <= WHITEBOARD_MAX_POSITION;
const size = (v: number, min: number, max: number) => Number.isInteger(v) && v >= min && v <= max;
const state = (v: string) => v === 'accepted' || v === 'draft';
const unsafe = (v: string) => /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069\p{Cs}]/u.test(v) ||
  suspiciousTeamPlanText(v);
const text = (v: string, max: number, optional = false) => typeof v === 'string' && v.length <= max &&
  (optional || !!v.trim()) && !unsafe(v);

function valid(value: unknown): asserts value {
  if (!value) throw Error(invalid);
}

function fields(value: unknown, keys: string): void {
  const expected = keys.split(' ');
  valid(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === expected.length && expected.every(key => Object.hasOwn(value, key)));
}

function limit(items: unknown, count: number): void {
  valid(Array.isArray(items));
  if (items.length > count) throw Error(SNAPSHOT_TOO_LARGE);
}

function bytes(json: string): void {
  if (Buffer.byteLength(json) > TEAM_PLAN_SNAPSHOT_LIMIT) throw Error(SNAPSHOT_TOO_LARGE);
}

/** Both the local file and the coordinator response are untrusted. No extra fields survive. */
function checkedSnapshot(value: unknown): TeamPlanSnapshot {
  fields(value, 'format version exportedAt workspaceId projectId projectName columns cards whiteboard agreements omissions');
  const doc = value as TeamPlanSnapshot;
  valid(doc.format === 'branchloom-team-snapshot' && (doc.version === 1 || doc.version === 2) && stamp(doc.exportedAt) &&
    id(doc.workspaceId) && id(doc.projectId) && text(doc.projectName, 160));
  const seen = new Set([doc.workspaceId, doc.projectId]);
  function unique(key: string) {
    valid(id(key) && !seen.has(key));
    seen.add(key);
  }
  limit(doc.omissions, omissions.length);
  valid(doc.omissions.every(code => omissions.includes(code)) && new Set(doc.omissions).size === doc.omissions.length);
  limit(doc.columns, 50);
  valid(doc.columns.length);
  const columns = new Set<string>();
  for (const column of doc.columns) {
    fields(column, 'id name');
    unique(column.id);
    valid(text(column.name, 160));
    columns.add(column.id);
  }
  limit(doc.cards, MAX_FULL_TEAM_BOARD_CARDS);
  const cards = new Map<string, string>();
  for (const card of doc.cards) {
    fields(card, 'id columnId title priority planningArea nextStep labels plannedDueDate completedAt');
    unique(card.id);
    valid(columns.has(card.columnId) && text(card.title, 160) &&
      CARD_PRIORITIES.some(p => p.value === card.priority) && checkedTeamLabels(card.labels) &&
      (card.planningArea === null || text(card.planningArea, 80)) &&
      (card.nextStep === null || text(card.nextStep, 240)) &&
      (card.plannedDueDate === null || (typeof card.plannedDueDate === 'string' && validCalendarDate(card.plannedDueDate))) &&
      (card.completedAt === null || stamp(card.completedAt)));
    cards.set(card.id, card.title);
  }
  limit(doc.agreements, cards.size);
  const grouped = new Set<string>();
  for (const group of doc.agreements) {
    fields(group, 'cardIds agreement stale updatedAt');
    limit(group.cardIds, TEAM_CARD_LIMIT);
    valid(group.cardIds.length >= 2 && text(group.agreement, TEAM_AGREEMENT_LIMIT) &&
      typeof group.stale === 'boolean' && stamp(group.updatedAt));
    for (const key of group.cardIds) {
      valid(cards.has(key) && !grouped.has(key));
      grouped.add(key);
    }
  }
  const board = doc.whiteboard;
  fields(board, 'sections nodes edges lines');
  limit(board.sections, 100);
  limit(board.nodes, 500);
  limit(board.edges, 1000);
  limit(board.lines, 500);
  const level = doc.version === 2 ? ' boardId' : '';
  const sections = new Set<string>(), nodes = new Set<string>();
  for (const section of board.sections) {
    fields(section, 'id title x y width height' + level);
    unique(section.id);
    valid(text(section.title, 120) && position(section.x) && position(section.y) &&
      size(section.width, 260, 1400) && size(section.height, 180, 1800));
    sections.add(section.id);
  }
  for (const node of board.nodes) {
    fields(node, 'id title description x y width height shape contentKind checklistItems planState sectionId cardId localAttachment' +
      (level && level + ' subBoard'));
    unique(node.id);
    valid(position(node.x) && position(node.y) &&
      (node.width === null || size(node.width, WHITEBOARD_MIN_WIDTH, WHITEBOARD_MAX_WIDTH)) &&
      (node.height === null || size(node.height, WHITEBOARD_MIN_HEIGHT, WHITEBOARD_MAX_HEIGHT)) &&
      ['card','step','decision','terminator','document','data','note','text'].includes(node.shape) &&
      state(node.planState) && (node.sectionId === null || sections.has(node.sectionId)) &&
      (!level || typeof node.subBoard === 'boolean') && text(node.title, 160) && text(node.description, 2000, true) &&
      (node.cardId === null || cards.get(node.cardId) === node.title) && typeof node.localAttachment === 'boolean');
    limit(node.checklistItems, 50);
    valid(node.contentKind === 'plain' ? node.checklistItems.length === 0 :
      node.contentKind === 'checklist' && node.shape === 'note');
    if (node.localAttachment) valid(node.contentKind === 'plain' && node.title === placeholder &&
      !node.description && node.cardId === null && doc.omissions.includes('local-attachments'));
    for (const item of node.checklistItems) {
      fields(item, 'text done');
      valid(text(item.text, 160) && typeof item.done === 'boolean');
    }
    nodes.add(node.id);
  }
  function stroke(item: { id: string; label: string; lineStyle: string; endMarker: string }) {
    unique(item.id);
    valid(text(item.label, 120, true) && ['solid','dashed'].includes(item.lineStyle) &&
      ['none','arrow'].includes(item.endMarker));
  }
  for (const edge of board.edges) {
    fields(edge, 'id sourceId targetId label lineStyle endMarker planState');
    stroke(edge);
    valid(nodes.has(edge.sourceId) && nodes.has(edge.targetId) && edge.sourceId !== edge.targetId && state(edge.planState));
  }
  for (const line of board.lines) {
    fields(line, 'id x1 y1 x2 y2 label lineStyle endMarker' + level);
    stroke(line);
    valid([line.x1, line.x2, line.y1, line.y2].every(position));
    const length = Math.hypot(line.x1 - line.x2, line.y1 - line.y2);
    valid(length >= 8 && length <= MAX_WHITEBOARD_FREE_LINE_LENGTH);
  }
  // A reading copy is version 2 only for its sub-boards.
  if (level) valid(whiteboardLevelsFit(board) && board.nodes.some(node => node.subBoard) &&
    board.nodes.every(node => !node.subBoard || !node.localAttachment));
  bytes(JSON.stringify(doc));
  return doc;
}

export function parseTeamPlanSnapshot(json: string): TeamPlanSnapshot {
  valid(typeof json === 'string');
  bytes(json);
  let value: unknown;
  try { value = JSON.parse(json); } catch { throw Error(invalid); }
  return checkedSnapshot(value);
}

export function checkedSnapshotTarget(input: TeamPlanSnapshotTarget): TeamPlanSnapshotTarget {
  fields(input, 'workspaceId projectId expectedMemberId');
  const { workspaceId, projectId, expectedMemberId } = input;
  valid(id(workspaceId) && id(projectId) && id(expectedMemberId));
  return { workspaceId, projectId, expectedMemberId };
}

export function checkedSnapshotReply(value: unknown, target: TeamPlanSnapshotTarget): TeamPlanSnapshot {
  fields(value, 'memberId snapshot');
  const reply = value as { memberId: string; snapshot: unknown };
  valid(reply.memberId === target.expectedMemberId);
  const snapshot = checkedSnapshot(reply.snapshot);
  valid(snapshot.workspaceId === target.workspaceId && snapshot.projectId === target.projectId);
  return snapshot;
}

type SharedLabels = (projectId: string, ids: readonly string[]) => ReadonlyMap<string, unknown>;

/** Project only authenticated team views, all at the same database revision.
 * The local plan transfer has a wider scope and must never be used here.
 * An app that does not ask for levels gets the main board, where a sub-board names what lies in it. */
export function readTeamPlanSnapshot(store: StudioStore, credential: string, projectId: string,
  now: number, sharedLabels?: SharedLabels, levels = false): { memberId: string; snapshot: TeamPlanSnapshot } {
  valid(id(projectId));
  const { db } = store;
  return db.transaction(() => {
    const actor = requireTeamProjectCapability(db, credential, projectId, 'read');
    if (actor.role !== 'owner') throw Error('Team plan snapshot is not permitted.');
    const { workspaceId } = actor;
    const board = teamBoardSnapshot(store, projectId, undefined, MAX_FULL_TEAM_BOARD_CARDS);
    if (board.truncated) throw Error(SNAPSHOT_TOO_LARGE);
    limit(board.columns, 50);
    const skipped = new Set<TeamPlanOmission>();
    function safe(value: string) {
      if (!unsafe(value) && !['[Sensitive title hidden]', '[Sensitive planning text hidden]', '[Inhalt ausgeblendet]'].includes(value))
        return value;
      skipped.add('sensitive-text');
      return '[Hidden]';
    }

    // Use the same opt-in label source as the authenticated board. Never query local labels.
    const ids = board.cards.map(card => card.id);
    const labels = sharedLabels?.(projectId, ids);
    const dates = db.prepare('SELECT planned_due_date AS plannedDueDate, completed_at AS completedAt FROM cards ' +
      'WHERE project_id = ? AND id = ? AND archived_at IS NULL');
    const cards = board.cards.map(card => {
      const row = dates.get(projectId, card.id) as { plannedDueDate: string | null; completedAt: string | null };
      valid(row);
      const supplied = labels?.get(card.id);
      const shared = checkedTeamLabels(supplied);
      if (supplied !== undefined && !shared) skipped.add('sensitive-text');
      return { id: card.id, columnId: card.columnId, priority: card.priority, title: safe(card.title),
        planningArea: card.planningArea == null ? null : safe(card.planningArea),
        nextStep: card.nextStep == null ? null : safe(card.nextStep), labels: shared ?? [],
        plannedDueDate: row.plannedDueDate, completedAt: row.completedAt };
    });
    const titles = new Map(cards.map(card => [card.id, card.title]));
    const groups = projectCoordinationLinks(db, projectId, ids, now);
    const included = new Set<string>();
    const agreements: TeamPlanSnapshot['agreements'] = [];
    for (const cardId of ids) {
      const link = groups[cardId];
      if (!link || included.has(link.id)) continue;
      const { group } = teamCoordination(store, { credential, workspaceId, projectId, cardId });
      valid(group && group.id === link.id);
      included.add(group.id);
      if (group.cards.length < 2 || group.cards.some(card => !card.active || !titles.has(card.id))) {
        skipped.add('unavailable-links');
        continue;
      }
      agreements.push({ cardIds: group.cards.map(card => card.id), agreement: safe(group.agreement),
        stale: group.stale, updatedAt: group.updatedAt });
    }

    const canvas = readTeamWhiteboard(store, { credential, projectId, levels });
    const nested = levels && canvas.nodes.some(node => node.subBoard);
    const level = (item: { boardId?: string | null }) => nested ? { boardId: item.boardId ?? null } : {};
    const whiteboard: TeamPlanSnapshot['whiteboard'] = {
      sections: (canvas.sections ?? []).map(({ id, title, x, y, width, height, boardId }) =>
        ({ id, title: safe(title), x, y, width, height, ...level({ boardId }) })),
      nodes: canvas.nodes.map(node => {
        const { id, x, y, width, height, shape, planState } = node;
        const localAttachment = !!node.localAttachment;
        const linked = node.reference?.kind === 'card' ? node.reference.cardId : null;
        const cardId = !localAttachment && linked && titles.has(linked) ? linked : null;
        if (localAttachment) skipped.add('local-attachments');
        if (node.checklistError) skipped.add('invalid-checklists');
        if (linked !== cardId || node.sourceIdeaId || node.reference?.kind === 'idea') skipped.add('unavailable-links');
        const unavailable = linked !== null && !cardId;
        const checklist = !localAttachment && !unavailable && !node.checklistError && node.contentKind === 'checklist';
        return { id, x, y, width, height, shape, planState, sectionId: node.sectionId ?? null, cardId, localAttachment,
          title: localAttachment ? placeholder : unavailable ? '[Unavailable]' : cardId ? titles.get(cardId)! : safe(node.title),
          description: localAttachment || unavailable ? '' : safe(node.description),
          contentKind: checklist ? 'checklist' : 'plain',
          checklistItems: checklist ? (node.checklistItems ?? []).map(({ text, done }) => ({ text: safe(text), done })) : [],
          ...level(node), ...(nested && { subBoard: !!node.subBoard }) };
      }),
      edges: canvas.edges.map(edge => {
        valid(edge.projectId === projectId);
        const { id, sourceId, targetId, label, lineStyle, endMarker, planState } = edge;
        return { id, sourceId, targetId, label: safe(label), lineStyle, endMarker, planState };
      }),
      lines: (canvas.lines ?? []).map(({ id, x1, y1, x2, y2, label, lineStyle, endMarker, boardId }) =>
        ({ id, x1, y1, x2, y2, label: safe(label), lineStyle, endMarker, ...level({ boardId }) })),
    };
    const snapshot: TeamPlanSnapshot = { format: 'branchloom-team-snapshot', version: nested ? 2 : 1,
      workspaceId, projectId, exportedAt: new Date(now).toISOString(), projectName: safe(board.projectName),
      columns: board.columns.map(({ id, name }) => ({ id, name: safe(name) })),
      cards, whiteboard, agreements, omissions: [...skipped] };
    return { memberId: actor.id, snapshot: checkedSnapshot(snapshot) };
  })();
}
