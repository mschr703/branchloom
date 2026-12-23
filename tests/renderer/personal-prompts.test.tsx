// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { ManagerPrompts } from '../../src/renderer/components/ManagerPrompts';
import { PersonalPrompts } from '../../src/renderer/components/PersonalPrompts';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import { personalPromptLimit, promptPreview, type PersonalPrompt, type PersonalPromptRequest, type PersonalPromptResult } from '../../src/shared/personal-prompts';

const existing:PersonalPrompt = {id:'one',name:'Ziel prüfen',icon:'check',message:'Prüfe {card} in {project}.',favorite:true};
const review = {...existing,name:'Review goal',message:'Review {card} in {project}.'};
const scope = {projectId:'project',team:{workspaceId:'workspace',expectedMemberId:'owner'}};

async function setup(initial:PersonalPrompt[] = [existing], mode:'chat'|'manage' = 'chat', language:'de'|'en' = 'de') {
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
  const render = (text='',project='Pilot') => act(async()=>root.render(<form onSubmit={event=>{event.preventDefault();submit();}}>
    <ManagerPrompts scope={scope} project={project} text={text} hasCards disabled={false} onDraft={draft} />
  </form>));
  const manage = (target=scope,project='Pilot') => act(async()=>root.render(
    <UiLanguageContext.Provider value={language}>
      <PersonalPrompts scope={target} project={project} blocked={false} close={()=>root.render(null)} />
    </UiLanguageContext.Provider>
  ));
  const click=(selector:string)=>act(async()=>document.querySelector<HTMLButtonElement>(selector)!.click());
  const button=(label:string)=>{
    const node=[...document.querySelectorAll<HTMLButtonElement>('dialog button')].find(item=>
      item.textContent?.trim()===label || item.getAttribute('aria-label')===label);
    if (!node) throw Error('Missing button '+label);
    return node;
  };
  const choose=(label:string)=>act(async()=>button(label).click());
  const input=(selector:string,value:string)=>act(async()=>{
    const node=document.querySelector<HTMLInputElement|HTMLTextAreaElement|HTMLSelectElement>('.personal-prompts '+selector)!;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(node),'value')!.set!.call(node,value);
    node.dispatchEvent(new Event(node.tagName==='SELECT' ? 'change' : 'input',{bubbles:true}));
  });
  if (mode==='manage') await manage();
  else {
    await render();
    await click('.manager-prompts-toggle');
    expect(personalPrompts).not.toHaveBeenCalled();
    await click('.personal-prompt-open');
  }
  expect(personalPrompts).toHaveBeenCalledExactlyOnceWith({...scope,action:'read'});
  return {personalPrompts,submit,draft,render,manage,click,button,choose,input};
}

it.each(['chat','manage'] as const)('searches names and messages and sorts locally in %s',async mode=>{
  const other:PersonalPrompt = {...existing,id:'two',name:'Andere',message:'Erkläre die Datei.',favorite:false};
  const {input,choose,personalPrompts}=await setup([other,existing],mode);
  const names=()=>[...document.querySelectorAll('.personal-prompt-list bdi')].map(node=>node.textContent);
  expect(document.activeElement).toBe(document.querySelector('dialog input[type=search]'));
  expect(names()).toEqual([existing.name,other.name]);
  await input('select','name');
  expect(names()).toEqual([other.name,existing.name]);
  await input('input[type=search]','  ZIEL  ');
  expect(names()).toEqual([existing.name]);
  await input('input[type=search]','ERKLÄRE');
  expect(names()).toEqual([other.name]);
  await choose(other.name);
  await choose('Zur Liste');
  expect(names()).toEqual([other.name]);
  await input('input[type=search]','unbekannt');
  expect(document.querySelector('dialog [role=status]')?.textContent).toBe('Keine passenden Prompts.');
  await input('input[type=search]','');
  expect(names()).toEqual([other.name,existing.name]);
  await input('select','favorites');
  expect(names()).toEqual([existing.name,other.name]);
  expect(personalPrompts).toHaveBeenCalledTimes(1);
});

it('respects the library limit even when only one prompt matches the search',async()=>{
  const prompts=Array.from({length:personalPromptLimit},(_,index)=>({...existing,id:String(index),name:'Eintrag '+index}));
  const {input,choose,button}=await setup(prompts,'manage');
  await input('input[type=search]','Eintrag 0');
  expect(button('Neuer Prompt').disabled).toBe(true);
  await choose('Eintrag 0');
  expect(button('Kopie erstellen').disabled).toBe(true);
});

it('previews, resets and manages templates without a chat destination or a prepare request',async()=>{
  const message='Prüfe {card} und {selection} in {project}.';
  const {personalPrompts,choose,button,input}=await setup([{...existing,message}],'manage');
  await choose(existing.name);
  const fields=document.querySelectorAll<HTMLInputElement>('dialog input[required]');
  const status=()=>document.querySelector('dialog [role=status]');
  expect(fields).toHaveLength(2);
  expect(document.activeElement).toBe(fields[0]);
  expect(status()?.textContent).toContain('Noch ausfüllen · Karte, Auswahl');
  expect(fields[0]!.getAttribute('aria-describedby')).toBe(status()?.id);
  await input('input','Katalog');
  expect(status()?.textContent).toContain('Noch ausfüllen · Auswahl');
  await input('label:last-of-type input','Anhang');
  expect(status()).toBeNull();
  expect(document.querySelector('.personal-prompt-preview p')?.textContent).toBe('Prüfe Katalog und Anhang in Pilot.');
  expect(document.querySelector('dialog')!.textContent).not.toMatch(/In den Entwurf einsetzen|aktuelle Entwurf|Senden/);
  await choose('Entwurf zurücksetzen');
  expect([...fields].map(field=>field.value)).toEqual(['','']);
  expect(button('Entwurf zurücksetzen').disabled).toBe(true);
  expect(document.activeElement).toBe(fields[0]);
  expect(status()?.textContent).toContain('Karte, Auswahl');
  expect(personalPrompts).toHaveBeenCalledTimes(1);
  await choose('Bearbeiten');
  await input('input','Prüfliste');
  await choose('Speichern');
  expect(personalPrompts).toHaveBeenLastCalledWith({...scope,action:'save',revision:'current',
    prompt:{...existing,name:'Prüfliste',message}});
  await choose('Kopie erstellen');
  await choose('Speichern');
  await choose('Löschen');
  await choose('Löschen');
  expect(personalPrompts.mock.calls.map(([request])=>request.action)).toEqual(['read','save','save','delete']);
  expect(document.querySelector('.personal-prompt-list')?.textContent).toBe('Prüfliste');
});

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
  await choose('Entwurf zurücksetzen');
  expect(button('In den Entwurf einsetzen').disabled).toBe(true);
  expect(document.querySelector('.personal-prompt-preview p')!.textContent).toBe('Prüfe {selection} Pilot');
  await input('input','Station');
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

it('ignores a pending insertion after the project changes, even when its previous name returns',async()=>{
  const {choose,input,render,personalPrompts,draft,submit}=await setup();
  await choose(existing.name);
  await input('input','Rad');
  let finish!:(value:PersonalPromptResult)=>void;
  personalPrompts.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
  await choose('In den Entwurf einsetzen');
  await render('','Nachfolger');
  await render('','Pilot');
  await act(async()=>finish({text:'Prüfe Rad in Pilot.'}));
  expect(document.querySelector('.personal-prompt-list')?.textContent).toBe(existing.name);
  expect(document.querySelector('dialog [role=alert]')).toBeNull();
  expect(draft).not.toHaveBeenCalled();
  expect(submit).not.toHaveBeenCalled();
});

it('drops private inputs and ignores a late save response when the member changes',async()=>{
  const {choose,input,manage,personalPrompts}=await setup([existing],'manage');
  await input('input[type=search]','Ziel');
  await choose(existing.name);
  await choose('Bearbeiten');
  await input('input','Voriger Entwurf');
  let finish!:(value:PersonalPromptResult)=>void;
  personalPrompts.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
  await choose('Speichern');
  const next={...scope,team:{...scope.team,expectedMemberId:'guest'}};
  personalPrompts.mockResolvedValueOnce({library:{revision:null,prompts:[]}});
  await manage(next);
  expect(personalPrompts).toHaveBeenLastCalledWith({...next,action:'read'});
  await act(async()=>finish({library:{revision:'late',prompts:[{...existing,name:'Voriger Entwurf'}]}}));
  expect(document.querySelector('dialog')?.textContent).not.toContain('Voriger Entwurf');
  expect(document.querySelector('dialog input')).toBeNull();
  expect(document.querySelector('dialog')?.textContent).toContain('Neuer Prompt');
});

it('keeps unsaved edits and shows the new project name after a rename in prompt management',async()=>{
  const {choose,input,manage,personalPrompts}=await setup([review],'manage','en');
  await choose(review.name);
  await choose('Edit');
  await input('input','Draft title');
  await input('textarea','Check {selection} in {project}.');
  await manage({...scope,team:{...scope.team}},'Orchard');
  expect(document.querySelector('dialog header bdi')?.textContent).toBe('Orchard');
  expect(document.querySelector<HTMLInputElement>('dialog input')?.value).toBe('Draft title');
  expect(document.querySelector<HTMLTextAreaElement>('dialog textarea')?.value).toBe('Check {selection} in {project}.');
  expect(personalPrompts).toHaveBeenCalledTimes(1);
});

it('updates {project} in the management preview without losing typed values on rename',async()=>{
  const {choose,input,manage,personalPrompts}=await setup([review],'manage','en');
  await choose(review.name);
  await input('input','Catalog');
  const preview=()=>document.querySelector('.personal-prompt-preview p')?.textContent;
  expect(preview()).toBe('Review Catalog in Pilot.');
  await manage(scope,'Orchard');
  expect(preview()).toBe('Review Catalog in Orchard.');
  expect(document.querySelector<HTMLInputElement>('dialog input[required]')?.value).toBe('Catalog');
  expect(personalPrompts).toHaveBeenCalledTimes(1);
});

it.each([
  {change:'member',next:{...scope,team:{...scope.team,expectedMemberId:'guest'}}},
  {change:'project',next:{...scope,projectId:'other-project'}},
  {change:'workspace',next:{...scope,team:{...scope.team,workspaceId:'other-workspace'}}},
])('drops private inputs and ignores a late save when the $change changes but the project name stays the same',async({next})=>{
  const {choose,input,manage,personalPrompts}=await setup([review],'manage','en');
  await input('input[type=search]','Review');
  await choose(review.name);
  await choose('Edit');
  await input('input','Previous draft');
  let finish!:(value:PersonalPromptResult)=>void;
  personalPrompts.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
  await choose('Save');
  personalPrompts.mockResolvedValueOnce({library:{revision:'next',prompts:[{...review,name:'Next prompt',message:'Summarize.'}]}});
  await manage(next);
  expect(personalPrompts).toHaveBeenLastCalledWith({...next,action:'read'});
  expect(document.querySelector<HTMLInputElement>('dialog input[type=search]')?.value).toBe('');
  expect(document.querySelector('dialog textarea')).toBeNull();
  await act(async()=>finish({library:{revision:'late',prompts:[{...review,name:'Previous draft'}]}}));
  expect(document.querySelector('dialog')?.textContent).not.toContain('Previous draft');
  expect(document.querySelector('.personal-prompt-list')?.textContent).toBe('Next prompt');
});
