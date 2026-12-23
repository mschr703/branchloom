import type { TeamFinishedCard } from '../shared/team-finished-card';
import { codeOf, type Predecessor, type PredecessorCode } from './predecessor-code';
import { cardFacts, everyRun, newestFirst } from './predecessor-results';
import { sharedTeamTitle } from './sensitive-content';
import type { StudioStore } from './store';
import { resolveCardRunBase } from './team-card-base';
import { coordinationForCard } from './team-coordination';
import { teamRunGates } from './team-run-gate';

/** A device can do nothing with the folders of another one. */
const sharedCode = ({ commit, reason }: PredecessorCode, here: boolean): TeamFinishedCard['code'] => reason === null ? commit ? { commit, reason } : null
  : { commit: here ? null : commit, reason: reason === 'unknown' ? reason : 'apart' };

/** The finished cards a team card waited for directly, for the agent of a member. Within a team agreement the agreement passes results on. */
export function finishedTeamCards(store: StudioStore, cardId: string, hosted: boolean): TeamFinishedCard[] {
  const { projectId } = store.card(cardId);
  const peers = new Set(coordinationForCard(store, cardId)?.cards.map(({ id }) => id));
  const done = teamRunGates(store, projectId, [cardId], hosted).get(cardId)!.dependencies
    .filter(({ status, prerequisiteCardId }) => status !== 'blocked' && !peers.has(prerequisiteCardId));
  const base = done.length ? resolveCardRunBase(store, projectId, cardId, hosted).commit : null;
  return newestFirst(done.map(({ prerequisiteCardId, status, runId }): TeamFinishedCard => {
    const { title } = store.card(prerequisiteCardId);
    const card: Predecessor = { cardId: prerequisiteCardId, title, by: status === 'released' || status === 'approved' ? status : 'workflow',
      revision: store.db.prepare('SELECT content_revision FROM cards WHERE id = ?').pluck().get(prerequisiteCardId) as number };
    const runs = everyRun(store, card.cardId, 5, runId), here = runs.length > 0 && !runs[0]!.elsewhere;
    const code = base ? codeOf(store, card.cardId, { project: store.project(projectId).path, commit: base, base, own: true }) : null;
    // Runs of this device do not mix with those of members, so that nothing of them slips in.
    const { done: end, at, changed, corrected, notes, git } = cardFacts(store, card, code, here ? runs.slice(0, 1) : runs.filter(({ elsewhere }) => elsewhere));
    return { cardId: card.cardId, title: sharedTeamTitle(title), done: end, at, changed, ...(here ? { corrected: false, withheld: end !== 'user', notes: null, git: null }
      : { corrected, withheld: false, notes, git: git && { head: git.head, committed: git.committed, dirty: git.dirty, files: git.files, fileCount: git.fileCount } }),
    code: code && sharedCode(code, here) };
  }));
}
