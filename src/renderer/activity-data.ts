import { terminalSetup } from '../shared/claude-setup';
import { changedSinceCardWait, workflowStepProgress } from './workflow-step-progress';
import { isQueueRoute } from '../shared/queue-route';
import { agentCaption, type AgentCaption } from './agent-caption';
import type { AgentPreset, Card, ProjectSnapshot, Session, Workflow } from '../shared/types';

export type ActivityKind = 'session' | 'workflow' | 'card';
export type ActivityStatus = 'running' | 'attention' | 'finished' | 'stopped' | 'paused' | 'idle';
export type ActivityKindFilter = 'all' | ActivityKind;
export type ActivityStatusFilter = 'all' | ActivityStatus;

export interface ActivityItem {
  kind: ActivityKind;
  id: string;
  targetId: string;
  missingTarget?: boolean;
  sessionId?: string;
  agentId?: string;
  endedAt?: string | null;
  lastOutputAt?: string | null;
  title: string;
  subtitle: string;
  agentCaption?: AgentCaption;
  status: ActivityStatus;
  statusLabel: string;
  timestamp: string;
  durationMs: number | null;
  exitCode: number | null;
  detail: string;
}

export function sessionDuration(session: Session, now: number): number | null {
  const start = Date.parse(session.startedAt);
  const end = session.endedAt ? Date.parse(session.endedAt) : session.state === 'running' ? now : NaN;
  return Number.isFinite(start) && Number.isFinite(end) && end >= start ? end - start : null;
}

export function sessionStatus(session: Session, interrupted = false): { status: ActivityStatus; label: string } {
  if (session.state === 'running') return { status: 'running', label: terminalSetup(session) ? 'Wartet auf dich' : 'Läuft' };
  if (interrupted) return { status: 'attention', label: 'Unterbrochen' };
  if (session.limitWait) return { status: 'paused', label: 'Wartet' };
  if (session.state === 'failed' || (session.state === 'exited' && session.exitCode !== null && session.exitCode !== 0)) return { status: 'attention', label: 'Fehlgeschlagen' };
  if (session.answerPausedAt) return { status: 'paused', label: 'Pausiert' };
  if (session.state === 'stopped') return { status: 'stopped', label: 'Gestoppt' };
  return { status: 'finished', label: 'Beendet' };
}

function workflowStatus(snapshot: ProjectSnapshot, workflow: Workflow): { status: ActivityStatus; label: string; detail: string } {
  if (workflow.state === 'running' && workflow.slotWait) return { status: 'idle', label: workflow.slotWait === 'review' ? 'Wartet' : 'Wartet auf Platz',
    detail: { device: 'Wartet auf einen freien Platz auf diesem Gerät', project: 'Alle Plätze dieses Projekts sind belegt', review: 'Wartet auf die Prüfung der Vorgängerkarte',
      studio: 'Wartet auf Roblox Studio' }[workflow.slotWait] };
  if (workflow.state === 'running') return { status: 'running', label: 'Läuft', detail: `Schritt ${Math.min(workflow.currentStep + 1, workflow.steps.length)} von ${workflow.steps.length}` };
  if (workflow.adoptedAt) return { status: 'finished', label: 'Fertig', detail: 'Mit dem Übernehmen beendet' };
  // Only inspect copies for steps with a decision. A later correction in
  // the same copy can be pending even though the original run has ended.
  if (workflow.state === 'done' && workflow.stepCards?.some(row => snapshot.finishedRuns?.[row.cardId]) &&
      workflowStepProgress(snapshot, workflow, true)?.needsReview)
    return { status: 'attention', label: 'Prüfung offen', detail: 'Änderungen prüfen' };
  if (workflow.state === 'done') return { status: 'finished', label: 'Fertig', detail: `${workflow.steps.length} ${workflow.steps.length === 1 ? 'Schritt' : 'Schritte'} abgeschlossen` };
  if (workflow.state === 'cancelled') return { status: 'stopped', label: 'Abgebrochen', detail: 'Offene Schritte wurden aus dem Ablauf gelöst' };
  if (changedSinceCardWait(workflow)) return { status: 'paused', label: 'Pausiert', detail: 'Wartet auf Fortsetzung' };
  if (workflow.startError) return { status: 'attention', label: 'Start fehlgeschlagen', detail: 'Startbedingungen prüfen' };
  if (workflow.state === 'draft') return { status: 'idle', label: 'Entwurf', detail: 'Noch nicht gestartet' };
  if (workflow.limitWait) return { status: 'paused', label: 'Wartet', detail: 'Nutzungslimit erreicht' };
  if (workflow.pauseReason === 'wireframe') return { status: 'attention', label: 'Designfreigabe nötig', detail: 'Wireframe prüfen' };
  if (workflow.pauseReason === 'haltpoint') return { status: 'paused', label: 'Haltepunkt erreicht', detail: 'Wartet auf Fortsetzung' };
  if (workflow.pauseReason === 'user') return { status: 'paused', label: 'Pausiert', detail: 'Vom Nutzer pausiert' };
  if (workflow.refused) return { status: 'attention', label: 'Nicht freigegeben', detail: 'Antwort der Prüfung lesen' };
  if (workflow.pauseReason === 'review') return { status: 'attention', label: 'Prüfung nötig', detail: 'Agentenlauf prüfen' };
  if (workflow.pauseReason === 'manual') return { status: 'attention', label: 'Bestätigung nötig', detail: 'Manuellen Schritt abschließen' };
  if (workflow.pauseReason === 'approval') return { status: 'attention', label: 'Freigabe nötig', detail: 'Nächsten Schritt freigeben' };
  return { status: 'paused', label: 'Pausiert', detail: 'Pausengrund nicht erfasst' };
}

function sessionItem(session: Session, cards: Map<string, Card>, agents: Map<string, AgentPreset>, now: number,
  kind: 'session' | 'card', interrupted: boolean): ActivityItem {
  const card = cards.get(session.cardId);
  const agent = agents.get(session.agentId);
  const prefix = kind === 'card' ? 'Karte · ' : 'Agentenlauf · ';
  const caption = agent ? agentCaption({ name: agent.name, kind: agent.kind, role: agent.role }) : undefined;
  const state = sessionStatus(session, interrupted);
  return {
    kind, id: kind === 'card' ? session.cardId : session.id, targetId: session.cardId,
    title: card?.title ?? 'Entfernte Karte', missingTarget: !card,
    sessionId: session.id, agentId: session.agentId, endedAt: session.endedAt, lastOutputAt: session.lastOutputAt,
    subtitle: prefix + (caption?.text ?? 'Entfernter Agent'), agentCaption: caption,
    status: state.status, statusLabel: state.label, timestamp: session.startedAt,
    durationMs: sessionDuration(session, now), exitCode: session.exitCode,
    detail: kind === 'card' ? 'Letzter Agentenlauf dieser Karte' : 'Agentenlauf',
  };
}

export function activityItems(snapshot: ProjectSnapshot, now: number, kind: ActivityKindFilter = 'all'): ActivityItem[] {
  const cardById = new Map(snapshot.cards.map((card) => [card.id, card]));
  const agentById = new Map(snapshot.agents.map((agent) => [agent.id, agent]));
  const interrupted = new Set(snapshot.interruptedSessions?.map((item) => item.sessionId));
  const latestByCard = new Map<string, Session>();
  for (const session of snapshot.sessions) {
    const previous = latestByCard.get(session.cardId);
    if (!previous || session.startedAt > previous.startedAt) latestByCard.set(session.cardId, session);
  }
  const sessions = snapshot.sessions.map((session) => sessionItem(session, cardById, agentById, now, 'session', interrupted.has(session.id)));
  const workflows = snapshot.workflows.filter(workflow => !isQueueRoute(workflow)).map((workflow): ActivityItem => {
    const state = workflowStatus(snapshot, workflow);
    const count = workflow.stepCards?.length ?? workflow.cardIds.length;
    return { kind: 'workflow', id: workflow.id, targetId: workflow.id, title: workflow.name,
      subtitle: `Workflow · ${count} ${count === 1 ? 'Karte' : 'Karten'}`, status: state.status,
      statusLabel: state.label, timestamp: workflow.updatedAt, durationMs: null, exitCode: null, detail: state.detail };
  });
  const cards = snapshot.cards.map((card: Card): ActivityItem => {
    const latest = latestByCard.get(card.id);
    return latest ? sessionItem(latest, cardById, agentById, now, 'card', interrupted.has(latest.id))
      : { kind: 'card', id: card.id, targetId: card.id, title: card.title, subtitle: 'Karte', status: 'idle',
        statusLabel: 'Ohne sichtbaren Lauf', timestamp: card.updatedAt, durationMs: null, exitCode: null,
        detail: card.archivedAt ? 'Archiviert' : 'Karte' };
  });
  const result = kind === 'session' ? sessions : kind === 'workflow' ? workflows : kind === 'card' ? cards : [...sessions, ...workflows, ...cards.filter((card) => card.status === 'idle')];
  // Keep running work visible even when many cards have been edited since a run started.
  const group = (row: ActivityItem) => row.status === 'running' ? 0 : row.kind === 'card' && !row.sessionId ? 2 : 1;
  return result.sort((a, b) => group(a) - group(b) || b.timestamp.localeCompare(a.timestamp));
}

const dayLabel = new Intl.DateTimeFormat('de-DE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

/** Group by local calendar day. A card update is never a recorded agent start. */
export function activityGroups(rows: ActivityItem[], now: number) {
  const today = new Date(now);
  const yesterday = new Date(now);
  yesterday.setDate(today.getDate() - 1);
  const groups = new Map<string, ActivityItem[]>();
  for (const row of rows) {
    const date = new Date(row.timestamp);
    const group = row.status === 'running' ? 'Läuft jetzt'
      : row.kind === 'card' && !row.sessionId ? 'Karten ohne Lauf im geladenen Verlauf'
      : !Number.isFinite(date.getTime()) ? 'Zeit unbekannt'
      : date.toDateString() === today.toDateString() ? 'Heute'
      : date.toDateString() === yesterday.toDateString() ? 'Gestern' : dayLabel.format(date);
    const entries = groups.get(group);
    if (entries) entries.push(row);
    else groups.set(group, [row]);
  }
  return [...groups];
}

export function formatDuration(value: number | null): string {
  if (value === null) return 'nicht erfasst';
  const seconds = Math.floor(value / 1000);
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ${seconds % 60} s`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}
