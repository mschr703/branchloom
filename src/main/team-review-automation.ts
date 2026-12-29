import type { ReviewAnswer, ReviewedTest, ReviewKind, ReworkPoints } from '../shared/design-review';
import { DEFAULT_REVIEW_RULES, MAX_REVIEWS_PER_DAY } from '../shared/design-check';
import { DEFAULT_SURFACE, DEFAULT_SURFACE_LIMITS, designDecision, surfaceSize, type DesignMode } from '../shared/design-surface';
import type { MemberStartRequest } from '../shared/start-package';
import type { TeamCardCheck, TeamCheckAnswer, TeamCheckRequest, TeamCheckScope, TeamReviewSettings, TeamReviewSettingsView, TeamSettingsRequest } from '../shared/team-card-check';
import type { ColumnEffort } from '../shared/types';
import { POINTS_GONE } from './design-automation';
import { saysDesign } from './design-check';
import { boardReviewProfiles } from './board-review-service';
import { canReviewDesign } from './design-review-cli';
import { DEVICE_FULL, deviceRunCount, deviceRunLimit } from './device-runs';
import { memberUsesStudio, studioWait } from './roblox-studio';
import type { StudioStore } from './store';
import type { TeamMemberWorkerResult } from './team-member-worker';
import type { MemberRework } from './team-rework';
import { endsReview, type AutomaticReview, type ReadTeamCard, type TeamRunReviewRow, type TeamRunReviews } from './team-run-reviews';

const KEPT_DAYS = 90;
const TRIES = 5;
const DEFAULTS: TeamReviewSettings = { mode: null, testReview: 'any', rework: DEFAULT_REVIEW_RULES.rework, perDay: DEFAULT_REVIEW_RULES.perDay };
const modes: readonly (DesignMode | null)[] = [null, 'off', 'suggest', 'larger', 'any'];

/** All of it stays on this device. Which profile did the work is only known here, the team just sees the program. */
const tables = `CREATE TABLE IF NOT EXISTS team_review_settings (
    workspace_id TEXT NOT NULL, member_id TEXT NOT NULL, project_id TEXT NOT NULL, settings_json TEXT NOT NULL, PRIMARY KEY (workspace_id, member_id, project_id));
  CREATE TABLE IF NOT EXISTS team_run_agents (run_id TEXT PRIMARY KEY, agent_id TEXT NOT NULL, model TEXT, effort TEXT, ended_at TEXT NOT NULL);`;

type Agent = Pick<TeamRunStart, 'agentId' | 'model' | 'effort'>;
export type TeamRunStart = Pick<MemberStartRequest, 'workspaceId' | 'projectId' | 'cardId' | 'expectedMemberId' | 'agentId' | 'workflowStep'> & { model?: string; effort?: ColumnEffort };
type EndedRun = Pick<TeamMemberWorkerResult, 'runId' | 'state' | 'reportConfirmed' | 'startError'>;
type Launch = (start: TeamRunStart & { expectedRevision: number }, rework: MemberRework) => Promise<EndedRun>;

interface Stage {
  /** Somebody who looks at the tests, the design review, and the run that corrects what they found. */
  kind: 'test-review' | 'review' | 'rework';
  scope: TeamCheckScope;
  /** The run of the card this is about. */
  run: string;
  /** Reviews whose points are handed over next. */
  points: TeamRunReviewRow[];
  /** The design review whose points were worked on. It gets a second look. */
  follows?: TeamRunReviewRow;
  running: boolean;
  mixed?: boolean;
  /** A person handed the points over. */
  asked?: true;
  /** The team server could not be reached. */
  tries: number;
  later: number;
}
type Waiting = Pick<Stage, 'scope' | 'run' | 'points' | 'follows' | 'mixed'>;
const inOrder: Stage['kind'][] = ['test-review', 'review', 'rework'];
const lookAt = { 'test-review': 'test', review: 'design' } as const satisfies Partial<Record<Stage['kind'], ReviewKind>>;
const looks = (kind: Stage['kind']): kind is keyof typeof lookAt => kind in lookAt;

function checkedSettings(value: TeamReviewSettings): TeamReviewSettings {
  const { mode, testReview, rework, perDay } = value;
  if (!modes.includes(mode) || !['any', 'off'].includes(testReview) || !['once', 'ask'].includes(rework) || !Number.isInteger(perDay) || perDay < 1 || perDay > MAX_REVIEWS_PER_DAY)
    throw new Error(`Designprüfung: Zwischen 1 und ${MAX_REVIEWS_PER_DAY} Prüfungen am Tag angeben.`);
  return { mode, testReview, rework, perDay };
}

/**
 * The same path as on local cards, for the work that agents of this member did on this device: somebody looks at the tests when much
 * new code has none, then at the design, one run corrects what they found, and the design gets a second look. No test is run.
 * It lives in this process only. After a restart nothing starts by itself, and the card offers the button instead.
 */
export class TeamReviewAutomation {
  /** In the order in which the cards were finished. */
  private readonly open = new Map<string, Stage>();
  private timer: NodeJS.Timeout | null = null;
  private closed = false;

  constructor(private readonly store: StudioStore, private readonly reviews: TeamRunReviews, private readonly launch: Launch,
    /** How often it looks for a free place, and how long it leaves a team server alone that does not answer. */
    private readonly pauses: { every: number; later: number } = { every: 5_000, later: 30_000 }) {
    store.db.exec(tables);
    store.db.prepare('DELETE FROM team_run_agents WHERE ended_at < ?').run(new Date(Date.now() - KEPT_DAYS * 86_400_000).toISOString());
  }

  async handle<T extends TeamCheckRequest | TeamSettingsRequest>(request: T): Promise<TeamCheckAnswer<T>>;
  async handle(request: TeamCheckRequest | TeamSettingsRequest): Promise<TeamCardCheck | TeamReviewSettingsView> {
    const { projectId, team: { workspaceId, expectedMemberId } } = request, team = { workspaceId, expectedMemberId };
    if (request.action === 'settings' || request.action === 'save') {
      const scope = { projectId, team };
      const view = request.action === 'save' ? this.save(scope, request.settings) : this.settings(scope);
      return { ...view, ownTestReviewer: boardReviewProfiles(this.store, scope).some(item => item.role === 'qa'),
        reviewers: this.store.agents().filter(canReviewDesign).map(({ id, name, kind, model }) => ({ id, name, kind, model })) };
    }
    const scope = { projectId, team, cardId: request.cardId };
    if (request.action === 'rework') await this.handOver(scope);
    return this.shown(scope, await this.reviews.handle(request.action === 'rework' ? { ...scope, action: 'card' } : request));
  }

  /** Somebody starts an agent on this card. What follows the work before it is not wanted any more. */
  begins(cardId: string): void { this.open.delete(cardId); }

  /** A run that a person started has ended. Steps of a workflow go their own way. */
  finished(start: TeamRunStart, { runId, state, reportConfirmed }: EndedRun): void {
    if (this.closed) return;
    const { workspaceId, projectId, cardId, expectedMemberId } = start;
    this.remember(runId, start);
    if (state !== 'succeeded' || !reportConfirmed || start.workflowStep) return;
    this.goOn({ scope: { projectId, team: { workspaceId, expectedMemberId }, cardId }, run: runId, points: [] }, inOrder);
  }

  busy(cardId: string): boolean { return this.open.has(cardId); }

  /** Whatever is due takes a free place. */
  advance(): void {
    if (this.closed) return;
    for (const [cardId, stage] of [...this.open]) {
      if (stage.running) continue;
      if (!this.allowed(stage)) {
        this.open.delete(cardId);
        // Only this step was switched off while it waited. What comes after it does not depend on that.
        this.goOn(stage, after(stage.kind));
      } else if (stage.later <= Date.now()) this.begin(stage);
    }
    this.watch();
  }

  dispose(): void { this.closed = true; this.open.clear(); this.watch(); }

  settings(scope: Omit<TeamCheckScope, 'cardId'>): TeamReviewSettingsView {
    const saved = this.store.db.prepare('SELECT settings_json FROM team_review_settings WHERE workspace_id = ? AND member_id = ? AND project_id = ?')
      .pluck().get(scope.team.workspaceId, scope.team.expectedMemberId, scope.projectId) as string | undefined;
    const settings = checkedSettings({ ...DEFAULTS, ...saved && JSON.parse(saved) as TeamReviewSettings }), chosen = this.reviews.reviewers(scope);
    return { settings, mode: settings.mode ?? (chosen.design ? 'larger' : 'suggest'), reviewer: chosen.design, testReviewer: chosen.test };
  }

  private save(scope: Omit<TeamCheckScope, 'cardId'>, change: Partial<TeamReviewSettings>): TeamReviewSettingsView {
    const settings = checkedSettings({ ...this.settings(scope).settings, ...change });
    this.store.db.prepare('INSERT OR REPLACE INTO team_review_settings (workspace_id, member_id, project_id, settings_json) VALUES (?, ?, ?, ?)')
      .run(scope.team.workspaceId, scope.team.expectedMemberId, scope.projectId, JSON.stringify(settings));
    return this.settings(scope);
  }

  private remember(runId: string, { agentId, model, effort }: Agent): void {
    this.store.db.prepare('INSERT OR REPLACE INTO team_run_agents (run_id, agent_id, model, effort, ended_at) VALUES (?, ?, ?, ?, ?)').run(runId, agentId, model ?? null, effort ?? null, new Date().toISOString());
  }

  /** The profile that did this work, as long as it can still be used. */
  private builder(runId: string): Agent | null {
    const row = this.store.db.prepare('SELECT agent_id agentId, model, effort FROM team_run_agents WHERE run_id = ?').get(runId) as { agentId: string; model: string | null; effort: ColumnEffort | null } | undefined;
    return row && this.store.agents().some(agent => agent.id === row.agentId && agent.enabled) ? { agentId: row.agentId, ...(row.model && { model: row.model }), ...(row.effort && { effort: row.effort }) } : null;
  }

  private shown(scope: TeamCheckScope, check: ReadTeamCard): TeamCardCheck {
    const stage = this.open.get(scope.cardId), begun = check.reviews.some(review => review.state === 'running' || review.rework === 'running');
    const correctable = this.correctable(scope, check).map(row => row.kind);
    if (stage) return { ...check, correctable, next: begun ? null : stage.kind };
    const { mode, reviewer } = this.settings(scope), open = check.surface?.size === 'larger' && !check.reviews.some(review => review.kind === 'design' && review.current !== false);
    const due = open && reviewer && (mode === 'any' || (mode === 'larger' && !this.reviewed(scope, 'design')));
    return { ...check, correctable, next: due && this.usedUp(scope) ? 'limit' : null };
  }

  /** The latest reviews of this device whose points still fit the card, as long as an agent can work on them. */
  private correctable(scope: TeamCheckScope, { missing, reviews }: ReadTeamCard): TeamRunReviewRow[] {
    if (missing || this.open.has(scope.cardId)) return [];
    return reviews.flatMap(({ id, kind, verdict, current, rework }) => {
      const row = verdict === 'improve' && current !== false && rework !== 'running' && rework !== 'done' ? this.reviews.latest(scope, kind) : undefined;
      return row?.id === id && this.builder(lastRun(row)) ? [row] : [];
    });
  }

  /** A person hands all open points over. What follows then happens by itself. */
  private async handOver(scope: TeamCheckScope): Promise<void> {
    const points = this.correctable(scope, await this.reviews.handle({ ...scope, action: 'card' }));
    if (!points.length) throw new Error(POINTS_GONE);
    const stage: Stage = { kind: 'rework', scope, run: lastRun(points[0]!), points, running: true, asked: true, tries: 0, later: 0 };
    this.open.set(scope.cardId, stage);
    try { await this.correct(stage); } catch (error) { this.drop(stage); throw error; }
  }

  private drop(stage: Stage): boolean { return this.open.get(stage.scope.cardId) === stage && this.open.delete(stage.scope.cardId); }

  /** Only while something waits. */
  private watch(): void {
    const waits = [...this.open.values()].some(stage => !stage.running);
    if (waits && !this.timer) { this.timer = setInterval(() => this.advance(), this.pauses.every); this.timer.unref(); }
    else if (!waits && this.timer) { clearInterval(this.timer); this.timer = null; }
  }

  /** The first step that is wanted begins as soon as a place is free. */
  private goOn({ scope, run, points, follows, mixed }: Waiting, kinds: Stage['kind'][]): void {
    const next = kinds.map((kind): Stage => ({ kind, scope, run, points, follows, mixed, running: false, tries: 0, later: 0 })).find(stage => this.allowed(stage));
    if (!next) return;
    this.open.set(scope.cardId, next);
    this.begin(next);
    this.watch();
  }

  /** Everything that needs neither Git nor the team server. */
  private allowed({ kind, scope, run, follows, ...stage }: Stage): boolean {
    const { settings, mode, reviewer, testReviewer } = this.settings(scope);
    // One round for each finished work, whoever found something: corrections only lead to a second look.
    if (kind === 'rework') return Boolean(stage.asked) || (settings.rework === 'once' && !stage.mixed && this.builder(run) !== null && this.wantedPoints(scope, stage.points).length > 0);
    if (kind === 'test-review') return settings.testReview === 'any' && testReviewer !== null && !this.reviewed(scope, 'test') && !this.usedUp(scope);
    if (mode === 'off' || !reviewer) return false;
    return follows !== undefined || (!this.usedUp(scope) && (mode === 'any' || !this.reviewed(scope, 'design')));
  }

  private reviewed(scope: TeamCheckScope, kind: ReviewKind): boolean {
    return Boolean(this.store.db.prepare("SELECT 1 FROM team_run_reviews WHERE card_id = ? AND project_id = ? AND workspace_id = ? AND member_id = ? AND kind = ? AND state = 'done'")
      .get(scope.cardId, scope.projectId, scope.team.workspaceId, scope.team.expectedMemberId, kind));
  }

  /** Somebody may have switched one of the reviews off since. */
  private wantedPoints(scope: TeamCheckScope, points: TeamRunReviewRow[]): TeamRunReviewRow[] {
    const { settings, mode } = this.settings(scope);
    return points.filter(({ kind }) => kind === 'test' ? settings.testReview !== 'off' : mode !== 'off');
  }

  /** Reviews of both kinds that started by themselves. A second look belongs to the first one. */
  private usedUp({ projectId, team }: Omit<TeamCheckScope, 'cardId'>): boolean {
    const midnight = new Date();
    midnight.setHours(0, 0, 0, 0);
    const made = this.store.db.prepare("SELECT count(*) FROM team_run_reviews WHERE workspace_id = ? AND member_id = ? AND project_id = ? AND origin = 'auto' AND follows IS NULL AND started_at >= ?")
      .pluck().get(team.workspaceId, team.expectedMemberId, projectId, midnight.toISOString()) as number;
    return made >= this.settings({ projectId, team }).settings.perDay;
  }

  private begin(stage: Stage): void {
    const { db } = this.store, limit = deviceRunLimit(db);
    if (limit !== null && deviceRunCount(db) >= limit || this.waitsForStudio(stage)) return;
    stage.running = true;
    const { kind, scope } = stage;
    if (!looks(kind)) { void this.correct(stage).catch(error => this.refused(stage, error)); return; }
    const chosen = this.settings(scope), reviewer = kind === 'review' ? chosen.reviewer! : chosen.testReviewer!;
    void this.reviews.start({ ...scope, kind: lookAt[kind], reviewer, revision: null, auto: { runId: stage.run, follows: stage.follows,
      wanted: facts => this.open.get(scope.cardId) === stage && this.wanted(stage, facts), ended: id => this.ended(stage, id) } })
      // Another review of this card is just ending.
      .then(own => { if (!own) this.wait(stage); }, error => this.refused(stage, error));
  }

  /** Only corrections work in Roblox Studio. */
  private waitsForStudio({ kind, scope, run }: Stage): boolean {
    const agent = kind === 'rework' ? this.builder(run) : null;
    return agent !== null && memberUsesStudio(this.store.db, scope, this.store.agent(agent.agentId)) && studioWait(this.store.db, scope.projectId) !== null;
  }

  private wait(stage: Stage, later = 0): void {
    if (this.open.get(stage.scope.cardId) !== stage) return;
    stage.running = false;
    stage.later = later;
    this.watch();
  }

  private refused(stage: Stage, error: unknown): void {
    if (error instanceof Error && error.message.startsWith(DEVICE_FULL)) this.wait(stage);
    else if (endsReview(error) === null && ++stage.tries < TRIES) this.wait(stage, Date.now() + this.pauses.later);
    // What was found before still counts, even if this step has nothing to look at.
    else if (this.drop(stage) && looks(stage.kind)) this.goOn(stage, after(stage.kind));
  }

  private wanted(stage: Stage, { work, surface, lines, assigned, labels }: Parameters<AutomaticReview['wanted']>[0]): boolean {
    stage.mixed = work.mixed;
    if (stage.kind === 'test-review') return assigned || (lines !== null && !work.mixed);
    if (surface !== null && surface === this.reviews.latest(stage.scope, 'design')?.surface) return false;
    if (stage.follows) return true;
    const { action, reason } = designDecision({ mode: this.settings(stage.scope).mode, surface: surfaceSize(work.files, DEFAULT_SURFACE, DEFAULT_SURFACE_LIMITS), declined: false, assigned, labelled: saysDesign(labels) });
    return action === 'review' && (!work.mixed || reason === 'assigned' || reason === 'label');
  }

  private ended(stage: Stage, id: string | null): void {
    if (!looks(stage.kind) || !this.drop(stage) || id === 'stopped') return;
    const review = id === null ? undefined : this.reviews.latest(stage.scope, lookAt[stage.kind]);
    if (review?.problem === 'stopped' || review?.problem === 'changed') return;
    const found = review?.answer && (JSON.parse(review.answer) as ReviewAnswer).verdict === 'improve';
    this.goOn({ ...stage, points: found ? [...stage.points, review] : stage.points }, stage.follows ? [] : after(stage.kind));
  }

  /** Returns once the agent has the card. Until then nothing has changed. */
  private async correct(stage: Stage): Promise<void> {
    const { scope, run } = stage, { cardId, projectId, team } = scope, agent = this.builder(run);
    if (!agent) throw new Error(POINTS_GONE);
    const { revision, from, now } = await this.reviews.handover(scope, run);
    if (this.closed || this.open.get(cardId) !== stage || !this.allowed(stage)) throw new Error(POINTS_GONE);
    const reviews = stage.asked ? stage.points : this.wantedPoints(scope, stage.points);
    const mark = (rework: 'running' | 'done' | 'failed', runId: string) => {
      if (this.store.db.open) for (const { id } of reviews) this.store.db.prepare('UPDATE team_run_reviews SET rework = ?, rework_run = ? WHERE id = ?').run(rework, runId, id);
    };
    const points = reviews.map(({ answer, test }): ReworkPoints => {
      const { reason, points } = JSON.parse(answer!) as ReviewAnswer;
      return { about: test ? (JSON.parse(test) as ReviewedTest).cause : 'design', command: null, reason, points };
    });
    await new Promise<void>((begun, refuse) => {
      let own: string | null = null;
      this.launch({ workspaceId: team.workspaceId, projectId, cardId, expectedMemberId: team.expectedMemberId, expectedRevision: revision, ...agent },
        { points, runId: run, from, now, claimed: runId => { own = runId; mark('running', runId); begun(); } }).then(({ runId, state, reportConfirmed, startError }) => {
        if (own !== runId) { this.drop(stage); refuse(Error(startError ?? POINTS_GONE)); return; }
        begun();
        if (!this.store.db.open) return;
        mark(state === 'succeeded' ? 'done' : 'failed', runId);
        this.remember(runId, agent);
        const follows = reviews.find(review => review.kind === 'design');
        if (this.drop(stage) && follows && state === 'succeeded' && reportConfirmed) this.goOn({ scope, run: runId, points: [], follows }, ['review']);
      }, reason => {
        if (own) { mark('failed', own); this.drop(stage); }
        refuse(reason);
      });
    });
  }
}

const after = (kind: Stage['kind']) => inOrder.slice(inOrder.indexOf(kind) + 1);
/** The run whose folder holds the work now. */
const lastRun = ({ rework, reworkRun, runId }: TeamRunReviewRow) => rework === 'failed' && reworkRun ? reworkRun : runId;
