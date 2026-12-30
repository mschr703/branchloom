import type { ProjectSnapshot, Workflow } from '../shared/types';
import { stepCardAdoption } from '../shared/workflow-evidence';

// Wireframe checks and other blockers have the same card prefix. Never
// identify a card by its title or dismiss combined diagnostics from old builds.
function adoptionRequest(message: string) {
  return !message.includes(' Karte „') &&
    /^Karte „[^“]+“: (?:Übernimm zuerst [^“]+\.|Sichere die offenen Änderungen von „[^“]+“ und übernimm sie ins Projekt\.)$/.test(message);
}

/** An earlier wait still belongs in the history. Resuming remains an explicit
 * action and will check the actual project and all its prerequisites again. */
export function changedSinceCardWait(workflow: Workflow) {
  const wait = workflow.startError;
  return workflow.state === 'paused' && !workflow.waitingForExit && !workflow.limitWait &&
    !workflow.queueHold && !workflow.queueReturned && !workflow.queueSkip &&
    (workflow.pauseReason ?? 'user') === 'user' && !!wait && adoptionRequest(wait.message) &&
    lastHandoff(workflow.stepCards, wait.at);
}

// Earlier receipts are kept in a step even when just the last card remains.
// In a larger step only its unique, pre-existing dependency can explain the change.
function lastHandoff(rows: Workflow['stepCards'], at: string) {
  if (!rows || rows.length < 2 || new Set(rows.map(row => row.cardId)).size !== rows.length) return false;
  const pending = rows.filter(row => row.state === 'pending');
  if (pending.length !== 1 || rows.some(row => row.state !== 'pending' &&
      (row.state !== 'complete' || !stepCardAdoption(row)))) return false;
  const later = rows.filter(row => (stepCardAdoption(row) ?? '') > at);
  return later.length === 1 && (rows.length === 2 || pending[0]!.solePrerequisiteId === later[0]!.cardId);
}

/** Use the same persisted step and current session for the badge, instructions
 * and button. A finished process alone never confirms an adoption. */
export function workflowStepProgress(snapshot: ProjectSnapshot, workflow: Workflow, canReview: boolean) {
  const { stepCards, cardIds, projectId, state } = workflow;
  if (snapshot.team || projectId !== snapshot.project.id || !stepCards || stepCards.length < 2 ||
      !cardIds.length || workflow.plan || workflow.adoptedAt ||
      (state !== 'running' && state !== 'paused' && state !== 'done')) return null;
  const byId = new Map(stepCards.map(row => [row.cardId, row]));
  const cards = new Map(snapshot.cards.filter(c => !c.archivedAt && c.projectId === projectId).map(c => [c.id, c]));
  const active = new Set(cardIds);
  if (byId.size !== stepCards.length || active.size !== cardIds.length || cardIds.some(id => !byId.has(id)) ||
      stepCards.some(row => !cards.has(row.cardId) || (!active.has(row.cardId) && !stepCardAdoption(row)))) return null;

  const complete = stepCards.filter(row => row.state === 'complete').length;
  const dependencies = stepCards.filter(row => row.state === 'pending')
    .map(row => snapshot.cardWaits?.[row.cardId] ?? []);
  const inputs = new Set(dependencies.flatMap(group => group.map(wait => wait.cardId)));
  const readyInputs = new Set(dependencies.filter(group => group.every(wait => wait.state === 'done'))
    .flatMap(group => group.map(wait => wait.cardId)));
  const rows = stepCards.map(row => {
    const id = row.cardId;
    const session = row.sessionId ? snapshot.sessions.find(item =>
      item.id === row.sessionId && item.projectId === projectId && item.cardId === id) : undefined;
    // Reviewing a card opens its current files. Never attribute a newer checkout
    // or an unrelated run to the session that completed this step.
    const latest = session && snapshot.sessions.find(item => item.cardId === id && item.projectId === projectId);
    const finishedCopy = !stepCardAdoption(row) && row.state === 'complete' && session?.worktreePath &&
      session.state === 'exited' && session.exitCode === 0;
    const review = finishedCopy && latest === session && canReview;
    // The later run can be a manual conflict repair. Open the current card
    // without replacing the session saved in the workflow or approving it.
    const followUp = finishedCopy && session.endedAt && latest && latest !== session &&
      latest.worktreePath === session.worktreePath && Date.parse(latest.startedAt) >= Date.parse(session.endedAt) ? latest : undefined;
    const run = followUp?.state === 'running' ? followUp.id :
      session && (row.state === 'running' || row.state === 'needs_review') ? session.id : undefined;
    const recording = row.state === 'running' && session?.state === 'exited';
    return { row, review, followUp, run, recording, title: cards.get(id)!.title, input: !!review && inputs.has(id) };
  });
  // A parallel branch can be ready on its own while another branch is
  // waiting on several inputs. Lead with the review that can unblock work.
  const next = rows.find(({ row, review, followUp }) => {
    if (state !== 'done') return review && state === 'paused' && workflow.startError?.message.startsWith('Karte „') && readyInputs.has(row.cardId);
    const waiting = snapshot.finishedRuns?.[row.cardId];
    if (!waiting) return false;
    if (review) return waiting.sessionId === row.sessionId;
    // A later review belongs to the current copy, never to the original step run.
    return canReview && followUp?.state === 'exited' && followUp.exitCode === 0 &&
      waiting.sessionId === followUp.id && waiting.at === followUp.endedAt &&
      Date.parse(waiting.at) >= Date.parse(followUp.startedAt);
  })?.row.cardId;
  const rank = ({ row, input, followUp }: typeof rows[number]) =>
    row.cardId === next ? -1 : row.state === 'needs_review' || row.state === 'manual_wait' ? 0 :
    row.state === 'running' || followUp?.state === 'running' ? 1 :
      followUp || (input && state === 'paused') ? 2 : stepCardAdoption(row) ? 5 : row.state === 'pending' ? 4 : 3;
  if (rows.length > 5) rows.sort((a, b) => rank(a) - rank(b));
  const adopted = rows.filter(({ row }) => row.state === 'complete' && stepCardAdoption(row)).length;
  const inProject = state === 'done' && adopted === rows.length;
  return { snapshot, workflow, cards, rows, complete, adopted, next, inProject, needsReview: state === 'done' && !!next };
}
