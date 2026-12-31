import { conflictBlocks } from './team-conflict';
import { createHash, randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { isDecision, isReplaced, otherTags } from '../shared/decisions';
import { teamDecisions } from '../shared/team-decision';
import type { StartPackageReceipt, StartPartInfo, StartPartLeft } from '../shared/start-package';
import type { ChangedRequirement, RequirementChanges } from '../shared/integration-evidence';
import type { Session } from '../shared/types';
import { textHash } from './card-knowledge';
import { boardTexts, matchDecisions } from './decisions';
import { designContext } from './design-guide';
import { styleContext } from './project-style';
import { projectRules, talkRules } from './review-rules';
import { releasedRules } from './team-project-context';
import { installRunSourceAccess, runSourceLost } from './run-source-access';
import { clip, compact, unsafe } from './memory-passage';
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
      if (!db.prepare("SELECT 1 FROM pragma_table_info('manager_run_decisions') WHERE name='known'").get())
        db.exec('ALTER TABLE manager_run_decisions ADD COLUMN known TEXT');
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
      outcome TEXT CHECK(outcome IN ('considered','blocked','question')), answered_at TEXT, known TEXT
    );
    CREATE TABLE manager_member_decisions (
      run_id TEXT PRIMARY KEY REFERENCES team_member_runs(id) ON DELETE CASCADE,
      original TEXT NOT NULL, hosted INTEGER
    )`);
    // Older versions kept no decision versions. Compare future changes against the upgrade,
    // without inventing evidence of earlier delivery or changing completed runs.
    const projects = db.prepare('SELECT project_id FROM sessions UNION SELECT project_id FROM team_member_runs').pluck().all() as string[];
    const local = db.prepare(`INSERT INTO manager_run_decisions (session_id,scope,original,known)
      SELECT id,?,?,? FROM sessions WHERE card_id=? AND project_id=?`);
    const member = db.prepare(`INSERT INTO manager_member_decisions (run_id,original)
      SELECT id,? FROM team_member_runs WHERE card_id=? AND project_id=?`);
    for (const project of projects) {
      const current = approved(store, project);
      const cards = db.prepare('SELECT card_id FROM sessions WHERE project_id=? UNION SELECT card_id FROM team_member_runs WHERE project_id=?')
        .pluck().all(project, project) as string[];
      for (const card of cards) {
        // A style is optional. Only the saved launch can establish that it went along.
        const { scope, version, known } = current(card, { omitStyle: true });
        local.run(scope, version(), known(), card, project);
        member.run(version(), card, project);
      }
    }
  }).immediate();
}

const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
interface Change { id: string; what: string; why: string; /** When it was last saved. */ at: string; tags?: string[]; cards: readonly { id: string }[] }
interface RecordRow {
  session_id: string; scope: string; selected: string; original: string; offered: string | null; receipt: string | null;
  read_at: string | null; outcome: 'considered' | 'question' | 'blocked' | null; answered_at: string | null;
  known: string | null; omitStyle?: boolean;
}
/** What a run started from, only as fingerprints. */
interface Known {
  /** Each decision that shared a word with its card, even one that half the board uses. */
  seen: string[];
  /** What went along because of a single word. */
  told: string[];
  /** What the agent fetched later because of a single one. It stays a hint, because that says nothing about the result. */
  read: string[];
  /** The note or rule behind each of them, so that an edited one is not taken for a new one. */
  from: Record<string, string>;
}
const NOTHING: Known = { seen: [], told: [], read: [], from: {} };
const knownBy = (run?: { known?: string | null }) => run?.known ? { ...NOTHING, ...JSON.parse(run.known) as Partial<Known> } : null;
type Run = Partial<Pick<RecordRow, 'session_id' | 'selected' | 'original' | 'offered' | 'known' | 'omitStyle'>>;
/** Earlier receipts have one stamp for all rules together. */
const TOGETHER = '"rules:';
const short = (digest: string) => digest.slice(0, 16);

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
function privateChanges(db: Database.Database, projectId: string, replaced = false): Change[] {
  const rows = db.prepare(`SELECT n.id,n.title,n.body,n.updated_at AS at,n.tags_json,coalesce(d.cards_json,'[]') AS cards_json
    FROM notes n LEFT JOIN decision_details d ON n.id=d.note_id
    WHERE n.project_id=? AND n.tags_json<>'[]' ORDER BY n.rowid DESC`).all(projectId) as
    { id: string; title: string; body: string; at: string; tags_json: string; cards_json: string }[];
  return rows.flatMap(row => {
    const tags = JSON.parse(row.tags_json) as string[];
    if (replaced ? !isReplaced(tags) : !isDecision(tags) || isReplaced(tags)) return [];
    return [{ id: row.id, what: compact(row.title), why: row.body.trim(), at: row.at, tags: otherTags(tags),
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
  const decisions: Change[] = local ? privateChanges(db, projectId)
    : scope ? teamDecisions(teamDecisionMessages(db, projectId), () => true).current : [];
  // A team message can carry a shortened ID. Do not select either of two cards with the same prefix.
  const cards = !local && decisions.length ? db.prepare('SELECT id FROM cards WHERE project_id=?').pluck().all(projectId) as string[] : [];
  const own = local ? projectRules(db, projectId).filter(rule => rule.enabled) : [];
  const rules = local ? own.map(rule => rule.body) : scope ? releasedRules(db, projectId, hosted) : [];
  const guide = db.prepare('SELECT approved_json FROM project_design_guides WHERE project_id=?').pluck().get(projectId) as string | null;
  const design = guide && scope ? designContext(JSON.parse(guide), local ? null : scope) : '';
  const stamp = (text: string) => createHash('sha256').update(text).digest('hex');
  const together = (list: string[]) => list.length ? ['rules:' + stamp(rulesPart(list, list.length, local ? 'from the user' : 'from its owner').text)] : [];
  // The place of a rule in the list says nothing about what holds.
  const each = [...new Set(rules)].map(rule => 'rule:' + stamp(rule));
  // Nobody would see the hint for such a rule in a shared project, so there it counts like any other.
  const talk = local ? talkRules(db, projectId) : new Set<string>();
  const isTalk = (key: string) => key.startsWith('rule:') && talk.has(key.slice(5));
  const talkBodies = rules.filter(rule => talk.has(stamp(rule)));
  /** The rules in the form of a saved version, and what differs only in how the agent writes to the person. */
  const ruleKeys = (saved: string) => {
    if (saved === TOGETHER) return { keys: together(rules.filter(rule => !talkBodies.includes(rule))), came: [], went: [] };
    if (saved.includes(TOGETHER)) {
      // One stamp for all of them. What was added since stands in front, so leave out the newest ones until it fits.
      for (let count = 0; count <= talkBodies.length; count++) {
        const later = talkBodies.slice(0, count), keys = together(rules.filter(rule => !later.includes(rule)));
        if (keys.length ? saved.includes(keys[0]!) : false) return { keys, came: later.map(rule => 'rule:' + stamp(rule)), went: [] };
      }
      return { keys: together(rules), came: [], went: [] };
    }
    const had = saved ? (JSON.parse(saved) as string[]).filter(isTalk) : each.filter(isTalk);
    return { keys: [...each.filter(key => !isTalk(key)), ...had], came: each.filter(key => isTalk(key) && !had.includes(key)), went: had.filter(key => !each.includes(key)) };
  };
  let board: string[] | undefined;
  return (cardId: string, run: Run = {}) => {
    const style = scope && !run.omitStyle ? styleContext({ db }, projectId, cardId) : '';
    const sent = new Set(JSON.parse(run.selected ?? '[]') as string[]);
    const start = knownBy(run);
    const linked = decisions.map(item => ({ ...item, digest: hash([item.id, item.what, item.why]), cards: item.cards.flatMap(({ id }) => {
      if (local) return [id];
      const hits = id.length >= 8 ? cards.filter(key => key.startsWith(id)) : [];
      return hits.length === 1 ? hits : [];
    }) }));
    const upstream = linked.some(item => !item.cards.includes(cardId)) ? prerequisites(db, projectId, cardId, run.session_id) : new Set([cardId]);
    const other = linked.filter(item => !item.cards.some(id => upstream.has(id)));
    const card = other.length ? db.prepare('SELECT title,description,labels_json,planning_area,next_step FROM cards WHERE project_id=? AND id=?')
      .get(projectId, cardId) as { title: string; description: string; labels_json: string; planning_area: string; next_step: string } | undefined : undefined;
    // A topic hit is a reason to check, never an instruction or permission.
    const find = (items: typeof other, texts: readonly string[]) => card ? matchDecisions(items.map(item => ({ ...item, cards: [] })),
      { ...card, id: cardId, labels: JSON.parse(card.labels_json), planningArea: card.planning_area, nextStep: card.next_step }, '', texts) : [];
    const shared = new Map(find(other, []).map(({ item, words }) => [item.id, short(hash([item.digest, words]))]));
    const matches = new Map(shared.size ? find(other.filter(item => shared.has(item.id)), board ??= boardTexts({ db }, projectId)).map(match => [match.item.id, match]) : []);
    const near: (typeof linked[number] & { words: string[] })[] = [];
    const entries = linked.flatMap(item => {
      const { id, cards, digest } = item, match = matches.get(id), words = match?.words ?? [], held = 'possible:' + digest;
      let via = cards.includes(cardId) ? 'direct' as const : cards.some(key => upstream.has(key)) ? 'prerequisite' as const
        // A match that this run answers for stays one, whatever else came onto the board.
        : sent.has(id) || run.original?.includes(held) || run.offered?.includes(held) ? 'possible' as const : null;
      if (!via && match) {
        // A single word proves no connection. The person sees it before anything is taken over. Nobody would in a shared project.
        const single = match.near && local;
        // The agent was given it. Or that one word was there at the start already, and only the board around them changed.
        const before = start?.told.includes(short(digest)) || single && start?.seen.includes(shared.get(id)!);
        if (!before && single) near.push({ ...item, words });
        else if (!before) via = 'possible';
      }
      return via ? [{ ...item, key: (via === 'direct' ? '' : via + ':') + digest, via, words }] : [];
    });
    const all = new Map(linked.map(item => [short(item.digest), item])), answered = new Set(entries.map(entry => entry.id));
    const from = Object.fromEntries([...own.map(({ id, body }) => [short(stamp(body)), id]),
      ...linked.filter(({ id }) => answered.has(id) || shared.has(id)).map(({ id, digest }) => [short(digest), id])]) as Known['from'];
    const rest = [...(design ? ['design:' + stamp(design)] : []), ...(style ? ['style:' + stamp(style)] : []), ...entries.map(entry => entry.key)];
    return { scope: scope ?? 'closed', entries, near, rules, talkBodies, design, style, all, from,
      /** What the run got because of a single word and what no longer holds. `now` is what it reads instead, unless that stands above anyway. */
      gone: [...new Set([...start?.told ?? [], ...start?.read ?? []])].filter(key => !all.has(key)).map(key => ({ key, now: linked.find(item => item.id === start!.from[key]) }))
        .filter(({ now }) => !now || !answered.has(now.id) && !near.some(item => item.id === now.id)),
      /** In the form of a saved one, so that the two can be compared. A rule only about the talk is in it when the saved one has it. */
      version: (saved = '') => JSON.stringify([...ruleKeys(saved).keys, ...rest].sort()),
      talk: (saved: string) => { const { came, went } = ruleKeys(saved); return { came, went }; },
      known: (told: string[] = [], before?: Known) => JSON.stringify({ seen: [...shared.values()].filter(key => !before || before.seen.includes(key)), told,
        read: before?.read ?? [], from: { ...before?.from, ...from } } satisfies Known) };
  };
}

/** An unconfirmed chat proposal, a similarity hit or an ordinary answer is never a new order. */
export function rememberManagerDecisions(store: StudioStore, session: Pick<Session, 'id' | 'projectId' | 'cardId'>) {
  // The final package may still leave out the optional style for this particular start.
  const { scope, version, known } = approved(store, session.projectId)(session.cardId, { omitStyle: true });
  store.db.prepare('INSERT INTO manager_run_decisions (session_id,scope,original,known) VALUES (?,?,?,?)').run(session.id, scope, version(), known());
}

/** Keep the IDs of decisions matched only by the user's own task. Never persist the task here. */
export function bindDecisionSources(store: StudioStore, sessionId: string, thread: string | null,
  sent: { id: string; what: string; why: string; near?: true }[], refreshed?: 'sent' | 'removed', start?: Pick<StartPackageReceipt, 'parts' | 'left'> & { styleWithdrawn?: boolean }) {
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
  // A message with the decisions replaces what the conversation went by. Any other goes on with it.
  const before = { original: refreshed ? undefined : earlier?.offered ?? earlier?.original, known: earlier?.known, omitStyle: omitted };
  const current = forCard(session.cardId, { ...before, selected: prior });
  const priorStyle = earlier && styleKey(earlier.offered ?? earlier.original);
  const checksStyle = !!thread || !start || start.parts.length > 0;
  const currentStyle = styleKey(current.version());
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
    const decisions = (version: string) => (JSON.parse(version) as string[]).filter(key => !/^(rules?|design|style):/.test(key));
    const complete = refreshed === 'removed' ? current.entries.length === 0 && !sent.length
      : refreshed === 'sent' && sent.length > 0 && current.entries.every(entry => sent.some(item =>
        entry.id === item.id && entry.what === item.what && entry.why === item.why && compact(item.why).length <= 300));
    if (earlier.scope !== current.scope || (earlier.offered && earlier.outcome !== 'considered')
      || !complete && hash(decisions(earlier.offered ?? earlier.original)) !== hash(decisions(current.version())))
      throw Error('Eine Entscheidung zum Gespräch hat sich geändert. Prüfe den Auftrag und starte einen neuen Lauf.');
  }
  if (!sent.length && !earlier && !style) return;
  const keys = new Map(sent.map(item => [item, short(hash([item.id, item.what, item.why]))]));
  if ([...keys.values()].some(key => !current.all.has(key))) throw Error('Eine Entscheidung hat sich geändert. Prüfe den Auftrag erneut.');
  // In a shared project a single word still counts like any other match.
  const single = sent.filter(item => item.near && current.scope === 'private');
  const selected = JSON.stringify([...new Set([...(prior ? JSON.parse(prior) as string[] : []), ...sent.filter(item => !single.includes(item)).map(item => item.id)])]);
  const bound = forCard(session.cardId, { ...before, selected });
  // What the conversation was never told stays open, whatever the board looked like at that time.
  const went = earlier && (refreshed ? { ...NOTHING, seen: knownBy(earlier)?.seen ?? [] } : knownBy(earlier) ?? NOTHING);
  store.db.prepare('UPDATE manager_run_decisions SET selected=?, original=?, known=? WHERE session_id=?')
    .run(selected, bound.version(), bound.known([...went?.told ?? [], ...single.map(item => keys.get(item)!)], went), sessionId);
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
  const forCard = changes(db, projectId, false, remote?.hosted === 1);
  const status = local && state(local, forCard(cardId, local));
  // Conflicts from before carry this stamp. It keeps its form and says nothing about a run.
  return { version: forCard(cardId, local && { selected: local.selected, omitStyle: local.omitStyle, session_id: local.session_id }).version(TOGETHER),
    confirmed: member ? !!remote && remote.hosted !== null && remote.original === forCard(cardId, remote).version(remote.original)
      : status === 'unchanged' || status === 'considered' };
}

/** A member run stays under the existing two-party supplement policy. Never send local decisions to a different device. */
export function rememberMemberDecisions(db: Database.Database, projectId: string, cardId: string, runId: string, hosted: boolean) {
  if (conflictBlocks(db, cardId)) throw Error('Team coordination needs review.');
  const { version } = changes(db, projectId, false, hosted)(cardId);
  db.prepare('INSERT INTO manager_member_decisions (run_id,original,hosted) VALUES (?,?,?)').run(runId, version(), Number(hosted));
}

/** A private run cannot stand in for a team result. With no requirements on either side,
 * the team can still answer for a card finished by hand after sharing. */
export function localTeamDecisionState(db: Database.Database, projectId: string, cardId: string, runId: string) {
  if (conflictBlocks(db, cardId) || runSourceLost(db, runId, false)) return 'stale';
  const row = record(db, runId);
  if (!row) return 'current';
  const current = changes(db, projectId, false)(cardId, row);
  if (row.scope === 'private' && current.scope !== 'closed' && row.original === '[]' && row.selected === '[]'
    && row.offered === null && current.version() === '[]') return 'private';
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
  const differs = (hosted: boolean) => row.original !== changes(db, projectId, false, hosted)(cardId, row).version(row.original);
  return differs(row.hosted === 1) || row.hosted === null && differs(true);
}

export const MEMBER_REQUIREMENTS_CHANGED = 'A team decision, rule or source permission changed or could not be verified. Start a new run with the current requirements.';
export function requireMemberDecisions(db: Database.Database, projectId: string, cardId: string, runId: string) {
  if (teamDecisionStale(db, projectId, cardId, runId, true))
    throw Error(MEMBER_REQUIREMENTS_CHANGED);
}

type Version = ReturnType<ReturnType<typeof approved>>;
function state(row: RecordRow, current: Version) {
  if (row.scope !== current.scope || row.scope === 'closed') return 'unavailable';
  if (!row.offered && row.original === current.version(row.original)) return 'unchanged';
  if (!row.offered || row.offered !== current.version(row.offered)) return 'waiting';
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
  const status = state(row, approved(store, session.projectId)(session.cardId, row));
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
  const current = approved(store, store.card(cardId).projectId)(cardId, row ?? { session_id: writer });
  // A hint that came later was not part of what somebody looked at. Without one the form stays, so that earlier evidence still counts.
  const version = current.version(row ? row.offered ?? row.original : TOGETHER), hints = row ? [...current.near.map(item => short(item.digest)), ...current.gone.map(item => item.key)].sort() : [];
  return version !== '[]' || hints.length ? [hash([current.scope, version, ...(hints.length ? [hints] : [])])] : [];
}

/** The words of a decision that no longer holds, as long as a note or message still has them. */
function former(db: Database.Database, projectId: string, local: boolean) {
  let old: [string, string][] | undefined;
  return (digest: string) => (old ??= (local ? privateChanges(db, projectId, true) : teamDecisions(teamDecisionMessages(db, projectId), () => true).replaced)
    .map(({ id, what, why }) => [hash([id, what, why]), what])).find(([key]) => key.startsWith(digest))?.[1];
}

/** Released once more since, which the run knew nothing about. It stays held back, because it went by a release that was taken back. */
function releasedAgain(db: Database.Database, run: string) {
  const lost = db.prepare(`SELECT c.title,c.description,k.text_hash AS hash FROM run_reference_access r
    LEFT JOIN card_knowledge k ON k.id=r.source_id LEFT JOIN cards c ON c.id=k.id AND c.archived_at IS NULL
    WHERE r.run_id=? AND r.member=0 AND r.withdrawn=1`).all(run) as { title: string | null; description: string; hash: string | null }[];
  return lost.every(({ title, description, hash }) => title !== null && hash === textHash({ title, description }));
}

/** What is different now from what the run behind the result of this card started with, in the words that a person saved.
 * As long as `changed` is empty, `requireCurrentManagerRevision` lets it go on. */
export function requirementChanges(store: StudioStore, cardId: string): RequirementChanges {
  const { db } = store, { projectId } = store.card(cardId), writer = latestWriter(store, cardId);
  const changed: ChangedRequirement[] = writer && runSourceLost(db, writer, false) ? [{ kind: 'source', change: releasedAgain(db, writer) ? 'changed' : 'gone' }] : [];
  const row = writer ? record(db, writer) : undefined;
  if (!row || conflictBlocks(db, cardId)) return { changed, nearby: [] };
  const local = localProject(store, projectId), current = approved(store, projectId)(cardId, row), status = state(row, current);
  if (row.scope !== current.scope) return { changed: [...changed, { kind: 'project', change: 'changed' }], nearby: [] };
  const words = (text = '') => !text || unsafe([text]) ? {} : { text: clip(compact(text), 200) };
  const title = db.prepare('SELECT title FROM cards WHERE id=?').pluck();
  const names = (cards: readonly string[]) => cards.filter(id => id !== cardId).flatMap(id => title.get(id) as string | undefined ?? []);
  const earlier = former(db, projectId, local), { from } = knownBy(row) ?? NOTHING;
  // A conversation that only went on may not have been told since, so its beginning is what counts.
  const began = Date.parse(db.prepare(`SELECT min(started_at) FROM sessions WHERE id=@run
    OR card_id=@cardId AND codex_thread_id=(SELECT codex_thread_id FROM sessions WHERE id=@run)`).pluck().get({ run: writer, cardId }) as string);
  const original = JSON.parse(row.original) as string[], left = new Set<string>();
  /** It was edited since the run got it. */
  const edited = new Set(Object.entries(from).flatMap(([key, id]) => current.all.has(key) || current.from[key] ? [] : [id]));
  const decision = ({ id, digest, what, cards, at, key, via, words: shared = [] }: Version['near'][number] & Partial<Version['entries'][number]>): ChangedRequirement => ({ kind: 'decision',
    change: key && original.includes(key) ? 'again' : left.has(short(digest)) ? 'moved' : edited.has(id) ? 'changed'
      // One from before came to this card in another way, for example with a label.
      : Date.parse(at) < began ? 'moved' : 'new', ...words(what), ...(via && { via }),
    ...(names(cards).length > 0 && { cards: names(cards) }), ...(shared.length > 0 && { words: shared }) });
  /** What is gone and left no words behind is said once. */
  const once = (items: ChangedRequirement[]) => items.filter((item, at) => item.text || items.findIndex(other => !other.text) === at);
  // What the agent last answered for, or read before the person took it back.
  const saved = row.offered && (row.outcome === 'considered' || row.original === current.version(row.original)) ? row.offered : row.original;
  const isRule = (key: string) => key.startsWith('rule:'), rule = (key: string) => key.slice(5, 21);
  const ruleChanges = (came: string[], went: string[]): ChangedRequirement[] => {
    if (!came.length && !went.length) return [];
    // One that was switched off is still in the list.
    const rules = new Map([...current.rules, ...projectRules(db, projectId).map(({ body }) => body)].map(body => ['rule:' + createHash('sha256').update(body).digest('hex'), body]));
    const ids = came.map(key => current.from[rule(key)]);
    return [...came.map((key, at): ChangedRequirement => ({ kind: 'rule', change: original.includes(key) ? 'again' : edited.has(ids[at]!) ? 'changed' : 'new', ...words(rules.get(key)) })),
      ...once(went.filter(key => !(from[rule(key)] && ids.includes(from[rule(key)]))).map(key => ({ kind: 'rule', change: 'gone', ...words(rules.get(key)) })))];
  };
  if (status !== 'unchanged' && status !== 'considered') {
    const before = JSON.parse(saved) as string[], now = JSON.parse(current.version(saved)) as string[];
    const added = now.filter(key => !before.includes(key)), removed = before.filter(key => !now.includes(key));
    changed.push(...ruleChanges(added.filter(isRule), removed.filter(isRule)));
    for (const kind of ['rules', 'design', 'style'] as const) {
      const came = added.some(key => key.startsWith(kind + ':')), went = removed.some(key => key.startsWith(kind + ':'));
      if (came || went) changed.push({ kind: kind === 'rules' ? 'rule' : kind, change: came && went ? 'changed' : came ? 'new' : 'gone' });
    }
    for (const key of removed) if (!/^(?:rules?|design|style):|^unknown$/.test(key)) left.add(short(key.replace(/^(?:prerequisite|possible):/, '')));
    changed.push(...current.entries.filter(({ key }) => added.includes(key)).map(decision), ...once([...left].flatMap((key): ChangedRequirement[] => {
      const now = current.all.get(key) ?? [...current.all.values()].find(item => item.id === from[key]);
      if (!now) return [{ kind: 'decision', change: 'gone', ...words(earlier(key)) }];
      return current.entries.some(entry => entry.id === now.id) ? [] : [decision({ ...now, words: [] })];
    })));
    if (!changed.length) changed.push({ kind: 'unknown', change: 'changed' });
  }
  const { came, went } = current.talk(saved);
  return { changed, nearby: [...current.near.map(item => decision({ ...item, via: 'possible' })),
    ...once(current.gone.map(({ key, now }) => now ? decision({ ...now, words: [] }) : { kind: 'decision', change: 'gone', ...words(earlier(key)) })),
    ...ruleChanges(came, went).map(item => ({ ...item, talkOnly: true as const }))] };
}

/** Only explicit, bounded decisions. A partial set could misrepresent an exception. */
export function managerDecisionText(store: StudioStore, cardId: string): string | null {
  const { entries, near } = approved(store, store.card(cardId).projectId)(cardId);
  if (near.length || entries.some(entry => entry.via !== 'direct')) return null;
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
    const status = runSourceLost(store.db, item.session_id, false) ? 'blocked' : state(item, forCard(item.card_id, item));
    if (status === 'unchanged' || status === 'unavailable' || unsafe([item.title, item.agent])) return [];
    return [{ card: item.title.slice(0, 100), agent: item.agent.slice(0, 80), running: item.state === 'running', status,
      ...(status !== 'waiting' && { at: item.answered_at ?? item.read_at }) }];
  }).slice(0, 12);
}

/** For a working agent. These prove no connection, so they neither stop it nor ask for a receipt. The same goes for rules about how it writes
 * to the person: once one of them is new or gone since `saved`, it gets all that hold now. */
function nearbyDecisions(store: StudioStore, projectId: string, { near, gone, talk, talkBodies }: Version, saved?: string) {
  const sent = near.filter(({ what, why }) => what.length + why.length <= 1400 && !unsafe([what, why])).slice(0, 5);
  const earlier = former(store.db, projectId, localProject(store, projectId));
  const withdrawn = gone.slice(0, 5).map(({ key, now }) => { const text = now?.what ?? earlier(key);
    return !text || unsafe([text]) ? 'One of the decisions this run was given. Its text is no longer saved.' : now ? `One of the decisions this run was given. It now reads: ${text}` : text; });
  const decisions = near.length + gone.length, { came, went } = saved ? talk(saved) : { came: [], went: [] };
  const talkRules = came.length + went.length > 0 && talkBodies.filter(body => !unsafe([body]));
  const more = decisions - sent.length - withdrawn.length + (talkRules ? talkBodies.length - talkRules.length : 0);
  return { sent: sent.map(item => short(item.digest)), answer: (decisions > 0 || talkRules) && {
    ...(sent.length > 0 && { nearby: sent.map(({ what, why, words }) => ({ what, why, sharedWords: words })) }), ...(withdrawn.length > 0 && { withdrawn }), ...(talkRules && { talkRules }),
    nearbyNote: [decisions > 0 && 'These share only one word with this card. Follow a nearby decision if your work touches its subject, no longer follow a withdrawn one, otherwise go on. No reply is needed. If you cannot tell whether it applies, say so in your final message.',
      talkRules && 'talkRules are all project rules about how you write to the user. They replace the earlier ones from now on and change nothing about your task. No reply is needed.',
      more > 0 && `${more} more can only be seen in Branchloom. Ask the user in your final message to check them there.`].filter(Boolean).join(' ') } };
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
    const current = approved(store, card.projectId)(card.id, row);
    const status = state(row, current);
    if (status === 'unavailable') throw Error('Decision scope changed.');
    const now = new Date().toISOString();
    if (input.decisions === 'read' && Object.keys(input).length === 1) {
      const answers = status !== 'waiting' && status !== 'received';
      const { sent, answer: nearby } = nearbyDecisions(store, card.projectId, current, answers ? row.offered ?? row.original : undefined), known = knownBy(row) ?? NOTHING;
      // When one of them no longer holds, the agent and the person have to hear of it.
      store.db.prepare('UPDATE manager_run_decisions SET known=? WHERE session_id=?')
        .run(JSON.stringify({ ...known, read: [...new Set([...known.read, ...sent])], from: { ...known.from, ...current.from } } satisfies Known), sessionId);
      if (answers) return { status, ...nearby };
      // Repeated reads must return the very same evidence and receipt.
      const shown = current.entries;
      if (shown.length > 5 || current.rules.join('\n').length > 30_000 || unsafe([...current.rules, current.design, current.style]) || shown.some(entry => entry.what.length + entry.why.length > 1400 || unsafe([entry.what, entry.why])))
        throw Error('Review these decisions in Branchloom.');
      const receipt = status === 'received' ? row.receipt! : randomUUID(), offered = status === 'received' ? row.offered! : current.version();
      if (status === 'waiting') store.db.prepare(`UPDATE manager_run_decisions SET original=?, offered=?, receipt=?, read_at=?, outcome=NULL, answered_at=NULL
        WHERE session_id=?`).run(row.original, offered, receipt, now, sessionId);
      return { status: 'changed', receipt, version: hash(offered),
        decisions: shown.map(({ what, why, via, key }) => ({ what, why, via, version: key })),
        projectRules: current.rules, design: current.design, style: current.style,
        supersedes: 'previous matching decisions, project rules, approved design and project style. Check possible impacts before continuing.', complete: true, ...nearby };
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
