import { expect, it, vi, onTestFinished } from 'vitest';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { RoleDraft } from '../../src/shared/custom-roles';
import { StudioStore } from '../../src/main/store';
import { DONE_MARKER, SessionRunner } from '../../src/main/cli';
import { CustomRoles, cardRoleContext, managerRoleContext, requireRoleChecks } from '../../src/main/custom-roles';

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'bl-role-'));
  const store = new StudioStore(join(root, 'test.sqlite'));
  const projectId = store.createProject({ name:'Role test', path:root }).id;
  const cardId = store.createCard({projectId,columnId:store.snapshot(projectId).columns[0]!.id,title:'Test'}).id;
  const agentId = store.saveAgent({name:'Reviewer',kind:'codex',command:'codex',args:['--ignore-user-config'],enabled:true,model:null}).id;
  const memberId = randomUUID();
  const team = { workspaceId:randomUUID(), expectedMemberId:memberId };
  const remote = { checkoutSession:vi.fn(async()=>({memberId})),workspace:vi.fn(async()=>({member:{id:memberId,role:'owner'},projects:[{id:projectId,archived:false,canStartAgent:true}]})) };
  const service = new CustomRoles(store,remote as never);
  const draft: RoleDraft = {name:'Reviewer',mission:'Check errors and edge cases.',agentId,mode:'manual',skills:[],tools:[],advisor:null};
  onTestFinished(()=>{store.close();rmSync(root,{recursive:true,force:true,maxRetries:10});});
  return {store,service,projectId,cardId,agentId,draft,remote,team,memberId,root};
}

it('applies manual guidance only to direct launches, rejects stale writes and removes all guidance',async()=>{
  const {store,service,projectId,cardId,agentId,draft}=fixture();
  const saved = await service.handle({projectId,action:'save',revision:0,role:draft});
  expect(cardRoleContext(store,{projectId},agentId,cardId,true)).toContain(draft.mission);
  expect(cardRoleContext(store,{projectId},agentId,cardId,false)).toBe('');
  await expect(service.handle({projectId,action:'save',revision:0,role:draft})).rejects.toThrow('Stale');
  await expect(service.handle({projectId,action:'save',revision:1,role:draft})).rejects.toThrow('Duplicate');
  await expect(service.handle({projectId,action:'save',revision:1,role:{...draft,mission:'x'.repeat(1401)}})).rejects.toThrow();
  await service.handle({projectId,action:'remove',revision:1,id:saved.roles[0]!.id});
  expect(cardRoleContext(store,{projectId},agentId,cardId,true)).toBe('');
});

it('binds personal instructions to exact workspace, member, designated specialist and agent',async()=>{
  const {service,store,projectId,cardId,agentId,memberId,team,remote,draft}=fixture();
  const scope={projectId,workspaceId:team.workspaceId,memberId};
  await service.handle({projectId,team,action:'save',revision:0,role:{...draft,mode:'context',advisor:'design'}});
  expect(managerRoleContext(store,scope,'design',agentId)).toContain(draft.mission);
  expect(managerRoleContext(store,scope,'disclosure',agentId)).toBe('');
  expect(managerRoleContext(store,scope,'design',randomUUID())).toBe('');
  expect(managerRoleContext(store,{...scope,memberId:randomUUID()},'design',agentId)).toBe('');
  expect(cardRoleContext(store,{projectId},agentId,cardId,true)).toBe('');
  expect(cardRoleContext(store,{projectId,team},agentId,cardId,false)).toContain(draft.mission);
  remote.workspace.mockResolvedValue({projects:[{id:projectId,archived:true,canStartAgent:true}],member:{id:memberId,role:'owner'}});
  await expect(service.handle({projectId,team,action:'list'})).rejects.toThrow('access');
  remote.workspace.mockResolvedValue({projects:[],member:{id:memberId,role:'owner'}});
  await expect(service.handle({projectId,team,action:'list'})).rejects.toThrow('access');
});

it('prevents a member from appointing a manager specialist and rejects missing required evidence',async()=>{
  const {service,store,projectId,cardId,agentId,memberId,team,remote,draft}=fixture();
  remote.workspace.mockResolvedValue({projects:[{id:projectId,archived:false,canStartAgent:true}],member:{id:memberId,role:'editor'}});
  await expect(service.handle({projectId,team,action:'save',revision:0,role:{...draft,mode:'context',advisor:'design'}})).rejects.toThrow();
  await expect(service.handle({projectId,team,action:'save',revision:0,role:{...draft,mode:'required'}})).rejects.toThrow();
  const check=()=>requireRoleChecks(store,projectId,cardId,'a'.repeat(40));
  expect(check).not.toThrow();
  await service.handle({projectId,action:'save',revision:0,role:{...draft,mode:'required',tools:['proof','replay']}});
  expect(cardRoleContext(store,{projectId},agentId,cardId,false)).toContain('Acceptance evidence: missing');
  expect(check).toThrow('integration test');
  expect(()=>requireRoleChecks(store,projectId,cardId,'a'.repeat(40),true)).toThrow('acceptance evidence');
});

it.runIf(process.env.JARVIS_STUDIO_LIVE_CODEX==='1')('uses the saved role in a real isolated agent session',async()=>{
  const {store,service,projectId,cardId,agentId,draft,root}=fixture();
  execFileSync('git',['init','-q',root],{windowsHide:true});
  await service.handle({projectId,action:'save',revision:0,
    role:{...draft,name:'Harbor Verifier',mission:'Check that the test value equals 17.',mode:'context'}});
  let finish!:(value:string|null)=>void;
  const ended=new Promise<string|null>(resolve=>{finish=resolve;});
  const runner=new SessionRunner(store,()=>undefined,(_,message)=>finish(message));
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const run=runner.start({cardId,agentId,mode:'one-shot',prompt:'Do not use tools or edit files. State the project role name and its expected numeric value from the supplied data. End with '+DONE_MARKER+' as a separate final line.'});
    const message=await Promise.race([ended,new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(Error('timeout')),100000);})]);
    expect(store.session(run.id).exitCode).toBe(0);
    expect(message).toMatch(/Harbor Verifier/i);
    expect(message).toContain('17');
  } finally {clearTimeout(timer);runner.dispose();}
},115000);
