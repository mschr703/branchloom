// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { PersonalPrompts } from '../../src/renderer/components/PersonalPrompts';
import { personalPromptText } from '../../src/renderer/components/personal-prompt-language';
import { teamPromptText } from '../../src/renderer/components/team-prompt-language';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { LanguagePreference } from '../../src/renderer/language';
import type { RoleScope } from '../../src/shared/custom-roles';
import { personalPromptLimit, type PersonalPrompt, type PersonalPromptRequest, type PersonalPromptResult } from '../../src/shared/personal-prompts';
import type { TeamPromptEntry, TeamPromptInput, TeamPromptLibrary, TeamPromptResult } from '../../src/shared/team-prompts';

const uuid = (n:number)=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const actor = uuid(1);
const scope = {projectId:uuid(2),team:{workspaceId:uuid(3),expectedMemberId:actor}};
const target = {projectId:scope.projectId,...scope.team};
const revision = uuid(4);
const saved:PersonalPrompt = {id:uuid(5),name:'Check scope',icon:'check',favorite:true,
  message:'Check {card} in {project}.\nInclude {selection}.'};
const published:TeamPromptEntry = {id:uuid(6),revision:2,state:'published',authorId:uuid(7),
  prompt:{name:'Assess release',icon:'code',message:'Summarize {project} changes.'}};
const mine:TeamPromptEntry = {id:uuid(8),revision:1,state:'pending',authorId:actor,
  prompt:{name:'Suggest tests',icon:'idea',message:'Cover {card}.'}};
const pending:TeamPromptEntry = {...mine,id:uuid(9),authorId:uuid(7),
  prompt:{name:'Review chapter',icon:'note',message:'Review {selection}.'}};
function library(entries:TeamPromptEntry[],canPublish=false):TeamPromptLibrary {
  return {projectId:scope.projectId,workspaceId:scope.team.workspaceId,memberId:actor,entries,canPublish,receipt:null};
}

const find = (label:string)=>[...document.querySelectorAll<HTMLButtonElement>('dialog button')].find(item=>
  item.textContent?.trim()===label || item.querySelector('bdi')?.textContent===label || item.getAttribute('aria-label')===label);
function button(label:string) {
  const match=find(label);
  if (!match) throw Error('Missing button '+label);
  return match;
}
const click = (label:string)=>act(async()=>button(label).click());
const type = (selector:string,value:string)=>act(async()=>{
  const field=document.querySelector<HTMLInputElement|HTMLSelectElement>('dialog '+selector)!;
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field),'value')!.set!.call(field,value);
  field.dispatchEvent(new Event(field.tagName==='SELECT' ? 'change' : 'input',{bubbles:true}));
});
const text = ()=>document.querySelector('dialog')!.textContent;
const preview = ()=>document.querySelector('.team-prompt-body')?.textContent;

async function setup({entries=[published,mine],admin=false,prompts=[saved],language='en',project=scope}:{
  entries?:TeamPromptEntry[]; admin?:boolean; prompts?:PersonalPrompt[]; language?:LanguagePreference; project?:RoleScope;
}={}) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  const personalPrompts = vi.fn(async (request:PersonalPromptRequest):Promise<PersonalPromptResult>=>{
    if (request.action==='save') prompts=[...prompts,{...request.prompt,id:uuid(10)}];
    return {library:{revision,prompts}};
  });
  const teamPrompts = vi.fn(async ({operation}:TeamPromptInput):Promise<TeamPromptResult>=>{
    if (operation.action==='read') return {library:library(entries,admin)};
    if (operation.action==='propose') {
      const {name,icon,message}=saved;
      entries=[...entries,{...mine,id:uuid(11),prompt:{name,icon,message}}];
    } else if (operation.action==='publish') {
      entries=entries.map(item=>item.id===operation.id ? {...item,state:'published',revision:item.revision+1} : item);
    } else entries=entries.filter(item=>item.id!==operation.id);
    return {library:{...library(entries,admin),receipt:{mutationId:operation.mutationId,repeated:false}}};
  });
  const submit=vi.fn(),insert=vi.fn();
  vi.stubGlobal('studio',{teamPrompts,personalPrompts,postTeamProjectMessage:submit});
  const host=document.body.appendChild(document.createElement('div'));
  const root=createRoot(host);
  const render = (next:RoleScope)=>act(async()=>root.render(
    <UiLanguageContext.Provider value={language}>
      <form onSubmit={event=>{event.preventDefault();submit();}}>
        <PersonalPrompts scope={next} project="Orchard" blocked={false} close={()=>root.render(null)} insert={insert} />
      </form>
    </UiLanguageContext.Provider>
  ));
  onTestFinished(async()=>{
    await act(async()=>root.unmount());
    host.remove(); vi.unstubAllGlobals();
  });
  await render(project);
  expect(teamPrompts).not.toHaveBeenCalled();
  return {teamPrompts,personalPrompts,submit,insert,render};
}

it('keeps projects without a team local',async()=>{
  const {teamPrompts}=await setup({project:{projectId:scope.projectId}});
  expect(find('Team templates')).toBeUndefined();
  await click(saved.name);
  expect(find('Suggest as a team template')).toBeUndefined();
  expect(teamPrompts).not.toHaveBeenCalled();
});

it('previews one saved copy with literal placeholders and sends only identifiers after explicit confirmation',async()=>{
  const {personalPrompts,teamPrompts,insert,submit}=await setup();
  await click(saved.name);
  await type('input[required]','Private card');
  await type('label:last-of-type input','Private excerpt');
  await click('Suggest as a team template');
  expect(preview()).toBe(saved.message);
  expect(text()).toContain(saved.name);
  expect(document.querySelector('.team-prompt-heading svg')?.getAttribute('aria-label')).toBe('Review');
  expect(text()).toContain('Project admins');
  expect(text()).toContain('Everyone in the project');
  expect(text()).not.toMatch(/Private card|Private excerpt|Private on this device/);
  expect(document.activeElement).toBe(button('Cancel'));
  await click('Cancel');
  expect(document.querySelector<HTMLInputElement>('input[required]')?.value).toBe('Private card');
  await click('Suggest as a team template');
  expect(teamPrompts).not.toHaveBeenCalled();
  const confirm = button('Send copy for review');
  await act(async()=>{confirm.click();confirm.click();});
  expect(teamPrompts).toHaveBeenCalledExactlyOnceWith({...target,operation:{action:'propose',confirmed:true,
    mutationId:expect.stringMatching(/^[0-9a-f-]{36}$/),id:saved.id,revision}});
  expect(text()).toContain('Copy sent for review.');
  expect(button(saved.name).textContent).toContain('My suggestion · pending');
  expect(personalPrompts).toHaveBeenCalledTimes(1);
  expect(insert).not.toHaveBeenCalled();
  expect(submit).not.toHaveBeenCalled();
});

it('searches and sorts locally, then opens a rechecked publication as an unsaved private copy',async()=>{
  const {teamPrompts,personalPrompts,submit,insert}=await setup();
  await click('Team templates');
  expect(teamPrompts).toHaveBeenCalledExactlyOnceWith({...target,operation:{action:'read'}});
  expect(document.activeElement).toBe(document.querySelector('dialog input[type=search]'));
  const names=()=>[...document.querySelectorAll('.team-prompt-row bdi')].map(node=>node.textContent);
  expect(names()).toEqual([mine.prompt.name,published.prompt.name]);
  await type('select','name');
  expect(names()).toEqual([published.prompt.name,mine.prompt.name]);
  await type('input[type=search]','  sumMarize ');
  expect(names()).toEqual([published.prompt.name]);
  await type('input[type=search]','no result');
  expect(text()).toContain('No matching prompts.');
  await type('input[type=search]','release');
  await click(published.prompt.name);
  expect(preview()).toBe(published.prompt.message);
  expect(find('Unpublish')).toBeUndefined();
  expect(find('Insert into draft')).toBeUndefined();
  expect(button(published.prompt.name).getAttribute('aria-expanded')).toBe('true');
  await click(published.prompt.name);
  expect(preview()).toBeUndefined();
  await click(published.prompt.name);
  expect(teamPrompts).toHaveBeenCalledTimes(1);
  await click('Open private copy');
  expect(teamPrompts).toHaveBeenCalledTimes(2);
  expect(teamPrompts).toHaveBeenLastCalledWith({...target,operation:{action:'read'}});
  expect(text()).toContain('Private copy · not saved yet');
  expect(text()).toContain('Private on this device');
  expect(document.querySelector<HTMLInputElement>('dialog input')?.value).toBe(published.prompt.name);
  expect(document.querySelector('textarea')?.value).toBe(published.prompt.message);
  expect(document.querySelector<HTMLInputElement>('input[type=checkbox]')?.checked).toBe(false);
  expect(personalPrompts.mock.calls).toEqual([[{...scope,action:'read'}],[{...scope,action:'read'}]]);
  await click('Save');
  expect(personalPrompts).toHaveBeenLastCalledWith({...scope,action:'save',revision,
    prompt:{...published.prompt,favorite:false}});
  expect(teamPrompts).toHaveBeenCalledTimes(2);
  expect(insert).not.toHaveBeenCalled();
  expect(submit).not.toHaveBeenCalled();
});

it('rechecks the private revision after a failed proposal and keeps edits across a second conflict',async()=>{
  const {teamPrompts,personalPrompts,submit,insert}=await setup();
  const confirm=vi.fn(()=>false);
  vi.stubGlobal('confirm',confirm);
  await click(saved.name);
  await click('Suggest as a team template');
  teamPrompts.mockResolvedValueOnce({error:'changed'});
  await click('Send copy for review');
  expect(document.querySelector('dialog [role=alert]')).not.toBeNull();
  await click('Reload');
  await click(published.prompt.name);

  const other={...saved,name:'Edited elsewhere'};
  personalPrompts.mockResolvedValueOnce({library:{revision:uuid(30),prompts:[other]}});
  await click('Open private copy');
  expect(personalPrompts.mock.calls).toEqual([[{...scope,action:'read'}],[{...scope,action:'read'}]]);
  expect(document.querySelector<HTMLTextAreaElement>('dialog textarea')?.value).toBe(published.prompt.message);
  const draft={name:'Local checklist',message:'Review {project} and {card}.',icon:'idea',favorite:false};
  await type('input',draft.name);
  await type('textarea',draft.message);
  await click('Idea');
  personalPrompts.mockResolvedValueOnce({error:'changed'});
  await click('Save');
  expect(personalPrompts).toHaveBeenLastCalledWith({...scope,action:'save',revision:uuid(30),prompt:draft});

  personalPrompts.mockResolvedValueOnce({library:{revision:uuid(31),prompts:[{...other,name:'Updated again'}]}});
  await click('Reload');
  expect(confirm).not.toHaveBeenCalled();
  expect(text()).toContain('Private copy · not saved yet');
  expect(document.querySelector<HTMLInputElement>('dialog input')?.value).toBe(draft.name);
  expect(document.querySelector('textarea')?.value).toBe(draft.message);
  expect(button('Idea').getAttribute('aria-pressed')).toBe('true');
  expect(personalPrompts.mock.calls.map(([request])=>request.action)).toEqual(['read','read','save','read']);
  expect(personalPrompts).toHaveBeenLastCalledWith({...scope,action:'read'});
  expect(teamPrompts.mock.calls.map(([request])=>request.operation.action)).toEqual(['propose','read','read']);
  expect(submit).not.toHaveBeenCalled();
  expect(insert).not.toHaveBeenCalled();

  await click('Save');
  expect(personalPrompts).toHaveBeenCalledTimes(5);
  expect(personalPrompts).toHaveBeenLastCalledWith({...scope,action:'save',revision:uuid(31),prompt:draft});
  expect(teamPrompts).toHaveBeenCalledTimes(3);
  expect(submit).not.toHaveBeenCalled();
  expect(insert).not.toHaveBeenCalled();
});

it.each(['open','reload'])('hides the copy if the private access check fails on %s',async stage=>{
  const {personalPrompts,teamPrompts,submit,insert}=await setup();
  await click('Team templates');
  await click(published.prompt.name);
  if (stage==='reload') {
    await click('Open private copy');
    await type('textarea','Unsaved local wording');
    personalPrompts.mockResolvedValueOnce({error:'changed'});
    await click('Save');
  }
  personalPrompts.mockResolvedValueOnce({error:'unavailable'});
  await click(stage==='open' ? 'Open private copy' : 'Reload');
  expect(personalPrompts).toHaveBeenLastCalledWith({...scope,action:'read'});
  expect(document.querySelector('dialog [role=alert]')).not.toBeNull();
  expect(document.querySelector('dialog textarea')).toBeNull();
  expect(find('Save')).toBeUndefined();
  for (const hidden of [saved.name,saved.message,published.prompt.name,published.prompt.message,'Unsaved local wording']) {
    expect(text()).not.toContain(hidden);
  }
  expect(personalPrompts.mock.calls.filter(([request])=>request.action==='save')).toHaveLength(stage==='open' ? 0 : 1);
  expect(teamPrompts.mock.calls.every(([request])=>request.operation.action==='read')).toBe(true);
  expect(submit).not.toHaveBeenCalled();
  expect(insert).not.toHaveBeenCalled();
});

it('ignores a late private library check for a copy after switching projects',async()=>{
  const {personalPrompts,render}=await setup();
  await click('Team templates');
  await click(published.prompt.name);
  const pendingRead=Promise.withResolvers<PersonalPromptResult>();
  personalPrompts.mockReturnValueOnce(pendingRead.promise);
  await click('Open private copy');
  expect(personalPrompts.mock.calls).toEqual([[{...scope,action:'read'}],[{...scope,action:'read'}]]);
  expect(document.querySelector('dialog textarea')).toBeNull();

  const next={...scope,projectId:uuid(32)};
  personalPrompts.mockResolvedValueOnce({library:{revision:null,prompts:[]}});
  await render(next);
  expect(personalPrompts).toHaveBeenLastCalledWith({...next,action:'read'});
  await click('New prompt');
  await type('textarea','Draft for the next project');
  await act(async()=>pendingRead.resolve({library:{revision:uuid(33),prompts:[saved]}}));
  expect(document.querySelector('textarea')?.value).toBe('Draft for the next project');
  expect(text()).not.toContain(published.prompt.name);
  expect(text()).not.toContain(saved.name);
  expect(personalPrompts.mock.calls.every(([request])=>request.action==='read')).toBe(true);
});

it.each([
  {action:'publish',label:'Publish',entry:pending,admin:true},
  {action:'publish',label:'Publish',entry:mine,admin:true},
  {action:'decline',label:'Decline',entry:pending,admin:true},
  {action:'withdraw',label:'Withdraw',entry:mine,admin:false},
  {action:'remove',label:'Unpublish',entry:published,admin:true},
])('confirms $action on the selected revision for admin=$admin',async({action,label,entry,admin})=>{
  const {teamPrompts}=await setup({entries:[entry],admin});
  await click('Team templates');
  await click(entry.prompt.name);
  if (!admin) expect(find('Publish')).toBeUndefined();
  if (entry===mine) expect(find('Decline')).toBeUndefined();
  if (entry===pending) expect(find('Withdraw')).toBeUndefined();
  if (entry!==published) expect(find('Open private copy')).toBeUndefined();
  await click(label);
  expect(document.activeElement).toBe(button('Cancel'));
  expect(preview()).toBe(entry.prompt.message);
  await click('Cancel');
  expect(teamPrompts).toHaveBeenCalledTimes(1);
  await click(label);
  await click(label);
  expect(teamPrompts).toHaveBeenCalledTimes(2);
  expect(teamPrompts).toHaveBeenLastCalledWith({...target,operation:{
    action,id:entry.id,revision:entry.revision,confirmed:true,mutationId:expect.any(String),
  }});
  if (action==='publish') expect(button(entry.prompt.name).textContent).toContain('Published');
  else expect(find(entry.prompt.name)).toBeUndefined();
});

it.each([
  {change:'published',focus:'confirmation'},
  {change:'withdrawn',focus:'confirmation'},
  {change:'last withdrawn',focus:'confirmation'},
  {change:'published',focus:'input[type=search]'},
  {change:'withdrawn',focus:'select'},
])('keeps focus in the dialog when a suggestion is $change elsewhere (focus on $focus)',async({change,focus})=>{
  const admin=change!=='published';
  const entry=admin ? pending : mine;
  const action=admin ? 'Publish' : 'Withdraw';
  const others=change==='last withdrawn' ? [] : [published];
  const {teamPrompts}=await setup({entries:[entry,...others],admin});
  await click('Team templates');
  await click(entry.prompt.name);
  await click(action);
  expect(document.activeElement).toBe(button('Cancel'));

  const refresh=Promise.withResolvers<TeamPromptResult>();
  teamPrompts.mockReturnValueOnce(refresh.promise);
  await act(async()=>{window.dispatchEvent(new Event('focus'));});
  if (focus!=='confirmation') document.querySelector<HTMLElement>('dialog '+focus)!.focus();
  const chosen=document.activeElement;
  const updated:TeamPromptEntry={...entry,state:'published',revision:entry.revision+1};
  await act(async()=>refresh.resolve({library:library(admin ? others : [updated,published],admin)}));

  expect(find('Cancel')).toBeUndefined();
  expect(find(action)).toBeUndefined();
  if (admin) expect(find(entry.prompt.name)).toBeUndefined();
  else expect(button(entry.prompt.name).textContent).toContain('Published');
  expect(document.querySelector('dialog')!.contains(document.activeElement)).toBe(true);
  if (focus!=='confirmation') expect(document.activeElement).toBe(chosen);
  expect(teamPrompts.mock.calls.map(([request])=>request.operation.action)).toEqual(['read','read']);
});

it('drops review data and decisions on lost access, then reloads with the current permissions',async()=>{
  const {teamPrompts}=await setup({admin:true,entries:[pending,published]});
  await click('Team templates');
  await click(pending.prompt.name);
  await click('Publish');
  teamPrompts.mockRejectedValueOnce(Error('Internal detail'));
  await act(async()=>{window.dispatchEvent(new Event('focus'));});
  expect(document.querySelector('dialog [role=alert]')?.textContent).toContain('Team templates are unavailable');
  expect(text()).not.toContain('Internal detail');
  expect(text()).not.toContain(pending.prompt.name);
  expect(preview()).toBeUndefined();
  expect(find('Publish')).toBeUndefined();
  teamPrompts.mockResolvedValueOnce({library:library([published])});
  await click('Reload');
  await click(published.prompt.name);
  expect(find('Unpublish')).toBeUndefined();
  expect(find('Open private copy')).toBeDefined();
  expect(teamPrompts.mock.calls.every(([request])=>request.operation.action==='read')).toBe(true);
});

it('rejects a changed publication before opening a private editor',async()=>{
  const {teamPrompts,personalPrompts}=await setup();
  await click('Team templates');
  await click(published.prompt.name);
  teamPrompts.mockResolvedValueOnce({library:library([mine])});
  await click('Open private copy');
  expect(text()).toContain('The template or project changed.');
  expect(document.querySelector('dialog textarea')).toBeNull();
  expect(text()).not.toContain(published.prompt.name);
  await click('My prompts');
  expect(find(saved.name)).toBeDefined();
  expect(personalPrompts).toHaveBeenCalledTimes(1);
});

it('leaves personal prompts accessible while a team read is pending, even after a late response',async()=>{
  const {teamPrompts,personalPrompts}=await setup();
  let finish!:(result:TeamPromptResult)=>void;
  teamPrompts.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
  await click('Team templates');
  await click('My prompts');
  await click(saved.name);
  await click('Edit');
  await type('textarea','Private edit');
  await act(async()=>finish({library:library([published])}));
  expect(document.querySelector('textarea')?.value).toBe('Private edit');
  expect(text()).not.toContain(published.prompt.name);
  expect(personalPrompts).toHaveBeenCalledTimes(1);
});

it('keeps a late refresh from undoing a confirmed review decision',async()=>{
  const {teamPrompts}=await setup({admin:true,entries:[pending]});
  await click('Team templates');
  await click(pending.prompt.name);
  let finish!:(result:TeamPromptResult)=>void;
  teamPrompts.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
  await act(async()=>{window.dispatchEvent(new Event('focus'));});
  await click('Decline');
  await click('Decline');
  await act(async()=>finish({library:library([pending],true)}));
  expect(find(pending.prompt.name)).toBeUndefined();
  expect(text()).toContain('Suggestion declined.');
});

it('discards a late write after an account switch and unlocks the new account',async()=>{
  const {teamPrompts,render}=await setup();
  await click(saved.name);
  await click('Suggest as a team template');
  let finish!:(result:TeamPromptResult)=>void;
  teamPrompts.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
  await click('Send copy for review');
  expect(button('Close').disabled).toBe(true);
  const operation=teamPrompts.mock.calls[0]![0].operation;
  if (operation.action!=='propose') throw Error('Expected a suggestion');
  await render({...scope,team:{...scope.team,expectedMemberId:uuid(26)}});
  await click('New prompt');
  await type('textarea','New local draft');
  await act(async()=>finish({library:{...library([mine]),receipt:{mutationId:operation.mutationId,repeated:false}}}));
  expect(text()).not.toContain(mine.prompt.name);
  expect(document.querySelector('textarea')?.value).toBe('New local draft');
  expect(button('Close').disabled).toBe(false);
});

it.each([
  {...scope,projectId:uuid(20)},
  {...scope,team:{...scope.team,expectedMemberId:uuid(21)}},
  {...scope,team:{...scope.team,workspaceId:uuid(22)}},
])('discards a pending copy when the scope changes and returns, case %#',async next=>{
  const {teamPrompts,render}=await setup();
  await click('Team templates');
  await click(published.prompt.name);
  let finish!:(result:TeamPromptResult)=>void;
  teamPrompts.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
  await click('Open private copy');
  await render(next);
  await render(scope);
  await act(async()=>finish({library:library([published])}));
  expect(document.querySelector('dialog textarea')).toBeNull();
  expect(text()).not.toContain(published.prompt.name);
  expect(find(saved.name)).toBeDefined();
});

it.each([
  {...library([published]),memberId:uuid(23)},
  {...library([published]),workspaceId:uuid(24)},
  {...library([published]),projectId:uuid(25)},
  library([pending],false),
])('hides entries from inconsistent team responses, case %#',async response=>{
  const {teamPrompts}=await setup();
  teamPrompts.mockResolvedValueOnce({library:response});
  await click('Team templates');
  expect(document.querySelector('dialog [role=alert]')).not.toBeNull();
  expect(document.querySelector('.team-prompt-row')).toBeNull();
  await click('My prompts');
  expect(find(saved.name)).toBeDefined();
});

it.each(['changed','unsafe','invalid','full','unavailable'] as const)('reports a %s suggestion without resending on reload',async error=>{
  const {teamPrompts,personalPrompts}=await setup();
  await click(saved.name);
  await click('Suggest as a team template');
  teamPrompts.mockResolvedValueOnce({error});
  await click('Send copy for review');
  expect(document.querySelector('dialog [role=alert]')).not.toBeNull();
  expect(text()).not.toContain(saved.name);
  expect(find('Send copy for review')).toBeUndefined();
  await click('Reload');
  expect(teamPrompts.mock.calls.map(([request])=>request.operation.action)).toEqual(['propose','read']);
  await click('My prompts');
  expect(personalPrompts).toHaveBeenCalledTimes(error==='changed' ? 2 : 1);
  expect(find(saved.name)).toBeDefined();
});

it('respects the private limit while keeping the published template readable',async()=>{
  const prompts=Array.from({length:personalPromptLimit},(_,index)=>({...saved,id:uuid(100+index)}));
  await setup({prompts});
  await click('Team templates');
  await click(published.prompt.name);
  expect(button('Open private copy').disabled).toBe(true);
  expect(preview()).toBe(published.prompt.message);
});

it.each(['de','en','fr','zh-CN','ru'] as const)('labels private and team views separately in %s',async language=>{
  await setup({language,entries:[]});
  const t=teamPromptText(language),local=personalPromptText(language);
  await click(t('library'));
  expect(document.querySelector('dialog h2')?.textContent).toBe(t('library'));
  expect(text()).not.toContain(local('scope'));
  expect(text()).toContain(t('empty'));
  await click(local('library'));
  expect(text()).toContain(local('scope'));
  await click(saved.name);
  await click(t('suggest'));
  expect(text()).toContain(t('audience'));
  expect(text()).toContain(t('contents'));
});
