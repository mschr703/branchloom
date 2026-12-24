import { DEFAULT_REVIEW_RULES, MAX_REVIEWS_PER_DAY, MAX_SURFACE_FILES, MAX_SURFACE_LINES, type CardDesignCheck, type DesignCheckAnswer, type DesignCheckRequest, type DesignCheckSettings, type DesignCheckSettingsView } from '../shared/design-check';
import { checkedSurfaceRules, DEFAULT_SURFACE, DEFAULT_SURFACE_LIMITS, designDecision, surfaceSize, type DesignMode } from '../shared/design-surface';
import type { DesignReviewMark, ReviewerLevel, ReviewKind } from '../shared/design-review';
import { shownReview } from '../shared/team-card-check';
import type { Card } from '../shared/types';
import { deviceManagerEfforts } from '../shared/device-manager';
import { boardReviewProfiles, chooseBoardReviewer } from './board-review-service';
import { COMMAND_CHANGED, latestTest, testApproval, type CardTests } from './card-tests';
import { previewApproval } from './page-pictures';
import type { DesignAutomation } from './design-automation';
import { canReviewDesign } from './design-review-cli';
import { plainImages, reviewImages } from './design-review-material';
import { DesignReviews, latestReview, nobodyReviews, reviewRoles } from './design-reviews';
import { finishedWork, type FinishedWork } from './finished-work';
import { reviewMarks } from './review-marks';
import { memberCardReviews } from './team-card-reviews';
import type { StudioStore } from './store';
import { surfaceState } from './surface-state';

const MAX_NAMED_FILES = 8;
const modes: readonly DesignMode[] = ['off', 'suggest', 'larger', 'any'];
const testReviews: readonly DesignCheckSettings['testReview'][] = ['any', 'failed', 'off'];
const designLabel = /^(?:design|gestaltung|oberfläche|ui|ux|ui\/ux|interface|дизайн|设计|界面)$/iu;
/** Labels that say the same as a planned design reviewer. */
export const saysDesign = (labels: readonly string[]) => labels.some(label => designLabel.test(label.normalize('NFKC').trim()));

const PREVIEW_CHANGED = 'Die Vorschau wurde inzwischen geändert. Sieh sie dir noch einmal an.';
function checkedSettings(value: DesignCheckSettings): DesignCheckSettings {
  const { mode, limits, rework, perDay, pages, tests, testReview } = value ?? {};
  const whole = (number: unknown, most: number) => Number.isInteger(number) && (number as number) >= 1 && (number as number) <= most;
  if ((mode !== null && !modes.includes(mode)) || !whole(limits?.files, MAX_SURFACE_FILES) || !whole(limits?.lines, MAX_SURFACE_LINES))
    throw new Error(`Designprüfung: Zwischen 1 und ${MAX_SURFACE_FILES} Dateien und zwischen 1 und ${MAX_SURFACE_LINES} Zeilen angeben.`);
  if (!['once', 'ask'].includes(rework) || !whole(perDay, MAX_REVIEWS_PER_DAY)) throw new Error(`Designprüfung: Zwischen 1 und ${MAX_REVIEWS_PER_DAY} Prüfungen am Tag angeben.`);
  if (pages !== null && !/^[0-9a-f]{64}$/.test(pages)) throw new Error(PREVIEW_CHANGED);
  if (tests !== null && tests !== 'off' && !/^[0-9a-f]{64}$/.test(tests)) throw new Error(COMMAND_CHANGED);
  if (!testReviews.includes(testReview)) throw new Error('Wähle, wann die Tests geprüft werden.');
  return { mode, rules: checkedSurfaceRules(value.rules), limits: { files: limits.files, lines: limits.lines }, rework, perDay, pages, tests, testReview };
}

export function designCheckSettings(store: StudioStore, projectId: string): DesignCheckSettingsView {
  store.project(projectId);
  const row = store.db.prepare('SELECT revision, settings_json FROM project_design_checks WHERE project_id = ?')
    .get(projectId) as { revision: number; settings_json: string } | undefined;
  const settings: DesignCheckSettings = row ? checkedSettings({ ...DEFAULT_REVIEW_RULES, ...JSON.parse(row.settings_json) as DesignCheckSettings })
    : { mode: null, rules: DEFAULT_SURFACE, limits: DEFAULT_SURFACE_LIMITS, ...DEFAULT_REVIEW_RULES };
  const chosen = boardReviewProfiles(store, { projectId }), able = store.agents().filter(canReviewDesign);
  const by = (kind: ReviewKind) => able.find(item => item.id === chosen.find(profile => profile.role === reviewRoles[kind])?.agent_id);
  const agent = by('design'), tester = by('test');
  // A choice made for somebody else says nothing about this one.
  const level = agent && store.db.prepare('SELECT model, effort FROM design_reviewer_levels WHERE project_id = ? AND agent_id = ?').get(projectId, agent.id) as ReviewerLevel | undefined;
  const reviewer = agent ? { id: agent.id, name: agent.name, kind: agent.kind, model: null, effort: null, ...level } : null;
  return { projectId, revision: row?.revision ?? 0, settings, mode: settings.mode ?? (agent ? 'larger' : 'suggest'), pages: previewApproval(store, projectId, settings.pages), tests: testApproval(store, projectId, settings.tests),
    reviewer, ownTestReviewer: Boolean(tester), testReviewer: tester && tester.id !== reviewer?.id ? { id: tester.id, name: tester.name, kind: tester.kind, model: null, effort: null } : reviewer,
    reviewers: able.map(({ id, name, kind, model }) => ({ id, name, kind, model })) };
}

function saveReviewer(store: StudioStore, projectId: string, choice: { agentId: string } & ReviewerLevel | null): void {
  if (choice) {
    const { agentId, model, effort } = choice;
    const agent = store.agents().find(item => item.id === agentId);
    if (!agent || !canReviewDesign(agent)) throw new Error('Dieser Agent lässt sich nicht auf reines Lesen begrenzen.');
    if ((model !== null && !canReviewDesign({ ...agent, model })) || (effort !== null && !deviceManagerEfforts.includes(effort)))
      throw new Error('Modell oder Denkstufe passt nicht zu diesem Prüfer.');
    store.db.prepare('INSERT OR REPLACE INTO design_reviewer_levels (project_id, agent_id, model, effort) VALUES (?, ?, ?, ?)').run(projectId, agentId, model, effort);
  }
  chooseBoardReviewer(store, { projectId }, reviewRoles.design, choice?.agentId ?? null);
}

function saveTestReviewer(store: StudioStore, projectId: string, agentId: string | null): void {
  if (agentId !== null && !store.agents().some(agent => agent.id === agentId && canReviewDesign(agent))) throw new Error('Dieser Agent lässt sich nicht auf reines Lesen begrenzen.');
  chooseBoardReviewer(store, { projectId }, reviewRoles.test, agentId);
}

/** What a person already said about reviewing this card. */
export function cardDesignCase(store: StudioStore, card: Card): { declined: boolean; assigned: boolean; labelled: boolean } {
  return { declined: Boolean(store.db.prepare('SELECT 1 FROM card_design_choices WHERE card_id = ?').get(card.id)),
    assigned: Boolean(store.db.prepare("SELECT 1 FROM board_reviews WHERE card_id = ? AND role = 'design'").get(card.id)),
    labelled: saysDesign(card.labels) };
}

export function designDecisionFor(store: StudioStore, card: Card, work: FinishedWork | null) {
  const { settings, mode } = designCheckSettings(store, card.projectId);
  const surface = work && surfaceSize(work.files, settings.rules, settings.limits), stated = cardDesignCase(store, card);
  return { surface, declined: stated.declined, decision: designDecision({ mode, surface, ...stated }) };
}

export class DesignChecks {
  constructor(private store: StudioStore, private reviews = new DesignReviews(store), private automation?: DesignAutomation, private tests?: CardTests) {}

  async handle<T extends DesignCheckRequest>(request: T): Promise<DesignCheckAnswer<T>>;
  async handle(request: DesignCheckRequest): Promise<DesignCheckSettingsView | DesignReviewMark[] | CardDesignCheck> {
    const { projectId } = request;
    if (request.action === 'settings') return designCheckSettings(this.store, projectId);
    if (request.action === 'save') return this.save(request);
    if (request.action === 'reviews') return this.marks(this.store.project(projectId).id);
    if (this.store.card(request.cardId).projectId !== projectId) throw new Error('Diese Karte gehört zu einem anderen Projekt.');
    if (request.action === 'decline') {
      if (request.declined) this.store.db.prepare('INSERT OR IGNORE INTO card_design_choices (card_id, declined_at) VALUES (?, ?)').run(request.cardId, new Date().toISOString());
      else this.store.db.prepare('DELETE FROM card_design_choices WHERE card_id = ?').run(request.cardId);
    } else if (request.action === 'review') await this.review(request);
    else if (request.action === 'stop') this.reviews.stop(request.cardId);
    else if (request.action === 'rework') this.automation?.rework(request.cardId);
    else if (request.action === 'test') await this.tests?.start({ projectId, cardId: request.cardId, fingerprint: request.fingerprint });
    else if (request.action === 'stop-test') this.tests?.stop(request.cardId);
    else if (request.action !== 'card') throw new Error('Diese Anfrage zur Designprüfung ist unbekannt.');
    return this.card(request.cardId);
  }

  /** A failed test also stands on the board when nobody has read it, or not again after the corrections. */
  private marks(projectId: string): DesignReviewMark[] {
    const marks = reviewMarks(this.store.db, projectId).map((mark): DesignReviewMark => this.reviews.pageCall(mark.cardId) === 'running' ? { ...mark, pages: true } : mark);
    const tested = this.store.db.prepare('SELECT id FROM cards WHERE project_id = ? AND completed_at IS NULL AND id IN (SELECT card_id FROM card_test_runs)').pluck().all(projectId) as string[];
    for (const cardId of tested) if (this.automation?.testFailed(cardId)) {
      const read = marks.find(mark => mark.cardId === cardId && mark.kind === 'test');
      if (read) read.testFailed = true;
      else marks.push({ cardId, kind: 'test', state: 'failed', verdict: null, points: 0, testFailed: true });
    }
    return marks;
  }

  private async review({ projectId, cardId, kind = 'design', language, agentId }: Extract<DesignCheckRequest, { action: 'review' }>): Promise<void> {
    if (kind === 'test') {
      if (agentId !== undefined && designCheckSettings(this.store, projectId).testReviewer?.id !== agentId) saveTestReviewer(this.store, projectId, agentId);
      const { testReviewer: reviewer, settings } = designCheckSettings(this.store, projectId);
      if (!reviewer) throw nobodyReviews(kind);
      await this.reviews.start({ projectId, cardId, kind, reviewer, rules: settings.rules, language });
      return;
    }
    if (agentId !== undefined && designCheckSettings(this.store, projectId).reviewer?.id !== agentId)
      this.store.db.transaction(() => saveReviewer(this.store, projectId, { agentId, model: null, effort: null })).immediate();
    const { reviewer, settings } = designCheckSettings(this.store, projectId);
    if (!reviewer) throw nobodyReviews(kind);
    await this.reviews.start({ projectId, cardId, reviewer, rules: settings.rules, pages: settings.pages, language });
  }

  private save({ projectId, revision, settings: input, reviewer, testReviewer }: Extract<DesignCheckRequest, { action: 'save' }>): DesignCheckSettingsView {
    const checked = checkedSettings(input);
    return this.store.db.transaction(() => {
      const saved = designCheckSettings(this.store, projectId);
      if (saved.revision !== revision) throw new Error('Die Einstellung zur Designprüfung wurde inzwischen geändert. Bitte neu laden.');
      // Only the preview somebody has just seen can be approved.
      if (checked.pages && checked.pages !== saved.settings.pages && checked.pages !== saved.pages.preview?.fingerprint) throw new Error(PREVIEW_CHANGED);
      if (checked.tests && checked.tests !== 'off' && checked.tests !== saved.settings.tests && checked.tests !== saved.tests.command?.fingerprint) throw new Error(COMMAND_CHANGED);
      this.store.db.prepare(`INSERT INTO project_design_checks (project_id, revision, settings_json) VALUES (?, ?, ?)
        ON CONFLICT(project_id) DO UPDATE SET revision = excluded.revision, settings_json = excluded.settings_json`).run(projectId, revision + 1, JSON.stringify(checked));
      if (reviewer !== undefined) saveReviewer(this.store, projectId, reviewer);
      if (testReviewer !== undefined) saveTestReviewer(this.store, projectId, testReviewer);
      return designCheckSettings(this.store, projectId);
    }).immediate();
  }

  private async card(cardId: string): Promise<CardDesignCheck> {
    const found = await finishedWork(this.store, cardId), work = 'missing' in found ? null : found;
    const rules = designCheckSettings(this.store, this.store.card(cardId).projectId).settings.rules;
    const state = !work || !latestReview(this.store.db, cardId, 'design') ? null : await surfaceState(work, rules);
    // Read after the wait, so a choice made in the meantime counts.
    const card = this.store.card(cardId), { projectId } = card, { automation } = this;
    const { reviewer, testReviewer, reviewers, tests } = designCheckSettings(this.store, projectId);
    const { surface, declined, decision } = designDecisionFor(this.store, card, work);
    const review = latestReview(this.store.db, cardId, 'design', state), testReview = latestReview(this.store.db, cardId, 'test', work?.fingerprint);
    const usedUp = reviewer && work && !review && decision.action === 'review' && automation?.usedUp(projectId);
    return { cardId, projectId, missing: 'missing' in found ? found.missing : null, declined, decision,
      surface: surface && { ...surface, paths: surface.paths.slice(0, MAX_NAMED_FILES) },
      mixed: work?.mixed ?? false, earlier: work?.earlier ?? false, fingerprint: work?.fingerprint ?? null, review, testReview, team: memberCardReviews(this.store.db, cardId).map(shownReview), reviewer, testReviewer, reviewers,
      test: latestTest(this.store.db, cardId, work?.fingerprint), testable: work && tests.command,
      pages: this.reviews.pageCall(cardId), images: work ? plainImages(reviewImages(this.store, cardId)) : [], next: automation?.next(cardId) ?? (usedUp ? 'limit' : null), correctable: automation?.correctable(cardId, [testReview, review]).map(item => item.kind) ?? [] };
  }
}
