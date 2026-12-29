import type Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import type { AnswerLanguage } from '../shared/answer-language';
import type { DesignReview, DesignReviewer, PageProblem, ReviewAnswer, ReviewedFile, ReviewedTest, ReviewKind, ReviewProblem } from '../shared/design-review';
import type { SurfaceRules } from '../shared/design-surface';
import { boardReviewData } from './board-reviews';
import { endedTest } from './card-tests';
import type { PagePictures } from './page-pictures';
import { runDesignReview } from './design-review-cli';
import { designReviewMaterial, designReviewPrompt, plainImages, reviewImages, type ReviewImage } from './design-review-material';
import { reviewGuidance, type GuidanceBasis as Basis } from './review-guidance';
import { holdReview } from './device-runs';
import { finishedWork, type FinishedWork } from './finished-work';
import { assertAtRest, endsLook, missingWork } from './finished-work-guard';
import { ReviewFailure } from './isolated-claude-review';
import { correctionRuns } from './manager-action-store';
import { assertSafeModelContext } from './sensitive-content';
import type { StudioStore } from './store';
import { surfaceState } from './surface-state';
import { codeWithoutTest, testReviewMaterial, testReviewPrompt, type EndedTest } from './test-review-material';

const KEPT = 10;
/** Where the reviewer stands on the card. */
export const reviewRoles = { design: 'design', test: 'qa' } as const satisfies Record<ReviewKind, string>;
const nobody = { design: 'Wähle in den Projekteinstellungen, wer das Design prüft.', test: 'Wähle in den Projekteinstellungen, wer die Tests prüft.' } as const;
export const nobodyReviews = (kind: ReviewKind) => new Error(nobody[kind]);

type Row = { projectId: string; id: string; kind: ReviewKind; test: string | null; origin: DesignReview['origin']; follows: string | null; rework: DesignReview['rework'];
  state: DesignReview['state']; problem: ReviewProblem | null; startedAt: string; finishedAt: string | null; reviewer: string; surface: string | null; files: string; images: string; page: DesignReview['page']; answer: string | null };

/** `now` is what Git says at this moment. Without it nothing is claimed about later changes. */
export function latestReview(db: Database.Database, cardId: string, kind: ReviewKind, now: string | null = null): DesignReview | null {
  const row = db.prepare(`SELECT r.project_id projectId, r.id, r.kind, r.test_json test, r.origin, r.follows, r.state, r.problem, r.started_at startedAt, r.finished_at finishedAt, r.reviewer_json reviewer, r.surface, r.files_json files,
      r.images_json images, r.page, r.answer_json answer, CASE WHEN r.rework_session IS NULL THEN NULL WHEN s.state = 'running' THEN 'running' WHEN s.state = 'exited' AND s.exit_code = 0 THEN 'done' ELSE 'failed' END rework
    FROM design_reviews r LEFT JOIN sessions s ON s.id = r.rework_session WHERE r.card_id = ? AND r.kind = ? ORDER BY r.started_at DESC, r.rowid DESC LIMIT 1`).get(cardId, kind) as Row | undefined;
  if (!row) return null;
  const { projectId, surface, follows, reviewer, files, images, answer, test, ...rest } = row;
  const { basis, ...profile } = JSON.parse(reviewer) as DesignReviewer & { basis?: Basis };
  const changed = kind === 'design' && !reviewGuidance(db, projectId, cardId).current(basis);
  const guidance = basis && { rules: basis.rules, style: basis.style, current: !changed };
  return { ...rest, ...(guidance && { guidance }), test: test && JSON.parse(test), follows: follows !== null, reviewer: profile, files: JSON.parse(files), images: JSON.parse(images), answer: answer && JSON.parse(answer),
    current: changed ? false : surface && now ? surface === now : null };
}

/** How the latest run of this card ended, if it worked on the points of a review. */
export function correctionsAfterReview(db: Database.Database, cardId: string): 'running' | 'done' | 'failed' | null {
  const run = db.prepare(`SELECT s.state, s.exit_code exitCode, EXISTS (SELECT 1 FROM (${correctionRuns}) r WHERE r.run = s.id) corrects
    FROM sessions s WHERE s.card_id = ? ORDER BY s.started_at DESC, s.rowid DESC LIMIT 1`).get(cardId) as { state: string; exitCode: number | null; corrects: number } | undefined;
  return !run?.corrects ? null : run.state === 'running' ? 'running' : run.state === 'exited' && run.exitCode === 0 ? 'done' : 'failed';
}

interface Active { projectId: string; cardId: string; agentId: string; controller: AbortController; problem?: ReviewProblem; pages?: boolean }
/** What the work shows before anybody is asked. */
export interface ReviewFacts { surface: string | null; test: EndedTest | null; /** New code without a test. */ lines: number | null }
/** Everything one reviewer gets. */
interface Look { basis?: Basis; files: ReviewedFile[]; images: ReviewImage[]; test: ReviewedTest | null; prompt: (images: ReviewImage[]) => string }
export interface DesignReviewStart {
  projectId: string; cardId: string; kind?: ReviewKind; reviewer: DesignReviewer; rules: SurfaceRules; language?: AnswerLanguage;
  /** The preview that was approved for pictures. */
  pages?: string | null;
  /** Nobody clicked. What the work really changed decides whether a review follows, only pictures of the page, or nothing. */
  wanted?: (work: FinishedWork, facts: ReviewFacts) => 'review' | 'pages' | null;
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
  async start({ projectId, cardId, kind = 'design', reviewer, rules, language, pages = null, wanted, follows, ended }: DesignReviewStart): Promise<boolean> {
    this.ready(projectId, cardId);
    if (this.active.has(cardId)) return false;
    const agent = this.store.agents().find(item => item.id === reviewer.id);
    if (!agent) throw nobodyReviews(kind);
    // What really runs is kept. The profile may name another model later.
    const model = reviewer.model ?? agent.model;
    const id = randomUUID(), startedAt = new Date().toISOString(), controller = new AbortController();
    const active: Active = { projectId, cardId, agentId: agent.id, controller };
    const release = holdReview(this.store.db, { id, projectId, cardId, agentName: agent.name, startedAt, look: kind, stopping: () => controller.signal.aborted });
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
      if ('missing' in work) throw new Error(missingWork[work.missing]);
      const instruction = this.store.db.prepare('SELECT instruction FROM board_reviews WHERE card_id = ? AND role = ?').pluck().get(cardId, reviewRoles[kind]) as string | undefined ?? '';
      assertSafeModelContext([{ field: 'Prüfauftrag', text: instruction }]);
      const facts = await this.facts(kind, work, rules);
      const next = wanted ? wanted(work, facts) : 'review';
      const call = kind === 'design' && this.services.pages?.wanted(projectId, pages) ? () => this.callPages(active, work, pages) : null;
      if (!next || (next === 'pages' && !call)) { end(); return true; }
      if (next === 'pages') {
        void this.watching(active, call!).then(problem => { if (problem) this.missed.set(cardId, problem); }, () => {}).finally(end);
        return true;
      }
      if (follows && kind === 'design') {
        // A limited recheck cannot certify rules introduced during corrections.
        const prior = latestReview(this.store.db, cardId, kind);
        if (prior?.id !== follows.id || prior.current === false) { end(); return true; }
      }
      const look = await (kind === 'design' ? this.design(work, rules, { language, instruction, follows }) : this.tests(work, facts, { language, instruction }));
      const { files } = look;
      if (!files.length && !look.images.length && look.test?.state !== 'failed' && !call) throw new Error(kind === 'design' ? 'Für eine Designprüfung fehlt etwas Sichtbares: keine Designdatei geändert, kein Bild vorhanden.'
        : 'Für eine Testprüfung fehlt etwas: kein geänderter Code und kein fehlgeschlagener Test.');
      // Reading took a moment. The person may have stopped or changed something meanwhile.
      this.ready(projectId, cardId);
      if (controller.signal.aborted) { end(); return true; }
      const seen = call ? [] : look.images;
      this.store.db.transaction(() => {
        this.assign(projectId, cardId, kind);
        this.store.db.prepare(`INSERT INTO design_reviews (id, card_id, project_id, state, started_at, reviewer_json, surface, files_json, images_json, origin, follows, session_id, kind, test_json)
          VALUES (?, ?, ?, 'running', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, cardId, projectId, startedAt, JSON.stringify({ ...reviewer, model, basis: look.basis }), facts.surface, JSON.stringify(files), JSON.stringify(plainImages(seen)),
          wanted ? 'auto' : 'person', follows?.id ?? null, this.store.latestSession(cardId)?.id ?? null, kind, look.test && JSON.stringify(look.test));
        this.store.db.prepare(`DELETE FROM design_reviews WHERE card_id = ? AND kind = ? AND id NOT IN (
          SELECT id FROM design_reviews WHERE card_id = ? AND kind = ? ORDER BY started_at DESC, rowid DESC LIMIT ${KEPT})`).run(cardId, kind, cardId, kind);
      }).immediate();
      kept = id;
      void this.work(id, active, async () => {
        const images = call ? await this.pictures(id, active, call) : seen;
        if (call && !files.length && !images.length) throw new ReviewFailure('nothing');
        if (look.basis && look.basis.digest !== reviewGuidance(this.store.db, projectId, cardId).basis.digest) throw new ReviewFailure('changed');
        return (this.services.run ?? runDesignReview)({ agent: { ...agent, model }, effort: reviewer.effort,
          prompt: look.prompt(images), images, places: [...files.map(file => file.path), ...images.map(image => image.name)], signal: controller.signal });
      }).finally(end);
      return true;
    } catch (error) { end(); throw error; }
  }

  private async facts(kind: ReviewKind, work: FinishedWork, rules: SurfaceRules): Promise<ReviewFacts> {
    if (kind === 'design') return { surface: await surfaceState(work, rules), test: null, lines: null };
    return { surface: work.fingerprint, test: endedTest(this.store, work.cardId, work.fingerprint), lines: await codeWithoutTest(work) };
  }

  private async design(work: FinishedWork, rules: SurfaceRules, { follows, ...asked }: { language?: AnswerLanguage; instruction: string; follows?: DesignReview }): Promise<Look> {
    const material = await designReviewMaterial(this.store, work, rules), { files, images } = material;
    return { files, images, basis: material.basis, test: null, prompt: images => designReviewPrompt({ ...material, images }, { ...asked, language: asked.language, ...(follows?.answer && { earlier: follows.answer.points }) }) };
  }

  private async tests(work: FinishedWork, { test, lines }: ReviewFacts, asked: { language?: AnswerLanguage; instruction: string }): Promise<Look> {
    const material = await testReviewMaterial(this.store, work, test), cause = test?.state === 'failed' ? 'failed' : lines ? 'missing' : 'asked';
    return { files: material.files, images: [], prompt: () => testReviewPrompt(material, { ...asked, language: asked.language, cause, test, lines }),
      test: { cause, script: test?.script ?? null, state: test?.state ?? null, lines, output: material.output?.seen ?? null } };
  }

  private ready(projectId: string, cardId: string): void {
    if (this.closed) throw new Error('Branchloom wird gerade beendet.');
    assertAtRest(this.store, projectId, cardId);
  }

  /** Asking for a review puts the reviewer on the card, where its order and the approval are. It never becomes a condition by itself. */
  private assign(projectId: string, cardId: string, kind: ReviewKind): void {
    const role = reviewRoles[kind];
    if (kind === 'design') this.store.db.prepare('DELETE FROM card_design_choices WHERE card_id = ?').run(cardId);
    if (this.store.db.prepare('SELECT 1 FROM board_reviews WHERE card_id = ? AND role = ?').get(cardId, role)) return;
    const { revision } = boardReviewData(this.store.db, projectId, { action: 'list' }, true, null);
    boardReviewData(this.store.db, projectId, { action: 'assign', revision, role, cardIds: [cardId], required: false }, true, null);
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
      const problem = endsLook(this.store, active.projectId, active.cardId);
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
