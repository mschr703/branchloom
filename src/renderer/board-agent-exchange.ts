import type { TeamCoordinationGroup, TeamCoordinationMessage } from '../shared/team-coordination';
import type { ActivityCard } from './team-activity-timeline';

export type ExchangeCard = ActivityCard & { revision?: number };
export type ExchangeRun = {
  cardId: string; runId: string;
  state: 'cancelled' | 'stopped' | 'failed' | 'expired' | 'succeeded' | 'exited' | 'stop_requested' | 'owner_resolved';
};

/** Recheck the independently refreshed board before exposing any text or drawing a route. */
export function currentAgreements(groups: TeamCoordinationGroup[], cards: ExchangeCard[]) {
  const board = new Map(cards.map(card => [card.id, card]));
  return groups.filter(group => !group.stale && group.cards.length >= 2 && group.cards.every(card => {
    const linked = board.get(card.id);
    return card.active && !card.changed && linked?.coordination?.id === group.id &&
      (linked.revision === undefined || card.revision === undefined || linked.revision === card.revision);
  }));
}

export function exchangeThreads(groups: TeamCoordinationGroup[], runs: ExchangeRun[]) {
  return groups.flatMap(group => {
    const replies = new Map(group.messages.filter(row => row.kind === 'answer').map(row => [row.replyTo, row]));
    return group.messages.filter(row => row.kind !== 'answer').map(message => {
      const answer = message.kind === 'question' ? replies.get(message.id) : undefined;
      const run = runs.find(row => row.cardId === message.cardId && row.runId === message.runId);
      const ended = message.askingRunEnded || (run && run.state !== 'stop_requested');
      const status = message.kind === 'note' ? 'note' as const
        : answer ? answer.fetchedAt ? 'fetched' as const : answer.fetchedAt === undefined ? 'unknown' as const
          : ended ? 'missed' as const : 'waiting' as const
        : ended ? 'ended' as const : 'open' as const;
      return { group, message, answer, status, run, at: Date.parse((answer ?? message).createdAt) };
    });
  }).sort((a, b) => b.at - a.at);
}

export interface ExchangePulse {
  id: string; from: string; to: string; createdAt: number; queuedAt: number;
}

// Keep only identifiers in the animation cursor. A new group, revision or lost
// connection starts a fresh baseline even if every message looks recent.
export interface ExchangeCursor {
  groups: Map<string, string[]>;
  serverTime: number;
  sampledAt: number;
}

function destination(group: TeamCoordinationGroup, message: TeamCoordinationMessage) {
  if (message.kind === 'answer') return group.messages.find(row => row.id === message.replyTo && row.kind === 'question')?.cardId;
  // Notes and questions have no named addressee. A pair has only one possible peer.
  return group.cards.length === 2 ? group.cards.find(card => card.id !== message.cardId)?.id : undefined;
}

export function readExchangePulses(previous: ExchangeCursor | undefined, groups: TeamCoordinationGroup[],
  observedAt: string, now: number) {
  const cursor: ExchangeCursor = { groups: new Map(), serverTime: Date.parse(observedAt), sampledAt: now };
  const pulses: ExchangePulse[] = [];
  for (const group of groups) {
    const key = group.id + '/' + group.revision;
    const ids = group.messages.map(row => row.id);
    cursor.groups.set(key, ids);
    const old = previous?.groups.get(key);
    // History is append-only within an agreement revision. Receipts and
    // changes to the run state update a row in place, never a new message.
    if (!previous || !old || !old.every((id, index) => ids[index] === id) ||
      now < previous.sampledAt || now - previous.sampledAt > 20_000 ||
      !(cursor.serverTime >= previous.serverTime && cursor.serverTime - previous.serverTime <= 20_000)) continue;
    for (const message of group.messages.slice(old.length)) {
      const to = destination(group, message);
      const createdAt = Date.parse(message.createdAt);
      if (!to || to === message.cardId || !Number.isFinite(createdAt) || createdAt < previous.serverTime ||
        createdAt > cursor.serverTime + 5_000) continue;
      pulses.push({ id: message.id, from: message.cardId, to, createdAt, queuedAt: now });
    }
  }
  return { cursor, pulses: pulses.sort((a, b) => a.createdAt - b.createdAt) };
}

/** Keep the packet in flight, then the latest per direction. Never build a backlog. */
export function enqueuePulses(queue: ExchangePulse[], additions: ExchangePulse[], now: number) {
  const current = queue.filter(row => now - row.queuedAt < 4_000);
  const [active, ...waiting] = current;
  const pending = new Map<string, ExchangePulse>();
  for (const pulse of [...waiting, ...additions]) {
    if (active && pulse.from === active.from && pulse.to === active.to) continue;
    const key = pulse.from + '/' + pulse.to;
    pending.delete(key);
    pending.set(key, pulse);
  }
  return [...(active ? [active] : []), ...[...pending.values()].slice(active ? -3 : -4)];
}
