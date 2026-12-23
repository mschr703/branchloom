// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { ProjectSnapshot } from '../../src/shared/types';
import type { ProjectChatInput } from '../../src/shared/project-chat';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { LanguagePreference } from '../../src/renderer/language';
import { ProjectChat } from '../../src/renderer/components/ProjectChat';
import { ManagerPrompts } from '../../src/renderer/components/ManagerPrompts';
import { managerPrompts, managerPromptText } from '../../src/renderer/components/manager-prompt-language';

function mount() {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  onTestFinished(async () => {
    await act(async () => root.unmount());
    host.remove(); vi.unstubAllGlobals();
  });
  const button = (selector:string) => host.querySelector<HTMLButtonElement>(selector)!;
  const click = (selector:string) => act(async () => button(selector).click());
  const search = () => host.querySelector<HTMLInputElement>('.manager-prompts [role=combobox]')!;
  return {root,host,button,click,search};
}

function input(field: HTMLInputElement | HTMLTextAreaElement, value: string) {
  return act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field),'value')!.set!.call(field,value);
    field.dispatchEvent(new Event('input',{bubbles:true}));
  });
}

async function press(field: HTMLElement, key: string, options?: KeyboardEventInit) {
  const event = new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true,...options});
  await act(async () => { field.dispatchEvent(event); });
  return event;
}

async function setup(count = 1, language:LanguagePreference = 'de') {
  const {root,host,button,click,search} = mount();
  const projectId = 'local';
  const snapshot = {project:{id:projectId,name:'Radverleih'},columns:[],sessions:[],workflows:[],notes:[],
    cards:Array.from({length:count}, (_,i) => ({id:'c'+i,projectId,title:'Private title '+i,archivedAt:null})),
    agents:[{id:'a',kind:'codex',name:'Local',command:'codex',args:[],enabled:true,model:null}],
    queue:{state:'off'}} as unknown as ProjectSnapshot;
  const api = {
    workflowAgentSettings:vi.fn(async () => ({agentId:'a',model:null,effort:null})),
    projectPlanning:vi.fn(async () => ({status:'idle',cards:[],agents:[],ideaColumns:[],canApply:false,canPlan:false,
      excluded:{archived:0,completed:0,locked:0},digest:'empty'})),
    discussProject:vi.fn(async (_input:ProjectChatInput) => ({answer:'OK',sources:[],suggestion:null,
      index:{projectId,state:'ready',counts:{},indexedAt:null}})),
    postTeamProjectMessage:vi.fn(),
    onBoardDiscussion:vi.fn(),
  };
  vi.stubGlobal('studio',api);
  const render = (run?:string) => act(async () => root.render(<UiLanguageContext.Provider value={language}>
    <ProjectChat snapshot={snapshot} onBoardDiscussion={api.onBoardDiscussion}
      followUp={run ? 'Run question' : undefined} followRun={run ? {cardId:'c0',sessionId:run} : undefined} />
  </UiLanguageContext.Provider>));
  await render();
  const field = host.querySelector<HTMLTextAreaElement>('#project-chat-message')!;
  const type = (value:string) => input(field,value);
  return {api,host,field,button,click,type,render,search};
}

it('navigates enabled results in the search field and inserts only a private draft on Enter', async () => {
  const {api,field,button,click,search} = await setup(0);
  const submit = vi.fn();
  field.form!.addEventListener('submit',submit);
  await click('.manager-prompts-toggle');
  const box = search();
  expect(document.activeElement).toBe(box);
  expect(box.closest('form')).toBe(field.form);
  expect(box.form).toBeNull();
  expect(box.getAttribute('aria-activedescendant')).toBe(button('[data-question=models]').id);
  await press(box,'ArrowUp');
  expect(button('[aria-selected=true]').dataset.question).toBe('repeats');
  await press(box,'ArrowDown');
  expect(button('[aria-selected=true]').dataset.question).toBe('models');
  await press(box,'ArrowDown');
  expect(box.getAttribute('aria-activedescendant')).toBe(button('[data-question=ideas]').id);
  expect(document.activeElement).toBe(box);
  await press(box,'Enter',{isComposing:true});
  await press(box,'Escape',{isComposing:true});
  expect((await press(box,'Enter',{ctrlKey:true})).defaultPrevented).toBe(true);
  expect(field.value).toBe('');
  expect((await press(box,'Enter')).defaultPrevented).toBe(true);
  expect(field.value).toBe(managerPromptText('de')('ideasQuestion'));
  expect(document.activeElement).toBe(field);
  expect(submit).not.toHaveBeenCalled();
  expect(api.projectPlanning).not.toHaveBeenCalled();
  expect(api.discussProject).not.toHaveBeenCalled();
  expect(api.postTeamProjectMessage).not.toHaveBeenCalled();
});

it('blocks implicit submit with an occupied chat, empty results or a disabled board', async () => {
  const {api,field,click,button,search,type} = await setup(0);
  const submit = vi.fn();
  field.form!.addEventListener('submit',submit);
  await type('Eigener Text');
  expect(button('.chat-send').disabled).toBe(false);
  await click('.manager-prompts-toggle');
  const box = search();
  await input(box,'  DENKSTUFEN  ');
  expect(button('[data-question=models]').disabled).toBe(true);
  expect(box.hasAttribute('aria-activedescendant')).toBe(false);
  expect((await press(box,'Enter')).defaultPrevented).toBe(true);
  expect(field.value).toBe('Eigener Text');
  await input(box,'xyz');
  expect((await press(box,'Enter')).defaultPrevented).toBe(true);
  expect(field.value).toBe('Eigener Text');
  await click('.manager-prompts-search button');
  expect(box.value).toBe('');
  expect(document.activeElement).toBe(box);
  await type('');
  await input(box,'Board');
  expect(button('[data-question=board]').disabled).toBe(true);
  await press(box,'ArrowDown');
  expect((await press(box,'Enter')).defaultPrevented).toBe(true);
  expect(field.value).toBe('');
  expect(submit).not.toHaveBeenCalled();
  expect(api.discussProject).not.toHaveBeenCalled();
});

it('searches the visible team hint and rechecks access before replacing a pristine default', async () => {
  const {root,click,button,search} = mount();
  const draft = vi.fn();
  const scope = {projectId:'demo',team:{workspaceId:'team',expectedMemberId:'member'}};
  const render = (disabled:boolean) => act(async () => root.render(<ManagerPrompts
    scope={scope} project="Fahrräder" hasCards disabled={disabled} text="Vorgabe" pristine onDraft={draft} />));
  await render(false);
  await click('.manager-prompts-toggle');
  await input(search(),'Vorschau');
  expect(button('[aria-selected=true]').dataset.question).toBe('board');
  // The own ideas and settings never go into a shared conversation.
  await input(search(),'Denkstufen pro Spalte fehlen im Chat');
  expect(button('[aria-selected=true]').dataset.question).toBe('models');
  await input(search(),'Sammlung wird nicht mitgesendet');
  expect(button('[aria-selected=true]').dataset.question).toBe('ideas');
  await input(search(),'Vorschau');
  await render(true);
  expect(search().disabled).toBe(true);
  expect(button('[data-question=board]').disabled).toBe(true);
  await press(search(),'Enter');
  await click('[data-question=board]');
  expect(draft).not.toHaveBeenCalled();
  await render(false);
  await press(search(),'Enter');
  expect(draft).toHaveBeenCalledExactlyOnceWith(managerPromptText('de')('boardQuestion'));
});

it.each(['device','cloud','host'] as const)('shows the corresponding source controls only on an untouched team question in %s', async mode => {
  const {root,click,host,button} = mount();
  const scope = {projectId:'demo',team:{workspaceId:'team',expectedMemberId:'member'}};
  const teamBoard = vi.fn(), teamIdeas = vi.fn(), teamWorkspace = vi.fn();
  vi.stubGlobal('studio',{teamBoard,teamIdeas,teamWorkspace});
  const t = managerPromptText('de');
  const draft = vi.fn();
  const render = (text:string) => act(async () => root.render(<ManagerPrompts mode={mode}
    scope={scope} project="Fahrräder" hasCards disabled={false} text={text} onDraft={draft} />));
  await render('');
  for (const key of managerPrompts) {
    await click('.manager-prompts-toggle');
    expect(button('[data-question=board]').textContent).toContain(mode === 'device' ? t('preview') : t('boardHint'));
    expect(button('[data-question=models]').textContent).toContain(mode === 'host' ? t('ownModels') : t('modelsHint'));
    await click('[data-question='+key+']');
    const question = t(`${key}Question`);
    expect(draft).toHaveBeenLastCalledWith(question);
    await render(question);
    const sources = host.querySelector('.team-prompt-sources');
    if (key === 'ideas' || key === 'models') {
      expect(sources?.textContent).toContain(key === 'ideas' ? 'Ideentitel auswählen' : 'Spalten auswählen');
      await render(question + ' Zusatz.');
      expect(host.querySelector('.team-prompt-sources')).toBeNull();
      expect(host.querySelector('.manager-prompts-note')?.textContent).toContain(t('review'));
    } else expect(sources).toBeNull();
    await render('');
  }
  expect(draft).toHaveBeenCalledTimes(4);
  expect(teamWorkspace).not.toHaveBeenCalled();
  expect(teamBoard).not.toHaveBeenCalled();
  expect(teamIdeas).not.toHaveBeenCalled();
});

it('shows coverage for incomplete boards and sends only the edited draft on explicit submission', async () => {
  const {api,field,click,type,host} = await setup(301);
  await click('.manager-prompts-toggle');
  expect(host.querySelectorAll('[data-question]')).toHaveLength(4);
  expect(host.querySelector('.manager-prompts')!.textContent).toContain('Privater Entwurf · Radverleih');
  expect(host.querySelector('[data-question=board]')!.textContent).toContain('Nur ein Teil');
  await click('[data-question=board]');
  expect(field.value).toContain('Welche Karten auf dem Board');
  expect(field.value).not.toContain('Private title');
  expect(document.activeElement).toBe(field);
  expect(api.discussProject).not.toHaveBeenCalled();
  expect(api.onBoardDiscussion).not.toHaveBeenCalled();
  const edited = field.value + ' Nur zwei Beispiele.';
  await type(edited);
  await click('.chat-send');
  expect(api.discussProject).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({projectId:'local',
    turns:[{role:'user',text:edited}]}));
  expect(api.postTeamProjectMessage).not.toHaveBeenCalled();
});

it('protects typed drafts, marks absent cards and requests and offers the separate collection only on demand', async () => {
  const {api,field,click,button,type,host,render} = await setup(0);
  await type('Eigener Text');
  await click('.manager-prompts-toggle');
  await click('[data-question=models]');
  expect(field.value).toBe('Eigener Text');
  expect(host.querySelector('.manager-prompts')!.textContent).toContain('schon ein Entwurf');
  await type('');
  expect(button('[data-question=board]').disabled).toBe(true);
  expect(button('[data-question=board]').textContent).toContain('Keine offenen Karten');
  await click('[data-question=repeats]');
  expect(field.value).toContain('Fehlen Beispiele');
  expect(host.querySelector('.manager-prompts-note')!.textContent).toContain('Keine automatische Suche');
  await type('');
  await click('.manager-prompts-toggle');
  await click('[data-question=ideas]');
  const draft = field.value;
  expect(draft).toContain('Konzepte');
  expect(host.querySelector('.manager-prompts-note')!.textContent).toContain('Deine offenen Ideen sind im Chat dabei');
  expect(api.projectPlanning).not.toHaveBeenCalled();
  await click('.manager-prompts-note .pp-open');
  expect(api.projectPlanning).toHaveBeenCalledExactlyOnceWith({action:'read',projectId:'local',source:'ideas'});
  expect(field.value).toBe(draft);
  await act(async () => document.querySelector<HTMLButtonElement>('.pp-dialog > header button')!.click());
  await render('run');
  expect(host.querySelector('.manager-prompts')).toBeNull();
  expect(api.discussProject).not.toHaveBeenCalled();
  expect(api.postTeamProjectMessage).not.toHaveBeenCalled();
});

it.each(['de','en','fr','zh-CN','ru'] as const)('searches localized titles and hints and restores focus on Escape in %s', async language => {
  const {api,host,field,button,click,type,search} = await setup(1,language);
  const t = managerPromptText(language);
  await click('.manager-prompts-toggle');
  const box = search();
  expect(box.getAttribute('aria-label')).toBe(t('search'));
  await input(box,t('models').toLocaleUpperCase(language));
  expect(host.querySelectorAll('[data-question]')).toHaveLength(1);
  expect(button('[data-question=models]').getAttribute('aria-selected')).toBe('true');
  await input(box,t('ownModels'));
  expect(button('[aria-selected=true]').dataset.question).toBe('models');
  await input(box,t('ownIdeas'));
  expect(host.querySelectorAll('[data-question]')).toHaveLength(1);
  expect(button('[data-question=ideas]').getAttribute('aria-selected')).toBe('true');
  await input(box,'xyz');
  expect(host.querySelectorAll('[data-question]')).toHaveLength(0);
  expect(host.querySelector('.manager-prompts [role=status]')?.textContent).toBe(t('noMatches'));
  expect((await press(box,'Escape')).defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(button('.manager-prompts-toggle'));
  await click('.manager-prompts-toggle');
  expect(search().value).toBe('');
  await press(button('[data-question=models]'),'Escape');
  expect(document.activeElement).toBe(button('.manager-prompts-toggle'));
  for (const key of managerPrompts) {
    await click('.manager-prompts-toggle');
    await click('[data-question='+key+']');
    expect(field.value).toBe(t(`${key}Question`));
    expect(field.value.length).toBeLessThan(600);
    await type('');
  }
  expect(api.projectPlanning).not.toHaveBeenCalled();
  expect(api.discussProject).not.toHaveBeenCalled();
});
