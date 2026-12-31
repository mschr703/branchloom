import type { StudioStore } from './store';
import type { TeamPlan, TransferChoice, TransferPreview } from '../shared/team-plan-transfer';
import { checkDependencyGraph, openWorkflowDependencies } from './workflow-plan-dependencies';
import { chooseTeamPlan, type DraftSelection } from './team-plan-selection';
import { referenceIds } from './card-reference-lock';
import { cardLabels, cardPriority } from '../shared/card-metadata';
import { labelKey, validLabelColor } from '../shared/project-labels';
import { validCalendarDate } from '../shared/card-schedule';
import { IDEA_NOTES_LIMIT } from '../shared/ideas';
import { WHITEBOARD_MAX_POSITION, WHITEBOARD_MIN_WIDTH, WHITEBOARD_MAX_WIDTH, WHITEBOARD_MIN_HEIGHT, WHITEBOARD_MAX_HEIGHT } from '../shared/whiteboard-geometry';
import { MAX_WHITEBOARD_FREE_LINE_LENGTH } from '../shared/whiteboard-free-line';
import { whiteboardLevelsFit } from '../shared/whiteboard-levels';
import { containsKnownCredential } from './team-member-content-scan';
import { scanModelContext } from './sensitive-content';

type Part = 'project' | 'column' | 'card' | 'criterion' | 'idea' | 'section' | 'node' | 'edge' | 'line';
export interface TeamPlanSnapshot {
  plan: TeamPlan;
  choices?: TransferChoice[];
  workflow?: TransferPreview['workflow'];
  excluded: TransferPreview['excluded'];
  blocked: boolean;
  /** One-based in snapshot order. A criterion points to its parent card. Never expose a match. */
  blockedAt?: { area: Part; index: number };
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const maxBytes = 2 * 1024 * 1024;
const envelopeBytes = Buffer.byteLength(JSON.stringify({ requestId: '0'.repeat(36), digest: '0'.repeat(64), plan: null })) - 'null'.length;
function valid(value: unknown): asserts value { if (!value) throw new Error('PLAN_INVALID'); }
const integer = (value: number, min = 0, max = 1_000_000) => Number.isSafeInteger(value) && value >= min && value <= max;
const coordinate = (value: number) => Number.isFinite(value) && Math.abs(value) <= WHITEBOARD_MAX_POSITION;
const timestamp = (value: string) => typeof value === 'string' && value.length === 24 && Number.isFinite(Date.parse(value))
  && new Date(value).toISOString() === value;
const planState = (state: string) => state === 'accepted' || state === 'draft';

/** Database-backed work only. Never probe a process, inspect a checkout, or change a pending job here. */
function hasPendingWork({ db }: StudioStore, projectId: string): boolean {
  return Boolean(db.prepare(`SELECT 1 FROM sessions WHERE project_id = @projectId AND state NOT IN ('exited', 'failed', 'stopped')
    UNION ALL SELECT 1 FROM command_terminals WHERE project_id = @projectId AND state NOT IN ('exited', 'failed', 'stopped')
    UNION ALL SELECT 1 FROM workflows WHERE project_id = @projectId AND state NOT IN ('done', 'draft', 'cancelled')
    UNION ALL SELECT 1 FROM workflow_rounds WHERE project_id = @projectId AND ended_at IS NULL
    UNION ALL SELECT 1 FROM workflow_progress p JOIN workflows w ON w.id = p.workflow_id
      WHERE w.project_id = @projectId AND w.state <> 'cancelled' AND p.state IN ('running','pending')
    UNION ALL SELECT 1 FROM project_queues WHERE project_id = @projectId
      AND (state NOT IN ('off','paused') OR active_workflow_id IS NOT NULL OR (state = 'paused' AND (auto_resume_idle OR auto_resume_after_restart)))
    UNION ALL SELECT 1 FROM queue_activations WHERE project_id = @projectId AND ended_at IS NULL
    UNION ALL SELECT 1 FROM queue_launch_retries WHERE project_id = @projectId
    UNION ALL SELECT 1 FROM agent_handoffs WHERE project_id = @projectId AND state = 'starting'
    UNION ALL SELECT 1 FROM session_auto_review_candidates WHERE project_id = @projectId AND state = 'pending'
    UNION ALL SELECT 1 FROM session_finalizations f JOIN sessions s ON s.id = f.session_id
      WHERE s.project_id = @projectId AND f.git_capture_state = 'pending'
    UNION ALL SELECT 1 FROM task_revisions WHERE project_id = @projectId AND delivery = 'submitting'
    UNION ALL SELECT 1 FROM dev_environment_runs WHERE project_id = @projectId AND state IN ('starting','ready')
    UNION ALL SELECT 1 FROM dev_account_seed_attempts WHERE project_id = @projectId AND state = 'requested'
    UNION ALL SELECT 1 FROM integration_items WHERE project_id = @projectId AND state IN ('integrating','queued','ready')
    UNION ALL SELECT 1 FROM integration_test_runs t JOIN integration_items i ON i.id = t.item_id
      WHERE i.project_id = @projectId AND t.state = 'running'
    UNION ALL SELECT 1 FROM disclosure_reviews WHERE project_id = @projectId AND state = 'pending'
    UNION ALL SELECT 1 FROM visual_check_reservations r JOIN visual_check_attempts a ON a.id = r.attempt_id
      WHERE a.project_id = @projectId AND r.expires_at > unixepoch('subsec') * 1000
    UNION ALL SELECT 1 FROM team_agent_launches WHERE project_id = @projectId AND state IN ('pending','dispatching')
    UNION ALL SELECT 1 FROM team_member_runs WHERE project_id = @projectId AND state IN ('reserved','dispatching','running')
    UNION ALL SELECT 1 FROM team_follow_starts WHERE project_id = @projectId AND revoked = 0 AND run_id IS NULL
      AND julianday(expires_at) > julianday('now')
    LIMIT 1`).get({ projectId }));
}

function countExcluded({ db }: StudioStore, projectId: string): TeamPlanSnapshot['excluded'] {
  // Only count omitted records. Their contents, URLs, paths and binary payloads never enter JS.
  return db.prepare(`SELECT
    (SELECT COUNT(*) FROM notes WHERE project_id = @projectId) AS notes,
    (SELECT COUNT(*) FROM card_attachments a JOIN cards c ON c.id = a.card_id WHERE c.project_id = @projectId) AS attachments,
    (SELECT COUNT(*) FROM whiteboard_nodes WHERE project_id = @projectId AND content_kind = 'image')
      + (SELECT COUNT(*) FROM card_qa_reports WHERE project_id = @projectId AND screenshot_png IS NOT NULL)
      + (SELECT COUNT(*) FROM design_card_proofs WHERE project_id = @projectId AND workspace_id IS NULL AND png IS NOT NULL) AS images,
    (SELECT COUNT(*) FROM card_context_refs WHERE project_id = @projectId)
      + (SELECT COUNT(*) FROM whiteboard_nodes WHERE project_id = @projectId AND reference_kind IN ('file','folder'))
      + (SELECT COUNT(*) FROM whiteboard_nodes WHERE project_id = @projectId AND material_url IS NOT NULL)
      + (SELECT COUNT(*) FROM whiteboard_import_cards WHERE project_id = @projectId)
      + (SELECT COUNT(*) FROM idea_match_links WHERE project_id = @projectId)
      + (SELECT COUNT(*) FROM card_splits s JOIN cards c ON c.id = s.child_card_id WHERE c.project_id = @projectId)
      + (SELECT COALESCE(SUM(json_array_length(synthesis_sources_json)), 0) FROM ideas WHERE project_id = @projectId) AS "references",
    (SELECT COUNT(*) FROM workflows WHERE project_id = @projectId)
      + (SELECT COUNT(*) FROM columns WHERE project_id = @projectId AND (auto_start OR agent_id IS NOT NULL OR model IS NOT NULL OR effort IS NOT NULL))
      + (SELECT COUNT(*) FROM project_queues WHERE project_id = @projectId)
      + (SELECT COUNT(*) FROM project_direct_review_routes WHERE project_id = @projectId AND enabled) AS automation`)
    .get({ projectId }) as TeamPlanSnapshot['excluded'];
}

// "The password is wrong" gives nothing away. Only these words may follow, because any other one can be the password itself.
const ABOUT_A_SECRET = String.raw`(?:(?:not|no longer|still|already|now|newly|too|nicht mehr|noch nicht|nicht|noch|schon|jetzt|neu|wieder|zu)\s+)?(?:`
  + 'wrong|incorrect|invalid|valid|correct|right|required|needed|optional|missing|empty|expired|removed|deleted|stored|saved|kept|hashed|encrypted|hidden'
  + '|shown|visible|sent|checked|verified|accepted|rejected|entered|forgotten|lost|short|long|weak|available|created|revoked|renewed|refreshed|collected|used|spent'
  + '|falsch|richtig|korrekt|ungültig|gültig|nötig|notwendig|erforderlich|leer|abgelaufen|gesetzt|geändert|zurückgesetzt|entfernt|gelöscht|gespeichert|hinterlegt|verschlüsselt'
  + '|verborgen|versteckt|sichtbar|gesendet|verschickt|geprüft|bestätigt|angenommen|abgelehnt|eingegeben|vergessen|verloren|kurz|lang|schwach|verfügbar|vorhanden|erstellt|erzeugt'
  + String.raw`|widerrufen|erneuert|eingesammelt|gesammelt|verbraucht|benutzt|(?:set|changed|reset)(?!\s+to\b)|replaced(?!\s+(?:by|with)\b)|ersetzt(?!\s+durch\b)`
  + String.raw`)\b(?!\s*[:=])`;
// A known-pattern screen, never a proof of absence. Do not retain matched values.
const sensitiveText = [
  /BL[CSM]1\.|BL1\.[\w-]+\.[\w-]+|-----BEGIN [^-]{0,40}PRIVATE KEY-----/i,
  /\b(?:github_pat_|gh[pousr]_|glpat-|xox[baprs]-|sk[-_](?:live_|test_|proj-)?)[\w-]{12,}|\beyJ[\w-]+\.[\w-]+\.[\w-]+/,
  /(?:^|[^a-z0-9_-])[a-z0-9_-]{43}(?![a-z0-9_-])/i,
  new RegExp(String.raw`(?:passw(?:ord|ort|d)|kennwort|\bpwd|api[ _-]?key|token|secret|authorization|cookie|private[ _-]?key|session[ _-]?id|x-amz-signature|x-goog-signature)["']?\s*`
    + String.raw`(?:[:=]|ist?\b(?!\s+${ABOUT_A_SECRET}))\s*\S|\bbearer\s+\S`, 'i'),
  /\b(?:username|benutzername|anmeldename|login|user[_-]?id)["']?\s*=\s*\S|\b(?:username|benutzername|anmeldename)["']?\s*:\s*\S/i,
  /(?:[a-z][a-z0-9+.-]{0,24}:)?\/\/[^\s/?#]+@|[?&#](?:sig(?:nature)?|key|auth|code|credential|password|invite|session)=\S/i,
  /\b(?:file:|data:(?:[\w.+-]+\/[\w.+-]+)?[;,])|(?:^|[^a-z0-9+.-])[a-z]:[\\/]|\\\\[^\\\s]+\\|(?:%USERPROFILE%|\$HOME|~)[\\/]/i,
  /(?:^|[\s("'=])\/(?:users|home|root|tmp|private|var|etc|mnt|opt|srv|volumes|media|proc|run|usr|workspace|appdata)(?:\/|$)/i,
  // Local Whiteboard tasks can have an automatically appended file origin in their description.
  /Whiteboard-Importbezug:|Whiteboard-Bezug:[^\n]*\((?:Datei|Ordner) [^)]+\)/i,
];
export function suspiciousTeamPlanText(text: string): boolean {
  let value = text;
  for (let pass = 0; ; pass++) {
    value = value.normalize('NFKC').replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, '');
    if (containsKnownCredential(value) || scanModelContext([{ field: 'plan', text: value }]).length ||
      sensitiveText.some(pattern => pattern.test(value))) return true;
    if (!/%[0-9a-f]{2}/i.test(value)) return false;
    if (pass === 3) return true;
    // Decode URL escapes even alongside ordinary percent signs in prose.
    try { value = decodeURIComponent(value.replace(/%(?![0-9a-f]{2})/gi, '%25')); }
    catch { value = value.replace(/%([0-9a-f]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16))); }
  }
}

function checkLinks(plan: TeamPlan, cards: Map<string, TeamPlan['cards'][number]>) {
  const nodes = new Map(plan.nodes.map(node => [node.id, node]));
  const pairs = new Set<string>(), linked = new Set<string>();
  const dependencies = [...plan.dependencies];
  for (const edge of plan.edges) {
    const source = nodes.get(edge.sourceId), target = nodes.get(edge.targetId);
    const pair = edge.sourceId + '/' + edge.targetId;
    valid(source && target && source !== target && !pairs.has(pair) && planState(edge.planState));
    pairs.add(pair);
    if (edge.planState === 'accepted') valid(source.planState === 'accepted' && target.planState === 'accepted');
    else valid(edge.cardId === null && edge.runDependency === null);
    if (edge.cardId !== null) {
      valid(cards.has(edge.cardId) && !linked.has(edge.cardId));
      linked.add(edge.cardId);
    }
    if (edge.runDependency) {
      const { childCardId, prerequisiteCardId } = edge.runDependency;
      valid(source.cardId === childCardId && target.cardId === prerequisiteCardId ||
        target.cardId === childCardId && source.cardId === prerequisiteCardId);
      dependencies.push(edge.runDependency);
    }
  }
  checkDependencyGraph(cards, dependencies);
  valid(plan.version === 1 || whiteboardLevelsFit(plan));
}

type PlanCard = TeamPlan['cards'][number];
type CardRow = Omit<PlanCard, 'criteria' | 'labels' | 'wireframeRequired'> & { labelsJson: string; wireframeRequired: number };
type NodeRow = Omit<TeamPlan['nodes'][number], 'contentKind' | 'checklistItems'> & {
  contentKind: 'plain' | 'checklist' | 'image'; checklistJson: string; referenceKind: string | null; attachment: number;
};
type EdgeRow = Omit<TeamPlan['edges'][number], 'runDependency'> & {
  childCardId: string | null; prerequisiteCardId: string | null;
};

/** The plan leaves the trash out. Dropping a prerequisite, an idea or a board place on the way would go unnoticed. */
const linkedTrash = `WITH trashed AS (SELECT t.card_id FROM local_card_trash t JOIN cards c ON c.id=t.card_id WHERE c.project_id=?)
  SELECT 1 FROM card_run_dependencies WHERE child_card_id IN trashed OR prerequisite_card_id IN trashed
  UNION ALL SELECT 1 FROM card_splits WHERE depends_on_card_id IS NOT NULL AND (child_card_id IN trashed OR depends_on_card_id IN trashed)
  UNION ALL SELECT 1 FROM whiteboard_edge_dependencies WHERE child_card_id IN trashed OR prerequisite_card_id IN trashed
  UNION ALL SELECT 1 FROM whiteboard_edge_cards WHERE card_id IN trashed
  UNION ALL SELECT 1 FROM whiteboard_nodes WHERE card_id IN trashed
  UNION ALL SELECT 1 FROM ideas WHERE card_id IN trashed
  UNION ALL SELECT 1 FROM workflow_plan_members m JOIN workflows w ON w.id=m.workflow_id
    WHERE m.card_id IN trashed AND w.state NOT IN ('done','cancelled')
  LIMIT 1`;

/** The sub-boards that belong to the approved plan: they hold accepted work on some level or take part in an accepted connection. */
const fixedBoardsSql = `WITH RECURSIVE held(id) AS (
  SELECT board_id FROM whiteboard_nodes WHERE project_id = @projectId AND plan_state = 'accepted' AND is_board = 0 AND board_id IS NOT NULL
  UNION SELECT n.id FROM whiteboard_edges e JOIN whiteboard_nodes n ON n.id IN (e.source_id, e.target_id)
    WHERE e.project_id = @projectId AND e.plan_state = 'accepted' AND n.is_board = 1
  UNION SELECT n.board_id FROM held JOIN whiteboard_nodes n ON n.id = held.id WHERE n.board_id IS NOT NULL)`;

/** Their names go along with the cards anyway. */
function labelColors({ db }: StudioStore, projectId: string, cards: readonly PlanCard[]): NonNullable<TeamPlan['labels']> {
  const used = new Set(cards.flatMap(card => card.labels.map(labelKey)));
  return (db.prepare("SELECT name, color FROM project_labels WHERE project_id = ? AND color <> 'default' ORDER BY name_key").all(projectId) as NonNullable<TeamPlan['labels']>)
    .filter(({ name, color }) => used.has(labelKey(name)) && validLabelColor(color));
}

function readPlan(store: StudioStore, projectId: string, selection: DraftSelection | undefined, levels: boolean, marked: boolean, colored: boolean): TeamPlanSnapshot {
  const { db } = store;
  valid(typeof projectId === 'string' && uuid.test(projectId));
  if (hasPendingWork(store, projectId)) throw new Error('PLAN_ACTIVE');
  // A server that does not know references would turn them into ordinary tasks that anyone could start.
  const references = referenceIds(db, projectId);
  if (references.length && !marked) throw new Error('PLAN_REFERENCES');
  if (db.prepare(linkedTrash).get(projectId)) throw new Error('PLAN_TRASH');
  // A server without levels has one flat board, where everything would lie on top of each other.
  const nested = !!db.prepare('SELECT 1 FROM whiteboard_nodes WHERE project_id = ? AND is_board = 1').get(projectId);
  if (nested && !levels) throw new Error('PLAN_SUBBOARDS');
  const level = nested ? ', board_id AS boardId' : '';
  const ids = new Set<string>();
  let blockedAt: TeamPlanSnapshot['blockedAt'];
  const selected = selection && new Set(selection.includeIds);
  const unsafe = new Set<string>();
  const attachments = new Set<string>();
  let readBytes = 0;
  // Bound memory before materializing large tables. The wire size is checked separately after projection.
  function rows<T>(sql: string, limit: number): T[] {
    const data: T[] = [];
    for (const row of db.prepare(sql).iterate({ projectId })) {
      readBytes += Buffer.byteLength(JSON.stringify(row));
      valid(data.length < limit && readBytes <= maxBytes * 4);
      data.push(row as T);
    }
    return data;
  }
  function id(value: string) {
    valid(typeof value === 'string' && uuid.test(value) && !ids.has(value));
    ids.add(value);
  }
  function text(value: string, max: number, area: Part, index: number, optional = false, choiceId?: string) {
    valid(typeof value === 'string' && value.length <= max && (optional || value.trim()) &&
      !/[\0\p{Cs}]/u.test(value));
    if (!suspiciousTeamPlanText(value)) return;
    if (choiceId && selected) {
      unsafe.add(choiceId);
      if (!selected.has(choiceId)) return;
    }
    blockedAt ??= { area, index: index + 1 };
  }
  const name = db.prepare('SELECT name FROM projects WHERE id = ?').pluck().get(projectId) as string;
  text(name, 80, 'project', 0);
  valid(name === name.trim() && !/\p{Cc}/u.test(name));

  const columns = rows<TeamPlan['columns'][number]>(`SELECT id, name, position, tint FROM columns
    WHERE project_id = @projectId ORDER BY position, id`, 50);
  const names = new Set<string>(), columnIds = new Set<string>();
  valid(columns.length);
  columns.forEach((column, index) => {
    id(column.id);
    columnIds.add(column.id);
    text(column.name, 200, 'column', index);
    const key = column.name.trim().toLocaleLowerCase('de-DE');
    valid(!names.has(key) && integer(column.position) && ['default','lilac','blue','sand','coral'].includes(column.tint));
    names.add(key);
  });

  const cards = rows<CardRow>(`SELECT c.id, c.column_id AS columnId, c.title, c.description, c.position, c.priority,
    c.labels_json AS labelsJson, c.wireframe_required AS wireframeRequired, c.planned_due_date AS plannedDueDate,
    c.archived_at AS archivedAt, c.completed_at AS completedAt, c.planning_area AS planningArea, c.next_step AS nextStep,
    c.created_at AS createdAt, c.updated_at AS updatedAt
    FROM cards c LEFT JOIN columns col ON col.id = c.column_id AND col.project_id = c.project_id
    WHERE c.project_id = @projectId AND c.id NOT IN (SELECT card_id FROM local_card_trash)
    ORDER BY col.position, c.column_id, c.position, c.created_at, c.id`, 10_000)
    .map(({ labelsJson, wireframeRequired, ...card }, index): PlanCard => {
      id(card.id);
      valid(columnIds.has(card.columnId) && integer(card.position) && (wireframeRequired === 0 || wireframeRequired === 1));
      text(card.title, 200, 'card', index);
      text(card.description, 30_000, 'card', index, true);
      cardPriority(card.priority);
      valid(typeof labelsJson === 'string');
      const labels: unknown = JSON.parse(labelsJson);
      const checked = cardLabels(labels);
      valid(Array.isArray(labels) && checked.length === labels.length);
      for (const label of labels) {
        text(label, 32, 'card', index);
        valid(!/\p{Cc}/u.test(label));
      }
      for (const [value, max] of [[card.planningArea, 80], [card.nextStep, 240]] as const) {
        if (value !== null) {
          text(value, max, 'card', index);
          valid(!/\p{Cc}/u.test(value));
        }
      }
      valid(timestamp(card.createdAt) && timestamp(card.updatedAt) &&
        (card.archivedAt === null || timestamp(card.archivedAt)) && (card.completedAt === null || timestamp(card.completedAt)) &&
        (card.plannedDueDate === null || typeof card.plannedDueDate === 'string' && validCalendarDate(card.plannedDueDate)));
      return { ...card, labels, wireframeRequired: wireframeRequired === 1, criteria: [] };
    });
  const cardMap = new Map(cards.map(card => [card.id, card]));
  const cardOrder = new Map(cards.map((card, index) => [card.id, index]));
  for (const item of rows<{ id: string; cardId: string; text: string }>(`SELECT a.id, a.card_id AS cardId, a.text
    FROM card_acceptance_criteria a JOIN cards c ON c.id = a.card_id
    WHERE c.project_id = @projectId AND c.id NOT IN (SELECT card_id FROM local_card_trash) ORDER BY a.card_id, a.position, a.created_at, a.id`, cards.length * 30)) {
    const card = cardMap.get(item.cardId);
    id(item.id);
    valid(card && card.criteria.length < 30);
    text(item.text, 500, 'criterion', cardOrder.get(item.cardId)!);
    card.criteria.push({ id: item.id, text: item.text });
  }
  const dependencies = rows<TeamPlan['dependencies'][number]>(`SELECT d.child_card_id AS childCardId, d.prerequisite_card_id AS prerequisiteCardId
    FROM card_run_dependencies d JOIN cards c ON c.id = d.child_card_id WHERE c.project_id = @projectId
    UNION ALL SELECT s.child_card_id, s.depends_on_card_id FROM card_splits s JOIN cards c ON c.id = s.child_card_id
      WHERE c.project_id = @projectId AND s.depends_on_card_id IS NOT NULL
    ORDER BY childCardId, prerequisiteCardId`, cards.length * 8);
  // An edge-owned gate must be exported on its edge. A broken or foreign source would silently remove it.
  valid(!db.prepare(`SELECT 1 FROM whiteboard_edge_dependencies d JOIN cards c ON c.id = d.child_card_id
    LEFT JOIN whiteboard_edges e ON e.id = d.edge_id WHERE c.project_id = ? AND e.project_id IS NOT ? LIMIT 1`)
    .get(projectId, projectId));

  const ideas = rows<TeamPlan['ideas'][number]>(`SELECT id, title, body, category, card_id AS cardId
    FROM ideas WHERE project_id = @projectId ORDER BY created_at, id`, 5_000);
  const ideaIds = new Set<string>();
  ideas.forEach((idea, index) => {
    id(idea.id);
    ideaIds.add(idea.id);
    text(idea.title, 160, 'idea', index, false, idea.id);
    text(idea.body, IDEA_NOTES_LIMIT, 'idea', index, true, idea.id);
    valid(['idea','backlog','roadmap'].includes(idea.category) && (idea.cardId === null || cardMap.has(idea.cardId)));
  });

  const sections = rows<TeamPlan['sections'][number]>(`SELECT id, title, x, y, width, height${level} FROM whiteboard_sections
    WHERE project_id = @projectId ORDER BY created_at, id`, 100);
  const fixedBoards = new Set(nested ? rows<{ id: string }>(`${fixedBoardsSql} SELECT id FROM held`, 500).map(row => row.id) : []);
  const fixedSections = new Set(rows<{ id: string }>(`${fixedBoardsSql} SELECT DISTINCT section_id id FROM whiteboard_nodes
    WHERE project_id = @projectId AND section_id IS NOT NULL AND CASE WHEN is_board THEN id IN held ELSE plan_state='accepted' END`, 100).map(row => row.id));
  const sectionIds = new Set<string>();
  sections.forEach((section, index) => {
    id(section.id);
    sectionIds.add(section.id);
    text(section.title, 120, 'section', index, false, fixedSections.has(section.id) ? undefined : section.id);
    valid(coordinate(section.x) && coordinate(section.y) && integer(section.width, 260, 1400) && integer(section.height, 180, 1800));
  });
  const placed = new Set<string>();
  // A local URL may have supplied the title and a filename may appear in its caption.
  // Never read that text, the original address or the bitmap when projecting local attachments.
  const local = "(content_kind = 'image' OR reference_kind IN ('file','folder') OR material_url IS NOT NULL)";
  const nodes = rows<NodeRow>(`SELECT id, CASE WHEN ${local} THEN 1 ELSE 0 END AS attachment,
    CASE WHEN ${local} THEN '[Local attachment]' ELSE title END AS title,
    CASE WHEN ${local} THEN '' ELSE description END AS description, x, y, width, height,
    COALESCE(visual_kind, shape) AS shape, content_kind AS contentKind, checklist_json AS checklistJson, plan_state AS planState,
    reference_kind AS referenceKind, section_id AS sectionId, card_id AS cardId, idea_id AS ideaId${level}${nested ? ', is_board AS subBoard' : ''}
    FROM whiteboard_nodes WHERE project_id = @projectId ORDER BY created_at, id`, 500)
    .map(({ contentKind, checklistJson, referenceKind, attachment, ...node }, index): TeamPlan['nodes'][number] => {
      if (attachment) attachments.add(node.id);
      if (nested) {
        node.subBoard = !!node.subBoard;
        // An app without levels turns the box into a draft when it renames it. It stays a sub-board.
        if (node.subBoard) node.planState = 'accepted';
        valid(!node.subBoard || (!attachment && node.ideaId === null));
      }
      const choiceId = node.planState === 'draft' || (node.subBoard && !fixedBoards.has(node.id)) ? node.id : undefined;
      id(node.id);
      valid(planState(node.planState) && coordinate(node.x) && coordinate(node.y) &&
        (node.width === null || integer(node.width, WHITEBOARD_MIN_WIDTH, WHITEBOARD_MAX_WIDTH)) &&
        (node.height === null || integer(node.height, WHITEBOARD_MIN_HEIGHT, WHITEBOARD_MAX_HEIGHT)) &&
        ['card','step','decision','terminator','document','data','note','text'].includes(node.shape));
      valid(node.sectionId === null || sectionIds.has(node.sectionId));
      valid(referenceKind === null || ['card','idea','file','folder'].includes(referenceKind));
      valid((node.cardId !== null) === (referenceKind === 'card'));
      if (node.cardId !== null) {
        const card = cardMap.get(node.cardId);
        valid(card);
        if (contentKind !== 'image') node.title = card.title;
      }
      if (node.ideaId !== null) {
        valid((referenceKind === 'idea' || referenceKind === 'card') && ideaIds.has(node.ideaId) && !placed.has(node.ideaId));
        placed.add(node.ideaId);
      } else valid(referenceKind !== 'idea');
      text(node.title, node.cardId ? 200 : 120, 'node', index, false, choiceId);
      text(node.description, 2_000, 'node', index, true, choiceId);
      valid(['checklist','plain','image'].includes(contentKind) && typeof checklistJson === 'string');
      const items: unknown = JSON.parse(checklistJson);
      valid(Array.isArray(items) && items.length <= 50);
      valid(contentKind === 'checklist' ? node.shape === 'note' : items.length === 0);
      const itemIds = new Set<string>();
      const checklistItems = items.map(item => {
        valid(item && typeof item.id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(item.id) && !itemIds.has(item.id)
          && typeof item.done === 'boolean');
        itemIds.add(item.id);
        if (!attachment || !selection) {
          text(item.id, 64, 'node', index, false, choiceId);
          text(item.text, 160, 'node', index, false, choiceId);
        }
        return { id: item.id, text: item.text, done: item.done };
      });
      if (attachment && selection) return { ...node, contentKind: 'plain', checklistItems: [] };
      return { ...node, contentKind: contentKind === 'image' ? 'plain' : contentKind, checklistItems };
    });

  function stroke(row: Pick<EdgeRow, 'id' | 'lineStyle' | 'endMarker' | 'label'>, area: 'edge' | 'line', index: number, optional: boolean) {
    id(row.id);
    valid(['solid','dashed'].includes(row.lineStyle) && ['none','arrow'].includes(row.endMarker));
    text(row.label, 120, area, index, true, optional ? row.id : undefined);
  }
  const edges = rows<EdgeRow>(`SELECT e.id, e.source_id AS sourceId, e.target_id AS targetId, e.label, e.line_style AS lineStyle,
    e.end_marker AS endMarker, e.plan_state AS planState, link.card_id AS cardId,
    dep.child_card_id AS childCardId, dep.prerequisite_card_id AS prerequisiteCardId
    FROM whiteboard_edges e LEFT JOIN whiteboard_edge_cards link ON link.edge_id = e.id
    LEFT JOIN whiteboard_edge_dependencies dep ON dep.edge_id = e.id
    WHERE e.project_id = @projectId ORDER BY e.created_at, e.id`, 1_000)
    .map(({ childCardId, prerequisiteCardId, ...edge }, index) => {
      stroke(edge, 'edge', index, edge.planState === 'draft');
      valid((childCardId === null) === (prerequisiteCardId === null));
      return { ...edge, runDependency: childCardId === null ? null : { childCardId, prerequisiteCardId: prerequisiteCardId! } };
    });
  const lines = rows<TeamPlan['lines'][number]>(`SELECT id, x1, y1, x2, y2, line_style AS lineStyle, end_marker AS endMarker, label${level}
    FROM whiteboard_free_lines WHERE project_id = @projectId ORDER BY created_at, id`, 500);
  lines.forEach((line, index) => {
    stroke(line, 'line', index, true);
    const length = Math.hypot(line.x2 - line.x1, line.y2 - line.y1);
    valid([line.x1, line.y1, line.x2, line.y2].every(coordinate) && length >= 8 && length <= MAX_WHITEBOARD_FREE_LINE_LENGTH);
  });

  // Include open workflow prerequisites without replacing an existing QA, split or board condition.
  // Stable order also keeps the original v1 digest byte-identical if no new pair was introduced.
  const order = openWorkflowDependencies(db, projectId, cardMap);
  if (order.length) {
    const key = (item: TeamPlan['dependencies'][number]) => item.childCardId + '/' + item.prerequisiteCardId;
    const existing = new Set(dependencies.map(key));
    for (const edge of edges) if (edge.runDependency) existing.add(key(edge.runDependency));
    for (const pair of order) if (!existing.has(key(pair))) dependencies.push(pair);
    dependencies.sort((a, b) => key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0);
  }
  const labels = colored ? labelColors(store, projectId, cards) : [];
  const full: TeamPlan = { version: nested ? 2 : 1, name, columns, cards, dependencies, ideas, sections, nodes, edges, lines,
    ...(references.length && { references }), ...(labels.length && { labels }) };
  checkLinks(full, cardMap);
  const { plan, choices } = selection ? chooseTeamPlan(full, selection, unsafe, attachments, fixedSections, fixedBoards)
    : { plan: full, choices: undefined };
  if (selection) checkLinks(plan, cardMap);
  valid(Buffer.byteLength(JSON.stringify(plan)) + envelopeBytes <= maxBytes);
  const releases = references.length ? db.prepare('SELECT count(*) FROM card_knowledge WHERE id IN (SELECT value FROM json_each(?))').pluck()
    .get(JSON.stringify(references)) as number : 0;
  const excluded = { ...countExcluded(store, projectId), ...(releases && { releases }) };
  if (!blockedAt) {
    // Only the local preview gets these labels. A template's name or instructions can be private.
    const templates = db.prepare('SELECT count(*) FROM workflow_plans WHERE project_id=?').pluck().get(projectId) as number;
    const label = (id: string) => cardMap.get(id)!.title + ' · #' + id.slice(0, 6);
    const workflow = templates || order.length ? { templates, order: order.map(edge => ({
      first: label(edge.prerequisiteCardId), next: label(edge.childCardId),
    })) } : undefined;
    return { plan, excluded, blocked: false, ...(choices ? { choices } : {}), ...(workflow && { workflow }) };
  }

  // A blocked preview supports counting only. Discard all free text, including secondary matches.
  plan.name = '';
  delete plan.labels;
  for (const column of columns) column.name = '';
  for (const card of cards) {
    card.title = card.description = '';
    card.planningArea = card.nextStep = null;
    card.labels = [];
    for (const criterion of card.criteria) criterion.text = '';
  }
  for (const idea of ideas) idea.title = idea.body = '';
  for (const section of sections) section.title = '';
  for (const node of plan.nodes) {
    node.title = node.description = '';
    node.checklistItems = [];
  }
  for (const item of [...edges, ...lines]) item.label = '';
  return { plan, excluded, blocked: true, blockedAt, ...(choices ? {
    choices: choices.map(({ id, kind, selected, withheld, requires }) => ({ id, kind, selected, withheld, requires, title: '' })),
  } : {}) };
}

/** One read transaction pins both the activity check and every projected relation to the same revision. */
export function snapshotTeamPlan(store: StudioStore, projectId: string, selection?: DraftSelection, levels = false,
  marked = false, colored = false): TeamPlanSnapshot {
  try {
    return store.db.transaction(() => readPlan(store, projectId, selection, levels, marked, colored)).deferred();
  } catch (reason) {
    // Parsing and storage errors can quote local data. Only stable, public error codes cross this boundary.
    throw new Error(reason instanceof Error && ['PLAN_ACTIVE', 'PLAN_REFERENCES', 'PLAN_TRASH', 'PLAN_SUBBOARDS'].includes(reason.message) ? reason.message : 'PLAN_INVALID');
  }
}
