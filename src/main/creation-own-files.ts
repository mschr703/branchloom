import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import type Database from 'better-sqlite3';
import { CREATION_FILE_NAME, CREATION_FILE_SIZE, fileEnding, kindOfFile, type CreationFile, type CreationScope, type FileKind } from '../shared/creations';
import type { StudioStore } from './store';
import { HERE, place, PLACE_COLUMNS } from './style-desk';

export interface OwnFile { kind: FileKind; file: CreationFile; bytes: Buffer }

export function installOwnFiles(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS creation_own_files (id TEXT NOT NULL, ${PLACE_COLUMNS}, PRIMARY KEY (id, project_id, workspace_id, member_id));
  CREATE TRIGGER IF NOT EXISTS creation_own_files_project_gone AFTER DELETE ON projects BEGIN DELETE FROM creation_own_files WHERE project_id = OLD.id AND workspace_id = ''; END`);
}

const starts = (...marks: (string | readonly number[])[]) => (bytes: Buffer) => marks.some(mark => { const head = Buffer.from(mark as string); return bytes.subarray(0, head.length).equals(head); });
const riff = (kind: string) => (bytes: Buffer) => bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === kind;
/** Text without a zero byte at its beginning, for the formats that have no mark of their own. */
const words = (bytes: Buffer) => !bytes.subarray(0, 4_096).includes(0);
const jpeg = starts([0xff, 0xd8, 0xff]);
const looksRight: Record<string, (bytes: Buffer) => boolean> = {
  png: starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), jpg: jpeg, jpeg, webp: riff('WEBP'), wav: riff('WAVE'), ogg: starts('OggS'), flac: starts('fLaC'),
  mp3: bytes => starts('ID3')(bytes) || bytes[0] === 0xff && (bytes[1]! & 0xe0) === 0xe0, glb: starts('glTF'), fbx: bytes => starts('Kaydara FBX Binary')(bytes) || words(bytes) && bytes.toString('latin1', 0, 4_096).includes('FBX'),
  obj: words, rbxm: starts('<roblox!'), rbxmx: starts('<roblox'), blend: starts('BLENDER', [0x28, 0xb5, 0x2f, 0xfd], [0x1f, 0x8b]),
};

/** Reads what the person chose. Its content has to be what its name says. */
export async function readOwnFile(path: string): Promise<OwnFile> {
  const file = basename(path), kind = kindOfFile(file), handle = await open(path, 'r');
  try {
    const info = await handle.stat();
    if (!kind || !info.isFile()) throw new Error('Diese Art von Datei geht hier nicht.');
    if (!info.size) throw new Error('Die Datei ist leer.');
    if (info.size > CREATION_FILE_SIZE) throw new Error(`Die Datei ist größer als ${CREATION_FILE_SIZE / 1024 / 1024} MB.`);
    const bytes = await handle.readFile();
    if (!looksRight[fileEnding(file)]!(bytes)) throw new Error('Der Inhalt passt nicht zur Endung der Datei.');
    const ending = `.${fileEnding(file)}`, plain = file.slice(0, -ending.length).replace(/[\s\0-\x1f\x7f\\/:*?"<>|]+/gu, ' ').trim().slice(0, CREATION_FILE_NAME - ending.length).trim() || kind;
    return { kind, bytes, file: { file: plain + file.slice(-ending.length), size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') } };
  } finally { await handle.close(); }
}

/** Files in one folder next to the working copies, each under the id of what it belongs to. */
export class FileShelf {
  constructor(private readonly folder: string) {}
  private at(id: string, { file }: Pick<CreationFile, 'file'>) { return join(this.folder, `${id}.${fileEnding(file)}`); }

  /** Whole or not at all, also when the disk is full or the power fails. */
  put(id: string, { file, bytes }: Pick<OwnFile, 'file' | 'bytes'>): void {
    const path = this.at(id, file), part = `${path}.part`;
    mkdirSync(this.folder, { recursive: true });
    try { writeFileSync(part, bytes, { flush: true }); renameSync(part, path); } catch (reason) { rmSync(part, { force: true }); throw reason; }
  }
  path(id: string, file: CreationFile): string | null {
    const path = this.at(id, file);
    try { return statSync(path).size === file.size ? path : null; } catch { return null; }
  }
  remove(id: string, file: Pick<CreationFile, 'file'>): void { rmSync(this.at(id, file), { force: true }); }
  /** Removes every file that belongs to none of these. With `patience` it first has to lie there for so many milliseconds. */
  sweep(ids: readonly string[], patience = 0): void {
    if (!existsSync(this.folder)) return;
    const known = new Set(ids), old = (path: string) => !patience || statSync(path).mtimeMs < Date.now() - patience;
    for (const name of readdirSync(this.folder)) try { const path = join(this.folder, name); if (!known.has(name.slice(0, name.lastIndexOf('.'))) && old(path)) rmSync(path, { force: true }); } catch { /* The next start of the app tries again. */ }
  }
}
export const creationShelf = ({ worktreeBase }: Pick<StudioStore, 'worktreeBase'>, name: 'files' | 'drafts') => new FileShelf(join(dirname(resolve(worktreeBase)), 'creations', name));

/** The files of the collection that somebody added on this device. They stay here, a team server only learns what they are. */
export class OwnFiles {
  constructor(private readonly store: Pick<StudioStore, 'db' | 'worktreeBase'>) {}
  private get shelf() { return creationShelf(this.store, 'files'); }

  keep(scope: CreationScope, id: string, own: OwnFile): void {
    this.shelf.put(id, own);
    this.store.db.prepare('INSERT INTO creation_own_files (id, project_id, workspace_id, member_id) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING').run(id, ...place(scope));
  }

  /** Null when the file lies on another device. */
  path(scope: CreationScope, id: string, file: CreationFile): string | null {
    if (!this.store.db.prepare(`SELECT 1 FROM creation_own_files WHERE ${HERE} AND id = ?`).get(...place(scope), id)) return null;
    return this.shelf.path(id, file);
  }

  /** What the project no longer keeps goes here as well. */
  keepOnly(scope: CreationScope, ids: readonly string[]): void {
    const gone = (this.store.db.prepare(`SELECT id FROM creation_own_files WHERE ${HERE}`).pluck().all(...place(scope)) as string[]).filter(id => !ids.includes(id));
    for (const id of gone) this.store.db.prepare(`DELETE FROM creation_own_files WHERE ${HERE} AND id = ?`).run(...place(scope), id);
    if (gone.length) this.sweep();
  }

  sweep(): void { this.shelf.sweep(this.store.db.prepare('SELECT id FROM creation_own_files').pluck().all() as string[]); }
}
