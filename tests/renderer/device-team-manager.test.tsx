// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { CollaborativeTeamBoard } from '../../src/main/team-remote-client';
import type { DeviceManagerAnswer, DeviceManagerSettings, DeviceManagerScope, StartDeviceManager } from '../../src/shared/device-manager';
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
    previewDeviceManager: vi.fn(async () => projection),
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
  const render = (snapshot = board, who = scope) => act(async () => {
    root.render(<DeviceTeamManager {...who} board={snapshot} onOpenCard={api.onOpenCard} />);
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
