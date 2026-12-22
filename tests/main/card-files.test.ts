import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { CardFiles } from '../../src/main/card-files';
import { StudioStore } from '../../src/main/store';
import { CARD_FILE } from '../../src/shared/new-card';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-card-files-'));
  const database = join(root, 'studio.sqlite'), images = join(root, 'profile', 'card-images');
  let store = new StudioStore(database);
  onTestFinished(() => { store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });
  mkdirSync(join(root, 'project'));
  const project = store.createProject({ name: 'Synthetic', path: join(root, 'project') });
  const columnId = store.snapshot(project.id).columns[0]!.id;
  let files = new CardFiles(store, images);
  const file = (name: string, text = 'synthetic') => { const path = join(root, name); writeFileSync(path, text); return path; };
  return { root, images, file, fields: { projectId: project.id, columnId, title: 'With files' },
    get store() { return store; }, get files() { return files; },
    cards: () => store.snapshot(project.id).cards,
    restart() { store.close(); store = new StudioStore(database); files = new CardFiles(store, images); } };
}

it('links chosen files together with the new card and never shows their path', () => {
  const f = fixture();
  const notes = f.files.stage(f.file('notes.pdf')), script = f.files.stage(f.file('run.cmd'));
  expect(notes).toEqual({ id: expect.any(String), name: 'notes.pdf', size: 9, canOpen: true });
  expect(script.canOpen).toBe(false);
  expect(f.files.stage(join(f.root, 'notes.pdf')).id).toBe(notes.id);
  expect(f.cards()).toEqual([]);
  const card = f.files.createCard({ ...f.fields, description: 'Two files', priority: 'high', labels: ['ui'], files: [notes.id, script.id] });
  expect(card).toMatchObject({ description: 'Two files', priority: 'high', labels: ['ui'] });
  f.restart();
  expect(f.store.cardAttachments(card.id).map(item => item.name).sort()).toEqual(['notes.pdf', 'run.cmd']);
  expect(existsSync(join(f.root, 'notes.pdf'))).toBe(true);
});

it('creates no card when a chosen file is gone, unknown or one too many', () => {
  const f = fixture();
  const gone = f.files.stage(f.file('gone.txt')), kept = f.files.stage(f.file('kept.txt'));
  rmSync(join(f.root, 'gone.txt'));
  expect(() => f.files.createCard({ ...f.fields, files: [kept.id, gone.id] })).toThrow(CARD_FILE.gone + 'gone.txt');
  expect(() => f.files.createCard({ ...f.fields, files: ['made-up'] })).toThrow(CARD_FILE.unknown);
  expect(() => f.files.createCard({ ...f.fields, files: 'kept' as unknown as string[] })).toThrow(CARD_FILE.unknown);
  const many = Array.from({ length: 21 }, (_, index) => f.files.stage(f.file(`many-${index}.txt`)).id);
  expect(() => f.files.createCard({ ...f.fields, files: many })).toThrow(CARD_FILE.many);
  expect(f.cards()).toEqual([]);
  // The choice survives the refused attempt.
  expect(f.files.createCard({ ...f.fields, files: [kept.id] }).title).toBe('With files');
});

it('refuses folders, relative and missing paths before anything is remembered', () => {
  const f = fixture();
  expect(() => f.files.stage(f.root)).toThrow(CARD_FILE.kind);
  expect(() => f.files.stage('notes.txt')).toThrow(CARD_FILE.kind);
  expect(() => f.files.stage(join(f.root, 'missing.txt'))).toThrow(CARD_FILE.kind);
  expect(() => f.files.stage(undefined as unknown as string)).toThrow(CARD_FILE.kind);
});

it('keeps a pasted image in the app folder until its last link is removed', () => {
  const f = fixture();
  const pasted = f.files.stageImage(png);
  expect(pasted).toEqual({ id: expect.any(String), name: expect.stringMatching(/^\d{4}-\d\d-\d\d-\d{6}-[0-9a-f]{8}\.png$/), size: png.length, canOpen: true });
  expect(readFileSync(join(f.images, pasted.name))).toEqual(png);
  const card = f.files.createCard({ ...f.fields, files: [pasted.id] });
  f.restart();
  f.files.sweep();
  f.files.sweep(0);
  const [attachment] = f.store.cardAttachments(card.id);
  expect(attachment).toMatchObject({ name: pasted.name, available: true, canOpen: true });
  f.files.removeAttachment({ cardId: card.id, attachmentId: attachment!.id });
  expect(f.store.cardAttachments(card.id)).toEqual([]);
  expect(readdirSync(f.images)).toEqual([]);
});

it('keeps starting when one old image cannot be read, and still removes the others', () => {
  const f = fixture();
  const old = f.files.stageImage(png);
  const unreadable = '2026-01-01-000000-0123abcd.png';
  symlinkSync(join(f.root, 'gone'), join(f.images, unreadable), 'junction');
  f.restart();
  expect(() => f.files.sweep(0)).not.toThrow();
  expect(readdirSync(f.images)).not.toContain(old.name);
});

it('accepts only real images of a limited size', () => {
  const f = fixture();
  expect(() => f.files.stageImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toThrow(CARD_FILE.image);
  expect(() => f.files.stageImage(Buffer.concat([png, Buffer.alloc(10 * 1024 * 1024)]))).toThrow(CARD_FILE.size);
  expect(() => f.files.stageImage('png' as unknown as Uint8Array)).toThrow(CARD_FILE.image);
  expect(existsSync(f.images) ? readdirSync(f.images) : []).toEqual([]);
});

it('forgets released files and deletes only unused images of its own', () => {
  const f = fixture();
  const own = f.file('own.txt');
  const staged = f.files.stage(own), pasted = f.files.stageImage(png);
  f.files.release([staged.id, pasted.id, 'unknown']);
  expect(existsSync(own)).toBe(true);
  expect(readdirSync(f.images)).toEqual([]);
  expect(() => f.files.createCard({ ...f.fields, files: [staged.id] })).toThrow(CARD_FILE.unknown);
  const old = f.files.stageImage(png), fresh = f.files.stageImage(png);
  writeFileSync(join(f.images, 'someone-else.png'), 'foreign');
  utimesSync(join(f.images, old.name), new Date(0), new Date(0));
  utimesSync(join(f.images, 'someone-else.png'), new Date(0), new Date(0));
  // Still chosen in an open form.
  f.files.sweep();
  expect(readdirSync(f.images)).toHaveLength(3);
  f.restart();
  f.files.sweep();
  expect(readdirSync(f.images).sort()).toEqual([fresh.name, 'someone-else.png'].sort());
  // After a card was deleted for good nothing of it stays behind.
  f.files.sweep(0);
  expect(readdirSync(f.images)).toEqual(['someone-else.png']);
});
