import type Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import type { AnswerLanguage } from '../shared/answer-language';
import type { MissingWork } from '../shared/design-check';
import type { DesignReview, DesignReviewer, DesignReviewMark, PageProblem, ReviewAnswer, ReviewProblem } from '../shared/design-review';
import type { SurfaceRules } from '../shared/design-surface';
import { boardReviewData } from './board-reviews';
import type { PagePictures } from './page-pictures';
import { runDesignReview } from './design-review-cli';
import { designReviewMaterial, designReviewPrompt, plainImages, reviewImages, type ReviewImage } from './design-review-material';
import { holdReview } from './device-runs';
import { finishedWork, type FinishedWork } from './finished-work';
import { ReviewFailure } from './isolated-claude-review';
import { cardSessionOccupied } from './local-session-occupancy';
import { assertProjectCanStart, projectPauseRequested } from './project-pause';
import { assertSafeModelContext } from './sensitive-content';
import type { StudioStore } from './store';
import { surfaceState } from './surface-state';

const KEPT = 10;
const missing: Record<MissingWork, string> = {
  'no-run': 'Auf dieser Karte hat noch kein Agent gearbeitet.',
  running: 'Auf dieser Karte arbeitet gerade ein Agent.',
  unreadable: 'Die Änderung dieser Karte lässt sich nicht aus Git lesen.',
};

type Row = { id: string; origin: DesignReview['origin']; follows: string | null; rework: DesignReview['rework'];
  state: DesignReview['state']; problem: ReviewProblem | null; startedAt: string; finishedAt: string | null; reviewer: string; surface: string | null; files: string; images: string; page: DesignReview['page']; answer: string | null };

/** `now` is what Git says at this moment. Without it nothing is claimed about later changes. */
export function latestReview(db: Database.Database, cardId: string, now: string | null = null): DesignReview | null {
  const row = db.prepare(`SELECT r.id, r.origin, r.follows, r.state, r.problem, r.started_at startedAt, r.finished_at finishedAt, r.reviewer_json reviewer, r.surface, r.files_json files,
      r.images_json images, r.page, r.answer_json answer, CASE WHEN r.rework_session IS NULL THEN NULL WHEN s.state = 'running' THEN 'running' WHEN s.state = 'exited' AND s.exit_code = 0 THEN 'done' ELSE 'failed' END rework
    FROM design_reviews r LEFT JOIN sessions s ON s.id = r.rework_session WHERE r.card_id = ? ORDER BY r.started_at DESC, r.rowid DESC LIMIT 1`).get(cardId) as Row | undefined;
  if (!row) return null;
  const { surface, follows, reviewer, files, images, answer, ...rest } = row;
  return { ...rest, follows: follows !== null, reviewer: JSON.parse(reviewer), files: JSON.parse(files), images: JSON.parse(images), answer: answer && JSON.parse(answer),
    current: surface && now ? surface === now : null };
}

export function reviewMarks(db: Database.Database, projectId: string): DesignReviewMark[] {
  const rows = db.prepare(`SELECT r.card_id cardId, r.state, r.answer_json answer FROM design_reviews r WHERE r.project_id = ?
    AND r.rowid = (SELECT rowid FROM design_reviews WHERE card_id = r.card_id ORDER BY started_at DESC, rowid DESC LIMIT 1)
    AND NOT EXISTS (SELECT 1 FROM sessions s WHERE s.card_id = r.card_id AND s.started_at > r.started_at)`).all(projectId) as { cardId: string; state: DesignReview['state']; answer: string | null }[];
  return rows.map(({ cardId, state, answer }) => {
    const given = answer ? JSON.parse(answer) as ReviewAnswer : null;
    return { cardId, state, verdict: given?.verdict ?? null, points: given?.points.length ?? 0 };
  });
}

/** How the latest run of this card ended, if it worked on the points of a design review. */
export function correctionsAfterReview(db: Database.Database, cardId: string): 'running' | 'done' | 'failed' | null {
  const run = db.prepare(`SELECT s.state, s.exit_code exitCode, EXISTS (SELECT 1 FROM design_reviews r WHERE r.rework_session = s.id) corrects
    FROM sessions s WHERE s.card_id = ? ORDER BY s.started_at DESC, s.rowid DESC LIMIT 1`).get(cardId) as { state: string; exitCode: number | null; corrects: number } | undefined;
  return !run?.corrects ? null : run.state === 'running' ? 'running' : run.state === 'exited' && run.exitCode === 0 ? 'done' : 'failed';
}

interface Active { projectId: string; cardId: string; agentId: string; controller: AbortController; problem?: ReviewProblem; pages?: boolean }
export interface DesignReviewStart {
  projectId: string; cardId: string; reviewer: DesignReviewer; rules: SurfaceRules; language?: AnswerLanguage;
  /** The preview that was approved for pictures. */
  pages?: string | null;
  /** Nobody clicked. What the work really changed decides whether a review follows, only pictures of the page, or nothing. */
  wanted?: (work: FinishedWork, surface: string | null) => 'review' | 'pages' | null;
  /** An earlier review whose points were worked on. Only they are looked at. */
  follows?: DesignReview;
  /** Called once the place is free again and before anybody else gets it. Null when no review was made. */
  ended?: (reviewId: string | null) => void;
}

/** Runs separate reviewers that only read. Their verdict is advice, only a person approves. */
export class DesignReviews {
  private active = new Map<string, Active>();
  private readonly missed = new Map<string, PageProblem>();
  private closed = false;

  /** `onFree` runs whenever the place of a review can be used by somebody else. */
  constructor(private store: StudioStore, private services: { run?: typeof runDesignReview; every?: number; onFree?: (projectId: string) => void; pages?: Pick<PagePictures, 'wanted' | 'take'> } = {}) {
    // A review lives in this process only. Whatever is still marked as running ended with it.
    store.db.prepare("UPDATE design_reviews SET state = 'failed', problem = 'interrupted', finished_at = ? WHERE state = 'running'").run(new Date().toISOString());
  }

  /** Returns once the review runs. False when one is already there, so a second click changes nothing. */
  async start({ projectId, cardId, reviewer, rules, language, pages = null, wanted, follows, ended }: DesignReviewStart): Promise<boolean> {
    this.ready(projectId, cardId);
    if (this.active.has(cardId)) return false;
    const agent = this.store.agents().find(item => item.id === reviewer.id);
    if (!agent) throw new Error('Wähle in den Projekteinstellungen, wer das Design prüft.');
    // What really runs is kept. The profile may name another model later.
    const model = reviewer.model ?? agent.model;
    const id = randomUUID(), startedAt = new Date().toISOString(), controller = new AbortController();
    const active: Active = { projectId, cardId, agentId: agent.id, controller };
    const release = holdReview(this.store.db, { id, projectId, cardId, agentName: agent.name, startedAt, stopping: () => controller.signal.aborted });
    this.active.set(cardId, active);
    this.missed.delete(cardId);
    let kept: string | null = null;
    const end = () => {
      this.active.delete(cardId); release();
      if (this.closed) return;
      ended?.(kept);
      this.services.onFree?.(projectId);
    };
    try {
      const work = await finishedWork(this.store, cardId);
      if ('missing' in work) throw new Error(missing[work.missing]);
      const instruction = this.store.db.prepare("SELECT instruction FROM board_reviews WHERE card_id = ? AND role = 'design'").pluck().get(cardId) as string | undefined ?? '';
      assertSafeModelContext([{ field: 'Prüfauftrag', text: instruction }]);
      const surface = await surfaceState(work, rules);
      const next = wanted ? wanted(work, surface) : 'review';
      const call = this.services.pages?.wanted(projectId, pages) ? () => this.callPages(active, work, pages) : null;
      if (!next || (next === 'pages' && !call)) { end(); return true; }
      if (next === 'pages') {
        void this.watching(active, call!).then(problem => { if (problem) this.missed.set(cardId, problem); }, () => {}).finally(end);
        return true;
      }
      const material = await designReviewMaterial(this.store, work, rules);
      const { files } = material;
      if (!files.length && !material.images.length && !call) throw new Error('Für eine Designprüfung fehlt etwas Sichtbares: keine Designdatei geändert, kein Bild vorhanden.');
      // Reading took a moment. The person may have stopped or changed something meanwhile.
      this.ready(projectId, cardId);
      if (controller.signal.aborted) { end(); return true; }
      const seen = call ? [] : material.images;
      this.store.db.transaction(() => {
        this.assign(projectId, cardId);
        this.store.db.prepare(`INSERT INTO design_reviews (id, card_id, project_id, state, started_at, reviewer_json, surface, files_json, images_json, origin, follows, session_id)
          VALUES (?, ?, ?, 'running', ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, cardId, projectId, startedAt, JSON.stringify({ ...reviewer, model }), surface, JSON.stringify(files), JSON.stringify(plainImages(seen)),
          wanted ? 'auto' : 'person', follows?.id ?? null, this.store.latestSession(cardId)?.id ?? null);
        this.store.db.prepare(`DELETE FROM design_reviews WHERE card_id = ? AND id NOT IN (
          SELECT id FROM design_reviews WHERE card_id = ? ORDER BY started_at DESC, rowid DESC LIMIT ${KEPT})`).run(cardId, cardId);
      }).immediate();
      kept = id;
      void this.work(id, active, async () => {
        const images = call ? await this.pictures(id, active, call) : seen;
        if (!files.length && !images.length) throw new ReviewFailure('nothing');
        return (this.services.run ?? runDesignReview)({ agent: { ...agent, model }, effort: reviewer.effort,
          prompt: designReviewPrompt({ ...material, images }, { language, instruction, ...(follows?.answer && { earlier: follows.answer.points }) }),
          images, places: [...files.map(file => file.path), ...images.map(image => image.name)], signal: controller.signal });
      }).finally(end);
      return true;
    } catch (error) { end(); throw error; }
  }

  private ready(projectId: string, cardId: string): void {
    if (this.closed) throw new Error('Branchloom wird gerade beendet.');
    assertProjectCanStart(this.store, projectId);
    if (this.store.card(cardId).archivedAt) throw new Error('Archivierte Karte zuerst wiederherstellen.');
    if (cardSessionOccupied(this.store.db, cardId)) throw new Error(missing.running);
  }

  /** Asking for a review puts the reviewer on the card, where its order and the approval are. It never becomes a condition by itself. */
  private assign(projectId: string, cardId: string): void {
    this.store.db.prepare('DELETE FROM card_design_choices WHERE card_id = ?').run(cardId);
    if (this.store.db.prepare("SELECT 1 FROM board_reviews WHERE card_id = ? AND role = 'design'").get(cardId)) return;
    const { revision } = boardReviewData(this.store.db, projectId, { action: 'list' }, true, null);
    boardReviewData(this.store.db, projectId, { action: 'assign', revision, role: 'design', cardIds: [cardId], required: false }, true, null);
  }

  /** The page is called before a review or instead of one. A review keeps its own reason for missing pictures. */
  pageCall(cardId: string): 'running' | PageProblem | null { return this.active.get(cardId)?.pages ? 'running' : this.missed.get(cardId) ?? null; }

  private async callPages(active: Active, work: FinishedWork, approved: string | null): Promise<PageProblem | null> {
    active.pages = true;
    try { return await this.services.pages!.take(work, approved, active.controller.signal); }
    finally { active.pages = false; }
  }

  /** What the reviewer sees is what the page looks like now, not what somebody took earlier. */
  private async pictures(id: string, active: Active, call: () => Promise<PageProblem | null>): Promise<ReviewImage[]> {
    const page = await call();
    if (active.controller.signal.aborted || !this.store.db.open) throw new ReviewFailure('stopped');
    const images = reviewImages(this.store, active.cardId);
    this.store.db.prepare('UPDATE design_reviews SET images_json = ?, page = ? WHERE id = ?').run(JSON.stringify(plainImages(images)), page, id);
    return images;
  }

  /** Whatever ends the reason for this work also ends the work. */
  private async watching<T>(active: Active, job: () => Promise<T>): Promise<T> {
    const watch = setInterval(() => {
      const problem = this.interruption(active);
      if (problem) this.cancel(active, problem);
    }, this.services.every ?? 2_000);
    try { return await job(); } finally { clearInterval(watch); }
  }

  private async work(id: string, active: Active, job: () => Promise<ReviewAnswer>): Promise<void> {
    let answer: ReviewAnswer | null = null;
    let problem: ReviewProblem | null = null;
    try { answer = await this.watching(active, job); }
    catch (error) {
      problem = error instanceof ReviewFailure ? error.problem : 'failed';
      if (problem === 'stopped') problem = active.problem ?? problem;
    }
    if (!this.closed && this.store.db.open) this.store.db.prepare('UPDATE design_reviews SET state = ?, problem = ?, answer_json = ?, finished_at = ? WHERE id = ?')
      .run(answer ? 'done' : 'failed', problem, answer && JSON.stringify(answer), new Date().toISOString(), id);
  }

  private interruption({ projectId, cardId }: Active): ReviewProblem | null {
    if (!this.store.db.open) return 'stopped';
    const card = this.store.db.prepare('SELECT archived_at FROM cards WHERE id = ?').get(cardId) as { archived_at: string | null } | undefined;
    if (!card || card.archived_at || projectPauseRequested(this.store, projectId)) return 'stopped';
    return cardSessionOccupied(this.store.db, cardId) ? 'changed' : null;
  }

  private cancel(active: Active, problem: ReviewProblem): void {
    active.problem ??= problem;
    active.controller.abort();
  }
  private cancelWhere(matches: (active: Active) => boolean): void {
    for (const active of this.active.values()) if (matches(active)) this.cancel(active, 'stopped');
  }
  stop(cardId: string): void { this.cancelWhere(active => active.cardId === cardId); }
  cancelProject(projectId: string): void { this.cancelWhere(active => active.projectId === projectId); }
  cancelReviewer(agentId: string): void { this.cancelWhere(active => active.agentId === agentId); }
  dispose(): void { this.closed = true; this.cancelWhere(() => true); }
}
