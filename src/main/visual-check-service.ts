import { createHash, randomUUID } from 'node:crypto';
import { visualCheckErrors } from '../shared/card-checks';
import type { StartVisualCheck, VisualCheckPreview, VisualCheckResult, VisualCheckSource } from '../shared/card-checks';
import type { AgentPreset } from '../shared/types';
import type { StudioStore } from './store';
import { projectPauseRequested } from './project-pause';
import { assertSafeModelContext } from './sensitive-content';
import { isVisualReviewer, runVisualReview } from './visual-review-cli';

const limit = 3;
const day = 86_400_000;
const stale = 'Die Aufnahme, die Karte oder das Profil hat sich geändert. Öffne die Prüfung erneut.';
type Capture = {
  projectId: string; png: Buffer; revision: number | null; currentRevision: number;
  width: number; height: number; endedAt: string; superseded: number;
};
type Active = VisualCheckSource & { projectId: string; reviewerId: string; controller: AbortController };

function approval(key: string, reportId: string, agent: AgentPreset) {
  return createHash('sha256').update(JSON.stringify([key, reportId, agent])).digest('hex');
}

/** Local-only metadata. Removing a card drops its advice, but does not refund attempts. */
export class VisualCheckService {
  private active?: Active;

  constructor(private readonly store: StudioStore, private readonly run = runVisualReview,
    private readonly now: () => number = Date.now) {
    store.db.exec(`CREATE TABLE IF NOT EXISTS visual_check_attempts (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      started_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS visual_check_budget ON visual_check_attempts(project_id, started_at);
    CREATE TABLE IF NOT EXISTS visual_check_reservations (
      source_key TEXT PRIMARY KEY, attempt_id TEXT NOT NULL REFERENCES visual_check_attempts(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS visual_check_results (
      source_key TEXT PRIMARY KEY, report_id TEXT NOT NULL REFERENCES card_qa_reports(id) ON DELETE CASCADE,
      card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
      reviewer_id TEXT NOT NULL, reviewer_name TEXT NOT NULL, model TEXT,
      observation TEXT NOT NULL, question TEXT, finished_at TEXT NOT NULL
    );`);
  }

  private capture({ cardId, reportId }: VisualCheckSource) {
    if (!cardId || !reportId || typeof cardId !== 'string' || typeof reportId !== 'string') throw new Error(stale);
    const row = this.store.db.prepare(`SELECT r.project_id projectId, r.screenshot_png png,
      r.content_revision revision, c.content_revision currentRevision,
      r.viewport_width width, r.viewport_height height, r.ended_at endedAt,
      EXISTS(SELECT 1 FROM card_qa_reports newer WHERE newer.card_id = r.card_id AND newer.rowid > r.rowid
        AND newer.requested_url = r.requested_url AND newer.viewport_width = r.viewport_width
        AND newer.viewport_height = r.viewport_height) superseded
      FROM card_qa_reports r JOIN cards c ON c.id = r.card_id AND c.project_id = r.project_id
      WHERE r.id = ? AND r.card_id = ? AND c.archived_at IS NULL`).get(reportId, cardId) as Capture | undefined;
    if (!row || !Buffer.isBuffer(row.png) || !row.png.length || row.png.length > 1_000_000)
      throw new Error('Die gespeicherte QA-Aufnahme ist nicht mehr verfügbar.');
    // Same pixels at the same viewport and card revision need only one opinion, even after recapture.
    const key = createHash('sha256').update(JSON.stringify([row.projectId, cardId, row.revision, row.width, row.height]))
      .update(row.png).digest('hex');
    const obsolete = row.revision === null || row.revision !== row.currentRevision || Boolean(row.superseded);
    return { row, key, obsolete };
  }

  private attempts(projectId: string) {
    const row = this.store.db.prepare('SELECT COUNT(*) n FROM visual_check_attempts WHERE project_id = ? AND started_at > ?')
      .get(projectId, this.now() - day) as { n: number };
    return row.n;
  }

  private result(key: string) {
    return this.store.db.prepare(`SELECT reviewer_id reviewerId, reviewer_name reviewerName, model,
      observation, question, finished_at finishedAt FROM visual_check_results WHERE source_key = ?`)
      .get(key) as VisualCheckResult | undefined;
  }

  preview({ cardId, reportId }: VisualCheckSource): VisualCheckPreview {
    const { row, key, obsolete } = this.capture({ cardId, reportId });
    const authors = this.store.db.prepare(`SELECT DISTINCT s.agent_id id FROM session_run_qa l
      JOIN sessions s ON s.id = l.session_id WHERE l.report_id = ? AND s.card_id = ? AND s.project_id = ? LIMIT 2`)
      .all(reportId, cardId, row.projectId) as { id: string }[];
    return { cardId, reportId, image: 'data:image/png;base64,' + row.png.toString('base64'),
      width: row.width, height: row.height, endedAt: row.endedAt, stale: obsolete,
      paused: projectPauseRequested(this.store, row.projectId), attempts: this.attempts(row.projectId), limit,
      reviewers: this.store.agents().filter(isVisualReviewer).map(agent => ({
        id: agent.id, name: agent.name, model: agent.model, approval: approval(key, reportId, agent),
      })),
      linkedAgentId: authors.length === 1 ? authors[0]!.id : null,
      result: this.result(key) ?? null };
  }

  private authorized(input: StartVisualCheck) {
    const { row, key, obsolete } = this.capture(input);
    if (input.confirmed !== true || obsolete || projectPauseRequested(this.store, row.projectId)) throw new Error(stale);
    const agent = this.store.agents().find(item => item.id === input.reviewerId);
    if (!agent || !isVisualReviewer(agent) || approval(key, input.reportId, agent) !== input.approval)
      throw new Error(stale);
    return { row, key, agent };
  }

  async start(request: StartVisualCheck): Promise<VisualCheckPreview> {
    const input = { ...request };
    if (this.active) throw new Error('Eine Bildprüfung läuft bereits. Warte auf das Ergebnis oder stoppe sie.');
    const { row, key, agent } = this.authorized(input);
    const attempt = randomUUID();
    const reserved = this.store.db.transaction(() => {
      if (this.result(key)) return false;
      const now = this.now();
      this.store.db.prepare('DELETE FROM visual_check_reservations WHERE expires_at <= ?').run(now);
      if (this.store.db.prepare('SELECT 1 FROM visual_check_reservations WHERE source_key = ?').get(key))
        throw new Error('Diese Aufnahme wird bereits geprüft.');
      this.store.db.prepare('DELETE FROM visual_check_attempts WHERE started_at <= ?').run(now - day);
      if (this.attempts(row.projectId) >= limit) throw new Error('Das Projektlimit für die letzten 24 Stunden ist erreicht.');
      this.store.db.prepare('INSERT INTO visual_check_attempts VALUES (?, ?, ?)').run(attempt, row.projectId, now);
      // The CLI stops within 90 s plus a short grace period. A crash must not lock this image forever.
      this.store.db.prepare('INSERT INTO visual_check_reservations VALUES (?, ?, ?)').run(key, attempt, now + 120_000);
      return true;
    }).immediate();
    if (!reserved) return this.preview(input);
    const controller = new AbortController();
    this.active = { controller, projectId: row.projectId, reviewerId: agent.id, cardId: input.cardId, reportId: input.reportId };
    try {
      const answer = await this.run({ agent, png: row.png, width: row.width, height: row.height, signal: controller.signal });
      if (controller.signal.aborted) throw new Error('Prüfung gestoppt.');
      this.authorized(input);
      if (!this.store.db.prepare('SELECT 1 FROM visual_check_reservations WHERE source_key = ? AND attempt_id = ?')
        .get(key, attempt)) throw new Error(stale);
      if (typeof answer.observation !== 'string' || !answer.observation.trim() || answer.observation.length > 500 ||
          (answer.question !== null && (typeof answer.question !== 'string' || answer.question.length > 240)))
        throw new Error('Ungültige Rückmeldung.');
      assertSafeModelContext([{ field: 'Beobachtung', text: answer.observation }, { field: 'Frage', text: answer.question ?? '' }]);
      this.store.db.prepare(`INSERT INTO visual_check_results
        (source_key, report_id, card_id, reviewer_id, reviewer_name, model, observation, question, finished_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(key, input.reportId, input.cardId, agent.id, agent.name,
        agent.model, answer.observation, answer.question, new Date(this.now()).toISOString());
      return this.preview(input);
    } catch (reason) {
      // Neither CLI stderr nor an unvalidated model response should reach the renderer.
      if (reason instanceof Error) {
        const known = Object.values(visualCheckErrors).find(text => reason.message === text);
        if (known) throw new Error(known);
      }
      if (controller.signal.aborted) throw new Error('Prüfung gestoppt.');
      if (reason instanceof Error && reason.message === stale) throw new Error(stale);
      throw new Error('Kein verwertbares Designurteil. Prüfe Codex-Anmeldung, Bildunterstützung und Profil.');
    } finally {
      this.active = undefined;
      if (this.store.db.open) this.store.db.prepare('DELETE FROM visual_check_reservations WHERE attempt_id = ?').run(attempt);
    }
  }

  stop({ cardId, reportId }: VisualCheckSource) {
    const active = this.active;
    if (active && active.cardId === cardId && active.reportId === reportId) active.controller.abort();
  }

  cancelReviewer(id: string) {
    if (this.active?.reviewerId === id) this.active.controller.abort();
  }

  cancelProject(projectId: string) {
    if (this.active?.projectId === projectId) this.active.controller.abort();
  }

  dispose() { this.active?.controller.abort(); }
}
