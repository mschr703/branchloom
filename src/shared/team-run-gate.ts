import type { RunDependency } from './parallel-runs';
import type { TeamHandFinish } from './team-card-releases';
import { validManagerId } from './team-manager-check-validation';

export const TEAM_RUN_BLOCKED = 'Team card prerequisites are not ready.';
/** Ask for the original source of an ordinary link held by a separate workflow. */
export const WORKFLOW_GATE_ACCEPT = 'application/vnd.branchloom.team-board+json; workflow-gates=1';
/** A worker that uses the accepted file list when preparing dependent tasks. */
export const CORRECTION_PATHS_ACCEPT = 'application/json; branchloom-correction-paths=1';


export interface TeamRunDependency {
  prerequisiteCardId: string;
  source: RunDependency['source'] | 'plan';
  /** `released`: a person finished the card by hand and someone who may accept plans confirmed it for the team. */
  status: RunDependency['status'] | 'member';
  detail: string;
  /** Only a shared, authenticated member receipt can expose a run link. */
  runId: string | null;
  /** A person finished the card. Never part of the older gate on the wire, see `olderRunGate`. */
  hand?: TeamHandFinish;
  /** Separate from the stable wire format. Never sufficient to grant a release. */
  overlap?: true;
  /** A previously accepted correction has lost its source permission. Informational only. */
  withdrawn?: true;
  /** What would still be missing without the confirmation. */
  waits?: string;
}

/** This is just the dependency check. It conveys no launch permission or integration approval. */
export interface TeamRunGate {
  cardId: string;
  canStart: boolean;
  dependencies: TeamRunDependency[];
}

/** Fixed messages prevent local notes, paths, credentials or arbitrary agent output entering the shared board. */
export const TEAM_RUN_READY = {
  workflow: 'Der aktuelle Workflow-Schritt des Vorgängers ist belegt.',
  approved: 'Die aktuelle QA des Vorgängers wurde ausdrücklich freigegeben.',
  released: 'Der Vorgänger ist von Hand erledigt und freigegeben. Dahinter steht kein Agentenlauf.',
  member: 'Das Gerät meldet den erfolgreichen Vorgängerlauf. Dateien werden nicht automatisch übernommen.',
} as const;
export const TEAM_RUN_WAITING = {
  supplement: 'Der Nachtrag zum Vorgänger braucht noch eine bestätigte Prüfung.',
  plan: 'Der vorherige Ablauf ist noch nicht vollständig abgeschlossen.',
  missing: 'Für den Vorgänger fehlt ein aktueller Laufbeleg.',
  archived: 'Der Vorgänger ist archiviert. Prüft die Abhängigkeit.',
  active: 'Der Vorgänger hat einen reservierten oder aktiven Lauf.',
  local: 'Der letzte lokale Lauf braucht einen abgeschlossenen Workflow-Schritt oder eine QA-Freigabe.',
  failed: 'Der letzte Vorgängerlauf wurde gestoppt oder war nicht erfolgreich.',
  unverified: 'Start und Erfolg des letzten Laufs sind nicht belegt. Startet den Vorgänger erneut.',
  access: 'Die Startberechtigung des ausführenden Mitglieds ist nicht mehr bestätigt.',
  changed: 'Die Vorgängerkarte oder ihre Planung hat sich geändert. Startet sie erneut.',
  base: 'Der Git-Ausgangsstand hat sich geändert. Startet den Vorgänger auf der aktuellen Basis.',
  agreement: 'Die Team-Absprache passt nicht mehr zum Vorgängerlauf. Prüft sie vor einem neuen Start.',
  question: 'Offene Frage. Ein Team-Admin kann die Antwort über „Absprache bearbeiten“ ergänzen und neu bestätigen. Danach den Vorgänger erneut starten.',
  unfetched: 'Der Abruf der Antwort ist nicht belegt. Startet den Vorgänger mit der vorliegenden Antwort erneut.',
  proof: 'Für den Vorgänger fehlt ein gültiger Feldnachweis.',
} as const;

function invalid(): never { throw new Error('Invalid team card prerequisites.'); }

function exact(value: unknown, fields: string[]) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
    (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) ||
    Object.keys(value).length !== fields.length || !fields.every(field => Object.hasOwn(value, field))) invalid();
  return value as Record<string, unknown>;
}

export function checkedTeamRunGate(value: unknown, cardId: string, workflowGates = false,
  overlappingInputs?: unknown, withdrawnInputs?: unknown): TeamRunGate {
  const gate = exact(value, ['cardId', 'canStart', 'dependencies']);
  if (!validManagerId(cardId) || gate.cardId !== cardId || !Array.isArray(gate.dependencies) || gate.dependencies.length > 8) invalid();
  const cards = new Set([cardId.toLowerCase()]);
  const runs = new Set<string>();
  const dependencies = Array.from(gate.dependencies, (item): TeamRunDependency => {
    const { prerequisiteCardId, source, status, detail, runId } =
      exact(item, ['prerequisiteCardId', 'source', 'status', 'detail', 'runId']);
    if (!validManagerId(prerequisiteCardId) || cards.has(prerequisiteCardId.toLowerCase())
      || (source !== 'manual' && source !== 'split' && source !== 'whiteboard' && source !== 'plan')
      || (!workflowGates && source !== 'plan' && detail === TEAM_RUN_WAITING.plan)
      || (status !== 'blocked' && status !== 'member' && status !== 'workflow' && status !== 'approved')
      || typeof detail !== 'string' || (status === 'blocked'
        ? !Object.values(TEAM_RUN_WAITING).some(text => text === detail)
        : detail !== TEAM_RUN_READY[status])) invalid();
    cards.add(prerequisiteCardId.toLowerCase());
    if (status === 'member') {
      if (!validManagerId(runId) || runs.has(runId.toLowerCase())) invalid();
      runs.add(runId.toLowerCase());
    } else if (runId !== null) invalid();
    return { prerequisiteCardId, source, status, detail, runId: runId as string | null };
  });
  for (const [key, ids] of [['overlap', overlappingInputs], ['withdrawn', withdrawnInputs]] as const) {
    if (ids === undefined) continue;
    if (!Array.isArray(ids) || ids.length > dependencies.length) invalid();
    for (const id of ids) {
      const match = dependencies.find(item => item.prerequisiteCardId === id);
      if (!match || match.overlap || match.withdrawn || match.status !== 'blocked' || match.detail !== TEAM_RUN_WAITING.supplement) invalid();
      match[key] = true;
    }
  }
  const canStart = dependencies.every(item => item.status !== 'blocked');
  if (gate.canStart !== canStart) invalid();
  return { cardId, canStart, dependencies };
}
