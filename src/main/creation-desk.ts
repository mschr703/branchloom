import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { CREATION_ROUNDS, type CreationFile, type CreationOrder, type CreationRound, type CreationScope, type MadeKind } from '../shared/creations';
import { creationShelf } from './creation-own-files';
import type { StudioStore } from './store';
import { HERE, place, PLACE_COLUMNS } from './style-desk';

/** Of so many runs of one sort it stays known how long they took. With fewer than HABIT the latest says more than the middle. */
const TIMED = 5, HABIT = 3;
/** So many models that agents built on cards stay here. */
export const CARD_ROUNDS = 40;
/** No answer takes that long. The computer slept in between. */
const LONGEST = 2 * 60 * 60;

/** `rowid` keeps the order. The files are copies for this device: the picture for agents, and what a team server already sent. */
export function installCreationDesk(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS creation_rounds (id TEXT PRIMARY KEY, ${PLACE_COLUMNS}, wish TEXT NOT NULL, change_text TEXT, icons_json TEXT NOT NULL, usage_json TEXT, instead TEXT);
  CREATE INDEX IF NOT EXISTS creation_rounds_place ON creation_rounds(project_id, workspace_id, member_id);
  CREATE TABLE IF NOT EXISTS creation_files (id TEXT NOT NULL, ${PLACE_COLUMNS}, svg TEXT NOT NULL, png BLOB, PRIMARY KEY (id, project_id, workspace_id, member_id));
  CREATE TRIGGER IF NOT EXISTS creation_rounds_project_gone AFTER DELETE ON projects BEGIN
    DELETE FROM creation_rounds WHERE project_id = OLD.id AND workspace_id = '';
    DELETE FROM creation_files WHERE project_id = OLD.id AND workspace_id = '';
  END;
  CREATE TABLE IF NOT EXISTS creation_orders (id TEXT PRIMARY KEY, ${PLACE_COLUMNS}, order_json TEXT NOT NULL);
  CREATE TRIGGER IF NOT EXISTS creation_orders_project_gone AFTER DELETE ON projects BEGIN DELETE FROM creation_orders WHERE project_id = OLD.id AND workspace_id = ''; END;
  CREATE TABLE IF NOT EXISTS creation_times (id INTEGER PRIMARY KEY, sort TEXT NOT NULL, seconds INTEGER NOT NULL)`);
  const columns = new Set((db.pragma('table_info(creation_rounds)') as { name: string }[]).map(({ name }) => name));
  for (const column of ['instead', 'version_of', 'work', 'need_id', 'card_id', 'since', 'made_at']) if (!columns.has(column)) db.exec(`ALTER TABLE creation_rounds ADD COLUMN ${column} TEXT`);
  // Rounds from before never said what they belong to. A change went on with the latest round for the same wish.
  if (!columns.has('work')) db.exec(`UPDATE creation_rounds AS later SET work = (SELECT id FROM creation_rounds AS first WHERE first.wish = later.wish AND first.change_text IS NULL AND first.rowid < later.rowid
    AND first.project_id = later.project_id AND first.workspace_id = later.workspace_id AND first.member_id = later.member_id ORDER BY first.rowid DESC LIMIT 1) WHERE change_text IS NOT NULL`);
}

/** An agent built it on a card, and nobody asked for it here. What somebody had done about it later is theirs. */
const LEFT = '(card_id IS NOT NULL AND change_text IS NULL)';

/** Suggestions and copies of one person on this device. Nothing here goes to a team server by itself. */
export class CreationDesk {
  constructor(private readonly store: Pick<StudioStore, 'db' | 'worktreeBase'>) {}
  private get db() { return this.store.db; }

  hasModels(scope: CreationScope): boolean { return this.db.prepare(`SELECT 1 FROM creation_rounds WHERE ${HERE} AND icons_json LIKE '%"model":%' LIMIT 1`).get(...place(scope)) !== undefined; }
  rounds(scope: CreationScope): CreationRound[] {
    return (this.db.prepare(`SELECT id, work, need_id AS needId, card_id AS cardId, since, made_at AS at, wish, change_text, icons_json, usage_json, instead, version_of AS versionOf FROM creation_rounds WHERE ${HERE} ORDER BY rowid`).all(...place(scope)) as
      { id: string; work: string | null; needId: string | null; cardId: string | null; since: string | null; at: string | null; wish: string; change_text: string | null; icons_json: string; usage_json: string | null; instead: string | null; versionOf: string | null }[]).map(({ id, work, needId, cardId, since, at, wish, change_text, icons_json, usage_json, instead, versionOf }) =>
      ({ id, ...(work && { of: work }), ...(needId && { needId }), ...(cardId && { cardId }), ...(since && { since }), ...(at && { at }), wish, ...(change_text && { change: change_text }), ...(instead && { instead }), ...(versionOf && { versionOf }), icons: JSON.parse(icons_json), ...(usage_json && { usage: JSON.parse(usage_json) }) }));
  }

  /** `bytes` has the files of the pictures in this round. */
  add(scope: CreationScope, { id, of, needId, cardId, since, at, wish, change, instead, versionOf, icons, usage }: CreationRound, bytes: ReadonlyMap<string, Buffer> = new Map()): void {
    const drafts = creationShelf(this.store, 'drafts');
    for (const { id: name, file } of icons) if (file) drafts.put(name, { file, bytes: bytes.get(name)! });
    this.db.transaction(() => {
      this.db.prepare('INSERT INTO creation_rounds (id, project_id, workspace_id, member_id, wish, change_text, icons_json, usage_json, instead, version_of, work, need_id, card_id, since, made_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(id, ...place(scope), wish, change ?? null, JSON.stringify(icons), usage ? JSON.stringify(usage) : null, instead ?? null, versionOf ?? null, of ?? null, needId ?? null, cardId ?? null, since ?? null, at ?? null);
      // Neither pushes the other out.
      const left = Number(cardId !== undefined && change === undefined);
      this.db.prepare(`DELETE FROM creation_rounds WHERE ${HERE} AND ${LEFT} = ? AND id NOT IN (SELECT id FROM creation_rounds WHERE ${HERE} AND ${LEFT} = ? ORDER BY rowid DESC LIMIT ?)`).run(...place(scope), left, ...place(scope), left, left ? CARD_ROUNDS : CREATION_ROUNDS);
    })();
    this.sweep();
  }

  /** Stays until the answer is here, in case the app closes before that. */
  ask(scope: CreationScope, order: CreationOrder): void {
    this.db.prepare('INSERT INTO creation_orders (id, project_id, workspace_id, member_id, order_json) VALUES (?, ?, ?, ?, ?)').run(order.id, ...place(scope), JSON.stringify(order));
  }
  answered(orderId: string): void { this.db.prepare('DELETE FROM creation_orders WHERE id = ?').run(orderId); }
  /** For the start of the app: what agents were still working on when it closed. Each is told once. */
  interrupted(): { scope: CreationScope; order: CreationOrder }[] {
    const take = <Kept>(table: string, column: string) => (this.db.prepare(`DELETE FROM ${table} RETURNING project_id AS projectId, workspace_id AS workspaceId, member_id AS expectedMemberId, ${column} AS kept`).all() as
      { projectId: string; workspaceId: string; expectedMemberId: string; kept: string }[]).map(({ projectId, kept, ...team }) => ({ scope: { projectId, ...(team.workspaceId && { team }) }, kept: JSON.parse(kept) as Kept }));
    // Before there could be several, there was one question for each project.
    const older = this.db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'creation_questions'").get()
      ? take<{ kind: MadeKind; words: string; basis?: string }>('creation_questions', 'question_json').map(({ scope, kept: { kind, words, basis } }) => ({ scope, order: { id: randomUUID(), kind, wish: words, ...(basis && { change: words, basis }), since: new Date().toISOString() } })) : [];
    return [...older, ...take<CreationOrder>('creation_orders', 'order_json').map(({ scope, kept }) => ({ scope, order: kept }))].sort((a, b) => a.order.since.localeCompare(b.order.since));
  }

  /** `sort` says what was made and by whom. Nothing in it comes from the person or the project. */
  usual(sort: string): CreationOrder['usual'] {
    const seconds = this.db.prepare('SELECT seconds FROM creation_times WHERE sort = ? ORDER BY id DESC').pluck().all(sort) as number[], runs = seconds.length;
    return runs ? { seconds: (runs < HABIT ? seconds : [...seconds].sort((a, b) => a - b))[runs < HABIT ? 0 : Math.floor(runs / 2)]!, runs } : undefined;
  }
  took(sort: string, seconds: number): void {
    if (seconds < 0 || seconds > LONGEST) return;
    this.db.prepare('INSERT INTO creation_times (sort, seconds) VALUES (?, ?)').run(sort, Math.round(seconds));
    this.db.prepare('DELETE FROM creation_times WHERE sort = ? AND id NOT IN (SELECT id FROM creation_times WHERE sort = ? ORDER BY id DESC LIMIT ?)').run(sort, sort, TIMED);
  }

  forget(scope: CreationScope, roundId: string): void {
    this.db.prepare(`DELETE FROM creation_rounds WHERE ${HERE} AND id = ?`).run(...place(scope), roundId);
    this.sweep();
  }

  /** Where the file of a suggested picture lies. */
  draft(id: string, file: CreationFile): string | null { return creationShelf(this.store, 'drafts').path(id, file); }
  /** A suggested picture goes with its round. */
  sweep(): void {
    creationShelf(this.store, 'drafts').sweep(this.db.prepare(`SELECT json_extract(drawn.value, '$.id') FROM creation_rounds, json_each(icons_json) drawn WHERE json_extract(drawn.value, '$.file') IS NOT NULL`).pluck().all() as string[]);
  }

  copies(scope: CreationScope): Map<string, string> {
    return new Map((this.db.prepare(`SELECT id, svg FROM creation_files WHERE ${HERE}`).all(...place(scope)) as { id: string; svg: string }[]).map(({ id, svg }) => [id, svg]));
  }
  copy(scope: CreationScope, id: string, svg: string): void {
    this.db.prepare(`INSERT INTO creation_files (id, project_id, workspace_id, member_id, svg) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET svg = excluded.svg, png = CASE WHEN svg = excluded.svg THEN png END`).run(id, ...place(scope), svg);
  }
  /** What the project no longer keeps goes here as well. */
  keepOnly(scope: CreationScope, ids: readonly string[]): void {
    for (const id of this.copies(scope).keys()) if (!ids.includes(id)) this.db.prepare(`DELETE FROM creation_files WHERE ${HERE} AND id = ?`).run(...place(scope), id);
  }

  picture(scope: CreationScope, id: string): Buffer | null { return this.db.prepare(`SELECT png FROM creation_files WHERE ${HERE} AND id = ?`).pluck().get(...place(scope), id) as Buffer | null | undefined ?? null; }
  savePicture(scope: CreationScope, id: string, png: Buffer): void { this.db.prepare(`UPDATE creation_files SET png = ? WHERE ${HERE} AND id = ?`).run(png, ...place(scope), id); }
}
