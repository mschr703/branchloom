import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { expect, it, onTestFinished } from 'vitest';
import { ProjectPlanningService } from '../../src/main/project-planning-service';
import { designProjectPlan, planningRows, type PlannerRunner } from '../../src/main/project-planning-model';
import { planningDescription } from '../../src/main/planning-description';
import { acceptTrelloIdeas, previewTrelloIdeas } from '../../src/main/trello-ideas';
import { StudioStore } from '../../src/main/store';
import type { PlanningCard, PlanningChoice } from '../../src/shared/project-planning';

const notes = [
  ['Fahrrad zeigen', 'Zeige ein verfügbares Fahrrad in der Stationsansicht.'],
  ['Fahrrad ausleihen', 'Reserviere das gewählte Fahrrad beim Klick auf Ausleihen.'],
  ['Spielkonzept', 'Die Stadt am Fluss nutzt nur Fahrräder. Hintergrund und Spielregel, kein Arbeitsauftrag.'],
  ['Übersicht der Stationen', 'Nur zum Nachschlagen. Brücke im Norden, Hafen im Süden. Keine Aufgabe.'],
  ['Pfand', 'Regel im Spiel: Fünf Münzen Pfand pro Rad. Zeige den Preis vor der Ausleihe an.'],
  ['Fahrrad ausleihen', 'Reserviere das gewählte Fahrrad beim Klick auf Ausleihen.'],
  ['Rückgabe prüfen', 'Teste, dass ein Rad nur einmal zurückgegeben werden kann.'],
  ['Farbvarianten ergänzen', 'Nach dem ersten Test weitere Lackierungen anbieten.'],
] as const;

const fake: PlannerRunner = async (_agent, _signal, _schema, prompt, parse) => {
  const rows: {title:string;n:number}[] = JSON.parse(prompt.split('\n').at(-1)!).items;
  const items = rows.map(row => row.n);
  const ids = (...indices:number[]) => rows.filter(row => indices.some(i => notes[i]![0] === row.title)).map(row => row.n);
  return parse({groups:[{items,name:'Ausleihe',reason:'Ein Rad ausleihen',priority:'high',role:'code',reviewer:'qa'}],
    triage:{task:ids(0,1,6,7),concept:ids(2),reference:ids(3),mixed:ids(4),unclear:[],now:items},
    links:[],duplicates:[]});
};

async function trial(live: boolean) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-triage-'));
  const file = join(root, 'test.sqlite');
  let store = new StudioStore(file);
  let service = new ProjectPlanningService(store, {} as never, undefined, live ? undefined : fake);
  onTestFinished(() => { service.dispose(); store.close(); rmSync(root, {recursive:true,force:true,maxRetries:5}); });
  const projectId = store.createProject({name:'Radverleih',path:root}).id;
  const scope = { projectId, source: 'ideas' } as const;
  const key = (n:number) => n.toString(16).padStart(24,'0');
  const lists = ['Ausleihe','Spielwelt','Später'].map((name,i) => ({id:key(2+i),name}));
  const cards = notes.map(([name,desc],i) => ({id:key(10+i),idList:lists[i===7 ? 2 : i>=2 && i<=4 ? 1 : 0]!.id,
    closed:false, name,desc,labels:[]}));
  const json = JSON.stringify({id:key(1),name:'Radverleih',lists,cards});
  const preview = previewTrelloIdeas(store, {projectId,json});
  const {created} = acceptTrelloIdeas(store, {projectId,json,fingerprint:preview.fingerprint,category:'backlog',
    sourceIds:preview.cards.map(card=>card.sourceId)});
  expect(created).toHaveLength(8);
  const read = () => service.handle({...scope,action:'read'});
  const inventory = await read();
  const columnId = inventory.ideaColumns![0]!.id;
  const agentId = inventory.agents.find(agent => agent.kind === 'codex')!.id;
  let plan = await service.handle({...scope,action:'start',agentId,confirmed:true,digest:inventory.digest,
    includeDescriptions:true,ideaIds:inventory.cards.map(card=>card.id),
    goal:'Eine Person kann ein Rad sehen und ausleihen. Trenne Hintergrund, Referenzen, Mischfälle und spätere Wünsche.'});
  for (let i=0; i<(live?240:120) && plan.status==='running'; i++) {
    await delay(live?750:10);
    plan = await service.handle({...scope,action:'status',jobId:plan.jobId!});
  }
  expect(plan, JSON.stringify({error:plan.error,cause:plan.cause})).toMatchObject({status:'ready',completed:1,total:2,covered:8});
  expect(plan.suggestions).toHaveLength(8);
  const find = (n:number) => plan.suggestions.find(s=>s.id===inventory.cards.find(c=>c.title===notes[n]![0])!.id)!;
  expect(find(0).kind).toBe('task');
  expect(find(2).kind).toBe('concept');
  expect(find(3).kind).toBe('reference');
  expect(find(4).kind).toBe('mixed');
  expect(plan.suggestions.some(s=>s.duplicateOf && s.timing==='later')).toBe(true);
  expect(store.snapshot(projectId).cards).toEqual([]);
  const base = {...scope,action:'apply',jobId:plan.jobId!,columnId,digest:inventory.digest,confirmed:true,reorder:true} as const;
  const choices: PlanningChoice[] = plan.suggestions.map(s=>({id:s.id,priority:s.priority,kind:s.kind!,timing:s.timing!}));
  const edit = (n:number) => ({id:find(n).id,priority:find(n).priority,after:[]});
  await expect(service.handle({...base,choices,edits:[edit(2)]})).rejects.toThrow();
  await expect(service.handle({...base,edits:[edit(4)]})).rejects.toThrow();
  await expect(service.handle({...base,choices:choices.slice(1),edits:[edit(0)]})).rejects.toThrow();
  expect(store.snapshot(projectId).cards).toEqual([]);
  expect((await service.handle({...base,choices,edits:[edit(0)]})).created).toBe(1);
  service.dispose(); store.close(); store = new StudioStore(file);
  service = new ProjectPlanningService(store, {} as never, undefined, fake);
  const remaining = await read();
  expect(remaining.cards).toHaveLength(7);
  expect(remaining.held).toEqual({changed:false,rows:choices.filter(row=>row.id!==find(0).id)});
  const persisted = String(store.db.prepare("SELECT value_json FROM settings WHERE key LIKE 'held-ideas/%'").pluck().get());
  expect(persisted).not.toContain('Fahrrad');
  expect(persisted).not.toContain('Pfand');
  expect(store.snapshot(projectId).cards).toMatchObject([{title:notes[0][0],priority:find(0).priority}]);
  expect(store.snapshot(projectId).sessions).toEqual([]);
  const transfer = {...scope,action:'transfer',columnId,digest:remaining.digest,ideaIds:[find(4).id],confirmed:true} as const;
  await expect(service.handle({...transfer,ideaIds:[find(4).id]})).rejects.toThrow();
  store.db.prepare('UPDATE columns SET name=? WHERE id=?').run('Neue Liste',columnId);
  const changed = await read();
  expect(changed.held?.changed).toBe(true);
  await expect(service.handle({...transfer,digest:changed.digest,ideaIds:[find(1).id]})).rejects.toThrow();
  expect(store.snapshot(projectId).cards).toHaveLength(1);
}

it('retains the unpromoted types, priorities and order after a confirmed partial choice and restart', () => trial(false));
it.runIf(process.env.JARVIS_STUDIO_LIVE_CODEX === '1')('reviews eight synthetic ideas with real Codex', () => trial(true), 200000);

it('keeps the proposed type of a long text that arrives shortened, and marks it as incomplete', async () => {
  const long = (first: string, last: string) => planningDescription(first + ' Mehr dazu.'.repeat(300) + ' ' + last);
  const cards: PlanningCard[] = [['Steg reparieren', long('Tausche drei Bretter am Steg.', 'Fertig, wenn niemand mehr stolpert.')],
    ['Der Hafen', long('Der Hafen hat zwei Becken.', 'Im Winter ist er zu.')], ['Kran prüfen', long('token: abc', 'Prüfe den Kran.')]]
    .map(([title, text], i) => ({ id: 'id' + i, title: title as string, column: 'Pilot', columnId: 'ideas', priority: 'none', after: [], ...text as object }));
  expect(cards.map(card => [!!card.description, card.descriptionTruncated])).toEqual([[true, true], [true, true], [false, true]]);
  const run: PlannerRunner = async (_agent, _signal, _schema, _prompt, parse) => parse({
    groups: [{ items: [1, 2, 3], name: 'Hafen', reason: 'Test', priority: 'high', role: 'code', reviewer: 'none' }],
    triage: { task: [1, 3], concept: [2], reference: [], mixed: [], unclear: [], now: [1, 3] }, links: [], duplicates: [] });
  const { suggestions } = await designProjectPlan({ cards, rows: planningRows(cards), signal: new AbortController().signal,
    agent: {} as never, goal: 'Hafen', run, before: async () => {}, progress: () => {} });
  const row = (id: string) => suggestions.find(s => s.id === id);
  expect(row('id0')).toMatchObject({ kind: 'task', timing: 'now', incomplete: true });
  expect(row('id1')).toMatchObject({ kind: 'concept', timing: 'later', incomplete: true });
  // Nobody has read this text. A title alone does not make a task.
  expect(row('id2')).toMatchObject({ kind: 'unclear', timing: 'later', incomplete: true });
});

it('limits the first task set across batches and keeps incomplete, uncertain and conflicting items out', async () => {
  const cards = Array.from({length:200}, (_,i): PlanningCard => ({id:'id'+i,title:'Station '+i,
    column:'Pilot',columnId:'ideas',priority:'none',after:[],descriptionTruncated:i===0}));
  const run: PlannerRunner = async (_agent,_signal,_schema,prompt,parse) => {
    const data: {n:number;topic?:string}[] = JSON.parse(prompt.split('\n').at(-1)!).items;
    const items = data.map(row=>row.n);
    return parse({groups:[{items,name:data[0]?.topic?'Gesamt':'Teil',reason:'Test',priority:'high',role:'code',reviewer:'qa'}],
      triage:{task:items.filter(n=>n!==2),concept:items.filter(n=>n===3),reference:[],mixed:[],unclear:[],now:items},
      links:[],duplicates:[]});
  };
  const {suggestions} = await designProjectPlan({cards,rows:planningRows(cards),signal:new AbortController().signal,
    agent:{} as never,goal:'Pilot',run,before:async()=>{},progress:()=>{}});
  expect(suggestions).toHaveLength(200);
  expect(suggestions.filter(s=>s.timing==='now')).toHaveLength(8);
  expect(suggestions.every(s=>s.phase==='Gesamt')).toBe(true);
  for (const id of ['id0','id1','id2']) expect(suggestions.find(s=>s.id===id)).toMatchObject({kind:'unclear',timing:'later'});
});
