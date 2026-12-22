// @vitest-environment jsdom
import { randomBytes, randomUUID } from 'node:crypto';
import { act, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TeamAccessDialog, TeamEntry } from '../../src/renderer/components/TeamAccess';
import { TeamWorkspaceSettings } from '../../src/renderer/components/TeamWorkspaceSettings';
import type { HostedTeamWorkspace } from '../../src/main/team-local-service';
import { makeTeamInviteCode } from '../../src/shared/team-invite-code';

const owner = { id: 'owner', workspaceId: 'workspace', displayName: 'Owner', role: 'owner' as const, revokedAt: null,
  roleRevision: 0, projectAccess: null, extraCapabilities: [] };
const colleague = { id: 'colleague', workspaceId: 'workspace', displayName: 'Colleague', role: 'editor' as const, revokedAt: null,
  roleRevision: 0, projectAccess: null, extraCapabilities: [] };
const workspace: HostedTeamWorkspace = { workspaceId: 'workspace', projectId: 'project', name: 'Sample team',
  coordinatorUrl: 'http://127.0.0.1:4567', defaultMemberAccess: 'edit', members: [owner] };
const ownedTeam = { workspaceId: workspace.workspaceId, name: workspace.name, projectCount: 1, memberCount: 1 };
const remoteProject = { id: 'project', name: 'Synthetic project' };

let host: HTMLDivElement;
let root: Root;
const previousClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
const needsDialogStub = !HTMLDialogElement.prototype.showModal;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  if (needsDialogStub) {
    HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    HTMLDialogElement.prototype.close = function () { this.open = false; };
  }
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
  vi.unstubAllGlobals();
  if (needsDialogStub) {
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
  }
  if (previousClipboard) Object.defineProperty(navigator, 'clipboard', previousClipboard);
  else Reflect.deleteProperty(navigator, 'clipboard');
});

function studio(overrides: object) {
  vi.stubGlobal('studio', {
    pendingTeamJoin: vi.fn().mockResolvedValue(null),
    ownedTeamWorkspaces: vi.fn().mockResolvedValue([]),
    hostedTeamProject: vi.fn().mockResolvedValue(null),
    teamInvitations: vi.fn().mockResolvedValue([]),
    teamTailnetStatus: vi.fn().mockResolvedValue({ enabled: false, coordinatorUrl: null, reconnecting: false }),
    ...overrides,
  });
}

async function render(props: ComponentProps<typeof TeamWorkspaceSettings>) {
  // The team dialog remounts the form whenever its operation or target changes.
  const key = [props.mode ?? 'start', props.workspaceId, props.projectId].join(':');
  await act(async () => { root.render(<TeamWorkspaceSettings key={key} {...props} />); });
}

async function click(label: string) {
  const button = [...host.querySelectorAll('button')].find((item) => item.textContent?.trim() === label);
  expect(button, label).toBeDefined();
  expect(button!.disabled).toBe(false);
  await act(async () => { button!.click(); });
}

async function expand(selector: string) {
  const details = host.querySelector<HTMLDetailsElement>(selector)!;
  await act(async () => { details.querySelector('summary')!.click(); });
  expect(details.open).toBe(true);
  return details;
}

async function fill(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function select(input: HTMLSelectElement, value: string) {
  await act(async () => {
    input.value = value;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

const freshSecret = () => randomBytes(32).toString('base64url');
function freshInvite(coordinatorUrl: string) {
  return { inviteId: randomUUID(), coordinatorUrl, inviteSecret: freshSecret(),
    expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString() };
}

function invitations(coordinatorUrl: string) {
  const created = freshInvite(coordinatorUrl);
  let open = false;
  const invite = vi.fn(async () => { open = true; return created; });
  const teamInvitations = vi.fn(async () => open ? [{ id: created.inviteId,
    role: 'editor', createdAt: '2027-01-12T12:00:00.000Z', expiresAt: created.expiresAt }] : []);
  const revokeTeamInvitation = vi.fn(async () => { open = false; return []; });
  return { invite, teamInvitations, revokeTeamInvitation, id: created.inviteId,
    code: makeTeamInviteCode(coordinatorUrl, created.inviteSecret) };
}

it('offers only a separate connection when redeeming an invitation from a linked project', async () => {
  const hostedTeamProject = vi.fn();
  studio({ hostedTeamProject, ownedTeamWorkspaces: vi.fn().mockResolvedValue([ownedTeam]) });
  await act(async () => { root.render(<TeamAccessDialog mode="start" teamName={workspace.name} onDismiss={vi.fn()} />); });
  expect(host.querySelector('dialog h2')?.textContent).toBe('Einladung einlösen');
  expect(host.querySelector('.team-workspace-code-join')).not.toBeNull();
  expect(host.querySelector('.team-entry-switch, .team-workspace-create, .team-attach-disclosure')).toBeNull();
  expect(hostedTeamProject).not.toHaveBeenCalled();
});

it('explains how to restore local cards before linking a project without affecting invitation redemption', async () => {
  const count = vi.fn().mockResolvedValue(1);
  const create = vi.fn();
  studio({ localCardTrashCount: count, createLocalTeamWorkspace: create,
    ownedTeamWorkspaces: vi.fn().mockResolvedValue([ownedTeam]) });
  await render({ projectId: 'project', projectName: 'Synthetic project' });
  expect(count).not.toHaveBeenCalled();
  await click('Team erstellen');
  expect(count).toHaveBeenCalledExactlyOnceWith('project');
  expect(host.textContent).toContain('Papierkorb im Board-Menü');
  const inputs = host.querySelectorAll<HTMLInputElement>('.team-workspace-create input');
  await fill(inputs[0]!, 'Sample team');
  await fill(inputs[1]!, 'Owner');
  expect(host.querySelector<HTMLButtonElement>('.team-workspace-create button[type="submit"]')?.disabled).toBe(true);
  expect(host.querySelector<HTMLButtonElement>('.team-workspace-attach button')?.disabled).toBe(true);
  await act(async () => host.querySelector<HTMLFormElement>('.team-workspace-create')!.requestSubmit());
  expect(create).not.toHaveBeenCalled();
});

it('asks for a decision about reference cards before a team could receive them as ordinary tasks', async () => {
  const references = vi.fn().mockResolvedValue({ projectId: 'project', items: [{ id: 'coin', title: 'Currency', columnName: 'To Do', stamp: 'a' }] });
  const create = vi.fn();
  studio({ localCardTrashCount: vi.fn().mockResolvedValue(0), localCardReferences: references, createLocalTeamWorkspace: create });
  await render({ projectId: 'project', projectName: 'Synthetic project' });
  await click('Team erstellen');
  expect(references).toHaveBeenCalledExactlyOnceWith({ action: 'list', projectId: 'project' });
  expect(host.textContent).toContain('Status „Referenzen“');
  const inputs = host.querySelectorAll<HTMLInputElement>('.team-workspace-create input');
  await fill(inputs[0]!, 'Sample team');
  await fill(inputs[1]!, 'Owner');
  expect(host.querySelector<HTMLButtonElement>('.team-workspace-create button[type="submit"]')?.disabled).toBe(true);
  expect(create).not.toHaveBeenCalled();
});

it('starts on join and hands the newly created local team and project to the parent', async () => {
  const create = vi.fn().mockResolvedValue(workspace);
  const changed = vi.fn();
  studio({ createLocalTeamWorkspace: create });
  await render({ projectId: 'project', projectName: 'Synthetic project', onConnectionChange: changed });
  expect(host.querySelector('.team-workspace-code-join')).not.toBeNull();
  expect(host.querySelector('.team-workspace-create')).toBeNull();
  await click('Team erstellen');
  expect(host.querySelector('.team-workspace-code-join')).toBeNull();
  expect(host.textContent).toContain('Synthetic project');
  expect(create).not.toHaveBeenCalled();
  const inputs = host.querySelectorAll<HTMLInputElement>('.team-workspace-create input');
  await fill(inputs[0]!, 'Sample team');
  await fill(inputs[1]!, 'Owner');
  await click('Auf diesem Gerät erstellen');
  expect(create).toHaveBeenCalledWith({ projectId: 'project', workspaceName: 'Sample team', ownerName: 'Owner' });
  expect(changed).toHaveBeenCalledExactlyOnceWith(workspace.workspaceId, 'project');
  expect(host.querySelector('.team-workspace-invite')).toBeNull();
  studio({ ownedTeamWorkspaces: vi.fn().mockResolvedValue([ownedTeam]), hostedTeamProject: vi.fn().mockResolvedValue(workspace) });
  await render({ mode: 'rights', workspaceId: workspace.workspaceId, projectId: 'project' });
  expect(host.querySelectorAll('.team-workspace-members li')).toHaveLength(1);
  expect(host.querySelector('.team-workspace-members')?.textContent).toContain('Owner');
});

it('offers project creation when no project is open and prevents creating a second team for a hosted project', async () => {
  const onCreateProject = vi.fn();
  studio({ hostedTeamProject: vi.fn().mockResolvedValue(workspace) });
  await render({ onCreateProject });
  await click('Team erstellen');
  await click('Projekt hinzufügen');
  expect(onCreateProject).toHaveBeenCalledOnce();
  await render({ projectId: 'project' });
  await click('Team erstellen');
  expect(host.textContent).toContain(workspace.name);
  expect(host.querySelector('.team-workspace-create')).toBeNull();
});

it('shows a local invite code once, copies it and requires confirmation before withdrawing it', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  const { invite, teamInvitations, revokeTeamInvitation, code, id } = invitations(workspace.coordinatorUrl);
  studio({ hostedTeamProject: vi.fn().mockResolvedValue(workspace), ownedTeamWorkspaces: vi.fn().mockResolvedValue([ownedTeam]),
    inviteTeamMember: invite, teamInvitations, revokeTeamInvitation });
  const scope = { projectId: 'project', workspaceId: workspace.workspaceId };
  await render({ mode: 'invite', ...scope });
  expect(host.querySelector('.team-workspace-members, .team-entry-switch, .team-workspace-attach')).toBeNull();
  await click('Einladung erstellen');
  expect(invite).toHaveBeenCalledWith({ projectId: 'project', role: 'editor', transport: 'local' });
  const issued = host.querySelector<HTMLInputElement>('.team-workspace-invitation input')!;
  expect(issued.value).toBe(code);
  expect(issued.type).toBe('password');
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Code für 15 Sekunden zeigen"]')!.click());
  expect(issued.type).toBe('text');
  await act(async () => { window.dispatchEvent(new Event('blur')); });
  expect(issued.type).toBe('password');
  await click('Code kopieren');
  expect(writeText).toHaveBeenCalledWith(code);
  expect(host.textContent).toContain('Offene Einladungen');
  await render({ mode: 'rights', ...scope });
  expect(host.querySelector('.team-workspace-invitation, .team-workspace-invite')).toBeNull();
  await render({ mode: 'invite', ...scope });
  expect(host.querySelector('.team-workspace-invitation')).toBeNull();
  expect(host.innerHTML).not.toContain(code);
  await click('Code zurückziehen');
  expect(revokeTeamInvitation).not.toHaveBeenCalled();
  await click('Zurückziehen bestätigen');
  expect(revokeTeamInvitation).toHaveBeenCalledWith({ workspaceId: workspace.workspaceId, inviteId: id, expectedMemberId: owner.id });
  expect(host.querySelector('.team-workspace-active-invites')).toBeNull();
});

it('supports explicit Tailscale and HTTPS invitations for a local project', async () => {
  const invite = vi.fn(async () => freshInvite(workspace.coordinatorUrl));
  studio({ hostedTeamProject: vi.fn().mockResolvedValue(workspace), ownedTeamWorkspaces: vi.fn().mockResolvedValue([ownedTeam]),
    inviteTeamMember: invite, openTeamLanGuide: vi.fn().mockResolvedValue(undefined),
    enableTeamTailnet: vi.fn().mockResolvedValue({ enabled: true, coordinatorUrl: 'http://100.73.95.17:4567' }),
    disableTeamTailnet: vi.fn().mockResolvedValue({ enabled: false, coordinatorUrl: null, reconnecting: false }) });
  await render({ mode: 'invite', projectId: 'project', workspaceId: workspace.workspaceId });
  await expand('.team-invite-network');
  await click('Tailscale-Zugang aktivieren');
  expect(window.studio.enableTeamTailnet).toHaveBeenCalledWith('project');
  expect(host.textContent).toContain('100.73.95.17');
  const transport = host.querySelectorAll<HTMLSelectElement>('.team-workspace-invite select')[1]!;
  await select(transport, 'tailnet');
  await click('Einladung erstellen');
  expect(invite).toHaveBeenLastCalledWith({ projectId: 'project', role: 'editor', transport: 'tailnet' });
  await click('Tailscale-Zugang beenden');
  expect(window.studio.disableTeamTailnet).toHaveBeenCalledWith('project');
  expect(host.querySelector('.team-workspace-invitation')).toBeNull();
  await select(transport, 'lan');
  await fill(host.querySelector<HTMLInputElement>('.team-workspace-lan input')!, 'https://192.168.1.20:8443');
  await click('Einladung erstellen');
  expect(invite).toHaveBeenLastCalledWith({ projectId: 'project', role: 'editor', transport: 'lan',
    lanOrigin: 'https://192.168.1.20:8443' });
  await click('Einrichtung öffnen');
  expect(window.studio.openTeamLanGuide).toHaveBeenCalledOnce();
});

it('labels an interrupted tailnet listener and lets the owner cancel its automatic retry', async () => {
  const disable = vi.fn().mockResolvedValue({ enabled: false, coordinatorUrl: null, reconnecting: false });
  studio({ hostedTeamProject: vi.fn().mockResolvedValue(workspace), ownedTeamWorkspaces: vi.fn().mockResolvedValue([ownedTeam]),
    teamTailnetStatus: vi.fn().mockResolvedValue({ enabled: false, coordinatorUrl: null, reconnecting: true }),
    disableTeamTailnet: disable });
  await render({ mode: 'invite', projectId: 'project', workspaceId: workspace.workspaceId });
  expect(host.querySelector<HTMLDetailsElement>('.team-invite-network')?.open).toBe(true);
  expect(host.textContent).toContain('Listener auf diesem Gerät wiederherzustellen');
  await click('Tailscale-Zugang beenden');
  expect(disable).toHaveBeenCalledWith('project');
});

it.each([
  ['none', 'Projektstandard: kein Zugang'],
  ['read', 'Projektstandard: nur lesen'],
  ['edit', 'Projektstandard: Teamrolle übernehmen'],
] as const)('distinguishes inherited %s access from an individual project override', async (defaultMemberAccess, label) => {
  const snapshot = { ...workspace, defaultMemberAccess, members: [owner, colleague] };
  const setTeamProjectAccess = vi.fn().mockResolvedValueOnce({ ...snapshot,
    members: [owner, { ...colleague, projectAccess: 'edit' }] }).mockResolvedValueOnce(snapshot);
  const setTeamCapabilityGrant = vi.fn();
  studio({ ownedTeamWorkspaces: vi.fn().mockResolvedValue([ownedTeam]), hostedTeamProject: vi.fn().mockResolvedValue(snapshot),
    setTeamProjectAccess, setTeamCapabilityGrant });
  await render({ mode: 'rights', projectId: workspace.projectId, workspaceId: workspace.workspaceId });
  const panel = await expand('.team-workspace-member-rights');
  const selectAccess = panel.querySelector('select')!;
  expect(selectAccess.selectedOptions[0]?.textContent).toBe(label);
  expect(panel.textContent?.includes('erst bei vollem Projektzugang')).toBe(defaultMemberAccess !== 'edit');
  expect(panel.textContent).toContain('Spaltenwechsel auch deinen lokalen Agenten starten');
  await click('Agentenstart erlauben');
  expect(panel.textContent).toContain('Agentenstart bestätigen');
  await click('Aufgabensteuerung erlauben');
  expect(panel.textContent).not.toContain('Agentenstart bestätigen');
  expect(panel.textContent).toContain('Aufgabensteuerung bestätigen');
  await select(selectAccess, 'edit');
  expect(panel.textContent).not.toContain('Aufgabensteuerung bestätigen');
  expect(panel.textContent).not.toContain('Agentenstart bestätigen');
  expect(selectAccess.selectedOptions[0]?.textContent).toBe('Eigene Freigabe: Teamrolle nutzen');
  expect(setTeamProjectAccess).toHaveBeenLastCalledWith({ projectId: workspace.projectId, memberId: colleague.id, access: 'edit' });
  await select(selectAccess, 'inherit');
  expect(setTeamProjectAccess).toHaveBeenLastCalledWith({ projectId: workspace.projectId, memberId: colleague.id, access: null });
  expect(selectAccess.selectedOptions[0]?.textContent).toBe(label);
  expect(setTeamCapabilityGrant).not.toHaveBeenCalled();
});

it('does not present a retained project override as an inherited choice after demotion to viewer', async () => {
  const snapshot = { ...workspace, defaultMemberAccess: 'none',
    members: [owner, { ...colleague, role: 'viewer', roleRevision: 1, projectAccess: 'edit' }] };
  studio({ ownedTeamWorkspaces: vi.fn().mockResolvedValue([ownedTeam]), hostedTeamProject: vi.fn().mockResolvedValue(snapshot) });
  await render({ mode: 'rights', projectId: workspace.projectId, workspaceId: workspace.workspaceId });
  const panel = await expand('.team-workspace-member-rights');
  const current = panel.querySelector('select')!.selectedOptions[0]!;
  expect(current.disabled).toBe(true);
  expect(current.textContent).toContain('Rolle „Ansicht“');
  expect(panel.textContent).not.toContain('Ergebnisweitergabe erlauben');
});

it('keeps local project access and each confirmed capability or revocation in the rights dialog', async () => {
  const hosted = { ...workspace, members: [owner, colleague] };
  const revoke = vi.fn().mockResolvedValue({ ...workspace, members: [owner, { ...colleague, revokedAt: '2026-11-26T12:00:00.000Z' }] });
  const setProjectAccess = vi.fn().mockResolvedValue({ ...workspace, members: [owner, { ...colleague, projectAccess: 'read' }] });
  const setCapabilityGrant = vi.fn(async ({ capability }: { capability: string }) => ({ ...workspace, members: [owner,
    { ...colleague, projectAccess: 'read', extraCapabilities: [capability] }] }));
  studio({ hostedTeamProject: vi.fn().mockResolvedValue(hosted), ownedTeamWorkspaces: vi.fn().mockResolvedValue([ownedTeam]),
    revokeTeamMember: revoke, setTeamProjectAccess: setProjectAccess, setTeamCapabilityGrant: setCapabilityGrant });
  await render({ mode: 'rights', projectId: 'project', workspaceId: workspace.workspaceId });
  expect(window.studio.teamInvitations).not.toHaveBeenCalled();
  expect(window.studio.teamTailnetStatus).not.toHaveBeenCalled();
  await click('Mitglieder aktualisieren');
  expect(window.studio.hostedTeamProject).toHaveBeenLastCalledWith('project');
  const rights = await expand('.team-workspace-member-rights');
  await select(rights.querySelector('select')!, 'read');
  expect(setProjectAccess).toHaveBeenCalledWith({ projectId: 'project', memberId: 'colleague', access: 'read' });
  expect(rights.textContent).toContain('erst bei vollem Projektzugang');
  const grants = [
    ['Aufgabensteuerung erlauben', 'Aufgabensteuerung bestätigen', 'manage_task'],
    ['Agentenstart erlauben', 'Agentenstart bestätigen', 'start_agent'],
    ['Ergebnisweitergabe erlauben', 'Weitergabe bestätigen', 'share_result'],
  ] as const;
  for (const [index, [grant, confirm, capability]] of grants.entries()) {
    await click(grant);
    expect(setCapabilityGrant).toHaveBeenCalledTimes(index);
    await click(confirm);
    expect(setCapabilityGrant).toHaveBeenLastCalledWith({ projectId: 'project', memberId: 'colleague', capability, grant: true });
  }
  await click('Aus Team entfernen');
  expect(revoke).not.toHaveBeenCalled();
  await click('Entfernen aus dem ganzen Team bestätigen');
  expect(revoke).toHaveBeenCalledWith({ projectId: 'project', memberId: 'colleague' });
  expect(host.textContent).not.toContain('Colleague');
});

it('checks the invitation address before joining without a local project and still supports older invitations', async () => {
  const connection = { workspaceId: 'workspace', memberId: 'member', displayName: 'Guest', role: 'editor' as const,
    coordinatorUrl: workspace.coordinatorUrl };
  const join = vi.fn().mockResolvedValue(connection);
  const changed = vi.fn();
  const code = makeTeamInviteCode(connection.coordinatorUrl, freshSecret());
  studio({ joinTeam: join, inspectTeamInviteCode: vi.fn(async (value: string) => {
    if (value !== code) throw new Error('Invalid code.');
    return { coordinatorUrl: connection.coordinatorUrl };
  }) });
  await act(async () => { root.render(<TeamEntry onConnectionChange={changed} />); });
  expect(host.textContent).toContain('Teilt Karten, plant am Whiteboard');
  const form = host.querySelector<HTMLFormElement>('.team-workspace-code-join')!;
  expect(host.textContent).toContain('Der Code gilt einmal');
  const inputs = form.querySelectorAll('input');
  expect(inputs[0]?.type).toBe('password');
  expect(inputs[0]?.autocomplete).toBe('off');
  await fill(inputs[1]!, 'Guest');
  await fill(inputs[0]!, 'broken-code');
  expect(form.querySelector('button[type=submit]')?.disabled).toBe(true);
  expect(form.textContent).toContain('Code nicht erkannt');
  expect(join).not.toHaveBeenCalled();
  await fill(inputs[0]!, code);
  expect(window.studio.inspectTeamInviteCode).toHaveBeenCalledWith(code);
  expect(form.innerHTML).not.toContain(code);
  await act(async () => form.querySelector<HTMLButtonElement>('[aria-label="Code für 15 Sekunden zeigen"]')!.click());
  expect(inputs[0]?.type).toBe('text');
  await act(async () => form.querySelector<HTMLButtonElement>('[aria-label="Code verbergen"]')!.click());
  expect(inputs[0]?.type).toBe('password');
  expect(host.textContent).toContain(`Verbindung zu ${connection.coordinatorUrl}`);
  await fill(inputs[0]!, makeTeamInviteCode('https://other.example.org', freshSecret()));
  expect(form.querySelector('button[type=submit]')?.disabled).toBe(true);
  expect(form.querySelector('.team-workspace-code-destination')).toBeNull();
  expect(join).not.toHaveBeenCalled();
  await fill(inputs[0]!, code);
  await click('Team beitreten');
  expect(join).toHaveBeenCalledWith({ inviteCode: code, displayName: 'Guest' });
  expect(changed).toHaveBeenCalledExactlyOnceWith(connection.workspaceId);
  expect(host.textContent).toContain('Team beigetreten.');
  expect(inputs[0]?.value).toBe('');
  const legacy = await expand('.team-workspace-legacy');
  const oldInputs = legacy.querySelectorAll('input');
  const secret = freshSecret();
  await fill(oldInputs[0]!, connection.coordinatorUrl);
  await fill(oldInputs[1]!, secret);
  await fill(oldInputs[2]!, 'Guest');
  await click('Mit älterer Einladung verbinden');
  expect(join).toHaveBeenLastCalledWith({ coordinatorUrl: connection.coordinatorUrl, inviteSecret: secret, displayName: 'Guest' });
  expect(changed).toHaveBeenCalledTimes(2);
  expect(oldInputs[1]?.value).toBe('');
});

it('shows actual seats for cloud invitations, disables a full project and refreshes on request', async () => {
  const { invite, teamInvitations } = invitations('https://team.example.org/cloud');
  const endsAt = new Date(Date.now() + 20 * 60 * 1000).toISOString();
  const capacity = vi.fn().mockResolvedValueOnce({ used: 2, seats: 2, endsAt })
    .mockResolvedValue({ used: 1, seats: 2, endsAt });
  studio({ teamWorkspace: vi.fn().mockResolvedValue({ member: { ...owner, workspaceId: 'remote' }, projects: [remoteProject] }),
    inviteHostedMember: invite, teamInvitations, cloudTeamCapacity: capacity });
  await render({ mode: 'invite', workspaceId: 'remote', projectId: remoteProject.id });
  expect(host.textContent).toContain('2 von 2 Plätzen');
  const issue = () => host.querySelector<HTMLButtonElement>('.team-workspace-invite button.primary-button')!;
  expect(issue().disabled).toBe(true);
  await act(async () => issue().click());
  expect(invite).not.toHaveBeenCalled();
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Freie Plätze aktualisieren"]')!.click());
  expect(host.textContent).toContain('1 von 2 Plätzen');
  expect(issue().disabled).toBe(false);
  await click('Einladung erstellen');
  expect(host.querySelector<HTMLInputElement>('.team-workspace-invitation input')?.value).toMatch(/^BLC1\./);
  expect(issue()).toBeNull();
  expect(invite).toHaveBeenCalledTimes(1);
  teamInvitations.mockResolvedValueOnce([]);
  capacity.mockResolvedValue({ used: 2, seats: 2, endsAt });
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(host.querySelector('.team-workspace-invitation')).toBeNull();
  expect(host.textContent).toContain('eingelöst oder zurückgezogen');
  expect(issue().disabled).toBe(true);
  expect(host.textContent).toContain('2 von 2 Plätzen');
});

it('hands a connected owner to the parent, then manages remote invitations and revocation without another team selection', async () => {
  const connection = { workspaceId: 'hosted-workspace', memberId: 'hosted-owner', displayName: 'Ada',
    role: 'owner' as const, coordinatorUrl: 'https://team.example.org' };
  const credential = freshSecret();
  const connect = vi.fn().mockResolvedValue(connection);
  const changed = vi.fn();
  const { invite, teamInvitations, revokeTeamInvitation, id, code } = invitations(connection.coordinatorUrl);
  const revoke = vi.fn().mockResolvedValue(undefined);
  const ownerMember = { ...owner, workspaceId: connection.workspaceId, id: connection.memberId, displayName: 'Ada' };
  const editorMember = { ...ownerMember, id: 'editor', displayName: 'Bea', role: 'editor' };
  const members = vi.fn().mockResolvedValueOnce([ownerMember, editorMember]).mockResolvedValueOnce([ownerMember]);
  studio({ connectHostedOwner: connect, teamWorkspace: vi.fn().mockResolvedValue({ member: ownerMember, projects: [remoteProject] }),
    teamProjectMembers: members, inviteHostedMember: invite, revokeHostedMember: revoke, teamInvitations, revokeTeamInvitation });
  await render({ onConnectionChange: changed });
  const details = await expand('.team-workspace-owner-connect');
  const inputs = details.querySelectorAll('input');
  expect(inputs[1]?.type).toBe('password');
  await fill(inputs[0]!, connection.coordinatorUrl);
  await fill(inputs[1]!, credential);
  await click('Owner-Zugang verbinden');
  expect(connect).toHaveBeenCalledWith({ coordinatorUrl: connection.coordinatorUrl, credential });
  expect(inputs[1]?.value).toBe('');
  expect(host.innerHTML).not.toContain(credential);
  expect(changed).toHaveBeenCalledExactlyOnceWith(connection.workspaceId);
  const scope = { projectId: remoteProject.id, workspaceId: connection.workspaceId };
  await render({ mode: 'invite', ...scope });
  expect(window.studio.teamWorkspace).toHaveBeenCalledWith(connection.workspaceId);
  expect(members).not.toHaveBeenCalled();
  expect(host.querySelectorAll('select')).toHaveLength(1);
  expect(host.querySelector('.team-invite-network, .team-workspace-owner-connect')).toBeNull();
  await click('Einladung erstellen');
  expect(invite).toHaveBeenCalledWith({ ...scope, expectedMemberId: connection.memberId, role: 'editor' });
  expect(teamInvitations).toHaveBeenLastCalledWith({ workspaceId: connection.workspaceId, expectedMemberId: connection.memberId });
  expect(host.querySelector<HTMLInputElement>('.team-workspace-invitation input')?.value).toBe(code);
  await click('Code zurückziehen');
  expect(revokeTeamInvitation).not.toHaveBeenCalled();
  await click('Zurückziehen bestätigen');
  expect(revokeTeamInvitation).toHaveBeenCalledWith({ workspaceId: connection.workspaceId, expectedMemberId: connection.memberId, inviteId: id });
  expect(host.querySelector('.team-workspace-invitation')).toBeNull();
  await render({ mode: 'rights', ...scope });
  expect(members).toHaveBeenCalledExactlyOnceWith({ ...scope, expectedMemberId: connection.memberId });
  const panel = host.querySelector<HTMLElement>('.team-workspace-remote-owner')!;
  expect(panel.querySelector('select')).toBeNull();
  expect(panel.textContent).toContain('Bea');
  expect(panel.textContent).toContain('ganzen Workspace');
  await click('Aus Team entfernen');
  expect(revoke).not.toHaveBeenCalled();
  await click('Entfernen aus dem ganzen Team bestätigen');
  expect(revoke).toHaveBeenCalledWith({ workspaceId: connection.workspaceId, memberId: 'editor', expectedMemberId: connection.memberId });
  expect(members).toHaveBeenCalledTimes(2);
  expect(members).toHaveBeenLastCalledWith({ ...scope, expectedMemberId: connection.memberId });
  expect(panel.textContent).not.toContain('Bea');
});

it.each(['issue', 'refresh', 'revoke', 'reopen'] as const)(
  'hides stale codes, invite rows and confirmations when the saved owner changes during %s', async step => {
    const { invite, teamInvitations, id, code } = invitations('https://team.example.org/cloud');
    const scope = { workspaceId: owner.workspaceId, expectedMemberId: owner.id };
    const changed = new Error('Team action is not permitted for this project.');
    const revokeTeamInvitation = vi.fn().mockRejectedValue(changed);
    studio({ teamWorkspace: vi.fn().mockResolvedValue({ member: owner, projects: [remoteProject] }),
      inviteHostedMember: invite, teamInvitations, revokeTeamInvitation });
    const props = { ...scope, projectId: remoteProject.id, mode: 'invite' as const };
    await render(props);
    expect(teamInvitations).toHaveBeenCalledExactlyOnceWith(scope);
    if (step === 'issue') teamInvitations.mockRejectedValueOnce(changed);
    await click('Einladung erstellen');
    if (step !== 'issue') {
      expect(host.querySelector<HTMLInputElement>('.team-workspace-invitation input')?.value).toBe(code);
      await click('Code zurückziehen');
      if (step === 'revoke') {
        await click('Zurückziehen bestätigen');
        expect(revokeTeamInvitation).toHaveBeenCalledExactlyOnceWith({ ...scope, inviteId: id });
      } else if (step === 'reopen') {
        await render({ ...props, expectedMemberId: 'other-owner' });
      } else {
        teamInvitations.mockRejectedValueOnce(new Error('Coordinator is unavailable.'));
        await act(async () => document.dispatchEvent(new Event('visibilitychange')));
        expect(host.querySelector<HTMLInputElement>('.team-workspace-invitation input')?.value).toBe(code);
        teamInvitations.mockRejectedValueOnce(changed);
        await act(async () => document.dispatchEvent(new Event('visibilitychange')));
      }
    }
    expect(teamInvitations).toHaveBeenLastCalledWith(scope);
    expect(host.querySelector('.team-workspace-invitation, .team-workspace-active-invites, .team-workspace-invite')).toBeNull();
    expect(host.innerHTML).not.toContain(code);
    expect(host.querySelector('[role=alert]')?.textContent).toContain('Zugriff oder Profil hat sich geändert');
    expect(invite).toHaveBeenCalledOnce();
    if (step !== 'revoke') expect(revokeTeamInvitation).not.toHaveBeenCalled();
  });

it('rechecks outstanding invitation metadata when returning to the dialog without a fresh code', async () => {
  const scope = { workspaceId: owner.workspaceId, expectedMemberId: owner.id };
  const teamInvitations = vi.fn().mockResolvedValueOnce([{ id: 'existing', role: 'editor', projectId: remoteProject.id,
    expiresAt: new Date(Date.now() + 60_000).toISOString() }]).mockRejectedValueOnce(new Error('Team access was revoked or is unavailable.'));
  studio({ teamWorkspace: vi.fn().mockResolvedValue({ member: owner, projects: [remoteProject] }), teamInvitations });
  await render({ ...scope, projectId: remoteProject.id, mode: 'invite' });
  expect(host.querySelector('.team-workspace-active-invites')).not.toBeNull();
  await click('Code zurückziehen');
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(teamInvitations.mock.calls).toEqual([[scope], [scope]]);
  expect(host.querySelector('.team-workspace-active-invites')).toBeNull();
  expect(host.querySelector('[role=alert]')?.textContent).toContain('Zugriff oder Profil hat sich geändert');
});

it('clears the old roster when the saved account changes before removing a member', async () => {
  const scope = { workspaceId: owner.workspaceId, expectedMemberId: owner.id };
  const teamProjectMembers = vi.fn().mockResolvedValue([owner, colleague]);
  const revokeHostedMember = vi.fn().mockRejectedValue(new Error('Team account changed before the request was sent.'));
  studio({ teamWorkspace: vi.fn().mockResolvedValue({ member: owner, projects: [remoteProject] }), teamProjectMembers, revokeHostedMember });
  await render({ ...scope, projectId: remoteProject.id, mode: 'rights' });
  await click('Aus Team entfernen');
  await click('Entfernen aus dem ganzen Team bestätigen');
  expect(revokeHostedMember).toHaveBeenCalledExactlyOnceWith({ ...scope, memberId: colleague.id });
  expect(teamProjectMembers).toHaveBeenCalledExactlyOnceWith({ ...scope, projectId: remoteProject.id });
  expect(host.querySelector('.team-workspace-members')).toBeNull();
  expect(host.textContent).not.toContain(colleague.displayName);
  expect(host.querySelector('[role=alert]')).not.toBeNull();
});

it('adds a second project only after an explicit confirmation and shows its private default in the rights dialog', async () => {
  const added: HostedTeamWorkspace = { ...workspace, projectId: 'second-project', defaultMemberAccess: 'none',
    members: [owner, { ...colleague, projectAccess: null }] };
  const changed = vi.fn();
  const add = vi.fn().mockResolvedValue(added);
  studio({ hostedTeamProject: vi.fn().mockResolvedValueOnce(null).mockResolvedValue(added),
    ownedTeamWorkspaces: vi.fn().mockResolvedValue([ownedTeam]), addProjectToTeamWorkspace: add });
  await render({ projectId: added.projectId, onConnectionChange: changed });
  await click('Team erstellen');
  await expand('.team-attach-disclosure');
  expect(host.textContent).toContain('Bestehende und spätere Mitglieder');
  await click('Projekt hinzufügen');
  expect(add).not.toHaveBeenCalled();
  await click('Projekt hinzufügen bestätigen');
  expect(add).toHaveBeenCalledWith({ projectId: added.projectId, workspaceId: workspace.workspaceId });
  expect(changed).toHaveBeenCalledExactlyOnceWith(workspace.workspaceId, added.projectId);
  await render({ mode: 'rights', workspaceId: workspace.workspaceId, projectId: added.projectId });
  const rights = await expand('.team-workspace-member-rights');
  expect(rights.querySelector('select')?.selectedOptions[0]?.textContent).toBe('Projektstandard: kein Zugang');
});

it.each(['invite', 'rights'] as const)('rejects missing or mismatched local targets for %s', async (mode) => {
  const hosted = vi.fn().mockResolvedValueOnce({ ...workspace, workspaceId: 'different-team' })
    .mockResolvedValueOnce({ ...workspace, projectId: 'different-project' }).mockResolvedValueOnce(null);
  studio({ ownedTeamWorkspaces: vi.fn().mockResolvedValue([ownedTeam]), hostedTeamProject: hosted });
  await render({ mode, projectId: 'project' });
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('Wähle zuerst ein Team');
  expect(host.textContent).not.toContain('Rolle ändern');
  expect(hosted).not.toHaveBeenCalled();
  for (const projectId of ['project', 'another-project', 'missing-project']) {
    await render({ mode, workspaceId: workspace.workspaceId, projectId });
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('gehört nicht zu diesem Team');
    expect(host.querySelector('.team-workspace-members, .team-workspace-invite')).toBeNull();
  }
  expect(window.studio.teamInvitations).not.toHaveBeenCalled();
  expect(window.studio.teamTailnetStatus).not.toHaveBeenCalled();
});

it.each(['invite', 'rights'] as const)('blocks remote %s without owner rights or access to the selected project', async (mode) => {
  const teamWorkspace = vi.fn()
    .mockResolvedValueOnce({ member: { ...owner, role: 'admin' }, projects: [remoteProject] })
    .mockResolvedValueOnce({ member: owner, projects: [remoteProject] });
  const members = vi.fn().mockResolvedValue([]);
  studio({ teamWorkspace, teamProjectMembers: members });
  await render({ mode, workspaceId: workspace.workspaceId, projectId: remoteProject.id });
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('Nur der Owner');
  expect(host.querySelector('button, select')).toBeNull();
  await render({ mode, workspaceId: workspace.workspaceId, projectId: 'different-project' });
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('Kein Zugriff auf dieses Projekt');
  expect(host.querySelector('button, select')).toBeNull();
  expect(members).not.toHaveBeenCalled();
  expect(window.studio.teamInvitations).not.toHaveBeenCalled();
});

it('recovers a pending invitation even when the local project cannot be read', async () => {
  const resumeTeamJoin = vi.fn().mockResolvedValue({ workspaceId: 'target' });
  const changed = vi.fn();
  studio({ resumeTeamJoin, hostedTeamProject: vi.fn().mockRejectedValue(new Error('Project unavailable')),
    pendingTeamJoin: vi.fn().mockResolvedValue({ coordinatorUrl: 'https://team.example.org', displayName: 'Ada' }) });
  await render({ projectId: 'p', onConnectionChange: changed });
  expect(host.querySelector('.team-workspace-code-join')).toBeNull();
  await click('Team erstellen');
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('Project unavailable');
  await click('Beitreten');
  await click('Erneut verbinden');
  expect(changed).toHaveBeenCalledWith('target');
});

it('isolates visible codes, pending confirmation and late invitation results across team dialogs', async () => {
  const first = freshInvite('https://first.example.org');
  const late = freshInvite('https://first.example.org');
  const second = freshInvite('https://second.example.org');
  let finish!: (value: typeof late) => void;
  const pending = new Promise<typeof late>((resolve) => { finish = resolve; });
  const invite = vi.fn().mockResolvedValueOnce(first).mockReturnValueOnce(pending).mockResolvedValueOnce(second);
  const dismiss = vi.fn();
  studio({
    teamWorkspace: vi.fn(async (workspaceId: string) => ({ member: { ...owner, workspaceId }, projects: [remoteProject] })),
    teamInvitations: vi.fn(async ({ workspaceId }: { workspaceId: string }) => workspaceId === 'first' ? [{ id: first.inviteId, role: 'editor',
      createdAt: '2027-01-12T12:00:00.000Z', expiresAt: first.expiresAt }] : []),
    inviteHostedMember: invite,
  });
  const open = (workspaceId: string) => act(async () => {
    root.render(<TeamAccessDialog key={`invite:${workspaceId}/${remoteProject.id}`} mode="invite"
      workspaceId={workspaceId} teamName={workspaceId} projectId={remoteProject.id}
      projectName={remoteProject.name} onDismiss={dismiss} />);
  });
  const closeButton = () => host.querySelector<HTMLButtonElement>('button[aria-label="Schließen"]')!;
  const code = () => host.querySelector<HTMLInputElement>('.team-workspace-invitation input')?.value;
  await open('first');
  expect(host.querySelector('dialog[open] h2')?.textContent).toBe('Mitglied einladen');
  expect(host.querySelector('header')?.textContent).toContain(`first · ${remoteProject.name}`);
  await select(host.querySelector('select')!, 'viewer');
  await click('Einladung erstellen');
  expect(invite).toHaveBeenCalledWith({ workspaceId: 'first', projectId: remoteProject.id, role: 'viewer', expectedMemberId: owner.id });
  expect(code()).toBe(makeTeamInviteCode(first.coordinatorUrl, first.inviteSecret));
  await click('Code zurückziehen');
  await open('second');
  expect(host.querySelector('header')?.textContent).toContain(`second · ${remoteProject.name}`);
  expect(code()).toBeUndefined();
  expect(host.innerHTML).not.toContain(first.inviteSecret);
  expect(host.textContent).not.toContain('Zurückziehen bestätigen');
  expect(host.querySelector('select')?.value).toBe('editor');
  await open('first');
  expect(host.textContent).not.toContain('Zurückziehen bestätigen');
  await click('Einladung erstellen');
  expect(closeButton().disabled).toBe(true);
  await act(async () => { host.querySelector('dialog')!.dispatchEvent(new Event('cancel', { cancelable: true })); });
  expect(dismiss).not.toHaveBeenCalled();
  await open('second');
  expect(closeButton().disabled).toBe(false);
  await click('Einladung erstellen');
  expect(invite).toHaveBeenLastCalledWith({ workspaceId: 'second', projectId: remoteProject.id, role: 'editor', expectedMemberId: owner.id });
  await act(async () => { finish(late); });
  expect(code()).toBe(makeTeamInviteCode(second.coordinatorUrl, second.inviteSecret));
  expect(host.innerHTML).not.toContain(late.inviteSecret);
  expect(host.querySelector('.team-workspace-active-invites')).toBeNull();
  await act(async () => { closeButton().click(); });
  expect(dismiss).toHaveBeenCalledOnce();
});

it('does not re-enable invitations when an update fails after the last seat was taken', async () => {
  const { invite, teamInvitations } = invitations('https://team.example.org/cloud');
  const endsAt = new Date(Date.now() + 1800_000).toISOString();
  const capacity = vi.fn().mockResolvedValueOnce({ used: 2, seats: 2, endsAt }).mockRejectedValue(new Error('Unavailable'));
  studio({ teamWorkspace: vi.fn().mockResolvedValue({ member: { ...owner, workspaceId: 'remote' }, projects: [remoteProject] }),
    inviteHostedMember: invite, teamInvitations, cloudTeamCapacity: capacity });
  await render({ mode: 'invite', workspaceId: 'remote', projectId: remoteProject.id });
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(host.textContent).toContain('Zuletzt bestätigt · 2 von 2');
  const issue = host.querySelector<HTMLButtonElement>('.team-workspace-invite button.primary-button')!;
  expect(issue.disabled).toBe(true);
  await act(async () => issue.click());
  expect(invite).not.toHaveBeenCalled();
});

it.each([{}, { shortCode: 'GHJK-MNPQ-RSTV-WXYZ' }])('copies a verified destination separately from the one-use code (%#)', async extra => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  const url = 'https://team.example.org/cloud';
  const created = { ...freshInvite(url), ...extra };
  const invite = vi.fn().mockResolvedValue(created);
  const teamInvitations = vi.fn().mockResolvedValue([]);
  const capacity = vi.fn().mockResolvedValue({ used: 1, seats: 2, joinUrl: url + '/join',
    endsAt: new Date(Date.now() + 100_000).toISOString() });
  studio({ teamWorkspace: vi.fn().mockResolvedValue({ member: { ...owner, workspaceId: 'remote' }, projects: [remoteProject] }),
    inviteHostedMember: invite, teamInvitations, cloudTeamCapacity: capacity });
  await render({ mode: 'invite', workspaceId: 'remote', projectId: remoteProject.id });
  await click('Einladung erstellen');
  const code = host.querySelector<HTMLInputElement>('.team-workspace-invitation input')!.value;
  expect(code).toBe('shortCode' in extra ? extra.shortCode : makeTeamInviteCode(url, created.inviteSecret));
  if ('shortCode' in extra) expect(host.innerHTML).not.toContain(created.inviteSecret);
  expect(writeText).not.toHaveBeenCalled();
  await click('Einladung kopieren');
  expect(writeText).toHaveBeenLastCalledWith(url + '/join\n' + code);
  await click('Code kopieren');
  expect(writeText).toHaveBeenLastCalledWith(code);
});

it.each(['', null, 'ghjk-mnpq-rstv-wxyz', 'GHJKMNPQRSTVWXYZ', 'BLC1.' + freshSecret(), 'GHJK-MNPQ-RSTV-WXYU'])(
  'never falls back to a long code when the server returns a malformed short code (%#)', async shortCode => {
    const created = { ...freshInvite('https://team.example.org/cloud'), shortCode };
    studio({ teamWorkspace: vi.fn().mockResolvedValue({ member: { ...owner, workspaceId: 'remote' }, projects: [remoteProject] }),
      inviteHostedMember: vi.fn().mockResolvedValue(created) });
    await render({ mode: 'invite', workspaceId: 'remote', projectId: remoteProject.id });
    await click('Einladung erstellen');
    expect(host.querySelector('.team-workspace-invitation')).toBeNull();
    expect(host.querySelector('[role=alert]')?.textContent).toContain('gültigen Kurzcode');
    expect(host.innerHTML).not.toContain(created.inviteSecret);
  });

const repoScope = { workspaceId: owner.workspaceId, expectedMemberId: owner.id, projectId: remoteProject.id };
const ownerView = {
  owner: true, grants: [], local: {},
  repositories: [
    { id: '10', fullName: 'studio/app', ownerType: 'Organization', visibility: 'public', revision: 3 },
    { id: '20', fullName: 'studio/cloud', ownerType: 'Organization', visibility: 'private', revision: 5 },
    { id: '30', fullName: 'person/plan', ownerType: 'User', visibility: 'private', revision: 1 },
  ],
};
const recipient = { login: 'sample-person', id: '123' };
async function authorizeGithub() {
  await click('GitHub-Zugriff');
  const grants = host.querySelectorAll<HTMLSelectElement>('.repo-choice select');
  expect(grants).toHaveLength(3);
  expect([...grants].map(field => field.value)).toEqual(['', '', '']);
  expect([...grants[2]!.options].map(option => option.value)).toEqual(['', 'write']);
  await select(grants[0]!, 'write');
  await select(grants[1]!, 'read');
  await fill(host.querySelector<HTMLInputElement>('.repo-access input')!, '@' + recipient.login);
  await click('Einladung prüfen');
  expect(host.textContent).toContain('@' + recipient.login);
  expect(host.textContent).toContain('GitHub ID 123');
  expect(host.textContent).not.toContain('person/plan');
  expect(host.querySelector<HTMLButtonElement>('.repo-access .secondary-button')!.disabled).toBe(true);
  await act(async () => host.querySelector<HTMLInputElement>('.repo-access input[type=checkbox]')!.click());
}

it('creates only a team invitation and directs the owner to the member after joining', async () => {
  const invite = invitations('https://team.example.org/cloud');
  const projectRepositories = vi.fn().mockResolvedValue(ownerView);
  studio({ teamWorkspace: vi.fn().mockResolvedValue({ member: owner, projects: [remoteProject] }),
    inviteHostedMember: invite.invite, teamInvitations: invite.teamInvitations, projectRepositories });
  await render({ ...repoScope, mode: 'invite' });
  expect(host.textContent).toContain('nach dem Beitritt');
  expect(host.textContent).toContain('GitHub-Zugriff');
  expect(host.querySelector('.repo-access')).toBeNull();
  expect(invite.invite).not.toHaveBeenCalled();
  await click('Einladung erstellen');
  expect(projectRepositories).toHaveBeenCalledExactlyOnceWith({ ...repoScope, action:'list' });
  expect(host.querySelector<HTMLInputElement>('.team-workspace-invitation input')?.value).toBe(invite.code);
  expect(host.querySelector('.repo-access')).toBeNull();
});

it('keeps existing invite receipts visible without offering another grant to an open team code', async () => {
  const invite = invitations('https://team.example.org/cloud');
  const projectRepositories = vi.fn().mockResolvedValue({ ...ownerView, grants: [
    { inviteId:invite.id, repositoryId:'20', status:'invited', login:recipient.login, access:'write' },
  ] });
  studio({ teamWorkspace: vi.fn().mockResolvedValue({ member: owner, projects: [remoteProject] }),
    inviteHostedMember: invite.invite, teamInvitations: vi.fn().mockResolvedValue([{ id:invite.id, role:'editor',
      projectId:repoScope.projectId, expiresAt:new Date(Date.now()+3600_000).toISOString() }]), projectRepositories });
  await render({ ...repoScope, mode: 'invite' });
  expect(host.querySelector('.team-workspace-active-invites .repo-access')?.textContent).toContain('studio/cloud');
  expect(host.querySelector('.repo-access button')).toBeNull();
  expect(projectRepositories).toHaveBeenCalledExactlyOnceWith({ ...repoScope, action:'list' });
});

it('preserves ordinary team invitations when the coordinator lacks GitHub support', async () => {
  const invite = invitations('https://team.example.org/cloud');
  const projectRepositories = vi.fn().mockRejectedValue(new Error('unsupported private route'));
  studio({ teamWorkspace: vi.fn().mockResolvedValue({ member: owner, projects: [remoteProject] }),
    inviteHostedMember: invite.invite, teamInvitations: invite.teamInvitations, projectRepositories });
  await render({ ...repoScope, mode: 'invite' });
  expect(host.textContent).not.toContain('unsupported private route');
  await click('Einladung erstellen');
  expect(host.querySelector<HTMLInputElement>('.team-workspace-invitation input')?.value).toBe(invite.code);
  expect(projectRepositories).toHaveBeenCalledTimes(1);
});

it('requires a new confirmation when granting access directly to an existing member', async () => {
  const projectRepositories = vi.fn().mockResolvedValue({ ...ownerView, user: recipient });
  studio({ teamWorkspace: vi.fn().mockResolvedValue({ member: owner, projects: [remoteProject] }),
    teamProjectMembers: vi.fn().mockResolvedValue([owner, colleague]), projectRepositories });
  await render({ ...repoScope, mode: 'rights' });
  await click('GitHub-Zugriff');
  await fill(host.querySelector<HTMLInputElement>('.repo-access input')!, recipient.login);
  await select(host.querySelector<HTMLSelectElement>('.repo-choice select')!, 'read');
  await click('Einladung prüfen');
  const confirm = host.querySelector<HTMLInputElement>('.repo-access input[type=checkbox]')!;
  expect(host.querySelector('.repo-access')?.textContent).toContain(colleague.displayName);
  expect(host.querySelector('.repo-access')?.textContent).toContain('mit dem Mitglied abgeglichen');
  expect(confirm.checked).toBe(false);
  await act(async () => confirm.click());
  await click('Auf GitHub einladen');
  expect(projectRepositories).toHaveBeenLastCalledWith({
    ...repoScope, action: 'invite', user: recipient, target: { memberId: colleague.id }, confirmed:true,
    choices: [{ repositoryId: '10', revision: 3, access: 'read' }],
  });
});

it('does not silently approve changed repository revisions after a GitHub name lookup', async () => {
  const projectRepositories = vi.fn().mockResolvedValueOnce(ownerView)
    .mockResolvedValue({ ...ownerView, user: recipient, repositories: ownerView.repositories.map(r => ({ ...r, revision: 6 })) });
  studio({ teamWorkspace: vi.fn().mockResolvedValue({ member: owner, projects: [remoteProject] }),
    teamProjectMembers: vi.fn().mockResolvedValue([owner, colleague]), projectRepositories });
  await render({ ...repoScope, mode: 'rights' });
  await authorizeGithub();
  expect(host.querySelector<HTMLButtonElement>('.repo-access .secondary-button')!.disabled).toBe(true);
  expect(host.textContent).toContain('erneut prüfen');
  expect(projectRepositories).toHaveBeenCalledTimes(2);
});

it.each([true, false])('revokes only tracked GitHub access after explicitly opting in (%s)', async optIn => {
  const projectRepositories = vi.fn().mockResolvedValue({ ...ownerView, grants: [
    { memberId: colleague.id, repositoryId: '10', status: 'existing', login: recipient.login, access: 'read' },
    { memberId: colleague.id, repositoryId: '20', status: 'invited', login: recipient.login, access: 'write' },
    { memberId: 'other', repositoryId: '30', status: 'invited', login: 'another', access: 'write' },
  ] });
  const revokeHostedMember = vi.fn().mockResolvedValue(undefined);
  studio({ teamWorkspace: vi.fn().mockResolvedValue({ member: owner, projects: [remoteProject] }),
    teamProjectMembers: vi.fn().mockResolvedValueOnce([owner, colleague]).mockResolvedValue([owner]), revokeHostedMember, projectRepositories });
  await render({ ...repoScope, mode: 'rights' });
  await click('Aus Team entfernen');
  const input = host.querySelector<HTMLInputElement>('.repo-access input[type=checkbox]')!;
  expect(input.checked).toBe(false);
  expect(host.textContent).toContain('private Forks');
  if (optIn) await act(async () => input.click());
  expect(projectRepositories).toHaveBeenCalledTimes(1);
  await click('Entfernen aus dem ganzen Team bestätigen');
  expect(revokeHostedMember).toHaveBeenCalledOnce();
  expect(projectRepositories).toHaveBeenCalledTimes(optIn ? 2 : 1);
  if (optIn) expect(projectRepositories).toHaveBeenLastCalledWith({
    ...repoScope, action: 'revoke', target: { memberId: colleague.id }, repositoryIds: ['20'],
  });
});
