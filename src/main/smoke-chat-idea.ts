import type { BrowserWindow } from 'electron';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { listIdeas } from './ideas';
import type { StudioStore } from './store';

/** Visible renderer and real IPC/SQLite flow with one explicitly synthetic planner response. */
export async function runChatIdeaSmoke(window: BrowserWindow, store: StudioStore, root: string): Promise<void> {
  const output = process.env.BRANCHLOOM_CHAT_IDEA_OUTPUT;
  if (!output || !isAbsolute(output)) throw new Error('Chat idea smoke needs an absolute screenshot directory.');
  mkdirSync(output, { recursive: true });
  const projectPath = join(root, 'chat-idea-project');
  mkdirSync(projectPath);
  writeFileSync(join(projectPath, 'README.md'), 'Synthetic project for a private idea smoke.\n');
  const project = store.createProject({ name: 'Chat idea smoke', path: projectPath });
  const column = store.snapshot(project.id).columns[0]!;
  const predecessor = store.createCard({ projectId: project.id, columnId: column.id, title: 'Review setup flow' });
  store.createCard({ projectId: project.id, columnId: column.id, title: 'Document setup flow' });
  // Without any profile that is switched on there is nobody to offer, whatever is installed on this computer.
  for (const other of store.agents()) store.saveAgent({ ...other, enabled: false });
  const profile = store.saveAgent({ name: 'Synthetic idea executor', kind: 'codex',
    command: process.execPath, args: [], model: null, enabled: false });
  if (store.workflowAgentSettings().agentId !== null) throw new Error('First-user chat smoke needs an unconfigured workflow agent.');
  if (listIdeas(store, project.id).length !== 0 || existsSync(join(root, 'chat-idea-executor-called')))
    throw new Error('The synthetic idea smoke was not empty before its visible click.');
  await new Promise<void>((resolve) => { window.webContents.once('did-finish-load', () => resolve()); window.webContents.reload(); });
  const openChat = `
    const wait = async (predicate, label) => {
      for (let attempt = 0; attempt < 120; attempt++) { const item = predicate(); if (item) return item;
        await new Promise((resolve) => setTimeout(resolve, 50)); }
      throw new Error('Chat setup UI timeout: ' + label);
    };
    const picker = await wait(() => document.querySelector('.sidebar-projects .project-switcher-trigger:not(.is-compact)'), 'project picker');
    picker.click();
    const choice = await wait(() => [...document.querySelectorAll('.project-switcher-panel .project-switcher-project > button:first-child')]
      .find((item) => item.getAttribute('aria-label') === 'Chat idea smoke auswählen'), 'project choice');
    choice.click();
    const chatNav = await wait(() => document.querySelector('.project-chat-launcher:enabled'), 'chat navigation');
    chatNav.click();
    const privateScope = await wait(() => document.querySelector('.project-chat-host:not([hidden]) .project-chat-scope button:first-child'), 'private scope');
    privateScope.click();
    const chat = await wait(() => document.querySelector('.project-chat[aria-label="Projektgespräch"]'), 'private project chat');
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    const type = (field) => { setter.call(field, 'My first idea should stay here.'); field.dispatchEvent(new Event('input', { bubbles: true })); };`;
  await window.webContents.executeJavaScript(`(async () => {${openChat}
    const field = chat.querySelector('#project-chat-message');
    if (!(field instanceof HTMLTextAreaElement)) throw new Error('Private chat editor is unavailable.');
    type(field);
    // The choice is there while the app still looks for agents, and the field also rests while the history loads. The actions leave once it knows that there is no agent.
    await wait(() => field.disabled && chat.querySelector('.project-agent-choose') && chat.querySelector('.project-chat-compose-actions[hidden]'), 'agent setup guidance');
    if (!field.disabled || !chat.querySelector('.project-chat-compose-actions[hidden]') ||
      !chat.querySelector('.project-chat-compose-actions button[type="submit"]')?.disabled ||
      field.value !== 'My first idea should stay here.')
      throw new Error('Unconfigured chat did not preserve the question and block model actions.');
    return true;
  })()`);
  const untouched = (when: string) => {
    if (listIdeas(store, project.id).length || store.snapshot(project.id).sessions.length ||
      existsSync(join(root, 'chat-idea-executor-called')) || store.workflowAgentSettings().agentId !== null)
      throw new Error(`Project chat ${when} changed an idea, saved a choice or started an agent.`);
  };
  untouched('without an agent');
  const originalSize = window.getSize();
  window.showInactive();
  try {
    for (const [theme, file] of [['light', 'setup-short-light.png'], ['dark', 'setup-short-dark.png']] as const) {
      window.setSize(430, 600);
      const width = window.getContentSize()[0]!;
      const layout = await window.webContents.executeJavaScript(`(async () => {
        const wanted = ${JSON.stringify(theme)};
        const toggle = document.querySelector('.theme-toggle');
        if (!(toggle instanceof HTMLButtonElement)) throw new Error('Theme toggle is unavailable.');
        if (document.documentElement.dataset.theme !== wanted) toggle.click();
        for (let attempt = 0; attempt < 60 && document.documentElement.dataset.theme !== wanted; attempt++)
          await new Promise((resolve) => setTimeout(resolve, 50));
        if (document.documentElement.dataset.theme !== wanted) throw new Error('Theme did not change.');
        // The chat takes its new frame on the resize event and then slides in. Judge the place where it stops.
        const chat = document.querySelector('.project-chat-host:not([hidden])');
        const frame = () => { const { left, right, top, bottom } = chat.getBoundingClientRect(); return [left, right, top, bottom].join(); };
        await document.fonts.ready;
        for (let attempt = 0, before = ''; attempt < 60; attempt++) {
          const now = frame();
          if (Math.abs(innerWidth - ${width}) <= 1 && chat.getBoundingClientRect().right <= innerWidth && now === before) break;
          before = now;
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        const scope = chat.querySelector('.project-chat-scope');
        const buttons = [...scope.querySelectorAll('button')];
        const actions = document.querySelector('.project-chat-window-actions').getBoundingClientRect();
        if (buttons.length !== 3 || !buttons[0].matches('[aria-current]') ||
            scope.getBoundingClientRect().top < actions.bottom ||
            buttons.some(button => button.clientWidth < 90 || button.scrollWidth > button.clientWidth ||
              button.getBoundingClientRect().right > scope.getBoundingClientRect().right + 1))
          throw new Error('Narrow chat must give each conversation a readable target below the window controls.');
        const setup = document.querySelector('.project-chat .project-agent-choose');
        if (!setup) throw new Error('Project chat agent setup disappeared.');
        setup.scrollIntoView({ block: 'center' });
        await new Promise((resolve) => setTimeout(resolve, 250));
        const bounds = setup.getBoundingClientRect();
        return { right: bounds.right, width: window.innerWidth, overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth };
      })()`);
      if (layout.right > layout.width + 2 || layout.overflow > 2)
        throw new Error(`Project chat setup overflows ${file}: ${JSON.stringify(layout)}`);
      writeFileSync(join(output, file), (await window.capturePage()).toPNG());
    }
  } finally { window.setSize(originalSize[0]!, originalSize[1]!); window.hide(); }
  // The one profile that is switched on is offered at once. Nothing reaches it before the person sends.
  const agent = store.saveAgent({ ...profile, enabled: true });
  await new Promise<void>((resolve) => { window.webContents.once('did-finish-load', () => resolve()); window.webContents.reload(); });
  await window.webContents.executeJavaScript(`(async () => {${openChat}
    const offer = await wait(() => chat.querySelector('.project-chat-recipient'), 'offered agent');
    if (!offer.getAttribute('aria-label').includes('Synthetic idea executor') || chat.querySelector('.project-agent-choose'))
      throw new Error('Project chat does not name the agent it offers.');
    const field = await wait(() => chat.querySelector('#project-chat-message:enabled'), 'editor for the offered agent');
    type(field);
    await wait(() => chat.querySelector('.project-chat-compose-actions button[type="submit"]:enabled'), 'question that can be sent');
    await new Promise((resolve) => setTimeout(resolve, 500));
    if (field.value !== 'My first idea should stay here.') throw new Error('The offered agent took the question before it was sent.');
  })()`);
  untouched('with an offered agent');
  await window.webContents.executeJavaScript(`(async () => {
    document.querySelector('.project-chat .project-chat-recipient').click();
    const wait = async (probe) => {
      for (let n = 0; n < 100; n++) { if (probe()) return; await new Promise(resolve => setTimeout(resolve, 50)); }
      throw Error('Agent setup did not persist');
    };
    await wait(() => document.querySelector('.project-agent-picker select'));
    const select = document.querySelector('.project-agent-picker select');
    select.value = ${JSON.stringify(agent.id)};
    select.dispatchEvent(new Event('change', { bubbles:true }));
    await wait(() => document.querySelector('.project-agent-picker .secondary-button:enabled'));
    document.querySelector('.project-agent-picker .secondary-button').click();
    await wait(() => document.activeElement === document.querySelector('#project-chat-message:enabled'));
  })()`);
  if (store.workflowAgentSettings().agentId !== agent.id) throw Error('Chat selected a different agent');
  await new Promise<void>((resolve) => { window.webContents.once('did-finish-load', () => resolve()); window.webContents.reload(); });
  const savedId = await window.webContents.executeJavaScript(`(async () => {
    const projectId = ${JSON.stringify(project.id)};
    const wait = async (predicate, label) => {
      for (let attempt = 0; attempt < 240; attempt++) {
        const value = await predicate();
        if (value) return value;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error('Chat idea UI timeout: ' + label);
    };
    const picker = await wait(() => document.querySelector('.sidebar-projects .project-switcher-trigger:not(.is-compact)'), 'project picker');
    picker.click();
    const choice = await wait(() => [...document.querySelectorAll('.project-switcher-panel .project-switcher-project > button:first-child')]
      .find((item) => item.getAttribute('aria-label') === 'Chat idea smoke auswählen'), 'project choice');
    choice.click();
    await wait(() => document.querySelector('.sidebar-projects .project-switcher-trigger')?.getAttribute('aria-label') === 'Projekt auswählen: Chat idea smoke', 'selected project');
    const chatNav = await wait(() => document.querySelector('.project-chat-launcher:enabled'), 'chat navigation');
    chatNav.click();
    const privateScope = await wait(() => document.querySelector('.project-chat-host:not([hidden]) .project-chat-scope button:first-child'), 'private scope');
    privateScope.click();
    const chat = await wait(() => document.querySelector('.project-chat[aria-label="Projektgespräch"]'), 'private project chat');
    // Type like a person would, after the saved recipient has loaded and unlocked the field.
    const field = await wait(() => chat.querySelector('#project-chat-message:enabled:not([hidden])'), 'usable private chat editor');
    const setText = (element, value) => {
      const prototype = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(prototype, 'value').set.call(element, value);
      element.dispatchEvent(new Event('input', { bubbles: true }));
    };
    setText(field, 'Ich habe Idee X, adde die · BRANCHLOOM_CHAT_IDEA_SMOKE');
    const discuss = await wait(() => [...chat.querySelectorAll('.project-chat-compose-actions button')]
      .find((button) => button.textContent?.trim() === 'Als Idee besprechen' && !button.disabled), 'explicit idea discussion action');
    if ((await window.studio.ideas(projectId)).length !== 0) throw new Error('Typing an idea already saved it.');
    discuss.click();
    const preview = await wait(() => chat.querySelector('[aria-label="Ideenvorschau"]'), 'editable idea preview');
    await wait(() => preview.querySelector('input')?.value === 'Idee X im Projektplan', 'synthetic suggestion');
    if (!preview.textContent.includes('Welche Ansicht soll die Idee zuerst zeigen?') ||
      !preview.textContent.includes('Platzierungsentwurf des Agenten') ||
      !preview.textContent.includes('nach „Review setup flow“') ||
      !preview.textContent.includes('nicht im Team geteilt') ||
      !preview.textContent.includes('Keine Karte, Arbeitsreihenfolge oder Queue'))
      throw new Error('The preview lost its synthetic answer or nonbinding scope.');
    if (preview.querySelector('select')?.value !== 'backlog') throw new Error('The suggested idea area is missing.');
    if ((await window.studio.ideas(projectId)).length !== 0) throw new Error('Discussion saved an idea without review.');
    let snapshot = await window.studio.snapshot(projectId);
    if (snapshot.cards.length !== 2 || snapshot.sessions.length || snapshot.queue.state !== 'off')
      throw new Error('Discussion changed a card, queue or agent session.');
    setText(preview.querySelector('input'), 'Überarbeitete Idee X');
    setText(preview.querySelector('textarea'), 'Synthetische Notiz für den Eingang.');
    const category = preview.querySelector('select');
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(category, 'idea');
    category.dispatchEvent(new Event('change', { bubbles: true }));
    const save = await wait(() => [...preview.querySelectorAll('button')]
      .find((button) => button.textContent?.trim() === 'Im Eingang speichern' && !button.disabled), 'separate idea save action');
    save.click();
    await wait(() => preview.textContent.includes('Als offene Eingangsnotiz gespeichert'), 'saved idea receipt');
    const ideas = await window.studio.ideas(projectId);
    if (ideas.length !== 1 || ideas[0].title !== 'Überarbeitete Idee X' ||
      ideas[0].body !== 'Synthetische Notiz für den Eingang.' || ideas[0].category !== 'idea' ||
      ideas[0].cardId !== null || ideas[0].acceptedPlanNodeId !== null ||
      ideas[0].turns.length !== 2 || ideas[0].turns[0].text !== 'Ich habe Idee X, adde die · BRANCHLOOM_CHAT_IDEA_SMOKE' ||
      ideas[0].turns[1].text !== 'Welche Ansicht soll die Idee zuerst zeigen?')
      throw new Error('Explicit save did not persist the edited open idea and actual conversation turns.');
    snapshot = await window.studio.snapshot(projectId);
    if (snapshot.cards.length !== 2 || snapshot.sessions.length || snapshot.queue.state !== 'off')
      throw new Error('Saving the idea changed a card, queue or agent session.');
    const link = [...preview.querySelectorAll('button')]
      .find((button) => button.textContent?.includes('Gespeicherte Idee öffnen'));
    if (!link) throw new Error('The exact saved-idea link is missing.');
    link.click();
    await wait(() => document.querySelector('.ideas-editor h3')?.textContent === 'Notiz bearbeiten' &&
      document.querySelector('.ideas-note-field textarea')?.value === 'Synthetische Notiz für den Eingang.', 'exact saved idea editor');
    const position = await wait(() => document.querySelector('select[aria-label="Position der neuen Karte"]'), 'agent placement draft');
    if (position.value !== ${JSON.stringify(`after:${predecessor.id}`)})
      throw new Error('Current agent position was not preselected as a draft.');
    const review = [...document.querySelectorAll('.ideas-convert button')]
      .find((button) => button.textContent?.includes('Übernahme prüfen'));
    if (!review) throw new Error('Fresh idea conversion review action is missing.');
    review.click();
    const conversion = await wait(() => document.querySelector('.ideas-conversion-preview'), 'fresh placement preview');
    if (!conversion.textContent?.includes('Position: Nach „Review setup flow“') ||
      !conversion.textContent.includes('Überarbeitete Idee X'))
      throw new Error('Fresh conversion preview omitted the selected canonical position.');
    if ((await window.studio.snapshot(projectId)).cards.length !== 2)
      throw new Error('Agent placement preview created a card without confirmation.');
    const similar = document.querySelector('details.ideas-similar');
    if (!similar) throw new Error('Similarity review is missing from the saved idea.');
    similar.querySelector('summary').click();
    const inspect = await wait(() => [...similar.querySelectorAll('button')]
      .find((button) => button.textContent?.includes('Vorschläge prüfen') && !button.disabled), 'similarity review action');
    inspect.click();
    await wait(() => similar.textContent.includes('Keine ähnlichen Titel gefunden'), 'same-idea similarity result');
    return ideas[0].id;
  })()`);
  if (!existsSync(join(root, 'chat-idea-executor-called')))
    throw new Error('The exact synthetic idea executor was not reached.');
  const saved = listIdeas(store, project.id);
  if (saved.length !== 1 || saved[0]?.id !== savedId || saved[0]?.cardId !== null ||
    store.snapshot(project.id).cards.length !== 2 || store.snapshot(project.id).sessions.length !== 0)
    throw new Error('The visible idea link did not keep one canonical open note.');
}
