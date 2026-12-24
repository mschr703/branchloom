import { ArrowDown, ArrowUp, ChevronsUp } from 'lucide-react';
import type { CardPriority } from '../../shared/types';

const icons = { low: ArrowDown, high: ArrowUp, urgent: ChevronsUp };

/** The priority of a card on both boards. A card without one says nothing. */
export function CardPriorityMark({ priority, label }: { priority: CardPriority; label: string }) {
  if (priority === 'none') return null;
  const Icon = priority === 'medium' ? null : icons[priority];
  return <span className={'task-card-priority-text priority-' + priority}>{Icon && <Icon size={13} aria-hidden="true" />}{label}</span>;
}
