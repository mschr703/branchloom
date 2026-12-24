// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { CollaborativeTeamBoard } from '../../src/main/team-remote-client';
import type { DeviceManagerAnswer, DeviceManagerPreview, DeviceManagerSettings, DeviceManagerScope, StartDeviceManager } from '../../src/shared/device-manager';
import { DeviceTeamManager } from '../../src/renderer/components/DeviceTeamManager';
import type { LanguagePreference } from '../../src/renderer/language';
import { UiLanguageContext } from '../../src/renderer/ui-language';

const scope = { projectId: 'game', workspaceId: 'team', memberId: 'owner' };
const settings: DeviceManagerSettings = { ...scope, revision: 1, agentId: 'fixed', attempts: 0, limit: 5,
  profiles: [{ id: 'fixed', name: 'Lou', kind: 'codex', model: null }, { id: 'other', name: 'Kai', kind: 'codex', model: 'model' }] };
const board: CollaborativeTeamBoard = {
  projectName: 'Spiel', observedAt: '2026-03-01T10:00:00Z', columns: [{ id: 'todo', name: 'Offen' }],
  queueState: 'off', projectPauseState: 'active', recentMemberRuns: [], truncated: false,
  cards: ['Shop', 'Inventar'].map(id => ({ id, title: id, columnId: 'todo', priority: 'none', planningArea: null,
    nextStep: null, runningSince: null, revision: 2, assigneeMemberId: null, plannedDueDate: null, completedAt: null, memberRun: null })),
};
const question = 'Welche Karten hängen zusammen und was fehlt noch?';
const projection = { ...settings, approval: 'proof', bytes: 190, truncated: true, question,
  cards: [{ number: 1, title: 'Auswahl', column: 'Offen', activity: 'Lauf aktiv', linked: true }] };
const answer: DeviceManagerAnswer = { ...scope, attempts: 1, limit: 5, answer: 'Die Karten teilen ein Feld.', references: ['Shop'],
  proposals: [{ source: 'manager', cardIds: ['Shop', 'Inventar'], expectedCards: { Shop: 2, Inventar: 2 },
    agreement: 'Abgleich im Inventar.', reason: 'Gleiche Daten.' }] };

async function setup(duplicate = false, initial = settings, language: LanguagePreference = 'de') {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const api = {
    deviceManagerSettings: vi.fn(async (_: DeviceManagerScope) => initial),
    saveDeviceManager: vi.fn(async () => ({ ...settings, agentId: 'other', revision: 2 })),
    previewDeviceManager: vi.fn(async (): Promise<DeviceManagerPreview> => projection),
    onPrepareReply: vi.fn(),
    startDeviceManager: vi.fn(async (_: StartDeviceManager): Promise<DeviceManagerAnswer> => answer),
    stopDeviceManager: vi.fn(async () => undefined),
    teamManagerCoordination: vi.fn(async (): Promise<import('../../src/shared/team-manager-coordination').TeamManagerCoordinationOverview> => ({ projectId: scope.projectId, workspaceId: scope.workspaceId, canManage: true, canAnalyze: false, truncated: false, groups: [],
      proposals: duplicate ? [{ ...answer.proposals[0]!, cardIds: ['Inventar', 'Shop'], source: 'evidence', agreement: 'Andere Absprache.' }] : [] })),
    saveTeamCoordination: vi.fn(async () => ({ ...scope, cardId: 'Shop', group: { id: 'confirmed' } })),
    postTeamProjectMessage: vi.fn(), onOpenCard: vi.fn(), onOpenRun: vi.fn(),
  };
  vi.stubGlobal('studio', api);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const render = (snapshot = board, who = scope, topicCardId?: string) => act(async () => {
    root.render(<UiLanguageContext.Provider value={language}>
      <DeviceTeamManager {...who} board={snapshot} onOpenCard={api.onOpenCard} onOpenRun={api.onOpenRun} topicCardId={topicCardId}
        profileAssignment={initial.deputy && initial.assignmentRevision ? { id: initial.deputy.id, revision: initial.assignmentRevision } : undefined}
        onPrepareReply={api.onPrepareReply} />
    </UiLanguageContext.Provider>);
  });
  const button = (label: string) => {
    const control = [...host.querySelectorAll('button')].find(b => b.textContent?.trim() === label);
    if (!control) throw new Error('Missing button ' + label);
    return control;
  };
  const click = (name: string) => act(async () => button(name).click());
  const change = (selector: 'select' | 'textarea', next: string) => act(async () => {
    const input = host.querySelector(selector)!;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value')!.set!.call(input, next);
    input.dispatchEvent(new Event(selector === 'select' ? 'change' : 'input', { bubbles: true }));
  });
  onTestFinished(async () => {
    await act(async () => root.unmount());
    host.remove(); vi.unstubAllGlobals();
  });
  await render();
  return { host, api, render, click, change, button };
}

const plan = {
  cardId: 'Shop', number: 1, assignee: 'Sam', prerequisiteId: 'Inventar',
  reviewer: { name: 'Anja', model: 'codex-test', managerProfile: false },
  task: { role: 'design', title: 'Auswahl', activity: 'Lauf aktiv', blocker: 'prerequisite', trigger: 'label' },
} as const;
const reply = { ...plan, observation: 'Die Abnahme ist noch offen.', question: 'Ist die Ansicht mit Tastatur bedienbar?' };

it('offers private prompts only for a project and never previews or sends a template automatically', async () => {
  const { host, api, click, render, change } = await setup();
  await click('Prompts');
  const models = () => host.querySelector<HTMLButtonElement>('[data-question=models]')!;
  expect(models().textContent).toContain('Denkstufen pro Spalte fehlen');
  await act(async () => models().click());
  const field = host.querySelector('textarea')!;
  expect(field.value).toContain('Modell und Denkstufe');
  expect(document.activeElement).toBe(field);
  await change('textarea',question);
  await click('Prompts');
  expect(models().disabled).toBe(true);
  expect(field.value).toBe(question);
  await change('textarea','');
  await act(async () => host.querySelector<HTMLButtonElement>('[data-question=board]')!.click());
  expect(field.value).toContain('Welche Karten');
  expect(api.previewDeviceManager).not.toHaveBeenCalled();
  expect(api.startDeviceManager).not.toHaveBeenCalled();
  expect(api.postTeamProjectMessage).not.toHaveBeenCalled();
  await render(board,scope,'Shop');
  expect(host.querySelector('.manager-prompts')).toBeNull();
});

it('opens a scoped preview from an observed failure, rechecks muted topics, and sends nothing before approval', async () => {
  const { api, click, host, render } = await setup();
  const snapshot = structuredClone(board);
  snapshot.observedAt = new Date().toISOString();
  snapshot.recentMemberRuns = [{ runId: 'incident', cardId: 'Shop', actorId: 'agent', actorName: 'Kim',
    state: 'failed', updatedAt: snapshot.observedAt }];
  const mutes = vi.fn(async (): Promise<string[]> => []);
  Object.assign(api, {
    listTeamTopicMutes: mutes,
    teamProjectMembers: vi.fn(async () => [{ id: 'owner', role: 'owner', canStartAgent: true, canManageTask: true, projectAccess: 'edit' }]),
    teamManagerSettings: vi.fn(async () => ({ workspaceId: 'team', repliesSupported: false, initiative: 'attentive' })),
  });
  await render(snapshot);
  expect(host.querySelector('.manager-moments')?.textContent).toContain('Fehler gemeldet');
  expect(api.previewDeviceManager).not.toHaveBeenCalled();
  expect(api.startDeviceManager).not.toHaveBeenCalled();
  const text = 'Welcher Beleg fehlt vor einem neuen Versuch?';
  api.previewDeviceManager.mockResolvedValueOnce({ ...projection, focus: { cardId: 'Shop', revision: 2 },
    focusSources: [{ cardId: 'Shop', revision: 2 }], question: text });
  await click('Frage prüfen');
  expect(mutes).toHaveBeenLastCalledWith({ workspaceId: 'team', projectId: 'game', expectedMemberId: 'owner' });
  expect(mutes).toHaveBeenCalledTimes(2);
  expect(api.previewDeviceManager).toHaveBeenCalledWith({ ...scope, focus: { cardId: 'Shop', revision: 2 }, question: text, descriptions: true });
  expect(api.startDeviceManager).not.toHaveBeenCalled();
  expect(host.querySelector('.device-manager-question')?.textContent).toBe(text);
  await click('An den Agenten senden');
  expect(api.startDeviceManager).toHaveBeenCalledWith(expect.objectContaining({ focus: { cardId: 'Shop', revision: 2 }, question: text }));
});

it('hides signals on a mute or lost permission between observation and click and isolates deep card topics', async () => {
  const { api, host, render, click } = await setup();
  const snapshot = structuredClone(board);
  snapshot.observedAt = new Date().toISOString();
  snapshot.recentMemberRuns = snapshot.cards.map(card => ({ runId: 'incident-' + card.id, cardId: card.id, actorId: 'agent',
    actorName: 'Kim', state: 'failed', updatedAt: snapshot.observedAt }));
  const mutes = vi.fn(async (): Promise<string[]> => []);
  const roster = vi.fn(async () => [{ id: 'owner', role: 'owner', canStartAgent: true, canManageTask: true, projectAccess: 'edit' }]);
  Object.assign(api, { listTeamTopicMutes: mutes, teamProjectMembers: roster,
    teamManagerSettings: vi.fn(async () => ({ workspaceId: 'team', repliesSupported: false, initiative: 'attentive' })) });
  await render(snapshot, scope, 'Inventar');
  expect(host.querySelector('.manager-moments')?.textContent).toContain('Inventar');
  expect(host.querySelector('.manager-moments')?.textContent).not.toContain('Shop');
  mutes.mockResolvedValueOnce(['Inventar']);
  await click('Frage prüfen');
  expect(host.querySelector('.manager-moments')).toBeNull();
  await render(snapshot, scope, 'Shop');
  roster.mockResolvedValueOnce([]);
  await click('Frage prüfen');
  expect(host.querySelector('.manager-moments')).toBeNull();
  expect(api.previewDeviceManager).not.toHaveBeenCalled();
  expect(api.startDeviceManager).not.toHaveBeenCalled();
});

it('still opens a verified source without a model when the daily allowance is exhausted', async () => {
  const { api, host, render } = await setup(false, { ...settings, attempts: settings.limit });
  const snapshot = structuredClone(board);
  snapshot.observedAt = new Date().toISOString();
  snapshot.recentMemberRuns = [{ runId: 'incident', cardId: 'Shop', actorId: 'agent', actorName: 'Kim',
    state: 'failed', updatedAt: snapshot.observedAt }];
  Object.assign(api, { listTeamTopicMutes: vi.fn(async () => []),
    teamProjectMembers: vi.fn(async () => [{ id: 'owner', role: 'owner', canStartAgent: true, canManageTask: true, projectAccess: 'edit' }]),
    teamManagerSettings: vi.fn(async () => ({ workspaceId: 'team', repliesSupported: false, initiative: 'attentive' })) });
  await render(snapshot);
  expect(host.querySelector('.manager-moments')?.textContent).not.toContain('Frage prüfen');
  await act(async () => host.querySelector<HTMLButtonElement>('.manager-moment-source')!.click());
  expect(api.onOpenCard).toHaveBeenCalledWith('Shop');
  expect(api.previewDeviceManager).not.toHaveBeenCalled();
  expect(api.startDeviceManager).not.toHaveBeenCalled();
});

it('drops delayed hint reads after switching account and project', async () => {
  const { api, host, render } = await setup();
  const snapshot = structuredClone(board);
  snapshot.observedAt = new Date().toISOString();
  snapshot.recentMemberRuns = [{ runId: 'incident', cardId: 'Shop', actorId: 'agent', actorName: 'Kim',
    state: 'failed', updatedAt: snapshot.observedAt }];
  let release!: () => void;
  const delayed = new Promise<string[]>(resolve => { release = () => resolve([]); });
  const mutes = vi.fn(async () => delayed);
  Object.assign(api, { listTeamTopicMutes: mutes,
    teamProjectMembers: vi.fn(async () => [{ id: 'owner', role: 'owner', canStartAgent: true, canManageTask: true, projectAccess: 'edit' }]),
    teamManagerSettings: vi.fn(async () => ({ workspaceId: 'team', repliesSupported: false, initiative: 'attentive' })) });
  await render(snapshot);
  expect(mutes).toHaveBeenCalledOnce();
  const replacement = { ...scope, memberId: 'other', projectId: 'other-project' };
  api.deviceManagerSettings.mockResolvedValueOnce({ ...settings, ...replacement });
  await render({ ...snapshot, cards: [], recentMemberRuns: [] }, replacement);
  await act(async () => release());
  expect(host.querySelector('.manager-moments')).toBeNull();
  expect(host.textContent).not.toContain('incident');
  expect(api.previewDeviceManager).not.toHaveBeenCalled();
});

it('shows the same numbered project facts before the user consents and removes them after a new run report', async () => {
  const { api, click, host, render } = await setup();
  api.previewDeviceManager.mockResolvedValueOnce({ ...projection,
    memory: [{ kind: 'failed', cards: [1], at: '2026-03-01T10:00:00.000Z' }] });
  await click('Vorschau ansehen');
  expect(host.querySelector('.device-manager-preview details')?.textContent).toContain('#1 · Lauf meldete Fehler · 2026-03-01 10:00:00 UTC');
  expect(api.startDeviceManager).not.toHaveBeenCalled();
  await render({ ...board, recentMemberRuns: [{ runId: 'another', actorId: 'owner', actorName: 'Ada', cardId: 'Shop',
    state: 'succeeded', updatedAt: board.observedAt, exitCode: 0 }] });
  expect(host.querySelector('.device-manager-preview')).toBeNull();
});

it('identifies active skill questions before selection without implicitly consenting to a specialist', async () => {
  const { api, click, host } = await setup();
  const criteria = ['Ist die Beschriftung auch bei schmaler Ansicht sichtbar?'];
  api.previewDeviceManager.mockResolvedValueOnce({ ...projection,
    specialists: [{ ...plan, task: { ...plan.task, criteria }, approval: 'review', automaticReason: 'named' }] });
  await click('Vorschau ansehen');
  expect(host.querySelector('.manager-skill-criteria')?.textContent).toContain(criteria[0]);
  expect(host.textContent).toContain('Nur die ausgewählten Fachprofile');
  expect(host.querySelectorAll('.manager-review-choices input:checked')).toHaveLength(0);
  await click('An den Agenten senden');
  expect(api.startDeviceManager.mock.calls[0]![0]).not.toHaveProperty('specialistApprovals');
  expect(api.startDeviceManager.mock.calls[0]![0]).not.toHaveProperty('specialistDecision');
});

it('shows a private editable manager draft and submits only the reviewed new task and source revision', async () => {
  const { api, click, host } = await setup();
  const insert = vi.fn(async () => ({ prerequisiteCardId: 'created', childCardId: 'Shop', revision: 3, action: 'add', repeated: false }));
  const acknowledge = vi.fn(async () => undefined);
  Object.assign(api, { teamBoard: vi.fn(async () => board), insertTeamCardBefore: insert, acknowledgeTeamCardCreate: acknowledge });
  api.startDeviceManager.mockResolvedValueOnce({ ...answer, draft: { kind: 'before', cardId: 'Shop', revision: 2, text: 'Preise abgleichen' } });
  await click('Vorschau ansehen');
  await click('An den Agenten senden');
  const title = host.querySelector<HTMLInputElement>('.manager-plan-action input')!;
  expect(title.value).toBe('Preise abgleichen');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(title, 'Einkaufspreise abgleichen');
    title.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await click('Änderung prüfen');
  expect(insert).not.toHaveBeenCalled();
  expect(host.textContent).toContain('Das Gespräch bleibt privat');
  await click('Aufgabe anlegen und verknüpfen');
  expect(insert).toHaveBeenCalledWith({ workspaceId: 'team', projectId: 'game', expectedMemberId: 'owner',
    childCardId: 'Shop', expectedChildRevision: 2, columnId: 'todo', title: 'Einkaufspreise abgleichen',
    confirmed: true, mutationId: expect.any(String) });
  expect(acknowledge).toHaveBeenCalledTimes(1);
  expect(api.postTeamProjectMessage).not.toHaveBeenCalled();
  expect(host.textContent).toContain('Aufgabe als Vorgänger angelegt');
});

it.each(['first', 'after', 'unconfirmed', 'account changed'] as const)(
  'keeps only verified prerequisite status when the updated board arrives %s', async mode => {
    const { api, click, host, render, button } = await setup();
    let finish!: () => void;
    const wait = new Promise<void>(resolve => { finish = resolve; });
    const insert = vi.fn(async () => {
      await wait;
      if (mode === 'unconfirmed') throw Error('Coordinator unavailable');
      return { prerequisiteCardId: 'new-card', childCardId: 'Shop', revision: 3, action: 'add', repeated: false };
    });
    const acknowledge = vi.fn(async () => undefined);
    Object.assign(api, { teamBoard: vi.fn(async () => board), insertTeamCardBefore: insert, acknowledgeTeamCardCreate: acknowledge });
    api.startDeviceManager.mockResolvedValueOnce({ ...answer,
      draft: { kind: 'before', cardId: 'Shop', revision: 2, text: 'Neue Aufgabe' } });
    await click('Vorschau ansehen');
    await click('An den Agenten senden');
    await click('Änderung prüfen');
    await click('Aufgabe anlegen und verknüpfen');
    if (mode === 'after') await act(async () => { finish(); });
    await render({ ...board, cards: [{ ...board.cards[0]!, revision: 3 }, board.cards[1]!,
      { ...board.cards[0]!, id: 'new-card', title: 'Neue Aufgabe' }] });
    expect(host.textContent).not.toContain(answer.answer);
    expect(host.textContent).not.toContain('Erstelle eine neue Vorschau');
    if (mode !== 'after') {
      expect(button('Vorschau ansehen').disabled).toBe(true);
      expect(host.textContent).not.toContain('Aufgabe als Vorgänger angelegt');
      if (mode === 'account changed') await render(board, { ...scope, memberId: 'another' });
      await act(async () => { finish(); });
    }
    if (mode === 'account changed') expect(host.textContent).not.toContain('new-card');
    else if (mode === 'unconfirmed') {
      expect(host.textContent).toContain('Bestätigung fehlt');
      expect(host.textContent).not.toContain('Aufgabe als Vorgänger angelegt');
      expect(acknowledge).not.toHaveBeenCalled();
    } else {
      expect(host.textContent).toContain('Aufgabe als Vorgänger angelegt · #new-card');
      await click('Zur Karte');
      expect(api.onOpenCard).toHaveBeenCalledExactlyOnceWith('new-card');
      expect(acknowledge).toHaveBeenCalledExactlyOnceWith({ workspaceId: scope.workspaceId, projectId: scope.projectId,
        expectedMemberId: scope.memberId, mutationId: expect.any(String), cardId: 'new-card' });
    }
    expect(api.startDeviceManager).toHaveBeenCalledOnce();
    expect(insert).toHaveBeenCalledOnce();
  });

it.each([
  ['de', 'Vorschau ansehen', 'An den Agenten senden', 'Das Ziel ist nicht eindeutig', 'Änderung prüfen', 'Aufgabe anlegen und verknüpfen'],
  ['en', 'View preview', 'Send to the agent', 'The target is unclear', 'Review change', 'Create and link task'],
  ['fr', 'Afficher l’aperçu', 'Envoyer à l’agent', 'La cible est ambiguë', 'Vérifier la modification', 'Créer et lier la tâche'],
  ['zh-CN', '查看预览', '发送给智能体', '目标不明确', '检查更改', '创建并关联任务'],
  ['ru', 'Открыть предпросмотр', 'Отправить агенту', 'Цель не определена', 'Проверить изменение', 'Создать и связать задачу'],
] as const)('requires an explicit card in %s, preserving the draft and submitting only the selected version',
  async (language, preview, send, clarification, review, confirm) => {
    const { api, click, host, render, button } = await setup(false, settings, language);
    const snapshot = structuredClone(board);
    const targetChoices = snapshot.cards.map((card, index) => {
      card.id = '123456-' + index;
      card.title = 'HUD';
      card.revision = 2 + index;
      return { cardId: card.id, revision: card.revision };
    });
    await render(snapshot);
    const insert = vi.fn(async () => ({ prerequisiteCardId: 'new', childCardId: '123456-1', revision: 4, action: 'add' }));
    Object.assign(api, { teamBoard: vi.fn(async () => snapshot), insertTeamCardBefore: insert,
      acknowledgeTeamCardCreate: vi.fn(async () => undefined) });
    api.startDeviceManager.mockResolvedValueOnce({ ...answer, references: ['123456-0'], proposals: [], targetChoices,
      draft: { kind: 'before', text: 'Restenergie' } });
    await click(preview);
    await click(send);
    const target = host.querySelector<HTMLSelectElement>('.manager-plan-action select')!;
    const text = host.querySelector<HTMLInputElement>('.manager-plan-action input')!;
    expect(target.value).toBe('');
    expect([...target.options].slice(1).map(item => item.text)).toEqual(['HUD · Offen · #123456-0', 'HUD · Offen · #123456-1']);
    expect(text.value).toBe('Restenergie');
    expect(host.querySelector('.manager-plan-action [role="status"]')?.textContent).toContain(clarification);
    expect(button(review).disabled).toBe(true);
    for (const id of ['123456-0', '123456-1']) {
      await act(async () => {
        target.value = id;
        target.dispatchEvent(new Event('change', { bubbles: true }));
      });
      expect(text.value).toBe('Restenergie');
    }
    await click(review);
    expect(insert).not.toHaveBeenCalled();
    expect(target.disabled).toBe(true);
    await click(confirm);
    expect(insert).toHaveBeenCalledTimes(1);
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({ childCardId: '123456-1', expectedChildRevision: 3,
      title: 'Restenergie', confirmed: true }));
    expect(api.postTeamProjectMessage).not.toHaveBeenCalled();
  });

it('does not silently select the sole remaining target when another revision is stale', async () => {
  const { api, click, host, button } = await setup();
  const submit = vi.fn();
  Object.assign(api, { proposeTeamCardPlanning: submit });
  api.startDeviceManager.mockResolvedValueOnce({ ...answer,
    targetChoices: [{ cardId: 'Shop', revision: 1 }, { cardId: 'Inventar', revision: 2 }],
    draft: { kind: 'supplement', text: 'Gamepad beachten' } });
  await click('Vorschau ansehen');
  await click('An den Agenten senden');
  const field = host.querySelector<HTMLSelectElement>('.manager-plan-action select')!;
  expect([...field.options].map(item => item.value)).toEqual(['', 'Inventar']);
  expect(field.value).toBe('');
  expect(button('Änderung prüfen').disabled).toBe(true);
  expect(submit).not.toHaveBeenCalled();
});

it('allows a named role and action separately and can return to manual without starting a call', async () => {
  const { host, api, click, button } = await setup();
  const policy = { roles: ['design'], actions: ['question'], calls: 1, seconds: 60, repeats: 0 } as const;
  const save = vi.fn(async () => ({ ...settings, delegation: { revision: 1, policy, used: 0, recent: [] } }));
  Object.assign(api, { saveDeviceManager: save });
  const open = () => act(async () => host.querySelector<HTMLButtonElement>('.manager-delegation button')!.click());
  await open();
  const inputs = host.querySelectorAll<HTMLInputElement>('.manager-delegation input');
  expect([...inputs].every(field => !field.checked)).toBe(true);
  await act(async () => inputs[0]!.click());
  expect(button('Für dieses Projekt erlauben').disabled).toBe(true);
  await act(async () => inputs[2]!.click());
  await click('Für dieses Projekt erlauben');
  expect(save).toHaveBeenCalledExactlyOnceWith({ ...scope, expectedRevision: 1, agentId: settings.agentId,
    delegation: { confirmed: true, revision: 0, policy } });
  await open();
  await click('Auf manuell umstellen');
  expect(save).toHaveBeenLastCalledWith({ ...scope, expectedRevision: 1, agentId: settings.agentId,
    delegation: { confirmed: true, revision: 1, policy: null } });
  expect(api.startDeviceManager).not.toHaveBeenCalled();
});

it.each(['confirmed', 'new run', 'changed member'])('only offers the specialist question to the reviewed run (%s)', async mode => {
  const { api, click, host, render } = await setup();
  const snapshot = structuredClone(board);
  const run = { runId: 'running-1', actorId: 'worker', actorName: 'Jo', state: 'running' as const,
    updatedAt: snapshot.observedAt, stopRequestedAt: null };
  Object.assign(snapshot.cards[0]!, { memberRun: run, nextStep: 'Private next step',
    supplement: { runId: run.runId, state: 'available' } });
  const fresh = structuredClone(snapshot);
  if (mode === 'changed member') fresh.cards[0]!.memberRun!.actorId = 'other';
  await render(snapshot);
  const send = vi.fn(async (command: { requestId?: string }) => ({ ...command, requestId: command.requestId ?? 'sample',
    state: 'offered', actorId: run.actorId, senderId: scope.memberId, text: reply.question, createdAt: snapshot.observedAt }));
  Object.assign(api, { teamBoard: vi.fn(async () => fresh), teamRunSupplement: send });
  api.startDeviceManager.mockResolvedValueOnce({ ...answer, specialists: [{ ...reply,
    sourceRunId: mode === 'new run' ? 'older-run' : run.runId, cardRevision: 2 }] });
  await click('Vorschau ansehen');
  await click('An den Agenten senden');
  const follow = host.querySelector<HTMLButtonElement>('.manager-follow-question');
  if (mode === 'new run') {
    expect(follow).toBeNull();
    expect(send).not.toHaveBeenCalled();
    return;
  }
  await act(async () => follow!.click());
  expect(host.querySelector<HTMLSelectElement>('.manager-plan-action select')!.disabled).toBe(true);
  await click('Änderung prüfen');
  expect(host.querySelector('.manager-plan-action')!.textContent).toContain(reply.question);
  expect(send).not.toHaveBeenCalled();
  await click('Bitte an Mitglied senden');
  if (mode === 'confirmed') expect(send.mock.calls[0]![0]).toEqual({ workspaceId: 'team', projectId: 'game',
    expectedMemberId: 'owner', cardId: 'Shop', runId: run.runId, actorId: run.actorId, action: 'offer',
    requestId: expect.any(String), revision: 2, text: reply.question, confirmed: true });
  else expect(send).not.toHaveBeenCalled();
  expect(api.postTeamProjectMessage).not.toHaveBeenCalled();
});

it.each(['confirmed', 'changed', 'stopped'])('previews exactly the single-run request and binds its recipient (%s)', async mode => {
  const { api, click, host, render } = await setup();
  const snapshot = structuredClone(board);
  const run = { runId: 'running-1', actorId: 'worker', actorName: 'Jo', state: 'running' as const,
    updatedAt: snapshot.observedAt, stopRequestedAt: null };
  Object.assign(snapshot.cards[0]!, { memberRun: run, nextStep: 'Not for transmission',
    supplement: { runId: run.runId, state: 'available' } });
  const fresh = structuredClone(snapshot);
  if (mode === 'changed') fresh.cards[0]!.memberRun!.actorId = 'other';
  if (mode === 'stopped') fresh.cards[0]!.memberRun!.stopRequestedAt = snapshot.observedAt;
  await render(snapshot);
  const text = 'Markiere leere Felder rot';
  const propose = vi.fn();
  const send = vi.fn(async (command: { requestId?: string }) => ({ ...command, requestId: command.requestId ?? 'sample',
    state: 'offered', actorId: run.actorId, senderId: scope.memberId, text, createdAt: snapshot.observedAt }));
  Object.assign(api, { teamBoard: vi.fn(async () => fresh), teamRunSupplement: send, proposeTeamCardPlanning: propose });
  api.startDeviceManager.mockResolvedValueOnce({ ...answer,
    draft: { kind: 'supplement', cardId: 'Shop', revision: 2, text } });
  await click('Vorschau ansehen');
  await click('An den Agenten senden');
  const toggle = host.querySelector<HTMLInputElement>('.run-supplement-choice input')!;
  expect(toggle.checked).toBe(false);
  await act(async () => toggle.click());
  await click('Änderung prüfen');
  const preview = host.querySelector('.manager-plan-action')!.textContent!;
  expect(preview).toContain(text);
  expect(preview).toContain('Jo');
  expect(preview).not.toContain('Not for transmission');
  expect(send).not.toHaveBeenCalled();
  await click('Bitte an Mitglied senden');
  if (mode !== 'confirmed') expect(send).not.toHaveBeenCalled();
  else {
    expect(send.mock.calls[0]![0]).toEqual({ workspaceId: 'team', projectId: 'game', expectedMemberId: 'owner',
      cardId: 'Shop', runId: 'running-1', actorId: 'worker', action: 'offer', requestId: expect.any(String),
      revision: 2, text, confirmed: true });
    expect(host.querySelector('.team-run-supplement')?.textContent).toContain('Freigabe des Mitglieds offen');
  }
  expect(propose).not.toHaveBeenCalled();
  expect(api.postTeamProjectMessage).not.toHaveBeenCalled();
});

it('preserves the next step when preparing an addition, never publishing the private question or claiming delivery', async () => {
  const { api, click, host, render } = await setup();
  const snapshot = structuredClone(board);
  Object.assign(snapshot.cards[0]!, { runningSince: '2026-03-01T10:00:00Z', planningArea: 'UI', nextStep: 'Ansicht prüfen' });
  await render(snapshot);
  const submit = vi.fn(async (command: object) => ({ request: { ...command, id: 'suggestion', authorId: 'owner', status: 'pending' } }));
  Object.assign(api, { teamBoard: vi.fn(async () => snapshot), proposeTeamCardPlanning: submit });
  api.startDeviceManager.mockResolvedValueOnce({ ...answer, draft: { kind: 'supplement', cardId: 'Shop', revision: 2, text: 'Tastatur beachten' } });
  await click('Vorschau ansehen');
  await click('An den Agenten senden');
  await click('Änderung prüfen');
  expect(host.textContent).toContain('Ansicht prüfen · Tastatur beachten');
  expect(submit).not.toHaveBeenCalled();
  await click('Vorschlag einreichen');
  expect(submit).toHaveBeenCalledWith({ workspaceId: 'team', projectId: 'game', expectedMemberId: 'owner',
    cardId: 'Shop', baseRevision: 2, planningArea: 'UI', nextStep: 'Ansicht prüfen · Tastatur beachten',
    rationale: 'Ergänzung zum Auftrag', mutationId: expect.any(String) });
  expect(host.textContent).toContain('Keine Zustellung an den Agenten');
  expect(api.postTeamProjectMessage).not.toHaveBeenCalled();
});

it('cancels the confirmed insertion when the target changed during the private draft', async () => {
  const { api, click, host } = await setup();
  const insert = vi.fn();
  Object.assign(api, { teamBoard: vi.fn(async () => ({ ...board, cards: [{ ...board.cards[0], revision: 3 }] })),
    insertTeamCardBefore: insert });
  api.startDeviceManager.mockResolvedValueOnce({ ...answer, draft: { kind: 'before', cardId: 'Shop', revision: 2, text: 'Preis' } });
  await click('Vorschau ansehen');
  await click('An den Agenten senden');
  await click('Änderung prüfen');
  await click('Aufgabe anlegen und verknüpfen');
  expect(insert).not.toHaveBeenCalled();
  expect(host.querySelector('.manager-plan-action [role="alert"]')?.textContent).toContain('Kartenstand');
});

it('does not apply a private plan after accepting the same appointment on this device again', async () => {
  const deputy = { id: 'temporary', deputyId: scope.memberId, deputyName: 'Jo', ownerId: 'original',
    ownerName: 'Sam', expiresAt: Date.now() + 60_000, active: true };
  const { api, click } = await setup(false, { ...settings, deputy, assignmentRevision: 2 });
  const insert = vi.fn();
  Object.assign(api, { teamBoard: vi.fn(async () => board), insertTeamCardBefore: insert });
  api.previewDeviceManager.mockResolvedValueOnce({ ...projection, deputy, assignmentRevision: 2 });
  api.startDeviceManager.mockResolvedValueOnce({ ...answer,
    draft: { kind: 'before', cardId: 'Shop', revision: 2, text: 'Preis' } });
  await click('Vorschau ansehen');
  await click('An den Agenten senden');
  await click('Änderung prüfen');
  api.deviceManagerSettings.mockResolvedValueOnce({ ...settings, deputy, assignmentRevision: 4 });
  await click('Aufgabe anlegen und verknüpfen');
  expect(insert).not.toHaveBeenCalled();
});

it('opens the current joint review only for a referenced group and refreshes the group before showing evidence', async () => {
  const { api, click, host, render } = await setup();
  const snapshot = structuredClone(board);
  snapshot.cards.forEach(card => { card.coordination = { id: 'group-' + card.id, openQuestions: 0 }; });
  const descriptor = Object.getOwnPropertyDescriptors(HTMLDialogElement.prototype);
  Object.assign(HTMLDialogElement.prototype, { showModal() {}, close() {} });
  onTestFinished(() => {
    for (const key of ['showModal', 'close']) if (descriptor[key]) Object.defineProperty(HTMLDialogElement.prototype, key, descriptor[key]!);
    else Reflect.deleteProperty(HTMLDialogElement.prototype, key);
  });
  Object.assign(api, { teamJointOverview: vi.fn() });
  await render(snapshot);
  await click('Vorschau ansehen');
  await click('An den Agenten senden');
  expect(host.querySelector('.manager-plan-action')?.textContent).not.toContain('Inventar');
  api.teamManagerCoordination.mockClear();
  await click('Gemeinsame Ergebnisse prüfen · Shop');
  expect(api.teamManagerCoordination).toHaveBeenCalledWith({ workspaceId: 'team', projectId: 'game', expectedMemberId: 'owner' });
  expect(document.querySelector('dialog')).not.toBeNull();
  await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="Ergebnisse schließen"]')!.click());
  expect(document.querySelector('dialog')).toBeNull();
});

it('shows per-call input, output and cached subsets, with a consultation total separate from the quota', async () => {
  const { host, api, click } = await setup();
  const security = { ...plan, reviewer: { ...plan.reviewer, name: 'Kim' }, task: { ...plan.task, role: 'disclosure' as const } };
  api.previewDeviceManager.mockResolvedValueOnce({ ...projection, specialists: [
    { ...plan, approval: 'one' }, { ...security, approval: 'two' },
  ] });
  api.startDeviceManager.mockResolvedValueOnce({ ...answer, attempts: 4,
    managerTokens: { inputTokens: 812, cachedInputTokens: 512, outputTokens: 35 },
    specialists: [
      { ...reply, tokens: { inputTokens: 300, cachedInputTokens: 0, outputTokens: 19 } },
      { ...reply, ...security, tokens: { inputTokens: 204, cachedInputTokens: 80, outputTokens: 12 } },
    ] });
  await click('Vorschau ansehen');
  for (const input of host.querySelectorAll<HTMLInputElement>('.manager-review-choices input')) {
    await act(async () => input.click());
  }
  expect(host.querySelector('.manager-usage')).toBeNull();
  await click('An den Agenten senden');
  const usage = host.querySelector<HTMLDetailsElement>('.device-manager-answer .manager-usage')!;
  expect(usage.open).toBe(false);
  expect(usage.querySelector('summary')?.textContent).toBe('Gemeldeter Tokenverbrauch · 1.382 Token');
  await act(async () => usage.querySelector('summary')!.click());
  expect(usage.open).toBe(true);
  expect([...usage.querySelectorAll('dt')].map(el => el.textContent)).toEqual([
    'Design · Anja', 'Datenschutz und Sicherheit · Kim', 'Team-Manager · Lou', 'Gesamte Beratung',
  ]);
  expect([...usage.querySelectorAll('dd')].map(el => el.textContent)).toEqual([
    '319 Token · 300 Eingabe · 19 Ausgabe · 0 aus Cache · 300 ohne Cache',
    '216 Token · 204 Eingabe · 12 Ausgabe · 80 aus Cache · 124 ohne Cache',
    '847 Token · 812 Eingabe · 35 Ausgabe · 512 aus Cache · 300 ohne Cache',
    '1.382 Token · 1.316 Eingabe · 66 Ausgabe · 592 aus Cache · 724 ohne Cache',
  ]);
  expect(usage.textContent).not.toMatch(/[€$]/);
  await click('Rückfrage im Chat vorbereiten');
  expect(api.onPrepareReply).toHaveBeenCalledExactlyOnceWith('Auswahl · ' + reply.question,
    { agentId: settings.agentId, revision: settings.revision, current: expect.any(Function) });
  expect(api.startDeviceManager).toHaveBeenCalledTimes(1);
  expect(api.postTeamProjectMessage).not.toHaveBeenCalled();
});

it('never fills in missing counts and qualifies the subtotal and its cache coverage', async () => {
  const { host, api, click } = await setup();
  api.previewDeviceManager.mockResolvedValueOnce({ ...projection, specialists: [
    { ...plan, approval: 'one' }, { ...plan, task: { ...plan.task, role: 'disclosure' }, approval: 'two' },
  ] });
  api.startDeviceManager.mockResolvedValueOnce({ ...answer, attempts: 3,
    managerTokens: { inputTokens: 111, cachedInputTokens: null, outputTokens: 15 },
    specialists: [{ ...reply, tokens: { inputTokens: 123, cachedInputTokens: 51, outputTokens: 9 } },
      { ...reply, task: { ...reply.task, role: 'disclosure' } }] });
  await click('Vorschau ansehen');
  for (const input of host.querySelectorAll<HTMLInputElement>('.manager-review-choices input')) {
    await act(async () => input.click());
  }
  await click('An den Agenten senden');
  const usage = host.querySelector('.manager-usage')!;
  expect(usage.querySelector('summary')?.textContent).toBe('Gemeldeter Tokenverbrauch · 2 von 3 Messungen');
  expect(usage.textContent).toContain('Tokenverbrauch unbekannt');
  expect(usage.textContent).toContain('126 Token · 111 Eingabe · 15 Ausgabe · Cache unbekannt');
  expect(usage.textContent).toContain('Teilsumme');
  expect(usage.textContent).toContain('258 Token für 2 von 3 Läufen');
  expect(usage.textContent).toContain('Cache für 1 von 2 Messungen bekannt · 51 aus Cache · 72 ohne Cache');
  expect(usage.textContent).not.toMatch(/Gesamte Beratung|\b0 (?:aus Cache|ohne Cache|Token)/);
  await click('Vorschau ansehen');
  await click('An den Agenten senden');
  expect(host.querySelector('.manager-usage summary')?.textContent).toBe('Tokenverbrauch unbekannt');
  expect(host.querySelector('.manager-usage')?.textContent).not.toMatch(/\d/);
});

it('shows who owns the card and the next step, opts in to one role only and prepares a question without posting', async () => {
  const { api, click, host } = await setup();
  api.previewDeviceManager.mockResolvedValueOnce({ ...projection, attempts: 3, specialists: [
    { ...plan, approval: 'design-grant' }, { ...plan, approval: 'security-grant', task: { ...plan.task, role: 'disclosure' } },
  ] });
  api.startDeviceManager.mockResolvedValueOnce({ ...answer, attempts: 5, specialists: [reply] });
  await click('Vorschau ansehen');
  const choices = [...host.querySelectorAll<HTMLInputElement>('.manager-review-choices input')];
  expect(choices.map(input => input.checked)).toEqual([false, false]);
  expect(host.textContent).toContain('Zugewiesen an Sam');
  expect(host.textContent).toContain('Zuerst den ausstehenden Vorgänger klären.');
  expect(host.textContent).not.toContain('design-grant');
  await act(async () => choices[0]!.click());
  expect(choices[1]!.disabled).toBe(true);
  expect(host.textContent).toContain('2 Anfragen inkl. Manager');
  expect(api.startDeviceManager).not.toHaveBeenCalled();
  await click('An den Agenten senden');
  expect(api.startDeviceManager).toHaveBeenCalledExactlyOnceWith({ ...scope, question, approval: projection.approval,
    confirmed: true, specialistApprovals: ['design-grant'] });
  const result = host.querySelector('.manager-review-results');
  expect(result?.textContent).toContain('Anja');
  expect(result?.textContent).toContain(reply.question);
  await click('Auswahl');
  await click('Vorgänger öffnen');
  expect(api.onOpenCard.mock.calls).toEqual([['Shop'], ['Inventar']]);
  await click('Rückfrage im Chat vorbereiten');
  expect(api.onPrepareReply).toHaveBeenCalledExactlyOnceWith('Auswahl · ' + reply.question,
    { agentId: settings.agentId, revision: settings.revision, current: expect.any(Function) });
  expect(api.postTeamProjectMessage).not.toHaveBeenCalled();
  expect(api.saveTeamCoordination).not.toHaveBeenCalled();
});

it('shows the automatic decision and cost ceiling, keeping the whole sequence stoppable', async () => {
  const { api, click, host } = await setup();
  api.previewDeviceManager.mockResolvedValueOnce({ ...projection, specialistDecision: 'once',
    specialists: [{ ...plan, approval: 'one', automaticReason: 'named' },
      { ...plan, task: { ...plan.task, role: 'disclosure' }, approval: 'two' }] });
  let reject!: (e: Error) => void;
  api.startDeviceManager.mockImplementationOnce(() => new Promise((_, no) => { reject = no; }));
  await click('Vorschau ansehen');
  const controls = [...host.querySelectorAll<HTMLInputElement>('.manager-review-choices input')];
  expect(host.textContent).toContain('Manager entscheidet nach Bedarf');
  expect(host.textContent).toContain('Die Frage nennt diese Karte');
  expect(host.textContent).toContain('Höchstens 2 Anfragen inkl. Manager');
  expect(controls.map(c => c.checked)).toEqual([false, false, false]);
  await act(async () => controls[0]!.click());
  expect(controls.map(c => c.checked)).toEqual([true, true, false]);
  expect(controls[2]!.disabled).toBe(true);
  expect(api.startDeviceManager).not.toHaveBeenCalled();
  await click('An den Agenten senden');
  expect(api.startDeviceManager).toHaveBeenCalledExactlyOnceWith({ ...scope, question, approval: projection.approval,
    confirmed: true, specialistDecision: 'once' });
  expect(host.textContent).toContain('Fachfragen und Managerantwort angefordert');
  await click('Anhalten');
  expect(api.stopDeviceManager).toHaveBeenCalledExactlyOnceWith(scope);
  await act(async () => reject(new Error('DEVICE_MANAGER_CANCELLED')));
  expect(host.textContent).toContain('Anfrage abgebrochen');
});

it('forgets specialist grants on edit and avoids offering the question in an unrelated card discussion', async () => {
  const { api, click, render, host } = await setup();
  await render(board, scope, 'Inventar');
  api.previewDeviceManager.mockResolvedValue({ ...projection, focus: { cardId: 'Inventar', revision: 2 },
    focusSources: [{ cardId: 'Inventar', revision: 2 }],
    specialists: [{ ...plan, approval: 'fresh' }] });
  await click('Vorschau ansehen');
  const choose = () => host.querySelector<HTMLInputElement>('.manager-review-choices input')!;
  await act(async () => choose().click());
  await click('Frage ändern');
  await click('Vorschau ansehen');
  expect(choose().checked).toBe(false);
  await act(async () => choose().click());
  api.startDeviceManager.mockResolvedValueOnce({ ...answer, specialists: [reply] });
  await click('An den Agenten senden');
  expect(host.textContent).toContain(reply.question);
  expect(host.textContent).not.toContain('Rückfrage im Chat vorbereiten');
  expect(api.onPrepareReply).not.toHaveBeenCalled();
});

it('keeps earlier advice local to the same view and board, with no replay or draft action for previous turns', async () => {
  const { host, api, click, change, render } = await setup();
  const focus = { cardId: 'Shop', revision: 2 };
  await render(board, scope, 'Shop');
  const question = host.querySelector('textarea')!.value;
  api.previewDeviceManager.mockResolvedValueOnce({ ...projection, focus, focusSources: [focus], question, specialists: [{ ...plan, approval: 'one' }] });
  api.startDeviceManager.mockResolvedValueOnce({ ...answer, managerTokens: { inputTokens: 233, outputTokens: 23, cachedInputTokens: null },
    specialists: [{ ...reply, requestId: 'consultation-id',
    finishedAt: '2026-03-01T10:00:00Z', cardRevision: 2, reviewer: { ...plan.reviewer, profileRole: 'design' } }] });
  await click('Vorschau ansehen');
  expect(api.previewDeviceManager).toHaveBeenCalledWith({ ...scope, focus, question, descriptions: true });
  await act(async () => host.querySelector<HTMLInputElement>('.manager-review-choices input')!.click());
  await click('An den Agenten senden');
  expect(api.startDeviceManager).toHaveBeenCalledWith({ ...scope, focus, question, approval: 'proof', confirmed: true,
    specialistApprovals: ['one'] });
  expect(host.textContent).toContain('Profilrolle Design');
  await change('textarea', 'Was ist als Nächstes offen?');
  const history = host.querySelector('.manager-consultations');
  expect(history?.textContent).not.toContain(reply.question);
  expect(host.querySelector('.manager-usage')).toBeNull();
  await click('Frühere Beratungen in dieser Ansicht · 1');
  expect(api.deviceManagerSettings).toHaveBeenLastCalledWith(scope);
  expect(history?.textContent).toContain(reply.question);
  expect(history?.textContent).toContain('Anfrage #consulta');
  expect(history?.querySelector('.manager-usage')?.textContent).toContain('256 Token für 1 von 2 Läufen');
  expect(history?.textContent).not.toContain('im Chat vorbereiten');
  await click('Vorschau ansehen');
  expect(api.previewDeviceManager).toHaveBeenLastCalledWith({ ...scope, focus, question: 'Was ist als Nächstes offen?', descriptions: true });
  expect(api.onPrepareReply).not.toHaveBeenCalled();
  expect(api.postTeamProjectMessage).not.toHaveBeenCalled();
  await render({ ...board, cards: board.cards.map(card => ({ ...card, revision: 3 })) }, scope, 'Shop');
  expect(host.textContent).not.toContain(reply.question);
  expect(host.querySelector('.manager-usage')).toBeNull();
});

it('rechecks access before exposing earlier advice and forgets it on denial without another model call', async () => {
  const { host, api, click, change } = await setup();
  await click('Vorschau ansehen');
  await click('An den Agenten senden');
  await change('textarea', 'Weitere Frage?');
  expect(host.textContent).not.toContain(answer.answer);
  api.deviceManagerSettings.mockRejectedValueOnce(new Error('DEVICE_MANAGER_DENIED private'));
  await click('Frühere Beratungen in dieser Ansicht · 1');
  expect(host.textContent).not.toContain(answer.answer);
  expect(host.querySelector('.manager-consultations')).toBeNull();
  expect(api.startDeviceManager).toHaveBeenCalledTimes(1);
  expect(api.postTeamProjectMessage).not.toHaveBeenCalled();
});

it('retains the private answer until the user deliberately changes their profile', async () => {
  const { api, click, host } = await setup();
  const discard = vi.fn(() => false);
  vi.stubGlobal('confirm', discard);
  await click('Vorschau ansehen');
  await click('An den Agenten senden');
  await click('Profil ändern');
  expect(discard).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('Profilwechsel'));
  expect(host.querySelector('.device-manager-answer')?.textContent).toContain(answer.answer);
  discard.mockReturnValue(true);
  await click('Profil ändern');
  expect(host.querySelector('.device-manager-answer')).toBeNull();
  expect(host.querySelector('.device-manager-profile select')).toBeTruthy();
  expect(api.startDeviceManager).toHaveBeenCalledOnce();
  expect(api.saveDeviceManager).not.toHaveBeenCalled();
  expect(api.postTeamProjectMessage).not.toHaveBeenCalled();
});

it('keeps selection, preview, model use, and publishing a team agreement separate', async () => {
  const { api, click, change, host } = await setup();
  expect(api.deviceManagerSettings).toHaveBeenCalledWith(scope);
  expect(api.startDeviceManager).not.toHaveBeenCalled();
  await click('Profil ändern');
  await change('select', 'other');
  expect(api.saveDeviceManager).not.toHaveBeenCalled();
  expect(host.querySelector('textarea')).toBeNull();
  await click('Als Manager festlegen');
  expect(api.saveDeviceManager).toHaveBeenCalledExactlyOnceWith({ ...scope, expectedRevision: 1, agentId: 'other' });
  expect(api.previewDeviceManager).not.toHaveBeenCalled();
  expect(api.postTeamProjectMessage).not.toHaveBeenCalled();
  expect(api.saveTeamCoordination).not.toHaveBeenCalled();
});

it('previews the precise projection, binds consent to it, and requires explicit confirmation to share', async () => {
  const { api, click, host, render } = await setup(true);
  await click('Vorschau ansehen');
  expect(api.previewDeviceManager).toHaveBeenCalledExactlyOnceWith({ ...scope, question, descriptions: true });
  expect(host.querySelector('.device-manager-preview')?.textContent).toContain('Auswahl');
  expect(host.querySelector('.device-manager-preview')?.textContent).not.toContain('Shop');
  expect(host.textContent).toContain('Teil des Projekts');
  expect(host.textContent).not.toContain(projection.approval);
  await render({ ...board, observedAt: '2026-03-01T10:01:00Z' });
  expect(api.startDeviceManager).not.toHaveBeenCalled();
  await click('An den Agenten senden');
  expect(api.startDeviceManager).toHaveBeenCalledExactlyOnceWith({ ...scope, question, approval: projection.approval, confirmed: true });
  expect(host.textContent).toContain(answer.answer);
  expect(host.querySelectorAll('.manager-items > li')).toHaveLength(1);
  expect(host.textContent).toContain('Gleiche Daten.');
  expect(host.textContent).not.toContain('An den Agenten senden');
  expect(host.textContent).toContain('1 von 5');
  await act(async () => host.querySelector<HTMLButtonElement>('.device-manager-sources button')!.click());
  expect(api.onOpenCard).toHaveBeenCalledExactlyOnceWith('Shop');
  await click('Vorschlag prüfen');
  expect(api.postTeamProjectMessage).not.toHaveBeenCalled();
  expect(api.saveTeamCoordination).not.toHaveBeenCalled();
  await click('Absprache bestätigen');
  expect(api.saveTeamCoordination).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    agreement: answer.proposals[0]!.agreement, cardIds: ['Shop', 'Inventar'], expectedCards: { Shop: 2, Inventar: 2 },
  }));
  expect(host.textContent).not.toContain(answer.answer);
});

it('invalidates preview on edited question, card revision or project pause, but leaves the question editable', async () => {
  const { api, click, host, render, change } = await setup();
  await click('Vorschau ansehen');
  await click('Frage ändern');
  await change('textarea', 'Was ist offen?');
  expect(host.querySelector('.device-manager-preview')).toBeNull();
  api.previewDeviceManager.mockResolvedValueOnce({ ...projection, question: 'Was ist offen?' });
  await click('Vorschau ansehen');
  expect(api.previewDeviceManager).toHaveBeenLastCalledWith({ ...scope, question: 'Was ist offen?', descriptions: true });
  await render({ ...board, cards: board.cards.map(c => ({ ...c, revision: 3 })) });
  expect(host.textContent).toContain('Kartenstand hat sich geändert');
  expect(host.textContent).not.toContain('An den Agenten senden');
  expect(host.querySelector('textarea')?.value).toBe('Was ist offen?');
  await render({ ...board, projectPauseState: 'paused' });
  expect(host.textContent).toContain('Projektpause');
  expect(host.querySelector('textarea')).toBeNull();
  expect(api.startDeviceManager).not.toHaveBeenCalled();
});

it('cancels on identity change and never displays an old answer under another member', async () => {
  const { api, click, render, host } = await setup();
  let resolve!: (answer: DeviceManagerAnswer) => void;
  api.startDeviceManager.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  await click('Vorschau ansehen');
  await click('An den Agenten senden');
  await render(board, { ...scope, memberId: 'other' });
  expect(api.stopDeviceManager).toHaveBeenCalledExactlyOnceWith(scope);
  await act(async () => resolve(answer));
  expect(host.textContent).not.toContain(answer.answer);
  expect(host.querySelector('textarea')).toBeNull();
  expect(api.saveTeamCoordination).not.toHaveBeenCalled();
});

it('offers a scoped stop and hides raw transport errors and consumed confirmations', async () => {
  const { api, click, host, button } = await setup();
  let reject!: (e: Error) => void;
  api.startDeviceManager.mockImplementationOnce(() => new Promise((_, no) => { reject = no; }));
  await click('Vorschau ansehen');
  await click('An den Agenten senden');
  await click('Anhalten');
  expect(api.stopDeviceManager).toHaveBeenCalledExactlyOnceWith(scope);
  expect(button('Anhalten').disabled).toBe(true);
  await act(async () => reject(new Error('DEVICE_MANAGER_CANCELLED private-trace')));
  expect(host.textContent).toContain('Anfrage abgebrochen');
  expect(host.textContent).not.toContain('private-trace');
  expect(host.textContent).not.toContain('An den Agenten senden');
  expect(api.postTeamProjectMessage).not.toHaveBeenCalled();
});

it('ignores a stale profile, empty result or refused preview and never leaks details', async () => {
  const { api, click, host } = await setup();
  api.previewDeviceManager.mockResolvedValueOnce({ ...projection, agentId: 'other' })
    .mockRejectedValueOnce(new Error('DEVICE_MANAGER_EMPTY internal details'))
    .mockRejectedValueOnce(new Error('DEVICE_MANAGER_DENIED private trace'));
  await click('Vorschau ansehen');
  expect(host.textContent).toContain('abgelaufen');
  await click('Vorschau ansehen');
  expect(host.textContent).toContain('Lege zuerst eine Karte');
  await click('Vorschau ansehen');
  expect(host.querySelector('.device-manager select')).toBeNull();
  expect(host.textContent).not.toMatch(/internal details|private trace/);
  expect(api.startDeviceManager).not.toHaveBeenCalled();
});

it('allows refreshing the rolling limit in place without submitting a question', async () => {
  const {api, button, click} = await setup(false, { ...settings, attempts: 5 });
  expect(button('Vorschau ansehen').disabled).toBe(true);
  api.deviceManagerSettings.mockResolvedValueOnce({ ...settings, attempts: 4 });
  await click('Limit aktualisieren');
  expect(button('Vorschau ansehen').disabled).toBe(false);
  expect(api.startDeviceManager).not.toHaveBeenCalled();
});

it('formats the private answer without changing or sharing its raw text', async () => {
  const { api, click, host } = await setup();
  const raw = '**Vorschlag** für `Inventar`';
  const result = { ...answer, answer: raw };
  api.startDeviceManager.mockResolvedValueOnce(result);
  await click('Vorschau ansehen');
  await click('An den Agenten senden');
  const content = host.querySelector('.device-manager-answer [role="status"]');
  expect(content?.querySelector('strong')?.textContent).toBe('Vorschlag');
  expect(content?.querySelector('code')?.textContent).toBe('Inventar');
  expect(result.answer).toBe(raw);
  expect(api.postTeamProjectMessage).not.toHaveBeenCalled();
});

it.each(['unrelated', 'deleted', 'restored', 'dependency', 'peer', 'reassigned', 'general'])(
  'keeps a pending specialist result only for the same topic and verified sources (%s)', async mode => {
    const { api, click, render, host } = await setup();
    const snapshot = structuredClone(board);
    const focus = { cardId: 'Shop', revision: 2 };
    const topic = mode === 'general' ? undefined : focus.cardId;
    const linked = mode === 'dependency' || mode === 'peer';
    if (mode === 'dependency') snapshot.cards[0]!.runGate = { cardId: 'Shop', canStart: false, dependencies: [
      { prerequisiteCardId: 'Inventar', status: 'blocked', source: 'manual', runId: null, detail: 'Waiting' },
    ] };
    if (mode === 'peer') snapshot.cards.forEach(card => { card.coordination = { id: 'group', openQuestions: 0 }; });
    await render(snapshot, scope, topic);
    const question = host.querySelector('textarea')!.value;
    const peer = { cardId: 'Inventar', revision: 2 };
    const cards = linked ? [...projection.cards, { ...projection.cards[0]!, number: 2, title: 'Inventar' }] : projection.cards;
    api.previewDeviceManager.mockResolvedValueOnce({ ...projection, cards, question, specialists: [{ ...plan, approval: 'one' }],
      ...(topic && { focus, focusSources: linked ? [focus, peer] : [focus] }) });
    await click('Vorschau ansehen');
    await act(async () => host.querySelector<HTMLInputElement>('.manager-review-choices input')!.click());
    let finish!: (value: DeviceManagerAnswer) => void;
    api.startDeviceManager.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await click('An den Agenten senden');
    const next = structuredClone(snapshot);
    if (mode === 'deleted' || mode === 'restored') next.cards.shift();
    else if (mode === 'reassigned') next.cards[0]!.assigneeMemberId = 'somebody';
    else next.cards[1]!.revision++;
    await render(next, scope, topic);
    if (mode === 'restored') await render(snapshot, scope, topic);
    await act(async () => finish({ ...answer, proposals: [], specialists: [{ ...reply, prerequisiteId: undefined }],
      managerTokens: { inputTokens: 110, outputTokens: 13, cachedInputTokens: null } }));
    expect(api.startDeviceManager).toHaveBeenCalledOnce();
    if (mode !== 'unrelated') {
      expect(host.textContent).not.toContain(reply.observation);
      expect(host.textContent).not.toContain(answer.answer);
      expect(host.querySelector('.manager-consultations')).toBeNull();
    } else {
      expect(host.textContent).toContain(reply.observation);
      expect(host.textContent).toContain(answer.answer);
      expect(host.querySelector('.manager-usage')?.textContent).toContain('123 Token');
      await render({ ...next, cards: [next.cards[1]!] }, scope, topic);
      expect(host.textContent).not.toContain(answer.answer);
      expect(host.querySelector('.manager-usage')).toBeNull();
    }
  });

it.each([undefined, { cardId: 'Shop', revision: 1 }, { cardId: 'Inventar', revision: 2 }])(
  'refuses a focused preview without matching source evidence (%o)', async source => {
    const { api, click, render, host } = await setup();
    await render(board, scope, 'Shop');
    api.previewDeviceManager.mockResolvedValueOnce({ ...projection, focus: { cardId: 'Shop', revision: 2 },
      focusSources: source && [source] });
    await click('Vorschau ansehen');
    expect(host.querySelector('.device-manager-preview')).toBeNull();
    expect(api.startDeviceManager).not.toHaveBeenCalled();
  });

it.each([
  ['de', 'vertritt', 'Nachtrag direkt schreiben', 'Änderung prüfen'],
  ['en', 'is covering for', 'Write a run request', 'Review change'],
  ['fr', 'remplace', 'Rédiger une demande', 'Vérifier la modification'],
  ['zh-CN', '正在代理', '直接填写补充请求', '检查更改'],
  ['ru', 'замещает', 'Написать дополнение', 'Проверить изменение'],
] as const)('shows who is covering and the direct request in %s', async (language, role, write, preview) => {
  const deputy = { id: 'temporary', deputyId: scope.memberId, deputyName: 'Jo', ownerId: 'original',
    ownerName: 'Sam', expiresAt: Date.now() + 60_000, active: true };
  const { host, api, render, click, button } = await setup(false, { ...settings, deputy, assignmentRevision: 2 }, language);
  const snapshot = structuredClone(board);
  const run = { runId: 'run', actorId: 'worker', actorName: 'Alex', state: 'running' as const,
    updatedAt: snapshot.observedAt, stopRequestedAt: null };
  Object.assign(snapshot.cards[0]!, { memberRun: run, supplement: { runId: run.runId, state: 'available' } });
  Object.assign(api, { teamRunSupplement: vi.fn() });
  await render(snapshot, scope, 'Shop');
  expect(host.querySelector('.manager-deputy-identity')?.textContent).toContain('Jo ' + role + ' Sam');
  await click(write);
  expect(button(preview).disabled).toBe(true);
  expect(api.startDeviceManager).not.toHaveBeenCalled();
});

async function afterHandoff(language: LanguagePreference = 'de') {
  const delegation = { used: 0, recent: [], revision: 1, policy: { actions: ['handoff' as const], roles: ['design' as const],
    calls: 2, seconds: 60, repeats: 0 } };
  const ui = await setup(false, { ...settings, delegation }, language);
  const row = { cardId: 'Shop', title: 'Shop', revision: 2, runId: 'abcdefgh-1', grouped: false, role: 'design',
    trigger: 'label', sequence: 81, focus: 'keyboard', occurredAt: board.observedAt };
  const profile = { role: 'design', name: 'Kim', kind: 'codex', model: 'fixed', criteria: ['Wie bewegt sich der Fokus?'] };
  const followup = vi.fn(async (cmd: import('../../src/shared/manager-followup').FollowupRequest) => {
    const data = { ...scope, viewId: cmd.viewId, managerId: 'fixed', managerRevision: 1, limit: 5, attempts: 0,
      automaticAttempts: 0, profiles: [profile], offers: [], opinions: [], delegation };
    if (cmd.action === 'inspect') return { ...data, approval: 'activation', offers: [{ ...row, approval: 'one' }] };
    if (cmd.action === 'ask') return { ...data, attempts: 1, opinions: [{ ...row, automatic: false,
      observation: 'Ansicht offen.', question: 'Ist der Fokus sichtbar?', finishedAt: board.observedAt }] };
    if (cmd.action === 'arm') return { ...data, window: { role: 'design', remaining: 1, permit: 'permit', expiresAt: Date.now() + 900_000 } };
    if (cmd.action === 'poll') throw Error('private');
    return null;
  });
  Object.assign(ui.api, { deviceManagerFollowup: followup });
  await ui.render();
  const panel = ui.host.querySelector<HTMLElement>('.manager-followups')!;
  const open = panel.querySelector<HTMLButtonElement>('button[aria-expanded]')!;
  expect(followup).not.toHaveBeenCalled();
  await act(async () => open.click());
  return { ...ui, panel, followup };
}

it.each(['de', 'en', 'fr', 'zh-CN', 'ru'] as const)('shows a private scoped handoff question with no manager invocation in %s', async language => {
  const { api, panel, followup, render } = await afterHandoff(language);
  expect(panel.textContent).toContain('Wie bewegt sich der Fokus?');
  expect(panel.textContent).toContain('#81');
  expect(followup).toHaveBeenCalledExactlyOnceWith({ ...scope, viewId: expect.any(String), action: 'inspect' });
  const ask = panel.querySelector<HTMLButtonElement>('article .secondary-button')!;
  expect(ask.textContent).toContain('Kim');
  await act(async () => ask.click());
  expect(followup).toHaveBeenCalledTimes(2);
  expect(followup).toHaveBeenLastCalledWith({ ...scope, viewId: expect.any(String), action: 'ask', approval: 'one', confirmed: true });
  expect(panel.textContent).toContain('Ist der Fokus sichtbar?');
  expect(panel.textContent).toContain('1/5');
  expect(panel.querySelector('article .secondary-button')).toBeNull();
  await act(async () => panel.querySelector<HTMLButtonElement>('article .text-button')!.click());
  expect(api.onOpenRun).toHaveBeenCalledWith('Shop', 'abcdefgh-1');
  expect(api.previewDeviceManager).not.toHaveBeenCalled();
  expect(api.startDeviceManager).not.toHaveBeenCalled();
  expect(api.postTeamProjectMessage).not.toHaveBeenCalled();
  await render({ ...board, cards: [board.cards[1]!] });
  expect(panel.textContent).not.toContain('Ist der Fokus sichtbar?');
});

it.each(['blur', 'offline', 'stop', 'loss', 'pause'])('requires role and attempt count, then stays stopped after %s', async mode => {
  vi.useFakeTimers();
  try {
    const { api, host, panel, followup, render, click, button } = await afterHandoff();
    const confirm = button('Für 15 Minuten aktivieren');
    const [role, count] = panel.querySelectorAll('select');
    expect(role!.value).toBe('');
    expect(count!.value).toBe('');
    expect(confirm.disabled).toBe(true);
    await act(async () => { role!.value = 'design'; role!.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(confirm.disabled).toBe(true);
    await act(async () => { count!.value = '1'; count!.dispatchEvent(new Event('change', { bubbles: true })); });
    await act(async () => confirm.click());
    expect(followup).toHaveBeenLastCalledWith({ ...scope, viewId: expect.any(String), action: 'arm', approval: 'activation',
      role: 'design', attempts: 1, minutes: 15, confirmed: true });
    expect(panel.textContent).toContain('verbleibend bis');
    expect(host.querySelector('textarea')?.disabled).toBe(true);
    if (mode === 'blur') await act(async () => { window.dispatchEvent(new Event('blur')); });
    if (mode === 'pause') await render({ ...board, projectPauseState: 'paused' });
    if (mode === 'stop') await click('Stoppen');
    if (mode === 'loss') await render(board, { ...scope, memberId: 'next' });
    await vi.advanceTimersByTimeAsync(12_000);
    await render({ ...board, observedAt: new Date().toISOString() });
    await vi.advanceTimersByTimeAsync(12_000);
    await render({ ...board, observedAt: new Date().toISOString() });
    expect(followup.mock.calls.filter(([cmd]) => cmd.action === 'poll')).toHaveLength(mode === 'offline' ? 1 : 0);
    expect(followup.mock.calls.some(([cmd]) => cmd.action === 'stop')).toBe(true);
    expect(host.textContent).not.toContain('verbleibend bis');
    expect(api.startDeviceManager).not.toHaveBeenCalled();
  } finally { vi.useRealTimers(); }
});

it.each(['sent', 'changed member', 'access denied', 'expired profile', 'reaccepted deputy', 'stale receipt'])(
  'offers a separate request without model quota or private draft and verifies the member (%s)', async mode => {
    const deputy = { id: 'temporary', deputyId: scope.memberId, deputyName: 'Jo', ownerId: 'original',
      ownerName: 'Sam', expiresAt: Date.now() + 60_000, active: true };
    const profile = { ...settings, attempts: settings.limit, ...(mode === 'reaccepted deputy' && { deputy, assignmentRevision: 2 }) };
    const { api, click, render, host, change } = await setup(false, profile);
    const snapshot = structuredClone(board);
    const run = { runId: 'running-1', actorId: 'worker', actorName: 'Alex', state: 'running' as const,
      updatedAt: snapshot.observedAt, stopRequestedAt: null };
    Object.assign(snapshot.cards[0]!, { memberRun: run, nextStep: 'Internal plan',
      supplement: { runId: run.runId, state: 'available' } });
    const fresh = structuredClone(snapshot);
    if (mode === 'changed member') fresh.cards[0]!.memberRun!.actorId = 'other';
    const text = 'Markiere leere Felder rot';
    const send = vi.fn(async (command: { requestId?: string }) => ({ ...command,
      requestId: mode === 'stale receipt' ? 'different' : command.requestId ?? 'sample',
      state: 'offered', actorId: run.actorId, senderId: scope.memberId, text, createdAt: snapshot.observedAt }));
    Object.assign(api, { teamBoard: vi.fn(async () => fresh), teamRunSupplement: send });
    await render(snapshot, scope, 'Shop');
    await change('textarea', 'Private manager question');
    await click('Nachtrag direkt schreiben');
    const input = host.querySelector<HTMLInputElement>('.team-run-supplement.manual input')!;
    expect(input.value).toBe('');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click('Änderung prüfen');
    const summary = host.querySelector('.team-run-supplement.manual')!.textContent!;
    expect(summary).toContain('Alex');
    expect(summary).toContain(text);
    expect(summary).not.toMatch(/Private manager question|Internal plan/);
    expect(send).not.toHaveBeenCalled();
    if (mode === 'access denied') api.deviceManagerSettings.mockRejectedValueOnce(Error('denied'));
    if (mode === 'expired profile') api.deviceManagerSettings.mockResolvedValueOnce({ ...profile, profiles: [] });
    if (mode === 'reaccepted deputy') api.deviceManagerSettings.mockResolvedValueOnce({ ...profile, assignmentRevision: 3 });
    await click('Bitte an Mitglied senden');
    if (mode === 'sent') {
      expect(send.mock.calls[0]![0]).toEqual({ workspaceId: 'team', projectId: 'game', expectedMemberId: 'owner',
        cardId: 'Shop', runId: 'running-1', actorId: 'worker', action: 'offer', requestId: expect.any(String),
        revision: 2, text, confirmed: true });
      expect(host.textContent).toContain('Freigabe des Mitglieds offen');
      expect(host.querySelector('textarea')!.value).toBe('Private manager question');
    } else {
      expect(send).toHaveBeenCalledTimes(mode === 'stale receipt' ? 1 : 0);
      expect(host.textContent).not.toContain('Freigabe des Mitglieds offen');
    }
    expect(api.previewDeviceManager).not.toHaveBeenCalled();
    expect(api.startDeviceManager).not.toHaveBeenCalled();
    expect(api.postTeamProjectMessage).not.toHaveBeenCalled();
  });

it('names the program of each profile and shows what Claude Code itself says about a missing answer', async () => {
  const mixed: DeviceManagerSettings = { ...settings, profiles: [{ id: 'fixed', name: 'Mila', kind: 'claude', model: 'sonnet' },
    { id: 'other', name: 'Mein Codex', kind: 'codex', model: null }, { id: 'third', name: 'Kai', kind: 'codex', model: null }] };
  const { api, click, host } = await setup(false, mixed);
  expect(host.querySelector('.agent-identity')?.getAttribute('title')).toContain('Claude Code');
  api.previewDeviceManager.mockResolvedValue({ ...projection, profiles: mixed.profiles });
  api.startDeviceManager.mockRejectedValueOnce(new Error('Error: The usage limit of Claude Code is reached.'));
  await click('Vorschau ansehen');
  await click('An den Agenten senden');
  expect(host.querySelector('[role=alert]')?.textContent).toMatch(/Claude Code.*Nutzungslimit|Nutzungslimit.*Claude Code/);
  expect(host.querySelector('textarea')?.value).toBeTruthy();
  await click('Profil ändern');
  expect([...host.querySelector('select')!.options].filter(option => option.value).map(option => option.textContent))
    .toEqual(['Mila · Claude Code · sonnet', 'Mein Codex', 'Kai · Codex']);
});
