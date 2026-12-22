import { MANAGER_CODE_HIDDEN, type TeamManagerGroupStatus } from '../shared/team-manager-coordination';
import type { TeamCoordinationLink } from '../shared/team-coordination';

/** A result needs one distinct, completed run per card on the current agreement. */
export function finishedGroup(group: TeamManagerGroupStatus) {
  return !group.stale && !group.locked && group.cardIds.length >= 2 &&
    group.runs.length === group.cardIds.length && new Set(group.cardIds).size === group.cardIds.length &&
    new Set(group.runs.map(run => run.runId)).size === group.runs.length &&
    group.cardIds.every(id => group.runs.some(run => run.cardId === id && run.runId && run.state === 'finished'));
}

/** The coordinator keeps results about code from this person. They can neither review them nor open a report. */
export function hiddenResults(group: TeamManagerGroupStatus) {
  return group.state === 'unchecked' && group.detail === MANAGER_CODE_HIDDEN;
}

/** A previously shared report remains a separate source even after a joint test. */
export function mayHaveReport(group: TeamManagerGroupStatus) {
  return finishedGroup(group) && !hiddenResults(group) && (group.state === 'passed' || (group.state === 'unchecked' && !group.check));
}

export function reviewableGroup(group: TeamManagerGroupStatus) {
  return !group.combinedTest && mayHaveReport(group);
}

export function validOid(head: string) {
  return /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(head) && !/^0+$/.test(head);
}

/** A file comparison and an owner's report are both weaker than a recorded test on the combined Git tree. */
export function jointTest(group: TeamManagerGroupStatus) {
  const test = group.combinedTest;
  return test && test.state === group.state && finishedGroup(group) && validOid(test.head) &&
    Number.isFinite(Date.parse(test.at)) ? test : undefined;
}

export function reportTime(group: TeamManagerGroupStatus, links: ReadonlyMap<string, TeamCoordinationLink | undefined>) {
  const stamp = links.get(group.cardIds[0]!)?.reportSharedAt;
  return stamp && Number.isFinite(Date.parse(stamp)) && group.cardIds.every(id => {
    const link = links.get(id);
    return link?.id === group.groupId && link.reportSharedAt === stamp;
  }) ? stamp : undefined;
}
