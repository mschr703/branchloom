import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { runIsolatedTextReview } from '../../src/main/device-manager-cli';
import { ProjectPlanningService } from '../../src/main/project-planning-service';
import { StudioStore } from '../../src/main/store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace } from '../../src/main/team-workspace';

for (const live of [false,true]) it.runIf(!live || process.env.JARVIS_STUDIO_LIVE_CODEX==='1')(
  'previews an imported board privately before one shared change ('+(live?'real model':'controlled model')+')',async()=>{
    const root=mkdtempSync(join(tmpdir(),'team-planner-'));
    const host=new StudioStore(join(root,'server.sqlite'));
    const device=new StudioStore(join(root,'device.sqlite'));
    const projectId=host.createProject({name:'Harbor',path:root}).id;
    const columnId=host.snapshot(projectId).columns[0]!.id;
    const server=new TeamCoordinatorHttp(host);
    onTestFinished(async()=>{
      await server.close();device.close();host.close();
      rmSync(root,{recursive:true,force:true,maxRetries:5});
    });
    const topics=['Inventar','Schiffswerft','Hafenkarte','Lager','Laden','Verkauf','Reiseplanung','Crew','Handel','Markt','Fracht'];
    const tasks=['Datenmodell definieren','API bereitstellen','Liste gestalten','Eingabefehler anzeigen',
      'Berechtigungen prüfen','Tutorial für Erstnutzer','Regressionstest schreiben','Anleitung verfassen'];
    const idList='a'.repeat(24);
    const cards=topics.flatMap(topic=>tasks.map(task=>topic+' – '+task));
    cards.push(cards[0]!);
    const json=JSON.stringify({name:'Harbor',lists:[{id:idList,name:'Board'}],cards:cards.map((name,i)=>({
      id:(i+1).toString(16).padStart(24,'0'),idList,name,desc:'NOT_FOR_THE_MODEL',
    }))});
    const preview=host.previewTrelloImport({projectId,json});
    host.acceptTrelloImport({projectId,json,columnId,fingerprint:preview.fingerprint,sourceIds:preview.cards.map(row=>row.sourceId)});
    const owner=createTeamWorkspace(host.db,{projectId,workspaceName:'Team',ownerName:'Host'});
    const workspaceId=owner.workspaceId;
    const invite=createTeamMemberInvite(host.db,owner.credential,workspaceId,'admin');
    const peer=acceptTeamMemberInvite(host.db,invite.secret,'Other');
    const coordinatorUrl=await server.start();
    const remote=(memberId:string,credential:string)=>new TeamRemoteClient({
      get:async()=>({coordinatorUrl,credential,memberId}),
    } as never,{} as never);
    const peerClient=remote(peer.member.id,peer.credential);
    const read=()=>peerClient.projectPlanning({workspaceId,expectedMemberId:peer.member.id,projectId},{action:'read'});
    const initial=await read();
    const scope={projectId,team:{workspaceId,expectedMemberId:owner.owner.id}};
    const agentId=device.saveAgent({kind:'codex',name:'Project lead',enabled:true,command:'codex',args:[],model:null}).id;
    let calls=0;
    const localGoal='Erstelle einen Ablaufplan für den Hafen, zuerst das Datenmodell. Erkenne Dubletten.';
    const planner=new ProjectPlanningService(device,remote(owner.owner.id,owner.credential),undefined,
      async (agent,signal,schema,prompt,parse,...rest)=>{
        expect(prompt).not.toContain('NOT_FOR_THE_MODEL');
        expect(prompt).not.toContain(projectId);
        calls++;
        if (live) return runIsolatedTextReview(agent,signal,schema,prompt,parse,...rest);
        const items=JSON.parse(prompt.split('\n').at(-1)!).items.map((row:{n:number})=>row.n);
        return parse({groups:[{name:'Data',reason:'Data comes first',priority:'medium',role:'code',reviewer:'qa',items}],
          links:[],duplicates:[]});
      });
    onTestFinished(()=>planner.dispose());
    const input=await planner.handle({...scope,action:'read'});
    expect(input.cards.length).toBe(cards.length);
    let status=await planner.handle({...scope,action:'start',agentId,goal:localGoal,digest:input.digest,confirmed:true});
    const until=Date.now()+(live?300000:10000);
    while(status.status==='running' && Date.now()<until) {
      await new Promise(resolve=>setTimeout(resolve,live?1200:20));
      status=await planner.handle({...scope,action:'status',jobId:status.jobId!});
    }
    expect(status.status).toBe('ready');
    expect(status.covered).toBe(cards.length);
    expect(status.completed).toBe(3);
    expect(calls).toBe(3);
    expect(new Set(status.suggestions.map(x=>x.id)).size).toBe(cards.length);
    expect(status.suggestions.some(s=>s.duplicateOf)).toBe(true);
    expect((await read()).digest).toEqual(initial.digest);
    const chosen=status.suggestions.filter(s=>s.phase).slice(0,5);
    expect(chosen).toHaveLength(5);
    const applied=await planner.handle({...scope,action:'apply',jobId:status.jobId!,confirmed:true,digest:input.digest,
      reorder:true,edits:chosen.map(({id,after})=>({id,after,priority:'high'}))});
    expect(applied.status).toBe('applied');
    const seen=await read();
    expect(seen.cards).toEqual(applied.cards);
    expect(seen.cards.filter(card=>card.priority==='high')).toHaveLength(5);
    expect(JSON.stringify(seen)).not.toContain(localGoal);
    expect(host.db.prepare("SELECT count(*) FROM sessions").pluck().get()).toBe(0);
  },320000);
