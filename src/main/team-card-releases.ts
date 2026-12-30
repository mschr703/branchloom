import { inspectOrApprove, needsInputSelection, renewedInput } from './team-input-renewal';
import { checkedTeamCardRelease, TEAM_RELEASE_AGREEMENT, TEAM_RELEASE_BUSY, TEAM_RELEASE_CHANGED, TEAM_RELEASE_DENIED, TEAM_RELEASE_OPEN,
  type TeamCardRelease, type TeamCardReleaseResult } from '../shared/team-card-releases';
import { TEAM_RUN_WAITING } from '../shared/team-run-gate';
import { isCardReference } from './card-reference-lock';
import { agreementHold, dropRelease, finishedByHand, handFinish, saveRelease } from './card-releases';
import { runDependencyRows } from './parallel-runs';
import type { StudioStore } from './store';
import { busyCards } from './team-coordination';
import { teamRunGates } from './team-run-gate';
import { requireTeamProjectCapability } from './team-workspace';

/** The same people who decide the order of the cards also answer for a card that was finished without a run. */
function authorize(store: StudioStore, credential: string, input: TeamCardRelease): string {
  try {
    const actor = requireTeamProjectCapability(store.db, credential, input.projectId, 'manage_task');
    requireTeamProjectCapability(store.db, credential, input.projectId, 'accept_plan');
    if (actor.workspaceId === input.workspaceId && actor.id === input.expectedMemberId && (actor.role === 'owner' || actor.role === 'admin')) return actor.id;
  } catch {
    // Keep unavailable projects, accounts and credentials indistinguishable.
  }
  throw new Error(TEAM_RELEASE_DENIED);
}

/**
 * Releases the cards that wait for a card finished by hand, or takes that back. All of them or none. It starts no agent and
 * changes no card, so a lost answer can simply be sent again. An answer that still counts stays as it is.
 */
export function releaseTeamCards(store: StudioStore, credential: string, value: unknown, hosted: boolean): TeamCardReleaseResult {
  const input = checkedTeamCardRelease(value);
  const { projectId, cardId, cardIds, released } = input, { db } = store;
  return db.transaction(() => {
    const by = authorize(store, credential, input);
    const current = db.prepare('SELECT 1 FROM cards WHERE id=? AND project_id=? AND content_revision=? AND archived_at IS NULL').get(cardId, projectId, input.expectedRevision);
    const links = new Map(runDependencyRows(store, cardIds).filter(row => row.prerequisite_id === cardId && row.project_id === projectId).map(row => [row.child_card_id, row]));
    if (!current || links.size !== cardIds.length || isCardReference(db, cardId)) throw new Error(TEAM_RELEASE_CHANGED);
    if (busyCards(db, new Set(released ? [cardId] : cardIds))) throw new Error(TEAM_RELEASE_BUSY);
    if (input.renewal) {
      const child = cardIds[0]!;
      if (!hosted || isCardReference(db, child) ||
          busyCards(db, new Set([child])) || agreementHold(store, cardId)) throw Error(TEAM_RELEASE_CHANGED);
      const gate = () => teamRunGates(store, projectId, [child], true).get(child)!;
      const link = gate().dependencies.find(edge => edge.prerequisiteCardId === cardId);
      if (!link || (link.source !== links.get(child)?.source && link.source !== 'plan') ||
          (!link.withdrawn && !(input.renewal.action === 'approve' && renewedInput(link)))) throw Error(TEAM_RELEASE_CHANGED);
      const answer = inspectOrApprove(store, input, by);
      if (input.renewal.action === 'inspect') return answer;
      const next = gate();
      if (!next.dependencies.some(edge => edge.prerequisiteCardId === cardId && edge.status === 'approved'))
        throw Error(TEAM_RELEASE_CHANGED);
      return { ...answer, free: next.canStart && !needsInputSelection(next) ? [child] : [] };
    }
    if (released) {
      if (!finishedByHand(db, cardId)) throw new Error(TEAM_RELEASE_OPEN);
      if (agreementHold(store, cardId)) throw new Error(TEAM_RELEASE_AGREEMENT);
    }
    const before = released ? teamRunGates(store, projectId, cardIds, hosted) : null;
    // A retry can arrive after a local session's supporting information changed.
    // Acknowledge only existing, identical local receipts. Never refresh them or unlock a card.
    if (hosted === false && before && cardIds.every(child => {
      const known = before.get(child)?.dependencies.find(item => item.prerequisiteCardId === cardId);
      return known?.source === 'manual' && known.status === 'blocked' && known.detail === TEAM_RUN_WAITING.supplement
        && handFinish(store, links.get(child)!)?.by === by
        && !!db.prepare(`SELECT 1 FROM card_dependency_releases WHERE child_card_id=? AND prerequisite_card_id=?
          AND content_revision=? AND session_id IS NOT NULL AND member_run_id IS NULL`).get(child, cardId, input.expectedRevision);
    })) return { cardId, released, cardIds, free: [] };
    for (const [child, link] of links) {
      if (!released) {
        db.prepare(`UPDATE team_input_renewals SET token='',id=hex(randomblob(16)),generation=hex(randomblob(16))
          WHERE child=? AND parent=? AND token<>''`).run(child,cardId);
        dropRelease(db, child, cardId);
        continue;
      }
      const known = before!.get(child)?.dependencies.find(item => item.prerequisiteCardId === cardId);
      // An outside link keeps its original source while waiting for the producer's workflow.
      if (!known || known.source === 'plan' || known.detail === TEAM_RUN_WAITING.plan || known.detail === TEAM_RUN_WAITING.supplement) throw new Error(TEAM_RELEASE_CHANGED);
      if (known.status !== 'released') saveRelease(db, link, by);
    }
    const gates = teamRunGates(store, projectId, cardIds, hosted);
    const free = released ? cardIds.filter(id => {
      const gate = gates.get(id)!;
      return gate.canStart && !needsInputSelection(gate);
    }) : [];
    return { cardId, released, cardIds, free };
  }).immediate();
}
