import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type Database from 'better-sqlite3';
import type { FeedbackDraft, FeedbackPicture, FeedbackPiece, FeedbackPlan, FeedbackPlanned, FeedbackScope, FeedbackStudio } from '../shared/feedback-round';
import { removeFolder } from './remove-folder';
import type { StudioStore } from './store';

/** Beside the working folders, never inside of a project. */
export const feedbackFolder = (worktreeBase: string): string => join(dirname(resolve(worktreeBase)), 'feedback-pictures');

export function installFeedbackRounds(db: Database.Database): void {
  // A cloud project has no row on this device, so nothing here can point to one.
  db.exec(`CREATE TABLE IF NOT EXISTS feedback_rounds (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL, workspace_id TEXT, member_id TEXT,
    started_at TEXT NOT NULL, spoken_ms INTEGER NOT NULL DEFAULT 0,
    state TEXT NOT NULL CHECK(state IN ('running','ended')), interrupted INTEGER NOT NULL DEFAULT 0,
    reader_id TEXT, language TEXT NOT NULL, plan_json TEXT, creating_json TEXT
  );
  CREATE UNIQUE INDEX IF NOT EXISTS feedback_rounds_place ON feedback_rounds(project_id, coalesce(workspace_id, ''), coalesce(member_id, ''));
  CREATE TABLE IF NOT EXISTS feedback_pieces (
    id INTEGER PRIMARY KEY AUTOINCREMENT, round_id TEXT NOT NULL REFERENCES feedback_rounds(id) ON DELETE CASCADE,
    at_ms INTEGER NOT NULL, until_ms INTEGER NOT NULL, waiting INTEGER NOT NULL DEFAULT 1, text TEXT
  );
  CREATE INDEX IF NOT EXISTS feedback_pieces_round ON feedback_pieces(round_id, at_ms);
  CREATE TABLE IF NOT EXISTS feedback_pictures (
    id TEXT PRIMARY KEY, round_id TEXT NOT NULL REFERENCES feedback_rounds(id) ON DELETE CASCADE,
    at_ms INTEGER NOT NULL, file TEXT NOT NULL, width INTEGER NOT NULL, height INTEGER NOT NULL, marked INTEGER NOT NULL DEFAULT 0, taken_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS feedback_pictures_round ON feedback_pictures(round_id, at_ms);
  CREATE TABLE IF NOT EXISTS feedback_errors (round_id TEXT PRIMARY KEY REFERENCES feedback_rounds(id) ON DELETE CASCADE, errors_json TEXT NOT NULL);
  CREATE TRIGGER IF NOT EXISTS feedback_rounds_project_gone AFTER DELETE ON projects BEGIN
    DELETE FROM feedback_rounds WHERE project_id = OLD.id AND workspace_id IS NULL;
  END`);
}

type Row = { id: string; project_id: string; workspace_id: string | null; member_id: string | null; started_at: string; spoken_ms: number; state: 'running' | 'ended';
  interrupted: number; reader_id: string | null; language: string; plan_json: string | null; creating_json: string | null };
export interface SavedRound { id: string; scope: FeedbackScope; startedAt: string; spokenMs: number; ended: boolean; interrupted: boolean; readerId: string | null; language: string;
  waiting: number; pieces: FeedbackPiece[]; pictures: FeedbackPicture[]; plan?: FeedbackPlan; errors?: SavedErrors }
/** Errors of the test game in this round. They stay when an agent reads the words again. */
export interface SavedErrors extends Omit<FeedbackStudio, 'only'> { known: string[]; drafts: FeedbackDraft[]; planned: FeedbackPlanned[]; pictures: string[] }
export interface SavedPicture extends FeedbackPicture { path: string; takenAt: string }
export interface Shot { bytes: Buffer; type: 'png' | 'jpg'; width: number; height: number }

const place = ({ projectId, team }: FeedbackScope) => [projectId, team?.workspaceId ?? '', team?.expectedMemberId ?? ''] as const;

/** Everything said and shown in a round is saved at once, only the sound itself never is. */
export class FeedbackRounds {
  private readonly folder: string;

  constructor(private readonly store: Pick<StudioStore, 'db' | 'worktreeBase'>) {
    this.folder = join(feedbackFolder(store.worktreeBase), 'rounds');
  }

  private get db() { return this.store.db; }

  /** At the start of the app: whatever still runs was cut off, and sound that waited for its words is gone. */
  recover(): void {
    this.db.transaction(() => {
      this.db.exec(`UPDATE feedback_pieces SET waiting = 0, text = NULL WHERE waiting = 1;
        UPDATE feedback_rounds SET state = 'ended', interrupted = 1 WHERE state = 'running'`);
    })();
    const known = new Set(this.db.prepare('SELECT id FROM feedback_rounds').pluck().all() as string[]);
    if (existsSync(this.folder)) for (const name of readdirSync(this.folder)) if (!known.has(name)) this.clear(name);
  }

  begin(scope: FeedbackScope, { readerId, language }: { readerId: string | null; language: string }): string {
    if (this.find(scope)) throw new Error('In diesem Projekt liegt noch eine Feedback-Runde.');
    const id = randomUUID();
    this.db.prepare(`INSERT INTO feedback_rounds (id, project_id, workspace_id, member_id, started_at, state, reader_id, language) VALUES (?, ?, ?, ?, ?, 'running', ?, ?)`)
      .run(id, scope.projectId, scope.team?.workspaceId ?? null, scope.team?.expectedMemberId ?? null, new Date().toISOString(), readerId, language);
    return id;
  }

  find(scope: FeedbackScope): SavedRound | null {
    const row = this.db.prepare(`SELECT * FROM feedback_rounds WHERE project_id = ? AND coalesce(workspace_id, '') = ? AND coalesce(member_id, '') = ?`).get(...place(scope)) as Row | undefined;
    return row ? this.saved(row) : null;
  }

  get(id: string): SavedRound {
    const row = this.db.prepare('SELECT * FROM feedback_rounds WHERE id = ?').get(id) as Row | undefined;
    if (!row) throw new Error('Diese Feedback-Runde gibt es nicht mehr.');
    return this.saved(row);
  }

  private saved(row: Row): SavedRound {
    const pieces = this.db.prepare('SELECT id, at_ms AS at, until_ms AS until, waiting, text FROM feedback_pieces WHERE round_id = ? ORDER BY at_ms, id')
      .all(row.id) as (FeedbackPiece & { waiting: number })[];
    const errors = this.db.prepare('SELECT errors_json FROM feedback_errors WHERE round_id = ?').pluck().get(row.id) as string | undefined;
    return { id: row.id, scope: { projectId: row.project_id, ...(row.workspace_id && { team: { workspaceId: row.workspace_id, expectedMemberId: row.member_id! } }) },
      startedAt: row.started_at, spokenMs: row.spoken_ms, ended: row.state === 'ended', interrupted: row.interrupted === 1, readerId: row.reader_id, language: row.language,
      waiting: pieces.filter(piece => piece.waiting).length, pieces: pieces.filter(piece => !piece.waiting).map(({ waiting: _, ...piece }) => piece),
      pictures: this.pictures(row.id).map(({ path: _, takenAt: __, ...picture }) => picture), ...(row.plan_json && { plan: JSON.parse(row.plan_json) as FeedbackPlan }),
      ...(errors && { errors: JSON.parse(errors) as SavedErrors }) };
  }

  /** Goes on with a round that had already ended. What an agent made of the first part no longer fits. */
  again(id: string, { readerId, language }: { readerId: string | null; language: string }): void {
    this.change(id, `state = 'running', interrupted = 0, plan_json = NULL, reader_id = ?, language = ?`, readerId, language);
  }
  /** False when the round went with its project. */
  spoken(id: string, ms: number): boolean { return this.db.prepare('UPDATE feedback_rounds SET spoken_ms = ? WHERE id = ?').run(Math.round(ms), id).changes === 1; }
  end(id: string): void { this.change(id, `state = 'ended'`); }
  plan(id: string, plan: FeedbackPlan | null): void { this.change(id, 'plan_json = ?', plan && JSON.stringify(plan)); }

  saveErrors(id: string, errors: SavedErrors): void { this.db.prepare('INSERT OR REPLACE INTO feedback_errors (round_id, errors_json) VALUES (?, ?)').run(id, JSON.stringify(errors)); }

  /** What is on its way to the team server. The same command must be repeated until it answered. */
  creating<T>(id: string): T | null {
    const text = this.db.prepare('SELECT creating_json FROM feedback_rounds WHERE id = ?').pluck().get(id) as string | null | undefined;
    return text ? JSON.parse(text) as T : null;
  }
  saveCreating(id: string, value: unknown): void { this.change(id, 'creating_json = ?', JSON.stringify(value)); }

  private change(id: string, set: string, ...values: unknown[]): void {
    if (!this.db.prepare(`UPDATE feedback_rounds SET ${set} WHERE id = ?`).run(...values, id).changes) throw new Error('Diese Feedback-Runde gibt es nicht mehr.');
  }

  addPiece(roundId: string, at: number, until: number): number {
    return Number(this.db.prepare('INSERT INTO feedback_pieces (round_id, at_ms, until_ms) VALUES (?, ?, ?)').run(roundId, Math.round(at), Math.round(until)).lastInsertRowid);
  }
  /** `null`: something was said, but nobody knows what. */
  hear(pieceId: number, text: string | null): void { this.db.prepare('UPDATE feedback_pieces SET waiting = 0, text = ? WHERE id = ?').run(text, pieceId); }
  forget(pieceId: number): void { this.db.prepare('DELETE FROM feedback_pieces WHERE id = ?').run(pieceId); }

  addPicture(roundId: string, at: number, { bytes, type, width, height }: Shot): string {
    const id = randomUUID(), file = `${id}.${type}`;
    mkdirSync(join(this.folder, roundId), { recursive: true });
    writeFileSync(join(this.folder, roundId, file), bytes, { flag: 'wx', mode: 0o600 });
    this.db.prepare('INSERT INTO feedback_pictures (id, round_id, at_ms, file, width, height, taken_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, roundId, Math.round(at), file, width, height, new Date().toISOString());
    return id;
  }

  /** The drawing becomes part of the picture. The file stands there whole or as before. */
  draw(pictureId: string, { bytes, type }: Pick<Shot, 'bytes' | 'type'>): void {
    const row = this.db.prepare('SELECT round_id AS roundId, file FROM feedback_pictures WHERE id = ?').get(pictureId) as { roundId: string; file: string } | undefined;
    if (!row) throw new Error('Dieses Bild gibt es nicht mehr.');
    const file = `${pictureId}-m.${type}`, next = join(this.folder, row.roundId, `${file}.tmp`);
    writeFileSync(next, bytes, { mode: 0o600 });
    renameSync(next, join(this.folder, row.roundId, file));
    this.db.prepare('UPDATE feedback_pictures SET file = ?, marked = 1 WHERE id = ?').run(file, pictureId);
  }

  pictures(roundId: string): SavedPicture[] {
    return (this.db.prepare('SELECT id, at_ms AS at, file, width, height, marked, taken_at AS takenAt FROM feedback_pictures WHERE round_id = ? ORDER BY at_ms, taken_at')
      .all(roundId) as (Omit<SavedPicture, 'path' | 'marked'> & { file: string; marked: number })[])
      .map(({ file, marked, ...picture }) => ({ ...picture, marked: marked === 1, path: join(this.folder, roundId, file) }));
  }

  pictureBytes(roundId: string, pictureId: string): Buffer {
    const picture = this.pictures(roundId).find(({ id }) => id === pictureId);
    if (!picture) throw new Error('Dieses Bild gibt es nicht mehr.');
    return readFileSync(picture.path);
  }

  discard(id: string): void {
    this.db.prepare('DELETE FROM feedback_rounds WHERE id = ?').run(id);
    this.clear(id);
  }

  private clear(name: string): void {
    try { removeFolder(join(this.folder, name)); } catch { /* A file still open somewhere goes with the next start. */ }
  }
}
