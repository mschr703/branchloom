import type { GlobalInboxItem, GlobalInboxPage, GlobalInboxQuery } from '../shared/global-inbox';
import type { StudioStore } from './store';
import { designInvitationSources } from './design-invitations';
import { heldManagerCards, leftManagerCards } from './manager-action-store';
import { waitingCards, workflowLeaves } from './phase-rules';
import { openQueueHolds, returnedQueueRuns } from './queue-holds';
import { limitedQueues, limitedWorkflows } from './usage-limit-route';
import { finishedRuns } from './finished-runs';
import { workflowStepRows } from './workflow-evidence';
import { waitingAgentRequests } from './team-agent-requests';
import { waitingResults } from './team-member-results';
import { undecidedLimits } from './usage-limit-wait';

const PAGE_SIZE = 100;
const MAX_OFFSET = 9_900;

type Row = {
  id: string; kind: GlobalInboxItem['kind']; category: GlobalInboxItem['category'];
  project_id: string; project_name: string; source_id: string; title: string;
  detail: string; recorded_at: string; agent_id: string | null;
};

/** Read persisted, still-open sources across local projects. This never approves or starts work. */
export function globalInboxItems(store: StudioStore, input: GlobalInboxQuery = {}): GlobalInboxPage {
  if (!input || typeof input !== 'object' ||
    (input.query !== undefined && (typeof input.query !== 'string' || input.query.length > 200)) ||
    (input.category !== undefined && !['all', 'approval', 'manual', 'review', 'paused'].includes(input.category)) ||
    (input.offset !== undefined && (!Number.isSafeInteger(input.offset) || input.offset < 0 || input.offset > MAX_OFFSET || input.offset % PAGE_SIZE !== 0))) {
    throw new Error('Ungültige projektübergreifende Inbox-Abfrage.');
  }
  const query = (input.query?.trim() ?? '').normalize('NFKC').toLocaleLowerCase('de-DE');
  const category = input.category ?? 'all';
  const offset = input.offset ?? 0;
  // Transfers are installed on the desktop only. A retained private backup is not an active inbox destination.
  const transfers = store.db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='project_team_transfers'").get();
  const active = transfers
    ? 'AND NOT EXISTS (SELECT 1 FROM project_team_transfers t WHERE t.project_id=all_items.project_id AND t.remote_id IS NOT NULL)'
    : '';
  // Only a device that has ever been a team server keeps results of colleagues.
  const results = store.db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='team_member_result_decisions'").get() ? `
    UNION ALL
    SELECT 'result:' || r.transfer_id, 'teamResult', 'approval', p.id, p.name, c.id, substr(c.title, 1, 160),
      substr(m.display_name, 1, 80) || ' ist fertig. Sieh dir das Ergebnis an und übernimm es.', r.received_at, NULL
    FROM (${waitingResults}) r JOIN team_projects t ON t.project_id = r.project_id JOIN projects p ON p.id = r.project_id
      JOIN cards c ON c.id = r.card_id AND c.project_id = r.project_id AND c.archived_at IS NULL JOIN team_members m ON m.id = r.member_id` : '';
  const rows = store.db.prepare(`WITH flows AS (
    SELECT 'workflow:' || w.id AS id, 'workflow' AS kind,
      CASE
        WHEN (json_extract(w.steps_json, '$[' || w.current_step || '].requireApproval') = 1 OR EXISTS (${workflowLeaves}))
          AND NOT EXISTS (SELECT 1 FROM workflow_step_approvals a WHERE a.workflow_id = w.id AND a.step_index = w.current_step) THEN 'approval'
        WHEN EXISTS (SELECT 1 FROM workflow_progress wp WHERE wp.workflow_id = w.id AND wp.step_index = w.current_step AND wp.state = 'manual_wait') THEN 'manual'
        WHEN EXISTS (SELECT 1 FROM workflow_progress wp WHERE wp.workflow_id = w.id AND wp.step_index = w.current_step AND wp.state = 'needs_review') THEN 'review'
        ELSE 'paused' END AS category,
      p.id AS project_id, p.name AS project_name, w.id AS source_id,
      substr(w.name, 1, 160) AS title,
      CASE WHEN start_error.message IS NOT NULL THEN 'Workflow-Start fehlgeschlagen: ' || substr(start_error.message, 1, 300)
        ELSE 'Workflow ist pausiert; Verlauf vor Fortsetzung prüfen.' END AS detail, w.updated_at AS recorded_at,
      NULL AS agent_id,
      CASE WHEN (start_error.message GLOB 'Karte „?*“: Übernimm zuerst ?*.' OR
        start_error.message GLOB 'Karte „?*“: Sichere die offenen Änderungen von „?*“ und übernimm sie ins Projekt.')
        AND start_error.message NOT GLOB '*“: Übernimm zuerst *“*'
        AND instr(start_error.message, ' Karte „') = 0 AND NOT EXISTS
        (SELECT 1 FROM workflow_plan_members m WHERE m.workflow_id = w.id)
        AND NOT EXISTS (
          SELECT 1 FROM json_each(w.card_ids_json) active
          LEFT JOIN cards c ON c.id=active.value AND c.project_id=w.project_id AND c.archived_at IS NULL
          LEFT JOIN workflow_progress progress ON progress.workflow_id=w.id AND progress.step_index=w.current_step AND progress.card_id=c.id
          WHERE progress.card_id IS NULL
        ) THEN start_error.failed_at END AS card_wait_at,
      CASE WHEN w.current_step > 0 AND w.current_step = json_array_length(w.steps_json) - 1 AND json_array_length(w.card_ids_json) = 1
        AND json_extract(w.steps_json, '$[' || w.current_step || '].agentId') IS NULL AND start_error.message IS NULL
        AND NOT EXISTS (SELECT 1 FROM workflow_plan_members m WHERE m.workflow_id = w.id)
        THEN json_extract(w.card_ids_json, '$[0]') END AS finished_card
    FROM workflows w JOIN projects p ON p.id = w.project_id
    LEFT JOIN queue_run_skips skipped ON skipped.workflow_id = w.id
    LEFT JOIN workflow_start_errors start_error ON start_error.workflow_id = w.id
    WHERE w.state = 'paused' AND skipped.workflow_id IS NULL AND w.id NOT IN (${limitedWorkflows}) AND w.id NOT IN (${returnedQueueRuns})
  ), all_items AS (
    SELECT id, kind, category, project_id, project_name, source_id, title,
      CASE WHEN category = 'paused' AND card_wait_at IS NOT NULL AND EXISTS (
        SELECT 1 FROM (${workflowStepRows}) step
        WHERE step.workflowId = flows.source_id
        GROUP BY step.workflowId
        HAVING count(DISTINCT step.cardId) = count(*)
          AND sum(step.state IN ('complete', 'pending')) = count(*)
          AND count(step.latestInputAt) = sum(step.state = 'pending')
          AND max(step.latestInputAt) > flows.card_wait_at
      ) THEN 'Seit dem letzten Startversuch wurde eine Karte übernommen. Prüfe den nächsten Schritt im Workflow.'
      ELSE detail END AS detail, recorded_at, agent_id FROM flows
    WHERE finished_card IS NULL OR category <> 'manual'
    UNION ALL
    SELECT 'look:' || f.source_id, 'look', 'review', f.project_id, f.project_name, c.id, substr(c.title, 1, 160),
      'Sieh dir das Ergebnis an und schieb die Karte weiter.', f.recorded_at, NULL
    FROM flows f JOIN cards c ON c.id = f.finished_card AND c.archived_at IS NULL
    WHERE f.category = 'manual' AND c.id NOT IN (SELECT card_id FROM (${leftManagerCards}))
    UNION ALL
    SELECT 'look:' || json_extract(run.value, '$.sessionId'), 'look', 'review', p.id, p.name, c.id, substr(c.title, 1, 160),
      'Der Agent ist fertig. Sieh dir das Ergebnis an.', json_extract(run.value, '$.at'), NULL
    FROM json_each(?) run JOIN cards c ON c.id = json_extract(run.value, '$.cardId') JOIN projects p ON p.id = c.project_id
    UNION ALL
    SELECT 'workflow:' || w.id, 'workflow', 'review', p.id, p.name, w.id, substr(w.name, 1, 160), substr(hold.reason, 1, 300), hold.held_at, NULL
    FROM (${openQueueHolds}) hold JOIN workflows w ON w.id = hold.workflow_id AND w.state = 'done' JOIN projects p ON p.id = w.project_id
    UNION ALL
    SELECT 'queue:' || q.project_id, 'queue', 'paused',
      p.id, p.name, q.project_id, 'Automatik pausiert',
      substr(coalesce(nullif(trim(q.pause_reason), ''), 'Schalte sie am Board wieder ein, wenn es weitergehen soll.'), 1, 300),
      q.updated_at, NULL
    FROM project_queues q JOIN projects p ON p.id = q.project_id
    WHERE q.state = 'paused' AND q.project_id NOT IN (${limitedQueues})
    UNION ALL
    SELECT 'session:' || s.id, 'session', 'review',
      p.id, p.name, s.id, 'Unterbrochener Agentenlauf: ' || substr(c.title, 1, 140),
      'Gespeicherten Verlauf und Projektdateien prüfen; kein automatischer Neustart.',
      s.interrupted_at, s.agent_id
    FROM sessions s JOIN projects p ON p.id = s.project_id
      JOIN cards c ON c.id = s.card_id AND c.project_id = s.project_id
    WHERE s.interrupted_at IS NOT NULL AND s.interruption_reviewed_at IS NULL
    UNION ALL
    SELECT 'plan:' || pc.id, 'plan', 'review',
      p.id, p.name, rp.id, substr(rp.request, 1, 160),
      'Planzeile ' || pc.line || ': ' || substr(pc.text, 1, 120) || ' · ' || substr(pc.body, 1, 240),
      pc.created_at, NULL
    FROM plan_comments pc JOIN reviewed_plans rp ON rp.id = pc.plan_id
      JOIN projects p ON p.id = rp.project_id
    LEFT JOIN review_inbox_acknowledgements ack ON ack.project_id = p.id AND ack.kind = 'plan' AND ack.comment_id = pc.id
    WHERE rp.state = 'open' AND ack.comment_id IS NULL
    UNION ALL
    SELECT 'diff:' || rc.id, 'diff', 'review',
      p.id, p.name, c.id, substr(c.title, 1, 160),
      'Diff ' || substr(rc.file_path, 1, 160) || ':' || rc.line || ' · ' || substr(rc.body, 1, 240),
      rc.created_at, NULL
    FROM review_comments rc JOIN cards c ON c.id = rc.card_id
      JOIN projects p ON p.id = c.project_id
    LEFT JOIN review_inbox_acknowledgements ack ON ack.project_id = p.id AND ack.kind = 'diff' AND ack.comment_id = rc.id
    WHERE c.archived_at IS NULL AND ack.comment_id IS NULL
    UNION ALL
    SELECT 'qa:' || q.id, 'qa', 'review',
      p.id, p.name, c.id, substr(c.title, 1, 160),
      CASE WHEN q.status = 'failed' THEN 'Browser-QA · Fehler: ' ||
        CASE WHEN json_valid(q.diagnostics_json) THEN substr(coalesce(json_extract(q.diagnostics_json, '$[0].message'), 'Keine Diagnose gespeichert.'), 1, 240) ELSE 'Diagnose nicht lesbar.' END
        ELSE 'Browser-QA · Abbruch: ' || substr(coalesce(q.note, 'Keine Details gespeichert.'), 1, 240) END,
      q.ended_at, NULL
    FROM card_qa_reports q JOIN cards c ON c.id = q.card_id AND c.project_id = q.project_id
      JOIN projects p ON p.id = q.project_id
    LEFT JOIN qa_inbox_acknowledgements ack ON ack.project_id = p.id AND ack.report_id = q.id
    WHERE q.status IN ('failed','error') AND c.archived_at IS NULL AND ack.report_id IS NULL
    UNION ALL
    SELECT 'design:' || d.id, 'design', 'review', p.id, p.name, d.card_id, substr(d.title, 1, 160),
      'Neue Aufnahme · ' || d.dimensions || ' · Designprüfung optional', d.ended_at, NULL
    FROM (${designInvitationSources('all')}) d JOIN projects p ON p.id = d.project_id
    UNION ALL
    SELECT 'disclosure:' || d.id, 'disclosure', 'review', p.id, p.name, d.card_id, substr(d.title, 1, 160),
      'Datenschutz · ' || d.location || ' · ' || d.body, d.checked_at, NULL
    FROM disclosure_notices d JOIN projects p ON p.id = d.project_id
    UNION ALL
    SELECT 'guest:' || tc.id, 'guest', 'review',
      p.id, p.name, c.id, substr(c.title, 1, 160),
      'Gastfeedback von ' || substr(tc.display_name, 1, 80) || ': ' || tc.body,
      tc.created_at, NULL
    FROM team_board_comments tc JOIN cards c ON c.id = tc.card_id AND c.project_id = tc.project_id
      JOIN projects p ON p.id = tc.project_id
    LEFT JOIN guest_inbox_acknowledgements ack ON ack.project_id = tc.project_id AND ack.comment_id = tc.id
    WHERE c.archived_at IS NULL AND ack.comment_id IS NULL
    UNION ALL
    SELECT 'card:' || q.card_id || ':' || COALESCE(q.session_id, q.entry), 'card', 'approval', p.id, p.name, q.card_id, substr(q.title, 1, 160),
      CASE q.kind WHEN 'start' THEN 'Wartet in „' || substr(q.column_name, 1, 80) || '“ auf deine Freigabe zum Start.'
        ELSE 'Wartet in „' || substr(q.column_name, 1, 80) || '“ auf deine Freigabe zum Weitergehen.' END, q.since, NULL
    FROM (${waitingCards}) q JOIN projects p ON p.id = q.project_id
    UNION ALL
    SELECT 'card:' || q.card_id || ':' || q.session_id, 'card', 'approval', p.id, p.name, q.card_id, substr(q.title, 1, 160),
      'Nutzungslimit erreicht. Entscheide auf der Karte, ob und wann es weitergeht.', q.reached_at, q.agent_id
    FROM (${undecidedLimits}) q JOIN projects p ON p.id = q.project_id
    UNION ALL
    SELECT 'manager:' || c.id, 'managerCard', 'approval', p.id, p.name, c.id, substr(c.title, 1, 160),
      'Vom Manager angelegt. Starte einen Agenten oder archiviere die Karte.', c.created_at, NULL
    FROM cards c JOIN projects p ON p.id = c.project_id WHERE c.archived_at IS NULL AND c.completed_at IS NULL AND c.id IN (${heldManagerCards})
    UNION ALL
    SELECT 'manager:' || q.card_id || ':' || q.since, 'managerCard', 'review', p.id, p.name, q.card_id, substr(q.title, 1, 160),
      'Der Manager vermisst noch etwas: ' || q.reason, q.since, NULL
    FROM (${leftManagerCards}) q JOIN projects p ON p.id = q.project_id
    UNION ALL
    SELECT 'creation:' || made.id, 'creation', 'approval', p.id, p.name, made.id, substr(made.name, 1, 160),
      CASE made.kind WHEN 'icon' THEN 'Passt dieses Icon?' WHEN 'picture' THEN 'Passt dieses Bild?' WHEN 'sound' THEN 'Passt dieser Sound?' WHEN 'map' THEN 'Passt diese Spielwelt?' ELSE 'Passt dieses 3D-Modell?' END,
      made.created_at, NULL
    FROM creation_checks waits JOIN project_creations made ON made.id = waits.creation_id JOIN projects p ON p.id = made.project_id
    WHERE waits.not_yet IS NULL
    UNION ALL
    SELECT 'agent-request:' || r.project_id || ':' || r.member_id, 'agentRequest', 'approval', p.id, p.name, r.member_id, substr(m.display_name, 1, 80),
      'Möchte eigene Agenten starten. Du entscheidest, ob das geht.', r.asked_at, NULL
    FROM (${waitingAgentRequests}) r JOIN projects p ON p.id = r.project_id JOIN team_members m ON m.id = r.member_id${results}
  )
  SELECT * FROM all_items
  WHERE (? = '' OR instr(review_search_fold(project_name), ?) > 0 OR instr(review_search_fold(title), ?) > 0 OR instr(review_search_fold(detail), ?) > 0)
    AND (? = 'all' OR category = ?)
    ${active}
  ORDER BY recorded_at DESC, id DESC LIMIT ? OFFSET ?`).all(JSON.stringify(finishedRuns(store.db)), query, query, query, query, category, category, PAGE_SIZE + 1, offset) as Row[];
  return {
    items: rows.slice(0, PAGE_SIZE).map((row) => ({
      id: row.id, kind: row.kind, category: row.category,
      projectId: row.project_id, projectName: row.project_name, sourceId: row.source_id,
      title: row.title, detail: row.detail, recordedAt: row.recorded_at,
      ...(row.agent_id ? { agentId: row.agent_id } : {}),
    })),
    hasMore: rows.length > PAGE_SIZE && offset < MAX_OFFSET,
    limitReached: rows.length > PAGE_SIZE && offset >= MAX_OFFSET,
  };
}
