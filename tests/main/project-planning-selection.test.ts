import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { ProjectPlanningService } from '../../src/main/project-planning-service';
import { checkedPlanningChange } from '../../src/main/project-planning-store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { createTeamWorkspace } from '../../src/main/team-workspace';
import { applyTeamWhiteboardMutation } from '../../src/main/team-whiteboard';
import { saveIdea } from '../../src/main/ideas';

for (const shared of [false,true]) it('sends only reviewed ideas and promotes the second selection once ('+
  (shared ? 'team' : 'local') + ')',async()=>{
  const root=mkdtempSync(join(tmpdir(),'idea-proposal-'));
  const host=new StudioStore(join(root,'host.sqlite'));
  const device=shared ? new StudioStore(join(root,'client.sqlite')) : host;
  const server=new TeamCoordinatorHttp(host);
  onTestFinished(async()=>{
    if (shared) { await server.close(); device.close(); }
    host.close();
    rmSync(root,{recursive:true,force:true,maxRetries:5});
  });
  const projectId=host.createProject({name:'Music',path:root}).id;
  const owner=shared ? createTeamWorkspace(host.db,{projectId,workspaceName:'Music',ownerName:'Host'}) : null;
  const team=owner ? {workspaceId:owner.workspaceId,expectedMemberId:owner.owner.id} : undefined;
  const coordinatorUrl=shared ? await server.start() : '';
  const remote=new TeamRemoteClient({
    get:async()=>({coordinatorUrl,credential:owner?.credential,memberId:owner?.owner.id}),
  } as never,{} as never);
  const scope={projectId,team,source:'ideas' as const};
  const titles=['Instrument design','Instrument preview','Unused','Excluded'];
  for (const [i,title] of titles.entries()) {
    if (owner) applyTeamWhiteboardMutation(host,{credential:owner.credential,projectId,mutationId:randomUUID(),
      operation:{kind:'create-node',title,description:'Private notes',x:200+i*320,y:100}});
    else saveIdea(host,{projectId,title,body:'Private notes',turns:[],category:'idea'});
  }
  const agentId=device.saveAgent({kind:'codex',name:'Project lead',enabled:true,command:'codex',args:[],model:null}).id;
  let calls=0;
  const planner=new ProjectPlanningService(device,remote,undefined,async(_agent,_signal,_schema,prompt,parse)=>{
    calls++;
    expect(prompt).not.toContain('Private notes');
    expect(prompt).not.toContain('Excluded');
    const rows=JSON.parse(prompt.split('\n').at(-1)!).items;
    expect(rows.map((r:{title:string})=>r.title)).toEqual(titles.slice(0,3));
    const items=rows.map((r:{n:number})=>r.n);
    return parse({groups:[{items,name:'Instruments',reason:'Define first',priority:'medium',role:'code',reviewer:'none'}],
      triage:{task:items,now:items,reference:[],mixed:[],concept:[],unclear:[]},
      links:[{item:items[1],after:items[0]}],duplicates:[]});
  });
  onTestFinished(()=>planner.dispose());
  const read=()=>planner.handle({...scope,action:'read'});
  const inv=await read();
  const columnId=inv.ideaColumns![0]!.id;
  expect(inv.cards).toHaveLength(4);
  const ideaIds=inv.cards.filter(c=>c.title!=='Excluded').map(c=>c.id);
  const start={...scope,action:'start' as const,agentId,digest:inv.digest,goal:'Plan instruments',confirmed:true as const};
  await expect(planner.handle(start)).rejects.toThrow();
  for(const ids of [[],[ideaIds[0]!,ideaIds[0]!],[randomUUID()]]){
    await expect(planner.handle({...start,ideaIds:ids})).rejects.toThrow();
  }
  expect(calls).toBe(0);
  let status=await planner.handle({...start,ideaIds});
  const jobId=status.jobId!;
  for(let i=0;i<100 && status.status==='running';i++){
    await new Promise(resolve=>setTimeout(resolve,30));
    status=await planner.handle({...scope,action:'status',jobId});
  }
  expect(status.status).toBe('ready');
  expect(calls).toBe(1);
  expect((await read()).cards).toHaveLength(3);
  const edits=status.suggestions.slice(0,2).map(({id,after,priority})=>({id,after,priority}));
  const apply={...scope,action:'apply' as const,jobId,digest:inv.digest,columnId,edits,confirmed:true as const,reorder:true};
  await expect(planner.handle({...apply,columnId:randomUUID()})).rejects.toThrow();
  await expect(planner.handle({...apply,source:undefined})).rejects.toThrow();
  await expect(planner.handle({...apply,edits:edits.slice(1)})).rejects.toThrow();
  expect(host.snapshot(projectId).cards).toHaveLength(0);
  expect((await planner.handle(apply)).created).toBe(2);
  await expect(planner.handle(apply)).rejects.toThrow();
  expect((await read()).cards.map(c=>c.title).sort()).toEqual(['Excluded','Unused']);
  const board=await planner.handle({projectId,team,action:'read'});
  expect(board.cards.map(c=>c.title)).toEqual(titles.slice(0,2));
  expect(board.cards[1]!.after).toEqual([board.cards[0]!.id]);
  expect(host.snapshot(projectId).sessions).toHaveLength(0);
  const left=await read();
  const unused=left.cards.find(c=>c.title==='Unused')!;
  expect(left.held).toMatchObject({changed:false,rows:[{id:unused.id,kind:'task',priority:'medium'}]});
  if (shared) expect(host.db.prepare("SELECT count(*) FROM settings WHERE key LIKE 'held-ideas/%'").pluck().get()).toBe(0);
  const moved=await planner.handle({...scope,action:'transfer',digest:left.digest,columnId,ideaIds:[unused.id],confirmed:true});
  expect(moved.created).toBe(1);
  expect(host.snapshot(projectId).cards.at(-1)).toMatchObject({title:'Unused',priority:'medium'});
  expect((await read()).held).toBeUndefined();
  expect(calls).toBe(1);
  expect(host.snapshot(projectId).sessions).toHaveLength(0);
},15000);

it('rejects invalid promotion requests before contacting a server',()=>{
  const a=randomUUID(), b=randomUUID();
  const edits=[{id:a,priority:'low',after:[b]},{id:b,priority:'high',after:[]}];
  const change={source:'ideas',action:'apply',columnId:randomUUID(),confirmed:true,digest:'a'.repeat(64),reorder:true,edits};
  expect(checkedPlanningChange(change as never)).toEqual(change);
  for (const invalid of [{...change,edits:[edits[0]]},{...change,source:'unknown'},{...change,confirmed:false},
      {...change,columnId:null},{...change,reorder:false},{...change,edits:[edits[0],{...edits[1],after:[a]}]}])
    expect(()=>checkedPlanningChange(invalid as never)).toThrow();
});
