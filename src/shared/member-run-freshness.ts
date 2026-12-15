export type ReportedMemberRunState = 'reserved' | 'dispatching' | 'running';

export const MEMBER_RUN_STALE_AFTER_MS = 45_000;

/** Compare coordinator timestamps only. A future or malformed report cannot prove freshness. */
export function memberRunFreshness(state: ReportedMemberRunState, updatedAt: string, observedAt: string): 'fresh' | 'stale' | 'unknown' {
  if (state !== 'running') return 'fresh';
  const updated = Date.parse(updatedAt);
  const observed = Date.parse(observedAt);
  if (!Number.isFinite(updated) || !Number.isFinite(observed) || updated > observed) return 'unknown';
  return observed - updated > MEMBER_RUN_STALE_AFTER_MS ? 'stale' : 'fresh';
}
