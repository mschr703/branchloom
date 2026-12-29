import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StudioStore } from '../../src/main/store';
import { createTeamWorkspace } from '../../src/main/team-workspace';
import { acceptWhiteboardNodeDraft, createWhiteboardNode, createWhiteboardSection, deleteWhiteboardNode, updateWhiteboardNode, whiteboardSnapshot } from '../../src/main/whiteboard';
import { checkedWhiteboardPng, createWhiteboardImage, MAX_WHITEBOARD_IMAGE_BYTES,
  MAX_WHITEBOARD_IMAGE_SOURCE_BYTES, replaceWhiteboardImage,
  transferredWhiteboardBytes, whiteboardImageDataUrl } from '../../src/main/whiteboard-images';
import { coreFailure } from '../../src/renderer/phrase-book';

const roots: string[] = [];
const stores: StudioStore[] = [];
afterEach(() => {
  for (const store of stores.splice(0)) store.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

// Small, synthetic one-pixel PNG. No user image or source path is stored in this test.
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/r3sAAAAASUVORK5CYII=', 'base64');

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-whiteboard-image-'));
  roots.push(root);
  const file = join(root, 'studio.sqlite');
  const store = new StudioStore(file);
  stores.push(store);
  const project = store.createProject({ name: 'Synthetic image board', path: root });
  const otherRoot = mkdtempSync(join(tmpdir(), 'branchloom-whiteboard-image-other-'));
  roots.push(otherRoot);
  const other = store.createProject({ name: 'Other project', path: otherRoot });
  return { root, file, store, project, other };
}

describe('local Whiteboard images', () => {
  it('uses image height when stacking a PNG and leaves no node or bytes after a rejected insertion', () => {
    const { store, project: { id: projectId } } = fixture();
    const column = createWhiteboardSection(store, { projectId, title: 'Images', layout: 'column', x: 20, y: 40 });
    const placement = { projectId, x: 0, y: 0, sectionId: column.id };
    const note = createWhiteboardNode(store, { ...placement, title: 'Below the image', height: 700 });
    const image = createWhiteboardImage(store, { ...placement, title: 'Preview', png });
    expect(image).toMatchObject({ x: 86, y: 92, width: null, height: null, planState: 'draft', contentKind: 'image' });
    const board = whiteboardSnapshot(store, projectId);
    expect(board.nodes.find(item => item.id === image.id)).toEqual(image);
    expect(board.nodes.find(item => item.id === note.id)?.y).toBe(404);
    expect(board.sections?.[0]?.height).toBe(1080);
    createWhiteboardNode(store, { ...placement, title: 'Last', height: 450, y: 1500 });
    const before = whiteboardSnapshot(store, projectId);
    expect(() => createWhiteboardImage(store, { ...placement, title: 'Too tall', png })).toThrow('voll');
    expect(whiteboardSnapshot(store, projectId)).toEqual(before);
    expect(store.db.prepare('SELECT node_id FROM whiteboard_images').all()).toEqual([{ node_id: image.id }]);
  });

  it('accepts bounded local transfers only, rejecting paths, oversized payloads and shared projects', () => {
    const { store, project, other } = fixture();
    const input = new Uint8Array(png);
    createTeamWorkspace(store.db, { workspaceName: 'Test workspace', ownerName: 'Test owner', projectId: other.id });
    expect(() => transferredWhiteboardBytes(store, other.id, input)).toThrow('local projects');
    for (const invalid of ['file:///example.png', { path: 'example.png' }, new Uint8Array(32),
      new Uint8Array(MAX_WHITEBOARD_IMAGE_SOURCE_BYTES + 1)]) {
      expect(() => transferredWhiteboardBytes(store, project.id, invalid)).toThrow('4 MiB');
    }
    const copy = transferredWhiteboardBytes(store, project.id, input);
    input.fill(0);
    expect(checkedWhiteboardPng(copy)).toEqual({ width: 1, height: 1 });
    expect(() => checkedWhiteboardPng(transferredWhiteboardBytes(store, project.id, input))).toThrow('valid PNG');
    expect(store.db.prepare('SELECT COUNT(*) AS count FROM whiteboard_images').get()).toEqual({ count: 0 });
  });

  it('stores one bounded image draft in SQLite and retrieves it only by project and node', () => {
    const { file, store, project, other } = fixture();
    const saved = createWhiteboardImage(store, { projectId: project.id, title: 'Sketch screenshot', x: 10, y: 20, png });
    expect(saved).toMatchObject({ contentKind: 'image', planState: 'draft', title: 'Sketch screenshot' });
    expect(whiteboardImageDataUrl(store, { projectId: project.id, nodeId: saved.id }))
      .toBe(`data:image/png;base64,${png.toString('base64')}`);
    expect(() => whiteboardImageDataUrl(store, { projectId: other.id, nodeId: saved.id })).toThrow('not available');
    store.close();
    stores.splice(stores.indexOf(store), 1);
    const reopened = new StudioStore(file);
    stores.push(reopened);
    expect(whiteboardImageDataUrl(reopened, { projectId: project.id, nodeId: saved.id })).toContain('data:image/png;base64,');
    deleteWhiteboardNode(reopened, { projectId: project.id, id: saved.id });
    expect(reopened.db.prepare('SELECT COUNT(*) AS count FROM whiteboard_images').get()).toEqual({ count: 0 });
    expect(() => whiteboardImageDataUrl(reopened, { projectId: project.id, nodeId: saved.id })).toThrow('not available');
  });

  it('rejects invalid and oversized images and stale or cross-project replacement', () => {
    const { store, project, other } = fixture();
    expect(() => checkedWhiteboardPng(Buffer.from('not an image'))).toThrow('valid PNG');
    const hugeDimensions = Buffer.from(png);
    hugeDimensions.writeUInt32BE(5000, 16);
    expect(() => checkedWhiteboardPng(hugeDimensions)).toThrow('dimensions');
    expect(() => createWhiteboardImage(store, { projectId: project.id, title: 'Oversized', x: 0, y: 0,
      png: Buffer.concat([png, Buffer.alloc(MAX_WHITEBOARD_IMAGE_BYTES)]) })).toThrow('size limit');
    const saved = createWhiteboardImage(store, { projectId: project.id, title: 'Plan', x: 0, y: 0, png });
    expect(() => replaceWhiteboardImage(store, { projectId: other.id, nodeId: saved.id, expectedUpdatedAt: saved.updatedAt, png }))
      .toThrow('not available');
    expect(() => replaceWhiteboardImage(store, { projectId: project.id, nodeId: saved.id, expectedUpdatedAt: 'stale', png }))
      .toThrow('changed since review');
    const accepted = acceptWhiteboardNodeDraft(store, { projectId: project.id, nodeId: saved.id, expectedUpdatedAt: saved.updatedAt });
    const updated = replaceWhiteboardImage(store, { projectId: project.id, nodeId: saved.id, expectedUpdatedAt: accepted.updatedAt, png });
    expect(updated.updatedAt).not.toBe(saved.updatedAt);
    expect(updated.planState).toBe('draft');
  });

  it('takes 20 images on every whiteboard and 100 in the project, and names the way out', () => {
    const { store, project: { id: projectId }, other } = fixture();
    const add = (boardId: string | null) => createWhiteboardImage(store, { projectId, title: 'Image', x: 0, y: 0, boardId, png });
    const refusal = (boardId: string | null) => { try { add(boardId); return ''; } catch (error) { return coreFailure('de', (error as Error).message); } };
    const inner = ['Map', 'Shop', 'Train', 'Menu', 'Music'].map(title => createWhiteboardNode(store, { projectId, title, x: 0, y: 0, subBoard: true }).id);
    for (const board of [null, ...inner.slice(0, 4)]) {
      for (let index = 0; index < 20; index++) add(board);
      if (board !== inner[3]) expect(refusal(board)).toBe('Dieses Whiteboard hat schon 20 Bilder. Lege für weitere ein Whiteboard im Whiteboard an.');
    }
    expect(refusal(inner[4]!)).toBe('Dieses Projekt hat schon 100 Bilder auf seinen Whiteboards. Lösche zuerst eines.');
    expect(store.db.prepare('SELECT COUNT(*) AS count FROM whiteboard_images').get()).toEqual({ count: 100 });
    expect(createWhiteboardImage(store, { projectId: other.id, title: 'Image', x: 0, y: 0, png }).contentKind).toBe('image');
  });

  it('keeps an image in draft until explicit acceptance and returns content edits to draft', () => {
    const { store, project } = fixture();
    expect(() => createWhiteboardNode(store, { projectId: project.id, title: 'No chooser', x: 0, y: 0,
      shape: 'note', contentKind: 'image', planState: 'draft' })).toThrow('explicit local PNG selection');
    const saved = createWhiteboardImage(store, { projectId: project.id, title: 'First caption', x: 0, y: 0, png });
    expect(() => updateWhiteboardNode(store, { projectId: project.id, id: saved.id,
      contentKind: 'plain', expectedUpdatedAt: saved.updatedAt })).toThrow('image picker');
    const accepted = acceptWhiteboardNodeDraft(store, { projectId: project.id, nodeId: saved.id,
      expectedUpdatedAt: saved.updatedAt });
    const edited = updateWhiteboardNode(store, { projectId: project.id, id: saved.id,
      title: 'New caption', expectedUpdatedAt: accepted.updatedAt });
    expect(edited).toMatchObject({ contentKind: 'image', planState: 'draft', title: 'New caption' });
    expect(store.snapshot(project.id).cards).toHaveLength(0);
    expect(store.snapshot(project.id).sessions).toHaveLength(0);
  });
});
