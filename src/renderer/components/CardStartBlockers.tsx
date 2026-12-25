import { Clock3 } from 'lucide-react';
import type { CardRunGate } from '../../shared/parallel-runs';
import type { Card, ProjectSnapshot } from '../../shared/types';
import { waitsOf, waitStage } from '../card-waits';
import { cardWaitsText } from './card-waits-language';
import { useCardText } from './card-phrases-language';

/** An agent of this device could begin here, as far as the board knows. */
export const startsHere = (snapshot: ProjectSnapshot, card: Card) => !snapshot.references?.includes(card.id) && waitStage(waitsOf(snapshot, card.id)) !== 'waiting';

/** The run of the card itself holds its place for a moment before and after the board knows about it. */
const ownRun = (gate: CardRunGate) => gate.running.some(({ cardId }) => cardId === gate.cardId);
/** A person can let the card go although the one before it has no result yet. That is one of the start options. */
export const letsGoInOptions = (gate: CardRunGate | null) => Boolean(gate && !gate.canStart && !ownRun(gate) && gate.dependencies.some(({ status, reports }) => status === 'blocked' && reports.length));

/** Says beside the button what keeps the agent from starting. */
export function CardStartBlockers({ snapshot, card, gate, onOpenCard }: { snapshot: ProjectSnapshot; card: Card; gate: CardRunGate | null; onOpenCard: (cardId: string) => void }) {
  const t = useCardText(), waitText = cardWaitsText.useText();
  if (!gate || gate.canStart || gate.waitsForSlot || ownRun(gate)) return null;
  const waits = waitsOf(snapshot, card.id).filter(({ state }) => state !== 'done');
  const others = gate.blockers.filter(blocker => !waits.some(({ title }) => blocker.startsWith(`Vorgänger „${title}“`)));
  if (!waits.length && !others.length) return null;
  return <ul className="card-start-blockers">
    {waits.map(wait => <li key={wait.cardId}><Clock3 size={14} aria-hidden /><span>{waitText('Wartet auf')} {snapshot.cards.some(({ id }) => id === wait.cardId)
      ? <button className="text-button" type="button" onClick={() => onOpenCard(wait.cardId)}><bdi>{wait.title}</bdi></button> : <bdi>{wait.title}</bdi>}
      {wait.state === 'confirm' && <small>{waitText('Erledigt, Freigabe fehlt noch')}</small>}</span></li>)}
    {others.map(blocker => <li key={blocker}><span>{t.message(blocker)}</span></li>)}
  </ul>;
}
