import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { PersonalPrompts } from '../../src/main/personal-prompts';
import type { TeamRemoteClient } from '../../src/main/team-remote-client';
import { promptPreview, type PersonalPromptRequest, type PersonalPromptResult } from '../../src/shared/personal-prompts';

const draft = {name:'Station prüfen',icon:'check',message:'Prüfe {card} in {project} für {selection}.',favorite:true} as const;
function library(result:PersonalPromptResult) {
  if (!('library' in result)) throw Error('Expected the private library.');
  return result.library;
}

function fixture() {
  const root = mkdtempSync(join(tmpdir(),'personal-prompts-'));
  const file = join(root,'db.sqlite');
  let store = new StudioStore(file);
  onTestFinished(() => { store.close(); rmSync(root,{recursive:true,force:true,maxRetries:5}); });
  const projectId = store.createProject({name:'Radverleih',path:root}).id;
  const team = { workspaceId:randomUUID(), expectedMemberId:randomUUID() };
  const session = { memberId:team.expectedMemberId, fingerprint:randomUUID() };
  const project = { id:projectId,name:'Shared project',canStartAgent:true,canManageTask:true,canAcceptPlan:true,archived:false };
  const remote = { checkoutSession:vi.fn(async () => ({...session})), workspace:vi.fn(async () => ({
    member:{workspaceId:team.workspaceId,id:session.memberId,revokedAt:null},projects:[project],
  })) };
  // An opaque synthetic token stands in for OS protection. Never touch the real device key.
  const vault = new Map<string,string>();
  const protection = {
    isAsyncEncryptionAvailable:vi.fn(async () => true),
    encryptStringAsync:vi.fn(async (value:string) => {
      const token = randomUUID(); vault.set(token,value); return Buffer.from(token);
    }),
    decryptStringAsync:vi.fn(async (value:Buffer) => ({result:vault.get(value.toString())!,shouldReEncrypt:false})),
  };
  const handle = (input:PersonalPromptRequest) =>
    new PersonalPrompts(store,remote as unknown as TeamRemoteClient,protection).handle(input);
  const restart = () => { store.close(); store = new StudioStore(file); };
  const saved = () => store.db.prepare("SELECT value_json FROM settings WHERE key LIKE 'personal-prompts/%'").pluck().all();
  const save = {projectId,action:'save',revision:null,prompt:draft} as const;
  return {projectId,team,session,project,remote,handle,save,restart,saved,protection,vault};
}

it('persists protected definitions only and expands explicit literal values only for a checked draft',async () => {
  const f = fixture();
  const original = library(await f.handle(f.save));
  expect(original.prompts).toMatchObject([draft]);
  expect(JSON.stringify(f.saved())).not.toContain('Station');
  f.restart();
  expect(library(await f.handle({projectId:f.projectId,action:'read'}))).toEqual(original);
  const prepare = {projectId:f.projectId,action:'prepare',id:original.prompts[0]!.id,
    revision:original.revision!,values:{card:'Kasse',selection:'Fahrrad 2'}} as const;
  expect(await f.handle({...prepare,values:{}})).toEqual({error:'invalid'});
  expect(await f.handle(prepare)).toEqual({text:'Prüfe Kasse in Radverleih für Fahrrad 2.'});
  expect([...f.vault.values()].join('')).not.toContain('Fahrrad 2');
  expect(f.remote.workspace).not.toHaveBeenCalled();
  expect(promptPreview('{selection} {project}','Test',{selection:'{project}'}).text).toBe('{project} Test');
});

it('rejects unknown fields, sensitive text and paths before persistence or insertion',async () => {
  const f = fixture();
  for (const message of ['{thread}','{{card}}','{path}','{project.id}','{project','x'.repeat(601)]) {
    expect(await f.handle({...f.save,prompt:{...draft,message}})).toEqual({error:'invalid'});
  }
  for (const message of ['C:\\Tests\\private.md','/test/fixtures/file.md','sk-'+'z'.repeat(32)]) {
    expect(await f.handle({...f.save,prompt:{...draft,message}})).toEqual({error:'unsafe'});
  }
  expect(f.saved()).toEqual([]);
  const current = library(await f.handle(f.save));
  expect(await f.handle({projectId:f.projectId,action:'prepare',revision:current.revision!,id:current.prompts[0]!.id,
    values:{card:'Kasse',selection:'D:\\Private\\Titel'}})).toEqual({error:'unsafe'});
});

it('prevents stale overwrite and requires a distinct confirmation for deletion',async () => {
  const f = fixture();
  const initial = library(await f.handle(f.save));
  const update = {...f.save,revision:initial.revision,prompt:{...initial.prompts[0]!,name:'Neuer Name'}};
  const results = await Promise.all([f.handle(update),f.handle(update)]);
  expect(results.filter(x=>'error' in x && x.error==='changed')).toHaveLength(1);
  const saved = library(results.find(x=>'library' in x)!);
  expect(saved.prompts).toMatchObject([{name:'Neuer Name'}]);
  const copy = library(await f.handle({...f.save,revision:saved.revision}));
  expect(new Set(copy.prompts.map(p=>p.id)).size).toBe(2);
  const remove = {projectId:f.projectId,action:'delete',revision:copy.revision!,id:copy.prompts[0]!.id,confirmed:true} as const;
  expect(await f.handle({...remove,confirmed:false as never})).toEqual({error:'invalid'});
  expect(library(await f.handle(remove)).prompts).toEqual(copy.prompts.slice(1));
  expect(await f.handle(remove)).toEqual({error:'changed'});
});

it('isolates membership, blocks a changed session and never sends content to the team',async () => {
  const f = fixture();
  const request = {...f.save,team:f.team};
  const saved = library(await f.handle(request));
  const local = {projectId:f.projectId,action:'read'} as const;
  expect(library(await f.handle(local)).prompts).toEqual([]);
  const prepare = { ...local, team:f.team,action:'prepare',id:saved.prompts[0]!.id,revision:saved.revision!,
    values:{card:'Kasse',selection:'Nicht teilen'}} as const;
  expect(await f.handle(prepare)).toEqual({text:'Prüfe Kasse in Shared project für Nicht teilen.'});
  f.project.canStartAgent = false;
  expect(await f.handle(prepare)).toEqual({error:'unavailable'});
  f.project.canStartAgent = true;
  f.remote.checkoutSession.mockResolvedValueOnce({...f.session,fingerprint:'old'});
  expect(await f.handle(prepare)).toEqual({error:'unavailable'});
  f.session.memberId = randomUUID();
  expect(await f.handle(prepare)).toEqual({error:'unavailable'});
  expect(library(await f.handle({...local,team:{...f.team,expectedMemberId:f.session.memberId}})).prompts).toEqual([]);
  const calls = JSON.stringify([f.remote.workspace.mock.calls,f.remote.checkoutSession.mock.calls]);
  for (const text of ['Nicht teilen','Kasse',draft.message,draft.name]) expect(calls).not.toContain(text);
});

it('fails closed without protection, never replacing an unreadable library',async () => {
  const f = fixture();
  f.protection.isAsyncEncryptionAvailable.mockResolvedValueOnce(false);
  expect(await f.handle(f.save)).toEqual({error:'unavailable'});
  expect(f.saved()).toEqual([]);
  await f.handle(f.save);
  const before = f.saved();
  f.vault.clear();
  expect(await f.handle(f.save)).toEqual({error:'unavailable'});
  expect(f.saved()).toEqual(before);
});
