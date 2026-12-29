import { reviewGuidance, type GuidanceBasis } from './review-guidance';
import type Database from 'better-sqlite3';
import type { ReviewAnswer, ReviewVerdict } from '../shared/design-review';
import { checkedReviewReport, type TeamCardReview, type TeamReviewReport } from '../shared/team-card-review';
import { assertProjectCanStart } from './project-pause';
import { REAL_RUN, silentSince } from './review-marks';
import { scanModelContext } from './sensitive-content';
import type { StudioStore } from './store';
import { shareableTeamMemberPath } from './team-member-changes';
import { ownedMemberRun, requireTeamProjectCapability, teamMemberHasProjectCapability } from './team-workspace';

export const REVIEW_OUTDATED = 'Team card review is outdated.';
const invalid = 'Invalid team card review.';
/** The reviews of one card and kind that stay. */
const KEPT = 10;

/** What reviewers on the devices of members said about the work of their agents. */
export function installTeamCardReviews(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS team_card_reviews (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    run_id TEXT NOT NULL REFERENCES team_member_runs(id) ON DELETE CASCADE, member_id TEXT NOT NULL REFERENCES team_members(id),
    kind TEXT NOT NULL, state TEXT NOT NULL CHECK (state IN ('running', 'done', 'failed')), started_at TEXT NOT NULL, seen_at TEXT NOT NULL, finished_at TEXT,
    verdict TEXT, points INTEGER NOT NULL DEFAULT 0, cause TEXT, report_json TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS team_card_reviews_card ON team_card_reviews(card_id, kind, started_at);`);
}

type Kept = Omit<TeamReviewReport, 'id' | 'kind' | 'state' | 'cause'>;
type Row = { id: string; run_id: string; state: TeamReviewReport['state']; report_json: string };

/** Counts for the last work of the card only. A review that began in time may still end later. */
export function reportTeamCardReview(store: StudioStore, input: { credential: string; projectId: string; runId: string; deviceId: string; review: unknown }): void {
  const { answer, ...report } = checkedReviewReport(input.review);
  if (answer && (scanModelContext([{ field: 'Prüfung', text: [answer.reason, ...answer.points.map(point => point.text)].join('\n') }]).length ||
    answer.points.some(({ place }) => place !== null && shareableTeamMemberPath(place) !== place))) throw new Error(invalid);
  store.db.transaction(() => {
    const run = ownedMemberRun(store.db, input), now = new Date().toISOString();
    // Those who read the project may not be those who read an own repository.
    const { id, kind, state, cause, ...rest } = report, json = JSON.stringify({ ...rest, answer: run.base_revision < 0 ? null : answer } satisfies Kept);
    const known = store.db.prepare('SELECT id, run_id, state, report_json FROM team_card_reviews WHERE id = ?').get(id) as Row | undefined;
    if (known && (known.run_id !== run.id || known.state !== 'running' && state !== 'running' && (known.state !== state || known.report_json !== json))) throw new Error(REVIEW_OUTDATED);
    if (known && known.state !== 'running') return;
    if (state === 'running') assertProjectCanStart(store, run.project_id);
    if (!known || state === 'running') {
      const last = store.db.prepare(`SELECT (SELECT id FROM team_member_runs WHERE card_id = @card AND ${REAL_RUN} ORDER BY created_at DESC, rowid DESC LIMIT 1) = @run
        AND NOT EXISTS (SELECT 1 FROM sessions WHERE card_id = @card AND started_at > @at) AND (SELECT archived_at IS NULL FROM cards WHERE id = @card)`).pluck().get({ card: run.card_id, run: run.id, at: run.updated_at });
      if (!last || !['succeeded', 'failed'].includes(run.state)) throw new Error(REVIEW_OUTDATED);
    }
    if (known && state === 'running') { store.db.prepare('UPDATE team_card_reviews SET seen_at = ? WHERE id = ?').run(now, id); return; }
    store.db.prepare(`INSERT INTO team_card_reviews (id, project_id, card_id, run_id, member_id, kind, state, started_at, seen_at, finished_at, verdict, points, cause, report_json)
      VALUES (@id, @project, @card, @run, @member, @kind, @state, @now, @now, @finished, @verdict, @points, @cause, @json)
      ON CONFLICT(id) DO UPDATE SET state = excluded.state, finished_at = excluded.finished_at, verdict = excluded.verdict, points = excluded.points, report_json = excluded.report_json`)
      .run({ id, project: run.project_id, card: run.card_id, run: run.id, member: run.actor_id, kind, state, now, finished: state === 'running' ? null : now, verdict: answer?.verdict ?? null, points: answer?.points.length ?? 0, cause, json });
    store.db.prepare(`DELETE FROM team_card_reviews WHERE card_id = @card AND kind = @kind AND id NOT IN (
      SELECT id FROM team_card_reviews WHERE card_id = @card AND kind = @kind ORDER BY started_at DESC, rowid DESC LIMIT ${KEPT})`).run({ card: run.card_id, kind });
  }).immediate();
}

type Shown = { id: string; runId: string | null; memberId: string | null; kind: TeamReviewReport['kind']; state: TeamReviewReport['state']; startedAt: string; seenAt: string | null; finishedAt: string | null;
  verdict: ReviewVerdict | null; points: number; cause: TeamReviewReport['cause']; json: string; current: number };
type Local = { projectId: string; origin: TeamReviewReport['origin']; follows: number; problem: TeamReviewReport['problem']; reviewer: { kind: string; model: string | null; basis?: GuidanceBasis }; answer: ReviewAnswer | null; files: number; images: number };

/** The last review of every kind, from the devices of members and from the one that holds the project. That one has neither a run nor a member here. */
function lastReviews(db: Database.Database, cardId: string): (Omit<TeamCardReview, 'memberId' | 'memberName'> & { memberId: string | null })[] {
  const silent = silentSince();
  const rows = db.prepare(`WITH said AS (
      SELECT id, run_id runId, member_id memberId, kind, state, started_at startedAt, seen_at seenAt, finished_at finishedAt, verdict, points, cause, report_json json, rowid place FROM team_card_reviews WHERE card_id = @cardId
      UNION ALL SELECT id, NULL, NULL, kind, state, started_at, NULL, finished_at, json_extract(answer_json, '$.verdict'), coalesce(json_array_length(answer_json, '$.points'), 0), json_extract(test_json, '$.cause'),
        json_object('projectId', project_id, 'origin', origin, 'follows', follows IS NOT NULL, 'problem', problem, 'reviewer', json(reviewer_json), 'answer', json(answer_json), 'files', json_array_length(files_json), 'images', json_array_length(images_json)), rowid
        FROM design_reviews WHERE card_id = @cardId),
    latest AS (SELECT *, row_number() OVER (PARTITION BY kind ORDER BY startedAt DESC, place DESC) turn FROM said)
    SELECT *, NOT EXISTS (SELECT 1 FROM sessions WHERE card_id = @cardId AND started_at > latest.startedAt)
      AND NOT EXISTS (SELECT 1 FROM team_member_runs WHERE card_id = @cardId AND created_at > latest.startedAt AND id IS NOT latest.runId AND ${REAL_RUN}) current FROM latest WHERE turn = 1 ORDER BY kind`).all({ cardId }) as Shown[];
  return rows.map(({ id, runId, memberId, kind, state, startedAt, seenAt, finishedAt, verdict, points, cause, json, current }) => {
    const { projectId, origin, follows, problem, reviewer, answer, files, images } = JSON.parse(json) as Local, gone = state === 'running' && seenAt !== null && seenAt < silent;
    return { id, kind, origin, follows: Boolean(follows), cause, reviewer: { kind: reviewer.kind, model: reviewer.model }, state: gone ? 'failed' : state, problem: gone ? 'interrupted' : problem, answer,
      files, images, runId, memberId, verdict, points, startedAt, finishedAt, current: Boolean(current) &&
        (memberId !== null || kind !== 'design' || reviewGuidance(db, projectId, cardId).current(reviewer.basis)) };
  });
}
const memberName = (db: Database.Database, id: string) => db.prepare('SELECT display_name FROM team_members WHERE id = ?').pluck().get(id) as string;

/** For a member. The words come from the description and from the code, so whoever may not read both gets the verdict only. */
export function teamCardReviews(store: StudioStore, credential: string, projectId: string, cardId: unknown): TeamCardReview[] {
  const actor = requireTeamProjectCapability(store.db, credential, projectId, 'read');
  if (typeof cardId !== 'string' || !store.db.prepare('SELECT 1 FROM cards WHERE id = ? AND project_id = ?').get(cardId, projectId)) throw new Error('Card is unavailable.');
  const may = (capability: 'start_agent' | 'read_code') => teamMemberHasProjectCapability(store.db, actor.id, projectId, capability);
  const words = may('start_agent') && may('read_code');
  const owner = store.db.prepare("SELECT id FROM team_members WHERE workspace_id = ? AND role = 'owner'").pluck().get(actor.workspaceId) as string;
  return lastReviews(store.db, cardId).map(review => {
    const memberId = review.memberId ?? owner;
    return { ...review, answer: words ? review.answer : null, memberId, memberName: memberName(store.db, memberId) };
  });
}

/** For the device that holds the project: what reviewers of members said last. An own review that came later replaces it. */
export const memberCardReviews = (db: Database.Database, cardId: string): TeamCardReview[] => lastReviews(db, cardId)
  .flatMap(({ memberId, ...review }) => memberId === null ? [] : [{ ...review, memberId, memberName: memberName(db, memberId) }]);
