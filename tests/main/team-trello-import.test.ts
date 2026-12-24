import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { previewTeamTrelloIdeas, acceptTeamTrelloIdeas } from '../../src/main/team-trello-import';
import { planningDescription } from '../../src/main/planning-description';
import { StudioStore } from '../../src/main/store';
import { ProjectPlanningService } from '../../src/main/project-planning-service';
import { acceptTrelloIdeas, previewTrelloIdeas } from '../../src/main/trello-ideas';
import type { TeamTrelloChange } from '../../src/shared/team-trello';

const id=(n:number)=>n.toString(16).padStart(24,'0');
const titles=['Landing','Landing','Do not send'];
const board=JSON.stringify({name:'Demo',lists:[{id:id(21),name:'Map'}],members:[{name:'Private member'}],
  cards:['Place the glowing sign on the pier','Test collisions near the lighthouse','Other notes'].map((desc,i)=>({
    id:id(i+1),idList:id(21),name:titles[i],desc,attachments:[{name:'Attachment'}],closed:i===2,
  }))});

it('does not send an export or unconfirmed contents and binds the preview to the actor, project and file',async()=>{
  const calls: TeamTrelloChange[]=[];
  const remote={teamTrelloIdeas:async(_input:unknown,change:TeamTrelloChange)=>{
    calls.push(change);
    return change.action==='check'? {known:[id(2)],skipped:1,created:0} : {known:[],skipped:0,created:1};
  }};
  const scope={workspaceId:randomUUID(),projectId:randomUUID(),expectedMemberId:randomUUID(),json:board};
  const preview=await previewTeamTrelloIdeas(remote,scope);
  expect(calls).toEqual([{action:'check',sourceIds:[id(1),id(2),id(3)]}]);
  expect(preview.cards[1]!.importedIdeaId).toBeTruthy();
  expect(preview.cards[2]!.archived).toBe(true);
  const input={...scope,fingerprint:preview.fingerprint,sourceIds:[id(1)],confirmed:true as const};
  for (const change of [{confirmed:false},{projectId:randomUUID()},{workspaceId:randomUUID()},
    {expectedMemberId:randomUUID()},{json:board+' '},{sourceIds:[id(1),id(1)]},{sourceIds:[id(9)]}])
    await expect(acceptTeamTrelloIdeas(remote,{...input,...change} as never)).rejects.toThrow();
  expect(calls).toHaveLength(1);
  expect(await acceptTeamTrelloIdeas(remote,input)).toEqual({created:1,skipped:0});
  expect(calls[1]).toEqual({action:'collect',confirmed:true,items:[{sourceId:id(1),title:'Landing',
    description:'Place the glowing sign on the pier',listName:'Map'}]});
});

it('names a blocked card so it can be found, without the secret in it',async()=>{
  const remote={teamTrelloIdeas:async()=>({known:[],skipped:0,created:0})};
  const card=(n:number,name:string,desc:string)=>({id:id(n),name,desc,idList:id(21),closed:false});
  const json=JSON.stringify({name:'Demo',lists:[{id:id(21),name:'Map'}],cards:[card(1,'Server einrichten','password: hunter2-long-secret'),card(2,'password: hunter2-long-secret','Notiz')]});
  const {cards}=await previewTeamTrelloIdeas(remote,{workspaceId:randomUUID(),projectId:randomUUID(),expectedMemberId:randomUUID(),json});
  expect(cards.map(({title,description,listName,eligible,reason})=>({title,description,listName,eligible,reason}))).toEqual([
    {title:'Server einrichten',description:'',listName:'Map',eligible:false,reason:'Sensitive content'},
    {title:'…',description:'',listName:'Map',eligible:false,reason:'Sensitive content'}]);
  expect(JSON.stringify(cards)).not.toContain('hunter2');
});

it('re-reads only the locally connected board and never sends an unreviewed revision to the team',async()=>{
  const scope={workspaceId:randomUUID(),projectId:randomUUID(),expectedMemberId:randomUUID()};
  const live={...scope,boardId:id(75)};
  const calls: TeamTrelloChange[]=[];
  const remote={teamTrelloIdeas:async(target:unknown,change:TeamTrelloChange)=>{
    expect(target).toEqual(scope);
    calls.push(change);
    return {known:[],skipped:0,created:change.action==='check'?0:1};
  }};
  let current=board;
  const reads:string[]=[];
  const trello={boardJson:async(boardId:string)=>{reads.push(boardId);return current;}};
  await expect(previewTeamTrelloIdeas(remote,live)).rejects.toThrow();
  await expect(previewTeamTrelloIdeas(remote,{...live,json:board} as never,trello)).rejects.toThrow();
  await expect(previewTeamTrelloIdeas(remote,{...live,boardId:'invalid'},trello)).rejects.toThrow();
  expect(reads).toEqual([]);
  const preview=await previewTeamTrelloIdeas(remote,live,trello);
  expect(preview.cards[0]).toMatchObject({title:'Landing',listName:'Map',description:'Place the glowing sign on the pier'});
  const approval={confirmed:true as const,sourceIds:[id(1)],fingerprint:preview.fingerprint};
  await expect(acceptTeamTrelloIdeas(remote,{...scope,json:board,...approval},trello)).rejects.toThrow();
  await expect(acceptTeamTrelloIdeas(remote,{...live,boardId:id(76),...approval},trello)).rejects.toThrow();
  current=board.replace('glowing','newly edited');
  await expect(acceptTeamTrelloIdeas(remote,{...live,...approval},trello)).rejects.toThrow();
  expect(calls).toEqual([{action:'check',sourceIds:[id(1),id(2),id(3)]}]);
  current=board;
  expect(await acceptTeamTrelloIdeas(remote,{...live,...approval},trello)).toEqual({created:1,skipped:0});
  expect(reads).toEqual([id(75),id(76),id(75),id(75)]);
  expect(calls[1]).toEqual({action:'collect',confirmed:true,items:[{sourceId:id(1),title:'Landing',
    description:'Place the glowing sign on the pier',listName:'Map'}]});
});

it('retains the beginning and acceptance conditions, and scans the entire source before excerpting',()=>{
  expect(planningDescription('first\n'+'abc '.repeat(800)+'\nlast')).toMatchObject({
    description:expect.stringMatching(/^first[\s\S]{1,1590}last$/),descriptionTruncated:true});
  const secret='OPENAI_API_KEY='+'a'.repeat(37);
  expect(planningDescription('Note '.repeat(400)+secret+' End '.repeat(400))).toEqual({descriptionTruncated:true});
  expect(planningDescription('short')).toEqual({description:'short'});
});

it('uses descriptions on explicit request, differentiates identical titles and stores the full source',async()=>{
  const root=mkdtempSync(join(tmpdir(),'plan-notes-'));
  const store=new StudioStore(join(root,'data.sqlite'));
  const projectId=store.createProject({name:'Sample',path:root}).id;
  const scope={projectId,source:'ideas' as const};
  const preview=previewTrelloIdeas(store,{projectId,json:board});
  const ideas=acceptTrelloIdeas(store,{projectId,json:board,category:'idea',fingerprint:preview.fingerprint,sourceIds:[id(1),id(2),id(3)]});
  const ideaIds=ideas.created.slice(0,2).map(i=>i.id);
  const agentId=store.saveAgent({kind:'codex',name:'Lead',command:'codex',args:[],enabled:true,model:null}).id;
  const prompts:string[]=[];
  const planner=new ProjectPlanningService(store,{} as never,undefined,async(_a,_s,_schema,prompt,parse)=>{
    prompts.push(prompt);
    return parse({groups:[{items:[1,2],name:'Map',reason:'Start here',role:'design',reviewer:'none',priority:'medium'}],links:[],duplicates:[]});
  });
  onTestFinished(()=>{planner.dispose();store.close();rmSync(root,{recursive:true,force:true,maxRetries:5});});
  const run=async(includeDescriptions:boolean)=>{
    const base=await planner.handle({...scope,action:'read'});
    let state=await planner.handle({...scope,action:'start',agentId,ideaIds,digest:base.digest,goal:'Plan',confirmed:true,includeDescriptions});
    for(let i=0;i<80&&state.status==='running';i++){
      await new Promise(resolve=>setTimeout(resolve,10));
      state=await planner.handle({...scope,action:'status',jobId:state.jobId!});
    }
    expect(state.status).toBe('ready');
    return state;
  };
  const brief=await run(false);
  expect(prompts[0]).not.toContain('glowing sign');
  await planner.handle({...scope,action:'discard',jobId:brief.jobId!});
  const plan=await run(true);
  expect(prompts[1]).toContain('glowing sign');
  expect(prompts[1]).toContain('lighthouse');
  expect(prompts[1]).not.toContain('Other notes');
  expect(plan.descriptions).toEqual({used:2,shortened:0,hidden:0});
  expect(plan.suggestions.every(s=>!s.duplicateOf)).toBe(true);
  expect(plan.cards.some(c=>c.description)).toBe(false);
  expect(store.snapshot(projectId).cards).toHaveLength(0);
  // A legacy model can plan the order without classifying the source. It must not
  // silently turn unclassified notes into executable cards, even when titles match.
  expect(plan.suggestions.map(item=>item.kind)).toEqual(['unclear','unclear']);
  const apply={...scope,action:'apply' as const,jobId:plan.jobId!,columnId:plan.ideaColumns![0]!.id,
    digest:plan.digest,edits:plan.suggestions,reorder:true,confirmed:true as const};
  await expect(planner.handle(apply)).rejects.toThrow('Invalid planning choice');
  expect(store.snapshot(projectId).cards).toHaveLength(0);
  const choices=plan.suggestions.map(({id,priority})=>({id,priority,kind:'task' as const,timing:'now' as const}));
  await planner.handle({...apply,choices});
  const notes=store.snapshot(projectId).cards.map(c=>c.description).join('\n');
  expect(notes).toContain('glowing sign');
  expect(notes).toContain('lighthouse');
});
