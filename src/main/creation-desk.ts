import type Database from 'better-sqlite3';
import { CREATION_ROUNDS, type CreationFile, type CreationQuestion, type CreationRound, type CreationScope } from '../shared/creations';
import { creationShelf } from './creation-own-files';
import type { StudioStore } from './store';
import { HERE, place, PLACE_COLUMNS } from './style-desk';

/** `rowid` keeps the order. The files are copies for this device: the picture for agents, and what a team server already sent. */
export function installCreationDesk(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS creation_rounds (id TEXT PRIMARY KEY, ${PLACE_COLUMNS}, wish TEXT NOT NULL, change_text TEXT, icons_json TEXT NOT NULL, usage_json TEXT, instead TEXT);
  CREATE INDEX IF NOT EXISTS creation_rounds_place ON creation_rounds(project_id, workspace_id, member_id);
  CREATE TABLE IF NOT EXISTS creation_files (id TEXT NOT NULL, ${PLACE_COLUMNS}, svg TEXT NOT NULL, png BLOB, PRIMARY KEY (id, project_id, workspace_id, member_id));
  CREATE TRIGGER IF NOT EXISTS creation_rounds_project_gone AFTER DELETE ON projects BEGIN
    DELETE FROM creation_rounds WHERE project_id = OLD.id AND workspace_id = '';
    DELETE FROM creation_files WHERE project_id = OLD.id AND workspace_id = '';
  END;
  CREATE TABLE IF NOT EXISTS creation_questions (${PLACE_COLUMNS}, question_json TEXT NOT NULL, PRIMARY KEY (project_id, workspace_id, member_id));
  CREATE TRIGGER IF NOT EXISTS creation_questions_project_gone AFTER DELETE ON projects BEGIN DELETE FROM creation_questions WHERE project_id = OLD.id AND workspace_id = ''; END`);
  if (!(db.pragma('table_info(creation_rounds)') as { name: string }[]).some(({ name }) => name === 'instead')) db.exec('ALTER TABLE creation_rounds ADD COLUMN instead TEXT');
  if (!(db.pragma('table_info(creation_rounds)') as { name: string }[]).some(({ name }) => name === 'version_of')) db.exec('ALTER TABLE creation_rounds ADD COLUMN version_of TEXT');
}

/** Suggestions and copies of one person on this device. Nothing here goes to a team server by itself. */
export class CreationDesk {
  constructor(private readonly store: Pick<StudioStore, 'db' | 'worktreeBase'>) {}
  private get db() { return this.store.db; }

  rounds(scope: CreationScope): CreationRound[] {
    return (this.db.prepare(`SELECT id, wish, change_text, icons_json, usage_json, instead, version_of AS versionOf FROM creation_rounds WHERE ${HERE} ORDER BY rowid`).all(...place(scope)) as
      { id: string; wish: string; change_text: string | null; icons_json: string; usage_json: string | null; instead: string | null; versionOf: string | null }[]).map(({ id, wish, change_text, icons_json, usage_json, instead, versionOf }) =>
      ({ id, wish, ...(change_text && { change: change_text }), ...(instead && { instead }), ...(versionOf && { versionOf }), icons: JSON.parse(icons_json), ...(usage_json && { usage: JSON.parse(usage_json) }) }));
  }

  /** `bytes` has the files of the pictures in this round. */
  add(scope: CreationScope, { id, wish, change, instead, versionOf, icons, usage }: CreationRound, bytes: ReadonlyMap<string, Buffer> = new Map()): void {
    const drafts = creationShelf(this.store, 'drafts');
    for (const { id: name, file } of icons) if (file) drafts.put(name, { file, bytes: bytes.get(name)! });
    this.db.transaction(() => {
      this.db.prepare('INSERT INTO creation_rounds (id, project_id, workspace_id, member_id, wish, change_text, icons_json, usage_json, instead, version_of) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(id, ...place(scope), wish, change ?? null, JSON.stringify(icons), usage ? JSON.stringify(usage) : null, instead ?? null, versionOf ?? null);
      this.db.prepare(`DELETE FROM creation_rounds WHERE ${HERE} AND id NOT IN (SELECT id FROM creation_rounds WHERE ${HERE} ORDER BY rowid DESC LIMIT ?)`).run(...place(scope), ...place(scope), CREATION_ROUNDS);
    })();
    this.sweep();
  }

  /** Stays until the answer is here, in case the app closes before that. */
  ask(scope: CreationScope, question: CreationQuestion): void {
    this.db.prepare('INSERT OR REPLACE INTO creation_questions (project_id, workspace_id, member_id, question_json) VALUES (?, ?, ?, ?)').run(...place(scope), JSON.stringify(question));
  }
  answered(scope: CreationScope): void { this.db.prepare(`DELETE FROM creation_questions WHERE ${HERE}`).run(...place(scope)); }
  /** For the start of the app: what an agent was still working on when it closed. Each is told once. */
  interrupted(): { scope: CreationScope; question: CreationQuestion }[] {
    return (this.db.prepare('DELETE FROM creation_questions RETURNING project_id AS projectId, workspace_id AS workspaceId, member_id AS expectedMemberId, question_json AS question').all() as
      { projectId: string; workspaceId: string; expectedMemberId: string; question: string }[]).map(({ projectId, question, ...team }) => ({ scope: { projectId, ...(team.workspaceId && { team }) }, question: JSON.parse(question) }));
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
