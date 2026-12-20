import type { JointOpen, JointResult } from './team-joint-result';
import { MAX_MANUAL_STEPS, MAX_ROUTE_PAGES, type JointCheck, type RouteStepState } from './team-joint-checks';

export interface CheckCounts { passed: number; failed: number; open: number }
export interface JointCheckSummary {
  manual: { checkedAt: string; counts: CheckCounts } | null;
  route: { checkedAt: string; desktop: CheckCounts; mobile: CheckCounts } | null;
}
/** Presence indicates a capable server. A withdrawal keeps the revision but removes the entire summary. */
export interface JointCheckStatus { revision: number; sharedAt: string | null; summary: JointCheckSummary | null }
export interface LocalCheckSelection {
  manualId: string | null;
  routeId: string | null;
  summary: JointCheckSummary;
}

export type SetJointCheckStatus = JointOpen & { expectedRevision: number } & (
  | { action: 'share-checks'; reviewed: LocalCheckSelection }
  | { action: 'withdraw-checks' }
);

const exact = (v: unknown, keys: string[]): v is Record<string, unknown> => !!v && typeof v === 'object'
  && !Array.isArray(v) && Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
const validTime = (v: unknown, now: number): v is string => typeof v === 'string' && v.length === 24 &&
  Number.isFinite(Date.parse(v)) && new Date(v).toISOString() === v && Date.parse(v) <= now + 300_000;

function counts(v: unknown, min: number, max: number): v is CheckCounts {
  if (!exact(v, ['passed', 'failed', 'open']) || Object.values(v).some(n => !Number.isSafeInteger(n) || Number(n) < 0))
    return false;
  const total = Number(v.passed) + Number(v.failed) + Number(v.open);
  return min <= total && total <= max;
}
const size = (n: CheckCounts) => n.passed + n.failed + n.open;

/** Narrow, text-free protocol. Manual observations and file or page names never belong here. */
export function validJointCheckSummary(v: unknown, now: number): v is JointCheckSummary {
  if (!exact(v, ['manual', 'route']) || (!v.manual && !v.route)) return false;
  const { manual, route } = v;
  if (manual !== null && (!exact(manual, ['checkedAt', 'counts']) || !validTime(manual.checkedAt, now)
    || !counts(manual.counts, 1, MAX_MANUAL_STEPS) || !manual.counts.passed && !manual.counts.failed)) return false;
  return route === null || (exact(route, ['checkedAt', 'desktop', 'mobile']) && validTime(route.checkedAt, now)
    && counts(route.desktop, 2, MAX_ROUTE_PAGES) && counts(route.mobile, 2, MAX_ROUTE_PAGES)
    && size(route.desktop) === size(route.mobile));
}

export function validJointCheckStatus(value: unknown): value is JointCheckStatus {
  if (!exact(value, ['revision', 'sharedAt', 'summary']) || !Number.isSafeInteger(value.revision) || Number(value.revision) < 0)
    return false;
  if (value.summary === null) return value.sharedAt === null;
  return Number(value.revision) > 0 && validTime(value.sharedAt, Date.now())
    && validJointCheckSummary(value.summary, Date.parse(value.sharedAt));
}

function tally(steps: Array<RouteStepState | 'passed' | 'failed' | 'open'>): CheckCounts {
  const values = { passed: 0, failed: 0, open: 0 };
  for (const step of steps) {
    if (step === 'passed' || step === 'visible') values.passed++;
    else if (step === 'failed' || step.startsWith('missing-')) values.failed++;
    else values.open++;
  }
  return values;
}

/** History is newest first. Select at most one observation of each kind, on this exact combination. */
export function latestJointChecks(history: JointCheck[], revision: number,
  target: Pick<JointResult, 'commit' | 'baseCommit' | 'fingerprint' | 'contributions'>): LocalCheckSelection | null {
  const summary: JointCheckSummary = { manual: null, route: null };
  let manualId: string | null = null, routeId: string | null = null;
  for (const check of history) {
    if (check.commit !== target.commit || check.baseCommit !== target.baseCommit ||
      check.fingerprint !== target.fingerprint || check.revision !== revision ||
      check.contributions.length !== target.contributions.length || check.contributions.some((part, i) => {
        const original = target.contributions[i]!;
        return original.cardId !== part.cardId || original.runId !== part.runId || original.commit !== part.commit;
      })) continue;
    if (check.source === 'manual' && !summary.manual) {
      manualId = check.id;
      summary.manual = { checkedAt: check.checkedAt, counts: tally(check.steps.map(step => step.state)) };
    } else if (check.source === 'route' && !summary.route) {
      routeId = check.id;
      summary.route = { checkedAt: check.checkedAt, desktop: tally(check.desktop), mobile: tally(check.mobile) };
    }
    if (summary.manual && summary.route) break;
  }
  return summary.manual || summary.route ? { manualId, routeId, summary } : null;
}
