import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { attachTrialPicture, cardPictureBytes, cardPictures, givePictures, startPictures, sweepCardPictures } from '../../src/main/card-feedback';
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
    expect(startPictures(store, scope, 'claude')).toEqual({ part: null, args: [] });
    expect(existsSync(preview)).toBe(true);
    throw Error('rollback');
  })()).toThrow('rollback');
  expect(cardPictureBytes(store, scope, id).toString()).toBe('preview');
  revoke();
  sweepCardPictures(store);
  expect(existsSync(preview)).toBe(false);
  expect(runSourceLost(store.db, next, false)).toBe(true);
});

it('does not grant a directory shared by personal and team pictures of the same card', () => {
  const { store, scope, normal, revoke } = fixture();
  revoke();
  sweepCardPictures(store);
  const team = { ...scope, workspaceId: randomUUID() };
  givePictures(store, team, [{ path: normal, said: 'Team', marked: false, takenAt: new Date().toISOString() }]);
  expect(cardPictures(store, team).map(row => row.said)).toEqual(['Team']);
  expect(cardPictures(store, scope).map(row => row.said)).toEqual(['Mine']);
  expect(startPictures(store, team, 'claude')).toEqual({ part: null, args: [] });
  expect(startPictures(store, scope, 'codex')).toEqual({ part: null, args: [] });
});

it('does not expose a folder containing a previous, unbound trial or remove its files', () => {
  const { store, scope, id, preview } = fixture();
  store.db.prepare('DELETE FROM card_trial_picture_sources WHERE picture_id=?').run(id);
  expect(() => cardPictureBytes(store, scope, id)).toThrow();
  expect(startPictures(store, scope, 'claude')).toEqual({ part: null, args: [] });
  expect(startPictures(store, scope, 'codex')).toEqual({ part: null, args: [] });
  sweepCardPictures(store);
  expect(existsSync(preview)).toBe(true);
});
