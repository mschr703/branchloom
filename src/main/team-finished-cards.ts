import type { TeamFinishedCard } from '../shared/team-finished-card';
import { codeOf, type Predecessor, type PredecessorCode } from './predecessor-code';
import { cardFacts, newestFirst } from './predecessor-results';
import { sharedTeamTitle } from './sensitive-content';
import type { StudioStore } from './store';
import { resolveCardRunBase } from './team-card-base';
import { coordinationForCard } from './team-coordination';
import { teamRunGates } from './team-run-gate';
import { sharedGit, sharedRuns } from './team-shared-runs';

/** A device can do nothing with the folders of another one. */
const sharedCode = ({ commit, reason }: PredecessorCode): TeamFinishedCard['code'] => reason === null ? commit ? { commit, reason } : null
  : { commit, reason: reason === 'unknown' ? reason : 'apart' };

/** The finished cards a team card waited for directly, for the agent of a member. Within a team agreement the agreement passes results on. */
export function finishedTeamCards(store: StudioStore, cardId: string, hosted: boolean, reports?: string[]): TeamFinishedCard[] {
  const { projectId } = store.card(cardId);
  const peers = new Set(coordinationForCard(store, cardId)?.cards.map(({ id }) => id));
  const done = teamRunGates(store, projectId, [cardId], hosted).get(cardId)!.dependencies
    .filter(({ status, prerequisiteCardId }) => status !== 'blocked' && !peers.has(prerequisiteCardId));
  const base = done.length ? resolveCardRunBase(store, projectId, cardId, hosted).commit : null;
  return newestFirst(done.map(({ prerequisiteCardId, status, runId }): TeamFinishedCard => {
    const { title } = store.card(prerequisiteCardId);
    const card: Predecessor = { cardId: prerequisiteCardId, title, by: status === 'released' || status === 'approved' ? status : 'workflow',
      revision: store.db.prepare('SELECT content_revision FROM cards WHERE id = ?').pluck().get(prerequisiteCardId) as number };
    const code = base ? codeOf(store, card.cardId, { project: store.project(projectId).path, commit: base, base, own: true }) : null;
    const { done: end, at, changed, corrected, notes, git, reports: sources } = cardFacts(store, card, code, sharedRuns(store, card.cardId, 5, runId));
    if (sources) reports?.push(...sources);
    return { cardId: card.cardId, title: sharedTeamTitle(title), done: end, at, changed, corrected, notes, git: sharedGit(git), code: code && sharedCode(code) };
  }));
}
