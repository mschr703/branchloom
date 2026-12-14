import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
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
  const actor = randomUUID(), other = randomUUID();
  const first = device.setCheckout(workspace, firstProject, actor, join(root, 'first'));
  device.setCheckout(workspace, secondProject, actor, join(root, 'second'));
  expect(device.checkout(workspace, firstProject, actor)).toBe(first);
  expect(device.checkout(workspace, firstProject, other)).toBeNull();
  const independent = device.setCheckout(workspace, firstProject, other, join(root, 'another'));
  expect(() => device.setCheckout(workspace, firstProject, actor, 'relative/repo')).toThrow('absolute');
  expect(() => device.checkout(workspace, firstProject, '')).toThrow('Invalid');
  expect(() => device.setCheckout(workspace, firstProject, 'bad', first)).toThrow('Invalid');
  db.close();
  const reopened = new Database(file);
  try {
    const stored = new TeamMemberDevice(reopened);
    expect(stored.deviceId()).toBe(id);
    expect(stored.checkout(workspace, firstProject, actor)).toBe(first);
    expect(stored.checkout(workspace, firstProject, other)).toBe(independent);
    expect(stored.checkout(workspace, secondProject, actor)).not.toBe(first);
    expect(stored.checkout(workspace, randomUUID(), actor)).toBeNull();
    expect(stored.checkout(randomUUID(), firstProject, actor)).toBeNull();
  } finally { reopened.close(); }
});

it('keeps unowned legacy mappings intact but never gives them to the next signed-in member', () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-member-device-')); roots.push(root);
  const db = new Database(join(root, 'local.sqlite'));
  const workspace = randomUUID(), project = randomUUID(), actor = randomUUID();
  const path = join(root, 'legacy');
  try {
    db.exec(`CREATE TABLE team_member_checkouts (workspace_id TEXT NOT NULL, project_id TEXT NOT NULL,
      checkout_path TEXT NOT NULL, PRIMARY KEY(workspace_id, project_id))`);
    db.prepare('INSERT INTO team_member_checkouts VALUES (?,?,?)').run(workspace, project, path);
    const device = new TeamMemberDevice(db);
    expect(device.checkout(workspace, project, actor)).toBeNull();
    device.setCheckout(workspace, project, actor, join(root, 'chosen'));
    expect(new TeamMemberDevice(db).checkout(workspace, project, randomUUID())).toBeNull();
    expect(db.prepare('SELECT checkout_path FROM team_member_checkouts').get()).toEqual({ checkout_path: path });
  } finally { db.close(); }
});

it('opens only a worktree under the local app-data base', () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-member-path-')); roots.push(root);
  const base = join(root, 'worktrees'); const project = randomUUID(); const run = randomUUID();
  const path = join(base, project, run);
  mkdirSync(path, { recursive: true });
  expect(localMemberWorktreePath(base, project, run)).toBe(realpathSync.native(path));
  expect(localMemberWorktreePath(base, project, randomUUID())).toBeNull();
  const redirected = randomUUID();
  symlinkSync(path, join(base, project, redirected), 'junction');
  expect(() => localMemberWorktreePath(base, project, redirected)).toThrow('redirected');
  expect(() => localMemberWorktreePath(base, '../outside', run)).toThrow('Invalid');
});
