import { validCalendarDate } from '../shared/card-schedule';
import type { ProjectSnapshot } from '../shared/types';
import { sourceSessionIdFromNote } from './activity-transcript';
import { localDateKey } from './calendar-model';

export type KnowledgeFilter = {
  from: string;
  to: string;
  kind: 'all' | 'tasks' | 'runs' | 'notes';
  state: 'all' | 'exited' | 'failed' | 'stopped';
};

export const emptyKnowledgeFilter: KnowledgeFilter = { from: '', to: '', kind: 'all', state: 'all' };

/** Match sources before the graph limits cards per page or runs per card. */
export function filterKnowledgeProject(snapshot: ProjectSnapshot, filter: KnowledgeFilter,
  cardIds?: ReadonlySet<string>): ProjectSnapshot {
  const { from, to, kind, state } = filter;
  if ((from && !validCalendarDate(from)) || (to && !validCalendarDate(to)) || (from && to && from > to)) {
    return { ...snapshot, cards: [], sessions: [], notes: [] };
  }
  function inRange(timestamp: string) {
    if (!from && !to) return true;
    const instant = new Date(timestamp);
    if (!Number.isFinite(instant.getTime())) return false;
    // Compare local calendar days, including those with 23 or 25 hours.
    const day = localDateKey(instant);
    return (!from || day >= from) && (!to || day <= to);
  }

  const projectId = snapshot.project.id;
  const candidates = snapshot.cards.filter(card => card.projectId === projectId && (!cardIds || cardIds.has(card.id)));
  const availableCards = new Set(candidates.map(card => card.id));
  const runs = snapshot.sessions.filter(run => run.projectId === projectId && availableCards.has(run.cardId) &&
    run.state !== 'running' && (state === 'all' || run.state === state) && run.output.trim());

  // A note has its own date. Its source run and card may both be older.
  const availableRuns = new Set(runs.map(run => run.id));
  const noteParents = new Set<string>();
  const notes = kind === 'all' || kind === 'notes' ? (snapshot.notes ?? []).filter(note => {
    if (note.projectId !== projectId || !inRange(note.updatedAt)) return false;
    const id = sourceSessionIdFromNote(note);
    if (!id || !availableRuns.has(id)) return false;
    noteParents.add(id);
    return true;
  }) : [];

  const matchedRuns = runs.filter(run => noteParents.has(run.id) || (kind !== 'notes' && inRange(run.endedAt ?? run.startedAt)));
  const runParents = new Set(matchedRuns.map(run => run.cardId));
  const cards = candidates.filter(card => {
    const parent = runParents.has(card.id);
    if (kind === 'tasks') return (state === 'all' || parent) && inRange(card.updatedAt);
    return parent || (kind === 'all' && state === 'all' && inRange(card.updatedAt));
  });
  return { ...snapshot, cards, sessions: kind === 'tasks' ? [] : matchedRuns, notes };
}
