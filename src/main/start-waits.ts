import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { CardStartRequest, WaitingStart } from '../shared/start-package';
import { agentBrowserPolicy } from './agent-browser-policy';
import { agentCardMetadataEnabled } from './agent-card-metadata';
import { resolveAgentLauncher } from './agent-launcher';
import { cardAgentChoice } from './card-agent-choice';
import { cardWorkspace, savedCardWorkspace } from './card-workspace';
import { claudeCommands } from './claude-commands';
import { heldStarts, holdStart } from './device-runs';
import { directReviewRoute } from './direct-auto-review';
import { cardRunGate } from './parallel-runs';
import { phaseRules } from './phase-rules';
import { reviewPredecessorCode } from './predecessor-code';
import { projectCodexWorkflowAccess } from './project-agent-rights';
import { checkStudioTarget, studioPlace, usesStudio } from './roblox-studio';
import type { StudioStore } from './store';
import { workflowRoundGeneration } from './workflow-round-ledger';
import { localProject } from './worktree-basis';

/** Whoever asked first is first in the map. It ends with the app: an agent that starts by itself after a restart would surprise everybody. */
const lines = new WeakMap<Database.Database, Map<string, { asked: WaitingStart; full: () => boolean; go: () => void; stop: () => void }>>();
const lineOf = ({ db }: StudioStore) => lines.get(db) ?? lines.set(db, new Map()).get(db)!;

/** Only a place is missing, on this device or in Roblox Studio. The start itself says everything else that holds a card back. */
function noPlace(store: StudioStore, { cardId, agentId, mode }: CardStartRequest): boolean {
  try {
    const inStudio = agentId !== undefined && mode !== 'interactive' && usesStudio(store, cardId, store.agent(agentId));
    return cardRunGate(store, cardId, undefined, inStudio).waitsForSlot === true;
  } catch { return false; }
}

export const waitingStart = (store: StudioStore, cardId: string): WaitingStart | undefined => lineOf(store).get(cardId)?.asked;

/** A person asked for the start of this card, and it waits or is being prepared. Nobody else may take the card then. */
export const startAsked = (store: StudioStore, cardId: string): boolean => lineOf(store).has(cardId) || heldStarts(store.db).some(start => start.cardId === cardId);

/** Call when a place may be free, before a queue takes it for its next card. */
export function advanceStarts(store: StudioStore): void {
  for (const wait of lineOf(store).values()) if (!wait.full()) wait.go();
}

export function endStartWait(store: StudioStore, cardId: string): void { lineOf(store).get(cardId)?.stop(); }

/** Like a waiting card message, the request keeps its recipient and rights. Only the digest stays in memory. */
function destination(store: StudioStore, request: CardStartRequest) {
  const { cardId } = request, { db } = store, card = store.card(cardId), { projectId } = card;
  const column = store.column(card.columnId), agentId = request.agentId ?? column.agentId;
  const agent = agentId ? store.agent(agentId) : null;
  const revision = db.prepare('SELECT content_revision FROM cards WHERE id=?').pluck().get(cardId);
  const pictures = db.prepare("SELECT id FROM card_feedback_pictures WHERE card_id=? AND workspace_id='' ORDER BY position").pluck().all(cardId);
  const access = agent?.kind === 'codex' ? projectCodexWorkflowAccess(store, projectId).mode
    : agent?.kind === 'claude' ? claudeCommands(db, projectId).allowed : null;
  const target = request.mode === 'one-shot' && agent && usesStudio(store, cardId, agent) ? studioPlace(db, projectId) : null;
  checkStudioTarget(request.expectedStudioKey, target);
  // A local base from before sharing can reappear when the first folder is created.
  // Bind the stored choice and the enforced team base separately, not that derived view.
  const team = cardWorkspace(db, cardId)?.team;
  return createHash('sha256').update(JSON.stringify([request, projectId, store.project(projectId).path, localProject(store, projectId),
    revision, card.archivedAt, card.completedAt, card.wireframeRequired, card.nextStep, card.planningArea, card.labels, pictures, store.latestSession(cardId)?.id,
    column.id, column.agentId, column.model, column.effort, phaseRules(store, column.id), agent, agent && resolveAgentLauncher(agent.command),
    cardAgentChoice(db, cardId), savedCardWorkspace(db, cardId), team && [team.commit, team.branch, team.by, team.at],
    access, target?.key, agentBrowserPolicy(store, projectId),
    agentCardMetadataEnabled(store, projectId), workflowRoundGeneration(db, projectId), directReviewRoute(store, projectId)])).digest('hex');
}

const changed = 'Auftrag, Ziel oder Rechte haben sich geändert. Prüfe den Kartenstart erneut.';

/** Capture before waiting. A first preparation may create a worktree, never replace the one selected. */
export function requestedStart(store: StudioStore, request: CardStartRequest, signal?: AbortSignal) {
  const { cardId, useWorktree, withoutCode } = request;
  if (startAsked(store, cardId)) throw new Error('This card already waits for a free place.');
  if (withoutCode !== undefined && (!Array.isArray(withoutCode) || withoutCode.some(id => typeof id !== 'string')))
    throw new Error(changed);
  const scope = destination(store, request);
  let tree = store.cardWorktree(cardId);
  const read = () => reviewPredecessorCode(store, cardId, useWorktree === true, withoutCode);
  const approved = withoutCode?.length ? read()?.states : undefined;
  const check = () => {
    signal?.throwIfAborted();
    if (scope !== destination(store, request) || JSON.stringify(store.cardWorktree(cardId)) !== JSON.stringify(tree)) throw new Error(changed);
  };
  const predecessors = () => {
    const current = read();
    if (current) for (const [id, state] of current.states) if (approved?.get(id) !== state) throw new Error(changed);
    return current;
  };
  return { signal, check, predecessors,
    preparedFolder: () => { tree ??= store.cardWorktree(cardId); },
    launch<T>(run: () => T): T {
      check();
      const consent = predecessors();
      const session = run();
      // A refused start leaves no exception. A failed receipt must not invite a second launch.
      if (session && consent) try { consent.remember(); }
      catch { console.warn('[Branchloom] Missing-code confirmation could not be saved.'); }
      return session;
    } };
}

/** Runs the start a person asked for as soon as there is a place. Null when the person stopped waiting. */
export async function startWhenFree<T>(store: StudioStore, request: CardStartRequest,
  start: (guard: ReturnType<typeof requestedStart>) => Promise<T>, onFree: (projectId: string) => void): Promise<T | null> {
  const { cardId, agentId, model, effort, prompt } = request, line = lineOf(store), { projectId } = store.card(cardId), full = () => noPlace(store, request);
  const controller = new AbortController(), guard = requestedStart(store, request, controller.signal);
  const busy = full();
  const giveBack = await new Promise<(() => void) | null>(resolve => {
    let preparing = false;
    const go = () => { preparing = true; resolve(holdStart(store.db, { projectId, cardId })); };
    line.set(cardId, { asked: { agentId, model, effort, prompt }, full: () => preparing || full(), go,
      stop: () => {
        controller.abort();
        if (!preparing) { line.delete(cardId); resolve(null); }
      } });
    if (!busy) go();
  });
  if (!giveBack) return null;
  try {
    guard.check();
    return await start(guard);
  } catch (error) {
    if (controller.signal.aborted) return null;
    throw error;
  } finally { line.delete(cardId); giveBack(); onFree(projectId); }
}
