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

it('blocks withdrawn releases immediately on client update and keeps removal available',async()=>{
  const {store,change,projectId}=setup();
  change('install');
  const app = new DeviceExtensions(store, () => ['repository-report@1.0.0']);
  expect(app.catalog().find(x=>x.id==='repository-report')).toMatchObject({
    installed:true, installedVersion:'1.0.0', enabled:false, blocked:true,
  });
  await expect(app.report(projectId)).rejects.toThrow('disabled');
  for(const action of ['install','enable'] as const) {
    expect(()=>app.change({id:'repository-report',version:'1.0.0',action})).toThrow('withdrawn');
  }
  app.change({id:'repository-report',version:'1.0.0',action:'remove'});
  expect(new DeviceExtensions(store).enabled('repository-report')).toBe(false);
});

it('reports recognizable file formats without inferring the engine from generic files',async()=>{
  const { root, projectId, ext, change } = setup();
  const git=(...args:string[])=>execFileSync('git',['-c','user.name=Test','-c','user.email=test@example.invalid',
    '-c','commit.gpgsign=false', ...args], {cwd:root,windowsHide:true});
  git('init','-q');
  const names=['wheel.BLEND','shop.prefab','terrain.tscn','sphere.glb','world.gltf','server.cs','robot.gd'];
  for(const name of names)writeFileSync(join(root,name),'private-content');
  git('add','--force',...names); git('commit','-qm','Initial');
  change('install');
  const result=await ext.report(projectId);
  expect(result.formats).toEqual([{tool:'Blender',count:1},{tool:'Godot',count:1},{tool:'Unity',count:1},{tool:'glTF',count:2}]);
  expect(JSON.stringify(result)).not.toMatch(/wheel|terrain|sphere|private-content|server/);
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

it('requires a new grant for an online revision and rejects adapter, publisher or permission changes', async () => {
  const { store, ext, change } = setup();
  const { descriptors } = await import('../../src/shared/extensions');
  const release = { ...descriptors[1], version: '1.1.0' };
  let releases: unknown[] = [release];
  change('install');
  const updated = new DeviceExtensions(store, () => [], () => releases);
  expect(updated.enabled('repository-report')).toBe(false);
  expect(updated.catalog()[1]).toMatchObject({ version: '1.1.0', installed: true, review: true });
  updated.change({ action: 'install', id: 'repository-report', version: '1.1.0' });
  expect(updated.enabled('repository-report')).toBe(true);
  expect(ext.enabled('repository-report')).toBe(false);
  for (const bad of [{ adapter: 'shell' }, { publisher: 'other' }, { permissions: ['write'] }, { command: 'anything' }]) {
    releases = [{ ...release, ...bad }];
    expect(updated.enabled('repository-report')).toBe(false);
    expect(updated.catalog()[1]?.version).toBe('1.0.0');
  }
});
