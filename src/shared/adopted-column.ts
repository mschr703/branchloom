import type { ColumnSymbol } from './column-plan';
import { reportsState } from './planning-columns';
import { isTodoColumn } from './queue-route';
import { finishedColumnName } from './review-destination';

export interface AdoptedColumn { id: string; name: string; position: number; symbol?: ColumnSymbol; autoStart?: boolean; agentId?: string | null }

/** A last column with such a name holds what is not done, or no longer wanted. */
const PARKED = /backlog|icebox|ideen?(?!\p{L})|ideas?(?!\p{L})|später|(?:^|\P{L})(?:later|someday)(?!\p{L})|zurückgestellt|on hold|abgelehnt|verworfen|rejected|declined|won.?t do|papierkorb|trash|archiv|idées|plus tard|refusé|待定|想法|归档|идеи|позже|отклонен|архив/iu;

/**
 * Where a card belongs once its result is in the project. A column for finished work decides by its name, then by its symbol.
 * A board without one ends at its last column, as long as nothing starts or waits there. Otherwise the card stays where it is.
 */
export function adoptedColumn<T extends AdoptedColumn>(columns: readonly T[], currentId: string): T | undefined {
  const row = [...columns].sort((a, b) => a.position - b.position), current = row.find(column => column.id === currentId);
  if (!current || finishedColumnName(current.name)) return current;
  const works = (column: T) => isTodoColumn(column) || reportsState({ name: column.name });
  const finished = row.find(column => finishedColumnName(column.name)) ?? row.find(column => column.symbol === 'done');
  // Someone may have moved it on already, for example to a column for what was shipped.
  if (finished) return current.position > finished.position && !works(current) ? current : finished;
  const last = row.at(-1)!;
  return last.autoStart || last.agentId || works(last) || PARKED.test(last.name) ? current : last;
}
