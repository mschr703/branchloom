import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { TeamChatDrafts } from '../../src/main/team-chat-drafts';

const secure = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (value: string) => Buffer.from(`sealed:${[...value].reverse().join('')}`),
  decryptStringAsync: async (value: Buffer) => ({ result: [...value.toString().slice(7)].reverse().join(''), shouldReEncrypt: false }),
};
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const scope = { workspaceId: id(1), projectId: id(2), expectedMemberId: id(3) };
const chat = { topicCardId: null, inCard: false };

let root: string;
let members: Map<string, string>;
const listeners: Array<(workspaceId: string) => void> = [];
const connections = {
  get: async (workspaceId: string) => members.has(workspaceId) ? { memberId: members.get(workspaceId)! } : null,
  watch: (listener: (workspaceId: string) => void) => { listeners.push(listener); },
};
const start = () => new TeamChatDrafts(root, secure, connections);
const file = () => join(root, 'team-chat-drafts.bin');
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'branchloom-chat-drafts-'));
  members = new Map([[scope.workspaceId, scope.expectedMemberId]]); listeners.length = 0;
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

it('keeps started messages sealed and gives them back after a restart, apart for chat and card', async () => {
  const drafts = start();
  await drafts.save({ ...scope, ...chat, body: 'Die Route ist noch ' });
  await drafts.save({ ...scope, topicCardId: id(9), inCard: false, body: 'Im Kanal' });
  await drafts.save({ ...scope, topicCardId: id(9), inCard: true, body: 'In der Karte' });
  await drafts.save({ ...scope, ...chat, body: 'Die Route ist noch offen' });
  expect(readFileSync(file(), 'utf8')).not.toContain('Route');
  const again = await start().read(scope);
  expect(again).toHaveLength(3);
  expect(again).toEqual(expect.arrayContaining([{ ...chat, body: 'Die Route ist noch offen' },
    { topicCardId: id(9), inCard: false, body: 'Im Kanal' }, { topicCardId: id(9), inCard: true, body: 'In der Karte' }]));
});

it('removes an emptied message and leaves no file behind the last one', async () => {
  const drafts = start();
  await drafts.save({ ...scope, ...chat, body: 'Hallo' });
  await drafts.save({ ...scope, ...chat, body: ' \n' });
  expect(await drafts.read(scope)).toEqual([]);
  expect(existsSync(file())).toBe(false);
});

it('shows a text only to the account and project that wrote it', async () => {
  const drafts = start();
  await drafts.save({ ...scope, ...chat, body: 'Nur für mich' });
  expect(await drafts.read({ ...scope, projectId: id(7) })).toEqual([]);
  await expect(drafts.read({ ...scope, expectedMemberId: id(8) })).rejects.toThrow('Team action is not permitted');
  await expect(drafts.save({ ...scope, expectedMemberId: id(8), ...chat, body: 'Fremd' })).rejects.toThrow('Team action is not permitted');
  await expect(drafts.save({ ...scope, projectId: 'x', ...chat, body: 'Falsch' })).rejects.toThrow();
  expect(await drafts.read(scope)).toEqual([{ ...chat, body: 'Nur für mich' }]);
});

it('forgets the texts of a team when its sign-in is removed or belongs to someone else', async () => {
  const other = { workspaceId: id(5), projectId: id(6), expectedMemberId: id(4) };
  members.set(other.workspaceId, other.expectedMemberId);
  const drafts = start();
  await drafts.save({ ...scope, ...chat, body: 'Weg nach dem Abmelden' });
  await drafts.save({ ...other, ...chat, body: 'Bleibt' });
  // A renewed sign-in of the same member keeps everything.
  listeners.forEach(tell => tell(scope.workspaceId));
  expect(await drafts.read(scope)).toHaveLength(1);
  members.delete(scope.workspaceId);
  listeners.forEach(tell => tell(scope.workspaceId));
  expect(await drafts.read(other)).toEqual([{ ...chat, body: 'Bleibt' }]);
  members.set(scope.workspaceId, scope.expectedMemberId);
  expect(await drafts.read(scope)).toEqual([]);
});

it('drops the oldest text when there are too many and refuses one that is too long', async () => {
  const drafts = start();
  for (let n = 0; n < 101; n += 1) await drafts.save({ ...scope, topicCardId: id(1000 + n), inCard: false, body: `Text ${n}` });
  const kept = await drafts.read(scope);
  expect(kept).toHaveLength(100);
  expect(kept.some(item => item.topicCardId === id(1000))).toBe(false);
  expect(kept.some(item => item.topicCardId === id(1100))).toBe(true);
  await expect(drafts.save({ ...scope, ...chat, body: 'x'.repeat(2_001) })).rejects.toThrow();
});

it('starts again after a damaged file instead of blocking the chat', async () => {
  writeFileSync(file(), 'sealed:kaputt');
  const drafts = start();
  expect(await drafts.read(scope)).toEqual([]);
  await drafts.save({ ...scope, ...chat, body: 'Neu' });
  expect(await start().read(scope)).toEqual([{ ...chat, body: 'Neu' }]);
});

it('does not write a text when protected storage is unavailable', async () => {
  const drafts = new TeamChatDrafts(root, { ...secure, isAsyncEncryptionAvailable: async () => false }, connections);
  await expect(drafts.save({ ...scope, ...chat, body: 'Offen' })).rejects.toThrow('unavailable');
  expect(existsSync(file())).toBe(false);
});
