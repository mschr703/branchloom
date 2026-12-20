// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { CollaborativeTeamBoard } from '../../src/main/team-remote-client';
import type { DeviceManagerAnswer, DeviceManagerPreview, DeviceManagerSettings, DeviceManagerScope, StartDeviceManager } from '../../src/shared/device-manager';
import { DeviceTeamManager } from '../../src/renderer/components/DeviceTeamManager';

const scope = { projectId: 'game', workspaceId: 'team', memberId: 'owner' };
const settings: DeviceManagerSettings = { ...scope, revision: 1, agentId: 'fixed', attempts: 0, limit: 5,
  profiles: [{ id: 'fixed', name: 'Lou', model: null }, { id: 'other', name: 'Kai', model: 'model' }] };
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

async function setup(duplicate = false, initial = settings) {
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
    postTeamProjectMessage: vi.fn(), onOpenCard: vi.fn(),
  };
  vi.stubGlobal('studio', api);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const render = (snapshot = board, who = scope, topicCardId?: string) => act(async () => {
    root.render(<DeviceTeamManager {...who} board={snapshot} onOpenCard={api.onOpenCard} topicCardId={topicCardId} onPrepareReply={api.onPrepareReply} />);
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
  await click('An Codex senden');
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
  expect(api.onPrepareReply).toHaveBeenCalledExactlyOnceWith('Auswahl · ' + reply.question);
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
  await click('An Codex senden');
  const usage = host.querySelector('.manager-usage')!;
  expect(usage.querySelector('summary')?.textContent).toBe('Gemeldeter Tokenverbrauch · 2 von 3 Messungen');
  expect(usage.textContent).toContain('Tokenverbrauch unbekannt');
  expect(usage.textContent).toContain('126 Token · 111 Eingabe · 15 Ausgabe · Cache unbekannt');
  expect(usage.textContent).toContain('Teilsumme');
  expect(usage.textContent).toContain('258 Token für 2 von 3 Läufen');
  expect(usage.textContent).toContain('Cache für 1 von 2 Messungen bekannt · 51 aus Cache · 72 ohne Cache');
  expect(usage.textContent).not.toMatch(/Gesamte Beratung|\b0 (?:aus Cache|ohne Cache|Token)/);
  await click('Vorschau ansehen');
  await click('An Codex senden');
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
  await click('An Codex senden');
  expect(api.startDeviceManager).toHaveBeenCalledExactlyOnceWith({ ...scope, question, approval: projection.approval,
    confirmed: true, specialistApprovals: ['design-grant'] });
  const result = host.querySelector('.manager-review-results');
  expect(result?.textContent).toContain('Anja');
  expect(result?.textContent).toContain(reply.question);
  await click('Auswahl');
  await click('Vorgänger öffnen');
  expect(api.onOpenCard.mock.calls).toEqual([['Shop'], ['Inventar']]);
  await click('Rückfrage im Chat vorbereiten');
  expect(api.onPrepareReply).toHaveBeenCalledExactlyOnceWith('Auswahl · ' + reply.question);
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
  await click('An Codex senden');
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
    specialists: [{ ...plan, approval: 'fresh' }] });
  await click('Vorschau ansehen');
  const choose = () => host.querySelector<HTMLInputElement>('.manager-review-choices input')!;
  await act(async () => choose().click());
  await click('Frage ändern');
  await click('Vorschau ansehen');
  expect(choose().checked).toBe(false);
  await act(async () => choose().click());
  api.startDeviceManager.mockResolvedValueOnce({ ...answer, specialists: [reply] });
  await click('An Codex senden');
  expect(host.textContent).toContain(reply.question);
  expect(host.textContent).not.toContain('Rückfrage im Chat vorbereiten');
  expect(api.onPrepareReply).not.toHaveBeenCalled();
});

it('keeps earlier advice local to the same view and board, with no replay or draft action for previous turns', async () => {
  const { host, api, click, change, render } = await setup();
  const focus = { cardId: 'Shop', revision: 2 };
  await render(board, scope, 'Shop');
  const question = host.querySelector('textarea')!.value;
  api.previewDeviceManager.mockResolvedValueOnce({ ...projection, focus, question, specialists: [{ ...plan, approval: 'one' }] });
  api.startDeviceManager.mockResolvedValueOnce({ ...answer, managerTokens: { inputTokens: 233, outputTokens: 23, cachedInputTokens: null },
    specialists: [{ ...reply, requestId: 'consultation-id',
    finishedAt: '2026-03-01T10:00:00Z', cardRevision: 2, reviewer: { ...plan.reviewer, profileRole: 'design' } }] });
  await click('Vorschau ansehen');
  expect(api.previewDeviceManager).toHaveBeenCalledWith({ ...scope, focus, question });
  await act(async () => host.querySelector<HTMLInputElement>('.manager-review-choices input')!.click());
  await click('An Codex senden');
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
  expect(api.previewDeviceManager).toHaveBeenLastCalledWith({ ...scope, focus, question: 'Was ist als Nächstes offen?' });
  expect(api.onPrepareReply).not.toHaveBeenCalled();
  expect(api.postTeamProjectMessage).not.toHaveBeenCalled();
  await render({ ...board, cards: board.cards.map(card => ({ ...card, revision: 3 })) }, scope, 'Shop');
  expect(host.textContent).not.toContain(reply.question);
  expect(host.querySelector('.manager-usage')).toBeNull();
});

it('rechecks access before exposing earlier advice and forgets it on denial without another model call', async () => {
  const { host, api, click, change } = await setup();
  await click('Vorschau ansehen');
  await click('An Codex senden');
  await change('textarea', 'Weitere Frage?');
  expect(host.textContent).not.toContain(answer.answer);
  api.deviceManagerSettings.mockRejectedValueOnce(new Error('DEVICE_MANAGER_DENIED private'));
  await click('Frühere Beratungen in dieser Ansicht · 1');
  expect(host.textContent).not.toContain(answer.answer);
  expect(host.querySelector('.manager-consultations')).toBeNull();
  expect(api.startDeviceManager).toHaveBeenCalledTimes(1);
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
  expect(api.previewDeviceManager).toHaveBeenCalledExactlyOnceWith({ ...scope, question });
  expect(host.querySelector('.device-manager-preview')?.textContent).toContain('Auswahl');
  expect(host.querySelector('.device-manager-preview')?.textContent).not.toContain('Shop');
  expect(host.textContent).toContain('Teil des Projekts');
  expect(host.textContent).not.toContain(projection.approval);
  await render({ ...board, observedAt: '2026-03-01T10:01:00Z' });
  expect(api.startDeviceManager).not.toHaveBeenCalled();
  await click('An Codex senden');
  expect(api.startDeviceManager).toHaveBeenCalledExactlyOnceWith({ ...scope, question, approval: projection.approval, confirmed: true });
  expect(host.textContent).toContain(answer.answer);
  expect(host.querySelectorAll('.manager-items > li')).toHaveLength(1);
  expect(host.textContent).toContain('Gleiche Daten.');
  expect(host.textContent).not.toContain('An Codex senden');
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
  expect(api.previewDeviceManager).toHaveBeenLastCalledWith({ ...scope, question: 'Was ist offen?' });
  await render({ ...board, cards: board.cards.map(c => ({ ...c, revision: 3 })) });
  expect(host.textContent).toContain('Kartenstand hat sich geändert');
  expect(host.textContent).not.toContain('An Codex senden');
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
  await click('An Codex senden');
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
  await click('An Codex senden');
  await click('Anhalten');
  expect(api.stopDeviceManager).toHaveBeenCalledExactlyOnceWith(scope);
  expect(button('Anhalten').disabled).toBe(true);
  await act(async () => reject(new Error('DEVICE_MANAGER_CANCELLED private-trace')));
  expect(host.textContent).toContain('Anfrage abgebrochen');
  expect(host.textContent).not.toContain('private-trace');
  expect(host.textContent).not.toContain('An Codex senden');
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
  await click('An Codex senden');
  const content = host.querySelector('.device-manager-answer [role="status"]');
  expect(content?.querySelector('strong')?.textContent).toBe('Vorschlag');
  expect(content?.querySelector('code')?.textContent).toBe('Inventar');
  expect(result.answer).toBe(raw);
  expect(api.postTeamProjectMessage).not.toHaveBeenCalled();
});
