import type Database from 'better-sqlite3';
import { FULL_CARD_DIFF, type DiffPicture, type ExpandCardDiff, type ExpandedCardDiff, type CardDiffView } from '../shared/diff-review';
import { finishedColumnName } from '../shared/review-destination';
import { isTodoColumn } from '../shared/queue-route';
import type { OwnTakeBackTarget, TakeBackConsent, TakeBackLook, TakeBackTest, TakeBackWay, TakenBack } from '../shared/take-back';
import { mayNotMove } from './adopted-card';
import { checkedDiffView } from './diff-review';
import { worktreeRepositoryKey } from './git-worktree';
import { configuredScript, integrationScriptDefinition } from './integration-evidence';
import { archiveIntegrationResult } from './integration-result-history';
import { cardFingerprint, finishCard, integrationQueue } from './integration-queue';
import { cardSessionOccupied } from './local-session-occupancy';
import { runDependencyRows } from './parallel-runs';
import { latestCardRun } from './phase-rules';
import { contains, gitIn, line, type Git } from './project-git';
import { assertProjectCanStart } from './project-pause';
import type { StudioStore } from './store';
import { rejoinCard, settleCard, subject, type TakeBackRow } from './taken-back';
import { expandWithout, folderOccupied, lookWithout, moveWithout, picturesWithout, stepWith, TAKE_BACK_MOVED, testWithout, type Change, type Span } from './without-change';

/** The line of a card as it was when the result came into the project. */
interface ItemRow { id: number; project_id: string; card_id: string; repository_key: string; target_branch: string; source_head: string; target_head: string; state: string; preview_token: string | null; updated_at: string }

/** The way the project went with the result of one card. Several cards that were adopted together share one line in the queue. */
function spanOf(db: Database.Database, git: Git, item: ItemRow): Span {
  const cards = item.preview_token && db.prepare('SELECT cards FROM integration_batches WHERE id = ?').pluck().get(item.preview_token) as string | undefined;
  const own = cards && (JSON.parse(cards) as { cardId: string; sourceHead: string }[]).find(card => card.cardId === item.card_id)?.sourceHead;
  return own ? stepWith(git, own, item.target_head, item.source_head) : [item.target_head, item.source_head];
}

interface Found { way: TakeBackWay; span: Span; item: ItemRow; row?: TakeBackRow }
/** What a click on this card would do. The newest result decides, and one that left the project can come back. */
function find(store: StudioStore, git: Git, cardId: string): Found | null {
  const item = store.db.prepare('SELECT * FROM integration_items WHERE card_id = ?').get(cardId) as ItemRow | undefined;
  if (item?.state === 'integrated') return { way: 'back', span: spanOf(store.db, git, item), item };
  const row = store.db.prepare('SELECT * FROM take_backs WHERE card_id = ? ORDER BY id DESC LIMIT 1').get(cardId) as TakeBackRow | undefined;
  return !item && row?.state === 'back' ? { way: 'again', span: [row.left_before, row.left_after], item: JSON.parse(row.item_json) as ItemRow, row } : null;
}

/** Cards that were planned to follow this one and came into the project after it. */
function neededBy(store: StudioStore, item: ItemRow) {
  const later = store.db.prepare(`SELECT DISTINCT c.id, c.title FROM cards c JOIN integration_items i ON i.card_id = c.id AND i.state = 'integrated' AND i.id <> @item AND i.updated_at >= @at
    WHERE c.project_id = @project ORDER BY i.id`)
    .all({ item: item.id, at: item.updated_at, project: item.project_id }) as { id: string; title: string }[];
  const ids = later.map(card => card.id);
  // Keep the original warning as well: a later split cannot erase an earlier consumer.
  const required = new Set([...runDependencyRows(store, ids, true), ...runDependencyRows(store, ids)]
    .filter(link => !link.hold_only && link.prerequisite_id === item.card_id).map(link => link.child_card_id));
  return later.filter(card => required.has(card.id));
}

/** The report of a run in Roblox Studio stands in its output. Its changes are in the game and not in Git. */
const changedGame = (db: Database.Database, cardId: string) => (db.prepare("SELECT output FROM sessions WHERE card_id = ? AND output LIKE '%[Roblox Studio, „%'").pluck().all(cardId) as string[])
  .some(output => /\[Roblox Studio, „[^\r\n]*“: (?:ein Skript|\d+ Skripte|direkt im Spiel)/.test(output));

interface Mine extends Change { item: ItemRow; row?: TakeBackRow }
function changeOf(store: StudioStore, { projectId, cardId }: OwnTakeBackTarget): Mine | null {
  const { db } = store;
  if (store.card(cardId).projectId !== projectId) throw new Error('Card belongs to another project');
  // A step that was interrupted is settled first.
  integrationQueue(store, projectId);
  if (!db.prepare("SELECT 1 FROM integration_items WHERE card_id = @id AND state = 'integrated' UNION ALL SELECT 1 FROM take_backs WHERE card_id = @id").get({ id: cardId })) return null;
  const root = line(gitIn(store.project(projectId).path), 'rev-parse', '--show-toplevel'), found = find(store, gitIn(root), cardId);
  if (!found || worktreeRepositoryKey(root) !== found.item.repository_key) return null;
  const { way, span, item, row } = found, back = way === 'back', key = item.repository_key;
  return { root, way, span, item, row, branch: item.target_branch, name: [cardId, item.id], studio: back && changedGame(db, cardId), needed: back ? neededBy(store, item) : [],
    earlier: back && !!db.prepare(`SELECT 1 FROM integration_result_history h WHERE h.card_id = ? AND NOT EXISTS (SELECT 1 FROM take_backs t WHERE t.item_id = h.item_id AND t.state IN ('back', 'again'))`).get(cardId),
    later: (git, commits) => [
      ...(db.prepare("SELECT * FROM take_backs WHERE repository_key = ? AND state IN ('back', 'again')").all(key) as TakeBackRow[]).filter(row => commits.has(row.left_after))
        .flatMap(row => [{ span: [row.left_before, row.left_after] as const }, ...row.state === 'back' ? [{ span: [row.undone_before, row.undone_after] as const }] : []]),
      ...(db.prepare("SELECT * FROM integration_items WHERE repository_key = ? AND state = 'integrated' AND id <> ?").all(key, item.id) as ItemRow[])
        .filter(other => commits.has(other.source_head)).map(other => ({ card: { id: other.card_id, title: store.card(other.card_id).title }, span: spanOf(db, git, other) }))],
    occupied: () => cardSessionOccupied(db, cardId) || folderOccupied(db, root),
    busy: () => !!db.prepare("SELECT 1 FROM integration_items WHERE repository_key = ? AND state = 'integrating'").get(key),
    script(git, tree) {
      const script = configuredScript(store, projectId);
      try { return script && integrationScriptDefinition(git(['cat-file', 'blob', `${tree}:package.json`]).output, script) ? script : null; } catch { return null; }
    } };
}
const known = (store: StudioStore, input: OwnTakeBackTarget): Mine => changeOf(store, input) ?? (() => { throw new Error(TAKE_BACK_MOVED); })();

/** What a click would do now, or `null` when nothing of this card is in the project. */
export function lookAtTakeBack(store: StudioStore, input: OwnTakeBackTarget & { view?: CardDiffView }): TakeBackLook | null {
  const change = changeOf(store, input);
  return change && lookWithout(change, checkedDiffView(input.view ?? FULL_CARD_DIFF, ['base']), ({ look }) => look);
}
export const expandTakeBack = (store: StudioStore, input: OwnTakeBackTarget & Omit<ExpandCardDiff, 'cardId'>): ExpandedCardDiff => expandWithout(known(store, input), input);
export const picturesOfTakeBack = (store: StudioStore, input: OwnTakeBackTarget & Omit<ExpandCardDiff, 'cardId'>): DiffPicture[] => picturesWithout(known(store, input), input);
export const testTakeBack = async (store: StudioStore, input: OwnTakeBackTarget & { token: string }): Promise<TakeBackTest> => testWithout(known(store, input), input.token);

interface Given {
  /** The branch went from one commit to the other. */
  moved?: (root: string, before: string, after: string) => void;
  beforeGit?: () => void; afterGit?: () => void;
}
export function takeBack(store: StudioStore, input: OwnTakeBackTarget & TakeBackConsent, given: Given = {}): TakenBack {
  assertProjectCanStart(store, input.projectId);
  const { db } = store, change = known(store, input), { way, span, item, row, branch } = change;
  const commit = moveWithout(change, input, subject(store.card(input.cardId).title), (head, next) => {
    const at = new Date().toISOString();
    const id = row?.id ?? Number(db.prepare(`INSERT INTO take_backs (project_id, card_id, item_id, repository_key, target_branch, undone_before, undone_after, left_before, left_after, next_before, next_after, item_json, state, owner_pid, at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'leaving', ?, ?)`).run(input.projectId, input.cardId, item.id, item.repository_key, branch, ...span, head, next, head, next, JSON.stringify(item), process.pid, at).lastInsertRowid);
    if (row) db.prepare("UPDATE take_backs SET state = 'returning', next_before = ?, next_after = ?, owner_pid = ?, at = ? WHERE id = ?").run(head, next, process.pid, at, id);
    given.beforeGit?.();
    return () => { given.afterGit?.(); return settle(store, id, given); };
  });
  return { way, branch, commit, column: store.column(store.card(input.cardId).columnId).name };
}

/** Writes down what Git did. Says whether the project moved. */
function settle(store: StudioStore, id: number, given: Given): boolean {
  const { db } = store, row = db.prepare('SELECT * FROM take_backs WHERE id = ?').get(id) as TakeBackRow;
  if (row.state === 'back' || row.state === 'again') return true;
  const path = store.project(row.project_id).path, git = gitIn(path);
  if (!contains(git, row.next_after, `refs/heads/${row.target_branch}`)) {
    if (row.state === 'leaving') db.prepare('DELETE FROM take_backs WHERE id = ?').run(id);
    else db.prepare("UPDATE take_backs SET state = 'back', owner_pid = NULL WHERE id = ?").run(id);
    return false;
  }
  // The upload has to know the adoption itself before its line goes away.
  try { given.moved?.(path, row.next_before, row.next_after); } catch { /* The next adoption takes it along. */ }
  db.transaction(() => { if (row.state === 'leaving') leave(store, row); else comeBack(store, row); }).immediate();
  if (row.state === 'leaving') rejoinCard(store, row.card_id); else settleCard(store, row);
  return true;
}

function leave(store: StudioStore, row: TakeBackRow): void {
  const { db } = store, item = integrationQueue(store, row.project_id).find(entry => entry.id === row.item_id);
  if (item) {
    archiveIntegrationResult(store, item, row.repository_key);
    reopen(store, row);
    db.prepare('DELETE FROM integration_items WHERE id = ?').run(row.item_id);
  }
  db.prepare("UPDATE take_backs SET state = 'back', owner_pid = NULL WHERE id = ?").run(row.id);
}
/** The same result as another adoption, so the rest of the app reads it like every other one. */
function comeBack(store: StudioStore, row: TakeBackRow): void {
  const { db } = store, at = new Date().toISOString(), old = JSON.parse(row.item_json) as Record<string, unknown>;
  const next: Record<string, unknown> = { ...old, target_head: row.next_before, source_head: row.next_after, integrated_head: row.next_after, card_fingerprint: cardFingerprint(store, row.card_id),
    preview_token: null, state: 'integrated', reason: null, created_at: at, updated_at: at, owner_pid: null, approval_mode: 'manual', review_mode: null };
  delete next.id;
  const columns = Object.keys(next);
  const { lastInsertRowid } = db.prepare(`INSERT INTO integration_items (${columns.join(', ')}) VALUES (${columns.map(name => `@${name}`).join(', ')})`).run(next);
  finishCard(store, db.prepare('SELECT * FROM integration_items WHERE id = ?').get(lastInsertRowid) as Parameters<typeof finishCard>[1]);
  db.prepare("UPDATE take_backs SET state = 'again', owner_pid = NULL WHERE id = ?").run(row.id);
}

/** The card is open again, in the column it came from. Whatever somebody did with it since then stays. */
function reopen(store: StudioStore, row: TakeBackRow): void {
  const { db } = store, card = store.card(row.card_id);
  const adoption = db.prepare('SELECT column_id, completed_at, finished_at FROM card_adoptions WHERE item_id = ?').get(row.item_id) as { column_id: string; completed_at: string | null; finished_at: string } | undefined;
  db.prepare('DELETE FROM workflow_adoptions WHERE card_id = ?').run(card.id);
  if (!adoption || card.archivedAt) return;
  const event = db.prepare('SELECT from_column_id, to_column_id FROM card_column_events WHERE card_id = ? ORDER BY recorded_at DESC, rowid DESC LIMIT 1').get(card.id) as { from_column_id: string; to_column_id: string } | undefined;
  const columns = (db.prepare('SELECT id FROM columns WHERE project_id = ? ORDER BY position').pluck().all(card.projectId) as string[]).map(id => store.column(id));
  if (card.columnId === adoption.column_id && event?.to_column_id === card.columnId) {
    const here = columns.findIndex(column => column.id === card.columnId), open = columns.slice(0, here).filter(column => !isTodoColumn(column) && !finishedColumnName(column.name));
    // Back in To Do the queue would take it again by itself, and nobody asked for that.
    const target = open.find(column => column.id === event.from_column_id) ?? open.at(-1);
    try { if (target) db.transaction(() => store.moveCard({ id: card.id, columnId: target.id, approval: { cardUpdatedAt: card.updatedAt, sessionId: latestCardRun(store, card.id)?.id ?? null } }))(); }
    catch (error) { if (!mayNotMove(error)) throw error; }
  }
  const now = store.card(card.id);
  if (adoption.completed_at && now.completedAt === adoption.completed_at) store.setCardCompleted({ id: card.id, completed: false });
}

const alive = (pid: number | null) => { if (!pid) return false; try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM'; } };
/** After a start: finishes what Git had done already when the app closed, and forgets the rest. */
export function recoverTakeBacks(store: StudioStore, given: Given = {}): OwnTakeBackTarget[] {
  const rows = store.db.prepare("SELECT * FROM take_backs WHERE state IN ('leaving', 'returning') ORDER BY id").all() as TakeBackRow[];
  return rows.flatMap(row => {
    if (row.owner_pid !== process.pid && alive(row.owner_pid)) return [];
    try { return settle(store, row.id, given) ? [{ projectId: row.project_id, cardId: row.card_id }] : []; } catch { return []; }
  });
}
