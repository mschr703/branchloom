import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { LocalProjectProfiles } from '../../src/main/local-project-profile';
import { StudioStore } from '../../src/main/store';
import { createTeamWorkspace } from '../../src/main/team-workspace';
import type { LocalProjectEdit } from '../../src/shared/local-project-profile';
import { projectProfileConflict } from '../../src/shared/team-project-profile';

const picture = 'A'.repeat(96 * 96 * 4);
let folder: string, store: StudioStore, profiles: LocalProjectProfiles, projectId: string;
const file = () => join(folder, 'studio.sqlite');
const open = () => { store = new StudioStore(file()); profiles = new LocalProjectProfiles(store); };
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'branchloom-local-profile-'));
  open();
  projectId = store.createProject({ name: 'Atlas', path: folder }).id;
});
afterEach(() => { store.close(); rmSync(folder, { recursive: true, force: true }); });

const edit = (change: Partial<LocalProjectEdit> = {}): LocalProjectEdit =>
  ({ expectedRevision: 0, name: 'Atlas', picture: null, color: 'none', ...change });
const empty = { goal: '', standards: '' };

it('renames a project on this device and keeps its picture and color after a restart', () => {
  expect(profiles.handle({ projectId })).toEqual({ projectId, name: 'Atlas', picture: null, revision: 0, details: { color: 'none', ...empty } });
  const saved = { projectId, name: 'Orchard', picture, revision: 1, details: { color: 'plum', ...empty } };
  expect(profiles.handle({ projectId, change: edit({ name: 'Orchard', picture, color: 'plum' }) })).toEqual(saved);
  expect(store.project(projectId)).toMatchObject({ name: 'Orchard', path: expect.any(String) });
  store.close();
  open();
  expect(profiles.handle({ projectId })).toEqual(saved);
  // A second window still shows the previous state.
  expect(() => profiles.handle({ projectId, change: edit({ name: 'Late' }) })).toThrow(projectProfileConflict);
  expect(store.project(projectId).name).toBe('Orchard');
});

it('rejects unusable names, pictures and colors without changing anything', () => {
  for (const change of [{ name: '' }, { name: ' Atlas 2' }, { name: 'a'.repeat(81) }, { name: 'two\nlines' }, { picture: 'AAAA' },
    { color: 'neon' as never }, { expectedRevision: -1 }])
    expect(() => profiles.handle({ projectId, change: edit(change) }), JSON.stringify(change)).toThrow('Invalid request body');
  expect(() => profiles.handle({ projectId: 'missing' })).toThrow();
  expect(profiles.handle({ projectId })).toMatchObject({ name: 'Atlas', revision: 0 });
});

it('keeps an older long name until someone changes it, and survives a damaged entry', () => {
  const long = 'x'.repeat(120);
  store.db.prepare('UPDATE projects SET name = ? WHERE id = ?').run(long, projectId);
  expect(profiles.handle({ projectId, change: edit({ name: long, color: 'blue' }) })).toMatchObject({ name: long, details: { color: 'blue' } });
  store.db.prepare('UPDATE settings SET value_json = ? WHERE key = ?').run('{"revision":1', 'local.project-profile/' + projectId);
  expect(profiles.handle({ projectId })).toMatchObject({ name: long, picture: null, revision: 0 });
});

it('leaves a project that belongs to a team to the team profile', () => {
  profiles.handle({ projectId, change: edit({ picture }) });
  createTeamWorkspace(store.db, { projectId, workspaceName: 'Team', ownerName: 'Mira' });
  expect(() => profiles.handle({ projectId })).toThrow('Project belongs to a team.');
  expect(() => profiles.handle({ projectId, change: edit({ expectedRevision: 1, name: 'Bypass' }) })).toThrow('Project belongs to a team.');
  expect(store.project(projectId).name).toBe('Atlas');
});
