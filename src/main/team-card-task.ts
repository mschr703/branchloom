import { createHash } from 'node:crypto';
import { TASK_REASONS, type TeamCardTask } from '../shared/team-card-task';
import { cardCriteria } from './card-acceptance';
import { approvedDesignContext } from './design-guide';
import { assertSafeModelContext, sharedTeamTitle } from './sensitive-content';
import { largerCard } from './start-package';
import type { StudioStore } from './store';
import { coordinationForCard } from './team-coordination';
import { earlierTeamRun } from './team-run-notes';
import { taskChangeReasons } from './task-revisions';

export function teamCardTask(store: StudioStore, cardId: string): TeamCardTask {
  const card = store.card(cardId);
  const larger = largerCard(store, cardId);
  return { area: card.planningArea ?? '', labels: card.labels, nextStep: card.nextStep ?? '',
    criteria: cardCriteria(store, cardId).map((item) => item.text),
    // The board shows the same titles in the same way.
    larger: larger && { title: sharedTeamTitle(larger.title), parts: larger.parts.map(sharedTeamTitle) },
    reasons: taskChangeReasons(store, cardId).slice(-TASK_REASONS), design: approvedDesignContext(store, card.projectId),
    // Cards of a team agreement already pass their notes on through it.
    ...(!coordinationForCard(store, cardId) && { previous: earlierTeamRun(store.db, cardId) }) };
}

/** The design rules have a revision of their own that is fixed with the reservation. */
const digest = ({ design: _design, ...task }: TeamCardTask) => createHash('sha256').update(JSON.stringify(task)).digest('hex');

/** Fix the task with the reservation, so that no device starts with words that have changed since. */
export function reserveCardTask(store: StudioStore, cardId: string): string {
  const task = teamCardTask(store, cardId);
  assertSafeModelContext([{ field: 'Abnahmekriterien', text: task.criteria.join('\n') }, { field: 'Änderungsgrund', text: task.reasons.join('\n') },
    { field: 'Nächster Schritt', text: task.nextStep }]);
  return digest(task);
}

/** Only for the private answers to the device that reserved the run. */
export function withCardTask<T extends { cardId: string }>(store: StudioStore, run: T, reserved: string | null): T & { task: TeamCardTask } {
  const task = teamCardTask(store, run.cardId);
  // Reservations of an older version did not note anything.
  if (reserved && reserved !== digest(task)) throw Error('Card changed. Reload before applying this team action.');
  return { ...run, task };
}
