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
const base = { kind: 'commit', commit: 'a1b2'.repeat(10), revision: 3, canManage: false, ready: false,
  checkoutPath: null, localCommit: null };

async function setup(role: 'viewer' | 'owner' | 'editor' | 'admin', canStart = false) {
  const member = { role, id: 'member', roleRevision: 1, projectAccess: role === 'viewer' ? 'read' : 'edit',
    canManageTask: role === 'owner', canStartAgent: canStart };
  const project = { id: scope.projectId, canManageTask: true, canStartAgent: canStart, canAcceptPlan: true };
  const settings = { ...scope, memberId: member.id, revision: 3, agentId: null, profiles, attempts: 0, limit: 5 };
  const service = {
    teamWorkspace: vi.fn().mockResolvedValue({ member, projects: [project] }),
    teamProjectMembers: vi.fn().mockResolvedValue([member]),
    teamBoard: vi.fn().mockResolvedValue(board),
    teamAgentSetup: vi.fn().mockResolvedValue(base),
    chooseTeamAgentFolder: vi.fn().mockResolvedValue(null),
    publishTeamAgentBase: vi.fn(),
    setTeamAgentStart: vi.fn(),
    startTeamMemberAgent: vi.fn(),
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
  const onNavigate = vi.fn();
  await act(async () => root.render(<SharedAgentView {...scope} onNavigate={onNavigate} />));
  const click = async (label: string) => {
    const button = [...host.querySelectorAll('button')].find(item => item.textContent?.trim() === label);
    expect(button?.disabled, label).toBe(false);
    await act(async () => button!.click());
  };
  return { host, service, root, onNavigate, click };
}

it('keeps the manager read-only and never reads device profiles or a local project for viewers', async () => {
  const { host, service } = await setup('viewer');
  expect(service.teamBoard).toHaveBeenCalledWith({ ...scope, expectedMemberId: 'member' });
  expect(service.teamProjectMembers).toHaveBeenCalledWith({ ...scope, expectedMemberId: 'member' });
  expect(service.snapshot).not.toHaveBeenCalled();
  expect(service.agents).not.toHaveBeenCalled();
  expect(service.teamAgentSetup).not.toHaveBeenCalled();
  expect(service.deviceManagerSettings).not.toHaveBeenCalled();
  expect(host.querySelector('select, .member-profile-add')).toBeNull();
  expect(host.textContent).toContain('To Do');
});

it('routes a member without a start grant to the team owner without inspecting a checkout', async () => {
  const { host, service, click, onNavigate } = await setup('editor');
  expect(host.textContent).toContain('Team-Owner');
  expect(host.textContent).toContain('Agentenstart');
  expect(host.querySelector('.team-agent-setup, .shared-agent-choice')).toBeNull();
  expect(service.agents).not.toHaveBeenCalled();
  expect(service.teamAgentSetup).not.toHaveBeenCalled();
  await click('Team öffnen');
  expect(onNavigate).toHaveBeenCalledExactlyOnceWith('team');
  expect(service.setTeamAgentStart).not.toHaveBeenCalled();
  expect(service.startTeamMemberAgent).not.toHaveBeenCalled();
});

it('connects a matching local checkout and opens the board without starting an agent or sharing the folder', async () => {
  const { host, service, click, onNavigate } = await setup('editor', true);
  const actor = { ...scope, expectedMemberId: 'member' };
  expect(service.teamAgentSetup).toHaveBeenCalledExactlyOnceWith(actor);
  expect(host.textContent).toContain('Repository-Adresse');
  expect(host.textContent).not.toContain('Zum Board');
  expect(service.chooseTeamAgentFolder).not.toHaveBeenCalled();
  service.chooseTeamAgentFolder.mockResolvedValueOnce({ ...base, checkoutPath: '/synthetic/work', localCommit: base.commit, ready: true });
  await click('Ordner wählen');
  expect(service.chooseTeamAgentFolder).toHaveBeenCalledExactlyOnceWith(actor);
  expect(host.textContent).toContain('Arbeitskopie bereit in work');
  expect(host.textContent).not.toContain('Repository-Adresse');
  expect(host.textContent).toContain('Auf meinem Gerät ausführen');
  await click('Zum Board');
  expect(onNavigate).toHaveBeenCalledExactlyOnceWith('board');
  expect(service.publishTeamAgentBase).not.toHaveBeenCalled();
  expect(service.setTeamAgentStart).not.toHaveBeenCalled();
  expect(service.startTeamMemberAgent).not.toHaveBeenCalled();
});

it('removes checkout controls on grant withdrawal even when a folder selection finishes late', async () => {
  const { host, service, click } = await setup('editor', true);
  let finish!: (value: object) => void;
  service.chooseTeamAgentFolder.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  await click('Ordner wählen');
  service.teamProjectMembers.mockResolvedValue([{ role: 'editor', id: 'member', roleRevision: 1,
    projectAccess: 'edit', canStartAgent: false }]);
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  await act(async () => finish({ ...base, ready: true, localCommit: base.commit, checkoutPath: '/synthetic/stale-folder' }));
  expect(host.textContent).toContain('Team-Owner');
  expect(host.querySelector('.team-agent-setup, .shared-agent-choice')).toBeNull();
  expect(host.innerHTML).not.toContain('stale-folder');
  expect(service.startTeamMemberAgent).not.toHaveBeenCalled();
});

it('shows the owner route for an unset base without letting an admin publish one', async () => {
  const { host, service, click, onNavigate } = await setup('admin', true);
  service.teamAgentSetup.mockResolvedValue({ ...base, kind: 'unset', commit: null, revision: 0 });
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(host.textContent).toContain('Bitte den Team-Owner');
  expect(host.textContent).not.toContain('Git-Ordner wählen');
  expect(host.textContent).not.toContain('Zum Board');
  await click('Team öffnen');
  expect(onNavigate).toHaveBeenCalledExactlyOnceWith('team');
  expect(service.publishTeamAgentBase).not.toHaveBeenCalled();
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
