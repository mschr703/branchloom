// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { TeamProjectDiscussion, type ManagerDraft } from '../../src/renderer/components/TeamProjectDiscussion';
import type { ManagerQuestionPost, MessageText, TeamProjectMessage } from '../../src/shared/team-project-discussion';

const secret = 'Der Steg braucht sechs Bohlen.';
const prepared = 'Vorschlag aus der Rücksprache mit dem Manager\n' + secret;
const notice = 'Diese Nachricht wurde mit Kartenbeschreibungen erstellt.';
const base = { projectId: 'p', topicCardId: null, createdAt: '2026-03-01T10:00:00.000Z' };
const question: TeamProjectMessage = { ...base, id: 'question', mutationId: 'asked', authorId: 'author', authorName: 'Jo',
  body: '@Manager Wie viele Bohlen braucht der Steg?', managerAnswerId: null };
const remark: TeamProjectMessage = { ...base, id: 'remark', mutationId: 'said', authorId: 'author', authorName: 'Jo', body: 'Der Steg wackelt.' };
const answered: TeamProjectMessage = { ...base, id: 'answer', mutationId: 'answered', authorId: 'colleague', authorName: 'Kim', body: notice, usesDescriptions: true };

async function open(options: { messages?: TeamProjectMessage[]; protects?: boolean; questions?: boolean; authorMayRead?: boolean; owner?: boolean } = {}) {
  const { protects = true, questions = true, owner = true } = options;
  const state = { messages: options.messages ?? [question, remark], answer: null as TeamProjectMessage | null };
  const posted = (input: { mutationId: string } & MessageText): TeamProjectMessage => ({ ...base, id: 'mine', mutationId: input.mutationId,
    authorId: 'me', authorName: 'Sam', body: input.protectedBody === undefined ? input.body : notice,
    ...(input.protectedBody !== undefined && { usesDescriptions: true as const, protectedBody: input.protectedBody }) });
  const api = {
    teamDiscussionPage: vi.fn(async () => ({ messages: state.messages, supportsManagerQuestions: questions, topicCardIds: [],
      ...(protects && { supportsProtectedMessages: true as const }) })),
    listTeamTopicMutes: async () => [], pendingTeamProjectMessages: vi.fn(async () => []), listTeamManagerReplies: async () => [],
    teamManagerSettings: async () => ({ workspaceId: 'ws', repliesSupported: false }),
    listTeamManagerQuestions: vi.fn(async (input: { source?: string }) => ({ workspaceId: 'ws', projectId: 'p', expectedMemberId: 'me', full: false, hasMore: false,
      items: input.source ? [{ source: { ...question, managerAnswerId: state.answer?.id ?? null }, sourceDigest: 'proof', topicTitle: null, answer: state.answer,
        ...(options.authorMayRead !== undefined && { authorMayRead: options.authorMayRead }) }] : [] })),
    answerTeamManagerQuestion: vi.fn(async (input: ManagerQuestionPost) => {
      state.answer = { ...posted(input), managerQuestionId: 'question' };
      return { message: state.answer, repeated: false };
    }),
    postTeamProjectMessage: vi.fn(async (input: { mutationId: string } & MessageText) => ({ message: posted(input), repeated: false })),
  };
  vi.stubGlobal('studio', api);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const confirm = vi.fn(() => true), onDraftHandled = vi.fn(), onDiscussMessage = vi.fn(), onQuestionWork = vi.fn();
  vi.stubGlobal('confirm', confirm);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  const render = (managerDraft: ManagerDraft | null = null, canUseDescriptions = owner) => act(async () => root.render(<TeamProjectDiscussion workspaceId="ws" projectId="p"
    memberId="me" active canPost canPropose canUseDescriptions={canUseDescriptions} canPlanProject canAskManager={owner} localOwner={false} managerDraft={managerDraft} onDraftHandled={onDraftHandled}
    onDiscussMessage={onDiscussMessage} onQuestionWork={onQuestionWork} />));
  /** The person has read the answer in the private view and takes it over. */
  const take = async (source: TeamProjectMessage, usesDescriptions = true) => {
    await render({ source, memberId: 'me', workspaceId: 'ws', answer: secret, sender: { agentId: 'a', revision: 1, current: () => true,
      ...(usesDescriptions && { usesDescriptions: true as const }) } });
    await render();
  };
  await render();
  const find = (name: string) => [...host.querySelectorAll('button')].find(item => item.textContent?.trim() === name);
  const row = (id: string) => host.querySelector<HTMLElement>('[id="team-message-' + id + '"]')!;
  return { host, api, state, confirm, onDraftHandled, onDiscussMessage, onQuestionWork, take, find, row, render,
    click: (name: string) => act(async () => find(name)!.click()),
    composer: () => host.querySelector<HTMLTextAreaElement>('[id="team-discussion-body"]'),
    editor: () => host.querySelector<HTMLTextAreaElement>('.manager-question-answer textarea'),
    type: (input: HTMLTextAreaElement, value: string) => act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }) };
}

it('shows the text to a member who may read it and only the reason to everyone else', async () => {
  const f = await open({ messages: [{ ...answered, protectedBody: secret }, remark] });
  expect(f.row('answer').textContent).toContain(secret);
  expect(f.row('answer').textContent).toContain('Sichtbar nur für Mitglieder, die Agenten starten dürfen');
  expect(f.row('answer').textContent).not.toContain(notice);
  const other = await open({ messages: [answered, remark] });
  expect(other.row('answer').textContent).toContain('Du kannst sie lesen, wenn du in diesem Projekt Agenten starten darfst.');
  expect(other.row('answer').textContent).not.toMatch(/Bohlen|Sichtbar nur/);
});

it('offers no way that would copy a protected text into something everyone reads', async () => {
  const f = await open({ messages: [{ ...answered, protectedBody: secret }, remark] });
  expect(f.row('remark').querySelectorAll('.team-message-actions button').length).toBeGreaterThan(1);
  expect(f.row('answer').querySelector('.team-message-actions')).toBeNull();
});

it('takes a protected answer into its own editor, says who can read it and sends it only when the person does', async () => {
  const f = await open();
  await f.take(remark);
  expect(f.onDraftHandled).toHaveBeenCalledExactlyOnceWith('ready');
  expect(f.editor()!.value).toBe(prepared);
  expect(f.composer()).toBeNull();
  expect(f.host.querySelector('.manager-question-answer')!.textContent).toContain('Der Steg wackelt.');
  expect(f.host.textContent).toContain('Den Text sehen im Team nur Mitglieder, die Agenten starten dürfen. Alle anderen sehen nur, dass es eine Antwort gibt.');
  expect(f.onQuestionWork).toHaveBeenLastCalledWith(true);
  expect(f.api.postTeamProjectMessage).not.toHaveBeenCalled();
  await f.type(f.editor()!, ' Sechs Bohlen. ');
  const reads = f.api.teamDiscussionPage.mock.calls.length;
  await f.click('Geschützt senden');
  expect(f.api.teamDiscussionPage.mock.calls.length).toBeGreaterThan(reads);
  expect(f.api.postTeamProjectMessage).toHaveBeenCalledExactlyOnceWith({ workspaceId: 'ws', projectId: 'p', expectedMemberId: 'me', topicCardId: null,
    mutationId: expect.any(String), protectedBody: 'Sechs Bohlen.' });
  expect(f.editor()).toBeNull();
  expect(f.composer()!.value).toBe('');
  expect(f.host.textContent).toContain('Nachricht gesendet.');
  expect(f.onQuestionWork).toHaveBeenLastCalledWith(false);
});

it('sends the same message again after an unclear end, so that it can appear only once', async () => {
  const f = await open();
  await f.take(remark);
  f.api.postTeamProjectMessage.mockRejectedValueOnce(new Error('Coordinator request timed out.'));
  await f.click('Geschützt senden');
  expect(f.host.querySelector('.manager-question-answer [role=alert]')!.textContent)
    .toBe('Es ist nicht sicher, ob die Antwort angekommen ist. Sende sie noch einmal, sie erscheint nur einmal.');
  // Another text under the same number would be refused, under a new one it could stand there twice.
  expect(f.editor()!.disabled).toBe(true);
  await f.click('Geschützt senden');
  const [first, second] = f.api.postTeamProjectMessage.mock.calls.map(([input]) => input);
  expect(second).toEqual(first);
  expect(f.editor()).toBeNull();
});

it('closes a protected draft when the right to it is gone and says why', async () => {
  for (const source of [remark, question]) {
    const f = await open();
    await f.take(source);
    const denied = new Error('Team action is not permitted for this project.');
    f.api.postTeamProjectMessage.mockRejectedValueOnce(denied);
    f.api.answerTeamManagerQuestion.mockRejectedValueOnce(denied);
    await f.click('Geschützt senden');
    expect(f.editor()).toBeNull();
    expect(f.composer()!.value).toBe('');
    expect(f.host.textContent).toContain('Deine Rechte in diesem Projekt haben sich geändert. Der geschützte Entwurf wurde geschlossen.');
    expect(f.row('remark').textContent).toContain('Der Steg wackelt.');
  }
});

it('refuses a receipt that names another text or an open one', async () => {
  const f = await open();
  await f.take(remark);
  const right = { ...remark, authorId: 'me', body: notice, usesDescriptions: true as const, protectedBody: prepared };
  for (const wrong of [{ body: prepared, usesDescriptions: undefined, protectedBody: undefined }, { protectedBody: secret }, { protectedBody: undefined },
    { authorId: 'colleague' }, { projectId: 'other' }, { topicCardId: 'card' }, { mutationId: 'other' }]) {
    f.api.postTeamProjectMessage.mockImplementationOnce(async input => ({ repeated: false, message: { ...right, mutationId: input.mutationId, ...wrong } }));
    await f.click('Geschützt senden');
    expect(f.host.querySelector('.manager-question-answer [role=alert]')).not.toBeNull();
    expect(f.editor()!.value).toBe(prepared);
  }
});

it.each([remark, question])('closes a protected reply to $id on revocation and rejects a late transfer', async source => {
  const f = await open();
  await f.take(source);
  expect(f.editor()!.value).toBe(prepared);
  await f.render(null, false);
  expect(f.editor()).toBeNull();
  expect(f.composer()!.value).toBe('');
  expect(f.onQuestionWork).toHaveBeenLastCalledWith(false);
  await f.render({ source, memberId: 'me', workspaceId: 'ws', answer: secret,
    sender: { agentId: 'a', revision: 1, current: () => true, usesDescriptions: true } }, false);
  expect(f.onDraftHandled).toHaveBeenLastCalledWith('denied');
  await f.render(null, false);
  expect(f.editor()).toBeNull();
  expect(f.composer()!.value).toBe('');
  expect(f.api.answerTeamManagerQuestion).not.toHaveBeenCalled();
  expect(f.api.postTeamProjectMessage).not.toHaveBeenCalled();
});

it('asks before a protected draft is thrown away and never leaves it in the open composer', async () => {
  const f = await open();
  await f.take(remark);
  f.confirm.mockReturnValueOnce(false);
  await f.click('Zurück zum Gespräch');
  expect(f.confirm).toHaveBeenCalledExactlyOnceWith('Der geschützte Entwurf geht verloren. Trotzdem verlassen?');
  expect(f.editor()!.value).toBe(prepared);
  await f.click('Zurück zum Gespräch');
  expect(f.editor()).toBeNull();
  expect(f.composer()!.value).toBe('');
  expect(f.api.postTeamProjectMessage).not.toHaveBeenCalled();
});

it('answers a linked question protected and names the person who will not be able to read it', async () => {
  const f = await open({ authorMayRead: false });
  await f.take(question);
  expect(f.editor()!.value).toBe(prepared);
  expect(f.host.textContent).toContain('Jo darf in diesem Projekt keine Agenten starten und kann den Text nicht lesen. Ohne Kartenbeschreibungen kann der Manager für alle antworten.');
  expect(f.host.textContent).not.toContain('Deine Antwort ist nach dem Senden für das Team sichtbar.');
  await f.click('Geschützt senden');
  const input = f.api.answerTeamManagerQuestion.mock.calls[0]![0];
  expect(input).toMatchObject({ sourceMessageId: 'question', sourceDigest: 'proof', protectedBody: prepared });
  expect(input).not.toHaveProperty('body');
  expect(f.api.postTeamProjectMessage).not.toHaveBeenCalled();
  expect(f.host.querySelector('.manager-question-answer')!.textContent).toContain('Antwort bestätigt');
  expect(f.host.querySelector('.manager-question-answer')!.textContent).toContain(secret);
});

it('stays silent about the reader when the person asking may read the text or the server does not say', async () => {
  for (const authorMayRead of [true, undefined]) {
    const f = await open({ authorMayRead });
    await f.take(question);
    expect(f.host.textContent).toContain('Den Text sehen im Team nur Mitglieder');
    expect(f.host.textContent).not.toContain('kann den Text nicht lesen');
  }
});

it('keeps the usual public way for an answer without descriptions', async () => {
  const f = await open({ authorMayRead: false });
  await f.take(question, false);
  expect(f.host.textContent).toContain('Deine Antwort ist nach dem Senden für das Team sichtbar.');
  expect(f.host.textContent).not.toContain('kann den Text nicht lesen');
  await f.click('Antwort im Team senden');
  expect(f.api.answerTeamManagerQuestion.mock.calls[0]![0]).toMatchObject({ body: prepared });
  const g = await open();
  await g.take(remark, false);
  expect(g.composer()!.value).toBe(prepared);
});

it('tells the private view whether this server protects a text, and hands nothing over when it does not', async () => {
  for (const protects of [true, false]) {
    const f = await open({ protects });
    await act(async () => [...f.row('remark').querySelectorAll('button')].find(item => item.textContent === 'Privat mit Manager besprechen')!.click());
    expect(f.onDiscussMessage).toHaveBeenCalledExactlyOnceWith(remark, protects);
  }
  const without = await open({ questions: false });
  await without.take(remark);
  expect(without.host.textContent).toContain('Es wurde nichts eingefügt.');
  const f = await open({ protects: false });
  await f.take(remark);
  expect(f.onDraftHandled).toHaveBeenCalledExactlyOnceWith('retry');
  expect(f.editor()).toBeNull();
  expect(f.composer()!.value).toBe('');
});
