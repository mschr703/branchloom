import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import type { VisualCheckSource } from '../shared/card-checks';
import type { AgentPreset } from '../shared/types';
import type {
  CancelCardCheckDelivery, CardCheckDeliveryPreview, CardCheckDeliveryReceipt, SubmitCardCheckDelivery,
} from '../shared/card-check-delivery';
import { projectPauseRequested } from './project-pause';
import { checkedCoordinationText } from './team-coordination';
import type { StudioStore } from './store';
import type { VisualCheckService } from './visual-check-service';

const changed = 'Die Rückfrage oder der laufende Auftrag hat sich geändert. Bitte aktualisieren.';
const stamp = () => new Date().toISOString();
type Source = ReturnType<VisualCheckService['deliverySource']>;
type Target = Pick<CardCheckDeliveryPreview, 'sessionId' | 'agentName' | 'agentKind'> & { approval: string };
type Row = CardCheckDeliveryReceipt & { agentKind: AgentPreset['kind']; approval: string; reviewHash: string };
const columns = `id, session_id sessionId, report_id reportId, card_id cardId, agent_name agentName,
  agent_kind agentKind, state, created_at createdAt, updated_at updatedAt, approval, review_hash reviewHash`;

/** Grant a read channel only to the standard card CLI profiles. Custom programs keep their existing POST tool. */
export function supportsDesignDelivery(agent: AgentPreset): boolean {
  const command = agent.kind === 'antigravity' ? 'agy' : agent.kind;
  return agent.enabled === true && ['codex', 'claude', 'gemini', 'antigravity'].includes(agent.kind)
    && agent.command === command && agent.args.length === 0;
}

// Reduce obvious prompt and command injection. The transport is always advisory JSON,
// even for ordinary-looking prose. Text filtering alone cannot determine intent.
const unsafeWords = /\b(?:ignor\w*|instructions?|anweisungen?|systemprompt|prompt|execute|shell|powershell|cmd|bash|curl|npm|npx|git|sudo|token|password|passwort|secret|rm|del|delete|lösche\w*|run|ausführen)\b/iu;
function isQuestion(text: string | null | undefined): text is string {
  if (!text || text.length > 240 || text.normalize('NFKC') !== text || unsafeWords.test(text) ||
      !/^\p{L}[\p{L}\p{N} ,%–“”„»«‘’×()-]+\?$/u.test(text) || / -\S|--/.test(text)) return false;
  try { return checkedCoordinationText(text, 240) === text; } catch { return false; }
}

function receipt({ id, cardId, reportId, sessionId, agentName, state, createdAt, updatedAt }: Row): CardCheckDeliveryReceipt {
  return { id, cardId, reportId, sessionId, agentName, state, createdAt, updatedAt };
}

/** Only the local, session-authenticated question tool can consume a pending question.
 * No PTY writes, new processes, copied model text or automatic retry after a read. */
export class CardCheckDeliveryService {
  private readonly secret = randomBytes(32);

  constructor(private readonly store: StudioStore, private readonly checks: VisualCheckService,
    private readonly live: (sessionId: string) => boolean) {
    store.db.exec(`CREATE TABLE IF NOT EXISTS card_check_deliveries (
      id TEXT PRIMARY KEY, source_key TEXT NOT NULL REFERENCES visual_check_results(source_key) ON DELETE CASCADE,
      card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
      report_id TEXT NOT NULL REFERENCES card_qa_reports(id) ON DELETE CASCADE,
      session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
      agent_name TEXT NOT NULL, agent_kind TEXT NOT NULL, approval TEXT NOT NULL, review_hash TEXT NOT NULL,
      state TEXT NOT NULL CHECK(state IN ('pending','fetched','expired','cancelled')),
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE(session_id, source_key)
    );
    CREATE TRIGGER IF NOT EXISTS expire_card_check_delivery AFTER UPDATE OF state ON sessions
      WHEN NEW.state <> 'running'
      BEGIN
        UPDATE card_check_deliveries SET state = 'expired',
          updated_at = COALESCE(NEW.ended_at, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
          WHERE session_id = NEW.id AND state = 'pending';
      END;`);
  }

  private target({ cardId, reportId }: VisualCheckSource, source: Source): Target | null {
    if (source.obsolete || projectPauseRequested(this.store, source.projectId)) return null;
    const row = this.store.db.prepare(`SELECT s.id sessionId, s.agent_id agentId,
        e.agent_name agentName, e.agent_kind agentKind, e.mode, e.configured_model, v.report_id original
      FROM sessions s JOIN session_run_evidence e ON e.session_id = s.id
      JOIN session_usage_origins o ON o.session_id = s.id AND o.origin = 'direct'
      JOIN session_card_revisions r ON r.session_id = s.id AND r.card_id = s.card_id
      JOIN visual_check_results v ON v.card_id = s.card_id AND v.source_key = ?
      WHERE s.card_id = ? AND s.project_id = ? AND r.content_revision = ? AND s.state = 'running'
        AND s.id = (SELECT id FROM sessions WHERE card_id = s.card_id ORDER BY started_at DESC, rowid DESC LIMIT 1)
        AND NOT EXISTS(SELECT 1 FROM sessions other WHERE other.card_id = s.card_id AND other.state = 'running' AND other.id <> s.id)
        AND e.mode IN ('interactive','one-shot') AND e.prompt_delivery IN ('argv','pty-written') AND e.profile_argument_count = 0
        AND NOT EXISTS(SELECT 1 FROM session_finalizations WHERE session_id = s.id)
        AND NOT EXISTS(SELECT 1 FROM team_member_runs WHERE card_id = s.card_id AND state IN ('reserved','dispatching','running'))`)
      .get(source.key, cardId, source.projectId, source.revision) as {
        sessionId: string; agentId: string; agentName: string; agentKind: AgentPreset['kind']; original: string;
      } | undefined;
    if (!row || this.live(row.sessionId) !== true) return null;
    const agent = this.store.agent(row.agentId);
    if (!supportsDesignDelivery(agent) || row.agentKind !== agent.kind || row.agentName !== agent.name) return null;
    // Identical recaptures can share a review. Neither report may point at a different run, even of the same agent.
    const links = this.store.db.prepare(`SELECT session_id, report_id, linked_at FROM session_run_qa
      WHERE report_id IN (?, ?) ORDER BY report_id, session_id`).all(reportId, row.original) as { session_id: string }[];
    if (links.some(link => link.session_id !== row.sessionId)) return null;
    const approval = createHmac('sha256', this.secret)
      .update(JSON.stringify([cardId, reportId, source, row, agent, links])).digest('hex');
    return { sessionId: row.sessionId, agentName: row.agentName, agentKind: row.agentKind, approval };
  }

  private current(input: VisualCheckSource) {
    const source = this.checks.deliverySource(input);
    if (!source.result || !isQuestion(source.result.question)) return null;
    const reviewHash = createHash('sha256').update(JSON.stringify(source.result)).digest('hex');
    return { key: source.key, reviewHash, question: source.result.question, finishedAt: source.result.finishedAt,
      target: this.target(input, source) };
  }

  private settle(row: Row, state: Exclude<Row['state'], 'pending'>) {
    const updatedAt = stamp();
    const update = this.store.db.prepare(`UPDATE card_check_deliveries SET state = ?, updated_at = ?
      WHERE id = ? AND state = 'pending'`).run(state, updatedAt, row.id);
    if (update.changes !== 1) throw new Error(changed);
    return receipt({ ...row, state, updatedAt });
  }

  preview(input: VisualCheckSource): CardCheckDeliveryPreview | null {
    return this.store.db.transaction(() => {
      const current = this.current(input);
      if (!current) return null;
      const { key, question, finishedAt, target } = current;
      const { cardId, reportId } = input;
      const row = this.store.db.prepare(`SELECT ${columns} FROM card_check_deliveries
        WHERE source_key = ? AND card_id = ? AND (? IS NULL OR session_id = ?) ORDER BY rowid DESC LIMIT 1`)
        .get(key, cardId, target?.sessionId ?? null, target?.sessionId ?? null) as Row | undefined;
      if (!row) return target && { cardId, reportId, question, finishedAt, ...target, receipt: null };
      if (row.reviewHash !== current.reviewHash || row.reportId !== reportId) return null;
      const saved = row.state === 'pending' && row.approval !== target?.approval ? this.settle(row, 'expired') : receipt(row);
      return { cardId, reportId, question, finishedAt, sessionId: row.sessionId, agentName: row.agentName,
        agentKind: row.agentKind, approval: null, receipt: saved };
    }).immediate();
  }

  submit(input: SubmitCardCheckDelivery): CardCheckDeliveryReceipt {
    if (!input || input.confirmed !== true || !input.approval || !input.sessionId ||
        Object.keys(input).some(k => !['cardId', 'reportId', 'sessionId', 'approval', 'confirmed'].includes(k))) throw new Error(changed);
    return this.store.db.transaction(() => {
      const current = this.current(input);
      const target = current?.target;
      if (!current || !target || target.sessionId !== input.sessionId || target.approval !== input.approval) throw new Error(changed);
      const previous = this.store.db.prepare(`SELECT ${columns} FROM card_check_deliveries WHERE session_id = ? AND source_key = ?`)
        .get(input.sessionId, current.key) as Row | undefined;
      if (previous) {
        if (previous.approval !== input.approval) throw new Error(changed);
        return receipt(previous);
      }
      const id = randomUUID();
      const createdAt = stamp();
      this.store.db.prepare(`INSERT INTO card_check_deliveries
        (id, source_key, card_id, report_id, session_id, agent_name, agent_kind, approval, review_hash, state, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`)
        .run(id, current.key, input.cardId, input.reportId, target.sessionId, target.agentName, target.agentKind,
          target.approval, current.reviewHash, createdAt, createdAt);
      return { id, cardId: input.cardId, reportId: input.reportId, sessionId: target.sessionId,
        agentName: target.agentName, state: 'pending' as const, createdAt, updatedAt: createdAt };
    }).immediate();
  }

  cancel(input: CancelCardCheckDelivery): CardCheckDeliveryReceipt {
    return this.store.db.transaction(() => {
      const row = this.store.db.prepare(`SELECT ${columns} FROM card_check_deliveries
        WHERE id = ? AND card_id = ? AND report_id = ? AND session_id = ?`)
        .get(input.id, input.cardId, input.reportId, input.sessionId) as Row | undefined;
      if (!row) throw new Error(changed);
      return row.state === 'pending' ? this.settle(row, 'cancelled') : receipt(row);
    }).immediate();
  }

  /** Called only by the authenticated loopback GET. Mark the read before handing bytes to HTTP.
   * A lost response must not trigger a replay or be described as proof of model processing. */
  take(sessionId: string): string[] {
    return this.store.db.transaction(() => {
      const rows = this.store.db.prepare(`SELECT ${columns} FROM card_check_deliveries
        WHERE session_id = ? AND state = 'pending' ORDER BY rowid LIMIT 10`).all(sessionId) as Row[];
      const questions: string[] = [];
      for (const row of rows) {
        let current;
        try { current = this.current(row); } catch { current = null; }
        if (current?.target?.sessionId !== sessionId || current.target.approval !== row.approval) {
          this.settle(row, 'expired');
          continue;
        }
        this.settle(row, 'fetched');
        questions.push(current.question);
      }
      return questions;
    }).immediate();
  }
}
