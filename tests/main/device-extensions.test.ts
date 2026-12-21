import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { expect, it, onTestFinished } from 'vitest';
import { DeviceExtensions } from '../../src/main/extensions';
import { StudioStore } from '../../src/main/store';
import type { ExtensionChange } from '../../src/shared/extensions';

function setup() {
  const root = mkdtempSync(join(tmpdir(), 'bl-ext-'));
  const store = new StudioStore(join(root, 'test.sqlite'));
  const projectId = store.createProject({ name: 'Extensions', path: root }).id;
  onTestFinished(() => { store.close(); rmSync(root, { force: true, recursive: true, maxRetries: 5 }); });
  const ext = new DeviceExtensions(store);
  const change = (action: ExtensionChange['action']) => ext.change({ id: 'repository-report', version: '1.0.0', action });
  return { root, projectId, ext, store, change };
}

it('keeps extension grants local and separates disable, enable, removal and permission changes', async () => {
  const { projectId, ext, store, change } = setup();
  expect(ext.catalog().every(item => !item.installed && !item.enabled)).toBe(true);
  await expect(ext.report(projectId)).rejects.toThrow('disabled');
  expect(() => change('enable')).toThrow();
  expect(() => ext.change({id:'other', action:'install', version:'1.0.0'} as unknown as ExtensionChange)).toThrow();
  expect(() => ext.change({id:'repository-report', action:'install', version:'2.0.0'})).toThrow();
  change('install');
  expect(new DeviceExtensions(store).enabled('repository-report')).toBe(true);
  expect(ext.enabled('studio-models')).toBe(false);
  change('disable');
  expect(ext.enabled('repository-report')).toBe(false);
  change('enable');
  store.db.prepare("UPDATE settings SET value_json = ? WHERE key = 'local.extension.repository-report'")
    .run(JSON.stringify({ grant: {version:'1.0.0'}, enabled:true }));
  expect(ext.enabled('repository-report')).toBe(false);
  expect(() => change('enable')).toThrow();
  change('install');
  change('remove');
  expect(ext.catalog().every(entry => !entry.installed)).toBe(true);
});

it('counts only files from a committed tree and returns no names, contents or paths', async () => {
  const { root, projectId, ext, change } = setup();
  const git = (...args:string[]) => execFileSync('git',['-c','user.name=Test','-c','user.email=test@example.invalid',
    '-c','commit.gpgsign=false', ...args], {cwd:root,windowsHide:true});
  git('init','-q');
  for(const name of ['private-one.ts','private-two.TS','.env']) writeFileSync(join(root,name),'secret-fixture');
  git('add','--force','private-one.ts','private-two.TS','.env'); git('commit','-qm','Initial');
  writeFileSync(join(root,'untracked.ts'),'untracked');
  change('install');
  const report = await ext.report(projectId);
  expect(report.total).toBe(3);
  expect(report.groups).toEqual([{extension:'.ts',count:2},{extension:'',count:1}]);
  expect(JSON.stringify(report)).not.toMatch(/private|secret|env|untracked/);
  const pending = ext.report(projectId);
  change('disable');
  await expect(pending).rejects.toThrow('changed');
});
