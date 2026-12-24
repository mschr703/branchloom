import { MAX_REVIEW_POINTS, type DesignReviewMark, type ReviewAnswer, type ReviewKind, type ReviewProblem, type ReviewVerdict, type TestCause } from './design-review';

/** What the device of a member tells the team server about a reviewer. The pictures, the code and the output of a test stay there. */
export interface TeamReviewReport {
  id: string;
  kind: ReviewKind;
  origin: 'person' | 'auto';
  /** Only looked whether the points of an earlier review are settled. */
  follows: boolean;
  /** Why somebody looked at the tests. */
  cause: TestCause | null;
  reviewer: { kind: string; model: string | null };
  state: 'running' | 'done' | 'failed';
  problem: ReviewProblem | null;
  answer: ReviewAnswer | null;
  /** How much the reviewer had in front of it. */
  files: number;
  images: number;
}

/** The answer may quote the description and the code. Whoever may not read both gets the verdict and the number of points. */
export interface TeamCardReview extends TeamReviewReport {
  /** Null when it looked at work on the device that holds the project. */
  runId: string | null;
  memberId: string;
  memberName: string;
  verdict: ReviewVerdict | null;
  points: number;
  startedAt: string;
  finishedAt: string | null;
  /** Nobody has worked on the card since. */
  current: boolean;
}

export const TEAM_REVIEW_MESSAGES = {
  unsupported: 'Prüfer auf Teamkarten kennt dieser Teamserver noch nicht. Bitte den Teamserver aktualisieren.',
  outdated: 'An der Karte wurde inzwischen weitergearbeitet. Diese Prüfung zählt nicht mehr für ihren Stand.',
} as const;

export const MAX_REVIEW_REASON = 800;
export const MAX_REVIEW_POINT = 1_000;
const MAX_PLACE = 300;
const MAX_SEEN = 10_000;
const invalid = 'Invalid team card review.';
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const kinds: readonly ReviewKind[] = ['design', 'test'], causes: readonly TestCause[] = ['failed', 'missing', 'asked'], verdicts: readonly ReviewVerdict[] = ['fits', 'improve', 'unclear'];
const problems: readonly ReviewProblem[] = ['failed', 'timeout', 'stopped', 'answer', 'lingering', 'interrupted', 'changed', 'nothing'];

const need = (fact: unknown): void => { if (!fact) throw new Error(invalid); };
const oneOf = <T>(value: unknown, known: readonly T[]): T => { need(known.includes(value as T)); return value as T; };
const isId = (value: unknown): value is string => typeof value === 'string' && uuid.test(value);
const line = (value: unknown, most: number): string => {
  need(typeof value === 'string' && value.trim() === value && value && value.length <= most && !/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/.test(value));
  return value as string;
};
const count = (value: unknown, most = MAX_SEEN): number => { need(Number.isSafeInteger(value) && (value as number) >= 0 && (value as number) <= most); return value as number; };

function checkedAnswer(value: ReviewAnswer): ReviewAnswer {
  const { verdict, reason, points } = value;
  need(Array.isArray(points) && points.length <= MAX_REVIEW_POINTS && (points.length > 0 ? verdict === 'improve' : verdict !== 'improve'));
  return { verdict: oneOf(verdict, verdicts), reason: line(reason, MAX_REVIEW_REASON),
    points: points.map(point => ({ place: point.place === null ? null : line(point.place, MAX_PLACE), text: line(point.text, MAX_REVIEW_POINT) })) };
}

/** Takes known fields only, on the device before sending and on the server before keeping. */
export function checkedReviewReport(value: unknown): TeamReviewReport {
  need(value && typeof value === 'object');
  const { id, kind, origin, follows, cause, reviewer, state, problem, answer, files, images } = value as TeamReviewReport;
  need(isId(id) && typeof follows === 'boolean' && reviewer && typeof reviewer === 'object');
  need((state === 'done') === Boolean(answer) && (state === 'failed') === Boolean(problem));
  need(kind === 'test' ? cause !== null : cause === null);
  return { id, kind: oneOf(kind, kinds), origin: oneOf(origin, ['person', 'auto'] as const), follows, cause: cause === null ? null : oneOf(cause, causes),
    reviewer: { kind: line(reviewer.kind, 40), model: reviewer.model === null ? null : line(reviewer.model, 120) }, state: oneOf(state, ['running', 'done', 'failed'] as const),
    problem: problem === null ? null : oneOf(problem, problems), answer: answer === null ? null : checkedAnswer(answer), files: count(files), images: count(images) };
}

/** A device reads these before it shows anything of them. */
export function checkedCardReviews(value: unknown): TeamCardReview[] {
  const list = (value as { reviews?: unknown } | null)?.reviews;
  need(Array.isArray(list) && list.length <= kinds.length);
  const reviews = (list as TeamCardReview[]).map((item): TeamCardReview => {
    const { runId, memberId, memberName, verdict, points, startedAt, finishedAt, current } = item, withheld = item.state === 'done' && item.answer === null;
    const { answer, ...known } = checkedReviewReport(withheld ? { ...item, answer: { verdict: 'fits', reason: '-', points: [] } } : item);
    const at = (time: string) => { need(typeof time === 'string' && Number.isFinite(Date.parse(time))); return time; };
    need((runId === null || isId(runId)) && isId(memberId) && typeof current === 'boolean' && (known.state === 'done' ? verdict !== null : verdict === null && points === 0));
    if (answer && !withheld) need(answer.verdict === verdict && answer.points.length === points);
    return { ...known, answer: withheld ? null : answer, runId, memberId, memberName: line(memberName, 200), verdict: verdict === null ? null : oneOf(verdict, verdicts), points: count(points, MAX_REVIEW_POINTS),
      startedAt: at(startedAt), finishedAt: finishedAt === null ? null : at(finishedAt), current };
  });
  need(new Set(reviews.map(review => review.kind)).size === reviews.length);
  return reviews;
}

export const MAX_REVIEW_MARKS = 1_000;
/** Missing when the team server is older. */
export function checkedReviewMarks(value: unknown): DesignReviewMark[] | undefined {
  if (value === undefined) return undefined;
  need(Array.isArray(value) && value.length <= MAX_REVIEW_MARKS);
  return (value as DesignReviewMark[]).map(({ cardId, kind, state, verdict, points, cause, member }) => {
    need(isId(cardId) && (state === 'done') === (verdict !== null));
    return { cardId, kind: oneOf(kind, kinds), state: oneOf(state, ['running', 'done', 'failed'] as const), verdict: verdict === null ? null : oneOf(verdict, verdicts), points: count(points, MAX_REVIEW_POINTS),
      ...(cause !== undefined && { cause: oneOf(cause, causes) }), ...(member !== undefined && { member: oneOf(member, [true] as const) }) };
  });
}
