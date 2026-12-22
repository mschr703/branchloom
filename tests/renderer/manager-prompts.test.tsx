// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { ProjectSnapshot } from '../../src/shared/types';
import type { ProjectChatInput } from '../../src/shared/project-chat';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { LanguagePreference } from '../../src/renderer/language';
import { ProjectChat } from '../../src/renderer/components/ProjectChat';
import { managerPrompts, managerPromptText } from '../../src/renderer/components/manager-prompt-language';

async function setup(count = 1, language:LanguagePreference = 'de') {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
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
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  onTestFinished(async () => {
    await act(async () => root.unmount());
    host.remove(); vi.unstubAllGlobals();
  });
  const render = (run?:string) => act(async () => root.render(<UiLanguageContext.Provider value={language}>
    <ProjectChat snapshot={snapshot} onBoardDiscussion={api.onBoardDiscussion}
      followUp={run ? 'Run question' : undefined} followRun={run ? {cardId:'c0',sessionId:run} : undefined} />
  </UiLanguageContext.Provider>));
  await render();
  const field = host.querySelector<HTMLTextAreaElement>('#project-chat-message')!;
  const button = (selector:string) => host.querySelector<HTMLButtonElement>(selector)!;
  const click = (selector:string) => act(async () => button(selector).click());
  const type = (value:string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value')!.set!.call(field,value);
    field.dispatchEvent(new Event('input',{bubbles:true}));
  });
  return {api,host,field,button,click,type,render};
}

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
  expect(host.querySelector('.manager-prompts-note')!.textContent).toContain('Sammlung wird nicht mitgesendet');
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

it.each(['de','en','fr','zh-CN','ru'] as const)('uses editable localized prompts and preserves focus on Escape in %s', async language => {
  const {api,field,button,click,type} = await setup(1,language);
  const t = managerPromptText(language);
  await click('.manager-prompts-toggle');
  await act(async () => button('[data-question=models]').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})));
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
