import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { PersonalPrompts } from '../../src/main/personal-prompts';
import type { TeamMember } from '../../src/main/team-workspace';
import { promptPreview, type PersonalPromptRequest, type PersonalPromptResult } from '../../src/shared/personal-prompts';

const draft = {name:'Station prüfen',icon:'check',message:'Prüfe {card} in {project} für {selection}.',favorite:true} as const;
function library(result:PersonalPromptResult) {
  if (!('library' in result)) throw Error('Expected the private library.');
  return result.library;
}

function fixture(role:'owner'|'viewer'='owner') {
  const root = mkdtempSync(join(tmpdir(),'personal-prompts-'));
  const file = join(root,'db.sqlite');
  let store = new StudioStore(file);
  onTestFinished(() => { store.close(); rmSync(root,{recursive:true,force:true,maxRetries:5}); });
  const projectId = store.createProject({name:'Radverleih',path:root}).id;
  const team = { workspaceId:randomUUID(), expectedMemberId:randomUUID() };
  const session = { memberId:team.expectedMemberId, fingerprint:randomUUID() };
  const member:TeamMember = { workspaceId:team.workspaceId,id:session.memberId,displayName:'Test',role,revokedAt:null };
  const owner = role==='owner';
  const project = { id:projectId,name:'Shared project',archived:false,canReadCode:true,canEditDraft:owner,
    canStartAgent:owner,canManageTask:owner,canAcceptPlan:owner,canProposePlan:owner,canShareResult:owner };
  const remote = { checkoutSession:vi.fn(async () => ({...session})),
    workspace:vi.fn(async () => ({member:{...member},projects:[{...project}]})) };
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
    new PersonalPrompts(store,remote,protection).handle(input);
  const teamCopy = (...input:Parameters<PersonalPrompts['teamCopy']>) =>
    new PersonalPrompts(store,remote,protection).teamCopy(...input);
  const restart = () => { store.close(); store = new StudioStore(file); };
  const saved = () => store.db.prepare("SELECT value_json FROM settings WHERE key LIKE 'personal-prompts/%'").pluck().all();
  const linkTeam = () => {
    store.db.prepare("INSERT INTO team_workspaces (id,name,created_at) VALUES (?,'Test','now')").run(team.workspaceId);
    return store.db.prepare("INSERT INTO team_projects (project_id,workspace_id,added_at) VALUES (?,?,'now')")
      .run(projectId,team.workspaceId).changes===1;
  };
  const save = {projectId,action:'save',revision:null,prompt:draft} as const;
  return {projectId,team,session,member,project,remote,handle,teamCopy,save,restart,saved,protection,vault,linkTeam};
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

it.each(['read','prepare','save','delete'] as const)('rejects a local %s if the project joins a team during the operation',async action => {
  const f = fixture();
  const saved = library(await f.handle(f.save));
  const prompt = saved.prompts[0]!;
  const before = f.saved();
  let linked = false;
  if (action==='save' || action==='delete') {
    const encrypt = f.protection.encryptStringAsync.getMockImplementation()!;
    f.protection.encryptStringAsync.mockImplementationOnce(async value => {
      const sealed = await encrypt(value);
      linked = f.linkTeam();
      return sealed;
    });
  } else {
    const decrypt = f.protection.decryptStringAsync.getMockImplementation()!;
    f.protection.decryptStringAsync.mockImplementationOnce(async value => {
      const opened = await decrypt(value);
      linked = f.linkTeam();
      return opened;
    });
  }
  const request:PersonalPromptRequest = action==='read' ? {projectId:f.projectId,action}
    : action==='prepare' ? {projectId:f.projectId,action,id:prompt.id,revision:saved.revision!,values:{card:'Kasse',selection:'Fahrrad 2'}}
    : action==='delete' ? {projectId:f.projectId,action,id:prompt.id,revision:saved.revision!,confirmed:true}
    : {...f.save,revision:saved.revision,prompt:{...prompt,favorite:false}};
  expect(await f.handle(request)).toEqual({error:'unavailable'});
  expect(linked).toBe(true);
  expect(f.saved()).toEqual(before);
  expect(f.remote.checkoutSession).not.toHaveBeenCalled();
  expect(f.remote.workspace).not.toHaveBeenCalled();
});

it('lets viewers manage encrypted private templates without preparing or transmitting them',async () => {
  const f = fixture('viewer');
  const scope = { projectId:f.projectId,team:f.team };
  const saved = library(await f.handle({...f.save,...scope}));
  const prompt = saved.prompts[0]!;
  expect(prompt).toMatchObject(draft);
  expect(JSON.stringify(f.saved())).not.toContain(draft.name);
  f.restart();
  expect(library(await f.handle({...scope,action:'read'}))).toEqual(saved);
  const edited = library(await f.handle({...scope,action:'save',revision:saved.revision,prompt:{...prompt,favorite:false}}));
  expect(edited.prompts).toEqual([{...prompt,favorite:false}]);
  expect(await f.handle({...scope,action:'prepare',id:prompt.id,revision:edited.revision!,
    values:{card:'Kasse',selection:'Nur lokal'}})).toEqual({error:'unavailable'});
  const removed = library(await f.handle({...scope,action:'delete',id:prompt.id,revision:edited.revision!,confirmed:true}));
  expect(removed.prompts).toEqual([]);
  expect(library(await f.handle({...scope,action:'read'}))).toEqual(removed);
  const calls = JSON.stringify([f.remote.workspace.mock.calls,f.remote.checkoutSession.mock.calls]);
  for (const text of ['Nur lokal','Kasse',draft.message,draft.name,prompt.id]) expect(calls).not.toContain(text);
});

it('denies access before decryption when membership or the active project is no longer confirmed',async () => {
  const f = fixture('viewer');
  const saved = library(await f.handle({...f.save,team:f.team}));
  const before = f.saved();
  const read = {projectId:f.projectId,team:f.team,action:'read'} as const;
  const {member,project} = f;
  for (const workspace of [
    {member:{...member,revokedAt:'2026-01-01T00:00:00Z'},projects:[project]},
    {member:{...member,id:randomUUID()},projects:[project]},
    {member:{...member,workspaceId:randomUUID()},projects:[project]},
    {member,projects:[{...project,id:randomUUID()}]},
    {member,projects:[{...project,archived:true}]},
    {member,projects:[project,{...project,archived:true}]},
  ]) {
    f.remote.workspace.mockResolvedValueOnce(workspace);
    expect(await f.handle(read)).toEqual({error:'unavailable'});
  }
  f.member.revokedAt = '2026-01-01T00:00:00Z';
  expect(await f.handle({...f.save,team:f.team,revision:saved.revision})).toEqual({error:'unavailable'});
  expect(await f.handle({...read,action:'delete',id:saved.prompts[0]!.id,revision:saved.revision!,confirmed:true}))
    .toEqual({error:'unavailable'});
  expect(f.protection.decryptStringAsync).not.toHaveBeenCalled();
  expect(f.saved()).toEqual(before);
});

it('withholds a library when the coordinator revokes access during decryption',async () => {
  const f = fixture('viewer');
  expect(library(await f.handle({...f.save,team:f.team})).prompts).toMatchObject([draft]);
  const decrypt = f.protection.decryptStringAsync.getMockImplementation()!;
  f.protection.decryptStringAsync.mockImplementationOnce(async value => {
    const opened = await decrypt(value);
    f.member.revokedAt = '2026-01-01T00:00:00Z';
    return opened;
  });
  f.remote.workspace.mockClear();
  expect(await f.handle({projectId:f.projectId,team:f.team,action:'read'})).toEqual({error:'unavailable'});
  expect(f.remote.workspace).toHaveBeenCalledTimes(2);
});

it('keeps the encrypted record when access is revoked or the project archived during a write',async () => {
  const f = fixture('viewer');
  const request = {...f.save,team:f.team};
  const saved = library(await f.handle(request));
  const before = f.saved();
  const encrypt = f.protection.encryptStringAsync.getMockImplementation()!;
  const prompt = saved.prompts[0]!;
  const edit = {...request,revision:saved.revision,prompt:{...prompt,favorite:false}};
  const remove = {projectId:f.projectId,team:f.team,action:'delete',id:prompt.id,revision:saved.revision!,confirmed:true} as const;
  for (const change of [edit,remove]) {
    f.member.revokedAt = null;
    f.project.archived = false;
    f.remote.workspace.mockClear();
    f.protection.encryptStringAsync.mockImplementationOnce(async value => {
      const sealed = await encrypt(value);
      if (change.action==='save') f.member.revokedAt = '2026-01-01T00:00:00Z';
      else f.project.archived = true;
      return sealed;
    });
    expect(await f.handle(change)).toEqual({error:'unavailable'});
    expect(f.remote.workspace).toHaveBeenCalledTimes(2);
    expect(f.saved()).toEqual(before);
  }
});

it.each(['Coordinator is unavailable.','Coordinator request failed (HTTP 502).'])(
  'tells a silent team server (%s) from a refusal, stores nothing and saves once it answers',async silence => {
  const f = fixture('viewer');
  const request = {...f.save,team:f.team};
  const saved = library(await f.handle(request));
  const before = f.saved();
  const edit = {...request,revision:saved.revision,prompt:{...saved.prompts[0]!,favorite:false}};
  const ask = f.remote.workspace.getMockImplementation()!;
  // Silence at the first question and right before storing.
  for (const answered of [0,1]) {
    let left = answered;
    f.remote.workspace.mockImplementation(async () => {
      if (left-- > 0) return ask();
      throw new Error(silence);
    });
    expect(await f.handle(edit)).toEqual({error:'offline'});
    expect(f.saved()).toEqual(before);
  }
  expect(await f.handle({projectId:f.projectId,team:f.team,action:'read'})).toEqual({error:'offline'});
  // A suggestion for the team keeps its own answer.
  expect(await f.teamCopy({projectId:f.projectId,...f.team},saved.prompts[0]!.id,saved.revision!)).toEqual({error:'unavailable'});
  f.remote.workspace.mockRejectedValueOnce(new Error('Team access was revoked or is unavailable.'));
  expect(await f.handle(edit)).toEqual({error:'unavailable'});
  f.remote.workspace.mockImplementation(ask);
  expect(library(await f.handle(edit)).prompts).toMatchObject([{...draft,favorite:false}]);
});

it('rejects preparation if a required permission or the project name changes during decryption',async () => {
  const f = fixture();
  const saved = library(await f.handle({...f.save,team:f.team}));
  const prepare = {projectId:f.projectId,team:f.team,action:'prepare',id:saved.prompts[0]!.id,
    revision:saved.revision!,values:{card:'Kasse',selection:'Nur lokal'}} as const;
  const original = {...f.project};
  const decrypt = f.protection.decryptStringAsync.getMockImplementation()!;
  for (const change of [{canStartAgent:false},{canManageTask:false},{canAcceptPlan:false},{name:'Umbenannt'}]) {
    Object.assign(f.project,original);
    f.remote.workspace.mockClear();
    f.protection.decryptStringAsync.mockImplementationOnce(async value => {
      const opened = await decrypt(value);
      Object.assign(f.project,change);
      return opened;
    });
    expect(await f.handle(prepare)).toEqual({error:'unavailable'});
    expect(f.remote.workspace).toHaveBeenCalledTimes(2);
  }
});

it('discards a viewer edit if the signed-in member changes while encrypting it',async () => {
  const f = fixture('viewer');
  const request = {...f.save,team:f.team};
  const saved = library(await f.handle(request));
  const before = f.saved();
  const encrypt = f.protection.encryptStringAsync.getMockImplementation()!;
  f.protection.encryptStringAsync.mockImplementationOnce(async value => {
    const sealed = await encrypt(value);
    f.session.memberId = randomUUID();
    return sealed;
  });
  expect(await f.handle({...request,revision:saved.revision,prompt:{...saved.prompts[0]!,favorite:false}}))
    .toEqual({error:'unavailable'});
  expect(f.saved()).toEqual(before);
  expect(await f.handle({projectId:f.projectId,team:f.team,action:'read'})).toEqual({error:'unavailable'});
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
  for (const right of ['canStartAgent','canManageTask','canAcceptPlan'] as const) {
    f.project[right] = false;
    expect(await f.handle(prepare)).toEqual({error:'unavailable'});
    f.project[right] = true;
  }
  f.remote.checkoutSession.mockResolvedValueOnce({...f.session,fingerprint:randomUUID()});
  expect(await f.handle(prepare)).toEqual({error:'unavailable'});
  f.session.memberId = randomUUID();
  expect(await f.handle(prepare)).toEqual({error:'unavailable'});
  f.member.id = f.session.memberId;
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
