import { expect, it, onTestFinished, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setProjectRunPause } from '../../src/main/project-pause';
import { StudioStore } from '../../src/main/store';
import { boardReviewData, requireBoardReviews } from '../../src/main/board-reviews';
import { BoardReviewService } from '../../src/main/board-review-service';
import { createCardCriterion, updateCardCriterion, deleteCardCriterion } from '../../src/main/card-acceptance';
import { CustomRoles } from '../../src/main/custom-roles';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { addTeamProject, acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace, revokeTeamMember } from '../../src/main/team-workspace';
import { checkedBoardReviewData, type BoardReviewChange } from '../../src/shared/board-reviews';
import { teamOutage } from '../../src/shared/team-outage';

function fixture() {
  const root = mkdtempSync(join(tmpdir(),'branchloom-review-'));
  const file = join(root,'review.sqlite');
  let store = new StudioStore(file);
  const projectId = store.createProject({name:'Demo',path:root}).id;
  const columns = store.snapshot(projectId).columns;
  const todo = columns[0]!.id, review = columns.find(c=>c.name==='Review')!.id, done=columns.at(-1)!.id;
  const card = (title: string) => store.createCard({projectId,title,columnId:todo,description:'PRIVATE_CARD_DETAILS'}).id;
  const a=card('Nur die Farbe im Login-Design ändern'), b=card('Server permissions for purchasing'), c=card('Tutorial');
  const read=(change:BoardReviewChange={action:'list'})=>boardReviewData(store.db,projectId,change,true,null);
  const restart=()=>{store.close();store=new StudioStore(file);return store;};
  onTestFinished(()=>{store.close();rmSync(root,{recursive:true,force:true,maxRetries:5});});
  return {store,projectId,a,b,c,read,restart,review,done,todo};
}

it('keeps recommendations grounded and optional, applies a batch once and rolls partial writes back',()=>{
  const {read,a,b,c}=fixture();
  const suggestions=read().suggestions;
  expect(suggestions.filter(s=>s.cardId===a).map(s=>s.role)).toEqual(['design']);
  expect(suggestions).toContainEqual({cardId:b,role:'security',reason:'access'});
  expect(suggestions).toContainEqual({cardId:c,role:'ux',reason:'interaction'});
  const request = {action:'assign',role:'design',cardIds:[a,randomUUID()],required:true,revision:0} as const;
  expect(()=>read({...request,cardIds:[a,randomUUID()]})).toThrow();
  expect(read().reviews).toEqual([]);
  const saved=read({...request,cardIds:[a,b]});
  expect(saved.reviews).toHaveLength(2);
  expect(saved.suggestions.some(s=>s.cardId===a)).toBe(false);
  expect(()=>read({...request,cardIds:[c]})).toThrow();
  expect(()=>read({...request,cardIds:[c,a],revision:1})).toThrow();
  expect(read().reviews).toEqual(saved.reviews);
  expect(()=>read({action:'remove',ids:[saved.reviews[0]!.id,randomUUID()],revision:1})).toThrow();
  expect(read({action:'remove',ids:saved.reviews.map(r=>r.id),revision:1}).reviews).toEqual([]);
});

it('blocks direct, bulk, integration and manual completion until signed and invalidates earlier approvals',()=>{
  const {store,read,projectId,a,b,c,done,review,todo,restart}=fixture();
  const row=read({action:'assign',role:'qa',cardIds:[a],required:true,revision:0}).reviews[0]!;
  expect(row.status).toBe('planned');
  const sign={action:'sign' as const,id:row.id,version:row.version,confirmed:true as const,revision:1};
  expect(()=>read(sign)).toThrow();
  expect(()=>store.setCardCompleted({id:a,completed:true})).toThrow('Pflichtprüfung');
  expect(()=>store.moveCard({id:a,columnId:done})).toThrow('Pflichtprüfung');
  expect(()=>store.bulkUpdateCards({projectId,action:'move',cardIds:[b,a],columnId:done})).toThrow('Pflichtprüfung');
  expect(store.card(b).columnId).toBe(todo);
  expect(()=>requireBoardReviews(store.db,projectId,a)).toThrow('Pflichtprüfung');
  store.moveCard({id:a,columnId:review});
  expect(read(sign).reviews[0]?.status).toBe('approved');
  expect(()=>requireBoardReviews(store.db,projectId,a)).not.toThrow();
  store.moveCard({id:a,columnId:done});
  const again=restart();
  expect(read().reviews[0]?.status).toBe('approved');
  again.moveCard({id:a,columnId:review});
  again.updateCard({id:a,title:'New design'});
  expect(read().reviews[0]?.status).toBe('stale');
  expect(()=>read({...sign,revision:2})).toThrow();
  expect(()=>again.setCardCompleted({id:a,completed:true})).toThrow();
  const updated=read({action:'update',id:row.id,revision:2,instruction:'Check contrast',required:false});
  expect(updated.reviews[0]).toMatchObject({status:'ready',required:false});
  again.setCardCompleted({id:c,completed:true});
  const later=read({action:'assign',revision:3,cardIds:[c],required:true,role:'ux'});
  expect(later.reviews.find(r=>r.cardId===c)).toMatchObject({required:false,canRequire:false});
});

it('rejects approval of a prior version after a new run, prevents deleting a bound custom role',async()=>{
  const {store,projectId,a,review}=fixture();
  const library=new CustomRoles(store,{} as never);
  const service=new BoardReviewService(store,{} as never);
  const agentId=store.agents().find(a=>a.enabled)!.id;
  const role=(await library.handle({action:'save',revision:0,projectId,role:{name:'Custom role',agentId,
    mission:'Check task',mode:'manual',advisor:null,tools:[],skills:[]}})).roles[0]!;
  store.moveCard({id:a,columnId:review});
  const row=(await service.handle({projectId,action:'assign',revision:0,role:role.id,cardIds:[a],required:true})).reviews[0]!;
  const sign={action:'sign' as const,projectId,version:row.version,id:row.id,revision:1,confirmed:true as const};
  const session=store.createSession({cardId:a,agentId});
  await expect(service.handle(sign)).rejects.toThrow();
  store.finishSession(session.id,'exited',0);
  await expect(service.handle(sign)).rejects.toThrow();
  const remove=()=>library.handle({projectId,revision:1,action:'remove',id:role.id});
  await expect(remove()).rejects.toThrow('The card “Nur die Farbe im Login-Design ändern” still has this role as a reviewer. Remove it there first.');
  store.setCardArchived({id:a,archived:true});
  await expect(remove()).rejects.toThrow('The card “Nur die Farbe im Login-Design ändern” is in the archive or trash and still has this role as a reviewer.');
  store.setCardArchived({id:a,archived:false});
  await service.handle({projectId,action:'remove',ids:[row.id],revision:1});
  await library.handle({projectId,revision:1,action:'remove',id:role.id});
  expect((await service.handle({projectId,action:'list'})).reviews).toEqual([]);
});

it('round trips the same assignments between two profiles, rejects guest changes, replay and revocation',async()=>{
  const {store,a,projectId}=fixture();
  const server=new TeamCoordinatorHttp(store);
  try {
    const owner=createTeamWorkspace(store.db,{workspaceName:'Team',projectId,ownerName:'Owner'});
    const workspaceId=owner.workspaceId;
    const guest=acceptTeamMemberInvite(store.db,createTeamMemberInvite(store.db,owner.credential,workspaceId,'editor').secret,'Reader');
    const coordinatorUrl=await server.start();
    const account=(memberId:string,credential:string)=>{
      const client=new TeamRemoteClient({get:async()=>({coordinatorUrl,credential,memberId})} as never,{} as never);
      return (change:BoardReviewChange={action:'list'})=>client.boardReviews({workspaceId,expectedMemberId:memberId,projectId},change);
    };
    const host=account(owner.owner.id,owner.credential), member=account(guest.member.id,guest.credential);
    const command:BoardReviewChange={action:'assign',revision:0,role:'design',cardIds:[a],required:true};
    await expect(member(command)).rejects.toThrow();
    const first=await host(command);
    expect(first.canEdit).toBe(true);
    const admin=new TeamRemoteClient({get:async()=>({coordinatorUrl,credential:owner.credential,memberId:owner.owner.id})} as never,{} as never);
    const columnId=store.snapshot(projectId).columns.at(-1)!.id;
    const expectedRevision=Number(store.db.prepare('SELECT content_revision FROM cards WHERE id=?').pluck().get(a));
    const move={workspaceId,projectId,expectedMemberId:owner.owner.id,cardId:a,columnId,expectedRevision,mutationId:randomUUID()};
    await expect(admin.moveCard({...move,expectedRevision:expectedRevision+1})).rejects.toThrow('Team data changed');
    await expect(admin.moveCard(move)).rejects.toThrow('Pflichtprüfung');
    expect(store.card(a).columnId).not.toBe(columnId);
    expect(await member()).toEqual({...first,canEdit:false});
    expect(JSON.stringify(first)).not.toContain('PRIVATE_CARD_DETAILS');
    expect(()=>checkedBoardReviewData({...first,reviews:[...first.reviews,...first.reviews]})).toThrow();
    await expect(host(command)).rejects.toThrow();
    revokeTeamMember(store.db,owner.credential,guest.member.id);
    await expect(member()).rejects.toThrow();
  } finally {await server.close();}
});

it('offers Claude Code only for looking at finished work, on local cards and on cards of a team',async()=>{
  const {store,projectId}=fixture();
  const claude=store.saveAgent({name:'Claude review',kind:'claude',command:'claude',args:[],model:null,enabled:true}).id;
  store.saveAgent({name:'Claude with options',kind:'claude',command:'claude',args:['--settings','x.json'],model:null,enabled:true});
  const board={projectId,revision:0,canEdit:true,reviews:[],suggestions:[]};
  const service=new BoardReviewService(store,{boardReviews:async()=>board} as never);
  for (const team of [undefined,{workspaceId:randomUUID(),expectedMemberId:randomUUID()}]) {
    const listed=await service.handle({projectId,team,action:'list'});
    expect(listed.agents.filter(agent=>agent.kind==='claude').map(agent=>agent.name)).toEqual(['Claude Code','Claude review']);
    for (const role of ['design','qa'] as const) {
      const chosen=await service.handle({projectId,team,action:'profile',role,agentId:claude});
      expect(chosen.reviewers.find(entry=>entry.id===role)!.agentId).toBe(claude);
    }
    // The short opinions on a plan only come from Codex.
    await expect(service.handle({projectId,team,action:'profile',role:'security',agentId:claude})).rejects.toThrow();
  }
  service.dispose();
});

it('lets a member without edit rights choose who looks at the own finished work, and nobody else',async()=>{
  const {store,projectId}=fixture();
  const claude=store.saveAgent({name:'Claude review',kind:'claude',command:'claude',args:[],model:null,enabled:true}).id;
  const codex=store.saveAgent({name:'Codex review',kind:'codex',command:'codex',args:[],model:null,enabled:true}).id;
  const team={workspaceId:randomUUID(),expectedMemberId:randomUUID()};
  const service=new BoardReviewService(store,{boardReviews:async()=>({projectId,revision:0,canEdit:false,reviews:[],suggestions:[]})} as never);
  for (const [role,agentId] of [['design',claude],['qa',codex]] as const) {
    const chosen=await service.handle({projectId,team,action:'profile',role,agentId});
    expect(chosen.reviewers.find(entry=>entry.id===role)!.agentId).toBe(agentId);
  }
  await expect(service.handle({projectId,team,action:'profile',role:'ux',agentId:codex})).rejects.toThrow();
  service.dispose();
});

it('rejects private fields and malformed review payloads before looking up a team connection',async()=>{
  const {store,projectId,a}=fixture();
  const team={workspaceId:randomUUID(),expectedMemberId:randomUUID()};
  let connections=0;
  const client=new TeamRemoteClient({get:async()=>{ connections++; throw Error('unexpected connection'); }} as never,{} as never);
  const service=new BoardReviewService(store,client);
  const id=randomUUID(), revision=1, version='a'.repeat(64);
  const update={action:'update',revision,id,instruction:'Check the layout',required:false};
  const malformed=[
    {...update,evidence:'private draft'}, {...update,instruction:{text:'private draft'}},
    {...update,id:{value:id}}, {...update,required:1},
    {action:'assign',revision,role:'design',cardIds:[a],required:true,agentId:randomUUID()},
    {action:'assign',revision,role:'design',cardIds:[{id:a}],required:true},
    {action:'assign',revision,role:randomUUID(),cardIds:[a],required:true},
    {action:'remove',revision,ids:[id],opinions:['private']},
    {action:'sign',revision,id,version,confirmed:true,agentName:'private'},
    {action:'sign',revision,id,version:{text:'private'},confirmed:true},
    {action:'list',evidence:'private draft'}, {action:'consult-context',id,revision,version},
  ];
  try {
    for(const input of malformed) await expect(service.handle({projectId,team,...input} as never)).rejects.toThrow();
    await expect(client.boardReviewContext({...team,projectId},{id,revision,version:'private'})).rejects.toThrow();
    expect(connections).toBe(0);
  } finally { service.dispose(); }
});

it('observes remote pause before and during a private consultation, including with a separate device database',async()=>{
  const {store,a,projectId}=fixture();
  const device=new StudioStore(':memory:');
  const server=new TeamCoordinatorHttp(store);
  const owner=createTeamWorkspace(store.db,{workspaceName:'Team',projectId,ownerName:'Owner'});
  const workspaceId=owner.workspaceId;
  const coordinatorUrl=await server.start();
  const team={workspaceId,expectedMemberId:owner.owner.id};
  const client=new TeamRemoteClient({get:async()=>({coordinatorUrl,credential:owner.credential,memberId:owner.owner.id})} as never,{} as never);
  const agentId=device.saveAgent({kind:'codex',enabled:true,name:'Verifier',command:'codex',args:[],model:null}).id;
  let calls=0;
  let cancel=false;
  const service=new BoardReviewService(device,client,async (_agent,signal,_schema,_prompt,parse)=>{
    calls++;
    setProjectRunPause(store,{projectId,paused:true});
    if (cancel) await new Promise<void>(resolve=>signal.addEventListener('abort',()=>resolve(),{once:true}));
    return parse({text:'Late advice'});
  });
  try {
    const row=(await service.handle({projectId,team,action:'assign',role:'ux',revision:0,cardIds:[a],required:true})).reviews[0]!;
    await service.handle({projectId,team,action:'profile',role:'ux',agentId});
    const ask={projectId,team,action:'consult' as const,id:row.id,version:row.version,revision:1,agentId,confirmed:true as const};
    setProjectRunPause(store,{projectId,paused:true});
    await expect(service.handle(ask)).rejects.toThrow();
    expect(calls).toBe(0);
    setProjectRunPause(store,{projectId,paused:false});
    await expect(service.handle(ask)).rejects.toThrow();
    expect(calls).toBe(1);
    setProjectRunPause(store,{projectId,paused:false});
    cancel=true;
    await expect(service.handle(ask)).rejects.toThrow();
    expect(calls).toBe(2);
    expect((await service.handle({projectId,team,action:'list'})).opinions).toEqual([]);
  } finally {service.dispose();await server.close();device.close();}
},20000);

it('keeps the opinion of a reviewer while the team server is silent, and drops it once the server refuses',async()=>{
  const {store,a,projectId,read}=fixture();
  const team={workspaceId:randomUUID(),expectedMemberId:randomUUID()};
  const server:{list?:Error;title?:Error}={};
  const answers=async<T>(says:Error|undefined,value:()=>T)=>{ if (says) throw says; return value(); };
  let asked=0, signal!:AbortSignal, answer!:()=>void;
  const service=new BoardReviewService(store,{ boardReviews:(_scope:unknown,change:BoardReviewChange)=>answers(server.list,()=>read(change)),
    boardReviewContext:()=>answers(server.title,()=>store.card(a).title) } as never,(_agent,given,_schema,_prompt,parse)=>new Promise((resolve,reject)=>{
    asked++;
    signal=given;
    given.addEventListener('abort',()=>reject(new Error('stopped')),{once:true});
    answer=()=>resolve(parse({text:'Is the focus visible?'}));
  }));
  vi.useFakeTimers({toFake:['Date','setTimeout','clearTimeout','setInterval','clearInterval']});
  onTestFinished(()=>{ service.dispose(); vi.useRealTimers(); });
  const seconds=(count:number)=>vi.advanceTimersByTimeAsync(count*1_000);
  const agentId=store.saveAgent({kind:'codex',enabled:true,name:'Reviewer',command:'codex',args:[],model:null}).id;
  const row=read({action:'assign',role:'ux',required:true,cardIds:[a],revision:0}).reviews[0]!;
  await service.handle({projectId,team,action:'profile',role:'ux',agentId});
  const consult=async()=>{
    const result=service.handle({projectId,team,action:'consult',id:row.id,version:row.version,revision:1,agentId,confirmed:true}).catch((reason:Error)=>reason);
    await seconds(0);
    return {result};
  };
  for (const end of ['refusal','silence','answer'] as const) {
    server.list=server.title=undefined;
    const {result}=await consult();
    server.list=server.title=new Error(teamOutage('https://team.example/cloud'));
    // Longer than the reviewer itself may take. What it has already read is not read any less by stopping it.
    await seconds(60);
    expect(signal.aborted).toBe(false);
    answer();
    await seconds(200);
    expect(service.busy).toBe(true);
    if (end==='refusal') server.list=server.title=new Error('Team role does not permit reviews.');
    if (end==='answer') {
      server.list=undefined;
      await seconds(60);
      expect(service.busy).toBe(true);
      server.title=undefined;
    }
    await seconds(end==='silence' ? 110 : 5);
    expect(service.busy).toBe(false);
    if (end==='answer') expect(await result).toMatchObject({opinions:[{id:row.id,text:'Is the focus visible?'}]});
    else expect(await result).toBeInstanceOf(Error);
  }
  expect(asked).toBe(3);
});

it('never carries an invisible private requirement into a new or existing team',()=>{
  const {store,projectId,a}=fixture();
  const role=randomUUID();
  const run=(change:BoardReviewChange)=>boardReviewData(store.db,projectId,change,true,null,[role]);
  const assignment={action:'assign' as const,role,cardIds:[a],required:true,revision:0,instruction:'My local note'};
  const row=run(assignment).reviews[0]!;
  expect(()=>createTeamWorkspace(store.db,{workspaceName:'New',projectId,ownerName:'Owner'})).toThrow('Private Pflicht');
  mkdirSync(join(store.project(projectId).path,'other'));
  const otherId=store.createProject({name:'Other',path:join(store.project(projectId).path,'other')}).id;
  const owner=createTeamWorkspace(store.db,{workspaceName:'Team',projectId:otherId,ownerName:'Owner'});
  expect(()=>addTeamProject(store.db,owner.credential,projectId)).toThrow('Private Pflicht');
  const change={action:'update' as const,required:false,instruction:row.instruction,id:row.id,revision:1};
  run(change);
  addTeamProject(store.db,owner.credential,projectId);
  expect(run({action:'list'}).reviews[0]?.canRequire).toBe(false);
  expect(boardReviewData(store.db,projectId,{action:'list'},false,null).reviews).toEqual([]);
  expect(()=>run({...change,required:true,revision:2})).toThrow('Private Pflicht');
  expect(()=>run({...assignment,revision:2})).toThrow('Private Pflicht');
});

it('protects column renames, refreshes criteria even after matching text and keeps unchanged archived results',()=>{
  const {store,a,read,review,done}=fixture();
  const agentId=store.saveAgent({kind:'codex',enabled:true,name:'Verifier',command:'codex',args:[],model:null}).id;
  store.moveCard({id:a,columnId:review});
  read({action:'assign',role:'ux',required:true,revision:0,cardIds:[a]});
  expect(()=>store.updateColumn({id:review,name:'Fertig'})).toThrow('Pflichtprüfung');
  const sign=()=>{
    const {revision,reviews:[item]}=read();
    read({action:'sign',revision,id:item!.id,version:item!.version,confirmed:true});
  };
  sign();
  const criterionId=createCardCriterion(store,{cardId:a,text:'Keyboard accessible'})[0]!.id;
  expect(read().reviews[0]?.status).toBe('stale');
  sign();
  updateCardCriterion(store,{cardId:a,criterionId,text:'Mobile accessible'});
  updateCardCriterion(store,{cardId:a,criterionId,text:'Keyboard accessible'});
  expect(read().reviews[0]?.status).toBe('stale');
  sign();
  deleteCardCriterion(store,{cardId:a,criterionId});
  expect(()=>store.moveCard({id:a,columnId:done})).toThrow('Pflichtprüfung');
  sign();
  store.moveCard({id:a,columnId:done});
  expect(()=>store.createSession({cardId:a,agentId})).toThrow('Abschluss');
  store.setCardArchived({id:a,archived:true});
  expect(read().reviews).toEqual([]);
  store.setCardArchived({id:a,archived:false});
  expect(read().reviews[0]?.status).toBe('approved');
});

it('only releases the signed clean worktree commit for Git operations',()=>{
  const {store,projectId,read,a,review}=fixture();
  const agentId=store.saveAgent({kind:'codex',enabled:true,name:'Verifier',command:'codex',args:[],model:null}).id;
  store.moveCard({id:a,columnId:review});
  read({action:'assign',role:'qa',cardIds:[a],required:true,revision:0});
  const approve=()=>{
    const {revision,reviews:[item]}=read();
    read({action:'sign',revision,id:item!.id,version:item!.version,confirmed:true});
  };
  const head='a'.repeat(40);
  approve();
  expect(()=>requireBoardReviews(store.db,projectId,a,undefined,head)).toThrow('Pflichtprüfung');
  for(const [scope,dirty] of [['project',0],['card-worktree',1],['card-worktree',0]] as const) {
    const session=store.createSession({cardId:a,agentId});
    store.finishSession(session.id,'exited',0);
    store.db.prepare(`INSERT INTO session_run_git_result
      (session_id,git_scope,git_head,git_dirty,git_checked_at,files_json,file_count,truncated,preexisting_changes)
      VALUES (?,?,?,?,?,'[]',0,0,0)`).run(session.id,scope,head,dirty,new Date().toISOString());
    approve();
    const apply=()=>requireBoardReviews(store.db,projectId,a,undefined,head);
    if(scope==='card-worktree' && dirty===0) expect(apply).not.toThrow();
    else expect(apply).toThrow('Pflichtprüfung');
    expect(()=>requireBoardReviews(store.db,projectId,a,undefined,'b'.repeat(40))).toThrow('Pflichtprüfung');
  }
});

it('requires a new successful result after a failed run even in Review',()=>{
  const {store,read,review,a,done}=fixture();
  const agentId=store.saveAgent({kind:'codex',enabled:true,name:'Verifier',command:'codex',args:[],model:null}).id;
  store.moveCard({id:a,columnId:review});
  read({action:'assign',role:'qa',cardIds:[a],required:true,revision:0});
  store.finishSession(store.createSession({cardId:a,agentId}).id,'exited',1);
  const failed=read().reviews[0]!;
  expect(failed.canSign).toBe(false);
  const sign={action:'sign' as const,id:failed.id,version:failed.version,revision:1,confirmed:true as const};
  expect(()=>read(sign)).toThrow();
  expect(()=>store.moveCard({id:a,columnId:done})).toThrow('Pflichtprüfung');
  store.finishSession(store.createSession({cardId:a,agentId}).id,'exited',0);
  expect(read().reviews[0]?.canSign).toBe(true);
  expect(()=>read(sign)).toThrow();
  read({...sign,version:read().reviews[0]!.version});
  store.finishSession(store.createSession({cardId:a,agentId}).id,'stopped',null);
  expect(read().reviews[0]).toMatchObject({status:'stale',canSign:false});
  expect(()=>store.moveCard({id:a,columnId:done})).toThrow('Pflichtprüfung');
});

it('uses the role model for an opinion and invalidates it on changes to the level', async () => {
  const {store, projectId, a, read} = fixture();
  const agentId = store.saveAgent({kind:'codex',enabled:true,name:'Reviewer',command:'codex',args:[],model:'gpt-basic'}).id;
  const service = new BoardReviewService(store, {} as never, async (agent, _signal, _schema, _prompt, parse, _a, _b, effort) => {
    expect(agent.model).toBe('gpt-design');
    expect(effort).toBe('high');
    return parse({ text: 'Is there a visible focus ring?' });
  });
  const row = read({action:'assign',role:'design',required:true,cardIds:[a],revision:0}).reviews[0]!;
  const choose = { projectId, action: 'profile' as const, role: 'design', agentId };
  const state = await service.handle({ ...choose, level: { model: 'gpt-design', effort: 'high' } });
  expect(state.reviewers.find(r => r.id === choose.role)?.level).toEqual({ model: 'gpt-design', effort: 'high' });
  const result = await service.handle({projectId,action:'consult',id:row.id,revision:1,confirmed:true,agentId,version:row.version});
  expect(result.opinions).toHaveLength(1);
  expect((await service.handle({ ...choose, level: { model: 'gpt-design', effort: 'low' } })).opinions).toHaveLength(0);
  expect(JSON.stringify(read())).not.toContain('gpt-design');
  service.dispose();
});

it('gives a reviewer on Extra High the longer time of that level, and lets the call itself say when it took too long', async () => {
  const {store, projectId, a, read} = fixture();
  const agentId = store.saveAgent({kind:'codex',enabled:true,name:'Reviewer',command:'codex',args:[],model:'gpt-design'}).id;
  const row = read({action:'assign',role:'design',required:true,cardIds:[a],revision:0}).reviews[0]!;
  const answerAfter = async (seconds: number, effort: 'high' | 'xhigh') => {
    const service = new BoardReviewService(store, {} as never, async (_agent, signal, _schema, _prompt, parse) => {
      vi.advanceTimersByTime(seconds * 1000);
      signal.throwIfAborted();
      return parse({ text: 'Is there a visible focus ring?' });
    });
    await service.handle({ projectId, action: 'profile', role: 'design', agentId, level: { model: 'gpt-design', effort } });
    const asked = service.handle({ projectId, action: 'consult', id: row.id, revision: 1, confirmed: true, agentId, version: row.version });
    return (await asked.finally(() => service.dispose())).opinions.length;
  };
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  onTestFinished(() => { vi.useRealTimers(); });
  expect(await answerAfter(240, 'xhigh')).toBe(1);
  expect(await answerAfter(90, 'high')).toBe(1);
  await expect(answerAfter(300, 'xhigh')).rejects.toThrow();
  await expect(answerAfter(120, 'high')).rejects.toThrow();
});

it('binds an optional result excerpt to one explicit opinion without writing it into the shared instruction',async()=>{
  const {store,projectId,a,read}=fixture();
  const agentId=store.saveAgent({kind:'codex',enabled:true,name:'Reviewer',command:'codex',args:[],model:null}).id;
  let calls=0;
  const service=new BoardReviewService(store,{} as never,async (_agent,_signal,_schema,prompt,parse)=>{
    calls++;
    expect(prompt).toContain('Focus remains invisible');
    expect(prompt).not.toContain('PRIVATE_CARD_DETAILS');
    return parse({text:'Check focus on keyboard input.'});
  });
  const row=read({action:'assign',role:'ux',required:true,cardIds:[a],revision:0}).reviews[0]!;
  await service.handle({projectId,action:'profile',role:'ux',agentId});
  const args={projectId,action:'consult' as const,id:row.id,revision:1,confirmed:true as const,agentId,version:row.version};
  await expect(service.handle({...args,evidence:'x'.repeat(1801)})).rejects.toThrow();
  await expect(service.handle({...args,evidence:'a\0b'})).rejects.toThrow();
  const result=await service.handle({...args,evidence:'Focus remains invisible'});
  expect(calls).toBe(1);
  expect(result.opinions).toHaveLength(1);
  expect(JSON.stringify(read())).not.toContain('invisible');
  expect(read().reviews[0]?.status).toBe('planned');
  service.dispose();
});

it('uses a bounded review prompt and stops without issuing approval or retaining a late answer',async()=>{
  const {store,projectId,a}=fixture();
  const agentId=store.saveAgent({kind:'codex',enabled:true,name:'Designer',command:'codex',args:[],model:null}).id;
  let entered!:()=>void;
  const started=new Promise<void>(resolve=>{entered=resolve;});
  const service=new BoardReviewService(store,{} as never,async (_agent,signal,_schema,prompt,parse)=>{
    expect(prompt).not.toContain('PRIVATE_CARD_DETAILS');
    entered();
    await new Promise<void>(resolve=>signal.addEventListener('abort',()=>resolve(),{once:true}));
    return parse({text:'Late response'});
  });
  const row=(await service.handle({projectId,action:'assign',role:'design',required:true,cardIds:[a],revision:0})).reviews[0]!;
  await service.handle({projectId,action:'profile',role:'design',agentId});
  const run=service.handle({projectId,action:'consult',id:row.id,revision:1,confirmed:true,agentId,version:row.version});
  await started;
  expect(service.busy).toBe(true);
  service.cancelProject(projectId);
  expect(service.busy).toBe(true);
  await expect(run).rejects.toThrow();
  expect(service.busy).toBe(false);
  const final=await service.handle({projectId,action:'list'});
  expect(final.reviews[0]?.status).toBe('planned');
  expect(final.opinions).toEqual([]);
});

it.runIf(process.env.JARVIS_STUDIO_LIVE_CODEX==='1')('consults the assigned design reviewer through real isolated Codex',async()=>{
  const {store,projectId,a}=fixture();
  const service=new BoardReviewService(store,{} as never);
  const agentId=store.saveAgent({kind:'codex',enabled:true,name:'Nora',command:'codex',args:[],model:null}).id;
  const row=(await service.handle({projectId,action:'assign',role:'design',cardIds:[a],required:true,revision:0,
    instruction:'Stelle eine einzige kurze Prüffrage zum Farbkontrast. Verwende das Wort Kontrast.'})).reviews[0]!;
  await service.handle({projectId,action:'profile',role:'design',agentId});
  const result=await service.handle({projectId,action:'consult',id:row.id,revision:1,version:row.version,confirmed:true,agentId});
  expect(result.opinions[0]?.text).toMatch(/kontrast/i);
  expect(result.opinions[0]?.agentName).toBe('Nora');
  expect(result.reviews[0]?.status).toBe('planned');
  expect(store.runningSessionsForProject(projectId)).toHaveLength(0);
  service.dispose();
},105000);
