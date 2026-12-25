// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { SharedAgentView } from '../../src/renderer/components/SharedAgentView';
import { projectAgentAssignments } from '../../src/renderer/components/AgentAssignments';
import type { ProjectSnapshot } from '../../src/shared/types';
import { memberAgentPreferenceKey } from '../../src/renderer/member-agent-preference';
import type { DeviceDeputy } from '../../src/shared/team-manager-deputy';

vi.mock('../../src/renderer/components/ReviewSkills', () => ({
  ReviewSkills: ({ managerRole, assignmentId, assignmentRevision }: {
    managerRole?: string; assignmentId?: string; assignmentRevision?: number;
  }) => <div data-skill-role={managerRole} data-assignment={assignmentId} data-acceptance={assignmentRevision} />,
}));

const scope = { workspaceId: 'ws', projectId: 'space' };
const profiles = ['first', 'second'].map(id => ({ id, kind: 'codex', name: id, enabled: true, model: null }));
const board = { columns: [{ id: 'todo', name: 'To Do', startsAgent: true }], cards: [], projectPauseState: 'active' };
const base = { kind: 'commit', commit: 'a1b2'.repeat(10), revision: 3, canManage: false, ready: false,
  checkoutPath: null, localCommit: null };

function appointment(): DeviceDeputy {
  return { ...scope, memberId: 'member', revision: 3, acceptedHere: true, assignment: {
    id: 'temporary', deputyId: 'member', deputyName: 'Jo', ownerId: 'other', ownerName: 'Sam',
    expiresAt: Date.now() + 60_000, active: true,
  } };
}
const refreshAccess = () => act(async () => { document.dispatchEvent(new Event('visibilitychange')); });

async function setup(role: 'viewer' | 'owner' | 'editor' | 'admin', canStart = false, grant?: DeviceDeputy,
  installed = true) {
  const member = { role, id: 'member', roleRevision: 1, projectAccess: role === 'viewer' ? 'read' : 'edit',
    canManageTask: role === 'owner' || Boolean(grant), canStartAgent: canStart };
  const project = { id: scope.projectId, canManageTask: true, canStartAgent: canStart, canAcceptPlan: true };
  const settings = { ...scope, memberId: member.id, revision: 3, agentId: null, profiles, attempts: 0, limit: 5,
    ...(grant?.assignment && { deputy: grant.assignment, assignmentRevision: grant.revision }) };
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
    teamManagerDeputy: vi.fn().mockResolvedValue(grant),
    changeTeamManagerDeputy: vi.fn(),
    ...(grant && { conversationAgent: vi.fn().mockRejectedValue(new Error('No conversation profile')) }),
    deviceManagerSettings: vi.fn().mockResolvedValue(settings),
    saveDeviceManager: vi.fn().mockResolvedValue({ ...settings, revision: 4, agentId: 'second' }),
    agents: vi.fn().mockResolvedValue(profiles.map(item => ({ ...item, command: 'codex', args: [] }))),
    locateAgents: vi.fn().mockResolvedValue(profiles.map(item => ({
      profileId: item.id, kind: item.kind, command: 'codex', status: installed ? 'found' : 'missing', available: installed, version: null,
    }))),
    detectAgents: vi.fn(), agentProgramAction: vi.fn(),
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
  const onNavigate = vi.fn(), onOpenManager = vi.fn();
  await act(async () => root.render(<SharedAgentView {...scope} onNavigate={onNavigate} onOpenManager={onOpenManager} />));
  const click = async (label: string) => {
    const button = [...host.querySelectorAll('button')].find(item => item.textContent?.trim() === label);
    expect(button?.disabled, label).toBe(false);
    await act(async () => button!.click());
  };
  return { host, service, root, onNavigate, onOpenManager, click, settings, member, project };
}

it('keeps the manager read-only and never reads device profiles or a local project for viewers', async () => {
  const { host, service } = await setup('viewer');
  expect(service.teamBoard).toHaveBeenCalledWith({ ...scope, expectedMemberId: 'member' });
  expect(service.teamProjectMembers).toHaveBeenCalledWith({ ...scope, expectedMemberId: 'member' });
  expect(service.snapshot).not.toHaveBeenCalled();
  expect(service.agents).not.toHaveBeenCalled();
  expect(service.locateAgents).not.toHaveBeenCalled();
  expect(service.teamAgentSetup).not.toHaveBeenCalled();
  expect(service.deviceManagerSettings).not.toHaveBeenCalled();
  expect(host.querySelector('select, .member-profile-add')).toBeNull();
  expect(host.textContent).toContain('To Do');
});

it('routes a member without a start grant to the team page without inspecting a checkout', async () => {
  const { host, service, click, onNavigate } = await setup('editor');
  expect(host.textContent).toContain('Auf der Teamseite kannst du sie anfragen.');
  expect(host.querySelector('.team-agent-setup, .shared-agent-choice')).toBeNull();
  expect(service.agents).not.toHaveBeenCalled();
  expect(service.locateAgents).not.toHaveBeenCalled();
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
  expect(host.textContent).toContain('Adresse und Zugriff bekommst du vom Owner.');
  expect(host.textContent).not.toContain('Zum Board');
  expect(service.chooseTeamAgentFolder).not.toHaveBeenCalled();
  service.chooseTeamAgentFolder.mockResolvedValueOnce({ ...base, checkoutPath: '/synthetic/work', localCommit: base.commit, ready: true });
  await click('Ordner wählen');
  expect(service.chooseTeamAgentFolder).toHaveBeenCalledExactlyOnceWith(actor);
  expect(host.textContent).toContain('Arbeitskopie bereit in work');
  expect(host.textContent).not.toContain('Repository-Adresse');
  const choice = host.querySelector<HTMLSelectElement>('.shared-agent-choice select')!;
  expect(choice.value).toBe('');
  expect(service.locateAgents).toHaveBeenCalledExactlyOnceWith({ profileIds: ['first', 'second'], refresh: false });
  expect(host.textContent).not.toContain('Zum Board');
  await act(async () => { choice.value = 'first'; choice.dispatchEvent(new Event('change', { bubbles: true })); });
  expect(host.textContent).toContain('Auf meinem Gerät ausführen');
  expect(host.querySelector('.agent-availability')?.textContent).toContain('Anmeldung und Modellzugriff ungeprüft');
  expect(service.detectAgents).not.toHaveBeenCalled();
  expect(service.agentProgramAction).not.toHaveBeenCalled();
  await click('Zum Board');
  expect(onNavigate).toHaveBeenCalledExactlyOnceWith('board');
  expect(service.publishTeamAgentBase).not.toHaveBeenCalled();
  expect(service.setTeamAgentStart).not.toHaveBeenCalled();
  expect(service.startTeamMemberAgent).not.toHaveBeenCalled();
});

it('explains unavailable programs before a first team selection and never recommends starting with a missing CLI', async () => {
  const { host, service, click } = await setup('editor', true, undefined, false);
  service.chooseTeamAgentFolder.mockResolvedValueOnce({ ...base, checkoutPath: '/synthetic/work', localCommit: base.commit, ready: true });
  await click('Ordner wählen');
  const choice = host.querySelector<HTMLSelectElement>('.shared-agent-choice select')!;
  expect(choice.value).toBe('');
  expect(host.querySelector('.agent-availability')?.textContent).toContain('Kein Programmpfad bestätigt');
  await act(async () => { choice.value = 'first'; choice.dispatchEvent(new Event('change', { bubbles: true })); });
  expect(host.textContent).not.toContain('Zum Board');
  expect(host.querySelector('.agent-availability')?.textContent).toContain('OpenAI');
  service.locateAgents.mockResolvedValue([{ profileId: 'first', kind: 'codex', command: 'codex', available: true, status: 'found', version: null }]);
  await click('Pfad erneut prüfen');
  expect(choice.value).toBe('first');
  expect(host.textContent).toContain('Zum Board');
  expect(service.startTeamMemberAgent).not.toHaveBeenCalled();
  expect(service.agentProgramAction).not.toHaveBeenCalled();
  expect(service.detectAgents).not.toHaveBeenCalled();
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
  expect(host.textContent).toContain('Auf der Teamseite kannst du sie anfragen.');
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
  expect(selector.value).toBe('');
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
  expect(host.querySelector('[data-skill-role=owner]')).not.toBeNull();
  expect(host.querySelector('[data-assignment], [data-acceptance]')).toBeNull();
  expect(service.teamManagerDeputy).not.toHaveBeenCalled();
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

it('only enables design skills for owners without a verified device manager', async () => {
  const { host, service } = await setup('owner', true);
  service.teamManagerSettings.mockResolvedValue({ workspaceId: scope.workspaceId, repliesSupported: true });
  await refreshAccess();
  expect(host.querySelector('[data-skill-role=design-only]')).not.toBeNull();
  expect(host.querySelector('.device-manager, [data-skill-role=owner]')).toBeNull();
});

it.each([false, true])('links to manager confirmation for an unaccepted appointment (active elsewhere: %s)', async active => {
  const grant = appointment();
  grant.acceptedHere = false;
  grant.assignment!.active = active;
  const { host, service, click, onOpenManager } = await setup('admin', true, grant);
  expect(service.teamManagerDeputy).toHaveBeenCalledExactlyOnceWith({ ...scope, memberId: 'member' });
  expect(service.deviceManagerSettings).not.toHaveBeenCalled();
  expect(host.querySelector('.device-manager, [data-skill-role]')).toBeNull();
  expect(host.textContent).toContain(active ? 'auf einem anderen Gerät' : 'angeboten');
  await click('Zum Team-Manager');
  expect(onOpenManager).toHaveBeenCalledOnce();
  expect(service.changeTeamManagerDeputy).not.toHaveBeenCalled();
  expect(service.saveDeviceManager).not.toHaveBeenCalled();
});

it('limits the acting deputy to their private manager and skills, keeping conversations and card settings separate', async () => {
  const grant = appointment();
  const { host, service, click, onOpenManager } = await setup('admin', true, grant);
  expect(host.querySelector('.device-manager')?.textContent).toContain('Jo vertritt Sam');
  expect(host.querySelector('[data-skill-role=deputy]')?.getAttribute('data-assignment')).toBe(grant.assignment!.id);
  expect(host.querySelector('[data-skill-role=deputy]')?.getAttribute('data-acceptance')).toBe('3');
  expect(service.conversationAgent).toHaveBeenCalledExactlyOnceWith({ projectId: scope.projectId,
    role: 'ideas', team: { workspaceId: scope.workspaceId, expectedMemberId: 'member' } });
  const choice = host.querySelector<HTMLSelectElement>('.device-manager-profile select')!;
  await act(async () => { choice.value = 'second'; choice.dispatchEvent(new Event('change', { bubbles: true })); });
  await act(async () => host.querySelector<HTMLButtonElement>('.device-manager-profile button')!.click());
  expect(service.saveDeviceManager).toHaveBeenCalledExactlyOnceWith({
    ...scope, memberId: 'member', agentId: 'second', expectedRevision: 3, assignmentId: 'temporary', assignmentRevision: 3 });
  expect(service.saveTeamManagerSettings).not.toHaveBeenCalled();
  expect(host.querySelector<HTMLSelectElement>('.shared-agent-choice select')?.value).toBe('');
  await click('Zum Team-Manager');
  expect(onOpenManager).toHaveBeenCalledOnce();
  service.teamManagerDeputy.mockResolvedValue({ ...grant, assignment: null, revision: 4, acceptedHere: false });
  await refreshAccess();
  expect(host.querySelector('.device-manager, [data-skill-role]')).toBeNull();
  expect(host.textContent).not.toContain('Sam');
  expect(host.querySelector('.shared-agent-choice')).not.toBeNull();
});

it('requires a matching mandate from the local manager and forgets edits when its acceptance changes', async () => {
  const grant = appointment();
  const { host, service, settings } = await setup('admin', true, grant);
  const choice = host.querySelector<HTMLSelectElement>('.device-manager-profile select')!;
  await act(async () => { choice.value = 'second'; choice.dispatchEvent(new Event('change', { bubbles: true })); });
  service.teamManagerDeputy.mockResolvedValue({ ...grant, revision: 4 });
  await refreshAccess();
  expect(host.querySelector('.device-manager, [data-skill-role]')).toBeNull();
  service.deviceManagerSettings.mockResolvedValue({ ...settings, assignmentRevision: 4 });
  await refreshAccess();
  expect(host.querySelector<HTMLSelectElement>('.device-manager-profile select')?.value).toBe('');
  expect(host.querySelector('[data-skill-role=deputy]')?.getAttribute('data-acceptance')).toBe('4');
  for (const deputy of [undefined, { ...grant.assignment, id: 'different' }, { ...grant.assignment, active: false },
    { ...grant.assignment, deputyId: 'different' }, { ...grant.assignment, expiresAt: Date.now() + 100_000 }]) {
    service.deviceManagerSettings.mockResolvedValue({ ...settings, deputy, assignmentRevision: 4 });
    await refreshAccess();
    expect(host.querySelector('.device-manager, [data-skill-role]')).toBeNull();
  }
  expect(service.saveDeviceManager).not.toHaveBeenCalled();
});

it('hides the deputy on identity mismatch, expired grants, project withdrawal and coordinator errors', async () => {
  const grant = appointment();
  const { host, service, project, member } = await setup('admin', true, grant);
  service.deviceManagerSettings.mockClear();
  for (const change of [{ workspaceId: 'other' }, { memberId: 'other' }, { projectId: 'other' },
    { assignment: { ...grant.assignment, deputyId: 'other' } }, { assignment: { ...grant.assignment, expiresAt: Date.now() } }]) {
    service.teamManagerDeputy.mockResolvedValueOnce({ ...grant, ...change });
    await refreshAccess();
    expect(host.querySelector('.device-manager, [data-skill-role]')).toBeNull();
    expect(host.textContent).not.toContain('Zum Team-Manager');
  }
  service.teamManagerDeputy.mockRejectedValueOnce(new Error('Access lost'));
  await refreshAccess();
  expect(host.querySelector('.device-manager, [data-skill-role]')).toBeNull();
  service.teamManagerDeputy.mockClear();
  service.teamWorkspace.mockResolvedValueOnce({ member, projects: [{ ...project, canAcceptPlan: false }] });
  await refreshAccess();
  service.teamProjectMembers.mockResolvedValueOnce([{ ...member, canManageTask: false }]);
  await refreshAccess();
  service.teamWorkspace.mockResolvedValueOnce({ member, projects: [{ ...project, archived: true }] });
  await refreshAccess();
  expect(service.teamManagerDeputy).not.toHaveBeenCalled();
  expect(service.deviceManagerSettings).not.toHaveBeenCalled();
});

it('expires before the next refresh and rejects a late local confirmation', async () => {
  vi.useFakeTimers();
  try {
    const grant = appointment();
    grant.assignment!.expiresAt = Date.now() + 1_000;
    const { host, service, settings } = await setup('admin', true, grant);
    expect(host.querySelector('[data-skill-role=deputy]')).not.toBeNull();
    const pending = Promise.withResolvers<typeof settings>();
    service.deviceManagerSettings.mockReturnValueOnce(pending.promise);
    await refreshAccess();
    await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
    expect(host.querySelector('.device-manager, [data-skill-role]')).toBeNull();
    await act(async () => pending.resolve(settings));
    expect(host.querySelector('.device-manager, [data-skill-role]')).toBeNull();
  } finally { vi.useRealTimers(); }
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
