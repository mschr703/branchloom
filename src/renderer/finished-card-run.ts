import type { Card, ProjectSnapshot, Session } from '../shared/types';
import { waitsForALook } from '../shared/queue-cards';
import { finishedColumnName } from '../shared/review-destination';

/** Use the same decisions as the inbox. A process can end with nothing to review,
 * or with its result already in the project. Its column alone proves neither. */
export function finishedCardRun(snapshot: ProjectSnapshot | undefined, card: Card, session: Session | null | undefined, column?: string) {
  if (session?.state !== 'exited' || card.archivedAt || session.cardId !== card.id ||
      session.projectId !== card.projectId || (snapshot && snapshot.project.id !== card.projectId)) return;
  const waiting = snapshot?.finishedRuns?.[card.id];
  if (waiting?.sessionId === session.id && (!card.completedAt || card.completedAt < waiting.at)) return 'finishedWaits';
  // A route that did its part asks about its card itself. The list above leaves such a card out.
  if (!card.completedAt && snapshot?.workflows.some(flow => flow.projectId === card.projectId && flow.cardIds[0] === card.id &&
      flow.currentStep > 0 && waitsForALook(flow))) return 'finishedWaits';

  const terminal = finishedColumnName(column ?? '');
  const endedAt = session.endedAt;
  if ((terminal || card.completedAt) && snapshot && !snapshot.team && endedAt && session.exitCode === 0 &&
      snapshot.workflows.some(flow => flow.projectId === card.projectId && flow.stepCards?.some(row =>
        row.cardId === card.id && row.sessionId === session.id && row.state === 'complete' &&
        row.adoptedAt && row.adoptedAt >= endedAt && row.adoptedAt >= card.updatedAt))) return 'runAdopted';
  if (!card.completedAt) return terminal ? 'runDone' : 'runEnded';
}
