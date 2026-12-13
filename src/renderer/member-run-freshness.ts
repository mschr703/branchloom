type ReportedMemberRunState = 'reserved' | 'dispatching' | 'running';

export const MEMBER_RUN_STALE_AFTER_MS = 45_000;
export const UNCERTAIN_MEMBER_RUN_LABEL = 'Zustand ungewiss · keine aktuelle Meldung';

/** Compare coordinator timestamps only. A future or malformed report cannot prove freshness. */
export function memberRunFreshness(state: ReportedMemberRunState, updatedAt: string, observedAt: string): 'fresh' | 'stale' | 'unknown' {
  if (state !== 'running') return 'fresh';
  const updated = Date.parse(updatedAt);
  const observed = Date.parse(observedAt);
  if (!Number.isFinite(updated) || !Number.isFinite(observed) || updated > observed) return 'unknown';
  return observed - updated > MEMBER_RUN_STALE_AFTER_MS ? 'stale' : 'fresh';
}

export function memberRunReportLabel(state: ReportedMemberRunState, updatedAt: string, observedAt: string,
  stopRequestedAt?: string | null, english = false): string {
  if (stopRequestedAt && (state === 'dispatching' || state === 'running')) return english ? 'Stop requested · awaiting member' : 'Stopp angefordert · wartet auf Mitglied';
  if (state === 'reserved') return english ? 'Start reserved' : 'Start reserviert';
  if (state === 'dispatching') return english ? 'Reporting start' : 'Start wird gemeldet';
  return memberRunFreshness(state, updatedAt, observedAt) === 'fresh'
    ? (english ? 'Reported running' : 'Laufend gemeldet')
    : (english ? 'Status uncertain · no recent report' : UNCERTAIN_MEMBER_RUN_LABEL);
}
