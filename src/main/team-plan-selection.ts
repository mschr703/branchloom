import type { TeamPlan, TransferChoice } from '../shared/team-plan-transfer';
import { whiteboardPath } from '../shared/whiteboard-levels';

export interface DraftSelection {
  includeIds: readonly string[];
  /** A deleted or changed choice must leave a pending transfer cancellable. Never send a new digest on that request. */
  recovering?: boolean;
}

export function checkedTransferIds(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > 7100 || new Set(value).size !== value.length ||
      value.some(id => typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)))
    throw new Error('PLAN_INVALID');
  return [...value].sort();
}

/** Every sub-board stays on this device, so the plan is an ordinary flat one again. */
function withoutLevels(plan: TeamPlan): TeamPlan {
  const flat = <T extends { boardId?: string | null; subBoard?: boolean }>({ boardId: _level, subBoard: _board, ...item }: T) => item;
  return { ...plan, version: 1, sections: plan.sections.map(flat), nodes: plan.nodes.map(flat), lines: plan.lines.map(flat) };
}

/** Build only from validated database rows. Never add an unselected source, section or endpoint automatically. */
export function chooseTeamPlan(full: TeamPlan, selection: DraftSelection, unsafe: ReadonlySet<string>,
  attachments: ReadonlySet<string>, fixedSections: ReadonlySet<string>, fixedBoards: ReadonlySet<string> = new Set()) {
  const selected = new Set(checkedTransferIds(selection.includeIds));
  const candidates = new Set<string>();
  const choices: TransferChoice[] = [];
  function include(kind: TransferChoice['kind'], id: string, title: string, extras?: Partial<TransferChoice>) {
    candidates.add(id);
    const withheld = unsafe.has(id);
    const chosen = selected.has(id);
    choices.push({ id, kind, title: withheld || attachments.has(id) ? '' : title, selected: chosen,
      ...(withheld ? { withheld } : {}), ...(attachments.has(id) ? { attachment: true } : {}), ...extras });
    return chosen;
  }

  // A sub-board without approved work in it is a private sketch, even though the box itself counts as accepted.
  const optional = new Set(full.nodes.filter(node => node.subBoard && !fixedBoards.has(node.id)).map(node => node.id));
  const absent = new Set<string>();
  const above = (boardId?: string | null) => {
    const path = whiteboardPath(full.nodes, boardId);
    return path.length ? { path: path.map(board => unsafe.has(board.id) ? '' : board.title) } : {};
  };
  /** Nothing in a sub-board comes along without it. */
  function onLevel(kind: TransferChoice['kind'], item: { id: string; boardId?: string | null }, title: string) {
    const { boardId } = item;
    const chosen = include(kind, item.id, title, { ...above(boardId), ...(boardId && optional.has(boardId) ? { requires: [boardId] } : {}) });
    if (!chosen || !boardId || !absent.has(boardId)) return chosen;
    if (!selection.recovering) throw new Error('PLAN_INVALID');
    return false;
  }

  const ideas = full.ideas.filter(idea => include('idea', idea.id, idea.title));
  const depth = (boardId?: string | null) => whiteboardPath(full.nodes, boardId).length;
  for (const board of full.nodes.filter(node => optional.has(node.id)).sort((a, b) => depth(a.boardId) - depth(b.boardId)))
    if (!onLevel('board', board, board.title)) absent.add(board.id);
  const sections = full.sections.filter(section => fixedSections.has(section.id) || onLevel('section', section, section.title));
  const includedIdeas = new Set(ideas.map(idea => idea.id));
  const includedSections = new Set(sections.map(section => section.id));
  const nodes = full.nodes.filter(node => optional.has(node.id) ? !absent.has(node.id) :
    node.planState === 'accepted' || onLevel('node', node, node.title))
    .map(node => ({ ...node, ideaId: node.ideaId && includedIdeas.has(node.ideaId) ? node.ideaId : null,
      sectionId: node.sectionId && includedSections.has(node.sectionId) ? node.sectionId : null }));
  const present = new Set(nodes.map(node => node.id));
  const levels = new Map(full.nodes.map(node => [node.id, node.boardId]));
  const labels = new Map(full.nodes.map(node => [node.id, unsafe.has(node.id) || attachments.has(node.id) ? '' : node.title]));
  const edges = full.edges.filter(edge => {
    if (edge.planState === 'accepted') return true;
    const ids = [edge.sourceId, edge.targetId];
    const chosen = include('edge', edge.id, edge.label, { ...above(levels.get(edge.sourceId)), requires: ids.filter(id => candidates.has(id)),
      endpoints: [labels.get(edge.sourceId) ?? '', labels.get(edge.targetId) ?? ''] });
    if (chosen && ids.some(id => !present.has(id))) {
      if (!selection.recovering) throw new Error('PLAN_INVALID');
      return false;
    }
    return chosen;
  });
  const lines = full.lines.filter(line => onLevel('line', line, line.label));
  if (!selection.recovering && [...selected].some(id => !candidates.has(id))) throw new Error('PLAN_INVALID');
  const plan: TeamPlan = { ...full, ideas, sections, nodes, edges, lines };
  return { choices, plan: full.version === 2 && !nodes.some(node => node.subBoard) ? withoutLevels(plan) : plan };
}
