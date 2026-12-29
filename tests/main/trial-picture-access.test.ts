import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { composeStart, includedFileArgs } from '../../src/main/start-package';
import { expect, it, onTestFinished } from 'vitest';
import { attachTrialPicture, cardPictureBytes, cardPictures, givePictures, removeCardPicture, startPictures, sweepCardPictures } from '../../src/main/card-feedback';
import { feedbackFolder } from '../../src/main/feedback-rounds';
import { bindRunSources, runSourceLost } from '../../src/main/run-source-access';
import { StudioStore } from '../../src/main/store';

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-trial-access-'));
  const store = new StudioStore(join(root, 'test.sqlite'));
  onTestFinished(() => {
    store.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  });
  const projectId = store.createProject({ name: 'Synthetic', path: root }).id;
  const card = (title: string) => store.createCard({ projectId, title, columnId: store.snapshot(projectId).columns[0]!.id });
  const run = (cardId: string) => {
    const s = store.createSession({ cardId, agentId: store.agents()[0]!.id });
    store.finishSession(s.id, 'exited', 0);
    return s.id;
  };
  const source = card('Source').id, writer = run(source);
  const scope = { cardId: card('Target').id }, recipient = run(scope.cardId);
  const revision = randomUUID(), when = new Date().toISOString();
  const reference = card('Reference').id;
  store.db.prepare('INSERT INTO card_knowledge(id,text_hash,stamp,created_at) VALUES (?,?,?,?)')
    .run(reference, 'a'.repeat(64), randomUUID(), when);
  bindRunSources(store.db, writer, source, null, [reference]);
  store.db.transaction(() => attachTrialPicture(store, scope.cardId, revision,
    Buffer.from('preview'), 'Revision', when, [writer, recipient]))();
  const id = cardPictures(store, scope)[0]!.id;
  const folder = join(feedbackFolder(store.worktreeBase), 'cards', scope.cardId);
  const preview = join(folder, 'trial-' + revision + '.png');
  const normal = join(root, 'ordinary.png');
  writeFileSync(normal, 'ordinary');
  givePictures(store, scope, [{ path: normal, said: 'Mine', marked: false, takenAt: when }]);
  const revoke = () => store.db.prepare('DELETE FROM card_knowledge WHERE id=?').run(reference);
  return { store, writer, scope, id, preview, revoke, run, normal };
}

it.each(['withdraw', 'delete'] as const)('protects a combined image and keeps the separate personal picture on %s', reason => {
  const { store, writer, scope, id, preview, revoke } = fixture();
  const first = startPictures(store, scope, 'claude');
  expect(first.part?.count).toBe(2);
  expect(first.args[0]).toContain('--add-dir=');
  expect(first.part?.reports).toContain(writer);
  if (reason === 'withdraw') revoke();
  else store.db.prepare('DELETE FROM sessions WHERE id=?').run(writer);
  expect(first.assertCurrent).toThrow();
  expect(() => cardPictureBytes(store, scope, id)).toThrow();
  const remaining = cardPictures(store, scope);
  expect(remaining.map(p => p.said)).toEqual(['Mine']);
  expect(cardPictureBytes(store, scope, remaining[0]!.id).toString()).toBe('ordinary');
  const second = startPictures(store, scope, 'claude');
  expect(existsSync(preview)).toBe(false);
  expect(second.part?.count).toBe(1);
  expect(second.part?.text).not.toContain(preview);
  expect(second.part?.text).not.toContain('Static preview');
  expect(second.part?.text).toContain('Mine');
  expect(second.part?.reports).not.toContain(writer);
  expect(second.args[0]).toContain('--add-dir=');
});

it('propagates the picture references to the next session and never deletes files for a rolled-back withdrawal', () => {
  const { store, scope, id, preview, revoke, run } = fixture();
  const next = run(scope.cardId);
  const start = startPictures(store, scope, 'codex');
  bindRunSources(store.db, next, scope.cardId, null, [], start.part!.reports!);
  expect(runSourceLost(store.db, next, false)).toBe(false);
  expect(() => store.db.transaction(() => {
    revoke();
    expect(runSourceLost(store.db, next, false)).toBe(true);
    expectWithheld(store, scope, 'folder');
    expect(existsSync(preview)).toBe(true);
    throw Error('rollback');
  })()).toThrow('rollback');
  expect(cardPictureBytes(store, scope, id).toString()).toBe('preview');
  revoke();
  sweepCardPictures(store);
  expect(existsSync(preview)).toBe(false);
  expect(runSourceLost(store.db, next, false)).toBe(true);
});

it('separates local pictures and the same card ID on different teams without expanding a folder grant', () => {
  const { store, scope, normal } = fixture();
  const first = { ...scope, workspaceId: randomUUID() }, second = { ...scope, workspaceId: randomUUID() };
  const add = (target: typeof first, said: string) =>
    givePictures(store, target, [{ path: normal, said, marked: false, takenAt: new Date().toISOString() }]);
  add(first, 'Team one');
  add(second, 'Team two');
  add(first, 'For one only');
  sweepCardPictures(store);
  const a = startPictures(store, first, 'claude'), b = startPictures(store, second, 'claude');
  const local = startPictures(store, scope, 'codex');
  expect(a.part?.count).toBe(2);
  expect(a.part?.text).toContain('For one only');
  expect(b.part?.count).toBe(1);
  expect(b.part?.text).toContain('Team two');
  expect(local.part?.count).toBe(2);
  expect(local.part?.text).not.toContain('Team');
  expect(a.args[0]).toBe('--add-dir=' + a.part?.folder);
  const folders = [a, b, local].map(item => item.part!.folder!);
  expect(new Set(folders).size).toBe(3);
  expect(folders.every(folder => folders.every(other => folder === other || !folder.startsWith(other)))).toBe(true);
  for (const target of [first, second]) {
    const picture = cardPictures(store, target)[0]!;
    expect(cardPictureBytes(store, target, picture.id).toString()).toBe('ordinary');
    expect(() => cardPictureBytes(store, scope, picture.id)).toThrow();
  }
  writeFileSync(join(folders[0]!, 'extra.txt'), 'unrelated');
  expect(a.assertCurrent).toThrow();
  expectWithheld(store, first, 'folder');
  expect(b.assertCurrent).not.toThrow();
  expect(local.assertCurrent).not.toThrow();
});

function expectWithheld(store: StudioStore, scope: { cardId: string; workspaceId?: string }, reason: 'folder' | 'absent') {
  for (const kind of ['codex', 'claude'] as const) {
    const start = startPictures(store, scope, kind);
    expect(start.args).toEqual([]);
    const composed = composeStart([start.part!]);
    expect(composed.parts).toEqual([]);
    expect(composed.text).toBe('');
    expect(composed.left).toEqual([{ id: 'pictures', reason }]);
  }
}

it('rolls back only newly copied files when an image disappears during attachment', () => {
  const { store, scope, preview, normal } = fixture();
  const picture = { path: normal, said: 'New', marked: false, takenAt: new Date().toISOString() };
  const names = () => readdirSync(dirname(preview)).sort();
  const before = names();
  expect(() => givePictures(store, scope, [picture, { ...picture, path: normal + '.gone' }])).toThrow();
  expect(names()).toEqual(before);
  expect(startPictures(store, scope, 'claude').part?.count).toBe(2);
});

it('can forget an unavailable picture on a card after its whole directory is gone', () => {
  const { store, scope, preview } = fixture();
  const team = { ...scope, workspaceId: randomUUID() };
  givePictures(store, team, [{ path: preview, said: 'Test', marked: false, takenAt: new Date().toISOString() }]);
  const folder = startPictures(store, team, 'claude').part!.folder!;
  rmSync(folder, { recursive: true, force: true });
  expectWithheld(store, team, 'absent');
  removeCardPicture(store, team, cardPictures(store, team)[0]!.id);
  expect(cardPictures(store, team)).toEqual([]);
  expect(existsSync(preview)).toBe(true);
});

it('does not grant a whole directory when the start text only has room for five pictures', () => {
  const { store, scope, normal, run } = fixture();
  const when = new Date().toISOString();
  givePictures(store, scope, Array.from({ length: 5 }, () => ({ path: normal, said: 'More', marked: false, takenAt: when })));
  const last = run(scope.cardId);
  store.db.transaction(() => attachTrialPicture(store, scope.cardId, randomUUID(), Buffer.from('other'), 'Last', when, [last]))();
  const files = startPictures(store, scope, 'codex');
  const more = startPictures(store, scope, 'claude');
  const title = { id: 'title' as const, text: 'a'.repeat(30_000 - files.part!.shorter!(5).text.length - 100) };
  const reports: string[] = [];
  const first = composeStart([title, files.part!], [], undefined, reports);
  expect(first.parts.find(part => part.id === 'pictures')?.count).toBe(5);
  expect(first.left).toContainEqual({ id: 'pictures', reason: 'size', count: 3 });
  expect(first.text).not.toContain('Last');
  expect(reports).not.toContain(last);
  const grant = composeStart([title, more.part!]);
  expect(grant.left).toContainEqual({ id: 'pictures', reason: 'size' });
  expect(includedFileArgs(grant.parts, more)).toEqual([]);
  expect(includedFileArgs(composeStart([more.part!]).parts, more)).toEqual(more.args);
});

it('keeps mixed legacy pictures readable on their own cards and explains the missing folder grant', () => {
  const { store, scope, normal, preview } = fixture();
  const team = { ...scope, workspaceId: randomUUID() }, other = randomUUID();
  const folder = dirname(preview), old = join(folder, '1-12345678.png');
  writeFileSync(old, 'legacy');
  store.db.prepare('INSERT INTO card_feedback_pictures VALUES (?,?,?,?,?,?,?,?)')
    .run(other, scope.cardId, team.workspaceId, '1-12345678.png', 'Earlier', 0, new Date().toISOString(), 1);
  givePictures(store, team, [{ path: normal, said: 'Team', marked: false, takenAt: new Date().toISOString() }]);
  sweepCardPictures(store);
  expect(cardPictureBytes(store, team, other).toString()).toBe('legacy');
  expect(cardPictures(store, team).map(row => row.said)).toEqual(['Earlier', 'Team']);
  expectWithheld(store, team, 'folder');
  expectWithheld(store, scope, 'folder');
  expect(existsSync(old) && existsSync(preview)).toBe(true);
});

it('leaves unrelated files alone when sweeping an otherwise orphaned picture folder', () => {
  const { store, scope, preview } = fixture();
  const other = join(dirname(preview), 'unrelated.txt');
  writeFileSync(other, 'not ours');
  store.db.prepare('DELETE FROM card_feedback_pictures WHERE card_id=?').run(scope.cardId);
  sweepCardPictures(store);
  expect(existsSync(other)).toBe(true);
  expect(existsSync(preview)).toBe(false);
});

it('cancels a previously prepared grant and reports missing pictures after a file disappears', () => {
  const { store, scope, preview } = fixture();
  const team = { ...scope, workspaceId: randomUUID() };
  givePictures(store, team, [{ path: preview, said: 'Test', marked: false, takenAt: new Date().toISOString() }]);
  const start = startPictures(store, team, 'claude');
  const folder = start.part!.folder!;
  rmSync(join(folder, readdirSync(folder)[0]!));
  expect(start.assertCurrent).toThrow();
  expectWithheld(store, team, 'absent');
});

it('does not expose a folder containing a previous, unbound trial or remove its files', () => {
  const { store, scope, id, preview } = fixture();
  store.db.prepare('DELETE FROM card_trial_picture_sources WHERE picture_id=?').run(id);
  expect(() => cardPictureBytes(store, scope, id)).toThrow();
  expectWithheld(store, scope, 'folder');
  sweepCardPictures(store);
  expect(existsSync(preview)).toBe(true);
});
