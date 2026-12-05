import type { Card, Session, Workflow } from '../shared/types';
import type { BoardWorkflowSignal } from './board-workflow-signals';
import type { WorkflowRunEvidence, WorkflowRunEvidenceRow } from '../shared/workflow-evidence';

export interface SessionAttention {
  kind: 'review' | 'manual' | 'failed' | 'stopped';
  title: string;
  detail: string;
  next: string;
}

/** A stored run or workflow state is required before the dock claims a blocker. */
export function sessionAttention(session: Session, signal: BoardWorkflowSignal | null, linkedToRun = false): SessionAttention | null {
  if (session.state === 'running') return null;
  if (session.state === 'failed') return {
    kind: 'failed', title: 'Lauf fehlgeschlagen',
    detail: session.exitCode === null ? 'Der Prozess endete mit einem Fehler; ein Exit-Code wurde nicht gespeichert.' : `Der Prozess endete mit Exit-Code ${session.exitCode}.`,
    next: 'Sitzungsausgabe öffnen und Fehler prüfen',
  };
  if (session.state === 'stopped') return {
    kind: 'stopped', title: 'Lauf gestoppt', detail: 'Der gespeicherte Laufzustand ist gestoppt.',
    next: 'Karte öffnen und über einen Neustart entscheiden',
  };
  if (linkedToRun && signal?.states.includes('needs_review')) return {
    kind: 'review', title: 'Review nötig',
    detail: 'Ein Workflowschritt wartet laut gespeichertem Zustand auf Review. Das belegt keine fertige Karte.',
    next: 'Karte öffnen und Ergebnis prüfen',
  };
  if (linkedToRun && signal?.states.includes('manual_wait')) return {
    kind: 'manual', title: 'Manueller Schritt offen',
    detail: 'Der Workflow hat einen manuellen Warteschritt für diese Karte gespeichert.',
    next: 'Karte öffnen und angefragten Schritt prüfen',
  };
  return null;
}

/** Review and manual waits must belong to this exact saved run, even when another workflow is newer on the card. */
export function workflowAttentionForSession(session: Session, workflows: Workflow[],
  evidence: Record<string, WorkflowRunEvidence>): SessionAttention | null {
  if (session.state !== 'exited') return null;
  const matches: Array<{ workflow: Workflow; row: WorkflowRunEvidenceRow }> = [];
  for (const workflow of workflows) {
    if ((workflow.state !== 'running' && workflow.state !== 'paused') || workflow.projectId !== session.projectId
      || !workflow.cardIds.includes(session.cardId)) continue;
    const saved = evidence[workflow.id];
    if (!saved || saved.projectId !== session.projectId || saved.workflowId !== workflow.id) continue;
    for (const row of saved.rows) {
      if (row.cardId === session.cardId && row.session?.id === session.id && !row.missingSession
        && Number.isInteger(row.stepIndex) && row.stepIndex >= 0 && row.stepIndex < workflow.steps.length
        && (row.state === 'needs_review' || row.state === 'manual_wait')) matches.push({ workflow, row });
    }
  }
  matches.sort((a, b) => Number(b.row.state === 'needs_review') - Number(a.row.state === 'needs_review')
    || b.workflow.updatedAt.localeCompare(a.workflow.updatedAt) || a.row.stepIndex - b.row.stepIndex);
  const match = matches[0];
  if (!match) return null;
  const context = `Workflow „${match.workflow.name}", Schritt ${match.row.stepIndex + 1}`;
  return match.row.state === 'needs_review'
    ? { kind: 'review', title: 'Review nötig',
      detail: `${context} wartet laut gespeichertem Laufbeleg auf Review. Das belegt keine fertige Karte.`,
      next: 'Karte öffnen und Review-Beleg prüfen' }
    : { kind: 'manual', title: 'Manueller Schritt offen',
      detail: `${context} wartet laut gespeichertem Laufbeleg auf einen manuellen Schritt.`,
      next: 'Karte öffnen und angefragten Schritt prüfen' };
}

/** One entry per card, ordered by the latest saved run for this agent. */
export function agentCardHistory(sessions: Session[], cards: Card[], agentId: string): Array<{ card: Card | null; session: Session }> {
  const seen = new Set<string>();
  return sessions.filter((session) => session.agentId === agentId)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt) || b.id.localeCompare(a.id))
    .filter((session) => {
      if (seen.has(session.cardId)) return false;
      seen.add(session.cardId);
      return true;
    })
    .slice(0, 8)
    .map((session) => ({ session, card: cards.find((card) => card.id === session.cardId) ?? null }));
}
