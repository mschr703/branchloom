// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { ManagerPrompts } from '../../src/renderer/components/ManagerPrompts';
import { promptPreview, type PersonalPrompt, type PersonalPromptRequest, type PersonalPromptResult } from '../../src/shared/personal-prompts';

const existing:PersonalPrompt = {id:'one',name:'Ziel prüfen',icon:'check',message:'Prüfe {card} in {project}.',favorite:true};
const scope = {projectId:'project',team:{workspaceId:'workspace',expectedMemberId:'owner'}};

async function setup(initial:PersonalPrompt[] = [existing]) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  let items = initial;
  const personalPrompts = vi.fn(async (request:PersonalPromptRequest):Promise<PersonalPromptResult>=>{
    if (request.action==='save') {
      const {prompt} = request;
      items = prompt.id ? items.map(item=>item.id===prompt.id ? {...prompt,id:item.id} : item)
        : [...items,{...prompt,id:'new'}];
    }
    if (request.action==='delete') items=items.filter(item=>item.id!==request.id);
    if (request.action==='prepare') {
      const item=items.find(row=>row.id===request.id)!;
      return {text:promptPreview(item.message,'Pilot',request.values).text};
    }
    return {library:{revision:'current',prompts:items}};
  });
  const submit=vi.fn(), draft=vi.fn();
  vi.stubGlobal('studio',{personalPrompts,postTeamProjectMessage:submit});
  const host=document.body.appendChild(document.createElement('div'));
  const root=createRoot(host);
  onTestFinished(async ()=>{
    await act(async()=>root.unmount());
    host.remove(); vi.unstubAllGlobals();
  });
  const render = (text='') => act(async()=>root.render(<form onSubmit={event=>{event.preventDefault();submit();}}>
    <ManagerPrompts scope={scope} project="Pilot" text={text} hasCards disabled={false} onDraft={draft} />
  </form>));
  const click=(selector:string)=>act(async()=>document.querySelector<HTMLButtonElement>(selector)!.click());
  const button=(label:string)=>{
    const node=[...document.querySelectorAll<HTMLButtonElement>('dialog button')].find(item=>
      item.textContent?.trim()===label || item.getAttribute('aria-label')===label);
    if (!node) throw Error('Missing button '+label);
    return node;
  };
  const choose=(label:string)=>act(async()=>button(label).click());
  const input=(selector:string,value:string)=>act(async()=>{
    const node=document.querySelector<HTMLInputElement|HTMLTextAreaElement>('.personal-prompts '+selector)!;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(node),'value')!.set!.call(node,value);
    node.dispatchEvent(new Event('input',{bubbles:true}));
  });
  await render();
  await click('.manager-prompts-toggle');
  expect(personalPrompts).not.toHaveBeenCalled();
  await click('.personal-prompt-open');
  expect(personalPrompts).toHaveBeenCalledExactlyOnceWith({...scope,action:'read'});
  return {personalPrompts,submit,draft,render,click,button,choose,input};
}

it('saves only the authored template and requires an explicit placeholder value and a second action to insert',async()=>{
  const {choose,input,button,click,draft,submit,personalPrompts} = await setup([]);
  await choose('Neuer Prompt');
  await input('input','Freigabe');
  await choose('Prüfung');
  await click('.personal-prompts input[type=checkbox]');
  await input('textarea','Prüfe {thread}');
  expect(button('Speichern').disabled).toBe(true);
  await input('textarea','Prüfe');
  await choose('Auswahl');
  await choose('Projekt');
  await choose('Speichern');
  expect(personalPrompts).toHaveBeenLastCalledWith({...scope,action:'save',revision:'current',prompt:{
    name:'Freigabe',icon:'check',message:'Prüfe {selection} {project}',favorite:true,
  }});
  expect(button('In den Entwurf einsetzen').disabled).toBe(true);
  expect(document.querySelector('dialog')!.textContent).toContain('Noch ausfüllen · Auswahl');
  await input('input','Station');
  expect(document.querySelector('.personal-prompt-preview p')!.textContent).toBe('Prüfe Station Pilot');
  expect(personalPrompts).toHaveBeenCalledTimes(2);
  expect(draft).not.toHaveBeenCalled();
  await choose('In den Entwurf einsetzen');
  expect(draft).toHaveBeenCalledExactlyOnceWith('Prüfe Station Pilot');
  expect(submit).not.toHaveBeenCalled();
  expect(document.querySelector('dialog')).toBeNull();
});

it('sorts favorites first and copies, edits and deletes only after confirmation',async()=>{
  const {choose,input,personalPrompts,submit,draft}=await setup([{...existing,id:'two',name:'Andere',favorite:false},existing]);
  expect(document.querySelector('.personal-prompt-list button')?.textContent).toBe('Ziel prüfen');
  await choose('Ziel prüfen');
  await input('input','Nur für diese Vorschau');
  await choose('Kopie erstellen');
  expect(personalPrompts).toHaveBeenCalledTimes(1);
  await choose('Speichern');
  expect(personalPrompts.mock.calls[1]![0]).toMatchObject({action:'save',prompt:{id:undefined,name:'Ziel prüfen (2)',favorite:false,
    message:existing.message}});
  expect(JSON.stringify(personalPrompts.mock.calls)).not.toContain('Nur für diese Vorschau');
  await choose('Bearbeiten');
  await input('input','Neuer Name');
  await choose('Speichern');
  expect(personalPrompts.mock.calls[2]![0]).toMatchObject({action:'save',prompt:{id:'new',name:'Neuer Name'}});
  await choose('Löschen');
  await choose('Abbrechen');
  expect(personalPrompts).toHaveBeenCalledTimes(3);
  await choose('Löschen');
  await choose('Löschen');
  expect(personalPrompts).toHaveBeenLastCalledWith({...scope,action:'delete',revision:'current',id:'new',confirmed:true});
  expect(document.querySelector('.personal-prompt-list')!.textContent).toContain(existing.name);
  expect(submit).not.toHaveBeenCalled();
  expect(draft).not.toHaveBeenCalled();
});

it('rechecks the active draft after an asynchronous preview and rejects a different resolved value',async()=>{
  const {choose,input,button,render,personalPrompts,submit,draft}=await setup();
  await choose('Ziel prüfen');
  await input('input','Fahrrad');
  let finish!:(value:PersonalPromptResult)=>void;
  personalPrompts.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
  await choose('In den Entwurf einsetzen');
  await render('Eigener Text');
  await act(async()=>finish({text:'Prüfe Fahrrad in Pilot.'}));
  expect(button('In den Entwurf einsetzen').disabled).toBe(true);
  expect(draft).not.toHaveBeenCalled();
  await render();
  personalPrompts.mockResolvedValueOnce({text:'Other content'});
  await choose('In den Entwurf einsetzen');
  expect(document.querySelector('dialog [role=alert]')!.textContent).toContain('geändert');
  expect(draft).not.toHaveBeenCalled();
  expect(submit).not.toHaveBeenCalled();
});
