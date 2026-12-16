// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { SharedAgentView } from '../../src/renderer/components/SharedAgentView';
import { projectAgentAssignments } from '../../src/renderer/components/AgentAssignments';
import type { ProjectSnapshot } from '../../src/shared/types';
import { memberAgentPreferenceKey } from '../../src/renderer/member-agent-preference';

const scope = { workspaceId: 'ws', projectId: 'space' };
const profiles = ['first', 'second'].map(id => ({ id, kind: 'codex', name: id, enabled: true, model: null }));
const board = { columns: [{ id: 'todo', name: 'To Do', startsAgent: true }], cards: [], projectPauseState: 'active' };

async function setup(role: 'viewer' | 'owner' | 'editor', canStart = false) {
  const member = { role, id: 'member', roleRevision: 1, projectAccess: role === 'viewer' ? 'read' : 'edit',
    canManageTask: role === 'owner', canStartAgent: canStart };
  const project = { id: scope.projectId, canManageTask: true, canStartAgent: canStart, canAcceptPlan: true };
  const settings = { ...scope, memberId: member.id, revision: 3, agentId: null, profiles, attempts: 0, limit: 5 };
  const service = {
    teamWorkspace: vi.fn().mockResolvedValue({ member, projects: [project] }),
    teamProjectMembers: vi.fn().mockResolvedValue([member]),
    teamBoard: vi.fn().mockResolvedValue(board),
    teamManagerSettings: vi.fn().mockResolvedValue({ workspaceId: scope.workspaceId, repliesSupported: false }),
    supportsDeviceManager: () => true,
    deviceManagerSettings: vi.fn().mockResolvedValue(settings),
    saveDeviceManager: vi.fn().mockResolvedValue({ ...settings, revision: 4, agentId: 'second' }),
    agents: vi.fn().mockResolvedValue(profiles),
    saveTeamManagerSettings: vi.fn(), snapshot: vi.fn(), startSession: vi.fn(), teamManagerCoordination: vi.fn(),
  };
  vi.stubGlobal('studio', service);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  onTestFinished(async () => {
    await act(async () => root.unmount());
    localStorage.removeItem(memberAgentPreferenceKey('ws', 'space', 'member'));
    host.remove(); vi.unstubAllGlobals();
  });
  await act(async () => root.render(<SharedAgentView {...scope} />));
  return { host, service, root };
}

it('keeps the manager read-only and never reads device profiles or a local project for viewers', async () => {
  const { host, service } = await setup('viewer');
  expect(service.teamBoard).toHaveBeenCalledWith({ ...scope, expectedMemberId: 'member' });
  expect(service.teamProjectMembers).toHaveBeenCalledWith({ ...scope, expectedMemberId: 'member' });
  expect(service.snapshot).not.toHaveBeenCalled();
  expect(service.agents).not.toHaveBeenCalled();
  expect(service.deviceManagerSettings).not.toHaveBeenCalled();
  expect(host.querySelector('select, .member-profile-add')).toBeNull();
  expect(host.textContent).toContain('To Do');
});

it('limits a card profile to the current workspace, member and project and clears it on denial', async () => {
  const { host, service } = await setup('editor', true);
  const selector = host.querySelector<HTMLSelectElement>('.shared-agent-choice select')!;
  expect(selector.value).toBe('first');
  await act(async () => {
    selector.value = 'second'; selector.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(localStorage.getItem(memberAgentPreferenceKey('ws', 'space', 'member'))).toBe('second');
  expect(localStorage.getItem(memberAgentPreferenceKey('ws', 'space', 'other'))).toBeNull();
  expect(service.deviceManagerSettings).not.toHaveBeenCalled();
  expect(service.startSession).not.toHaveBeenCalled();
  service.teamProjectMembers.mockResolvedValue([]);
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(host.querySelector('select')).toBeNull();
  expect(host.textContent).not.toContain('second');
});

it('lets a verified owner explicitly save a private manager even before the first card exists', async () => {
  const { host, service } = await setup('owner', true);
  const choice = host.querySelector<HTMLSelectElement>('.device-manager-profile select')!;
  await act(async () => { choice.value = 'second'; choice.dispatchEvent(new Event('change', { bubbles: true })); });
  expect(service.saveDeviceManager).not.toHaveBeenCalled();
  await act(async () => host.querySelector<HTMLButtonElement>('.device-manager-profile button')!.click());
  expect(service.saveDeviceManager).toHaveBeenCalledWith({ ...scope, memberId: 'member', agentId: 'second', expectedRevision: 3 });
  expect(service.saveTeamManagerSettings).not.toHaveBeenCalled();
  expect(service.teamManagerCoordination).not.toHaveBeenCalled();
  expect(service.startSession).not.toHaveBeenCalled();
  expect(host.querySelector('.device-manager-profile .agent-identity__name')?.textContent).toBe('second');
  expect(host.querySelector('.device-manager textarea')).toBeNull();
});

it('refuses another member’s device settings and an unexpected project', async () => {
  const { host, root, service } = await setup('owner', true);
  service.deviceManagerSettings.mockResolvedValue({ ...scope, memberId: 'another', profiles });
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(host.querySelector('.device-manager-profile')).toBeNull();
  await act(async () => root.render(<SharedAgentView workspaceId="ws" projectId="unknown" />));
  expect(host.querySelector('select')).toBeNull();
  expect(host.querySelector('[role=alert]')).toBeTruthy();
});

it('keeps configured workflow steps, column rules and observed sessions distinct and project-local', () => {
  const data = {
    project: { id: 'p' }, columns: [{ id: 'one', projectId: 'p', name: 'Review', agentId: 'a', autoStart: true }],
    workflows: [{ projectId: 'p', state: 'draft', name: 'Release', steps: [{ columnId: 'one', agentId: 'a', requireApproval: true }] },
      { projectId: 'other', state: 'running', name: 'Other project', steps: [{ agentId: 'a' }] }],
    cards: [{ id: 'c', projectId: 'p', title: 'Review status' }],
    sessions: [{ projectId: 'p', cardId: 'c', state: 'running', agentId: 'a', startedAt: '2026-01-01' }],
  } as unknown as ProjectSnapshot;
  expect(projectAgentAssignments(data).get('a')).toEqual([
    { kind: 'Laufende Sitzung', detail: 'Review status' },
    { kind: 'Spalte', detail: 'Review · Autostart' },
    { kind: 'Workflow', detail: 'Release · Entwurf · Schritt 1 · Review · Freigabe nötig' },
  ]);
});
