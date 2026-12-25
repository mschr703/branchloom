import type { Away } from './away';
import type { DecisionItem } from './decision-inbox';
import type { DayEntry } from './result-day';
import type { ResultStage } from './result-review';

export const reportGroups = ['done', 'stuck', 'waits'] as const;
export type ReportGroup = typeof reportGroups[number];
export type ReportItem = { id: string; group: ReportGroup; at: number } & ({ entry: DayEntry; decision?: undefined } | { decision: DecisionItem; entry?: undefined });

const trouble: ReadonlySet<ResultStage | undefined> = new Set<ResultStage>(['failed', 'stopped', 'checkFailed', 'blocked']);
/** Here the moment that counts is the one of the check or the adoption, not the end of the run. */
const checked: ReadonlySet<ResultStage | undefined> = new Set<ResultStage>(['queued', 'ready', 'blocked']);

function groupOfEntry({ group, stage, row }: DayEntry): ReportGroup | null {
  if (group === 'done') return 'done';
  if (group === 'running') return null;
  if (row?.item.stuck || trouble.has(stage)) return 'stuck';
  // What waits for somebody else is not for this person to do.
  return group === 'needs' ? 'waits' : null;
}

function since({ at, stage, row, card }: DayEntry): number {
  const own = Date.parse(at), later = [row?.item.stuck?.since, checked.has(stage) ? card?.facts.integration?.updatedAt : undefined, card?.facts.handedOver?.receivedAt];
  return later.reduce((latest, time) => time && Date.parse(time) > latest ? Date.parse(time) : latest, own);
}

const halts = ({ kind, category, retry }: DecisionItem) => kind === 'queue' || kind === 'session' || category === 'paused' || !!retry;

/** What happened while the person was away and is still true. Everything comes from saved records, nothing is estimated. */
export function returnReport(entries: DayEntry[], decisions: DecisionItem[], away: Away): ReportItem[] {
  const during = ({ at }: { at: number }) => at > away.since && at <= away.until;
  const results = entries.flatMap((entry): ReportItem[] => {
    const group = groupOfEntry(entry);
    return group ? [{ id: entry.id, group, at: since(entry), entry }] : [];
  }).filter(during);
  const listed = new Set(results.filter(({ group }) => group !== 'done').map(({ id }) => id)), asked = new Set<string>();
  const open = decisions.map((decision): ReportItem => ({ id: decision.id, group: halts(decision) ? 'stuck' : 'waits', at: Date.parse(decision.updatedAt ?? ''), decision })).filter(during)
    .filter(({ decision }) => {
      const card = decision!.cardId;
      if (!card) return true;
      // One line for each card, however many records name it.
      if (listed.has(card) || asked.has(card)) return false;
      asked.add(card);
      return true;
    });
  // A finished run that a person still has to look at is not finished yet.
  return [...results.filter(({ group, id }) => group !== 'done' || !asked.has(id)), ...open]
    .sort((a, b) => Number(!!b.entry?.row?.question) - Number(!!a.entry?.row?.question) || b.at - a.at);
}
