// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { IdeasView } from '../../src/renderer/components/IdeasView';
import { SharedIdeasView } from '../../src/renderer/components/SharedIdeasView';
import type { Idea } from '../../src/shared/ideas';
import type { ProjectSnapshot } from '../../src/shared/types';

type Mode = 'free' | 'team' | 'note' | 'checked';
const agent = { id: 'one', name: 'Codex', kind: 'codex', command: 'codex-test', args: [], enabled: true };
const ask = vi.fn(), save = vi.fn(), confirm = vi.fn();
let root: Root, host: HTMLElement, canLeave: () => boolean, note: Idea, member: string, project: string;
let pending: PromiseWithResolvers<object>;
const registerLeaveGuard = (guard: () => boolean) => { canLeave = guard; return () => undefined; };
const at = <T extends HTMLElement>(selector: string) => host.querySelector<T>(selector);
const click = (selector: string) => act(async () => at(selector)!.click());
const type = (text: string) => act(async () => {
  const field = at<HTMLTextAreaElement>('.ideas-ask textarea')!;
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, text);
  field.dispatchEvent(new Event('input', { bubbles: true }));
});
const send = () => click('.ideas-ask button[type=submit]');
const away = () => act(async () => root.render(null));
const show = (mode: Mode, id = project, openIdeaId?: string) => act(async () => {
  const snapshot = { project: { id }, columns: [], cards: [], agents: [agent], sessions: [], workflows: [], notes: [],
    queue: { state: 'off' } } as unknown as ProjectSnapshot;
  root.render(mode === 'team'
    ? <SharedIdeasView workspaceId="workspace" projectId={id} expectedMemberId={member} registerLeaveGuard={registerLeaveGuard} />
    : <IdeasView snapshot={snapshot} openIdeaId={openIdeaId} registerLeaveGuard={registerLeaveGuard}
      mutate={async action => action()} onOpenCard={() => undefined} />);
});

const question = 'What should we plant?';
const reply = 'Plant these together.';
const feature = { title: 'Herb bed', body: 'Plant basil with tomatoes.' };
async function start(mode: Mode) {
  await show(mode);
  if (mode === 'note') await click('.ideas-note-open');
  if (mode === 'checked') await click('.ideas-note input[type=checkbox]');
  await type(question);
  await send();
  expect(ask).toHaveBeenCalledOnce();
  expect(at('.idea-outgoing')?.textContent).toContain(question);
}
const answer = (mode: Mode) => act(async () => {
  if (mode === 'note') {
    note = { ...note, turns: [{ role: 'user', text: question }, { role: 'assistant', text: reply }] };
    pending.resolve({ reply, turns: note.turns, suggestedTitle: feature.title, suggestedBody: feature.body, suggestedCategory: null });
  } else pending.resolve({ reply, features: [feature] });
});

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  project = crypto.randomUUID(); member = 'first';
  note = { id: 'note', projectId: project, title: 'Garden', body: 'A new garden', category: 'idea',
    turns: [], cardId: null, acceptedPlanNodeId: null, mergedIntoIdeaId: null,
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' };
  pending = Promise.withResolvers<object>();
  ask.mockReset().mockReturnValueOnce(pending.promise);
  confirm.mockReset().mockReturnValue(false);
  save.mockReset();
  vi.stubGlobal('confirm', confirm);
  vi.stubGlobal('studio', {
    agents: async () => [agent],
    ideas: async (id: string) => id === project ? [note] : [],
    teamWorkspace: async () => ({ member: { workspaceId: 'workspace', id: member }, projects: [{ id: project, canEditDraft: true }] }),
    conversationAgent: async () => ({ settings: { agentId: agent.id }, workflowId: agent.id, overrideId: null }),
    workflowAgentSettings: async () => ({ agentId: agent.id, model: null, effort: null }),
    brainstormIdeas: ask, discussIdea: ask, saveIdea: save, shareBrainstormFeature: save,
  });
  host = document.body.appendChild(document.createElement('main')); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

const modes = ['free', 'team', 'note', 'checked'] as const;
it.each(modes)('lets a sent %s question keep running without blocking navigation', async mode => {
  await start(mode);
  expect(canLeave()).toBe(true);
  expect(confirm).not.toHaveBeenCalled();
  await away(); await show(mode);
  expect(at('.idea-outgoing')?.textContent).toContain(question);
  expect(at<HTMLButtonElement>('.ideas-ask button[type=submit]')!.disabled).toBe(true);
  await type('A second question');
  expect(canLeave()).toBe(false);
  expect(confirm).toHaveBeenCalledOnce();
  await send();
  expect(ask).toHaveBeenCalledOnce();
  await answer(mode);
  expect(at<HTMLTextAreaElement>('.ideas-ask textarea')!.value).toBe('A second question');
  expect(at('.idea-outgoing')).toBeNull();
  expect(host.textContent).toContain(reply);
  expect(save).not.toHaveBeenCalled();
});

it.each(modes)('returns to the right %s answer and suggestion after leaving the room', async mode => {
  await start(mode); await away();
  if (mode === 'team') { member = 'other'; await show(mode); }
  else await show(mode, 'another-project');
  await type('Only here');
  await answer(mode);
  expect(host.textContent).not.toContain(question);
  expect(host.textContent).not.toContain(reply);
  expect(at<HTMLTextAreaElement>('.ideas-ask textarea')!.value).toBe('Only here');
  await away(); member = 'first'; await show(mode);
  expect(host.textContent).toContain(reply);
  expect(host.textContent).toContain(feature.title);
  expect(host.textContent?.split(question)).toHaveLength(2);
  expect(at('.idea-outgoing')).toBeNull();
  expect(canLeave()).toBe(true);
  expect(ask).toHaveBeenCalledOnce();
  expect(save).not.toHaveBeenCalled();
});

it.each(modes)('can recover a %s question that failed in the background without resending it on return', async mode => {
  await start(mode); await away();
  await act(async () => pending.reject(Error('offline')));
  await show(mode);
  expect(at('.idea-outgoing')?.textContent).toContain(question);
  expect(at('.idea-outgoing [role=alert]')).not.toBeNull();
  expect(ask).toHaveBeenCalledOnce();
  ask.mockResolvedValueOnce({ reply, features: [] });
  await click('.idea-outgoing [role=alert] button');
  expect(ask).toHaveBeenCalledTimes(2);
  expect(ask.mock.calls[1]).toEqual(ask.mock.calls[0]);
  expect(at('.idea-outgoing')).toBeNull();
  expect(host.textContent).toContain(reply);
});

it('shows the latest reply without taking focus and links directly to the suggestions in that round', async () => {
  const offset = vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('brainstorm-answer') ? 180 : this.classList.contains('brainstorm-feature') ? 590 : 0;
  });
  try {
    await start('free');
    await away(); await show('free');
    const input = at<HTMLTextAreaElement>('.ideas-ask textarea')!;
    input.focus(); await type('Another question');
    await answer('free');
    const log = at('.brainstorm-log')!;
    expect(document.activeElement).toBe(input);
    expect(log.scrollTop).toBe(180);
    expect(at('.brainstorm-jump')?.textContent).toContain('(1)');
    await click('.brainstorm-jump');
    expect(log.scrollTop).toBe(590);
    expect(document.activeElement).toBe(at('.brainstorm-feature'));
    expect(input.value).toBe('Another question');
    expect(save).not.toHaveBeenCalled();
    expect(ask).toHaveBeenCalledOnce();
  } finally { offset.mockRestore(); }
});

it('reopens the optional chat on a pending reply without asking the team manager to plan', async () => {
  const plan = vi.fn();
  Object.assign(window.studio, { starterCards: plan, projectPlanning: plan, taskTransfer: plan });
  await show('free');
  expect(at('.ideas-ask textarea')).toBeNull();
  await click('.brainstorm-toggle');
  await type(question); await send();
  await away(); await show('free');
  expect(at('.brainstorm-toggle')?.getAttribute('aria-expanded')).toBe('true');
  expect(at('.brainstorm-compose')?.hidden).toBe(false);
  expect(at<HTMLButtonElement>('.idea-plan-entry button')?.disabled).toBe(true);
  await answer('free');
  expect(at<HTMLButtonElement>('.idea-plan-entry button')?.disabled).toBe(false);
  expect(at<HTMLInputElement>('.idea-plan-entry input')?.checked).toBe(false);
  expect(plan).not.toHaveBeenCalled();
});

it('finishes storing the first choice before letting a sent question continue elsewhere', async () => {
  const choice = Promise.withResolvers<object>();
  const saveConversationAgent = vi.fn(() => choice.promise);
  Object.assign(window.studio, { saveConversationAgent,
    conversationAgent: async () => ({ settings: { agentId: null }, workflowId: null, overrideId: null }) });
  await show('free'); await type(question); await send();
  expect(saveConversationAgent).toHaveBeenCalledOnce();
  expect(canLeave()).toBe(false);
  expect(ask).not.toHaveBeenCalled();
  await act(async () => choice.resolve({ settings: { agentId: agent.id }, overrideId: agent.id }));
  expect(ask).toHaveBeenCalledOnce();
  expect(canLeave()).toBe(true);
  await away(); await answer('free'); await show('free');
  expect(host.textContent).toContain(reply);
});

it('keeps an explicit write protected after the conversation has returned', async () => {
  const writing = Promise.withResolvers<Idea>();
  save.mockReturnValueOnce(writing.promise);
  await start('free'); await away(); await answer('free'); await show('free');
  await click('.brainstorm-feature button');
  await click('.brainstorm-feature button.secondary-button');
  expect(save).toHaveBeenCalledOnce();
  expect(canLeave()).toBe(false);
  await act(async () => writing.resolve({ ...note, ...feature }));
  expect(canLeave()).toBe(true);
});

it('does not apply a suggestion to a changed note with the same id', async () => {
  await start('note'); await away();
  await answer('note');
  note = { ...note, turns: [], body: 'A new design', updatedAt: '2026-01-03T00:00:00.000Z' };
  await show('note');
  expect(at('.ideas-open-close')).toBeNull();
  await click('.ideas-note-open');
  expect(host.textContent).not.toContain(feature.title);
  expect(host.textContent).not.toContain(reply);
  expect(at<HTMLTextAreaElement>('.ideas-note-field textarea')?.value).toBe(note.body);
});

it('keeps another explicit note ahead of the one with a pending answer', async () => {
  const other = { ...note, id: 'later', title: 'Roses', body: 'A separate flower bed' };
  Object.assign(window.studio, { ideas: async () => [note, other] });
  await start('note'); await away();
  await show('note', project, other.id);
  expect(at<HTMLTextAreaElement>('.ideas-note-field textarea')?.value).toBe(other.body);
  await answer('note');
  expect(host.textContent).not.toContain(reply);
  expect(host.textContent).not.toContain(feature.title);
  await click('[data-idea="note"] .ideas-note-open');
  expect(host.textContent).toContain(reply);
  expect(host.textContent).toContain(feature.title);
});

it('keeps a failed note available but respects closing the note before leaving', async () => {
  await start('note'); await away();
  await act(async () => pending.reject(Error('offline')));
  await show('note');
  expect(at('.idea-outgoing [role=alert]')).not.toBeNull();
  await click('.ideas-open-close');
  await away(); await show('note');
  expect(at('.ideas-open-close')).toBeNull();
  expect(at('.idea-outgoing')).toBeNull();
  await click('.ideas-note-open');
  expect(at('.idea-outgoing [role=alert]')).not.toBeNull();
  expect(ask).toHaveBeenCalledOnce();
});

it('can deliberately retry with a changed recipient only after confirming the change', async () => {
  await start('free'); await away();
  await act(async () => pending.reject(Error('offline')));
  Object.assign(window.studio, {
    conversationAgent: async () => ({ settings: { agentId: agent.id, model: 'alternative' }, overrideId: agent.id }),
  });
  await show('free');
  const retry = () => at<HTMLButtonElement>('.idea-outgoing [role=alert] button')!;
  expect(retry().disabled).toBe(true);
  await click('.brainstorm-compose > [role=alert] button');
  expect(retry().disabled).toBe(false);
  expect(ask).toHaveBeenCalledOnce();
  ask.mockResolvedValueOnce({ reply, features: [] });
  await act(async () => retry().click());
  expect(ask).toHaveBeenCalledTimes(2);
  expect(ask.mock.calls[1]?.[0].turns.at(-1)?.text).toBe(question);
  expect(host.textContent).toContain(reply);
});

it('requires confirmation before sharing a background answer with a different recipient', async () => {
  await start('free'); await away(); await answer('free');
  Object.assign(window.studio, {
    conversationAgent: async () => ({ settings: { agentId: agent.id, model: 'alternative' }, overrideId: agent.id }),
  });
  await show('free'); await type('Follow up');
  expect(at<HTMLButtonElement>('.ideas-ask button[type=submit]')?.disabled).toBe(true);
  expect(ask).toHaveBeenCalledOnce();
  await click('.brainstorm-compose [role=alert] button');
  expect(at<HTMLButtonElement>('.ideas-ask button[type=submit]')?.disabled).toBe(false);
  expect(ask).toHaveBeenCalledOnce();
});

it('requires explicit consent when 24 note answers have displaced the recipient of a surviving chat', async () => {
  const firstProfile = window.studio.conversationAgent;
  await start('free'); await away();
  await act(async () => pending.resolve({ reply, features: [] }));

  // Note replies count towards the question history, but leave the free chat intact.
  const discuss = vi.fn().mockResolvedValue({
    reply: 'Note reply', suggestedTitle: '', suggestedBody: '', suggestedCategory: null,
    turns: [{ role: 'user', text: 'Note only' }, { role: 'assistant', text: 'Note reply' }],
  });
  Object.assign(window.studio, { discussIdea: discuss });
  for (let i = 0; i < 24; i++) {
    note = { ...note, id: 'other-note-' + i };
    await show('note', project, note.id); await type('Note only'); await send();
    expect(discuss).toHaveBeenLastCalledWith(expect.objectContaining({ ideaId: note.id }));
    expect(host.textContent).toContain('Note reply');
    await away();
  }
  expect(discuss).toHaveBeenCalledTimes(24);

  Object.assign(window.studio, {
    conversationAgent: async () => ({ settings: { agentId: agent.id, model: 'alternative' }, overrideId: agent.id }),
  });
  const button = () => at<HTMLButtonElement>('.ideas-ask button[type=submit]')!;
  await show('free');
  expect(host.textContent).toContain(reply);
  await type('Follow up');
  expect(button().disabled).toBe(true);
  // Keyboard submission must obey the same guard as the button.
  await act(async () => at<HTMLFormElement>('form.ideas-ask')!.requestSubmit());
  expect(ask).toHaveBeenCalledOnce();
  await click('.brainstorm-compose > [role=alert] button');
  expect(button().disabled).toBe(false);
  expect(ask).toHaveBeenCalledOnce();
  ask.mockResolvedValueOnce({ reply: 'Follow-up reply', features: [] });
  await send();
  expect(ask).toHaveBeenCalledTimes(2);
  expect(ask.mock.calls[1]?.[0]).toStrictEqual({ projectId: project, includeProject: false, turns: [
    { role: 'user', text: question }, { role: 'assistant', text: reply }, { role: 'user', text: 'Follow up' },
  ] });

  await away(); await show('free');
  expect(host.textContent).toContain('Follow-up reply');
  expect(at('.brainstorm-compose > [role=alert] button')).toBeNull();
  await away(); Object.assign(window.studio, { conversationAgent: firstProfile });
  await show('free'); await type('Back to the first profile');
  expect(button().disabled).toBe(true);
  expect(at('.brainstorm-compose > [role=alert] button')).not.toBeNull();
  expect(ask).toHaveBeenCalledTimes(2);
});

it('keeps an untaken suggestion after the person saves a change of their own', async () => {
  await start('note'); await answer('note');
  expect(host.textContent).toContain(feature.title);
  save.mockImplementationOnce(async (input: Partial<Idea>) => note = { ...note, ...input, updatedAt: '2026-01-02T00:00:00.000Z' });
  await act(async () => {
    const field = at<HTMLTextAreaElement>('.ideas-note-field textarea')!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, 'A new garden with a pond');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await click('.ideas-editor-foot button[type=submit]');
  expect(save).toHaveBeenCalledOnce();
  expect(at<HTMLTextAreaElement>('.ideas-note-field textarea')!.value).toBe('A new garden with a pond');
  expect(host.textContent).toContain(reply);
  await type('One more thing');
  expect(at<HTMLButtonElement>('.ideas-ask button[type=submit]')?.disabled).toBe(false);
  expect(host.textContent).toContain(feature.title);
});

it('keeps a failed note question separate from the next text after a local save', async () => {
  await start('note');
  await type('A different question');
  await act(async () => pending.reject(Error('offline')));
  expect(at('.idea-outgoing [role=alert]')).not.toBeNull();
  save.mockImplementationOnce(async (input: Partial<Idea>) => note = { ...note, ...input, updatedAt: '2026-01-03T00:00:00.000Z' });
  await act(async () => {
    const field = at<HTMLTextAreaElement>('.ideas-note-field textarea')!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, 'My new text');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await click('.ideas-editor-foot button[type=submit]');
  expect(save).toHaveBeenCalledOnce();
  expect(at('.idea-outgoing [role=alert]')).not.toBeNull();
  expect(at<HTMLTextAreaElement>('.ideas-ask textarea')!.value).toBe('A different question');
  expect(ask).toHaveBeenCalledOnce();
});
