import type { DeviceManagerEffort } from '../shared/device-manager';
import { MAX_REVIEW_POINTS, type ReviewAnswer, type ReviewPoint, type ReviewProblem, type ReviewVerdict } from '../shared/design-review';
import type { AgentPreset } from '../shared/types';
import { runIsolatedTextReview } from './device-manager-cli';
import { isClaudeReviewer, ReviewFailure, runIsolatedClaudeReview } from './isolated-claude-review';
import { assertSafeModelContext } from './sensitive-content';
import { isVisualReviewer } from './visual-review-cli';

const TIME = 5 * 60_000;
const MAX_REASON = 800;
const MAX_POINT = 1_000;
const verdicts: readonly ReviewVerdict[] = ['fits', 'improve', 'unclear'];
const text = { type: 'string' };
const schema = {
  type: 'object', additionalProperties: false, required: ['verdict', 'reason', 'points'],
  properties: { verdict: { type: 'string', enum: verdicts }, reason: text,
    points: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['place', 'text'], properties: { place: text, text } } } },
};
const problems: Record<string, ReviewProblem> = { DEVICE_MANAGER_TIMEOUT: 'timeout', DEVICE_MANAGER_CANCELLED: 'stopped',
  DEVICE_MANAGER_INVALID_ANSWER: 'answer', DEVICE_MANAGER_STOP: 'lingering', DEVICE_MANAGER_CLEANUP: 'lingering' };

/** Shown as plain text only. Whatever looks like a key or could change how the text reads is refused. */
function plain(value: unknown, most: number): string {
  if (typeof value !== 'string') throw new Error();
  const result = value.replace(/[\u200b-\u200f\ufeff]/g, '').replace(/\s+/g, ' ').trim();
  if (!result || result.length > most || /[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/.test(result)) throw new Error();
  assertSafeModelContext([{ field: 'Prüfung', text: result }]);
  return result;
}

export function checkedReviewAnswer(value: unknown, places: readonly string[]): ReviewAnswer {
  const { verdict, reason, points } = value as { verdict: ReviewVerdict; reason: unknown; points: { place: unknown; text: unknown }[] };
  if (!verdicts.includes(verdict) || !Array.isArray(points)) throw new Error();
  const checked = points.slice(0, MAX_REVIEW_POINTS).map(({ place, text }): ReviewPoint =>
    ({ place: places.find(item => item === place) ?? null, text: plain(text, MAX_POINT) }));
  if (verdict === 'improve' && !checked.length) throw new Error();
  return { verdict: verdict === 'fits' && checked.length ? 'improve' : verdict, reason: plain(reason, MAX_REASON), points: checked };
}

/** Both programs can be limited to reading what they get. Others cannot, so they are never offered. */
export const canReviewDesign = (agent: AgentPreset) => isVisualReviewer(agent) || isClaudeReviewer(agent);

export interface DesignReviewInput {
  agent: AgentPreset;
  effort: DeviceManagerEffort | null;
  prompt: string;
  images: { name: string; png: Buffer }[];
  /** Files and pictures that a point may name. */
  places: readonly string[];
  signal: AbortSignal;
}

export async function runDesignReview({ agent, effort, prompt, images, places, signal }: DesignReviewInput): Promise<ReviewAnswer> {
  const validate = (value: unknown) => checkedReviewAnswer(value, places);
  if (agent.kind === 'claude') return runIsolatedClaudeReview(agent, { signal, schema, prompt, images, effort, limit: TIME, validate });
  try {
    return await runIsolatedTextReview(agent, signal, schema, prompt, validate, undefined, undefined, effort, TIME, images);
  } catch (error) { throw new ReviewFailure(problems[(error as Error).message] ?? 'failed'); }
}
