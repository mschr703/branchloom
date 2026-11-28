import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, expect, it } from 'vitest';
import { TeamMemberDevice, localMemberWorktreePath } from '../../src/main/team-member-device';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

it('keeps a device identity and separate checkout mappings across restarts', () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-member-device-')); roots.push(root);
  const file = join(root, 'local.sqlite');
  const workspace = randomUUID(); const firstProject = randomUUID(); const secondProject = randomUUID();
  const db = new Database(file);
  const device = new TeamMemberDevice(db);
  const id = device.deviceId();
  const first = device.setCheckout(workspace, firstProject, join(root, 'first'));
  device.setCheckout(workspace, secondProject, join(root, 'second'));
  expect(device.checkout(workspace, firstProject)).toBe(first);
  expect(() => device.setCheckout(workspace, firstProject, 'relative/repo')).toThrow('absolute');
  db.close();
  const reopened = new Database(file);
  try {
    const stored = new TeamMemberDevice(reopened);
    expect(stored.deviceId()).toBe(id);
    expect(stored.checkout(workspace, firstProject)).toBe(first);
    expect(stored.checkout(workspace, secondProject)).not.toBe(first);
    expect(stored.checkout(workspace, randomUUID())).toBeNull();
  } finally { reopened.close(); }
});

it('opens only a worktree under the local app-data base', () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-member-path-')); roots.push(root);
  const base = join(root, 'worktrees'); const project = randomUUID(); const run = randomUUID();
  const path = join(base, project, run);
  mkdirSync(path, { recursive: true });
  expect(localMemberWorktreePath(base, project, run)).toBe(realpathSync.native(path));
  expect(localMemberWorktreePath(base, project, randomUUID())).toBeNull();
  expect(() => localMemberWorktreePath(base, '../outside', run)).toThrow('Invalid');
});
