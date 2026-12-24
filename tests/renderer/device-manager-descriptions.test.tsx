// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import type { CollaborativeTeamBoard } from '../../src/main/team-remote-client';
import { ConversationPlanProvider, useConversationPlan } from '../../src/renderer/components/ConversationPlan';
import { DeviceTeamManager } from '../../src/renderer/components/DeviceTeamManager';
import type { DeviceManagerAnswer, DeviceManagerPreview, DeviceManagerRequest, DeviceManagerSettings, StartDeviceManager } from '../../src/shared/device-manager';

const scope = { projectId: 'game', workspaceId: 'team', memberId: 'owner' };
const settings: DeviceManagerSettings = { ...scope, revision: 1, agentId: 'fixed', attempts: 0, limit: 5, profiles: [{ id: 'fixed', name: 'Lou', kind: 'codex', model: null }] };
const board: CollaborativeTeamBoard = {
  projectName: 'Spiel', observedAt: '2026-03-01T10:00:00Z', columns: [{ id: 'todo', name: 'Offen', startsAgent: false }], supportsWorkflowPlans: true,
  queueState: 'off', projectPauseState: 'active', recentMemberRuns: [], truncated: false,
  cards: ['Shop', 'Inventar', 'Kasse'].map(id => ({ id, title: id, columnId: 'todo', priority: 'none', planningArea: null,
    nextStep: null, runningSince: null, revision: 2, assigneeMemberId: null, plannedDueDate: null, completedAt: null, memberRun: null })),
};
const question = 'Was kostet eine Dose im Shop?', text = 'Eine Dose kostet 2 Euro. ' + 'Der Preis steht am Automaten. '.repeat(40).trim();
const projection: DeviceManagerPreview = { ...settings, approval: 'proof', bytes: 190, truncated: false, question,
  cards: board.cards.map(({ title }, i) => ({ number: i + 1, title, column: 'Offen', activity: 'Kein aktiver Lauf gemeldet', linked: false })) };
const described: DeviceManagerPreview = { ...projection, descriptions: [{ number: 1, state: 'complete', text }, { number: 2, state: 'empty' }, { number: 3, state: 'withheld' }] };
const answer: DeviceManagerAnswer = { ...scope, attempts: 1, limit: 5, answer: 'Laut „Shop“ kostet eine Dose 2 Euro.', references: ['Shop'], proposals: [] };

async function open(preview: DeviceManagerPreview, reply: DeviceManagerAnswer = answer, props: Partial<Parameters<typeof DeviceTeamManager>[0]> = {}) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const api = {
    deviceManagerSettings: vi.fn(async () => settings),
    previewDeviceManager: vi.fn(async (_: DeviceManagerRequest) => preview),
    startDeviceManager: vi.fn(async (_: StartDeviceManager) => reply),
    stopDeviceManager: vi.fn(async () => undefined),
    teamManagerCoordination: vi.fn(async () => ({ projectId: scope.projectId, workspaceId: scope.workspaceId, canManage: true, canAnalyze: false, truncated: false, groups: [], proposals: [] })),
    insertTeamCardBefore: vi.fn(), suggestWorkflowPlan: vi.fn(),
  };
  vi.stubGlobal('studio', api);
  const host = document.createElement('div'), prepare = vi.fn();
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  const goals: string[] = [];
  function Plan() { useConversationPlan({ projectId: scope.projectId, team: { workspaceId: scope.workspaceId, expectedMemberId: scope.memberId } }, goal => goals.push(goal.text), true); return null; }
  await act(async () => root.render(<ConversationPlanProvider pageKey={JSON.stringify([scope.workspaceId, scope.projectId, scope.memberId])} workflows open={() => true}>
    <DeviceTeamManager {...scope} board={board} onPrepareReply={prepare} {...props} /><Plan /></ConversationPlanProvider>));
  const find = (name: string) => [...host.querySelectorAll('button')].find(item => item.textContent?.trim() === name);
  const click = (name: string) => act(async () => find(name)!.click());
  const choice = () => [...host.querySelectorAll('label')].find(item => item.textContent?.includes('Kartenbeschreibungen mitgeben'))?.querySelector('input') ?? null;
  const ask = async (value = question) => {
    await act(async () => {
      const input = host.querySelector('textarea')!;
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click('Vorschau ansehen');
  };
  return { host, api, prepare, goals, find, click, choice, ask, shown: () => host.querySelector('.manager-descriptions') };
}

describe('card descriptions for the manager on this device', () => {
  it('shows every text in full before anything is sent, and sends the same request', async () => {
    const f = await open(described, { ...answer, usesDescriptions: true });
    expect(f.choice()!.checked).toBe(true);
    await f.ask();
    expect(f.api.previewDeviceManager).toHaveBeenCalledExactlyOnceWith({ ...scope, question, descriptions: true });
    expect(f.api.startDeviceManager).not.toHaveBeenCalled();
    expect([...f.shown()!.querySelectorAll('li')].map(item => item.textContent)).toEqual([
      '#1ShopGanzer Text' + text, '#2InventarOhne Beschreibung', '#3KasseZurückgehalten, enthält vermutlich Zugangsdaten']);
    // The list scrolls. The number says how much there is, and the keyboard gets there.
    expect(f.shown()!.querySelector('strong')!.textContent).toBe('Beschreibungen für den Agenten · 3');
    expect(f.shown()!.querySelector<HTMLElement>('ol')!.tabIndex).toBe(0);
    expect(f.host.textContent).toContain('Der Agent erhält diese Frage, die Kartenübersicht und die Beschreibungen.');
    // The choice belongs to the question. It returns with it.
    expect(f.choice()).toBeNull();
    await f.click('An den Agenten senden');
    expect(f.api.startDeviceManager).toHaveBeenCalledExactlyOnceWith({ ...scope, question, approval: 'proof', confirmed: true, descriptions: true });
  });

  it('keeps an answer from descriptions with the person', async () => {
    const f = await open(described, { ...answer, usesDescriptions: true });
    await f.ask();
    await f.click('An den Agenten senden');
    expect(f.host.textContent).toContain('kostet eine Dose 2 Euro');
    expect(f.host.textContent).toContain('Die Antwort nutzt Kartenbeschreibungen. Nicht alle im Team dürfen sie lesen, deshalb bleibt sie bei dir.');
    expect(f.find('Antwort im Teamchat vorbereiten')).toBeUndefined();
    expect(f.prepare).not.toHaveBeenCalled();
    // Another choice is another question. The old answer would stand under the wrong one.
    await act(async () => f.choice()!.click());
    expect(f.host.textContent).not.toContain('kostet eine Dose 2 Euro');
  });

  it('hands an answer from descriptions over as a protected one where the team server keeps it protected', async () => {
    const f = await open(described, { ...answer, usesDescriptions: true }, { mayProtect: true });
    expect(f.host.textContent).toContain('Du siehst jeden Text vor dem Senden. Geht einer mit, können die Antwort im Team nur Mitglieder lesen, die Agenten starten dürfen.');
    expect(f.host.textContent).not.toContain('bleibt die Antwort bei dir');
    await f.ask();
    await f.click('An den Agenten senden');
    expect(f.host.textContent).toContain('Den Text sehen im Team nur Mitglieder, die Agenten starten dürfen. Alle anderen sehen nur, dass es eine Antwort gibt.');
    expect(f.host.textContent).not.toContain('deshalb bleibt sie bei dir');
    expect(f.prepare).not.toHaveBeenCalled();
    await f.click('Antwort im Teamchat vorbereiten');
    expect(f.prepare).toHaveBeenCalledExactlyOnceWith(answer.answer, expect.objectContaining({ usesDescriptions: true }));
  });

  it('marks nothing as protected that was answered without descriptions, and offers no way without a message to answer', async () => {
    const f = await open(projection, answer, { mayProtect: true });
    await f.ask();
    await f.click('An den Agenten senden');
    await f.click('Antwort im Teamchat vorbereiten');
    expect(f.prepare.mock.calls[0]![1]).not.toHaveProperty('usesDescriptions');
    const g = await open(described, { ...answer, usesDescriptions: true }, { mayProtect: true, onPrepareReply: undefined });
    expect(g.host.textContent).toContain('Geht einer mit, bleibt die Antwort bei dir.');
    await g.ask();
    await g.click('An den Agenten senden');
    expect(g.find('Antwort im Teamchat vorbereiten')).toBeUndefined();
    expect(g.host.textContent).toContain('deshalb bleibt sie bei dir');
  });

  it('asks without them when the person says so, and the answer can go to the team', async () => {
    const f = await open(projection);
    await act(async () => f.choice()!.click());
    await f.ask();
    expect(f.api.previewDeviceManager).toHaveBeenCalledExactlyOnceWith({ ...scope, question });
    expect(f.shown()).toBeNull();
    await f.click('An den Agenten senden');
    expect(f.api.startDeviceManager.mock.calls[0]![0]).not.toHaveProperty('descriptions');
    await f.click('Antwort im Teamchat vorbereiten');
    expect(f.prepare).toHaveBeenCalledOnce();
  });

  it('leaves them out at first when a question from the team is to be answered', async () => {
    const f = await open(projection, answer, { initialQuestion: 'Was kostet eine Dose?' });
    expect(f.choice()!.checked).toBe(false);
    await f.click('Vorschau ansehen');
    expect(f.api.previewDeviceManager.mock.calls[0]![0]).not.toHaveProperty('descriptions');
  });

  it('says that the team server hands none over, and works on without', async () => {
    const f = await open({ ...projection, descriptionsUnavailable: true });
    await f.ask();
    expect(f.shown()!.textContent).toBe('Beschreibungen sind nicht dabei. Dieser Teamserver stellt sie dafür noch nicht bereit.');
    expect(f.host.textContent).toContain('Der Agent erhält diese Frage und Kartenübersicht.');
    await f.click('An den Agenten senden');
    expect(f.api.startDeviceManager.mock.calls[0]![0]).toHaveProperty('descriptions', true);
    expect(f.find('Antwort im Teamchat vorbereiten')).toBeDefined();
  });

  it('holds the choice while the preview is on its way', async () => {
    const f = await open(described);
    f.api.previewDeviceManager.mockReturnValue(new Promise(() => {}));
    await f.ask();
    expect(f.choice()!.disabled).toBe(true);
  });

  it('says when no description fits', async () => {
    const f = await open({ ...projection, descriptions: [] });
    await f.ask();
    expect(f.shown()!.textContent).toBe('Zu deiner Frage passt keine Beschreibung.');
    expect(f.host.textContent).toContain('Der Agent erhält diese Frage und Kartenübersicht.');
  });

  it('refuses texts that nobody asked for, and an answer that hides where it comes from', async () => {
    const f = await open(described, answer);
    await act(async () => f.choice()!.click());
    await f.ask();
    expect(f.host.querySelector('[role=alert]')?.textContent).toBeTruthy();
    expect(f.host.textContent).not.toContain('Der Preis steht am Automaten.');
    await act(async () => f.choice()!.click());
    await f.click('Vorschau ansehen');
    await f.click('An den Agenten senden');
    expect(f.host.textContent).not.toContain('kostet eine Dose 2 Euro');
    expect(f.find('Antwort im Teamchat vorbereiten')).toBeUndefined();
  });

  it.each([['an empty project', { board: { ...board, cards: [] } }], ['a profile page', { profileOnly: true }], ['a report on one run', { runId: 'run', topicCardId: 'Shop' }],
    ['the open question of an agent', { topicCardId: 'Shop', agentQuestion: { text: 'Welcher Preis?', ref: { groupId: 'g', revision: 1, questionId: 'q', runId: 'r', cardId: 'Shop', cardRevision: 2, createdAt: board.observedAt } } }]])('offers no choice for %s', async (_name, props) => {
    const f = await open(projection, answer, props);
    expect(f.choice()).toBeNull();
  });

  it('asks for none in an empty project, where the service would refuse the question', async () => {
    const f = await open({ ...projection, cards: [] }, answer, { board: { ...board, cards: [] } });
    await f.ask();
    expect(f.api.previewDeviceManager).toHaveBeenCalledExactlyOnceWith({ ...scope, question });
  });

  it('plans from the question alone when the answer came from descriptions', async () => {
    const f = await open(described, { ...answer, usesDescriptions: true });
    await f.ask();
    await f.click('An den Agenten senden');
    await f.click('Gespräch als Plan entwerfen');
    expect(f.goals).toEqual([question]);
  });
});
