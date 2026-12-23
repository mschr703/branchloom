import { MAX_SURFACE_FILES, MAX_SURFACE_LINES, type CardDesignCheck, type DesignCheckAnswer, type DesignCheckRequest, type DesignCheckSettings, type DesignCheckSettingsView } from '../shared/design-check';
import { checkedSurfaceRules, DEFAULT_SURFACE, DEFAULT_SURFACE_LIMITS, designDecision, surfaceSize, type DesignMode } from '../shared/design-surface';
import type { DesignReviewMark, ReviewerLevel } from '../shared/design-review';
import { deviceManagerEfforts } from '../shared/device-manager';
import { boardReviewProfiles, chooseBoardReviewer } from './board-review-service';
import { canReviewDesign } from './design-review-cli';
import { DesignReviews, latestReview, reviewMarks } from './design-reviews';
import { finishedWork } from './finished-work';
import type { StudioStore } from './store';
import { surfaceState } from './surface-state';

const MAX_NAMED_FILES = 8;
const modes: readonly DesignMode[] = ['off', 'suggest', 'larger', 'any'];
const designLabel = /^(?:design|gestaltung|oberfläche|ui|ux|ui\/ux|interface|дизайн|设计|界面)$/iu;

function checkedSettings(value: DesignCheckSettings): DesignCheckSettings {
  const { mode, limits } = value ?? {};
  const whole = (number: unknown, most: number) => Number.isInteger(number) && (number as number) >= 1 && (number as number) <= most;
  if ((mode !== null && !modes.includes(mode)) || !whole(limits?.files, MAX_SURFACE_FILES) || !whole(limits?.lines, MAX_SURFACE_LINES))
    throw new Error(`Designprüfung: Zwischen 1 und ${MAX_SURFACE_FILES} Dateien und zwischen 1 und ${MAX_SURFACE_LINES} Zeilen angeben.`);
  return { mode, rules: checkedSurfaceRules(value.rules), limits: { files: limits.files, lines: limits.lines } };
}

export function designCheckSettings(store: StudioStore, projectId: string): DesignCheckSettingsView {
  store.project(projectId);
  const row = store.db.prepare('SELECT revision, settings_json FROM project_design_checks WHERE project_id = ?')
    .get(projectId) as { revision: number; settings_json: string } | undefined;
  const settings: DesignCheckSettings = row ? checkedSettings(JSON.parse(row.settings_json) as DesignCheckSettings)
    : { mode: null, rules: DEFAULT_SURFACE, limits: DEFAULT_SURFACE_LIMITS };
  const chosen = boardReviewProfiles(store, { projectId }).find(profile => profile.role === 'design')?.agent_id;
  const able = store.agents().filter(canReviewDesign);
  const agent = able.find(item => item.id === chosen);
  // A choice made for somebody else says nothing about this one.
  const level = agent && store.db.prepare('SELECT model, effort FROM design_reviewer_levels WHERE project_id = ? AND agent_id = ?').get(projectId, agent.id) as ReviewerLevel | undefined;
  return { projectId, revision: row?.revision ?? 0, settings, mode: settings.mode ?? (agent ? 'larger' : 'suggest'),
    reviewer: agent ? { id: agent.id, name: agent.name, kind: agent.kind, model: null, effort: null, ...level } : null,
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
  chooseBoardReviewer(store, { projectId }, 'design', choice?.agentId ?? null);
}

export class DesignChecks {
  constructor(private store: StudioStore, private reviews = new DesignReviews(store)) {}

  async handle<T extends DesignCheckRequest>(request: T): Promise<DesignCheckAnswer<T>>;
  async handle(request: DesignCheckRequest): Promise<DesignCheckSettingsView | DesignReviewMark[] | CardDesignCheck> {
    const { projectId } = request;
    if (request.action === 'settings') return designCheckSettings(this.store, projectId);
    if (request.action === 'save') return this.save(request);
    if (request.action === 'reviews') return reviewMarks(this.store.db, this.store.project(projectId).id);
    if (this.store.card(request.cardId).projectId !== projectId) throw new Error('Diese Karte gehört zu einem anderen Projekt.');
    if (request.action === 'decline') {
      if (request.declined) this.store.db.prepare('INSERT OR IGNORE INTO card_design_choices (card_id, declined_at) VALUES (?, ?)').run(request.cardId, new Date().toISOString());
      else this.store.db.prepare('DELETE FROM card_design_choices WHERE card_id = ?').run(request.cardId);
    } else if (request.action === 'review') await this.review(request);
    else if (request.action === 'stop') this.reviews.stop(request.cardId);
    else if (request.action !== 'card') throw new Error('Diese Anfrage zur Designprüfung ist unbekannt.');
    return this.card(request.cardId);
  }

  private async review({ projectId, cardId, language, agentId }: Extract<DesignCheckRequest, { action: 'review' }>): Promise<void> {
    if (agentId !== undefined && designCheckSettings(this.store, projectId).reviewer?.id !== agentId)
      this.store.db.transaction(() => saveReviewer(this.store, projectId, { agentId, model: null, effort: null })).immediate();
    const { reviewer, settings } = designCheckSettings(this.store, projectId);
    if (!reviewer) throw new Error('Wähle in den Projekteinstellungen, wer das Design prüft.');
    await this.reviews.start({ projectId, cardId, reviewer, rules: settings.rules, language });
  }

  private save({ projectId, revision, settings: input, reviewer }: Extract<DesignCheckRequest, { action: 'save' }>): DesignCheckSettingsView {
    const settings = JSON.stringify(checkedSettings(input));
    return this.store.db.transaction(() => {
      if (designCheckSettings(this.store, projectId).revision !== revision) throw new Error('Die Einstellung zur Designprüfung wurde inzwischen geändert. Bitte neu laden.');
      this.store.db.prepare(`INSERT INTO project_design_checks (project_id, revision, settings_json) VALUES (?, ?, ?)
        ON CONFLICT(project_id) DO UPDATE SET revision = excluded.revision, settings_json = excluded.settings_json`).run(projectId, revision + 1, settings);
      if (reviewer !== undefined) saveReviewer(this.store, projectId, reviewer);
      return designCheckSettings(this.store, projectId);
    }).immediate();
  }

  private async card(cardId: string): Promise<CardDesignCheck> {
    const work = await finishedWork(this.store, cardId);
    const rules = designCheckSettings(this.store, this.store.card(cardId).projectId).settings.rules;
    const state = 'missing' in work || !latestReview(this.store.db, cardId) ? null : await surfaceState(work, rules);
    // Read after the wait, so a choice made in the meantime counts.
    const card = this.store.card(cardId);
    const { settings, mode, reviewer, reviewers } = designCheckSettings(this.store, card.projectId);
    const declined = Boolean(this.store.db.prepare('SELECT 1 FROM card_design_choices WHERE card_id = ?').get(cardId));
    const assigned = Boolean(this.store.db.prepare("SELECT 1 FROM board_reviews WHERE card_id = ? AND role = 'design'").get(cardId));
    const labelled = card.labels.some(label => designLabel.test(label.normalize('NFKC').trim()));
    const missing = 'missing' in work ? work.missing : null;
    const surface = 'missing' in work ? null : surfaceSize(work.files, settings.rules, settings.limits);
    return { cardId, projectId: card.projectId, missing, declined, decision: designDecision({ mode, surface, declined, assigned, labelled }),
      surface: surface && { ...surface, paths: surface.paths.slice(0, MAX_NAMED_FILES) },
      mixed: 'missing' in work ? false : work.mixed, earlier: 'missing' in work ? false : work.earlier, fingerprint: 'missing' in work ? null : work.fingerprint,
      review: latestReview(this.store.db, cardId, state), reviewer, reviewers };
  }
}
