import type { BrowserWindow } from 'electron';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { StudioStore } from './store';
import { listIdeas } from './ideas';
import { syntheticPlanner } from './smoke-planner';

export async function smokeBrainstorm(window: BrowserWindow, store: StudioStore, root: string) {
  const project = store.createProject({ name: 'Stadtplan', path: root });
  const question = 'Welche Funktionen helfen beim Erkunden?';
  const agent = syntheticPlanner(store, project.id, question, {
    reply: 'Erkunden die Leute allein oder mit Freunden?',
    features: [
      { title: 'Routen merken', body: 'Eine markierte Strecke bleibt beim nächsten Besuch sichtbar.' },
      { title: 'Treffpunkt teilen', body: 'Eine Gruppe kann einen Ort auf der Karte teilen und gemeinsam ansteuern.' },
    ],
  });
  const fallback = store.saveAgent({ name: 'Andere Aufgabe', kind: 'codex', command: 'synthetic-inactive-program',
    enabled: true, model: 'other', args: [] });
  store.saveWorkflowAgentSettings({ agentId: fallback.id, model: 'workflow', effort: 'low' });
  window.setContentSize(1440, 900);
  await new Promise<void>(resolve => { window.webContents.once('did-finish-load', () => resolve()); window.webContents.reload(); });
  await window.webContents.executeJavaScript(`(async () => {
    const wait = async fn => {
      for (let i=0;i<200;i++) { const item = fn(); if (item) return item; await new Promise(resolve => setTimeout(resolve, 50)); }
      throw new Error('Missing brainstorm control: ' + document.querySelector('.ideas-conversation')?.textContent);
    };
    const select = await wait(() => document.querySelector('#project-select'));
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select, ${JSON.stringify(project.id)});
    select.dispatchEvent(new Event('change', { bubbles: true }));
    (await wait(() => [...document.querySelectorAll('nav[aria-label="Hauptnavigation"] button')].find(button => button.querySelector('.nav-label')?.textContent?.trim() === 'Ideenraum'))).click();
    const field = await wait(() => document.querySelector('.ideas-ask textarea:enabled'));
    const active = await wait(() => document.querySelector('.conversation-agent summary'));
    if (!active.textContent.includes('Andere Aufgabe') || !active.textContent.includes('workflow'))
      throw new Error('Missing workflow fallback label');
    active.click();
    const option = await wait(() => [...document.querySelectorAll('.conversation-agent option')].find(item => item.value === ${JSON.stringify(agent.id)}));
    option.parentElement.value = option.value;
    option.parentElement.dispatchEvent(new Event('change', { bubbles: true }));
    (await wait(() => document.querySelector('.conversation-agent .ideas-agent-controls button:enabled'))).click();
    await wait(() => document.querySelector('.conversation-agent summary')?.textContent.includes('Synthetic planner'));
    if (active.parentElement.open) active.click();
    const ask = async (value, n) => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field, value);
      field.dispatchEvent(new Event('input', { bubbles: true }));
      (await wait(() => document.querySelector('.ideas-ask button:enabled'))).click();
      await wait(() => document.querySelectorAll('.brainstorm-feature').length === n);
    };
    await ask(${JSON.stringify(question)}, 2);
    await ask('Wie teilen Freunde den Treffpunkt?', 4);
    return true;
  })()`);
  if (listIdeas(store, project.id).length !== 0) throw new Error('A proposal created an idea without acceptance.');
  if (store.workflowAgentSettings().agentId !== fallback.id) throw new Error('A project choice changed the workflow default.');
  for (const [width, height] of [[1440, 900], [430, 760]] as const) {
    window.setContentSize(width, height);
    for (const theme of ['light', 'dark']) {
      await window.webContents.executeJavaScript(`(async () => {
        document.documentElement.dataset.theme = ${JSON.stringify(theme)};
        await document.fonts.ready;
        const chat = document.querySelector('.ideas-conversation');
        chat.scrollIntoView({block:'center'});
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        await new Promise(resolve => setTimeout(resolve, 300));
        if (chat.getBoundingClientRect().right > innerWidth + 2 || chat.scrollWidth > chat.clientWidth + 2)
          throw new Error('Brainstorm overflow at ' + innerWidth);
      })()`);
      await window.capturePage();
      writeFileSync(join(root, 'brainstorm-' + width + '-' + theme + '.png'), (await window.capturePage()).toPNG());
    }
  }
  await window.webContents.executeJavaScript(`(async () => {
    document.querySelector('.brainstorm-feature .text-button').click();
    await new Promise(resolve => setTimeout(resolve, 100));
    document.querySelector('.brainstorm-feature .secondary-button').click();
    for (let i=0; i<100; i++) {
      if (document.querySelector('.ideas-note-open')?.textContent.includes('Routen merken')) return true;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw new Error('Feature not saved.');
  })()`);
  const ideas = listIdeas(store, project.id);
  if (ideas.length !== 1 || ideas[0]!.category !== 'backlog' || store.snapshot(project.id).cards.length)
    throw new Error('Brainstorm acceptance exceeded scope.');
}
