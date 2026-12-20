import type { TeamPlan, TransferChoice } from '../shared/team-plan-transfer';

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

/** Build only from validated database rows. Never add an unselected source, section or endpoint automatically. */
export function chooseTeamPlan(full: TeamPlan, selection: DraftSelection, unsafe: ReadonlySet<string>,
  attachments: ReadonlySet<string>, fixedSections: ReadonlySet<string>) {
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

  const ideas = full.ideas.filter(idea => include('idea', idea.id, idea.title));
  const sections = full.sections.filter(section => fixedSections.has(section.id) || include('section', section.id, section.title));
  const includedIdeas = new Set(ideas.map(idea => idea.id));
  const includedSections = new Set(sections.map(section => section.id));
  const nodes = full.nodes.filter(node => node.planState === 'accepted' || include('node', node.id, node.title))
    .map(node => ({ ...node, ideaId: node.ideaId && includedIdeas.has(node.ideaId) ? node.ideaId : null,
      sectionId: node.sectionId && includedSections.has(node.sectionId) ? node.sectionId : null }));
  const present = new Set(nodes.map(node => node.id));
  const labels = new Map(full.nodes.map(node => [node.id, unsafe.has(node.id) || attachments.has(node.id) ? '' : node.title]));
  const edges = full.edges.filter(edge => {
    if (edge.planState === 'accepted') return true;
    const ids = [edge.sourceId, edge.targetId];
    const chosen = include('edge', edge.id, edge.label, { requires: ids.filter(id => candidates.has(id)),
      endpoints: [labels.get(edge.sourceId) ?? '', labels.get(edge.targetId) ?? ''] });
    if (chosen && ids.some(id => !present.has(id))) {
      if (!selection.recovering) throw new Error('PLAN_INVALID');
      return false;
    }
    return chosen;
  });
  const lines = full.lines.filter(line => include('line', line.id, line.label));
  if (!selection.recovering && [...selected].some(id => !candidates.has(id))) throw new Error('PLAN_INVALID');
  return { choices, plan: { ...full, ideas, sections, nodes, edges, lines } };
}
