// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { TeamManagerReply } from '../../src/main/team-manager-replies';
import { TeamProjectDiscussion } from '../../src/renderer/components/TeamProjectDiscussion';
import type { LanguagePreference } from '../../src/renderer/language';
import { UiLanguageContext } from '../../src/renderer/ui-language';

const question = { id: 'question', projectId: 'project', mutationId: 'sent', authorId: 'peer', authorName: 'Alex',
  body: 'Sortier mal bitte die Karten', topicCardId: null, createdAt: '2026-11-29T05:00:00.000Z' };
const goal = 'Ordne die Karten nach Bereichen und trenne Erklärungen von Aufgaben.';

let host: HTMLElement;
let root: Root;
const previousStudio = window.studio;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  document.querySelectorAll('dialog, [role=dialog]').forEach(item => item.remove());
  Object.defineProperty(window, 'studio', { configurable: true, value: previousStudio });
});

async function show(change: Partial<TeamManagerReply>, { plans = true, language = 'de' as LanguagePreference, planning = vi.fn(() => new Promise(() => {})), later = [] as Partial<TeamManagerReply>[] } = {}) {
  const reply: TeamManagerReply = { id: 'reply', projectId: 'project', mutationId: 'asked', sourceMessageId: 'question', sourceCreatedAt: question.createdAt,
    topicCardId: null, question: question.body, body: 'Drei Karten erklären nur das Spiel.', citedMessageIds: ['question'], citedCards: [], agentId: 'agent',
    agentName: 'Nora', createdAt: '2026-11-29T05:01:00.000Z', ...change };
  Object.defineProperty(window, 'studio', { configurable: true, value: { pendingTeamProjectMessages: vi.fn().mockResolvedValue([]),
    listTeamTopicMutes: vi.fn().mockResolvedValue([]), listTeamProjectMessages: vi.fn().mockResolvedValue([question]),
    listTeamManagerReplies: vi.fn().mockResolvedValue([reply, ...later.map(item => ({ ...reply, ...item }))]), teamManagerSettings: vi.fn().mockResolvedValue(null),
    teamBoard: vi.fn().mockResolvedValue({ cards: [] }), projectPlanning: planning } });
  await act(async () => root.render(null));
  await act(async () => root.render(<UiLanguageContext.Provider value={language}><TeamProjectDiscussion workspaceId="team" projectId="project"
    memberId="member" active canPost canPropose canPlanProject={plans} /></UiLanguageContext.Provider>));
  return host.querySelector<HTMLElement>('[data-manager-reply-id=reply]')!;
}
const button = (scope: ParentNode, label: string) => [...scope.querySelectorAll('button')].find(item => item.textContent === label);

it('opens the ordering proposal straight from the manager’s answer with the wish as its goal', async () => {
  const planning = vi.fn(() => new Promise(() => {}));
  const item = await show({ basis: 'project', organize: goal }, { planning });
  // Turning the same answer into a plan for one card would only compete with it.
  expect(button(item, 'Planung aus Antwort vorschlagen')).toBeUndefined();
  await act(async () => button(item, 'Vorschlag zum Ordnen öffnen')!.click());
  expect(document.querySelector('.pp-dialog')).not.toBeNull();
  expect(planning).toHaveBeenCalledExactlyOnceWith({ projectId: 'project', team: { workspaceId: 'team', expectedMemberId: 'member' }, action: 'read' });
});

it('keeps only one way to the proposal, below the newest answer', async () => {
  await show({ basis: 'project', organize: 'Alt' }, { later: [{ id: 'newer', organize: goal, createdAt: '2026-11-29T05:02:00.000Z' }] });
  expect([...host.querySelectorAll('.team-manager-organize')].map(item => item.closest('li')!.dataset.managerReplyId)).toEqual(['newer']);
});

it.each([['de', 'Projekt-Admin'], ['en', 'project admin'], ['fr', 'administrateur du projet'], ['zh-CN', '项目管理员'], ['ru', 'администратор проекта']] as const)
('tells a member without the project right in %s who can open the proposal', async (language, who) => {
  const item = await show({ basis: 'project', organize: goal }, { plans: false, language });
  expect(item.textContent!.toLowerCase()).toContain(who.toLowerCase());
  expect(item.querySelector('.pp-open')).toBeNull();
});

it('marks general knowledge as such and leaves small talk alone', async () => {
  const none = 'Keine Karte belegt diese Antwort', general = 'Allgemeines Wissen, nicht aus euren Karten';
  let item = await show({ basis: 'general', body: 'Ein Inventar hält Gegenstände.' });
  expect(item.textContent).toContain(general);
  expect(item.textContent).not.toContain(none);
  expect(button(item, 'Planung aus Antwort vorschlagen')).toBeTruthy();
  // A drawing has its own way to the whiteboard.
  item = await show({ basis: 'general', body: 'Der Ablauf als Skizze.', sketch: { title: 'Ablauf', boxes: [{ title: 'A', text: '', shape: 'step' }, { title: 'B', text: '', shape: 'step' }], lines: [] } });
  expect(button(item, 'Planung aus Antwort vorschlagen')).toBeUndefined();
  item = await show({ basis: 'talk', body: 'Gern.' });
  expect(item.textContent).not.toContain(none);
  expect(item.textContent).not.toContain(general);
  expect(button(item, 'Planung aus Antwort vorschlagen')).toBeUndefined();
  // A count rests on the whole list. A bare claim does not rest on anything.
  expect((await show({ basis: 'project', body: 'Es sind drei Karten.' })).textContent).not.toContain(none);
  expect((await show({ basis: 'project', unproven: true, body: 'Alles ist fertig.' })).textContent).toContain(none);
});
