// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { ProjectChat } from '../../src/renderer/components/ProjectChat';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import { recipientChanged, type ProjectChatInput, type SaveProjectChatThreadInput } from '../../src/shared/project-chat';
import type { ProjectSnapshot } from '../../src/shared/types';

const first = { key: 'a'.repeat(64), name: 'Fritz', model: 'model-a', effort: 'low' };
const second = { key: 'b'.repeat(64), name: 'Elise', model: 'model-b', effort: 'high' };

async function setup(history?: 'legacy' | 'same' | 'different') {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let recipient = first;
  const snapshot = { project: { id: 'local', name: 'Radverleih' }, columns: [], cards: [{ id: 'c1', title: 'Räder' }],
    sessions: [], workflows: [], notes: [], queue: { state: 'off' },
    agents: [first, second].map(({ name, model }) => ({ id: name, name, model, kind: 'codex', enabled: true, command: 'codex', args: [] })),
  } as unknown as ProjectSnapshot;
  const api = {
    workflowAgentSettings: vi.fn(async () => ({ agentId: recipient.name, model: recipient.model, effort: recipient.effort, recipient })),
    saveWorkflowAgentSettings: vi.fn(async (value: { agentId: string }) => {
      recipient = value.agentId === second.name ? second : first;
      return value;
    }),
    listProjectChatThreads: vi.fn(async () => history ? [{ id: 'one', title: 'Rad' }] : []),
    getProjectChatThread: vi.fn(async () => ({ id: 'one', turns: [{ role: 'user', text: 'Frage' },
      { role: 'assistant', text: 'Antwort', ...(history !== 'legacy' && { recipientKey: history === 'same' ? first.key : second.key }) }] })),
    saveProjectChatThread: vi.fn(async (_input: SaveProjectChatThreadInput) => ({ id: 'one' })),
    discussProject: vi.fn(async (_input: ProjectChatInput) => ({ answer: 'OK', sources: [], suggestion: null, index: { indexedAt: null } })),
    discussIdea: vi.fn(async (_input: unknown) => ({ reply: 'OK', suggestedTitle: 'Rad', suggestedBody: 'Test' })),
    postTeamProjectMessage: vi.fn(),
  };
  vi.stubGlobal('studio', api);
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  const render = (active = true) => act(async () => root.render(<UiLanguageContext.Provider value="de">
    <ProjectChat snapshot={snapshot} active={active} />
  </UiLanguageContext.Provider>));
  await render();
  const field = host.querySelector<HTMLTextAreaElement>('#project-chat-message')!;
  const button = (selector: string) => host.querySelector<HTMLButtonElement>(selector)!;
  const click = (selector: string) => act(async () => button(selector).click());
  const type = (text: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, text);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  return { api, host, field, click, button, type, render, change: () => { recipient = second; } };
}

it('keeps a private template when the backend refuses a stale profile, then needs consent and a separate send', async () => {
  const { api, host, field, button, click, change } = await setup();
  expect(api.workflowAgentSettings).toHaveBeenCalledWith('private');
  expect(host.querySelector('.project-chat-destination')?.textContent).toContain('Fritz · model-a · low');
  await click('.manager-prompts-toggle');
  await click('[data-question=board]');
  const text = field.value;
  expect(text).toContain('Welche Karten auf dem Board');
  change();
  api.discussProject.mockRejectedValueOnce(Error('Error invoking remote method: Error: ' + recipientChanged));
  await click('.chat-send');
  expect(api.discussProject).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ recipientKey: first.key }));
  expect(field.value).toBe(text);
  expect(host.querySelector('.project-chat-destination')?.textContent).toContain('Elise · model-b · high');
  expect(button('.chat-send').disabled).toBe(true);
  expect(button('.chat-discuss').disabled).toBe(true);
  await act(async () => { field.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter', ctrlKey: true })); });
  await click('.chat-discuss');
  await click('.project-chat-destination button');
  expect(api.discussProject).toHaveBeenCalledOnce();
  expect(api.discussIdea).not.toHaveBeenCalled();
  expect(field.value).toBe(text);
  await click('.chat-send');
  expect(api.discussProject).toHaveBeenLastCalledWith(expect.objectContaining({ recipientKey: second.key, turns: [{ role: 'user', text }] }));
  expect(api.saveProjectChatThread.mock.calls[0]![0].turns.at(-1)?.recipientKey).toBe(second.key);
  expect(api.postTeamProjectMessage).not.toHaveBeenCalled();
});

it('blocks both actions after a profile change on return, including an edited draft', async () => {
  const { api, button, click, type, render, change } = await setup();
  await type('Entwurf');
  await render(false);
  change();
  await render();
  await type('Entwurf ergänzt');
  expect(button('.chat-send').disabled).toBe(true);
  expect(button('.chat-discuss').disabled).toBe(true);
  await click('.project-chat-destination button');
  expect(api.discussIdea).not.toHaveBeenCalled();
  await click('.chat-discuss');
  expect(api.discussIdea).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    recipientKey: second.key, turns: [{ role: 'user', text: 'Entwurf ergänzt' }],
  }));
  expect(api.discussProject).not.toHaveBeenCalled();
});

it('re-reads the saved recipient after using the picker and keeps the existing private draft blocked', async () => {
  const { api, field, button, click, type } = await setup();
  await type('Nur für Fritz');
  await click('.project-agent-trigger');
  const select = document.querySelector<HTMLSelectElement>('.project-agent-picker select')!;
  await act(async () => {
    select.value = second.name;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await act(async () => document.querySelector<HTMLButtonElement>('.project-agent-picker .secondary-button')!.click());
  expect(api.saveWorkflowAgentSettings).toHaveBeenCalledWith({ agentId: second.name, model: null, effort: null });
  expect(api.workflowAgentSettings).toHaveBeenCalledTimes(2);
  expect(field.value).toBe('Nur für Fritz');
  expect(button('.chat-send').disabled).toBe(true);
  expect(button('.chat-discuss').disabled).toBe(true);
  expect(api.discussProject).not.toHaveBeenCalled();
  expect(api.discussIdea).not.toHaveBeenCalled();
  await type('');
  await type('Nur für Elise');
  expect(button('.chat-send').disabled).toBe(false);
  await click('.chat-send');
  expect(api.discussProject).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    recipientKey: second.key, turns: [{ role: 'user', text: 'Nur für Elise' }],
  }));
});

it.each(['legacy', 'same', 'different'] as const)('checks a restored %s history separately from a new draft', async history => {
  const { api, button, click, type } = await setup(history);
  await type('Neue Frage');
  expect(button('.chat-send').disabled).toBe(history !== 'same');
  if (history !== 'same') await click('.project-chat-destination button');
  expect(api.discussProject).not.toHaveBeenCalled();
  await click('.chat-send');
  expect(api.discussProject).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ recipientKey: first.key,
    turns: [{ role: 'user', text: 'Frage' }, { role: 'assistant', text: 'Antwort' }, { role: 'user', text: 'Neue Frage' }],
  }));
});
