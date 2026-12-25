// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { TeamProjectDiscussion } from '../../src/renderer/components/TeamProjectDiscussion';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { TeamChatManagerRequest, TeamChatManagerView } from '../../src/shared/team-chat-manager';

const workspaceId = 'workspace', projectId = 'project';
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const previousStudio = window.studio;
let close: (() => Promise<void>) | undefined;
afterEach(async () => { await close?.(); close = undefined; Object.defineProperty(window, 'studio', { configurable: true, value: previousStudio }); vi.restoreAllMocks(); });

async function show(view: TeamChatManagerView, { language = 'de' as 'de' | 'en', api = {} } = {}) {
  let now = view;
  const service = {
    pendingTeamProjectMessages: vi.fn().mockResolvedValue([]), discardTeamProjectMessage: vi.fn(), listTeamTopicMutes: vi.fn().mockResolvedValue([]), listTeamManagerReplies: vi.fn().mockResolvedValue([]),
    teamManagerSettings: vi.fn().mockResolvedValue({ workspaceId, agentId: null, agentName: null, agentKind: null, agentEnabled: true, memberQuestionsEnabled: false, repliesSupported: false, model: null, effort: null, initiative: 'attentive', revision: 1, updatedAt: null }),
    teamMemberRunEvents: vi.fn().mockResolvedValue({ events: [] }), teamProjectMembers: vi.fn().mockResolvedValue([{ id: 'mara', displayName: 'Mara', role: 'owner' }]),
    supportsDeviceManager: () => true, cloudPrivateChat: vi.fn(), listTeamManagerQuestions: vi.fn(async () => ({ items: [], hasMore: false, full: false })),
    deviceManagerSettings: vi.fn(async () => ({ workspaceId, projectId, memberId: 'mara', agentId: null, revision: 0, profiles: [{ id: 'claude', name: 'Claude Code', kind: 'claude', model: null }], attempts: 0, limit: 60 })),
    teamDiscussionPage: vi.fn(async () => ({ messages: [], supportsManagerQuestions: true })),
    teamChatManager: vi.fn(async (input: TeamChatManagerRequest): Promise<TeamChatManagerView> => {
      if (input.action === 'on') now = { state: 'reading', agentId: input.agentId, since: '2026-12-24T08:00:00.000Z', ...(input.everyHours && { watch: { everyHours: input.everyHours, nextAt: '2026-12-24T18:30:00.000Z' } }) };
      if (input.action === 'watch') now = { ...now, watch: input.everyHours === null ? undefined : { everyHours: input.everyHours, nextAt: '2026-12-24T18:30:00.000Z' } };
      return now;
    }), ...api,
  };
  Object.defineProperty(window, 'studio', { configurable: true, value: service });
  const host = document.body.appendChild(document.createElement('div')), root = createRoot(host);
  close = async () => { await act(async () => root.unmount()); host.remove(); };
  await act(async () => { root.render(<UiLanguageContext.Provider value={language}><TeamProjectDiscussion workspaceId={workspaceId} projectId={projectId} memberId="mara" canPost canAskManager canUseDescriptions localOwner={false} active onOpenCard={vi.fn()} /></UiLanguageContext.Provider>); });
  const settle = (check: () => unknown) => vi.waitFor(async () => { await act(async () => undefined); expect(check()).toBeTruthy(); });
  const choice = () => host.querySelector<HTMLSelectElement>('.team-chat-watch select');
  return { host, service, settle, choice, sent: (action: string) => service.teamChatManager.mock.calls.map(([input]) => input).filter(input => input.action === action),
    choose: (value: string) => act(async () => { const field = choice()!; field.value = value; field.dispatchEvent(new Event('change', { bubbles: true })); }) };
}
const reading: TeamChatManagerView = { state: 'reading', agentId: 'claude', since: '2026-12-24T08:00:00.000Z' };

it('offers a regular look only where the manager reads along, and starts with none', async () => {
  const off = await show({ state: 'off', agentId: 'claude' });
  await off.settle(() => [...off.host.querySelectorAll('button')].some(item => item.textContent === 'Mitlesen lassen'));
  expect(off.choice()).toBeNull();
  await close!();
  const f = await show(reading);
  await f.settle(f.choice);
  expect(f.choice()!.selectedOptions[0]!.textContent).toBe('Nachschauen: aus');
  expect([...f.choice()!.options].map(item => item.textContent)).toContain('Nachschauen: alle 3 Stunden');
});

it('switches it on with one choice, says what happens then and when, and off again', async () => {
  const f = await show(reading);
  await f.settle(f.choice);
  await f.choose('3');
  expect(f.sent('watch')).toEqual([{ workspaceId, projectId, memberId: 'mara', action: 'watch', everyHours: 3 }]);
  await f.settle(() => f.host.querySelector('.team-discussion-notice'));
  expect(f.host.querySelector('.team-discussion-notice')!.textContent).toBe('Der Manager schaut jetzt nach. Gibt es etwas Neues, steht es gleich hier. Danach schaut er alle 3 Stunden, solange Branchloom auf diesem Gerät offen ist.');
  expect(f.choice()!.value).toBe('3');
  expect(f.host.querySelector('.team-chat-watch small')!.textContent).toMatch(/^nächstes Mal .+/);
  await f.choose('');
  expect(f.sent('watch').at(-1)).toMatchObject({ everyHours: null });
  await f.settle(() => !f.host.querySelector('.team-discussion-notice'));
});

it('keeps the earlier choice when it could not be saved', async () => {
  const f = await show(reading, { api: { teamChatManager: vi.fn(async (input: TeamChatManagerRequest) => { if (input.action === 'watch') throw Error('The team coordinator is unavailable.'); return reading; }) } });
  await f.settle(f.choice);
  await f.choose('3');
  await f.settle(() => f.host.querySelector('[role="alert"]'));
  expect(f.choice()!.value).toBe('');
});

it('can be part of the decision to let the manager read along', async () => {
  const f = await show({ state: 'off', agentId: 'claude' });
  const button = (name: string) => [...f.host.querySelectorAll<HTMLButtonElement>('button')].find(item => item.textContent === name);
  await f.settle(() => button('Mitlesen lassen'));
  await act(async () => button('Mitlesen lassen')!.click());
  await f.settle(() => f.host.querySelector('.team-chat-manager-agents input:checked'));
  const setup = f.host.querySelector('.team-chat-manager-setup')!, box = setup.querySelector<HTMLInputElement>('input[type=checkbox]')!;
  expect(box.checked).toBe(false);
  expect(box.closest('label')!.textContent).toBe('Alle 3 Stunden nachschauen und hier melden, was fertig oder gescheitert ist und was auf euch wartet.');
  await act(async () => box.click());
  await act(async () => setup.querySelector<HTMLButtonElement>('.primary-button')!.click());
  await f.settle(() => f.choice()?.value === '3');
  expect(f.sent('on')).toMatchObject([{ agentId: 'claude', everyHours: 3 }]);
});

it('says that the person has seen the chat only while they look at it', async () => {
  const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(false), f = await show(reading);
  await f.settle(f.choice);
  expect(f.sent('status').some(input => 'seen' in input)).toBe(false);
  focus.mockReturnValue(true);
  await f.settle(() => f.sent('status').some(input => 'seen' in input && input.seen === true));
});

it('speaks the language of the interface', async () => {
  const f = await show({ ...reading, watch: { everyHours: 24, nextAt: '2026-12-24T18:30:00.000Z' } }, { language: 'en' });
  await f.settle(f.choice);
  expect(f.choice()!.selectedOptions[0]!.textContent).toBe('Look: once a day');
});
