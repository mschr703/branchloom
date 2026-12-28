import { expect, it, vi, onTestFinished } from 'vitest';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { RoleDraft } from '../../src/shared/custom-roles';
import { StudioStore } from '../../src/main/store';
import { DONE_MARKER, SessionRunner } from '../../src/main/cli';
import { CustomRoles, cardRoleContext, managerRoleContext, requireRoleChecks } from '../../src/main/custom-roles';
import { codexManagerEfforts } from '../../src/main/codex-manager-efforts';
import { BoardReviewService } from '../../src/main/board-review-service';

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

it('uses a custom level only for an explicit local board opinion and rechecks the model before dispatch', async () => {
  const { root, store, service, projectId, cardId, agentId, draft } = fixture();
  vi.stubEnv('CODEX_HOME', root);
  onTestFinished(() => vi.unstubAllEnvs());
  const catalog = (effort: string) => writeFileSync(join(root, 'models_cache.json'), JSON.stringify({
    fetched_at: new Date().toISOString(), models: [{ slug: 'review-test', supported_reasoning_levels: [{ effort }] }],
  }));
  catalog('high');
  const level = { model: 'review-test', effort: 'high' as const };
  const saved = await service.handle({ projectId, action: 'save', revision: 0, role: { ...draft, level } });
  expect(saved.agents.find(item => item.id === agentId)?.canConsult).toBe(true);
  const role = saved.roles[0]!;
  const calls: unknown[] = [];
  const reviews = new BoardReviewService(store, {} as never, async (agent, _signal, _schema, _prompt, parse, _a, _b, effort) => {
    calls.push({ model:agent.model, effort });
    return parse({ text: 'Check the title' });
  });
  onTestFinished(() => reviews.dispose());
  const before = await reviews.handle({ projectId, action: 'assign', role:role.id, revision:0, cardIds:[cardId], required:false });
  expect(before.reviewers.find(item => item.id === role.id)?.level).toEqual(level);
  const row = before.reviews[0]!;
  const ask = () => reviews.handle({ projectId, action:'consult', id:row.id, version:row.version, revision:before.revision, confirmed:true, agentId });
  expect((await ask()).opinions).toHaveLength(1);
  expect(calls).toEqual([level]);
  expect(store.agent(agentId).model).toBeNull();
  expect(cardRoleContext(store, { projectId }, agentId, cardId, true)).not.toContain(level.model);
  catalog('low');
  await expect(ask()).rejects.toThrow('Check role settings');
  expect(calls).toHaveLength(1);
  await expect(service.handle({ projectId, action:'save', revision:1, role })).rejects.toThrow('Check role settings');
  await service.handle({ projectId, action:'save', revision:1, role:{ ...role, level:undefined } });
  expect((await reviews.handle({ projectId, action:'list' })).opinions).toHaveLength(0);
});

it('keeps board opinion levels out of team instructions and unsupported profiles', async () => {
  const {store, service, team, projectId, draft} = fixture();
  const level = { model: 'test-model', effort:null };
  expect((await service.handle({ projectId, team, action:'list' })).agents.some(agent => agent.canConsult)).toBe(false);
  await expect(service.handle({ projectId, team, action:'save', revision:0, role:{ ...draft, level } })).rejects.toThrow('Check role settings');
  await expect(service.handle({ projectId, action:'save', revision:0, role:{ ...draft, level:{ ...level, model:'--flag' } } })).rejects.toThrow('Check role settings');
  const other = store.saveAgent({name:'Other', kind:'claude', command:'claude', args:[], enabled:true, model:null});
  await expect(service.handle({ projectId, action:'save', revision:0, role:{ ...draft, agentId:other.id, level } })).rejects.toThrow('Check role settings');
  await expect(service.handle({ projectId, team, action:'save', revision:0, role:draft })).resolves.toMatchObject({revision:1});
});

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

it.runIf(process.env.JARVIS_STUDIO_LIVE_CODEX === '1')('consults a saved board reviewer on its selected model and effort without changing the agent', async () => {
  const { store, service, projectId, cardId, agentId, draft } = fixture();
  const model = [...codexManagerEfforts()].find(([, levels]) => levels.includes('medium'))?.[0];
  if (!model) throw new Error('Refresh the Codex catalog for a model with medium effort.');
  const level = { model, effort: 'medium' as const };
  const sample = 'port-' + randomUUID().slice(0, 7);
  const saved = await service.handle({ projectId, action:'save', revision:0, role: {
    ...draft, level, mission:'Check whether this specific checkpoint is covered. Include its exact ID in the question: ' + sample,
  } });
  const reviews = new BoardReviewService(store, {} as never);
  onTestFinished(() => reviews.dispose());
  const before = await reviews.handle({ projectId, action:'assign', role:saved.roles[0]!.id, revision:0, cardIds:[cardId], required:false });
  const row = before.reviews[0]!;
  const after = await reviews.handle({ projectId, action:'consult', id:row.id, version:row.version, revision:before.revision, confirmed:true, agentId });
  expect(after.opinions).toHaveLength(1);
  expect(after.opinions[0]!.text).toContain(sample);
  expect(after.reviews.find(review => review.id === row.id)?.status).toBe(row.status);
  expect(store.agent(agentId).model).toBeNull();
}, 115000);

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
