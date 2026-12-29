import type Database from 'better-sqlite3';
import { MAX_WHITEBOARD_IMAGE_SOURCE_BYTES, type WhiteboardNode } from '../shared/types';
import type { StudioStore } from './store';
import { createWhiteboardNode, updateWhiteboardNode, whiteboardSnapshot } from './whiteboard';

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
export { MAX_WHITEBOARD_IMAGE_SOURCE_BYTES };
export const MAX_WHITEBOARD_IMAGE_BYTES = 1_000_000;
/** The canvas holds the pictures of the open whiteboard, so every whiteboard has a limit of its own. */
const MAX_IMAGES_PER_WHITEBOARD = 20, MAX_IMAGES_PER_PROJECT = 100;
export const MAX_WHITEBOARD_IMAGE_SIDE = 4096;

/** The renderer supplies only bytes from a drop or paste, never a path for the host to open. */
export function transferredWhiteboardBytes(store: StudioStore, projectId: string, bytes: unknown): Buffer {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 33 || bytes.byteLength > MAX_WHITEBOARD_IMAGE_SOURCE_BYTES)
    throw new Error('Choose a PNG file no larger than 4 MiB.');
  if (store.db.prepare('SELECT 1 FROM team_projects WHERE project_id = ?').get(projectId))
    throw new Error('Whiteboard image import is available only in local projects.');
  return Buffer.from(bytes);
}

/** Validate before decoding an explicitly selected local PNG. */
export function checkedWhiteboardPng(bytes: Buffer, maxBytes = MAX_WHITEBOARD_IMAGE_SOURCE_BYTES): { width: number; height: number } {
  if (!Buffer.isBuffer(bytes) || bytes.length < 33 || bytes.length > maxBytes ||
    !bytes.subarray(0, 8).equals(PNG_SIGNATURE) || bytes.readUInt32BE(8) !== 13 ||
    bytes.toString('ascii', 12, 16) !== 'IHDR') {
    throw new Error('Choose a valid PNG image within the size limit.');
  }
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  if (width < 1 || height < 1 || width > MAX_WHITEBOARD_IMAGE_SIDE || height > MAX_WHITEBOARD_IMAGE_SIDE)
    throw new Error('PNG dimensions must be between 1 and 4096 pixels per side.');
  return { width, height };
}

export function installWhiteboardImages(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS whiteboard_images (
    node_id TEXT PRIMARY KEY REFERENCES whiteboard_nodes(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    png_data BLOB NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  ); CREATE INDEX IF NOT EXISTS whiteboard_images_project ON whiteboard_images(project_id);`);
}

function requiredImageRow(store: StudioStore, projectId: string, nodeId: string): { updated_at: string } {
  const row = store.db.prepare('SELECT updated_at FROM whiteboard_nodes WHERE id = ? AND project_id = ? AND content_kind = ?')
    .get(nodeId, projectId, 'image') as { updated_at: string } | undefined;
  if (!row) throw new Error('Image block is not available in this project.');
  return row;
}

function savedImageNode(store: StudioStore, projectId: string, nodeId: string): WhiteboardNode {
  requiredImageRow(store, projectId, nodeId);
  const node = whiteboardSnapshot(store, projectId).nodes.find((item) => item.id === nodeId);
  if (!node || node.contentKind !== 'image') throw new Error('Image block is not available in this project.');
  return node;
}

/** The PNG is already resized and re-encoded in the Electron main process. */
export function createWhiteboardImage(store: StudioStore, input: {
  projectId: string; title: string; x: number; y: number; sectionId?: string | null; boardId?: string | null; png: Buffer;
}): WhiteboardNode {
  checkedWhiteboardPng(input.png, MAX_WHITEBOARD_IMAGE_BYTES);
  return store.db.transaction(() => {
    const saved = store.db.prepare(`SELECT count(*) AS project, total(n.board_id IS ?) AS whiteboard FROM whiteboard_images i
      JOIN whiteboard_nodes n ON n.id = i.node_id WHERE i.project_id = ?`)
      .get(input.boardId ?? null, input.projectId) as { project: number; whiteboard: number };
    if (saved.project >= MAX_IMAGES_PER_PROJECT) throw new Error(`This project already has ${MAX_IMAGES_PER_PROJECT} images on its whiteboards. Delete one first.`);
    if (saved.whiteboard >= MAX_IMAGES_PER_WHITEBOARD) throw new Error(`This whiteboard already has ${MAX_IMAGES_PER_WHITEBOARD} images. Add a whiteboard inside it for more.`);
    // Join the section once the real image dimensions apply, still inside this transaction.
    const draft = createWhiteboardNode(store, { projectId: input.projectId, title: input.title, x: input.x, y: input.y,
      shape: 'note', planState: 'draft', boardId: input.boardId });
    const stamp = new Date(Math.max(Date.now(), Date.parse(draft.updatedAt) + 1)).toISOString();
    store.db.prepare('INSERT INTO whiteboard_images (node_id, project_id, png_data, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
      .run(draft.id, input.projectId, input.png, stamp, stamp);
    store.db.prepare("UPDATE whiteboard_nodes SET content_kind = 'image', updated_at = ?, content_revision = content_revision + 1 WHERE id = ? AND project_id = ?")
      .run(stamp, draft.id, input.projectId);
    if (input.sectionId != null) return updateWhiteboardNode(store, {
      projectId: input.projectId, id: draft.id, sectionId: input.sectionId, y: draft.y, expectedUpdatedAt: stamp,
    });
    return savedImageNode(store, input.projectId, draft.id);
  }).immediate();
}

export function replaceWhiteboardImage(store: StudioStore, input: {
  projectId: string; nodeId: string; expectedUpdatedAt: string; png: Buffer;
}): WhiteboardNode {
  checkedWhiteboardPng(input.png, MAX_WHITEBOARD_IMAGE_BYTES);
  return store.db.transaction(() => {
    const node = savedImageNode(store, input.projectId, input.nodeId);
    if (node.updatedAt !== input.expectedUpdatedAt) throw new Error('Image block changed since review. Reload and try again.');
    const stamp = new Date(Math.max(Date.now(), Date.parse(node.updatedAt) + 1)).toISOString();
    const result = store.db.prepare('UPDATE whiteboard_images SET png_data = ?, updated_at = ? WHERE node_id = ? AND project_id = ?')
      .run(input.png, stamp, input.nodeId, input.projectId);
    if (result.changes !== 1) throw new Error('Image data is missing from this block.');
    store.db.prepare("UPDATE whiteboard_nodes SET plan_state = 'draft', updated_at = ?, content_revision = content_revision + 1 WHERE id = ? AND project_id = ?")
      .run(stamp, input.nodeId, input.projectId);
    return savedImageNode(store, input.projectId, input.nodeId);
  }).immediate();
}

/** Return image bytes only for one saved block in the requested project. */
export function whiteboardImageDataUrl(store: StudioStore, input: { projectId: string; nodeId: string }): string {
  requiredImageRow(store, input.projectId, input.nodeId);
  const row = store.db.prepare('SELECT png_data FROM whiteboard_images WHERE node_id = ? AND project_id = ?')
    .get(input.nodeId, input.projectId) as { png_data: Buffer } | undefined;
  if (!row) throw new Error('Image data is missing from this block.');
  checkedWhiteboardPng(row.png_data, MAX_WHITEBOARD_IMAGE_BYTES);
  return `data:image/png;base64,${row.png_data.toString('base64')}`;
}
