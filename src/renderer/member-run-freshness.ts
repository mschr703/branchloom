import type { LanguagePreference } from './language';
import { boardLabels } from './board-language';
import { memberRunFreshness, type ReportedMemberRunState } from '../shared/member-run-freshness';
export { MEMBER_RUN_STALE_AFTER_MS, memberRunFreshness } from '../shared/member-run-freshness';
export const UNCERTAIN_MEMBER_RUN_LABEL = 'Zustand ungewiss · keine aktuelle Meldung';

export function memberRunReportLabel(state: ReportedMemberRunState, updatedAt: string, observedAt: string,
  stopRequestedAt?: string | null, language: LanguagePreference | boolean = 'de'): string {
  const t = boardLabels(typeof language === 'boolean' ? language ? 'en' : 'de' : language);
  if (stopRequestedAt && (state === 'dispatching' || state === 'running')) return t('reportStopping');
  if (state === 'reserved') return t('reportReserved');
  if (state === 'dispatching') return t('reportStarting');
  return t(memberRunFreshness(state, updatedAt, observedAt) === 'fresh' ? 'reportRunning' : 'reportUncertain');
}
