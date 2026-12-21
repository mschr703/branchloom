import { maxManagerFacts, type ManagerFact } from '../shared/manager-memory';
import { recentReport } from '../shared/manager-recent-run';
import type { TeamManagerCoordinationOverview } from '../shared/team-manager-coordination';
import type { CollaborativeTeamBoard } from './team-remote-client';

/** Rebuild from authenticated reads each time. Bind private source identities locally, never in the prompt. */
export function deviceManagerMemory(board: CollaborativeTeamBoard, overview: TeamManagerCoordinationOverview, size: number) {
  const rows = board.cards.slice(0, size);
  const visible = new Map(rows.map((card, index) => [card.id, { card, number: index + 1 }]));
  const bindings: unknown[] = [];
  const changes: ManagerFact[] = [], links: ManagerFact[] = [], decisions: ManagerFact[] = [];
  const observed = Date.parse(board.observedAt);
  for (const { number, card } of visible.values()) {
    const report = recentReport(board, card);
    if (report && (report.state === 'failed' || report.exitCode === 0)) {
      bindings.push([number, report.runId, report.actorId, report.updatedAt, report.state]);
      changes.push({ kind: report.state, cards: [number], at: new Date(report.updatedAt).toISOString() });
    } else if (card.completedAt && !card.memberRun && !card.runningSince && Date.parse(card.completedAt) <= observed) {
      changes.push({ kind: 'completed', cards: [number], at: new Date(card.completedAt).toISOString() });
    }
    const source = card.reviewSource;
    const original = source && visible.get(source.cardId);
    if (source && original && original.number !== number && original.card.revision === source.revision) {
      bindings.push([number, source]);
      links.push({ kind: 'reviewTask', cards: [number, original.number] });
    }
    if (card.runGate?.cardId !== card.id) continue;
    for (const dependency of card.runGate.dependencies) {
      const peer = visible.get(dependency.prerequisiteCardId);
      if (!peer || peer.number === number) continue;
      const fact = { kind: dependency.status, cards: [number, peer.number] };
      if (dependency.status === 'blocked' || dependency.status === 'approved') decisions.push(fact);
      else links.push(fact);
    }
  }
  for (const group of overview.groups) {
    const peers = group.cardIds.map(id => visible.get(id));
    if (peers.length < 2 || peers.some(item => !item || item.card.coordination?.id !== group.groupId)) continue;
    const cards = peers.map(item => item!.number);
    const count = peers[0]!.card.coordination!.openQuestions;
    bindings.push([group.groupId, group.revision, group.expectedCards, group.expectedMessages, group.stale]);
    if (group.stale || peers.some(item => group.expectedCards[item!.card.id] !== item!.card.revision ||
      item!.card.coordination!.openQuestions !== count)) {
      decisions.push({ kind: 'stale', cards });
    } else if (count) decisions.push({ kind: 'questions', cards, count });
    else links.push({ kind: 'agreement', cards });
  }
  changes.sort((a, b) => b.at!.localeCompare(a.at!));
  const memory = [...changes.slice(0, 3), ...decisions, ...links].slice(0, maxManagerFacts);
  return { memory: memory.length ? memory : undefined, bindings };
}
