import type Database from 'better-sqlite3';
import { createHash, randomUUID } from 'node:crypto';
import type { BoardReview, BoardReviewChange, BoardReviewData } from '../shared/board-reviews';
import { finishedStage as closed } from '../shared/review-destination';
import { specialistSignals } from '../shared/specialist-signals';
import { assertSafeModelContext } from './sensitive-content';
import { newestHandovers } from './team-member-transfer-store';
import { requireMemberDecisions } from './manager-run-decisions';

export const boardRoles = ['design', 'ux', 'qa', 'security'] as const;
const changed = 'Card changed. Reload before applying this team action.';
const invalid = 'Invalid request body';
const idPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const hash = (x: unknown) => createHash('sha256').update(JSON.stringify(x)).digest('hex');
const review = /^(review|in review|prüfung|in prüfung|testing|test|à vérifier|проверка|审核|测试)$/iu;

export function installBoardReviews(db: Database.Database) {
  db.exec(`CREATE TABLE IF NOT EXISTS board_review_revisions (
    project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE, revision INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS board_reviews (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE, role TEXT NOT NULL,
    required INTEGER NOT NULL, instruction TEXT NOT NULL, approved TEXT, signed_at TEXT,
    signed_by TEXT, content_token TEXT, UNIQUE(card_id, role));
    CREATE INDEX IF NOT EXISTS board_review_project ON board_reviews(project_id);
    CREATE TRIGGER IF NOT EXISTS board_review_edited AFTER UPDATE OF
      title,description,next_step,labels_json,wireframe_required,planning_area ON cards
    WHEN NEW.title IS NOT OLD.title OR NEW.description IS NOT OLD.description OR
      NEW.next_step IS NOT OLD.next_step OR NEW.labels_json IS NOT OLD.labels_json OR
      NEW.wireframe_required IS NOT OLD.wireframe_required OR NEW.planning_area IS NOT OLD.planning_area
    BEGIN UPDATE board_reviews SET content_token=hex(randomblob(16)) WHERE card_id=NEW.id; END;`);
  for (const action of ['INSERT','UPDATE','DELETE']) {
    const row = action === 'DELETE' ? 'OLD' : 'NEW';
    db.exec(`CREATE TRIGGER IF NOT EXISTS board_review_criterion_${action} AFTER ${action} ON card_acceptance_criteria
      BEGIN UPDATE board_reviews SET content_token=hex(randomblob(16)) WHERE card_id=${row}.card_id; END;
      CREATE TRIGGER IF NOT EXISTS board_review_link_${action} AFTER ${action} ON card_acceptance_evidence
      BEGIN UPDATE board_reviews SET content_token=hex(randomblob(16)) WHERE card_id=(
        SELECT card_id FROM card_acceptance_criteria WHERE id=${row}.criterion_id
      ); END;`);
  }
}

const privateRoleMessage = 'Private Pflichtprüfung. Entferne zuerst die Pflicht bei der eigenen Rolle oder wähle einen gemeinsamen Prüfer.';
export function requireShareableBoardReviews(db: Database.Database, projectId: string) {
  // Retain private instructions, including on archived cards, without concealing a completion gate.
  if (db.prepare(`SELECT 1 FROM board_reviews WHERE project_id=? AND required=1
    AND role NOT IN (${boardRoles.map(()=>'?').join(',')}) LIMIT 1`).get(projectId,...boardRoles)) throw Error(privateRoleMessage);
}

interface CardFact {
  id: string; title: string; labels: string; stage: string; completed: string | null;
  gitHead: string | null; dirty: number | null; gitScope: string | null; description: string; next: string | null;
  session: string | null; state: string | null; exit: number | null;
  started: string | null; memberStarted: string | null; memberExit: number | null; stopped: string | null;
  memberRun: string | null; memberState: string | null;
  /** The commit that Branchloom made last of what the run left in its folder. */
  savedHead: string | null; savedAt: string | null;
  /** The package that the member handed over last from this run. */
  handed?: { transferId: string; receivedAt: string };
}
type Entry = { id: string; card_id: string; role: string; required: number; instruction: string;
  content_token: string | null; approved: string | null; signed_at: string | null };
const facts = `SELECT c.id,c.title,c.description,c.labels_json labels,c.completed_at completed,
  c.next_step AS next,g.git_head gitHead,g.git_dirty dirty,g.git_scope gitScope,b.name stage,v.head savedHead,v.saved_at savedAt,
  s.id session,s.state,s.exit_code AS exit,s.started_at started,m.id memberRun,m.state memberState,
  m.created_at memberStarted,m.exit_code memberExit,m.stop_requested_at stopped
  FROM cards c JOIN columns b ON c.column_id=b.id
  LEFT JOIN sessions s ON s.rowid=(SELECT max(rowid) FROM sessions WHERE card_id=c.id AND project_id=c.project_id)
  LEFT JOIN session_run_git_result g ON g.session_id=s.id
  LEFT JOIN session_run_saves v ON v.rowid=(SELECT max(rowid) FROM session_run_saves WHERE session_id=s.id)
  LEFT JOIN team_member_runs m ON m.rowid=(SELECT max(rowid) FROM team_member_runs WHERE card_id=c.id AND project_id=c.project_id)
  WHERE c.archived_at IS NULL AND c.project_id=?`;
const handedOver = (card: CardFact, packages: ReturnType<typeof newestHandovers>): CardFact =>
  ({ ...card, handed: card.memberRun ? packages.get(card.memberRun) : undefined });
function cardFact(db: Database.Database, projectId: string, cardId: string): CardFact | undefined {
  const card = db.prepare(facts + ' AND c.id=?').get(projectId, cardId) as CardFact | undefined;
  return card && handedOver(card, newestHandovers(db, projectId, cardId));
}

function summarize(row: Entry, card: CardFact): BoardReview {
  const state = [row.id, row.role, row.instruction, row.required, row.content_token, card.id, card.gitHead, card.gitScope, card.dirty, card.title,
    card.description, card.next, card.session, card.state, card.exit, card.memberRun, card.memberState, card.memberExit, card.stopped];
  // An approval is for the commit or the package that lay there. Older versions did not note which one, so the time has to tell.
  const made = [[card.savedHead, card.savedAt], [card.handed?.transferId, card.handed?.receivedAt]].filter(([id]) => id);
  const version = hash([...state, ...made.map(([id]) => id)]);
  const approved = row.approved === version || row.approved === hash(state) && made.every(([, at]) => row.signed_at! > at!);
  const active = card.state === 'running' || ['running','reserved','dispatching'].includes(card.memberState ?? '');
  // A move into Review cannot turn a failed or stopped agent run into completion evidence.
  const hasRun = !!(card.memberRun || card.session);
  const localOK = card.state === 'exited' && card.exit === 0;
  const memberOK = card.memberState === 'succeeded' && card.memberExit === 0 && !card.stopped;
  const latestOK = !card.memberStarted ? localOK : !card.started ? memberOK :
    card.started === card.memberStarted ? localOK && memberOK : card.started > card.memberStarted ? localOK : memberOK;
  const canSign = !active && (hasRun ? latestOK :
    review.test(card.stage.trim()) || closed.test(card.stage.trim()) || !!card.completed);
  const status = approved ? 'approved' : row.approved ? 'stale' : canSign ? 'ready' : 'planned';
  return { id: row.id, role: row.role, cardId: card.id, required: !!row.required, instruction: row.instruction,
    version, canSign: canSign && status !== 'approved', canRequire:!card.completed && !closed.test(card.stage.trim()), status,
    ...(status === 'approved' && row.signed_at ? { approvedAt:row.signed_at } : {}) };
}

/** Even an optional review has to cover this exact version when used as proof. */
export function signedCurrentQA(db: Database.Database, projectId: string, cardId: string, reviewId: string): boolean {
  const row = db.prepare("SELECT * FROM board_reviews WHERE project_id=? AND card_id=? AND id=? AND role='qa'")
    .get(projectId, cardId, reviewId) as Entry | undefined;
  const card = row && cardFact(db, projectId, cardId);
  return !!row && !!card && row.approved === summarize(row, card).version;
}

/** Validate a single, current assignment without returning unrelated cards or private roles. */
export function reviewContext(db: Database.Database, projectId: string, input: unknown) {
  const x = input as {id: string; version:string; revision:number};
  if (!x || Object.keys(x).some(k => !['action','id','version','revision'].includes(k)) ||
    typeof x.id !== 'string' || !idPattern.test(x.id) || !Number.isSafeInteger(x.revision)) throw Error(invalid);
  const row = db.prepare(`SELECT b.* FROM board_reviews b
    JOIN board_review_revisions r ON b.project_id=r.project_id
    WHERE b.id=? AND b.project_id=? AND r.revision=?`).get(x.id,projectId,x.revision) as Entry | undefined;
  if (!row || !boardRoles.some(k=>k===row.role)) throw Error(changed);
  const card = cardFact(db, projectId, row.card_id);
  if (!card || x.version !== summarize(row,card).version || row.approved === x.version) throw Error(changed);
  return {title:card.title, version:x.version};
}

export const pendingReview = 'Eine Pflichtprüfung ist noch offen. Öffne die Prüfer der Karte und gib den aktuellen Stand frei.';

/** The approval is there, but somebody gave it for something else that was made on this card. */
export const otherReviewed = 'Eine Pflichtprüfung ist noch offen. Freigegeben ist eine neuere Arbeit an dieser Karte, nicht dieses Ergebnis.';

/** `transferId`: the package that goes into the project. Without it the run itself is meant. */
export function requireMemberResultReviews(db: Database.Database, projectId: string, cardId: string, runId: string, transferId?: string) {
  requireMemberDecisions(db, projectId, cardId, runId);
  requireBoardReviews(db, projectId, cardId);
  if (!db.prepare('SELECT 1 FROM board_reviews WHERE project_id=? AND card_id=? AND required=1')
    .get(projectId,cardId)) return;
  const card = cardFact(db, projectId, cardId);
  if (!card || card.memberRun !== runId || card.memberState !== 'succeeded' || card.memberExit !== 0 ||
    card.stopped || (card.started && card.memberStarted && card.started >= card.memberStarted) ||
    (transferId !== undefined && card.handed?.transferId !== transferId)) throw Error(otherReviewed);
}

export function requireReviewableLaunch(db: Database.Database, cardId: string, destination: string) {
  if (closed.test(destination.trim()) &&
    db.prepare('SELECT 1 FROM board_reviews WHERE card_id=? AND required=1').get(cardId))
    throw Error('Starte den Agenten vor dem Abschluss, damit das neue Ergebnis geprüft werden kann.');
}

export function requireReviewedColumn(db: Database.Database, projectId:string, columnId:string, name:string) {
  if (!closed.test(name.trim())) return;
  const targets = db.prepare(`SELECT DISTINCT b.card_id FROM board_reviews b
    JOIN cards c ON b.card_id=c.id WHERE b.required=1 AND c.project_id=? AND c.column_id=?`)
    .all(projectId,columnId) as {card_id:string}[];
  for (const target of targets) requireBoardReviews(db,projectId,target.card_id);
}

/** Required reviews of this card that are not approved for its current state. */
export function pendingBoardReviews(db: Database.Database, projectId: string, cardId: string): number {
  const rows = db.prepare('SELECT * FROM board_reviews WHERE project_id=? AND card_id=? AND required=1').all(projectId, cardId) as Entry[];
  const card = rows.length ? cardFact(db, projectId, cardId) : undefined;
  return rows.filter(row => !card || summarize(row, card).status !== 'approved').length;
}

/** A signed decision applies only to the same task and result, including after a restart. */
export function requireBoardReviews(db: Database.Database, projectId: string, cardId: string, destination?: string, source?: string | null) {
  if (destination !== undefined && !closed.test(destination.trim())) return;
  const rows = db.prepare('SELECT * FROM board_reviews WHERE project_id=? AND card_id=? AND required=1')
    .all(projectId,cardId) as Entry[];
  if (!rows.length) return;
  const card = cardFact(db, projectId, cardId);
  if (!card || rows.some(row => summarize(row, card).status !== 'approved')) throw Error(pendingReview);
  // A manual board decision alone must not release an arbitrary source commit.
  if (source !== undefined && (!source || card.gitScope !== 'card-worktree' || (card.savedHead ?? card.gitHead) !== source ||
    (!card.savedHead && card.dirty !== 0) || card.state !== 'exited' || card.exit !== 0 ||
    (card.memberStarted && (!card.started || card.started <= card.memberStarted)))) {
    throw Error('Eine Pflichtprüfung ist noch offen. Für die Übernahme fehlt ein geprüfter, sauberer Stand der Karten-Arbeitskopie.');
  }
}

function recommended(cards: Pick<CardFact,'id'|'title'|'labels'|'stage'|'completed'>[], assigned: Set<string>) {
  const out: BoardReviewData['suggestions'] = [];
  for (const card of cards) {
    if (card.completed || closed.test(card.stage.trim())) continue;
    const labels: string[] = JSON.parse(card.labels);
    const signal = specialistSignals(card.title, labels);
    const words = [card.title,...labels].join(' ');
    const suggest = (role: string, reason: BoardReviewData['suggestions'][number]['reason']) => {
      if (!assigned.has(card.id + '/' + role) && out.length < 100) out.push({ cardId:card.id, role, reason });
    };
    if (signal.design) suggest('design','visual');
    if (signal.disclosure) suggest('security','access');
    if (/\b(onboarding|usability|first use|first login|einführung|nutzerführung|tutorial|einstieg)\b|erster kauf|ersten kauf|首次使用/iu.test(words))
      suggest('ux','interaction');
    if (/\b(api|schnittstelle|integrationstest|regression|integration test|contract test|régression)\b|接口测试/iu.test(words))
      suggest('qa','contract');
  }
  return out;
}

function checkIds(ids: unknown): asserts ids is string[] {
  if (!Array.isArray(ids) || !ids.length || ids.length > 50 || new Set(ids).size !== ids.length ||
    [...ids].some(id => typeof id !== 'string' || !idPattern.test(id))) throw Error(invalid);
}

function checkText(text: string, required: boolean) {
  if (typeof text !== 'string' || text.length > 500 || text.includes('\0') || typeof required !== 'boolean') throw Error(invalid);
  assertSafeModelContext([{ field:'Prüfauftrag', text }]);
}

/** Build the wire payload from public fields only. An IPC request can also contain
 * private evidence or device profiles, which must never reach the coordinator. */
export function teamReviewPayload(change: BoardReviewChange) {
  const { action } = change;
  const exact = (...keys: string[]) => {
    if (Object.keys(change).some(k => k !== 'action' && !keys.includes(k))) throw Error(invalid);
  };
  if (action === 'list') {
    exact();
    return undefined;
  }
  const { revision } = change;
  if (!Number.isSafeInteger(revision) || revision < 0) throw Error(invalid);
  if (action === 'assign') {
    exact('revision','role','cardIds','required','instruction');
    const { role,cardIds,required,instruction } = change;
    if (!boardRoles.some(k => k === role)) throw Error(invalid);
    checkIds(cardIds);
    checkText(instruction === undefined ? '' : instruction,required);
    return {action,revision,role,cardIds:[...cardIds],required,instruction};
  }
  if (action === 'remove') {
    exact('revision','ids');
    checkIds(change.ids);
    return {action,revision,ids:[...change.ids]};
  }
  const { id } = change;
  if (typeof id !== 'string' || !idPattern.test(id)) throw Error(invalid);
  if (action === 'update') {
    exact('revision','id','instruction','required');
    const { instruction,required } = change;
    checkText(instruction,required);
    return {action,revision,id,instruction,required};
  }
  if (action === 'sign') {
    exact('revision','id','version','confirmed');
    if (change.confirmed !== true || typeof change.version !== 'string' || !/^[a-f0-9]{64}$/.test(change.version))
      throw Error(invalid);
    return {action,revision,id,version:change.version,confirmed:true};
  }
  throw Error(invalid);
}

/** One atomic batch. Reads and changes share a single serializable view of the project. */
export function boardReviewData(db: Database.Database, projectId: string, change: BoardReviewChange,
  canEdit: boolean, actor: string | null, localRoles: readonly string[] = []): BoardReviewData {
  const transaction = db.transaction(() => {
    const list = db.prepare(facts + ' AND c.id IN (SELECT card_id FROM board_reviews WHERE project_id=?)')
      .all(projectId,projectId) as CardFact[];
    const packages = newestHandovers(db, projectId);
    const cards = new Map(list.map(c => [c.id,handedOver(c,packages)]));
    const all = db.prepare('SELECT * FROM board_reviews WHERE project_id=? ORDER BY rowid');
    const read = () => (all.all(projectId) as Entry[]).filter(row => cards.has(row.card_id));
    let revision = Number(db.prepare('SELECT revision FROM board_review_revisions WHERE project_id=?').pluck().get(projectId) ?? 0);
    const allowed = (id: string) => boardRoles.some(k => k === id) || localRoles.includes(id);
    const privateInTeam = (role: string) => !boardRoles.some(k=>k===role) &&
      !!db.prepare('SELECT 1 FROM team_projects WHERE project_id=?').get(projectId);
    const exact = (...keys: string[]) => {
      if (Object.keys(change).some(k => k !== 'action' && k !== 'revision' && !keys.includes(k))) throw Error(invalid);
    };
    if (change.action !== 'list') {
      if (!canEdit) throw Error('Team member is not permitted for this project action.');
      if (revision !== change.revision) throw Error(changed);
      const current = read();
      const entry = (id: string) => {
        const row = current.find(r => r.id === id);
        if (!row || !allowed(row.role)) throw Error(changed);
        return row;
      };
      if (change.action === 'assign') {
        exact('role','cardIds','required','instruction');
        checkIds(change.cardIds);
        const text = change.instruction === undefined ? '' : change.instruction;
        checkText(text,change.required);
        if (!allowed(change.role)) throw Error(invalid);
        if (change.required && privateInTeam(change.role)) throw Error(privateRoleMessage);
        const insert = db.prepare('INSERT INTO board_reviews(id,project_id,card_id,role,required,instruction) VALUES(?,?,?,?,?,?)');
        for (const id of change.cardIds) {
          const card = cardFact(db, projectId, id);
          if (card) cards.set(id,card);
          if (!card || current.some(row => row.card_id === id && row.role === change.role)) throw Error(changed);
          insert.run(randomUUID(),projectId,id,change.role,
            change.required && !card.completed && !closed.test(card.stage.trim()) ? 1 : 0,text.trim());
        }
      } else if (change.action === 'remove') {
        exact('ids');
        checkIds(change.ids);
        for (const id of change.ids) db.prepare('DELETE FROM board_reviews WHERE id=? AND project_id=?').run(entry(id).id,projectId);
      } else if (change.action === 'update') {
        exact('id','instruction','required');
        checkText(change.instruction,change.required);
        const row = entry(change.id), card = cards.get(row.card_id)!;
        if (change.required && privateInTeam(row.role)) throw Error(privateRoleMessage);
        if (change.required && !row.required && (card.completed || closed.test(card.stage.trim()))) throw Error(changed);
        db.prepare(`UPDATE board_reviews SET required=?,instruction=?,approved=NULL,signed_at=NULL,signed_by=NULL WHERE id=?`)
          .run(Number(change.required),change.instruction.trim(),row.id);
      } else if (change.action === 'sign') {
        exact('id','version','confirmed');
        const row = entry(change.id), item = summarize(row,cards.get(row.card_id)!);
        if (change.confirmed !== true || item.version !== change.version || !item.canSign) throw Error(changed);
        db.prepare('UPDATE board_reviews SET approved=?,signed_at=?,signed_by=? WHERE id=?')
          .run(item.version,new Date().toISOString(),actor,row.id);
      } else throw Error(invalid);
      db.prepare('INSERT INTO board_review_revisions(project_id,revision) VALUES(?,?) ON CONFLICT(project_id) DO UPDATE SET revision=excluded.revision')
        .run(projectId,++revision);
    }
    const rows = read();
    if (change.action === 'assign' && rows.length > 500) throw Error('Too many reviews.');
    const reviews = rows.filter(r=>allowed(r.role)).map(row=>{
      const item = summarize(row,cards.get(row.card_id)!);
      return privateInTeam(row.role) ? {...item,canRequire:false} : item;
    });
    const candidates = db.prepare(`SELECT c.id,c.title,c.labels_json labels,c.completed_at completed,b.name stage
      FROM cards c JOIN columns b ON c.column_id=b.id WHERE c.project_id=? AND c.archived_at IS NULL
      AND c.completed_at IS NULL ORDER BY c.updated_at DESC LIMIT 300`).all(projectId) as CardFact[];
    return {revision, canEdit, reviews, suggestions:recommended(candidates,new Set(reviews.map(r=>r.cardId+'/'+r.role)))};
  });
  return change.action === 'list' ? transaction.deferred() : transaction.immediate();
}
