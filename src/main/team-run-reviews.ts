import { randomUUID } from 'node:crypto';
import type { AnswerLanguage } from '../shared/answer-language';
import { changesCode } from '../shared/card-test';
import type { DesignReview, DesignReviewer, ReviewAnswer, ReviewedFile, ReviewedTest, ReviewKind, ReviewProblem } from '../shared/design-review';
import { DEFAULT_SURFACE, DEFAULT_SURFACE_LIMITS, surfaceSize } from '../shared/design-surface';
import { MISSING_TEAM_WORK, shownReview, TEAM_REWORK_MESSAGES, type MissingTeamWork, type TeamCardCheck, type TeamCheckRequest, type TeamCheckScope, type TeamShownReview } from '../shared/team-card-check';
import { TEAM_REVIEW_MESSAGES, type TeamReviewReport } from '../shared/team-card-review';
import { boardReviewProfiles, chooseBoardReviewer, reviewLevel } from './board-review-service';
import { POINTS_GONE } from './design-automation';
import { canReviewDesign, runDesignReview } from './design-review-cli';
import { aboutTask, designReviewPrompt, picture, plainImages, surfaceMaterial, type ReviewImage } from './design-review-material';
import { nobodyReviews, reviewRoles } from './design-reviews';
import { heldMemberRuns, holdReview } from './device-runs';
import { folderWork, type FinishedWork } from './finished-work';
import { ReviewFailure } from './isolated-claude-review';
import { assertSafeModelContext } from './sensitive-content';
import type { StudioStore } from './store';
import { surfaceState } from './surface-state';
import { shareableTeamMemberPath } from './team-member-changes';
import { localMemberWorktreePath, type TeamMemberDevice } from './team-member-device';
import { TeamRemoteAccessDeniedError, type TeamRemoteClient } from './team-remote-client';
import type { EarlierWork } from './team-rework';
import { codeWithoutTest, testMaterial, testReviewPrompt } from './test-review-material';

const KEPT = 10;
const KEPT_DAYS = 90;
const MAX_NAMED_FILES = 8;
const kinds: readonly ReviewKind[] = ['design', 'test'];

/** Reviews of the work that agents of this device did on team cards. The team only gets the report, not what the reviewer saw. */
const table = `CREATE TABLE IF NOT EXISTS team_run_reviews (
    id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, member_id TEXT NOT NULL, project_id TEXT NOT NULL, card_id TEXT NOT NULL, run_id TEXT NOT NULL,
    kind TEXT NOT NULL, origin TEXT NOT NULL, follows TEXT, state TEXT NOT NULL, problem TEXT, started_at TEXT NOT NULL, finished_at TEXT,
    reviewer_json TEXT NOT NULL, surface TEXT, files_json TEXT NOT NULL, images_json TEXT NOT NULL, test_json TEXT, answer_json TEXT, sent INTEGER NOT NULL DEFAULT 0, rework TEXT, rework_run TEXT);
  CREATE INDEX IF NOT EXISTS team_run_reviews_card ON team_run_reviews(card_id, kind, started_at);`;

export type TeamRunReviewRow = { id: string; workspaceId: string; memberId: string; projectId: string; cardId: string; runId: string; kind: ReviewKind; origin: DesignReview['origin']; follows: string | null;
  state: DesignReview['state']; problem: ReviewProblem | null; startedAt: string; finishedAt: string | null; reviewer: string; surface: string | null; files: string; images: string; test: string | null; answer: string | null; sent: number; rework: DesignReview['rework']; reworkRun: string | null };
type Row = TeamRunReviewRow;
const rows = `SELECT id, workspace_id workspaceId, member_id memberId, project_id projectId, card_id cardId, run_id runId, kind, origin, follows, state, problem, started_at startedAt,
  finished_at finishedAt, reviewer_json reviewer, surface, files_json files, images_json images, test_json test, answer_json answer, sent, rework, rework_run reworkRun FROM team_run_reviews`;
const parsed = <T>(json: string | null): T | null => json && JSON.parse(json);

function ownReview(row: Row, runId: string | null, now: string | null): TeamShownReview {
  const answer = parsed<ReviewAnswer>(row.answer), files = JSON.parse(row.files) as ReviewedFile[], images = JSON.parse(row.images) as DesignReview['images'];
  return { id: row.id, kind: row.kind, origin: row.origin, follows: row.follows !== null, state: row.state, problem: row.problem, startedAt: row.startedAt, finishedAt: row.finishedAt, rework: row.rework, page: null,
    reviewer: JSON.parse(row.reviewer), test: parsed<ReviewedTest>(row.test), files, images, answer, current: row.runId !== runId && row.reworkRun !== runId ? false : row.surface && now ? row.surface === now : null,
    memberName: null, verdict: answer?.verdict ?? null, points: answer?.points.length ?? 0, seen: { files: files.length, images: images.length }, unsent: row.state !== 'running' && !row.sent };
}

/** Only the name of a file that may leave this device goes along with a point. */
function reportOf(row: Row): TeamReviewReport {
  const { kind: program, model } = JSON.parse(row.reviewer) as DesignReviewer, answer = parsed<ReviewAnswer>(row.answer);
  return { id: row.id, kind: row.kind, origin: row.origin, follows: row.follows !== null, cause: parsed<ReviewedTest>(row.test)?.cause ?? null, reviewer: { kind: program, model }, state: row.state, problem: row.problem,
    answer: answer && { ...answer, points: answer.points.map(({ place, text }) => ({ place: place && shareableTeamMemberPath(place) === place ? place : null, text })) },
    files: (JSON.parse(row.files) as unknown[]).length, images: (JSON.parse(row.images) as unknown[]).length };
}

/** Null while the team server only cannot be reached. */
export function endsReview(error: unknown): 'stopped' | 'changed' | null {
  const said = error instanceof Error ? error.message : '';
  if (said === TEAM_REVIEW_MESSAGES.outdated) return 'changed';
  return error instanceof TeamRemoteAccessDeniedError || !/is unavailable\.$|HTTP (?:429|5\d\d)/.test(said) ? 'stopped' : null;
}

interface Active extends TeamCheckScope { agentId: string; controller: AbortController; problem?: ReviewProblem }
interface Services {
  remote: Pick<TeamRemoteClient, 'checkoutSession' | 'memberRunForCard' | 'board' | 'boardReviews' | 'cardBrief' | 'cardReviews' | 'reportCardReview'>;
  device: Pick<TeamMemberDevice, 'deviceId'>;
  run?: typeof runDesignReview;
  /** How often this device looks whether the review still makes sense, and how often it tells the team that it still runs. */
  every?: number; beat?: number;
  /** The pauses before the end is sent again. After that it goes along when somebody opens the card. */
  again?: readonly number[];
  onFree?: () => void;
}
export interface TeamReviewStart extends TeamCheckScope { kind: ReviewKind; reviewer: DesignReviewer; language?: AnswerLanguage; /** Of the card, as it was shown. Null takes the card as it is now. */ revision: number | null; auto?: AutomaticReview }
/** Follows finished work without a click. */
export interface AutomaticReview {
  runId: string;
  /** The points of an earlier review, when this one only looks whether they are settled. */
  follows?: TeamRunReviewRow;
  wanted: (facts: { work: FinishedWork; surface: string | null; lines: number | null; assigned: boolean; labels: string[] }) => boolean;
  /** Null when nobody had to look, 'stopped' when somebody ended it before the reviewer began. */
  ended: (id: string | 'stopped' | null) => void;
}
export type ReadTeamCard = Omit<TeamCardCheck, 'next' | 'correctable'>;

/**
 * A team card is reviewed where its agent worked, because only that device has the folder. The reviewer reads and nothing else,
 * the team server decides whether the review still counts, and the verdict is advice there as well.
 */
export class TeamRunReviews {
  private readonly active = new Map<string, Active>();
  private closed = false;

  constructor(private readonly store: StudioStore, private readonly services: Services) {
    store.db.exec(table);
    // A review lives in this process only, and so do its corrections. Whatever is still marked as running ended with it.
    const now = Date.now();
    store.db.prepare("UPDATE team_run_reviews SET state = 'failed', problem = 'interrupted', finished_at = ? WHERE state = 'running'").run(new Date(now).toISOString());
    store.db.prepare("UPDATE team_run_reviews SET rework = 'failed' WHERE rework = 'running'").run();
    store.db.prepare('DELETE FROM team_run_reviews WHERE started_at < ?').run(new Date(now - KEPT_DAYS * 86_400_000).toISOString());
  }

  async handle(request: TeamCheckRequest): Promise<ReadTeamCard> {
    const { projectId, team, cardId } = request, scope = { projectId, team: { workspaceId: team.workspaceId, expectedMemberId: team.expectedMemberId }, cardId };
    if (request.action === 'review') {
      const { kind, revision, language, agentId } = request;
      if (!kinds.includes(kind)) throw new Error('Diese Anfrage zur Prüfung ist unbekannt.');
      if (agentId !== undefined && this.reviewers(scope)[kind]?.id !== agentId) {
        if (!this.store.agents().some(agent => agent.id === agentId && canReviewDesign(agent))) throw new Error('Dieser Agent lässt sich nicht auf reines Lesen begrenzen.');
        chooseBoardReviewer(this.store, { projectId, team: scope.team }, reviewRoles[kind], agentId);
      }
      const reviewer = this.reviewers(scope)[kind];
      if (!reviewer) throw nobodyReviews(kind);
      await this.start({ ...scope, kind, reviewer, language, revision });
    } else if (request.action === 'stop') this.stop(cardId);
    else if (request.action !== 'card') throw new Error('Diese Anfrage zur Prüfung ist unbekannt.');
    return this.card(scope);
  }

  /** The choice belongs to this device. Whoever looks at the design also looks at the tests as long as nobody else is chosen for them. */
  reviewers({ projectId, team }: Omit<TeamCheckScope, 'cardId'>): Record<ReviewKind, DesignReviewer | null> & { ownTestReviewer: boolean } {
    const chosen = boardReviewProfiles(this.store, { projectId, team }), able = this.store.agents().filter(canReviewDesign);
    const by = (kind: ReviewKind): DesignReviewer | null => {
      const agent = able.find(item => item.id === chosen.find(profile => profile.role === reviewRoles[kind])?.agent_id);
      return agent ? { id: agent.id, name: agent.name, kind: agent.kind, model: null, effort: null,
        ...reviewLevel(this.store, { projectId, team }, reviewRoles[kind], agent.id) } : null;
    };
    const design = by('design');
    const ownTestReviewer = chosen.some(item => item.role === reviewRoles.test);
    return { design, ownTestReviewer, test: ownTestReviewer ? by('test') : design };
  }

  /** The last work on the card, as long as an agent of this member did it on this device. */
  private async work({ projectId, team: { workspaceId, expectedMemberId }, cardId }: TeamCheckScope): Promise<{ runId: string; work: FinishedWork; from: EarlierWork } | { runId: string | null; missing: MissingTeamWork }> {
    const { remote, device } = this.services, actor = await remote.checkoutSession(workspaceId);
    if (actor.memberId !== expectedMemberId) throw new TeamRemoteAccessDeniedError(403);
    const run = await remote.memberRunForCard({ workspaceId, projectId, cardId }, actor);
    if (!run) return { runId: null, missing: 'no-run' };
    if (run.state === 'cancelled' || run.state === 'expired') return { runId: run.id, missing: 'cancelled' };
    if (run.state !== 'succeeded' && run.state !== 'failed') return { runId: run.id, missing: 'running' };
    if (run.actorId !== actor.memberId || run.deviceId !== device.deviceId()) return { runId: run.id, missing: 'elsewhere' };
    const folder = localMemberWorktreePath(this.store.worktreeBase, projectId, run.id);
    if (!folder) return { runId: run.id, missing: 'gone' };
    const work = await folderWork(cardId, folder, run.baseCommit);
    return 'missing' in work ? { runId: run.id, missing: 'unreadable' } : { runId: run.id, work, from: { folder, base: run.baseCommit, ownBase: run.baseBranch !== undefined } };
  }

  /** The card as the team sees it now. */
  private async shown({ projectId, team, cardId }: TeamCheckScope) {
    const board = await this.services.remote.board({ workspaceId: team.workspaceId, expectedMemberId: team.expectedMemberId, projectId, focusCardId: cardId });
    const card = board.cards.find(item => item.id === cardId);
    if (!card) throw new Error(TEAM_REWORK_MESSAGES.gone);
    return card;
  }

  /** What the agent that did this work needs to go on with it. Refuses before anything is reserved. */
  async handover(scope: TeamCheckScope, runId: string): Promise<{ revision: number; from: EarlierWork; now: string | undefined }> {
    const [found, card] = await Promise.all([this.work(scope), this.shown(scope)]);
    if ('missing' in found) throw new Error(MISSING_TEAM_WORK[found.missing]);
    if (found.runId !== runId) throw new Error(POINTS_GONE);
    const { expectedMemberId, workspaceId } = scope.team;
    if (card.completedAt || card.workflowBound || card.workflowStep || card.coordination || (card.assigneeMemberId && card.assigneeMemberId !== expectedMemberId)) throw new Error(TEAM_REWORK_MESSAGES.elsewhere);
    const brief = await this.services.remote.cardBrief({ workspaceId, expectedMemberId, projectId: scope.projectId, cardId: scope.cardId, expectedRevision: card.revision, withTask: true });
    return { revision: card.revision, from: found.from, now: brief?.base };
  }

  /** The last own review of one kind on this card. */
  latest({ projectId, team, cardId }: TeamCheckScope, kind: ReviewKind): TeamRunReviewRow | undefined {
    return this.store.db.prepare(`${rows} WHERE card_id = ? AND project_id = ? AND workspace_id = ? AND member_id = ? AND kind = ? ORDER BY started_at DESC, rowid DESC LIMIT 1`)
      .get(cardId, projectId, team.workspaceId, team.expectedMemberId, kind) as TeamRunReviewRow | undefined;
  }

  /** Returns once the review runs and the team knows of it. False when one is already there, so a second click changes nothing. */
  async start({ kind, reviewer, language, revision, auto, ...scope }: TeamReviewStart): Promise<boolean> {
    const { projectId, team, cardId } = scope, { remote } = this.services;
    if (this.closed) throw new Error('Branchloom wird gerade beendet.');
    if (this.active.has(cardId)) return false;
    const agent = this.store.agents().find(item => item.id === reviewer.id);
    if (!agent) throw nobodyReviews(kind);
    const model = reviewer.model ?? agent.model, id = randomUUID(), startedAt = new Date().toISOString(), controller = new AbortController();
    const active: Active = { ...scope, agentId: agent.id, controller };
    const release = holdReview(this.store.db, { id, projectId, cardId, agentName: agent.name, startedAt, look: kind, stopping: () => controller.signal.aborted });
    this.active.set(cardId, active);
    const end = (ended?: string | null) => {
      this.active.delete(cardId); release();
      if (!this.closed && ended !== undefined) auto?.ended(ended);
      if (!this.closed) this.services.onFree?.();
    };
    try {
      const found = await this.work(scope);
      if ('missing' in found) throw new Error(MISSING_TEAM_WORK[found.missing]);
      if (auto && auto.runId !== found.runId) throw new Error(TEAM_REVIEW_MESSAGES.outdated);
      const { runId, work } = found, target = { workspaceId: team.workspaceId, projectId, expectedMemberId: team.expectedMemberId };
      const [brief, board] = await Promise.all([remote.cardBrief({ ...target, cardId, expectedRevision: revision ?? (await this.shown(scope)).revision, withTask: true }), remote.boardReviews(target, { action: 'list' })]);
      if (!brief || brief.task === undefined) throw new Error(TEAM_REVIEW_MESSAGES.unsupported);
      if (brief.description === null || !brief.task) throw new Error('Die Beschreibung dieser Karte ist geschützt. Ohne sie lässt sich die Arbeit nicht prüfen.');
      const { title, criteria, design, style, previous, labels } = brief.task, look = [design, style].filter(Boolean).join('\n\n'), planned = board.reviews.find(item => item.cardId === cardId && item.role === reviewRoles[kind]), instruction = planned?.instruction ?? '';
      const surface = kind === 'design' ? await surfaceState(work, DEFAULT_SURFACE) : work.fingerprint, lines = kind === 'test' ? await codeWithoutTest(work) : null;
      if (auto && !auto.wanted({ work, surface, lines, assigned: planned !== undefined, labels })) { end(null); return true; }
      assertSafeModelContext([{ field: 'Prüfauftrag', text: instruction }, { field: 'Gestaltungsregeln', text: look }]);
      const about = aboutTask({ title, description: brief.description, criteria }, previous?.runId === runId ? previous.notes : null);
      const asked = { language, instruction };
      let files: ReviewedFile[], images: ReviewImage[] = [], test: ReviewedTest | null = null, prompt: string;
      if (kind === 'design') {
        const material = await surfaceMaterial(work, DEFAULT_SURFACE, about, { images: this.pictures(runId, cardId), rules: look });
        ({ files, images } = material);
        if (!files.length && !images.length) throw new Error('Für eine Designprüfung fehlt etwas Sichtbares: keine Designdatei geändert, kein Bild vorhanden.');
        prompt = designReviewPrompt(material, { ...asked, earlier: parsed<ReviewAnswer>(auto?.follows?.answer ?? null)?.points });
      } else {
        const material = await testMaterial(work, null, about);
        ({ files } = material);
        if (!files.length) throw new Error('Für eine Testprüfung fehlt etwas: kein geänderter Code und kein fehlgeschlagener Test.');
        test = { cause: lines ? 'missing' : 'asked', script: null, state: null, lines, output: null };
        prompt = testReviewPrompt(material, { ...asked, cause: test.cause, test: null, lines });
      }
      if (controller.signal.aborted) { end('stopped'); return true; }
      const row: Row = { id, ...target, memberId: team.expectedMemberId, cardId, runId, kind, origin: auto ? 'auto' : 'person', follows: auto?.follows?.id ?? null, state: 'running', problem: null, startedAt, finishedAt: null,
        reviewer: JSON.stringify({ ...reviewer, model }), surface, files: JSON.stringify(files), images: JSON.stringify(plainImages(images)), test: test && JSON.stringify(test), answer: null, sent: 0, rework: null, reworkRun: null };
      // The team server has the last word: the work may be outdated, or the project paused.
      await this.report(row);
      if (this.closed || !this.store.db.open) { end(); return true; }
      this.keep(row);
      const places = [...files.map(file => file.path), ...images.map(image => image.name)];
      void this.look(row, active, () => (this.services.run ?? runDesignReview)({ agent: { ...agent, model }, effort: reviewer.effort, prompt, images, places, signal: controller.signal }))
        .finally(() => { void this.send(id); end(id); });
      return true;
    } catch (error) { end(); throw error; }
  }

  /** The agent may have saved a picture of its result. Nobody calls the page here. */
  private pictures(runId: string, cardId: string): ReviewImage[] {
    const own = this.store.db.prepare('SELECT png, captured_at takenAt FROM design_card_proofs WHERE run_id = ? AND card_id = ?').get(runId, cardId) as { png: Buffer | null; takenAt: string } | undefined;
    const image = picture(own?.png ?? null);
    return image ? [{ ...image, name: `agent-${image.width}x${image.height}.png`, from: 'agent', takenAt: own!.takenAt }] : [];
  }

  private keep(row: Row): void {
    this.store.db.transaction(() => {
      this.store.db.prepare(`INSERT INTO team_run_reviews (id, workspace_id, member_id, project_id, card_id, run_id, kind, origin, follows, state, started_at, reviewer_json, surface, files_json, images_json, test_json)
        VALUES (@id, @workspaceId, @memberId, @projectId, @cardId, @runId, @kind, @origin, @follows, @state, @startedAt, @reviewer, @surface, @files, @images, @test)`).run(row);
      this.store.db.prepare(`DELETE FROM team_run_reviews WHERE card_id = @cardId AND kind = @kind AND id NOT IN (
        SELECT id FROM team_run_reviews WHERE card_id = @cardId AND kind = @kind ORDER BY started_at DESC, rowid DESC LIMIT ${KEPT})`).run({ cardId: row.cardId, kind: row.kind });
    }).immediate();
  }

  private report(row: Row): Promise<void> {
    const { workspaceId, memberId: expectedMemberId, projectId, runId } = row;
    return this.services.remote.reportCardReview({ workspaceId, expectedMemberId, projectId, runId, deviceId: this.services.device.deviceId(), review: reportOf(row) });
  }

  /** Whatever ends the reason for this review also ends the review: a new run, a pause, a right that is gone. */
  private async look(row: Row, active: Active, job: () => Promise<ReviewAnswer>): Promise<void> {
    let asking = false;
    const watch = setInterval(() => { if (heldMemberRuns(this.store.db).some(run => run.cardId === row.cardId)) this.cancel(active, 'changed'); }, this.services.every ?? 2_000);
    const beat = setInterval(async () => {
      if (asking) return;
      asking = true;
      await this.report(row).catch(error => { const problem = endsReview(error); if (problem) this.cancel(active, problem); });
      asking = false;
    }, this.services.beat ?? 15_000);
    let answer: ReviewAnswer | null = null, problem: ReviewProblem | null = null;
    try { answer = await job(); }
    catch (error) {
      problem = error instanceof ReviewFailure ? error.problem : 'failed';
      if (problem === 'stopped') problem = active.problem ?? problem;
    } finally { clearInterval(watch); clearInterval(beat); }
    if (!this.closed && this.store.db.open) this.store.db.prepare('UPDATE team_run_reviews SET state = ?, problem = ?, answer_json = ?, finished_at = ? WHERE id = ?')
      .run(answer ? 'done' : 'failed', problem, answer && JSON.stringify(answer), new Date().toISOString(), row.id);
  }

  /** The end reaches the team even when the connection was gone for a while. */
  private async send(id: string, again = this.services.again ?? [5_000, 30_000, 120_000]): Promise<void> {
    if (this.closed || !this.store.db.open) return;
    const row = this.store.db.prepare(`${rows} WHERE id = ? AND sent = 0 AND state <> 'running'`).get(id) as Row | undefined;
    if (!row) return;
    let known = true;
    try { await this.report(row); } catch (error) { known = endsReview(error) === 'changed'; }
    if (this.closed || !this.store.db.open) return;
    if (known) this.store.db.prepare('UPDATE team_run_reviews SET sent = 1 WHERE id = ?').run(id);
    else if (again.length) setTimeout(() => void this.send(id, again.slice(1)), again[0]).unref();
  }

  private async card(scope: TeamCheckScope): Promise<ReadTeamCard> {
    const { projectId, team, cardId } = scope;
    const [said, found] = await Promise.all([this.services.remote.cardReviews({ workspaceId: team.workspaceId, projectId, expectedMemberId: team.expectedMemberId, cardId }), this.work(scope)]);
    const work = 'work' in found ? found.work : null, now = { design: work && await surfaceState(work, DEFAULT_SURFACE), test: work?.fingerprint ?? null };
    const own = this.store.db.prepare(`${rows} WHERE card_id = ? AND project_id = ? AND workspace_id = ? AND member_id = ? ORDER BY started_at DESC, rowid DESC`).all(cardId, projectId, team.workspaceId, team.expectedMemberId) as Row[];
    for (const { id, sent, state } of own) if (!sent && state !== 'running') void this.send(id, []);
    const reviews = kinds.flatMap((kind): TeamShownReview[] => {
      const theirs = said.find(review => review.kind === kind), mine = own.find(row => row.kind === kind);
      if (mine && (theirs ? theirs.id === mine.id || (!mine.sent && mine.startedAt > theirs.startedAt) : !mine.sent)) return [ownReview(mine, found.runId, now[kind])];
      return theirs ? [shownReview(theirs)] : [];
    });
    const surface = work && surfaceSize(work.files, DEFAULT_SURFACE, DEFAULT_SURFACE_LIMITS), chosen = this.reviewers(scope);
    const code = work && { files: work.files.filter(file => changesCode([file])).length, untested: await codeWithoutTest(work) };
    return { projectId, cardId, missing: 'missing' in found ? found.missing : null, surface: surface && { ...surface, paths: surface.paths.slice(0, MAX_NAMED_FILES) }, code, mixed: work?.mixed ?? false, reviews,
      reviewer: chosen.design, testReviewer: chosen.test, ownTestReviewer: chosen.ownTestReviewer, reviewers: this.store.agents().filter(canReviewDesign).map(({ id, name, kind, model }) => ({ id, name, kind, model })) };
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
