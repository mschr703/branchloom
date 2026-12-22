import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { DiscussionActivityStore, whileReplying } from '../../src/main/team-typing';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace } from '../../src/main/team-workspace';
import { TYPING_LIFETIME_MS } from '../../src/shared/team-typing';

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-typing-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  onTestFinished(() => {
    store.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  });
  const projectId = store.createProject({ name: 'Synthetic project', path: root }).id;
  const columnId = store.snapshot(projectId).columns[0]!.id;
  const topic = store.createCard({ projectId, columnId, title: 'Review' }).id;
  const otherTopic = store.createCard({ projectId, columnId, title: 'Planning' }).id;
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team', projectId, ownerName: 'Owner' });
  const viewer = acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'viewer').secret, 'Viewer');
  const activity = new DiscussionActivityStore();
  const pulse = { clientId: randomUUID(), topicCardId: topic, typing: true };
  const publish = (listener: string, now: number) =>
    activity.publish(store, owner.credential, projectId, listener, pulse, now);
  const read = (now: number, scope: string | null = topic) =>
    activity.read(store, viewer.credential, projectId, scope, now);
  return { store, projectId, topic, otherTopic, owner, activity, publish, read };
}

it('shows one person with the longest remaining time across connected windows', () => {
  const { store, projectId, topic, otherTopic, owner, activity, publish, read } = fixture();
  const person = { id: owner.owner.id, name: 'Owner' };
  publish('window-a', 0);
  publish('window-b', 1_000);

  expect(read(1_250).people).toEqual([{ ...person, visibleForMs: TYPING_LIFETIME_MS - 250 }]);
  expect(activity.read(store, owner.credential, projectId, topic, 1_250).people).toEqual([]);
  expect(read(1_250, otherTopic).people).toEqual([]);
  expect(read(1_250, null).people).toEqual([]);

  // Refresh the first entry so insertion order cannot determine the displayed lifetime.
  publish('window-a', 1_500);
  expect(read(1_750).people).toEqual([{ ...person, visibleForMs: TYPING_LIFETIME_MS - 250 }]);
  activity.disconnect('window-a');
  expect(read(1_750).people).toEqual([{ ...person, visibleForMs: TYPING_LIFETIME_MS - 750 }]);
  activity.disconnect('window-b');
  expect(read(1_750).people).toEqual([]);
});

it('expires typing at the exact lifetime boundary', () => {
  const { publish, read, owner } = fixture();
  publish('window', 0);
  expect(read(TYPING_LIFETIME_MS - 1).people).toEqual([{ id: owner.owner.id, name: 'Owner', visibleForMs: 1 }]);
  expect(read(TYPING_LIFETIME_MS).people).toEqual([]);
});

it.each(['finishes', 'fails'])('keeps the manager visible when an older reply %s', async (outcome) => {
  const { store, projectId, topic, otherTopic, read } = fixture();
  const first = Promise.withResolvers<void>();
  const second = Promise.withResolvers<void>();
  expect(read(0).manager).toBe(false);
  const older = whileReplying(store, projectId, topic, () => first.promise);
  expect(read(0).manager).toBe(true);
  const newer = whileReplying(store, projectId, topic, () => second.promise);
  expect(read(0).manager).toBe(true);
  expect(read(0, otherTopic).manager).toBe(false);
  expect(read(0, null).manager).toBe(false);

  if (outcome === 'fails') {
    first.reject(new Error('Synthetic failure'));
    await expect(older).rejects.toThrow('Synthetic failure');
  } else {
    first.resolve();
    await older;
  }
  expect(read(0).manager).toBe(true);
  second.resolve();
  await newer;
  expect(read(0).manager).toBe(false);
});
