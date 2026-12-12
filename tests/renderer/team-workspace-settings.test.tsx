// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { TeamWorkspaceSettings } from '../../src/renderer/components/TeamWorkspaceSettings';
import type { HostedTeamWorkspace } from '../../src/main/team-local-service';
import { makeTeamInviteCode } from '../../src/shared/team-invite-code';

const testSecret = 'a'.repeat(43);
const testInviteId = '11111111-1111-4111-8111-111111111111';

const owner = { id: 'owner', workspaceId: 'workspace', displayName: 'Owner', role: 'owner' as const, revokedAt: null,
  projectAccess: null, extraCapabilities: [] };
const colleague = { id: 'colleague', workspaceId: 'workspace', displayName: 'Colleague', role: 'editor' as const, revokedAt: null,
  projectAccess: null, extraCapabilities: [] };
const workspace: HostedTeamWorkspace = { workspaceId: 'workspace', projectId: 'project', name: 'Sample team',
  coordinatorUrl: 'http://127.0.0.1:4567', defaultMemberAccess: 'edit', members: [owner] };

function setInput(input: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

it('creates a local workspace, exposes an invitation once, and requires a second click to revoke', async () => {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
  const previousClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const create = vi.fn().mockResolvedValue(workspace);
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  let invitationOpen = false;
  const invite = vi.fn().mockImplementation(async () => { invitationOpen = true; return {
    inviteId: testInviteId, coordinatorUrl: workspace.coordinatorUrl, inviteSecret: testSecret,
    expiresAt: '2026-11-27T12:00:00.000Z' }; });
  const teamInvitations = vi.fn().mockImplementation(async () => invitationOpen ? [{ id: testInviteId,
    role: 'editor', createdAt: '2026-11-26T12:00:00.000Z', expiresAt: '2026-11-27T12:00:00.000Z' }] : []);
  const revokeInvitation = vi.fn().mockImplementation(async () => { invitationOpen = false; return []; });
  const revoke = vi.fn().mockResolvedValue({ ...workspace, members: [owner, { ...colleague, revokedAt: '2026-11-26T12:00:00.000Z' }] });
  const setProjectAccess = vi.fn().mockResolvedValue({ ...workspace, members: [owner, { ...colleague, projectAccess: 'read' }] });
  const setCapabilityGrant = vi.fn().mockResolvedValue({ ...workspace, members: [owner,
    { ...colleague, projectAccess: 'read', extraCapabilities: ['manage_task'] }] });
  let hosted: HostedTeamWorkspace | null = null;
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    hostedTeamProject: vi.fn().mockImplementation(async () => hosted), teamConnections: vi.fn().mockResolvedValue([]),
    ownedTeamWorkspaces: vi.fn().mockResolvedValue([]),
    pendingTeamJoin: vi.fn().mockResolvedValue(null), createLocalTeamWorkspace: create,
    inviteTeamMember: invite, revokeTeamMember: revoke,
    teamInvitations, revokeTeamInvitation: revokeInvitation,
    openTeamLanGuide: vi.fn().mockResolvedValue(undefined),
    teamTailnetStatus: vi.fn().mockResolvedValue({ enabled: false, coordinatorUrl: null, reconnecting: false }),
    enableTeamTailnet: vi.fn().mockResolvedValue({ enabled: true, coordinatorUrl: 'http://100.73.95.17:4567' }),
    disableTeamTailnet: vi.fn().mockResolvedValue({ enabled: false, coordinatorUrl: null, reconnecting: false }),
    setTeamProjectAccess: setProjectAccess, setTeamCapabilityGrant: setCapabilityGrant,
  } });
  try {
    await act(async () => { root.render(<TeamWorkspaceSettings key="first" projectId="project" />); });
    expect(create).not.toHaveBeenCalled();
    const inputs = host.querySelectorAll<HTMLInputElement>('.team-workspace-create input');
    await act(async () => { setInput(inputs[0]!, 'Sample team'); setInput(inputs[1]!, 'Owner'); });
    await act(async () => { host.querySelector<HTMLFormElement>('.team-workspace-create')!.dispatchEvent(
      new Event('submit', { bubbles: true, cancelable: true })); });
    expect(create).toHaveBeenCalledWith({ projectId: 'project', workspaceName: 'Sample team', ownerName: 'Owner' });
    expect(host.textContent).toContain('1 Mitglieder');
    await act(async () => { [...host.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent === 'Einladung erstellen')!.click(); });
    expect(invite).toHaveBeenCalledWith({ projectId: 'project', role: 'editor', transport: 'local' });
    expect(host.querySelector<HTMLInputElement>('.team-workspace-invitation input')?.value)
      .toBe(makeTeamInviteCode(workspace.coordinatorUrl, testSecret));
    await act(async () => { [...host.querySelectorAll<HTMLButtonElement>('.team-workspace-invitation button')]
      .find((button) => button.textContent === 'Code kopieren')!.click(); });
    expect(writeText).toHaveBeenCalledWith(makeTeamInviteCode(workspace.coordinatorUrl, testSecret));
    expect(host.textContent).toContain('Offene Einladungen');
    await act(async () => { [...host.querySelectorAll<HTMLButtonElement>('.team-workspace-active-invites button')]
      .find((button) => button.textContent === 'Code zurückziehen')!.click(); });
    expect(revokeInvitation).not.toHaveBeenCalled();
    await act(async () => { [...host.querySelectorAll<HTMLButtonElement>('.team-workspace-active-invites button')]
      .find((button) => button.textContent === 'Zurückziehen bestätigen')!.click(); });
    expect(revokeInvitation).toHaveBeenCalledWith({ workspaceId: workspace.workspaceId, inviteId: testInviteId });
    expect(host.querySelector('.team-workspace-invitation')).toBeNull();
    hosted = { ...workspace, members: [owner, colleague] };
    await act(async () => { root.render(<TeamWorkspaceSettings key="second" projectId="project" />); });
    expect(host.querySelector('.team-workspace-invitation')).toBeNull();
    await act(async () => { [...host.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent === 'Tailscale-Zugang aktivieren')!.click(); });
    expect(window.studio.enableTeamTailnet).toHaveBeenCalledWith('project');
    expect(host.textContent).toContain('100.73.95.17');
    await act(async () => {
      const transport = host.querySelectorAll<HTMLSelectElement>('.team-workspace-invite select')[1]!;
      transport.value = 'tailnet'; transport.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await act(async () => { [...host.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent === 'Einladung erstellen')!.click(); });
    expect(invite).toHaveBeenLastCalledWith({ projectId: 'project', role: 'editor', transport: 'tailnet' });
    await act(async () => { [...host.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent === 'Tailscale-Zugang beenden')!.click(); });
    expect(window.studio.disableTeamTailnet).toHaveBeenCalledWith('project');
    await act(async () => {
      const transport = host.querySelectorAll<HTMLSelectElement>('.team-workspace-invite select')[1]!;
      transport.value = 'lan'; transport.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await act(async () => { setInput(host.querySelector<HTMLInputElement>('.team-workspace-lan input')!,
      'https://192.168.1.20:8443'); });
    await act(async () => { [...host.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent === 'Einladung erstellen')!.click(); });
    expect(invite).toHaveBeenLastCalledWith({ projectId: 'project', role: 'editor', transport: 'lan',
      lanOrigin: 'https://192.168.1.20:8443' });
    await act(async () => { [...host.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent === 'Einrichtung öffnen')!.click(); });
    expect(window.studio.openTeamLanGuide).toHaveBeenCalledOnce();
    const rights = host.querySelector<HTMLDetailsElement>('.team-workspace-member-rights')!;
    await act(async () => { rights.open = true; });
    await act(async () => {
      const access = rights.querySelector<HTMLSelectElement>('select')!;
      access.value = 'read';
      access.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(setProjectAccess).toHaveBeenCalledWith({ projectId: 'project', memberId: 'colleague', access: 'read' });
    expect(rights.textContent).toContain('erst bei vollem Projektzugang');
    await act(async () => { [...rights.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent === 'Aufgabensteuerung erlauben')!.click(); });
    expect(setCapabilityGrant).not.toHaveBeenCalled();
    await act(async () => { [...rights.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent === 'Aufgabensteuerung bestätigen')!.click(); });
    expect(setCapabilityGrant).toHaveBeenCalledWith({ projectId: 'project', memberId: 'colleague',
      capability: 'manage_task', grant: true });
    await act(async () => { [...rights.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent === 'Agentenstart erlauben')!.click(); });
    expect(setCapabilityGrant).toHaveBeenCalledTimes(1);
    await act(async () => { [...rights.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent === 'Agentenstart bestätigen')!.click(); });
    expect(setCapabilityGrant).toHaveBeenCalledWith({ projectId: 'project', memberId: 'colleague',
      capability: 'start_agent', grant: true });
    await act(async () => { [...rights.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent === 'Ergebnisweitergabe erlauben')!.click(); });
    expect(setCapabilityGrant).toHaveBeenCalledTimes(2);
    await act(async () => { [...rights.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent === 'Weitergabe bestätigen')!.click(); });
    expect(setCapabilityGrant).toHaveBeenCalledWith({ projectId: 'project', memberId: 'colleague',
      capability: 'share_result', grant: true });
    await act(async () => { [...host.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent === 'Zugriff widerrufen')!.click(); });
    expect(revoke).not.toHaveBeenCalled();
    await act(async () => { [...host.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent === 'Widerruf bestätigen')!.click(); });
    expect(revoke).toHaveBeenCalledWith({ projectId: 'project', memberId: 'colleague' });
    expect(host.textContent).not.toContain('Colleague');
  } finally {
    await act(async () => { root.unmount(); });
    if (previousApi) Object.defineProperty(window, 'studio', previousApi); else Reflect.deleteProperty(window, 'studio');
    if (previousClipboard) Object.defineProperty(navigator, 'clipboard', previousClipboard);
    else Reflect.deleteProperty(navigator, 'clipboard');
    if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct);
    else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    host.remove();
  }
});

it('labels an interrupted tailnet listener and lets the owner cancel its automatic retry', async () => {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
  const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const disable = vi.fn().mockResolvedValue({ enabled: false, coordinatorUrl: null, reconnecting: false });
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    hostedTeamProject: vi.fn().mockResolvedValue(workspace), teamConnections: vi.fn().mockResolvedValue([]),
    ownedTeamWorkspaces: vi.fn().mockResolvedValue([]), pendingTeamJoin: vi.fn().mockResolvedValue(null),
    teamInvitations: vi.fn().mockResolvedValue([]),
    teamTailnetStatus: vi.fn().mockResolvedValue({ enabled: false, coordinatorUrl: null, reconnecting: true }),
    disableTeamTailnet: disable,
  } });
  try {
    await act(async () => { root.render(<TeamWorkspaceSettings projectId="project" />); });
    expect(host.textContent).toContain('Listener auf diesem Gerät wiederherzustellen');
    await act(async () => { [...host.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent === 'Tailscale-Zugang beenden')!.click(); });
    expect(disable).toHaveBeenCalledWith('project');
  } finally {
    await act(async () => { root.unmount(); }); host.remove();
    if (previousApi) Object.defineProperty(window, 'studio', previousApi); else Reflect.deleteProperty(window, 'studio');
    if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct);
    else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  }
});

it('joins from the visible member form without a local project and reports the saved connection', async () => {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
  const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const connection = { workspaceId: 'workspace', memberId: 'member', displayName: 'Guest', role: 'editor' as const,
    coordinatorUrl: 'http://127.0.0.1:4567' };
  const join = vi.fn().mockResolvedValue(connection);
  const list = vi.fn().mockResolvedValueOnce([]).mockResolvedValue([connection]);
  const changed = vi.fn();
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    teamConnections: list, pendingTeamJoin: vi.fn().mockResolvedValue(null), joinTeam: join,
    inspectTeamInviteCode: vi.fn().mockImplementation(async (code: string) => {
      if (code !== makeTeamInviteCode(connection.coordinatorUrl, testSecret)) throw new Error('Invalid code.');
      return { coordinatorUrl: connection.coordinatorUrl };
    }),
    ownedTeamWorkspaces: vi.fn().mockResolvedValue([]),
  } });
  try {
    await act(async () => { root.render(<TeamWorkspaceSettings onConnectionChange={changed} />); });
    const form = host.querySelector<HTMLFormElement>('.team-workspace-code-join')!;
    expect(host.textContent).toContain('Der Code gilt nur einmal');
    const inputs = form.querySelectorAll<HTMLInputElement>('input');
    const code = makeTeamInviteCode(connection.coordinatorUrl, testSecret);
    await act(async () => { setInput(inputs[0]!, 'broken-code'); });
    expect(form.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(true);
    expect(join).not.toHaveBeenCalled();
    await act(async () => {
      setInput(inputs[0]!, code);
      setInput(inputs[1]!, 'Guest');
    });
    expect(window.studio.inspectTeamInviteCode).toHaveBeenCalledWith(code);
    expect(host.textContent).toContain(`Verbindung zu ${connection.coordinatorUrl}`);
    await act(async () => { setInput(inputs[0]!, makeTeamInviteCode('https://other.example.org', testSecret)); });
    expect(form.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(true);
    expect(join).not.toHaveBeenCalled();
    await act(async () => { setInput(inputs[0]!, code); });
    await act(async () => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    expect(join).toHaveBeenCalledWith({ inviteCode: code, displayName: 'Guest' });
    expect(changed).toHaveBeenCalledOnce();
    expect(host.textContent).toContain('gemeinsamen Kartenentwurf öffnen');
    expect(host.textContent).toContain('Gespeicherte Teamzugänge: 1');
    expect(host.textContent).toContain('Karten- und Whiteboard-Entwürfe können gemeinsam bearbeitet werden');
    expect(host.textContent).not.toContain('Whiteboard-Bearbeitung folgt');
    expect(inputs[0]?.value).toBe('');
    const legacy = host.querySelector<HTMLDetailsElement>('.team-workspace-legacy')!;
    await act(async () => { legacy.open = true; });
    const oldForm = legacy.querySelector<HTMLFormElement>('form')!;
    const oldInputs = oldForm.querySelectorAll<HTMLInputElement>('input');
    await act(async () => {
      setInput(oldInputs[0]!, connection.coordinatorUrl);
      setInput(oldInputs[1]!, testSecret);
      setInput(oldInputs[2]!, 'Guest');
    });
    await act(async () => { oldForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    expect(join).toHaveBeenLastCalledWith({ coordinatorUrl: connection.coordinatorUrl,
      inviteSecret: testSecret, displayName: 'Guest' });
  } finally {
    await act(async () => { root.unmount(); });
    if (previousApi) Object.defineProperty(window, 'studio', previousApi); else Reflect.deleteProperty(window, 'studio');
    if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct);
    else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    host.remove();
  }
});

it('connects a hosted owner without echoing the key and manages remote invitations and revocation', async () => {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
  const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const connection = { workspaceId: 'hosted-workspace', memberId: 'hosted-owner', displayName: 'Ada',
    role: 'owner' as const, coordinatorUrl: 'https://team.example.org' };
  const connect = vi.fn().mockResolvedValue(connection);
  let invitationOpen = false;
  const invite = vi.fn().mockImplementation(async () => { invitationOpen = true; return {
    inviteId: testInviteId, coordinatorUrl: connection.coordinatorUrl,
    inviteSecret: testSecret, expiresAt: '2026-12-19T12:00:00.000Z' }; });
  const teamInvitations = vi.fn().mockImplementation(async () => invitationOpen ? [{ id: testInviteId,
    role: 'editor', createdAt: '2026-12-12T12:00:00.000Z', expiresAt: '2026-12-19T12:00:00.000Z' }] : []);
  const revokeInvitation = vi.fn().mockImplementation(async () => { invitationOpen = false; return []; });
  const revoke = vi.fn().mockResolvedValue(undefined);
  const ownerMember = { id: connection.memberId, displayName: 'Ada', role: 'owner', roleRevision: 0,
    projectAccess: 'edit', canEditDraft: true, canManageTask: true, canStartAgent: true };
  const editorMember = { ...ownerMember, id: 'editor', displayName: 'Bea', role: 'editor' };
  const members = vi.fn().mockResolvedValueOnce([ownerMember, editorMember]).mockResolvedValueOnce([ownerMember]);
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    teamConnections: vi.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([connection]),
    pendingTeamJoin: vi.fn().mockResolvedValue(null), ownedTeamWorkspaces: vi.fn().mockResolvedValue([]),
    connectHostedOwner: connect, teamWorkspace: vi.fn().mockResolvedValue({ member: ownerMember,
      projects: [{ id: 'project', name: 'Synthetic project' }] }),
    teamProjectMembers: members, inviteHostedMember: invite, revokeHostedMember: revoke,
    teamInvitations, revokeTeamInvitation: revokeInvitation,
  } });
  try {
    await act(async () => { root.render(<TeamWorkspaceSettings />); });
    const form = host.querySelector<HTMLFormElement>('.team-workspace-owner-connect form')!;
    const inputs = form.querySelectorAll<HTMLInputElement>('input');
    expect(inputs[1]?.type).toBe('password');
    await act(async () => { setInput(inputs[0]!, connection.coordinatorUrl); setInput(inputs[1]!, 'private-test-key'); });
    await act(async () => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    expect(connect).toHaveBeenCalledWith({ coordinatorUrl: connection.coordinatorUrl, credential: 'private-test-key' });
    expect(inputs[1]?.value).toBe('');
    expect(host.textContent).not.toContain('private-test-key');
    const panel = host.querySelector<HTMLElement>('.team-workspace-remote-owner')!;
    await act(async () => { [...panel.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent === 'Aktualisieren')!.click(); });
    expect(panel.textContent).toContain('Synthetic project');
    expect(panel.textContent).toContain('Bea');
    await act(async () => { [...panel.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent === 'Gehostete Einladung erstellen')!.click(); });
    expect(invite).toHaveBeenCalledWith({ workspaceId: connection.workspaceId, role: 'editor' });
    expect(panel.querySelector<HTMLInputElement>('.team-workspace-invitation input')?.value)
      .toBe(makeTeamInviteCode(connection.coordinatorUrl, testSecret));
    await act(async () => { [...panel.querySelectorAll<HTMLButtonElement>('.team-workspace-active-invites button')]
      .find((button) => button.textContent === 'Code zurückziehen')!.click(); });
    await act(async () => { [...panel.querySelectorAll<HTMLButtonElement>('.team-workspace-active-invites button')]
      .find((button) => button.textContent === 'Zurückziehen bestätigen')!.click(); });
    expect(revokeInvitation).toHaveBeenCalledWith({ workspaceId: connection.workspaceId, inviteId: testInviteId });
    expect(panel.querySelector('.team-workspace-invitation')).toBeNull();
    await act(async () => { [...panel.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent === 'Aus Workspace entfernen')!.click(); });
    expect(revoke).not.toHaveBeenCalled();
    await act(async () => { [...panel.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent === 'Für ganzen Workspace bestätigen')!.click(); });
    expect(revoke).toHaveBeenCalledWith({ workspaceId: connection.workspaceId, memberId: 'editor' });
    expect(panel.textContent).not.toContain('Bea');
  } finally {
    await act(async () => { root.unmount(); }); host.remove();
    if (previousApi) Object.defineProperty(window, 'studio', previousApi); else Reflect.deleteProperty(window, 'studio');
    if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct);
    else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  }
});

it('adds a second project only after an explicit confirmation and shows its private default', async () => {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
  const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const added: HostedTeamWorkspace = { ...workspace, projectId: 'second-project', defaultMemberAccess: 'none',
    members: [owner, { ...colleague, projectAccess: null }] };
  const add = vi.fn().mockResolvedValue(added);
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    hostedTeamProject: vi.fn().mockResolvedValue(null), teamConnections: vi.fn().mockResolvedValue([]),
    pendingTeamJoin: vi.fn().mockResolvedValue(null), ownedTeamWorkspaces: vi.fn().mockResolvedValue([
      { workspaceId: 'workspace', name: 'Sample team', projectCount: 1, memberCount: 2 }]),
    addProjectToTeamWorkspace: add, teamInvitations: vi.fn().mockResolvedValue([]),
  } });
  try {
    await act(async () => { root.render(<TeamWorkspaceSettings projectId="second-project" />); });
    expect(host.textContent).toContain('Bestehende und spätere Mitglieder');
    await act(async () => { [...host.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent === 'Projekt hinzufügen')!.click(); });
    expect(add).not.toHaveBeenCalled();
    await act(async () => { [...host.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent === 'Projekt hinzufügen bestätigen')!.click(); });
    expect(add).toHaveBeenCalledWith({ projectId: 'second-project', workspaceId: 'workspace' });
    expect(host.textContent).toContain('Projektstandard: kein Zugang');
  } finally {
    await act(async () => { root.unmount(); });
    if (previousApi) Object.defineProperty(window, 'studio', previousApi); else Reflect.deleteProperty(window, 'studio');
    if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct);
    else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    host.remove();
  }
});
