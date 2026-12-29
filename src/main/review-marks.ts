import { projectGuidance } from './review-guidance';
import type Database from 'better-sqlite3';
import type { DesignReview, DesignReviewMark, ReviewAnswer, ReviewKind, ReviewVerdict, TestCause } from '../shared/design-review';
import { MAX_REVIEW_MARKS } from '../shared/team-card-review';

/** A device reports a running review several times a minute. After such a silence it was switched off or lost its connection. */
const SILENT_MS = 3 * 60_000;
/** Called off before its agent began, so nothing on the card has changed. */
export const REAL_RUN = "state NOT IN ('cancelled', 'expired')";
export const silentSince = () => new Date(Date.now() - SILENT_MS).toISOString();

type Row = { cardId: string; kind: ReviewKind; state: DesignReview['state']; answer: string | null; verdict: ReviewVerdict | null; points: number; cause: TestCause | null; member: number; reviewer: string | null };

/** The last word of a reviewer about every card nobody has worked on since, from this device and from those of the members. */
export function reviewMarks(db: Database.Database, projectId: string): DesignReviewMark[] {
  const rows = db.prepare(`WITH said AS (
      SELECT card_id, kind, state, started_at, answer_json, NULL verdict, 0 points, json_extract(test_json, '$.cause') cause, NULL run_id, rowid place, reviewer_json FROM design_reviews WHERE project_id = @projectId
      UNION ALL SELECT card_id, kind, CASE WHEN state = 'running' AND seen_at < @silent THEN 'failed' ELSE state END, started_at, NULL, verdict, points, cause, run_id, rowid, NULL FROM team_card_reviews WHERE project_id = @projectId),
    latest AS (SELECT *, row_number() OVER (PARTITION BY card_id, kind ORDER BY started_at DESC, place DESC) turn FROM said)
    SELECT card_id cardId, kind, state, answer_json answer, verdict, points, cause, run_id IS NOT NULL member, reviewer_json reviewer FROM latest WHERE turn = 1
      AND NOT EXISTS (SELECT 1 FROM sessions s WHERE s.card_id = latest.card_id AND s.started_at > latest.started_at)
      AND NOT EXISTS (SELECT 1 FROM team_member_runs r WHERE r.card_id = latest.card_id AND r.created_at > latest.started_at AND r.id IS NOT latest.run_id AND r.${REAL_RUN})
    LIMIT ${MAX_REVIEW_MARKS}`).all({ projectId, silent: silentSince() }) as Row[];
  let guidance: ReturnType<typeof projectGuidance> | undefined;
  return rows.filter(({ cardId, kind, reviewer }) => {
    if (kind !== 'design' || !reviewer) return true;
    guidance ??= projectGuidance(db, projectId);
    return guidance(cardId).current(JSON.parse(reviewer).basis);
  }).map(({ cardId, kind, state, answer, cause, member, ...kept }) => {
    const given = answer ? JSON.parse(answer) as ReviewAnswer : null;
    return { cardId, kind, state, verdict: given?.verdict ?? kept.verdict, points: given?.points.length ?? kept.points, ...(cause && { cause }), ...(member && { member: true as const }) };
  });
}
