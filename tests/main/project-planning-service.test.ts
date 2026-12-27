import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { BoardReviewService } from '../../src/main/board-review-service';
import { designProjectPlan, planningCallCount, planningRows, type PlannerRunner } from '../../src/main/project-planning-model';
import { rememberPlanningProfile } from '../../src/main/project-planning-profile';
import { ProjectPlanningService } from '../../src/main/project-planning-service';
import { setProjectRunPause } from '../../src/main/project-pause';
import { StudioStore } from '../../src/main/store';
import { planningPortions, type PlanningCard, type ProjectPlanningState } from '../../src/shared/project-planning';

function fake(handler:(prompt:string,signal:AbortSignal)=>unknown):PlannerRunner {
  return async (_agent,signal,_schema,prompt,parse)=>parse(await handler(prompt,signal));
}

type Prompt = { goal:string;items:{n:number;title:string;topic?:string}[] };
const payload=(prompt:string):Prompt=>JSON.parse(prompt.split('\n').at(-1)!);
const group=(items:number[])=>({ name:'Shop', reason:'Unblocks checkout', role:'code', reviewer:'qa', priority:'high',items });
const answer=(items:number[])=>({groups:[group(items)],links:[],duplicates:[]});

function fixture(model?:PlannerRunner) {
  const root=mkdtempSync(join(tmpdir(),'planning-service-'));
  const store=new StudioStore(join(root,'store.sqlite'));
  const projectId=store.createProject({name:'Synthetic',path:root}).id;
  const columnId=store.snapshot(projectId).columns[0]!.id;
  const card=(title:string)=>store.createCard({projectId,columnId,title,description:'PRIVATE_CARD_DETAILS'}).id;
  const a=card('Make a shop'), b=card('Check the shop'), c=card('Make a shop');
  const agentId=store.saveAgent({kind:'codex',name:'Avery',role:'coding',enabled:true,command:'codex',args:[],model:null}).id;
  const service=new ProjectPlanningService(store,{} as never,undefined,model);
  const read=()=>service.handle({projectId,action:'read'});
  const start=async()=>service.handle({projectId,action:'start',agentId,confirmed:true,goal:'Plan the shop',digest:(await read()).digest});
  const wait=async(job:ProjectPlanningState,limit=120)=>{
    for(let i=0;i<limit && job.status==='running';i++){
      await new Promise(resolve=>setTimeout(resolve,limit>120?100:10));
      job=await service.handle({projectId,jobId:job.jobId!,action:'status'});
    }
    return job;
  };
  onTestFinished(()=>{service.dispose();store.close();rmSync(root,{recursive:true,force:true,maxRetries:5});});
  return {a,b,c,store,service,projectId,agentId,read,start,wait};
}

it('names a reviewer on Claude Code as well',async()=>{
  const f=fixture(fake(()=>answer([1,2,3])));
  const profiles=new BoardReviewService(f.store,{} as never);
  const reviewer=f.store.saveAgent({kind:'claude',name:'Mira',role:'testing',enabled:true,command:'claude',args:[],model:null});
  await profiles.handle({projectId:f.projectId,action:'profile',role:'qa',agentId:reviewer.id});
  profiles.dispose();
  const plan=await f.wait(await f.start());
  expect(plan.suggestions.map(item=>item.reviewerName)).toContain('Mira');
});

it('keeps advice separate, uses ordinal input, preserves exact duplicate cards and applies only reviewed edits once',async()=>{
  let captured='';
  const f=fixture(fake(prompt=>{
    captured=prompt;
    return {...answer([2,1,3]),links:[{item:2,after:1},{item:1,after:2}]};
  }));
  const profiles=new BoardReviewService(f.store,{} as never);
  const reviewer=f.store.saveAgent({kind:'codex',name:'Nora',role:'testing',enabled:true,command:'codex',args:[],model:null});
  await profiles.handle({projectId:f.projectId,action:'profile',role:'qa',agentId:reviewer.id});
  profiles.dispose();
  const original=await f.read();
  const plan=await f.wait(await f.start());
  expect(plan.status).toBe('ready');
  expect(plan.covered).toBe(3);
  expect(plan.suggestions[0]!.id).toBe(f.a);
  expect(plan.suggestions.find(s=>s.id===f.c)?.duplicateOf).toBe(f.a);
  expect(plan.suggestions.find(s=>s.id===f.b)).toMatchObject({after:[f.a],agentName:'Avery',reviewerName:'Nora'});
  for(const s of ['PRIVATE_CARD_DETAILS',f.a,f.projectId,f.agentId,'Nora'])expect(captured).not.toContain(s);
  expect((await f.read()).digest).toBe(original.digest);
  const apply={action:'apply' as const,projectId:f.projectId,jobId:plan.jobId!,confirmed:true as const,
    digest:plan.digest,reorder:false,edits:[{id:f.b,priority:'medium' as const,after:[f.a]}]};
  await expect(f.service.handle({...apply,confirmed:false} as never)).rejects.toThrow();
  await expect(f.service.handle({...apply,edits:[{...apply.edits[0],after:[f.c]}]} as never)).rejects.toThrow();
  const result=await f.service.handle(apply);
  expect(result.status).toBe('applied');
  expect(result.cards.find(c=>c.id===f.b)).toMatchObject({priority:'medium',after:[f.a]});
  expect(result.cards.find(c=>c.id===f.c)).toEqual({...original.cards.find(c=>c.id===f.c),size:undefined});
  await expect(f.service.handle(apply)).rejects.toThrow();
  expect(f.store.snapshot(f.projectId).sessions).toHaveLength(0);
});

it('stops a late reply on pause and rejects stale edits after a concurrent card change',async()=>{
  let release:()=>void=()=>{};
  const gate=new Promise<void>(resolve=>{release=resolve;});
  let entered:()=>void=()=>{};
  const ready=new Promise<void>(resolve=>{entered=resolve;});
  const f=fixture(fake(async()=>{entered();await gate;return answer([3,1,2]);}));
  const first=await f.start();
  await ready;
  await expect(f.start()).rejects.toThrow();
  setProjectRunPause(f.store,{projectId:f.projectId,paused:true});
  f.service.cancelProject(f.projectId);
  release();
  expect((await f.wait(first)).suggestions).toHaveLength(0);
  setProjectRunPause(f.store,{projectId:f.projectId,paused:false});
  const next=await f.wait(await f.start());
  expect(next.status).toBe('ready');
  f.store.updateCard({id:f.a,title:'Changed by the owner'});
  await expect(f.service.handle({projectId:f.projectId,action:'apply',jobId:next.jobId!,digest:next.digest,
    edits:[{id:f.b,priority:'urgent',after:[]}],reorder:true,confirmed:true})).rejects.toThrow();
  expect((await f.read()).status).toBe('stale');
  expect(f.store.card(f.b).priority).toBe('none');
});

it('exposes uncovered cards and fails closed on foreign references, never authorizing an implicit run',async()=>{
  let calls=0;
  const f=fixture(fake(()=>++calls===1 ? answer([1,1,3]) : answer([2,1234])));
  const one=await f.wait(await f.start());
  expect(one.unclassified).toEqual([f.b]);
  expect(one.suggestions).toHaveLength(3);
  expect((await f.service.handle({action:'discard',projectId:f.projectId,jobId:one.jobId!})).status).toBe('idle');
  // The same foreign number twice. One repeat is part of the confirmed maximum.
  expect(await f.wait(await f.start())).toMatchObject({status:'failed',completed:2,total:2,suggestions:[]});
  expect(calls).toBe(3);
});

it('checks all 5,000 inputs, synthesizes bounded groups, catches distant duplicates and respects existing cross-batch order',async()=>{
  const cards:PlanningCard[]=Array.from({length:5000},(_,i)=>({id:randomUUID(),title:'Import '+(i+1),column:'Open',
    columnId:'local',priority:'none',after:[]}));
  cards.at(-1)!.title=cards[0]!.title;
  cards[0]!.after=[cards[4960]!.id];
  const seen=new Set<number>();
  let calls=0;
  const run=fake(prompt=>{
    const {items}=payload(prompt);
    expect(items.length).toBeLessThanOrEqual(80);
    if(!items[0]!.topic) for(const item of items)seen.add(item.n);
    calls++;
    return answer(items.map(i=>i.n));
  });
  const result=await designProjectPlan({cards,rows:planningRows(cards),goal:'',signal:new AbortController().signal,
    agent:{} as never,run,before:async()=>{},progress:()=>{}});
  expect(calls).toBe(planningCallCount(planningPortions(cards).length));
  expect(seen.size).toBe(5000);
  const ids=result.suggestions.map(s=>s.id);
  expect(new Set(ids).size).toBe(5000);
  expect(ids.indexOf(cards[4960]!.id)).toBeLessThan(ids.indexOf(cards[0]!.id));
  expect(result.suggestions.find(s=>s.id===cards.at(-1)!.id)!.duplicateOf).toBe(cards[0]!.id);
  expect(result.unclassified).toHaveLength(0);
},15000);

it.runIf(process.env.JARVIS_STUDIO_LIVE_CODEX==='1')('reviews a real small project with the isolated planning agent',async()=>{
  const f=fixture();
  rememberPlanningProfile(f.store, { projectId: f.projectId }, f.agentId);
  const before=await f.read();
  expect(before.profile).toMatchObject({origin:'saved',agentId:f.agentId,model:null,effort:'low'});
  const result=await f.wait(await f.service.handle({projectId:f.projectId,action:'start',confirmed:true,
    digest:before.digest,goal:'Plan the shop',agentId:before.preferredAgentId!,profileKey:before.profile!.key}),1100);
  expect(result.status).toBe('ready');
  expect(result.profile).toEqual(before.profile);
  expect(result.covered).toBe(3);
  expect(result.suggestions).toHaveLength(3);
  expect(result.suggestions.every(s=>s.phase && s.reason)).toBe(true);
  expect(result.suggestions.find(s=>s.id===f.c)?.duplicateOf).toBe(f.a);
  expect(f.store.card(f.b).priority).toBe('none');
},125000);
