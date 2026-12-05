import type { Card, Session } from '../shared/types';
import type { BoardWorkflowSignal } from './board-workflow-signals';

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
