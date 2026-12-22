// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { it, expect, vi, onTestFinished } from 'vitest';
import { TeamProjectDiscussion } from '../../src/renderer/components/TeamProjectDiscussion';
import type { TeamProjectMessage, ManagerQuestionQuery, ManagerQuestionPost } from '../../src/shared/team-project-discussion';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { LanguagePreference } from '../../src/renderer/language';

async function setup(language: LanguagePreference = 'de', supported = true) {
  const scope = { workspaceId: 'ws', projectId: 'p', expectedMemberId: 'owner' };
  const question: TeamProjectMessage = { id: 'public-question', projectId: 'p', topicCardId: 'hud', mutationId: 'created',
    authorId: 'author', authorName: 'Jo', createdAt: '2026-03-01T10:00:00.000Z', body: '@Manager Wie prüfen wir das HUD?', managerAnswerId: null };
  const message: TeamProjectMessage = { ...question, id: 'answer-id', authorId: 'owner', authorName: 'Sam',
    body: 'Bitte mobil prüfen.', managerAnswerId: undefined, managerQuestionId: question.id, mutationId: 'answered' };
  const current = { question, answer: null as TeamProjectMessage | null, muted: false, removed: false, available: true, digest: 'proof' };
  const page = (source?: string) => ({ ...scope, full: false, hasMore: false, items:
    current.removed || current.muted || (!source && current.answer) ? [] :
      [{ source: { ...current.question, managerAnswerId: current.answer?.id ?? null }, sourceDigest: current.digest, topicTitle: 'HUD', answer: current.answer }] });
  const api = {
    teamDiscussionPage: vi.fn(async (input: { topicCardId: string | null }): ReturnType<typeof window.studio.teamDiscussionPage> => {
      if (!current.available) throw Error('Team access was revoked');
      return { supportsManagerQuestions: supported, topicCardIds: ['hud'], messages: input.topicCardId === 'hud' && current.answer ? [current.answer] : [] };
    }),
    listTeamTopicMutes: vi.fn(async () => current.muted ? ['hud'] : []),
    pendingTeamProjectMessages: async () => [], listTeamManagerReplies: async () => [],
    teamManagerSettings: vi.fn(async () => ({ workspaceId: 'ws', repliesSupported: false })),
    teamCardRunEvents: async () => ({ events: [], hasMore: false, observedAt: new Date().toISOString() }),
    listTeamManagerQuestions: vi.fn(async (input: ManagerQuestionQuery) => page(input.source)),
    answerTeamManagerQuestion: vi.fn(async (input: ManagerQuestionPost) => {
      current.answer = { ...message, mutationId: input.mutationId };
      return { message: current.answer, repeated: false };
    }),
    postTeamProjectMessage: vi.fn(), requestTeamManagerReply: vi.fn(), startDeviceManager: vi.fn(), previewDeviceManager: vi.fn(),
  };
  vi.stubGlobal('studio', api);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const confirm = vi.fn(() => false);
  vi.stubGlobal('confirm', confirm);
  const onWork = vi.fn();
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
    expect(api.postTeamProjectMessage).not.toHaveBeenCalled();
    expect(api.requestTeamManagerReply).not.toHaveBeenCalled();
    expect(api.startDeviceManager).not.toHaveBeenCalled();
    expect(api.previewDeviceManager).not.toHaveBeenCalled();
  });
  const render = async (owner = true, other = false) => act(async () => {
    root.render(<UiLanguageContext.Provider value={language}>
      <TeamProjectDiscussion workspaceId="ws" projectId="p" memberId={other ? 'someone' : 'owner'} active
        topicCards={[{ id: 'hud', title: 'HUD' }]} canPost canAskManager={owner} localOwner={false} onQuestionWork={onWork} />
    </UiLanguageContext.Provider>);
  });
  const click = async (selector: string) => act(async () => {
    const button = host.querySelector<HTMLButtonElement>(selector);
    if (!button) throw Error('Missing button ' + selector);
    button.click();
  });
  const open = async () => {
    await click('.manager-questions button');
    await click('.manager-question-list button');
  };
  const type = async (value: string) => act(async () => {
    const input = host.querySelector<HTMLTextAreaElement>('.manager-question-answer textarea')!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await render();
  return { scope, host, api, current, message, open, type, click, render, confirm, onWork };
}
const submit = '.manager-question-answer .secondary-button';

it.each([['de', 'Antwort im Team senden'], ['en', 'Send answer to team'], ['fr', 'Envoyer la réponse à l’équipe'],
  ['zh-CN', '向团队发送回复'], ['ru', 'Отправить ответ команде']] as const)(
  'jumps to the exact public source outside the last 100 messages and waits for a deliberate reply in %s', async (language, sendText) => {
    const f = await setup(language);
    expect(f.api.listTeamManagerQuestions).toHaveBeenCalledExactlyOnceWith(f.scope);
    await f.open();
    expect(f.api.teamDiscussionPage).toHaveBeenLastCalledWith({ ...f.scope, topicCardId: 'hud' });
    expect(f.api.listTeamManagerQuestions).toHaveBeenLastCalledWith({ ...f.scope, source: 'public-question' });
    expect(f.host.querySelector('.manager-question-answer')?.textContent).toContain(f.current.question.body);
    expect(f.host.querySelector('#team-discussion-body')).toBeNull();
    expect(f.host.querySelector(submit)?.textContent).toBe(sendText);
    await f.type(f.message.body);
    expect(f.onWork).toHaveBeenLastCalledWith(true);
    await f.click('.manager-question-answer .text-button');
    expect(f.confirm).toHaveBeenCalledOnce();
    expect(f.host.querySelector<HTMLTextAreaElement>('.manager-question-answer textarea')?.value).toBe(f.message.body);
    expect(f.api.answerTeamManagerQuestion).not.toHaveBeenCalled();
    await f.click(submit);
    expect(f.api.answerTeamManagerQuestion).toHaveBeenCalledExactlyOnceWith({ ...f.scope, sourceMessageId: 'public-question',
      sourceDigest: 'proof', topicCardId: 'hud', mutationId: expect.any(String), body: f.message.body });
    expect(f.host.querySelector('.manager-question-answer')?.textContent).toContain(f.message.body);
    expect(f.host.querySelector('.manager-question-link')?.textContent).toContain('public-q');
    expect(f.host.querySelector(submit)).toBeNull();
    expect(f.onWork).toHaveBeenLastCalledWith(false);
    await f.click('.manager-question-answer .text-button');
    expect(f.host.querySelector('.manager-questions')).toBeNull();
    expect(f.host.querySelector('#team-discussion-body')).toBeTruthy();
  });

it.each(['committed', 'other person', 'not sent', 'changed source', 'disappeared'] as const)(
  'requires a source check after a lost receipt and never posts twice for %s', async mode => {
    const f = await setup();
    await f.open();
    await f.type(f.message.body);
    f.api.answerTeamManagerQuestion.mockImplementationOnce(async input => {
      if (mode === 'committed') f.current.answer = { ...f.message, mutationId: input.mutationId };
      if (mode === 'other person') f.current.answer = { ...f.message, authorId: 'other', body: 'Aufgabe erledigt.' };
      if (mode === 'changed source') f.current.question = { ...f.current.question, body: '@Manager Neue Frage' };
      if (mode === 'disappeared') f.current.removed = true;
      throw new Error('Coordinator is unavailable.');
    });
    await f.click(submit);
    expect(f.host.textContent).toContain('Versand ist unbestätigt');
    expect(f.host.querySelector(submit)).toBeNull();
    await f.click('.manager-question-answer .text-button');
    expect(f.api.answerTeamManagerQuestion).toHaveBeenCalledOnce();
    if (mode === 'not sent') {
      expect(f.host.querySelector<HTMLTextAreaElement>('.manager-question-answer textarea')?.value).toBe(f.message.body);
      await f.click(submit);
      expect(f.api.answerTeamManagerQuestion.mock.calls[0]).toEqual(f.api.answerTeamManagerQuestion.mock.calls[1]);
    } else {
      expect(f.host.querySelector(submit)).toBeNull();
      if (mode === 'committed') expect(f.host.textContent).toContain('Antwort bestätigt');
      else if (mode === 'other person') expect(f.host.textContent).toContain('Dein Entwurf wurde nicht veröffentlicht');
      else expect(f.host.textContent).toContain('nicht mehr verfügbar');
    }
  });

it.each(['legacy', 'member', 'muted', 'account', 'revoked'] as const)('drops unavailable question controls for %s', async mode => {
  const f = await setup('de', mode !== 'legacy');
  if (mode === 'legacy') {
    expect(f.api.listTeamManagerQuestions).not.toHaveBeenCalled();
    expect(f.host.querySelector('#team-discussion-body')).toBeTruthy();
  } else {
    await f.open();
    await f.type('Nicht veröffentlichen');
    if (mode === 'member' || mode === 'account') await f.render(false, mode === 'account');
    if (mode === 'muted') { f.current.muted = true; await f.click('.team-discussion-refresh'); }
    if (mode === 'revoked') { f.current.available = false; await f.click('.team-discussion-refresh'); }
  }
  expect(f.host.querySelector('.manager-question-answer textarea')).toBeNull();
  expect(f.host.querySelector(submit)).toBeNull();
  expect(f.host.textContent).not.toContain('Wie prüfen wir das HUD?');
  expect(f.api.answerTeamManagerQuestion).not.toHaveBeenCalled();
});

it('keeps the unsent text when another human reply appears during editing', async () => {
  const f = await setup();
  await f.open();
  await f.type('Mein lokaler Entwurf');
  f.current.answer = { ...f.message, authorId: 'other', body: 'Andere Antwort' };
  await f.click('.team-discussion-refresh');
  expect(f.host.querySelector(submit)).toBeNull();
  expect(f.host.querySelector('.manager-question-answer')?.textContent).toContain('Andere Antwort');
  expect(f.host.querySelector<HTMLTextAreaElement>('.manager-question-answer textarea[readonly]')?.value).toBe('Mein lokaler Entwurf');
  expect(f.api.answerTeamManagerQuestion).not.toHaveBeenCalled();
});

it('lets the question author jump from the confirmed source to the human reply in either direction', async () => {
  const f = await setup();
  const answer = { ...f.message, id: 'answer-id' };
  f.api.teamDiscussionPage.mockResolvedValue({ supportsManagerQuestions: true,
    messages: [{ ...f.current.question, managerAnswerId: answer.id }, answer] });
  await f.render(false);
  await f.click('.team-discussion-refresh');
  await f.click('#team-message-public-question .manager-question-link button');
  expect(document.activeElement?.id).toBe('team-message-answer-id');
  await f.click('#team-message-answer-id .manager-question-link button');
  expect(document.activeElement?.id).toBe('team-message-public-question');
  expect(f.host.querySelector('.manager-questions')).toBeNull();
  expect(f.api.answerTeamManagerQuestion).not.toHaveBeenCalled();
});

it('does not send twice even if the answer button is activated twice in one event loop', async () => {
  const f = await setup();
  await f.open();
  await f.type('@Manager another question');
  expect(f.host.querySelector<HTMLButtonElement>(submit)?.disabled).toBe(true);
  await f.type(f.message.body);
  const control = f.host.querySelector<HTMLButtonElement>(submit)!;
  await act(async () => { control.click(); control.click(); });
  expect(f.api.answerTeamManagerQuestion).toHaveBeenCalledOnce();
  expect(f.host.textContent).toContain('Antwort bestätigt');
});

async function openDraft(inThread = false) {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'performance'] });
  const visibility = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  onTestFinished(() => { visibility.mockRestore(); vi.useRealTimers(); });
  const f = await setup();
  if (inThread) {
    f.api.teamDiscussionPage.mockResolvedValue({ supportsManagerQuestions: true, messages: [f.current.question] });
    await f.click('.team-discussion-channels button[title="HUD"]');
    await f.click('#team-message-public-question .team-manager-ask-link');
  } else await f.open();
  await f.type(f.message.body);
  const poll = () => act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
  const interrupt = async (reason = 'Coordinator is unavailable.') => {
    const healthy = f.api.teamManagerSettings.getMockImplementation()!;
    f.api.teamManagerSettings.mockRejectedValue(Error(reason));
    await poll();
    f.api.teamManagerSettings.mockImplementation(healthy);
    expect(f.host.querySelector('.manager-question-answer textarea')).toBeNull();
    expect(f.host.querySelector(submit)).toBeNull();
    expect(f.host.textContent).not.toContain(f.message.body);
    expect(f.host.querySelector('.manager-question-answer')?.textContent ?? '').not.toContain(f.current.question.body);
  };
  return { ...f, poll, interrupt };
}

it('holds the human draft through a settings timeout and checks the same source before continuing', async () => {
  const f = await openDraft();
  await f.interrupt();
  expect(f.host.querySelector('#team-discussion-body')).toBeNull();
  expect(f.onWork).toHaveBeenLastCalledWith(true);
  expect(f.host.textContent).toContain('gerade nicht prüfen');
  const reads = f.api.listTeamManagerQuestions.mock.calls.length;
  await f.poll();
  expect(f.api.listTeamManagerQuestions).toHaveBeenCalledTimes(reads + 1);
  expect(f.api.listTeamManagerQuestions).toHaveBeenLastCalledWith({ ...f.scope, source: f.current.question.id });
  expect(f.host.querySelector<HTMLTextAreaElement>('.manager-question-answer textarea')?.value).toBe(f.message.body);
  expect(f.api.answerTeamManagerQuestion).not.toHaveBeenCalled();
  await f.click(submit);
  expect(f.api.answerTeamManagerQuestion).toHaveBeenCalledOnce();
  expect(f.host.textContent).toContain('Antwort bestätigt');
});

it('keeps the first verified source digest even when entering directly from a thread', async () => {
  const f = await openDraft(true);
  await f.interrupt();
  f.current.digest = 'renamed-topic';
  await f.poll();
  expect(f.host.querySelector('.manager-question-answer')?.textContent).toContain('nicht mehr verfügbar');
  expect(f.host.textContent).not.toContain(f.message.body);
  expect(f.host.querySelector(submit)).toBeNull();
  expect(f.api.answerTeamManagerQuestion).not.toHaveBeenCalled();
});

it('drops a draft when the in-flight answer returns a denial while settings are unavailable', async () => {
  const f = await openDraft();
  let deny!: () => void;
  f.api.answerTeamManagerQuestion.mockImplementationOnce(() => new Promise((_, reject) => {
    deny = () => reject(Error('Team action is not permitted for this project.'));
  }));
  await f.click(submit);
  await f.interrupt();
  await act(async () => { deny(); });
  expect(f.onWork).toHaveBeenLastCalledWith(false);
  await f.poll();
  expect(f.host.querySelector('.manager-question-answer')).toBeNull();
  expect(f.api.answerTeamManagerQuestion).toHaveBeenCalledOnce();
});

it.each(['settings', 'source', 'member', 'other workspace'] as const)(
  'discards the scoped draft after confirmed loss of access via %s', async mode => {
    const f = await openDraft();
    if (mode === 'settings') await f.interrupt('Team access was revoked or is unavailable.');
    else {
      await f.interrupt();
      if (mode === 'source') f.api.listTeamManagerQuestions.mockRejectedValueOnce(Error('Team action is not permitted for this project.'));
      if (mode === 'member') await f.render(false);
      if (mode === 'other workspace') f.api.teamManagerSettings.mockResolvedValue({ workspaceId: 'other', repliesSupported: false });
      await f.poll();
      f.api.teamManagerSettings.mockResolvedValue({ workspaceId: 'ws', repliesSupported: false });
    }
    expect(f.onWork).toHaveBeenLastCalledWith(false);
    await f.render();
    await f.poll();
    expect(f.host.querySelector('.manager-question-answer')).toBeNull();
    await f.open();
    expect(f.host.querySelector<HTMLTextAreaElement>('.manager-question-answer textarea')?.value).toBe('');
    expect(f.api.answerTeamManagerQuestion).not.toHaveBeenCalled();
  });

it.each(['before', 'during'] as const)(
  'reconciles an unconfirmed POST completed %s recovery without ever resending', async timing => {
    const f = await openDraft();
    let finish!: () => void;
    const wait = new Promise<void>(resolve => { finish = resolve; });
    f.api.answerTeamManagerQuestion.mockImplementationOnce(async input => {
      await wait;
      f.current.answer = { ...f.message, mutationId: input.mutationId };
      throw Error('Coordinator is unavailable.');
    });
    await f.click(submit);
    if (timing === 'before') await act(async () => { finish(); });
    const reads = f.api.listTeamManagerQuestions.mock.calls.length;
    // Exclude the public transcript until an exact source lookup confirms the receipt.
    f.api.teamDiscussionPage.mockResolvedValue({ supportsManagerQuestions: true, messages: [] });
    await f.interrupt();
    await f.poll();
    if (timing === 'during') {
      expect(f.api.listTeamManagerQuestions).toHaveBeenCalledTimes(reads);
      expect(f.host.querySelector(submit)).toBeNull();
      await act(async () => { finish(); });
    }
    expect(f.api.listTeamManagerQuestions).toHaveBeenCalledTimes(reads + 1);
    expect(f.api.listTeamManagerQuestions).toHaveBeenLastCalledWith({ ...f.scope, source: f.current.question.id });
    expect(f.api.answerTeamManagerQuestion).toHaveBeenCalledOnce();
    expect(f.host.textContent).toContain('Antwort bestätigt');
    expect(f.onWork).toHaveBeenLastCalledWith(false);
    expect(f.host.querySelector(submit)).toBeNull();
  });
