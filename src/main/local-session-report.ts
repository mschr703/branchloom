import type { Session } from '../shared/types';
import { HANDOFF_LIMIT } from '../shared/run-handoff';
import type { SessionRunEvidence } from '../shared/session-evidence';
import type { StudioStore } from './store';
import { sessionRunEvidence } from './session-evidence';
import { redactSensitiveText } from './sensitive-content';
import { suspiciousTeamPlanText } from './team-plan-snapshot';

const limit = 8_000;
const clean = (text: string) => text.replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, '')
  .replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, '')
  .replace(/^[ \t]*\[(?:JARVIS_STEP_DONE|BRANCHLOOM_REVIEW_PASS)\][ \t]*$/gm, '').trim();
const clip = (text: string) => text.length > limit ? text.slice(0, limit - 1).replace(/[\ud800-\udbff]$/, '') + '…' : text;

/** Screen decoded values before truncation, including strings inside a structured reply. */
export function safeReportText(value: unknown): string | undefined {
  if (typeof value !== 'string' || /\x1b\]|\x9d/.test(value)) return;
  const text = clean(value);
  if (!text || /-----BEGIN [^\n]*PRIVATE KEY-----|<\/?(?:think|thinking|reasoning|analysis|tool_call)\b|<\|(?:channel|analysis)\|>/i.test(text)
    || /^[ \t]*(?:\{|\[\s*(?:[{["\]]|-?\d|true\b|false\b|null\b)|`{3}json\b|(?:reasoning|analysis|thinking)\s*:)/im.test(text)
    || /"(?:type|role|reasoning|analysis|tool_calls?|raw_log|stdout|stderr)"\s*:/i.test(text)) return;
  const safe = redactSensitiveText(text).text;
  return suspiciousTeamPlanText(safe) ? undefined : safe;
}

/** Keep the same answer fields displayed in the local feed. Never persist an arbitrary JSON envelope. */
export function projectReport(message: string | null | undefined): string | undefined {
  if (!message || message.length > 64_000 || /\x1b\]|\x9d/.test(message)) return;
  const text = clean(message);
  const body = text.replace(/^`{3}(?:json)?\s*\n([\s\S]+)\n`{3}$/i, '$1').trim();
  if (!body.startsWith('{')) {
    const plain = safeReportText(text);
    return plain && clip(plain);
  }
  let data: unknown;
  try { data = JSON.parse(body); } catch { return; }
  if (!data || typeof data !== 'object' || Array.isArray(data)
    || ['type', 'role', 'kind', 'event', 'jsonrpc'].some(key => Object.hasOwn(data, key))) return;
  const fields = data as Record<string, unknown>;
  const summary = safeReportText([fields.summary, fields.result, fields.answer, fields.report, fields.message]
    .find(value => typeof value === 'string' && value.trim()));
  const section = (value: unknown) => {
    if (!Array.isArray(value)) return safeReportText(value);
    const rows = value.map(safeReportText).filter(Boolean);
    return rows.length ? rows : undefined;
  };
  const json = JSON.stringify({ summary, changes: section(fields.changes), tests: section(fields.tests),
    blockers: section(fields.blockers ?? fields.blocker) });
  if (json === '{}') return;
  // Keep the summary instead of cutting through a JSON string or escape.
  return json.length <= limit ? json : summary && clip(summary);
}

const completedLaunch = `FROM sessions s JOIN session_run_evidence e ON e.session_id = s.id
  WHERE s.id = ? AND s.project_id = ? AND s.card_id = ? AND s.state = 'exited' AND s.exit_code = 0
    AND s.ended_at IS NOT NULL AND e.mode = 'one-shot'
    AND (e.agent_kind = 'claude' OR e.agent_kind = 'codex' AND s.codex_ephemeral = 1)`;

// Codex writes its last message to a file of this process, Claude Code sends it as its closing event.
// Never infer a reply from PTY text, which also contains prompts, commands, diagnostics and partial tool output.
export function recordFinalReport(store: StudioStore, session: Session, message: string | null): void {
  if (session.state !== 'exited' || session.exitCode !== 0) return;
  const safe = projectReport(message);
  if (!safe) return;
  store.db.prepare(`INSERT OR IGNORE INTO session_local_reports(session_id, message)
    SELECT s.id, ? ${completedLaunch} AND s.agent_id = ? AND s.started_at = ? AND s.ended_at = ?`)
    .run(safe, session.id, session.projectId, session.cardId, session.agentId, session.startedAt, session.endedAt);
}

// Only the project-scoped local renderer gets the report. Reviews, exports and
// team traffic continue using the regular, metadata-only evidence projection.
export function localRunEvidence(store: StudioStore, input: { projectId: string; sessionId: string; overviewCardId?: string },
  currentMessage?: (sessionId: string) => string | null): SessionRunEvidence {
  const evidence = sessionRunEvidence(store, input);
  const saved = store.db.prepare(`SELECT message FROM session_local_reports WHERE session_id IN
    (SELECT s.id ${completedLaunch})`).get(evidence.sessionId, evidence.projectId, evidence.cardId) as { message: string } | undefined;
  const finalMessage = projectReport(saved?.message);
  const activity = store.db.prepare(`SELECT kind, observed_at AS at, result, file_count AS fileCount
    FROM codex_observed_events WHERE session_id = ? ORDER BY id DESC LIMIT 4`)
    .all(evidence.sessionId) as NonNullable<SessionRunEvidence['recentEvents']>;
  // Opt in for one local card only. Do not retain the progress message as a
  // report, or add it to the ordinary evidence used in reviews and exports.
  let progressMessage: string | undefined, handoffOpen: string | undefined;
  let fileCheckIssue: SessionRunEvidence['fileCheckIssue'];
  if (input.overviewCardId === evidence.cardId && evidence.launch?.mode === 'one-shot' && evidence.launch.agentKind === 'codex') {
    // Look up this exact session, even if a more recent run of the same card exists.
    const local = store.db.prepare(`SELECT s.state,
        s.state='exited' AND s.exit_code=0 AND s.ended_at IS NOT NULL AND s.worktree_path IS NOT NULL AS completed_copy,
        f.git_capture_state AS capture,
        CASE WHEN s.state='exited' AND s.exit_code=0 AND s.ended_at IS NOT NULL AND json_valid(h.notes_json)
          THEN json_extract(h.notes_json, '$.open') END AS open
      FROM sessions s LEFT JOIN run_handoffs h ON h.session_id=s.id
      LEFT JOIN session_finalizations f ON f.session_id=s.id
      WHERE s.id=? AND s.project_id=? AND s.card_id=? AND s.codex_ephemeral=1
        AND NOT EXISTS (SELECT 1 FROM team_projects t WHERE t.project_id=s.project_id)`)
      .get(evidence.sessionId, evidence.projectId, evidence.cardId) as {
        state: string; open: unknown; completed_copy: number; capture: string | null;
      } | undefined;
    if (local?.completed_copy && evidence.launch.git.scope === 'card-worktree') {
      const { head, dirty } = evidence.launch.git;
      if (!head || dirty === null) fileCheckIssue = 'start';
      // A missing result alone can mean that the asynchronous comparison is still running.
      else if (local.capture === 'failed' && !evidence.gitResult) fileCheckIssue = 'result';
    }
    if (local?.state === 'running' && currentMessage) {
      const message = currentMessage(evidence.sessionId);
      if (message && message.length <= limit) progressMessage = safeReportText(message);
    }
    if (typeof local?.open === 'string' && local.open.length <= HANDOFF_LIMIT) handoffOpen = safeReportText(local.open);
  }
  return { ...evidence, ...(finalMessage ? { finalMessage } : {}), ...(activity.length ? { recentEvents: activity } : {}),
    ...(progressMessage ? { progressMessage } : {}), ...(handoffOpen ? { handoffOpen } : {}),
    ...(fileCheckIssue ? { fileCheckIssue } : {}) };
}
