import { renewedInput } from './team-input-renewal';
import type { TeamFinishedCard, TeamFinishedCorrection } from '../shared/team-finished-card';
import { codeOf, type Predecessor, type PredecessorCode } from './predecessor-code';
import { cardFacts, newestFirst } from './predecessor-results';
import { sharedTeamTitle } from './sensitive-content';
import type { StudioStore } from './store';
import { resolveCardRunBase } from './team-card-base';
import { coordinationForCard } from './team-coordination';
import { TEAM_RUN_BLOCKED, teamRunGates } from './team-run-gate';
import { sharedGit, sharedRuns } from './team-shared-runs';

/** A device can do nothing with the folders of another one. */
const sharedCode = ({ commit, reason }: PredecessorCode): TeamFinishedCard['code'] => reason === null ? commit ? { commit, reason } : null
  : { commit, reason: reason === 'unknown' ? reason : 'apart' };

/** The finished cards a team card waited for directly, for the agent of a member. Within a team agreement the agreement passes results on. */
export function finishedTeamCards(store: StudioStore, cardId: string, hosted: boolean, reports?: string[]): TeamFinishedCard[] {
  const { projectId } = store.card(cardId);
  const peers = new Set(coordinationForCard(store, cardId)?.cards.map(({ id }) => id));
  // Receipts stay in the private start request. Never add file names or transfer IDs to the board gate.
  const corrections = new Map<string, TeamFinishedCorrection>();
  const done = teamRunGates(store, projectId, [cardId], hosted, corrections).get(cardId)!.dependencies
    .filter(({ status, prerequisiteCardId }) => status !== 'blocked' && !peers.has(prerequisiteCardId));
  const base = done.length ? resolveCardRunBase(store, projectId, cardId, hosted).commit : null;
  return newestFirst(done.map((dependency): TeamFinishedCard => {
    const { prerequisiteCardId, status, runId } = dependency;
    const { title } = store.card(prerequisiteCardId);
    const approval = renewedInput(dependency);
    if (approval) {
      if (approval.commit !== base) throw Error(TEAM_RUN_BLOCKED);
      return { cardId: prerequisiteCardId, title: sharedTeamTitle(title), done: 'confirmed', at: approval.at,
        changed: false, corrected: false, notes: null, git: null, code: { commit: approval.commit, reason: null },
        reviewed: { id: approval.id, revision: approval.revision, paths: approval.paths } };
    }
    const card: Predecessor = { cardId: prerequisiteCardId, title, by: status === 'released' || status === 'approved' ? status : 'workflow',
      revision: store.db.prepare('SELECT content_revision FROM cards WHERE id = ?').pluck().get(prerequisiteCardId) as number };
    const code = base ? codeOf(store, card.cardId, { project: store.project(projectId).path, commit: base, base, own: true }) : null;
    const runs = sharedRuns(store, card.cardId, 5, runId);
    const { done: end, at, changed, corrected, notes, git, reports: sources } = cardFacts(store, card, code, runs);
    const correction = runId && corrections.get(runId);
    if (correction && (end !== 'run' || runs[0]?.sessionId !== runId || code?.reason !== null ||
      code.commit !== (correction.carriedTo?.commit ?? correction.commit) || base !== code.commit)) throw Error(TEAM_RUN_BLOCKED);
    // A clipped Git summary is useful for display only. Do not invent a CLI report.
    const preview = correction && runs[0]?.git ? { head: correction.commit, committed: true, dirty: false,
      files: correction.paths.slice(0, 8), fileCount: correction.paths.length } : null;
    if (sources) reports?.push(...sources);
    return { cardId: card.cardId, title: sharedTeamTitle(title), done: end, at, changed, corrected, notes,
      git: correction ? preview : sharedGit(git), code: code && sharedCode(code), ...(correction && { correction }) };
  }));
}
