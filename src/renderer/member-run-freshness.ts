import { memberRunFreshness, type ReportedMemberRunState } from '../shared/member-run-freshness';
export { MEMBER_RUN_STALE_AFTER_MS, memberRunFreshness } from '../shared/member-run-freshness';
export const UNCERTAIN_MEMBER_RUN_LABEL = 'Zustand ungewiss · keine aktuelle Meldung';

export function memberRunReportLabel(state: ReportedMemberRunState, updatedAt: string, observedAt: string,
  stopRequestedAt?: string | null, english = false): string {
  if (stopRequestedAt && (state === 'dispatching' || state === 'running')) return english ? 'Stop requested · awaiting member' : 'Stopp angefordert · wartet auf Mitglied';
  if (state === 'reserved') return english ? 'Start reserved' : 'Start reserviert';
  if (state === 'dispatching') return english ? 'Reporting start' : 'Start wird gemeldet';
  return memberRunFreshness(state, updatedAt, observedAt) === 'fresh'
    ? (english ? 'Reported running' : 'Laufend gemeldet')
    : (english ? 'Status uncertain · no recent report' : UNCERTAIN_MEMBER_RUN_LABEL);
}
