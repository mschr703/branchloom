import type { ProjectSnapshot } from '../shared/types';

/** Show prerequisites before their dependants, including across branches that meet later.
 * This only orders the rows in the local view. It grants no start or workflow permission. */
export function workflowLinks({ cards, directLinks }: Pick<ProjectSnapshot, 'cards' | 'directLinks'>) {
  if (!directLinks?.length) return [];
  const nodes = new Map(cards.map((card, index) => [card.id, { card, index, level: 0, left: 0, next: [] as string[] }]));
  const links = directLinks.flatMap(({ firstId, nextId, revision }) => {
    const first = nodes.get(firstId), next = nodes.get(nextId);
    if (!first || !next) return [];
    first.next.push(nextId);
    next.left++;
    return [{ first: first.card, next: next.card, revision, removable: true }];
  });
  const pending = [...nodes.values()].filter(node => node.left === 0);
  for (const node of pending) {
    for (const id of node.next) {
      const child = nodes.get(id)!;
      child.level = Math.max(child.level, node.level + 1);
      if (--child.left === 0) pending.push(child);
    }
  }
  // Old or inconsistent cyclic links must still be visible and removable.
  if (pending.length !== nodes.size) return links;
  return links.sort((a, b) => {
    const x = nodes.get(a.next.id)!, y = nodes.get(b.next.id)!;
    return x.level - y.level || x.index - y.index || nodes.get(a.first.id)!.index - nodes.get(b.first.id)!.index;
  });
}
