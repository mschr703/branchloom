import type { ProjectSnapshot } from '../../shared/types';

/** Each chosen card builds on the one before it, so no two of them can ever be in work together. */
export function inOneLine(waits: ProjectSnapshot['cardWaits'], selection: readonly string[]): boolean {
  if (!waits || selection.length < 2) return false;
  const chosen = new Set(selection);
  // In a line the cards have 0, 1, 2 … chosen cards before them. A gap in that count means a second branch.
  const places = new Set(selection.map(id => {
    const before = new Set<string>(), stack = [id];
    while (stack.length) for (const wait of waits[stack.pop()!] ?? [])
      if (!wait.holdOnly && wait.state !== 'done' && !before.has(wait.cardId)) { before.add(wait.cardId); stack.push(wait.cardId); }
    return [...before].filter(other => chosen.has(other)).length;
  }));
  return places.size === chosen.size;
}

type Requirement = { id: string; title: string; action: 'select' | 'confirm' | 'check' };

/** Offer existing, untouched prerequisites in work order. A wait can need a human
 * decision even when the previous card exists. Never propose running that work again. */
export function workflowPrerequisites(snapshot: ProjectSnapshot, selection: string[]): Requirement[] {
  const waits = snapshot.cardWaits;
  if (snapshot.team || !waits || !selection.length) return [];
  const selected = new Set(selection);
  const cards = new Map(snapshot.cards.map(card => [card.id, card]));
  const used = new Set(snapshot.sessions.map(session => session.cardId));
  for (const flow of snapshot.workflows) {
    if (flow.state !== 'cancelled') for (const id of flow.cardIds) used.add(id);
  }

  const outside = new Map<string, Requirement>();
  const visited = new Set<string>();
  const stack = selection.slice().reverse();
  while (stack.length) {
    const child = stack.pop()!;
    if (visited.has(child)) continue;
    visited.add(child);
    for (const wait of waits[child] ?? []) {
      const id = wait.cardId;
      if (wait.state === 'done' || selected.has(id)) continue;
      const card = cards.get(id);
      const action = wait.state === 'confirm' ? 'confirm' :
        !card || card.projectId !== snapshot.project.id || card.archivedAt || card.completedAt ||
        used.has(id) || wait.source === 'plan' || wait.reason || snapshot.cardQuestions?.[id] ? 'check' : 'select';
      // A shared prerequisite can still need confirmation for one of its children.
      const prior = outside.get(id);
      if (prior?.action === 'confirm' || prior?.action === 'check' && action !== 'confirm') continue;
      outside.set(id, { id, title: card?.title ?? wait.title, action });
      if (action === 'select') stack.push(id);
    }
  }

  // Visit predecessors before their children. Follow only paths through selectable cards.
  const result: Requirement[] = [];
  const placed = new Set<string>();
  const todo = selection.slice().reverse();
  while (todo.length) {
    const id = todo.at(-1)!;
    if (placed.has(id)) {
      todo.pop();
      const item = outside.get(id);
      if (item) { result.push(item); outside.delete(id); }
      continue;
    }
    placed.add(id);
    if (!selected.has(id) && outside.get(id)?.action !== 'select') continue;
    for (const edge of (waits[id] ?? []).slice().reverse()) {
      if (edge.state !== 'done' && outside.has(edge.cardId) && !placed.has(edge.cardId)) todo.push(edge.cardId);
    }
  }
  return result;
}
