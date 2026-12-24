// @vitest-environment jsdom
import { randomUUID } from 'node:crypto';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { DeviceManagerService } from '../../src/main/device-manager';
import { StudioStore } from '../../src/main/store';
import type { CollaborativeTeamBoard } from '../../src/main/team-remote-client';
import type { DeviceManagerScope, SaveDeviceManager } from '../../src/shared/device-manager';
import type { AgentPreset } from '../../src/shared/types';
import { DeviceTeamManager } from '../../src/renderer/components/DeviceTeamManager';

const catalog = vi.hoisted(() => new Map<string, string[]>());
vi.mock('../../src/main/codex-manager-efforts', () => ({ codexManagerEfforts: () => catalog }));

async function setup() {
  const store = new StudioStore(':memory:');
  for (const profile of store.agents()) {
    if (profile.kind === 'codex' || profile.kind === 'claude') store.saveAgent({ ...profile, enabled: false });
  }
  const scope = { projectId: randomUUID(), workspaceId: randomUUID(), memberId: randomUUID() };
  const { workspaceId, projectId, memberId } = scope;
  const origin = 'https://synthetic.example';
  const member = { id: memberId, workspaceId, role: 'owner' as const, displayName: 'Owner', revokedAt: null };
  const project = { id: projectId, name: 'Katalog', canAcceptPlan: true, canEditDraft: true, canStartAgent: true,
    canManageTask: true, canShareResult: true, canProposePlan: true };
  const board: CollaborativeTeamBoard = { projectName: project.name, observedAt: new Date().toISOString(),
    columns: [], cards: [], recentMemberRuns: [], queueState: 'off', projectPauseState: 'active', truncated: false };
  const teamManagerCoordination = vi.fn(async () => ({ workspaceId, projectId, canManage: true,
    canAnalyze: false, truncated: false, proposals: [], groups: [] }));
  const provider = vi.fn(async () => { throw new Error('Unexpected model invocation'); });
  const service = new DeviceManagerService(store, {
    get: async () => ({ workspaceId, memberId, role: 'owner', displayName: member.displayName,
      coordinatorUrl: origin + '/cloud', credential: 'x'.repeat(43) }),
  }, {
    workspace: async () => ({ member, projects: [project] }), board: async () => board,
    projectMembers: async () => [{ ...member, projectAccess: 'edit', roleRevision: 1,
      canManageTask: true, canStartAgent: true, canEditDraft: true }],
    teamManagerSettings: async () => ({ workspaceId, agentId: null, agentName: null, initiative: 'attentive',
      revision: 0, repliesSupported: false, model: null, effort: null, memberQuestionsEnabled: false, updatedAt: null }),
    teamManagerCoordination,
  }, origin, provider, 'win32');
  const api = {
    saveAgent: vi.fn(async (input: Omit<AgentPreset, 'id'>) => store.saveAgent(input)),
    deviceManagerSettings: vi.fn((input: DeviceManagerScope) => service.settings(input)),
    saveDeviceManager: vi.fn((input: SaveDeviceManager) => service.save(input)),
    previewDeviceManager: vi.fn(), startDeviceManager: vi.fn(), teamManagerCoordination,
    detectAgents: vi.fn(), postTeamProjectMessage: vi.fn(),
    agents: vi.fn(async () => store.agents()),
  };
  vi.stubGlobal('studio', api);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const missing = !HTMLDialogElement.prototype.showModal;
  if (missing) {
    HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    HTMLDialogElement.prototype.close = function () { this.open = false; };
  }
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(async () => {
    await act(async () => root.unmount());
    host.remove(); vi.unstubAllGlobals();
    catalog.clear();
    service.dispose(); store.close();
    if (missing) {
      Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
      Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
    }
    expect(api.startDeviceManager).not.toHaveBeenCalled();
    expect(api.previewDeviceManager).not.toHaveBeenCalled();
    expect(api.detectAgents).not.toHaveBeenCalled();
    expect(api.postTeamProjectMessage).not.toHaveBeenCalled();
    expect(provider).not.toHaveBeenCalled();
  });
  const render = (identity = scope, offline = false, snapshot = board) => act(async () =>
    root.render(<DeviceTeamManager {...identity} board={snapshot} offline={offline} />));
  const click = (name: string) => act(async () => {
    const button = [...host.querySelectorAll('button')].find(item => item.textContent?.trim() === name);
    expect(button).toBeTruthy();
    button!.click();
  });
  const fill = (name: string, value: string) => act(async () => {
    const field = host.querySelector<HTMLInputElement>(`dialog [name="${name}"]`)!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await render();
  return { host, api, scope, project, board, store, service, render, click, fill };
}

it('creates only a local standard Codex profile and waits for verified selection before assignment', async () => {
  const { host, click, fill, api, store, service, scope } = await setup();
  expect(host.querySelector('.device-manager select')).toBeNull();
  await click('Profil anlegen');
  expect(host.querySelector('dialog [name=command], dialog [name=arguments]')).toBeNull();
  expect([...host.querySelector<HTMLSelectElement>('dialog [name=kind]')!.options].map(option => option.value)).toEqual(['codex', 'claude']);
  await fill('name', '  Lokaler Manager  ');
  await fill('model', 'test-model');
  await click('Profil speichern');
  expect(api.saveAgent).toHaveBeenCalledExactlyOnceWith({ name: 'Lokaler Manager', model: 'test-model', kind: 'codex',
    role: 'management', command: 'codex', args: [], enabled: true });
  expect(api.deviceManagerSettings).toHaveBeenCalledTimes(2);
  const saved = store.agents().find(p => p.name === 'Lokaler Manager')!;
  expect(await service.settings(scope)).toMatchObject({ agentId: null, attempts: 0, profiles: [{ id: saved.id }] });
  const select = host.querySelector<HTMLSelectElement>('.device-manager select')!;
  expect(select.value).toBe(saved.id);
  expect(document.activeElement).toBe(select);
  expect(host.querySelector('.device-manager textarea')).toBeNull();
  expect(api.saveDeviceManager).not.toHaveBeenCalled();
  await click('Als Manager festlegen');
  expect(api.saveDeviceManager).toHaveBeenCalledExactlyOnceWith({ ...scope, expectedRevision: 0, agentId: saved.id });
  expect(await service.settings(scope)).toMatchObject({ agentId: saved.id, attempts: 0, revision: 1 });
  expect(host.textContent).toContain('Vorschau ansehen');
});

it('shows only advertised levels and keeps changes private until the manager selection is saved', async () => {
  const { host, api, click, fill, scope, service } = await setup();
  catalog.set('model-a', ['high', 'xhigh']);
  await click('Profil anlegen');
  await fill('name', 'Nora');
  await fill('model', 'model-a');
  await click('Profil speichern');
  const readLevel = () => host.querySelector<HTMLSelectElement>('.device-manager-effort select')!;
  const choose = (value: string) => act(async () => {
    const level = readLevel();
    level.value = value;
    level.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(Array.from(readLevel().options, o => o.value)).toEqual(['', 'high', 'xhigh']);
  expect(Array.from(readLevel().options, o => o.textContent)).toEqual(['CLI-Standard', 'High', 'Extra High']);
  await choose('xhigh');
  expect(api.saveDeviceManager).not.toHaveBeenCalled();
  await click('Als Manager festlegen');
  expect(api.saveDeviceManager).toHaveBeenLastCalledWith(expect.objectContaining({ effort: 'xhigh', effortModel: 'model-a' }));
  expect(host.querySelector('.device-manager-profile')?.textContent).toContain('Codex · model-a (Profil) · Extra High');
  await click('Profil ändern');
  expect(readLevel().value).toBe('xhigh');
  await choose('high');
  await click('Abbrechen');
  expect((await service.settings(scope)).effort).toBe('xhigh');
  await click('Profil ändern');
  await choose('');
  await click('Auswahl speichern');
  expect(api.saveDeviceManager).toHaveBeenLastCalledWith(expect.objectContaining({ expectedRevision: 1, effort: null }));
  expect((await service.settings(scope)).effort).toBeUndefined();
});

it('does not offer a reasoning override for the CLI default model', async () => {
  const { host, click, fill } = await setup();
  await click('Profil anlegen');
  await fill('name', 'Standard');
  await click('Profil speichern');
  const level = host.querySelector<HTMLSelectElement>('.device-manager-effort select')!;
  expect(level.disabled).toBe(true);
  expect(level.options).toHaveLength(1);
  expect(host.textContent).toContain('im Codex-Profil ein Modell');
});

it('rejects invalid manager model IDs before saving, and ignores a modified save response', async () => {
  const { host, click, fill, api } = await setup();
  await click('Profil anlegen');
  await fill('name', 'Profil');
  await fill('model', 'wrong/path');
  await click('Profil speichern');
  expect(host.querySelector('dialog [role=alert]')?.textContent).toContain('Modellkennung');
  expect(api.saveAgent).not.toHaveBeenCalled();
  await fill('model', '');
  api.saveAgent.mockImplementationOnce(async input => ({ ...input, id: randomUUID(), command: 'unexpected' }));
  await click('Profil speichern');
  expect(host.querySelector('dialog [role=alert]')?.textContent).toContain('Speichern nicht bestätigt');
  expect(api.deviceManagerSettings).toHaveBeenCalledTimes(1);
  await click('Abbrechen');
  expect(host.querySelector('dialog')).toBeNull();
  expect(api.saveDeviceManager).not.toHaveBeenCalled();
});

it.each(['disabled', 'access'] as const)('checks the saved profile and manager rights again after %s changes', async mode => {
  const { host, click, fill, api, store, project } = await setup();
  await click('Profil anlegen');
  await fill('name', 'Testprofil');
  api.saveAgent.mockImplementationOnce(async input => {
    const saved = store.saveAgent(input);
    if (mode === 'disabled') store.saveAgent({ ...saved, enabled: false });
    else project.canStartAgent = false;
    return saved;
  });
  await click('Profil speichern');
  expect(api.deviceManagerSettings).toHaveBeenCalledTimes(2);
  expect(host.textContent).toContain(mode === 'disabled' ? 'für den Manager nicht verfügbar' : 'noch als Owner');
  expect(host.textContent).not.toContain('Testprofil');
  expect(host.textContent).not.toContain('Als Manager festlegen');
  expect(api.saveDeviceManager).not.toHaveBeenCalled();
});

it('drops late profile creation on membership change and does not offer setup offline or during a pause', async () => {
  const { scope, render, host, board, click, fill, api } = await setup();
  await render(scope, true);
  expect(host.querySelector('.member-profile-add')).toBeNull();
  await render(scope, false, { ...board, projectPauseState: 'paused' });
  expect(host.querySelector('.member-profile-add')).toBeNull();
  await render();
  await click('Profil anlegen');
  await fill('name', 'Später');
  let release!: () => void;
  api.saveAgent.mockImplementationOnce(input => new Promise(resolve => {
    release = () => resolve({ ...input, id: randomUUID() });
  }));
  await click('Profil speichern');
  await render({ ...scope, memberId: randomUUID() });
  expect(host.querySelector('dialog')).toBeNull();
  await act(async () => release());
  expect(host.textContent).not.toContain('Später');
  expect(api.saveDeviceManager).not.toHaveBeenCalled();
});

it('names the switched off manager and continues with it only after it was switched on', async () => {
  const { host, api, scope, store, service, render, click } = await setup();
  const nora = store.saveAgent({ kind: 'codex', name: 'Nora', command: 'codex', args: [], enabled: true, model: null });
  const lou = store.saveAgent({ ...nora, id: undefined, name: 'Lou' });
  await service.save({ ...scope, agentId: nora.id, expectedRevision: 0 });
  store.saveAgent({ ...nora, enabled: false });
  await render({ ...scope, memberId: randomUUID() });
  await render();
  expect(host.querySelector('.manager-gap')?.textContent).toContain('Nora ist unter „Agenten“ ausgeschaltet. Schalte ihn ein oder wähle einen anderen.');
  expect(host.querySelector<HTMLSelectElement>('.device-manager select')!.value).toBe(nora.id);
  expect(host.textContent).not.toContain('Vorschau ansehen');
  await click('Nora einschalten');
  expect(api.saveAgent).toHaveBeenCalledExactlyOnceWith({ ...nora, enabled: true });
  expect(host.querySelector('.manager-gap')).toBeNull();
  expect(host.textContent).toContain('Vorschau ansehen');
  expect((await service.settings(scope)).agentId).toBe(nora.id);
  expect(store.agent(lou.id).enabled).toBe(true);
  expect(api.saveDeviceManager).not.toHaveBeenCalled();
});

it('offers a switched off Codex profile before a second one is created', async () => {
  const { host, store, click, api } = await setup();
  const off = store.agents().find(agent => agent.kind === 'codex')!;
  expect(host.querySelector('.member-profile-add')).toBeTruthy();
  expect(host.textContent).toContain('Claude Code');
  await click(off.name + ' einschalten');
  expect(store.agent(off.id).enabled).toBe(true);
  expect(host.querySelector('.member-profile-add')).toBeNull();
  expect(host.querySelector<HTMLSelectElement>('.device-manager select')!.value).toBe('');
  expect(api.saveDeviceManager).not.toHaveBeenCalled();
});

it('creates a standard Claude Code profile on request and can make it the manager', async () => {
  const { host, click, fill, api, store, service, scope } = await setup();
  await click('Profil anlegen');
  await act(async () => {
    const kind = host.querySelector<HTMLSelectElement>('dialog [name=kind]')!;
    expect(kind.value).toBe('codex');
    kind.value = 'claude'; kind.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(host.querySelector('dialog code')?.textContent).toBe('claude');
  await fill('name', 'Mila');
  await fill('model', 'sonnet');
  await click('Profil speichern');
  expect(api.saveAgent).toHaveBeenCalledExactlyOnceWith({ name: 'Mila', model: 'sonnet', kind: 'claude',
    role: 'management', command: 'claude', args: [], enabled: true });
  await click('Als Manager festlegen');
  const saved = store.agents().find(p => p.name === 'Mila')!;
  expect(await service.settings(scope)).toMatchObject({ agentId: saved.id, attempts: 0, revision: 1 });
  expect(host.querySelector('.agent-identity')?.getAttribute('title')).toContain('Claude Code');
});
