import { conflictBlocks } from './team-conflict';
import { createHash, randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { isDecision, isReplaced, otherTags } from '../shared/decisions';
import { teamDecisions } from '../shared/team-decision';
import type { StartPackageReceipt, StartPartInfo, StartPartLeft } from '../shared/start-package';
import type { Session } from '../shared/types';
import { boardTexts, matchingDecisions } from './decisions';
import { designContext } from './design-guide';
import { styleContext } from './project-style';
import { projectRules } from './review-rules';
import { releasedRules } from './team-project-context';
import { installRunSourceAccess, runSourceLost } from './run-source-access';
import { compact, unsafe } from './memory-passage';
import { rulesPart } from './start-package';
import type { StudioStore } from './store';
import { teamDecisionMessages } from './team-decision-messages';
import { localProject } from './worktree-basis';

/** Only fingerprints and receipts. The current text is always read again from the approved source. */
export function installManagerRunDecisions(store: StudioStore): void {
  const { db } = store;
  db.transaction(() => {
    installRunSourceAccess(db);
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='manager_run_decisions'").get()) {
      if (!db.prepare("SELECT 1 FROM pragma_table_info('manager_member_decisions') WHERE name='hosted'").get())
        db.exec('ALTER TABLE manager_member_decisions ADD COLUMN hosted INTEGER');
      if (!db.prepare("SELECT 1 FROM pragma_table_info('manager_run_decisions') WHERE name='selected'").get()) {
        db.exec("ALTER TABLE manager_run_decisions ADD COLUMN selected TEXT NOT NULL DEFAULT '[]'");
        // Older versions recorded the exact rule text stamp on the launch, not on the decision receipt.
        const rows = db.prepare(`SELECT d.session_id,d.original,d.offered,p.parts_json,p.left_json
          FROM manager_run_decisions d JOIN session_start_packages p ON p.session_id=d.session_id`).all() as
          { session_id: string; original: string; offered: string | null; parts_json: string; left_json: string }[];
        const update = db.prepare('UPDATE manager_run_decisions SET original=?,offered=? WHERE session_id=?');
        for (const row of rows) {
          const parts = JSON.parse(row.parts_json) as StartPartInfo[], left = JSON.parse(row.left_json) as StartPartLeft[];
          const stamps = parts.filter(part => part.id === 'design' || part.id === 'rules').map(part => part.id + ':' + (part.version ?? 'unknown'));
          if (left.some(part => part.id === 'rules' || part.id === 'design')) stamps.push('unknown');
          if (!stamps.length) continue;
          const withRules = (saved: string) => JSON.stringify([...JSON.parse(saved) as string[], ...stamps].sort());
          update.run(withRules(row.original), row.offered && withRules(row.offered), row.session_id);
        }
      }
      return;
    }
    db.exec(`CREATE TABLE manager_run_decisions (
      session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
      scope TEXT NOT NULL, original TEXT NOT NULL, selected TEXT NOT NULL DEFAULT '[]', offered TEXT, receipt TEXT, read_at TEXT,
      outcome TEXT CHECK(outcome IN ('considered','blocked','question')), answered_at TEXT
    );
    CREATE TABLE manager_member_decisions (
      run_id TEXT PRIMARY KEY REFERENCES team_member_runs(id) ON DELETE CASCADE,
      original TEXT NOT NULL, hosted INTEGER
    )`);
    // Older versions kept no decision versions. Compare future changes against the upgrade,
    // without inventing evidence of earlier delivery or changing completed runs.
    const projects = db.prepare('SELECT project_id FROM sessions UNION SELECT project_id FROM team_member_runs').pluck().all() as string[];
    const local = db.prepare(`INSERT INTO manager_run_decisions (session_id,scope,original)
      SELECT id,?,? FROM sessions WHERE card_id=? AND project_id=?`);
    const member = db.prepare(`INSERT INTO manager_member_decisions (run_id,original)
      SELECT id,? FROM team_member_runs WHERE card_id=? AND project_id=?`);
    for (const project of projects) {
      const current = approved(store, project);
      const cards = db.prepare('SELECT card_id FROM sessions WHERE project_id=? UNION SELECT card_id FROM team_member_runs WHERE project_id=?')
        .pluck().all(project, project) as string[];
      for (const card of cards) {
        // A style is optional. Only the saved launch can establish that it went along.
        const { scope, version } = current(card, '[]', true);
        local.run(scope, version, card, project);
        member.run(version, card, project);
      }
    }
  }).immediate();
}

const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
interface Change { id: string; what: string; why: string; tags?: string[]; cards: readonly { id: string }[] }
interface RecordRow {
  session_id: string; scope: string; selected: string; original: string; offered: string | null; receipt: string | null;
  read_at: string | null; outcome: 'considered' | 'question' | 'blocked' | null; answered_at: string | null;
  omitStyle?: boolean;
}

type LaunchRow = RecordRow & { parts_json: string | null; left_json: string | null; told_json: string | null };
const styleKey = (version: string) => (JSON.parse(version) as string[]).find(key => key.startsWith('style:'));

/** Reconstruct an older receipt only from the actual package. A draft can also appear
 * in told_json when it was omitted, so it cannot establish delivery by itself. */
function launchStyle<T extends LaunchRow>(row: T) {
  if (!row.parts_json) return row;
  if (row.left_json?.includes('"style"') && (JSON.parse(row.left_json) as StartPartLeft[]).some(part => part.id === 'style')) {
    row.omitStyle = true;
    return row;
  }
  if ((!row.parts_json.includes('"style"') && !row.told_json?.includes('"style"')) || styleKey(row.original)) return row;
  const sent = (JSON.parse(row.parts_json) as StartPartInfo[]).find(part => part.id === 'style');
  if (!sent && !row.told_json?.includes('"style"')) return row;
  const key = 'style:' + (sent?.version ?? 'unknown');
  const add = (value: string) => JSON.stringify([...(JSON.parse(value) as string[]), key].sort());
  row.original = add(row.original);
  if (row.offered && !styleKey(row.offered)) row.offered = add(row.offered);
  return row;
}

/** Only confirmed notes can trigger a check, never questions, drafts or unconfirmed suggestions. */
function privateChanges(db: Database.Database, projectId: string): Change[] {
  const rows = db.prepare(`SELECT n.id,n.title,n.body,n.tags_json,coalesce(d.cards_json,'[]') AS cards_json
    FROM notes n LEFT JOIN decision_details d ON n.id=d.note_id
    WHERE n.project_id=? AND n.tags_json<>'[]' ORDER BY n.rowid DESC`).all(projectId) as
    { id: string; title: string; body: string; tags_json: string; cards_json: string }[];
  return rows.flatMap(row => {
    const tags = JSON.parse(row.tags_json) as string[];
    if (!isDecision(tags) || isReplaced(tags)) return [];
    return [{ id: row.id, what: compact(row.title), why: row.body.trim(), tags: otherTags(tags),
      cards: (JSON.parse(row.cards_json) as string[]).map(id => ({ id })) }];
  });
}

const approved = (store: StudioStore, projectId: string) => changes(store.db, projectId, localProject(store, projectId));
/** Walk upstream only, inside this project, including split, board and workflow edges. */
function prerequisites(db: Database.Database, projectId: string, cardId: string, sessionId?: string) {
  // Closing a step does not remove its prerequisites from that run. Preserve
  // completed edges only for the active plan or the session being verified.
  const rows = db.prepare(`WITH RECURSIVE plans(id) AS (
    SELECT m.run_id FROM workflow_plan_members m JOIN workflows w ON w.id=m.workflow_id
    WHERE m.card_id=@card AND w.project_id=@project AND (w.state NOT IN ('done','cancelled') OR
      w.id=(SELECT workflow_id FROM session_usage_origins WHERE session_id=@session))
  ), edges(child,parent) AS (
    SELECT child_card_id,depends_on_card_id FROM card_splits WHERE depends_on_card_id IS NOT NULL
    UNION ALL SELECT child_card_id,prerequisite_card_id FROM card_run_dependencies
    UNION ALL SELECT child_card_id,prerequisite_card_id FROM whiteboard_edge_dependencies
    UNION ALL SELECT b.card_id,edge.value FROM team_workflow_bindings b JOIN json_each(b.after_json) edge
    UNION ALL SELECT child.card_id,parent.card_id FROM workflow_plan_members child JOIN json_each(child.after_json) link
      JOIN workflow_plan_members parent ON parent.workflow_id=link.value AND parent.run_id=child.run_id
      JOIN workflows source ON child.workflow_id=source.id AND source.project_id=@project AND source.state<>'cancelled'
      WHERE source.state<>'done' OR child.run_id IN (SELECT id FROM plans)
  ), related(id) AS (
    SELECT @card UNION SELECT edges.parent FROM related JOIN edges ON edges.child=related.id
      JOIN cards c ON c.id=edges.parent AND c.project_id=@project
  ) SELECT id FROM related`).pluck().all({ card: cardId, project: projectId, session: sessionId ?? null }) as string[];
  return new Set(rows);
}

function changes(db: Database.Database, projectId: string, local: boolean, hosted = false) {
  const scope = local ? 'private' : db.prepare('SELECT workspace_id FROM team_projects WHERE project_id=?').pluck().get(projectId) as string | undefined;
  const decisions = local ? privateChanges(db, projectId)
    : scope ? teamDecisions(teamDecisionMessages(db, projectId), () => true).current : [];
  // A team message can carry a shortened ID. Do not select either of two cards with the same prefix.
  const cards = !local && decisions.length ? db.prepare('SELECT id FROM cards WHERE project_id=?').pluck().all(projectId) as string[] : [];
  const rules = local ? projectRules(db, projectId).filter(rule => rule.enabled).map(rule => rule.body)
    : scope ? releasedRules(db, projectId, hosted) : [];
  const guide = db.prepare('SELECT approved_json FROM project_design_guides WHERE project_id=?').pluck().get(projectId) as string | null;
  const design = guide && scope ? designContext(JSON.parse(guide), local ? null : scope) : '';
  const stamp = (text: string) => createHash('sha256').update(text).digest('hex');
  const global = [...(rules.length ? ['rules:' + stamp(rulesPart(rules, rules.length, local ? 'from the user' : 'from its owner').text)] : []),
    ...(design ? ['design:' + stamp(design)] : [])];
  let board: string[] | undefined;
  return (cardId: string, selected = '[]', omitStyle = false, sessionId?: string) => {
    const style = scope && !omitStyle ? styleContext({ db }, projectId, cardId) : '';
    const sent = new Set(JSON.parse(selected) as string[]);
    const linked = decisions.map(item => ({ ...item, cards: item.cards.flatMap(({ id }) => {
      if (local) return [id];
      const hits = id.length >= 8 ? cards.filter(key => key.startsWith(id)) : [];
      return hits.length === 1 ? hits : [];
    }) }));
    const upstream = linked.some(item => !item.cards.includes(cardId)) ? prerequisites(db, projectId, cardId, sessionId) : new Set([cardId]);
    const other = linked.filter(item => !item.cards.some(id => upstream.has(id)));
    const card = other.length ? db.prepare('SELECT title,description,labels_json,planning_area,next_step FROM cards WHERE project_id=? AND id=?')
      .get(projectId, cardId) as { title: string; description: string; labels_json: string; planning_area: string; next_step: string } | undefined : undefined;
    // A topic hit is a reason to check, never an instruction or permission.
    const possible = new Set(card ? matchingDecisions(other.map(item => ({ ...item, cards: [] })),
      { ...card, id: cardId, labels: JSON.parse(card.labels_json), planningArea: card.planning_area, nextStep: card.next_step },
      '', board ??= boardTexts({ db }, projectId)).map(item => item.id) : []);
    const entries = linked.flatMap(({ id, what, why, cards }) => {
      const via = cards.includes(cardId) ? 'direct' : cards.some(key => upstream.has(key)) ? 'prerequisite' : sent.has(id) || possible.has(id) ? 'possible' : null;
      return via ? [{ id, key: (via === 'direct' ? '' : via + ':') + hash([id, what, why]), what, why, via }] : [];
    });
    const version = JSON.stringify([...global, ...(style ? ['style:' + stamp(style)] : []), ...entries.map(entry => entry.key)].sort());
    return { scope: scope ?? 'closed', entries, rules, design, style, version };
  };
}

/** An unconfirmed chat proposal, a similarity hit or an ordinary answer is never a new order. */
export function rememberManagerDecisions(store: StudioStore, session: Pick<Session, 'id' | 'projectId' | 'cardId'>) {
  // The final package may still leave out the optional style for this particular start.
  const { scope, version } = approved(store, session.projectId)(session.cardId, '[]', true);
  store.db.prepare('INSERT INTO manager_run_decisions (session_id,scope,original) VALUES (?,?,?)').run(session.id, scope, version);
}

/** Keep the IDs of decisions matched only by the user's own task. Never persist the task here. */
export function bindDecisionSources(store: StudioStore, sessionId: string, thread: string | null,
  sent: { id: string; what: string; why: string }[], refreshed?: 'sent' | 'removed', start?: Pick<StartPackageReceipt, 'parts' | 'left'> & { styleWithdrawn?: boolean }) {
  const session = store.session(sessionId);
  const previous = thread ? store.db.prepare(`SELECT d.session_id FROM manager_run_decisions d JOIN sessions s ON s.id=d.session_id
    WHERE s.card_id=? AND s.codex_thread_id=? AND s.id<>?
      AND NOT EXISTS (SELECT 1 FROM local_unstarted_sessions u WHERE u.session_id=s.id)
    ORDER BY s.rowid DESC LIMIT 1`).pluck().get(session.cardId, thread, session.id) as string | undefined : undefined;
  const earlier = previous ? record(store.db, previous) : undefined;
  const prior = earlier?.selected;
  const style = start?.parts.find(part => part.id === 'style');
  const omitted = start?.left.some(part => part.id === 'style');
  const forCard = approved(store, session.projectId);
  const current = forCard(session.cardId, prior, omitted);
  const priorStyle = earlier && styleKey(earlier.offered ?? earlier.original);
  const checksStyle = !!thread || !start || start.parts.length > 0;
  const currentStyle = styleKey(current.version);
  // Only an explicit withdrawal in the outgoing delta can retire the old instruction.
  // An omitted or filtered style is not evidence that the project withdrew it.
  const withdrawn = !!earlier && start?.styleWithdrawn && !omitted && !currentStyle;
  if (start?.styleWithdrawn ? !withdrawn || !!style
    : style ? !style.version || 'style:' + style.version !== currentStyle
    : checksStyle && priorStyle !== currentStyle)
    throw Error('Der Projektstil hat sich geändert. Prüfe den Auftrag und starte einen neuen Lauf.');
  if (earlier) {
    // A bare resume carries no updates. An explicit message may replace a decision
    // only with the complete current set, or explicitly withdraw the last decision.
    const decisions = (version: string) => (JSON.parse(version) as string[]).filter(key => !/^(rules|design|style):/.test(key));
    const complete = refreshed === 'removed' ? current.entries.length === 0 && !sent.length
      : refreshed === 'sent' && sent.length > 0 && current.entries.every(entry => sent.some(item =>
        entry.id === item.id && entry.what === item.what && entry.why === item.why && compact(item.why).length <= 300));
    if (earlier.scope !== current.scope || (earlier.offered && earlier.outcome !== 'considered')
      || !complete && hash(decisions(earlier.offered ?? earlier.original)) !== hash(decisions(current.version)))
      throw Error('Eine Entscheidung zum Gespräch hat sich geändert. Prüfe den Auftrag und starte einen neuen Lauf.');
  }
  if (!sent.length && !prior && !style) return;
  const selected = JSON.stringify([...new Set([...(prior ? JSON.parse(prior) as string[] : []), ...sent.map(item => item.id)])]);
  const bound = forCard(session.cardId, selected, omitted);
  for (const item of sent) if (!bound.entries.some(entry => entry.id === item.id && entry.what === item.what && entry.why === item.why))
    throw Error('Eine Entscheidung hat sich geändert. Prüfe den Auftrag erneut.');
  store.db.prepare('UPDATE manager_run_decisions SET selected=?, original=? WHERE session_id=?').run(selected, bound.version, sessionId);
}

/** Only the approved card context participates. This digest never includes a personal prompt or private rules. */
export function conflictVersion(db: Database.Database, projectId: string, cardId: string, runId: string) {
  return conflictBasis(db, projectId, cardId, runId).version;
}

/** An unresolved conflict blocks adoption itself, so a comparison must check
 * the run's receipt independently of that hold. */
export function conflictBasis(db: Database.Database, projectId: string, cardId: string, runId: string, member?: boolean) {
  const remote = db.prepare('SELECT original,hosted FROM manager_member_decisions WHERE run_id=?').get(runId) as
    { original: string; hosted: number | null } | undefined;
  const local = record(db, runId);
  const current = changes(db, projectId, false, remote?.hosted === 1)(cardId, local?.selected, local?.omitStyle, local?.session_id);
  const status = local && state(local, current);
  return { version: current.version, confirmed: member
    ? !!remote && remote.hosted !== null && remote.original === current.version
    : status === 'unchanged' || status === 'considered' };
}

/** A member run stays under the existing two-party supplement policy. Never send local decisions to a different device. */
export function rememberMemberDecisions(db: Database.Database, projectId: string, cardId: string, runId: string, hosted: boolean) {
  if (conflictBlocks(db, cardId)) throw Error('Team coordination needs review.');
  const { version } = changes(db, projectId, false, hosted)(cardId);
  db.prepare('INSERT INTO manager_member_decisions (run_id,original,hosted) VALUES (?,?,?)').run(runId, version, Number(hosted));
}

/** A private run cannot stand in for a team result. With no requirements on either side,
 * the team can still answer for a card finished by hand after sharing. */
export function localTeamDecisionState(db: Database.Database, projectId: string, cardId: string, runId: string) {
  if (conflictBlocks(db, cardId) || runSourceLost(db, runId, false)) return 'stale';
  const row = record(db, runId);
  if (!row) return 'current';
  const current = changes(db, projectId, false)(cardId, row.selected, row.omitStyle, row.session_id);
  if (row.scope === 'private' && current.scope !== 'closed' && row.original === '[]' && row.selected === '[]'
    && row.offered === null && current.version === '[]') return 'private';
  const status = state(row, current);
  return status === 'unchanged' || status === 'considered' ? 'current' : 'stale';
}

export function teamDecisionStale(db: Database.Database, projectId: string, cardId: string, runId: string, member: boolean): boolean {
  if (!member) return localTeamDecisionState(db, projectId, cardId, runId) !== 'current';
  if (conflictBlocks(db, cardId) || runSourceLost(db, runId, true)) return true;
  const row = db.prepare('SELECT original,hosted FROM manager_member_decisions WHERE run_id=?').get(runId) as
    { original: string; hosted: number | null } | undefined;
  if (!row) return false;
  // Older runs did not record the authority. Never deliver either list on that basis.
  return row.original !== changes(db, projectId, false, row.hosted === 1)(cardId).version ||
    row.hosted === null && row.original !== changes(db, projectId, false, true)(cardId).version;
}

export const MEMBER_REQUIREMENTS_CHANGED = 'A team decision, rule or source permission changed or could not be verified. Start a new run with the current requirements.';
export function requireMemberDecisions(db: Database.Database, projectId: string, cardId: string, runId: string) {
  if (teamDecisionStale(db, projectId, cardId, runId, true))
    throw Error(MEMBER_REQUIREMENTS_CHANGED);
}

type Version = ReturnType<ReturnType<typeof approved>>;
function state(row: RecordRow, current: Version) {
  if (row.scope !== current.scope || row.scope === 'closed') return 'unavailable';
  if (!row.offered && row.original === current.version) return 'unchanged';
  if (row.offered !== current.version) return 'waiting';
  return row.outcome ?? 'received';
}

function record(db: Database.Database, sessionId: string) {
  const row = db.prepare(`SELECT d.*,p.parts_json,p.left_json,p.told_json FROM manager_run_decisions d
    LEFT JOIN session_start_packages p ON p.session_id=d.session_id WHERE d.session_id=?`).get(sessionId) as LaunchRow | undefined;
  return row && launchStyle(row);
}

export function managerDecisionStale(store: StudioStore, sessionId: string): boolean {
  if (runSourceLost(store.db, sessionId, false)) return true;
  const row = record(store.db, sessionId);
  if (!row) return false;
  const session = store.session(sessionId);
  if (conflictBlocks(store.db, session.cardId)) return true;
  const status = state(row, approved(store, session.projectId)(session.cardId, row.selected, row.omitStyle, session.id));
  return status !== 'unchanged' && status !== 'considered';
}

/** A review, or a run in another folder, cannot vouch for the changes in this folder. */
function latestWriter(store: StudioStore, cardId: string) {
  const path = store.cardWorktree(cardId)?.path ?? null;
  return store.db.prepare(`SELECT s.id FROM sessions s LEFT JOIN run_proofs p ON p.session_id=s.id
    WHERE s.card_id=? AND (? IS NULL OR s.worktree_path=?) AND coalesce(p.only_reads,0)=0
      AND NOT EXISTS (SELECT 1 FROM local_unstarted_sessions u WHERE u.session_id=s.id)
    ORDER BY s.started_at DESC, s.rowid DESC LIMIT 1`).pluck().get(cardId, path, path) as string | undefined;
}

export function managerRevisionBlocker(store: StudioStore, cardId: string): string | null {
  if (conflictBlocks(store.db, cardId)) return 'Klärt zuerst die gemeinsame Entscheidung für diese Karten.';
  const writer = latestWriter(store, cardId);
  return writer && managerDecisionStale(store, writer)
    ? 'A decision, rule or source permission changed or could not be verified. Check the current requirement with the agent or start a new run before integrating.' : null;
}

export function requireCurrentManagerRevision(store: StudioStore, cardId: string) {
  const reason = managerRevisionBlocker(store, cardId);
  if (reason) throw Error(reason);
}

/** Existing test and review evidence belongs to a specific set of approved decisions. */
export function managerDecisionBasis(store: StudioStore, cardId: string): string[] {
  const writer = latestWriter(store, cardId);
  const row = writer ? record(store.db, writer) : undefined;
  const current = approved(store, store.card(cardId).projectId)(cardId, row?.selected, row?.omitStyle, writer);
  return current.version !== '[]' ? [hash([current.scope, current.version])] : [];
}

/** Only explicit, bounded decisions. A partial set could misrepresent an exception. */
export function managerDecisionText(store: StudioStore, cardId: string): string | null {
  const { entries } = approved(store, store.card(cardId).projectId)(cardId);
  if (entries.some(entry => entry.via !== 'direct')) return null;
  const text = entries.map(({ what }) => what).join('\n');
  return entries.length > 5 || text.length > 1200 || unsafe([text]) ? null : text;
}

/** Return a bounded status for the private manager. A receipt is no evidence about the code. */
export function decisionDeliveries(store: StudioStore, projectId: string) {
  if (!localProject(store, projectId)) return [];
  const latest = store.db.prepare(`SELECT d.*,p.parts_json,p.left_json,p.told_json, c.id AS card_id, c.title, s.state, a.name AS agent FROM manager_run_decisions d
    LEFT JOIN session_start_packages p ON p.session_id=d.session_id
    JOIN sessions s ON s.id=d.session_id JOIN cards c ON c.id=s.card_id AND c.project_id=s.project_id JOIN agents a ON a.id=s.agent_id
    WHERE c.project_id=? AND c.archived_at IS NULL AND c.completed_at IS NULL AND c.id NOT IN (SELECT card_id FROM local_card_trash)
    AND s.id=(SELECT l.id FROM sessions l LEFT JOIN run_proofs p ON p.session_id=l.id
      WHERE l.card_id=c.id AND coalesce(p.only_reads,0)=0
      AND NOT EXISTS (SELECT 1 FROM local_unstarted_sessions u WHERE u.session_id=l.id) ORDER BY l.started_at DESC, l.rowid DESC LIMIT 1)
    ORDER BY s.state='running' DESC, s.started_at DESC LIMIT 100`).all(projectId) as (LaunchRow & { card_id: string; title: string; state: string; agent: string })[];
  if (!latest.length) return [];
  const forCard = approved(store, projectId);
  return latest.flatMap(row => {
    const item = launchStyle(row);
    const status = runSourceLost(store.db, item.session_id, false) ? 'blocked' : state(item, forCard(item.card_id, item.selected, item.omitStyle, item.session_id));
    if (status === 'unchanged' || status === 'unavailable' || unsafe([item.title, item.agent])) return [];
    return [{ card: item.title.slice(0, 100), agent: item.agent.slice(0, 80), running: item.state === 'running', status,
      ...(status !== 'waiting' && { at: item.answered_at ?? item.read_at }) }];
  }).slice(0, 12);
}

/** The only parameters the caller controls are the action and an opaque receipt. Project, card and run are bound by the caller's live grant. */
export function exchangeManagerDecisions(store: StudioStore, sessionId: string, input: Record<string, unknown>) {
  return store.db.transaction(() => {
    const session = store.session(sessionId), card = store.card(session.cardId);
    const row = record(store.db, sessionId);
    if (!row?.left_json || runSourceLost(store.db, sessionId, false) || session.state !== 'running' || session.id !== store.latestSession(card.id)?.id || card.archivedAt
      || card.projectId !== session.projectId || (JSON.parse(row.left_json) as StartPartLeft[]).some(part => part.id === 'decisions' || part.id === 'rules' || part.id === 'design')
      || store.db.prepare('SELECT 1 FROM run_proofs WHERE session_id=? AND only_reads=1').get(sessionId)
      || store.db.prepare('SELECT 1 FROM local_card_trash WHERE card_id=?').get(card.id))
      throw Error('Decision updates unavailable.');
    const current = approved(store, card.projectId)(card.id, row.selected, row.omitStyle, sessionId);
    const status = state(row, current);
    if (status === 'unavailable') throw Error('Decision scope changed.');
    const now = new Date().toISOString();
    if (input.decisions === 'read' && Object.keys(input).length === 1) {
      if (status !== 'waiting' && status !== 'received') return { status };
      // Repeated reads must return the very same evidence and receipt.
      const shown = current.entries;
      if (shown.length > 5 || current.rules.join('\n').length > 30_000 || unsafe([...current.rules, current.design, current.style]) || shown.some(entry => entry.what.length + entry.why.length > 1400 || unsafe([entry.what, entry.why])))
        throw Error('Review these decisions in Branchloom.');
      const receipt = status === 'received' ? row.receipt! : randomUUID();
      if (status === 'waiting') store.db.prepare(`UPDATE manager_run_decisions SET original=?, offered=?, receipt=?, read_at=?, outcome=NULL, answered_at=NULL
        WHERE session_id=?`).run(row.original, current.version, receipt, now, sessionId);
      return { status: 'changed', receipt, version: hash(current.version),
        decisions: shown.map(({ what, why, via, key }) => ({ what, why, via, version: key })),
        projectRules: current.rules, design: current.design, style: current.style,
        supersedes: 'previous matching decisions, project rules, approved design and project style. Check possible impacts before continuing.', complete: true };
    }
    const { decisions, receipt, outcome } = input;
    if (decisions !== 'reply' || Object.keys(input).length !== 3 || status !== 'received' || !row.receipt || receipt !== row.receipt
      || (outcome === 'considered' && current.entries.some(entry => entry.via === 'possible' && !row.original.includes(entry.key)))
      || (outcome !== 'considered' && outcome !== 'question' && outcome !== 'blocked'))
      throw Error('Decision receipt missing, expired or already used.');
    store.db.prepare('UPDATE manager_run_decisions SET outcome=?, answered_at=? WHERE session_id=?').run(outcome, now, sessionId);
    return { status: outcome };
  }).immediate();
}
