import type { CodexUsageLimit } from './codex-usage-limit';

const HOUR = 60, WEEK = 7 * 24 * HOUR;
const CREDITS = 'credits';

/**
 * What a `rate_limit_event` of Claude Code says about the limit that stops it. Null: it can go on, also with extra usage.
 * The event alone proves no end. Only together with a failed result it is the reason of that failure.
 */
export function claudeUsageLimit(info: Record<string, unknown>, at = new Date()): CodexUsageLimit | null {
  if (info.status !== 'rejected' || info.isUsingOverage === true || info.overageInUse === true) return null;
  const type = typeof info.rateLimitType === 'string' ? info.rateLimitType : '';
  const reset = typeof info.resetsAt === 'number' && info.resetsAt > 0 ? new Date(info.resetsAt * 1000) : null;
  return { reachedAt: at.toISOString(), reachedType: type === 'overage' || info.errorCode === 'credits_required' ? CREDITS : null,
    windows: [{ usedPercent: 100, minutes: type === 'five_hour' ? 5 * HOUR : type.startsWith('seven_day') ? WEEK : null,
      resetsAt: reset && Number.isFinite(reset.getTime()) ? reset.toISOString() : null }] };
}
