// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { ProjectChat } from '../../src/renderer/components/ProjectChat';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import { recipientChanged, type ProjectChatInput, type SaveProjectChatThreadInput } from '../../src/shared/project-chat';
import type { ProjectSnapshot } from '../../src/shared/types';

const first = { key: 'a'.repeat(64), name: 'Fritz', kind: 'codex', model: 'model-a', effort: 'low' };
const second = { key: 'b'.repeat(64), name: 'Elise', kind: 'claude', model: 'model-b', effort: 'high' };

type ChatProps = Partial<Parameters<typeof ProjectChat>[0]>;
type Profile = typeof first;

async function setup(history?: 'legacy' | 'same' | 'different', start: { active?: boolean; props?: ChatProps; saved?: Profile | null; hold?: boolean } = {}) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let recipient: Profile | null = start.saved === undefined ? first : start.saved;
  // A held read stands for a busy main process. The chat is visible, its profile is not known yet.
  const held: Array<() => void> = [];
  const snapshot = { project: { id: 'local', name: 'Radverleih' }, columns: [], cards: [{ id: 'c1', title: 'Räder' }],
    sessions: [], workflows: [], notes: [], queue: { state: 'off' },
    agents: [first, second].map(({ name, model }) => ({ id: name, name, model, kind: 'codex', enabled: true, command: 'codex', args: [] })),
  } as unknown as ProjectSnapshot;
  const api = {
    workflowAgentSettings: vi.fn(async () => {
      if (start.hold) await new Promise<void>(resolve => held.push(resolve));
      return { agentId: recipient?.name ?? null, model: recipient?.model ?? null, effort: recipient?.effort ?? null, recipient };
    }),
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
  const render = (active = true, props: ChatProps = {}) => act(async () => root.render(<UiLanguageContext.Provider value="de">
    <ProjectChat snapshot={snapshot} active={active} {...props} />
  </UiLanguageContext.Provider>));
  await render(start.active, start.props);
  const field = host.querySelector<HTMLTextAreaElement>('#project-chat-message')!;
  const button = (selector: string) => host.querySelector<HTMLButtonElement>(selector)!;
  const click = (selector: string) => act(async () => button(selector).click());
  const type = (text: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, text);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const profileLoaded = () => act(async () => { for (const resolve of held.splice(0)) resolve(); });
  return { api, host, field, click, button, type, render, profileLoaded, change: () => { recipient = second; } };
}

it('keeps a private template when the backend refuses a stale profile, then needs consent and a separate send', async () => {
  const { api, host, field, button, click, change } = await setup();
  expect(api.workflowAgentSettings).toHaveBeenCalledWith('private');
  expect(host.querySelector('.project-chat-destination')?.textContent).toContain('Fritz · Codex · model-a · Low');
  await click('.manager-prompts-toggle');
  await click('[data-question=board]');
  const text = field.value;
  expect(text).toContain('Welche Karten auf dem Board');
  change();
  api.discussProject.mockRejectedValueOnce(Error('Error invoking remote method: Error: ' + recipientChanged));
  await click('.chat-send');
  expect(api.discussProject).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ recipientKey: first.key }));
  expect(field.value).toBe(text);
  expect(host.querySelector('.project-chat-destination')?.textContent).toContain('Elise · Claude Code · model-b · High');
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

const fromFeed = { followUp: 'Warum ist der Lauf gescheitert?', followRun: { cardId: 'c1', sessionId: 'run-1' }, onFollowUpUsed: () => undefined };

const enter = (field: HTMLElement, init: KeyboardEventInit = {}) => act(async () => {
  field.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter', ...init }));
});

it('sends a feed question opening the chat to the first profile shown without a false warning', async () => {
  const chat = await setup(undefined, { active: false, hold: true });
  const text = fromFeed.followUp;
  await chat.render(true, fromFeed);
  // Nothing can leave while the recipient is unknown.
  expect(chat.field.value).toBe(text);
  expect(chat.button('.chat-send').disabled).toBe(true);
  await enter(chat.field);
  expect(chat.api.discussProject).not.toHaveBeenCalled();
  expect(chat.host.querySelector('.project-chat-destination')).toBeNull();
  await chat.profileLoaded();
  expect(chat.host.querySelector('.project-chat-destination')?.textContent).toBe('Empfänger · Fritz · Codex · model-a · Low');
  expect(chat.field.value).toBe(text);
  expect(chat.api.discussProject).not.toHaveBeenCalled();
  await chat.click('.chat-send');
  expect(chat.api.discussProject).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    recipientKey: first.key, turns: [{ role: 'user', text }],
  }));
});

it('asks an example question with one click, but only once the recipient is known', async () => {
  const chat = await setup(undefined, { active: false, hold: true });
  await chat.render();
  const example = '.project-chat-prompts > button';
  expect(chat.button(example).disabled).toBe(true);
  await chat.profileLoaded();
  expect(chat.host.querySelector('.project-chat-destination')?.textContent).toBe('Empfänger · Fritz · Codex · model-a · Low');
  expect(chat.api.discussProject).not.toHaveBeenCalled();
  await chat.click(example);
  expect(chat.api.discussProject).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    recipientKey: first.key, turns: [{ role: 'user', text: 'Was ist als Nächstes dran?' }],
  }));
});

it('sends with Enter and starts a new line with Shift, but never while a character is still being composed', async () => {
  const { api, field, type } = await setup();
  await type('Was fehlt noch?');
  await enter(field, { shiftKey: true });
  await enter(field, { isComposing: true });
  expect(api.discussProject).not.toHaveBeenCalled();
  await enter(field);
  expect(api.discussProject).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ turns: [{ role: 'user', text: 'Was fehlt noch?' }] }));
});

it('answers without an earlier choice, names the agent first and saves exactly that one', async () => {
  const { api, host, field, button, type } = await setup(undefined, { saved: null });
  expect(host.querySelector('.project-chat-destination')?.textContent).toContain('Empfänger · Fritz · Codex · model-a');
  expect(field.disabled).toBe(false);
  expect(api.saveWorkflowAgentSettings).not.toHaveBeenCalled();
  await type('Was fehlt noch?');
  expect(button('.chat-send').disabled).toBe(false);
  await enter(field);
  expect(api.saveWorkflowAgentSettings).toHaveBeenCalledExactlyOnceWith({ agentId: first.name, model: null, effort: null });
  expect(api.discussProject).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ recipientKey: first.key }));
});

it('sends nothing when the offered agent cannot be saved, and keeps the question', async () => {
  const { api, field, type } = await setup(undefined, { saved: null });
  api.saveWorkflowAgentSettings.mockRejectedValueOnce(Error('Synthetic failure'));
  await type('Was fehlt noch?');
  await enter(field);
  expect(api.discussProject).not.toHaveBeenCalled();
  expect(field.value).toBe('Was fehlt noch?');
});

it('still asks when the profile changes after an early draft was shown with its recipient', async () => {
  const { api, host, field, button, click, render, profileLoaded, change } = await setup(undefined, { active: false, hold: true });
  await render(true, fromFeed);
  await profileLoaded();
  expect(button('.chat-send').disabled).toBe(false);
  await render(false, fromFeed);
  change();
  await render(true, fromFeed);
  expect(button('.chat-send').disabled).toBe(true);
  await profileLoaded();
  expect(host.querySelector('.project-chat-destination')?.textContent).toContain('Elise · Claude Code · model-b · High');
  expect(host.querySelector('.project-chat-destination [role=alert]')).not.toBeNull();
  expect(field.value).toBe(fromFeed.followUp);
  expect(button('.chat-send').disabled).toBe(true);
  await click('.project-chat-destination button');
  expect(api.discussProject).not.toHaveBeenCalled();
  await click('.chat-send');
  expect(api.discussProject).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ recipientKey: second.key }));
});

it('still asks before an early draft continues a conversation with another profile', async () => {
  const { api, host, button, render, profileLoaded } = await setup('different', { active: false, hold: true });
  await render(true, fromFeed);
  await profileLoaded();
  expect(host.querySelector('.project-chat-destination [role=alert]')).not.toBeNull();
  expect(button('.chat-send').disabled).toBe(true);
  expect(api.discussProject).not.toHaveBeenCalled();
});

it('takes the first deliberate agent choice as consent for the waiting question, but not a second one', async () => {
  const { api, host, field, button, click, type, render, change } = await setup(undefined, { saved: null });
  const text = 'Was fehlt noch?';
  await type(text);
  await click('.project-agent-trigger');
  const select = document.querySelector<HTMLSelectElement>('.project-agent-picker select')!;
  await act(async () => {
    select.value = first.name;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await act(async () => document.querySelector<HTMLButtonElement>('.project-agent-picker .secondary-button')!.click());
  expect(host.querySelector('.project-chat-destination')?.textContent).toBe('Empfänger · Fritz · Codex · model-a · Low');
  expect(field.value).toBe(text);
  expect(button('.chat-send').disabled).toBe(false);
  await render(false);
  change();
  await render();
  expect(host.querySelector('.project-chat-destination [role=alert]')).not.toBeNull();
  expect(button('.chat-send').disabled).toBe(true);
  expect(api.discussProject).not.toHaveBeenCalled();
});

it('names the profile as the origin of an inherited model and never calls a CLI default a chosen value', async () => {
  const inherited = await setup(undefined, { saved: { ...first, modelFrom: 'profile' } as Profile });
  expect(inherited.host.querySelector('.project-chat-destination')?.textContent)
    .toBe('Empfänger · Fritz · Codex · model-a (Profil) · Low');
  const open = await setup(undefined, { saved: { ...first, model: null, effort: null } as unknown as Profile });
  expect(open.host.querySelector('.project-chat-destination')?.textContent).toBe('Empfänger · Fritz · Codex · CLI-Standard');
});

it('keeps the composer available for the next question and focuses it if nothing else took focus', async () => {
  const chat = await setup();
  await act(async () => chat.field.focus());
  await chat.type('Was ist dran?');
  let done: ((value: unknown) => void) | undefined;
  chat.api.discussProject.mockImplementationOnce(() => new Promise(resolve => { done = resolve; }) as never);
  await act(async () => { chat.field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); });
  expect(chat.field.disabled).toBe(false);
  expect(chat.field.value).toBe('');
  expect(chat.host.querySelector('.project-chat-outgoing p')?.textContent).toBe('Was ist dran?');
  await act(async () => { const other = document.body.appendChild(document.createElement('button')); other.focus(); other.remove(); });
  expect(document.activeElement).toBe(document.body);
  await act(async () => { done!({ answer: 'Die Räder.', sources: [], suggestion: null, index: { indexedAt: null } }); });
  expect(chat.host.textContent).toContain('Die Räder.');
  expect(document.activeElement).toBe(chat.field);
});

it('echoes once before IPC resolves and never erases a follow-up during history saving', async () => {
  const { api, field, host, type, button } = await setup();
  const answer = Promise.withResolvers<Awaited<ReturnType<typeof api.discussProject>>>(), saved = Promise.withResolvers<{ id: string }>();
  api.discussProject.mockReturnValueOnce(answer.promise);
  api.saveProjectChatThread.mockReturnValueOnce(saved.promise);
  await type('Hallo!');
  await act(async () => { field.form!.requestSubmit(); field.form!.requestSubmit(); });
  expect(host.querySelectorAll('.project-chat-turn.user')).toHaveLength(1);
  expect(host.querySelector('.project-chat-outgoing [role=status]')?.textContent).toBe('Warte auf Antwort …');
  expect(host.textContent).not.toContain('Prüfe Quellen');
  expect(field.value).toBe('');
  await type('Hallo! Und jetzt?');
  await enter(field);
  expect(api.discussProject).toHaveBeenCalledOnce();
  await act(async () => answer.resolve({ answer: 'Guten Tag!', sources: [], suggestion: null, index: { indexedAt: null } }));
  expect(host.querySelectorAll('.project-chat-turn.user')).toHaveLength(1);
  expect(host.querySelector('.project-chat-outgoing')).toBeNull();
  expect(field.disabled).toBe(false);
  expect(button('.chat-send').disabled).toBe(true);
  await type('Ein weiterer Satz.');
  await act(async () => saved.resolve({ id: 'one' }));
  expect(field.value).toBe('Ein weiterer Satz.');
  expect(api.saveProjectChatThread.mock.calls[0]![0].turns.map(turn => turn.text)).toEqual(['Hallo!', 'Guten Tag!']);
  await enter(field);
  expect(api.discussProject.mock.calls[1]![0].turns.map(turn => turn.text)).toEqual(['Hallo!', 'Guten Tag!', 'Ein weiterer Satz.']);
});

it('retries the failed run question alone and keeps an unrelated follow-up out of it', async () => {
  const { api, field, host, type, click } = await setup(undefined, { props: fromFeed });
  const answer = Promise.withResolvers<never>();
  api.discussProject.mockReturnValueOnce(answer.promise);
  await enter(field);
  await type('Meine nächste Nachricht');
  await act(async () => answer.reject(Error('offline')));
  expect(host.querySelector('.project-chat-outgoing [role=alert]')?.textContent).toContain('offline');
  expect(api.saveProjectChatThread).not.toHaveBeenCalled();
  await click('.project-chat-outgoing button');
  expect(api.discussProject.mock.calls[1]![0]).toEqual(api.discussProject.mock.calls[0]![0]);
  expect(api.saveProjectChatThread).toHaveBeenCalledOnce();
  expect(field.value).toBe('Meine nächste Nachricht');
  await enter(field);
  expect(api.discussProject.mock.calls[2]![0]).not.toHaveProperty('run');
});

it('does not retry a failed question with another recipient, even when the next draft is approved', async () => {
  const { api, field, type, change, button, click } = await setup();
  const answer = Promise.withResolvers<never>();
  api.discussProject.mockReturnValueOnce(answer.promise);
  await type('For Fritz only');
  await enter(field);
  await type('Second draft');
  change();
  await act(async () => answer.reject(Error(recipientChanged)));
  expect(field.value).toBe('Second draft');
  expect(button('.chat-send').disabled).toBe(true);
  await click('.project-chat-destination button');
  expect(button('.project-chat-outgoing button').disabled).toBe(true);
  await click('.project-chat-outgoing button');
  expect(api.discussProject).toHaveBeenCalledOnce();
  await enter(field);
  expect(api.discussProject.mock.calls[1]![0]).toMatchObject({ recipientKey: second.key, turns: [{ role: 'user', text: 'Second draft' }] });
});

it('keeps a failed idea discussion on its own route and never consumes the new project message', async () => {
  const { api, field, type, click } = await setup();
  const answer = Promise.withResolvers<never>();
  api.discussIdea.mockReturnValueOnce(answer.promise);
  await type('Meine Idee');
  await click('.chat-discuss');
  await type('Neue Frage');
  await enter(field);
  await act(async () => answer.reject(Error('offline')));
  await click('.project-chat-outgoing button');
  expect(api.discussIdea.mock.calls[1]![0]).toEqual(api.discussIdea.mock.calls[0]![0]);
  expect(api.discussProject).not.toHaveBeenCalled();
  expect(field.value).toBe('Neue Frage');
});
