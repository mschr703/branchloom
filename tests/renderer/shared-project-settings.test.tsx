// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ProjectSettingsView } from '../../src/renderer/components/ProjectSettingsView';
import { chooseEffort, effortSlider } from './effort-slider';

const scope = { workspaceId: 'workspace-a', projectId: 'project-a', expectedMemberId: 'account-a' };
const project = { id: scope.projectId, name: 'Shared project', canEditDraft: true, canManageTask: false,
  canStartAgent: true, canShareResult: false, canProposePlan: true, canAcceptPlan: false };
const member = { id: scope.expectedMemberId, role: 'editor', displayName: 'Sample account',
  workspaceId: scope.workspaceId, revokedAt: null };
const workspace = { member, projects: [project] };
const roster = { ...member, projectAccess: 'edit', canEditDraft: true, canManageTask: false, canStartAgent: true };
const manager = { workspaceId: scope.workspaceId, agentId: 'profile', agentName: 'Planning profile',
  agentEnabled: true, memberQuestionsEnabled: true };
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const tab = (section: string) => host.querySelector<HTMLButtonElement>('#settings-tab-' + section)!;
const panel = () => host.querySelector<HTMLElement>('[role="tabpanel"]:not([hidden])')!;
const open = () => panel().querySelector<HTMLButtonElement>('.secondary-button')!;
const choose = (section: string) => act(async () => tab(section).click());
const press = (key: string) => act(async () => {
  host.querySelector('[aria-selected="true"]')!.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key }));
});
const row = (label: string) => [...panel().querySelectorAll('dt')].find(item => item.textContent === label)?.nextElementSibling?.textContent;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove(); vi.unstubAllGlobals();
});

function setup() {
  const api = {
    teamWorkspace: vi.fn().mockResolvedValue(workspace),
    teamProjectMembers: vi.fn().mockResolvedValue([roster, { ...roster, id: 'other', displayName: 'Another account' }]),
    teamManagerSettings: vi.fn().mockResolvedValue(manager),
    teamCardCheck: vi.fn().mockResolvedValue({ mode: 'suggest', reviewer: null, testReviewer: null, reviewers: [],
      settings: { mode: null, testReview: 'any', rework: 'ask', perDay: 10 } }),
    teamBoard: vi.fn().mockResolvedValue({ projectPauseState: 'requested', truncated: true,
      columns: [{ startsAgent: true }, { startsAgent: false }], cards: [
        { runGate: { canStart: false, dependencies: [{}] } }, { completedAt: '2026-01-01', runGate: { canStart: false, dependencies: [{}] } },
        { runGate: { canStart: true, dependencies: [{}] } }, {},
      ] }),
    snapshot: vi.fn(), agents: vi.fn(), deviceManagerSettings: vi.fn(), saveTeamManagerSettings: vi.fn(),
  };
  vi.stubGlobal('studio', api);
  const props = { sharedProject: { ...scope, projectName: project.name }, onOpenTeam: vi.fn(),
    onOpenAgents: vi.fn(), onOpenWorkflows: vi.fn(), onLanguageChange: vi.fn(), onThemeChange: vi.fn() };
  const render = (overrides = {}) => act(async () => root.render(<ProjectSettingsView {...props} {...overrides} />));
  return { api, props, render };
}

it('opens project permissions without mounting private panels, and keeps device settings and updates accessible', async () => {
  const { api, props, render } = setup();
  await render({ project: { id: 'local', name: 'Private project' } });
  expect([...host.querySelectorAll('[role="tab"]')].map(button => button.textContent))
    .toEqual(['Teilen & Team', 'Prompts', 'Agenten', 'Prüfungen', 'Workflows', 'Darstellung & Sprache', 'Board', 'Agentenläufe', 'Änderungen', 'Terminal',
      'Mitteilungen', 'Tastenkürzel', 'Spracheingabe', 'Info']);
  expect(host.textContent).not.toContain('Private project');
  expect(host.querySelector('.project-agent-rights, .agent-browser-settings, .team-board-share')).toBeNull();
  expect(panel().querySelector('.shared-project-profile > .setting-icon svg')).not.toBeNull();
  expect([...panel().querySelectorAll('.setting-group')].filter(group => !group.querySelector(':scope > .setting-icon'))).toEqual([]);
  expect(panel().textContent).toContain('2 Personen');
  expect(panel().textContent).toContain(member.displayName);
  expect(panel().textContent).not.toContain('Another account');
  expect(row('Entwürfe bearbeiten')).toBe('Ja');
  expect(row('Aufgaben verwalten')).toBe('Nein');
  expect(row('Pläne vorschlagen')).toBe('Ja');
  expect(row('Pläne freigeben')).toBe('Nein');
  expect(row('Agenten starten')).toBe('Ja');
  expect(row('Ergebnisse teilen')).toBe('Nein');
  expect(api.teamProjectMembers).toHaveBeenCalledExactlyOnceWith(scope);
  expect(api.teamManagerSettings).not.toHaveBeenCalled();
  expect(api.teamBoard).not.toHaveBeenCalled();
  await act(async () => open().click());
  expect(props.onOpenTeam).toHaveBeenCalledOnce();
  await press('Home');
  expect(document.activeElement).toBe(tab('team'));
  await choose('app');
  await act(async () => panel().querySelector<HTMLInputElement>('input[value="ink"]')!.click());
  await act(async () => panel().querySelector<HTMLInputElement>('input[value="en"]')!.click());
  expect(props.onThemeChange).toHaveBeenCalledWith('ink');
  expect(props.onLanguageChange).toHaveBeenCalledWith('en');
  await press('End');
  expect(panel().id).toBe('settings-panel-updates');
  expect(api.snapshot).not.toHaveBeenCalled();
});

const profileName = () => panel().querySelector('.team-project-profile > bdi')?.textContent;

it('shows the confirmed workspace name and follows renames on focus without a profile API', async () => {
  const { api, props, render } = setup();
  await render({ sharedProject: { ...props.sharedProject, projectName: 'Old navigation name' } });
  expect(profileName()).toBe(project.name);
  api.teamWorkspace.mockResolvedValue({ member, projects: [{ ...project, name: 'Renamed project' }] });
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  expect(profileName()).toBe('Renamed project');
  expect(api.snapshot).not.toHaveBeenCalled();
});

it('uses the confirmed name when the profile read fails and clears it on loss of access', async () => {
  const { api, props, render } = setup();
  const teamProjectProfile = vi.fn().mockRejectedValue(new Error('Profile unavailable'));
  vi.stubGlobal('studio', { ...api, teamProjectProfile });
  await render({ sharedProject: { ...props.sharedProject, projectName: 'Old navigation name' } });
  expect(teamProjectProfile).toHaveBeenCalledWith(scope);
  expect(profileName()).toBe(project.name);
  api.teamWorkspace.mockResolvedValue({ ...workspace, member: { ...member, revokedAt: '2026-01-01' } });
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  expect(panel().querySelector('.team-project-profile')).toBeNull();
  expect(api.snapshot).not.toHaveBeenCalled();
});

it('shows readers the description and only names a confirmed project owner from the current roster', async () => {
  const { api, props, render } = setup();
  const reader = { ...roster, role: 'viewer', projectAccess: 'read' };
  const owner = { ...roster, role: 'owner', id: 'owner', displayName: 'Project lead' };
  const admin = { ...roster, role: 'admin', id: 'admin', displayName: 'Another account' };
  const profile = { projectId: scope.projectId, name: project.name, description: 'Release notes', picture: null, revision: 1 };
  const teamProjectProfile = vi.fn().mockResolvedValue(profile);
  vi.stubGlobal('studio', { ...api, teamProjectProfile });
  api.teamWorkspace.mockResolvedValue({ ...workspace, member: reader });
  api.teamProjectMembers.mockResolvedValue([reader, admin, owner]);
  await render();
  expect(teamProjectProfile).toHaveBeenCalledExactlyOnceWith(scope);
  expect(panel().textContent).toContain(profile.description);
  expect(panel().querySelector('.team-project-contact bdi')?.textContent).toBe(owner.displayName);
  expect(panel().textContent).not.toContain(admin.displayName);
  expect(panel().querySelector('.team-project-profile button, textarea')).toBeNull();
  api.teamProjectMembers.mockResolvedValue([reader, owner, { ...admin, role: 'owner' }]);
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  expect(panel().textContent).toContain('Teaminhaber');
  expect(panel().textContent).not.toContain(owner.displayName);
  expect(panel().textContent).not.toContain(admin.displayName);
  await render({ sharedProject: { ...props.sharedProject, expectedMemberId: 'different' } });
  expect(host.textContent).not.toContain(profile.description);
  expect(teamProjectProfile).toHaveBeenCalledTimes(1);
});

const libraryButton = () => [...panel().querySelectorAll<HTMLButtonElement>('button[aria-haspopup="dialog"]')]
  .find(item => item.textContent?.trim() === 'Prompts verwalten');
const libraryDialog = () => document.querySelector<HTMLDialogElement>('dialog.personal-prompts');

it('lists the private prompts for a reader without a chat target and names the renamed project', async () => {
  const { api, props, render } = setup();
  const reader = { ...roster, role: 'viewer', projectAccess: 'read', canStartAgent: false };
  api.teamWorkspace.mockResolvedValue({ member: reader, projects: [{ ...project, canStartAgent: false }] });
  api.teamProjectMembers.mockResolvedValue([reader]);
  const personalPrompts = vi.fn().mockResolvedValue({ library: { revision: 'v1', prompts: [
    { id: 'template', name: 'Private review', message: 'Review {project}', favorite: false, icon: 'check' },
  ] } });
  vi.stubGlobal('studio', { ...api, personalPrompts });
  await render({ sharedProject: { ...props.sharedProject, projectName: 'Old name' } });
  expect(personalPrompts).not.toHaveBeenCalled();
  await choose('prompts');
  expect(panel().textContent).toContain('Persönlich auf diesem Gerät');
  expect(panel().textContent).toContain('Private reviewReview {project}');
  expect(personalPrompts).toHaveBeenCalledExactlyOnceWith({ action: 'read', projectId: scope.projectId,
    team: { workspaceId: scope.workspaceId, expectedMemberId: member.id } });
  await act(async () => libraryButton()!.click());
  await act(async () => libraryDialog()!.querySelector<HTMLButtonElement>('.personal-prompt-list button')!.click());
  expect(libraryDialog()?.textContent).toContain('Review Shared project');
  expect(libraryDialog()?.textContent).not.toContain('In den Entwurf einsetzen');
  await act(async () => libraryDialog()!.querySelector<HTMLButtonElement>('button[aria-label="Schließen"]')!.click());
  expect(libraryDialog()).toBeNull();
  expect(document.activeElement).toBe(libraryButton());
  expect(props.onOpenTeam).not.toHaveBeenCalled();
});

it('updates the project name on focus without losing unsaved prompt edits and closes on revocation', async () => {
  const { api, render } = setup();
  const personalPrompts = vi.fn().mockResolvedValue({ library: { revision: null, prompts: [] } });
  const postTeamProjectMessage = vi.fn();
  vi.stubGlobal('studio', { ...api, personalPrompts, postTeamProjectMessage });
  await render();
  await choose('prompts');
  await act(async () => libraryButton()!.click());
  const dialogProject = () => libraryDialog()?.querySelector('header bdi')?.textContent;
  expect(dialogProject()).toBe(project.name);
  await act(async () => libraryDialog()!.querySelector<HTMLButtonElement>('.secondary-button')!.click());
  const type = (selector: string, value: string) => act(async () => {
    const field = libraryDialog()!.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)!;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await type('input', 'Private review');
  await type('textarea', 'Review {project} before release');

  const renamed = { member, projects: [{ ...project, name: 'Renamed project' }] };
  api.teamWorkspace.mockResolvedValue(renamed);
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  expect(dialogProject()).toBe('Renamed project');
  expect(libraryDialog()?.querySelector('input')?.value).toBe('Private review');
  expect(libraryDialog()?.querySelector('textarea')?.value).toBe('Review {project} before release');

  api.teamWorkspace.mockResolvedValue({ ...renamed, member: { ...member, revokedAt: '2026-01-01' } });
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  expect(libraryDialog()).toBeNull();
  expect(personalPrompts.mock.calls.every(([input]) => input.action === 'read')).toBe(true);
  expect(postTeamProjectMessage).not.toHaveBeenCalled();
});

it('removes private prompts on account change, revocation or archival and discards late results', async () => {
  const { api, props, render } = setup();
  const answer = { library: { revision: 'v1', prompts: [{ id: 'old', name: 'Previous draft', message: 'Hello', favorite: false, icon: 'note' }] } };
  let resolve!: (value: object) => void;
  const personalPrompts = vi.fn().mockImplementationOnce(() => new Promise(done => { resolve = done; })).mockResolvedValue(answer);
  vi.stubGlobal('studio', { ...api, personalPrompts });
  const focus = () => act(async () => { window.dispatchEvent(new Event('focus')); });
  const gone = () => { expect(libraryDialog()).toBeNull(); expect(libraryButton()).toBeUndefined(); expect(document.body.textContent).not.toContain('Previous draft'); };
  await render();
  await choose('prompts');
  await render({ sharedProject: { ...props.sharedProject, expectedMemberId: 'other' } });
  await act(async () => resolve(answer));
  gone();
  await render();
  expect(panel().textContent).toContain('Previous draft');
  await act(async () => libraryButton()!.click());
  api.teamWorkspace.mockResolvedValue({ ...workspace, projects: [{ ...project, archived: true }] });
  await focus();
  gone();
  expect(panel().textContent).toContain('archiviert');
  api.teamWorkspace.mockResolvedValue(workspace);
  await focus();
  await act(async () => libraryButton()!.click());
  api.teamWorkspace.mockResolvedValue({ ...workspace, member: { ...member, revokedAt: '2026-01-01' } });
  await focus();
  gone();
});

it('points to existing agent and workflow views and only reports scoped shared settings', async () => {
  const { api, props, render } = setup();
  await render();
  await press('ArrowRight'); await press('ArrowDown');
  expect(document.activeElement).toBe(tab('agents'));
  expect(api.teamManagerSettings).toHaveBeenCalledExactlyOnceWith(scope.workspaceId, member.id);
  expect(row('Fester Team-Manager')).toBe(manager.agentName);
  expect(row('Fragen von Mitgliedern')).toBe('Mit Planungsrecht');
  await act(async () => open().click());
  expect(props.onOpenAgents).toHaveBeenCalledOnce();
  await press('ArrowDown');
  expect(document.activeElement).toBe(tab('checks'));
  expect(api.teamCardCheck).toHaveBeenCalledExactlyOnceWith({ action: 'settings', projectId: scope.projectId,
    team: { workspaceId: scope.workspaceId, expectedMemberId: member.id } });
  expect(panel().querySelector('.project-design-check')).not.toBeNull();
  expect(api.teamBoard).not.toHaveBeenCalled();
  await press('ArrowDown');
  expect(api.teamBoard).toHaveBeenCalledExactlyOnceWith(scope);
  expect(row('Projektpause')).toBe('Angefordert');
  expect(row('Spalten mit Autostart')).toBe('1');
  expect(row('Karten mit offenen Voraussetzungen')).toBe('1');
  expect(panel().textContent).toContain('Nur die ersten Karten wurden geprüft.');
  await act(async () => open().click());
  expect(props.onOpenWorkflows).toHaveBeenCalledOnce();
  expect(api.agents).not.toHaveBeenCalled();
  expect(api.deviceManagerSettings).not.toHaveBeenCalled();
  expect(api.saveTeamManagerSettings).not.toHaveBeenCalled();
});

it('opens the actual device manager for the confirmed owner and saves the supported level only on this device', async () => {
  const { api, render } = setup();
  const owner = { ...roster, role: 'owner', roleRevision: 1, canManageTask: true };
  const profile = { id: 'planner', kind: 'codex', command: 'codex', enabled: true, model: 'model-a', name: 'Planner', args: [], efforts: ['low', 'high'] };
  const device = { workspaceId: scope.workspaceId, projectId: scope.projectId, memberId: owner.id };
  const settings = { ...device, revision: 3, agentId: null, profiles: [profile], attempts: 0, limit: 5 };
  api.teamWorkspace.mockResolvedValue({ member: owner, projects: [{ ...project, canAcceptPlan: true, canManageTask: true }] });
  api.teamProjectMembers.mockResolvedValue([owner]);
  api.teamManagerSettings.mockResolvedValue({ workspaceId: scope.workspaceId, repliesSupported: false });
  api.teamBoard.mockResolvedValue({ columns: [], cards: [], projectPauseState: 'active' });
  api.agents.mockResolvedValue([profile]);
  api.deviceManagerSettings.mockResolvedValue(settings);
  const saveDeviceManager = vi.fn().mockResolvedValue({ ...settings, revision: 4, agentId: profile.id, effort: 'high' });
  const conversationAgent = vi.fn().mockResolvedValue({ settings: { agentId: profile.id }, overrideId: profile.id, workflowId: null });
  Object.assign(api, { supportsDeviceManager: () => true, conversationAgent, saveDeviceManager });
  await render({ initialSection: 'agents' });
  expect(api.deviceManagerSettings).not.toHaveBeenCalled();
  await act(async () => panel().querySelector<HTMLButtonElement>('.agent-role-settings > .role-trigger')!.click());
  expect(api.deviceManagerSettings).toHaveBeenCalledWith(device);
  expect(conversationAgent).toHaveBeenCalledWith({ projectId: scope.projectId, role: 'design',
    team: { workspaceId: scope.workspaceId, expectedMemberId: owner.id } });
  const picker = panel().querySelector<HTMLSelectElement>('.device-manager-profile select')!;
  await act(async () => { picker.value = profile.id; picker.dispatchEvent(new Event('change', { bubbles: true })); });
  await act(async () => chooseEffort(effortSlider(panel()), 'high'));
  expect(saveDeviceManager).not.toHaveBeenCalled();
  await act(async () => panel().querySelector<HTMLButtonElement>('.device-manager-profile .secondary-button')!.click());
  expect(saveDeviceManager).toHaveBeenCalledExactlyOnceWith({ ...device, agentId: profile.id, expectedRevision: 3, effort: 'high', effortModel: profile.model });
  expect(api.saveTeamManagerSettings).not.toHaveBeenCalled();
  expect(panel().querySelector('.device-manager-profile')?.textContent).toContain('High');
  api.teamProjectMembers.mockResolvedValue([]);
  await act(async () => document.dispatchEvent(new Event('visibilitychange')));
  expect(panel().querySelector('.device-manager-profile')).toBeNull();
});

it('loads only personal ideas for a reader and keeps manager, implementation and design choices private', async () => {
  const { api, render } = setup();
  const reader = { ...roster, role: 'viewer', projectAccess: 'read', canStartAgent: false };
  api.teamWorkspace.mockResolvedValue({ member: reader, projects: [{ ...project, canStartAgent: false }] });
  api.teamProjectMembers.mockResolvedValue([reader]);
  api.agents.mockResolvedValue([]);
  const conversationAgent = vi.fn().mockResolvedValue({ settings: { agentId: null }, overrideId: null, workflowId: null });
  Object.assign(api, { supportsDeviceManager: () => true, conversationAgent });
  await render({ initialSection: 'agents' });
  await act(async () => panel().querySelector<HTMLButtonElement>('.agent-role-settings > .role-trigger')!.click());
  expect(conversationAgent).toHaveBeenCalledExactlyOnceWith({ projectId: scope.projectId, role: 'ideas',
    team: { workspaceId: scope.workspaceId, expectedMemberId: member.id } });
  expect(panel().querySelector('[data-task=design], .device-manager, .shared-agent-choice, .role-library')).toBeNull();
  expect(api.deviceManagerSettings).not.toHaveBeenCalled();
});

it('uses actual read access, verifies the manager workspace and never presents unavailable replies as enabled', async () => {
  const { api, render } = setup();
  api.teamProjectMembers.mockResolvedValue([{ ...roster, projectAccess: 'read' }]);
  await render({ language: 'en' });
  expect(open().textContent).toContain('View members');
  expect(row('Start agents')).toBe('No');
  api.teamManagerSettings.mockResolvedValueOnce({ ...manager, repliesSupported: false });
  await choose('agents');
  expect(row('Questions from members')).toBe('Team replies unavailable');
  api.teamManagerSettings.mockResolvedValue({ ...manager, workspaceId: 'foreign' });
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  expect(panel().querySelector('[role="alert"]')).not.toBeNull();
  expect(host.textContent).not.toContain(manager.agentName);
  expect(open()).toBeNull();
});

it('links owners to team administration and keeps missing or disabled agent settings distinct', async () => {
  const { api, props, render } = setup();
  api.teamWorkspace.mockResolvedValue({ ...workspace, member: { ...member, role: 'owner' } });
  api.teamProjectMembers.mockResolvedValue([{ ...roster, role: 'owner' }]);
  api.teamManagerSettings.mockResolvedValue({ ...manager, agentEnabled: false });
  api.teamBoard.mockResolvedValue({ columns: [{}], cards: [], projectPauseState: 'paused', truncated: false });
  await render();
  expect(open().textContent).toContain('Team verwalten');
  await act(async () => open().click());
  expect(props.onOpenTeam).toHaveBeenCalledOnce();
  await choose('agents');
  expect(row('Fester Team-Manager')).toContain('deaktiviert');
  expect(row('Fragen von Mitgliedern')).toBe('Nein');
  await choose('workflows');
  expect(row('Projektpause')).toBe('Ja');
  expect(row('Spalten mit Autostart')).toBeUndefined();
  expect(api.deviceManagerSettings).not.toHaveBeenCalled();
});

it('clears views immediately on account changes and refuses late, revoked and downgraded access', async () => {
  const { api, props, render } = setup();
  let resolve!: (members: object[]) => void;
  api.teamProjectMembers.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  await render();
  await render({ sharedProject: { ...props.sharedProject, expectedMemberId: 'new' } });
  await act(async () => resolve([roster]));
  expect(host.textContent).not.toContain(member.displayName);
  expect(api.teamProjectMembers).toHaveBeenCalledTimes(1);
  expect(panel().querySelector('[role="alert"]')).not.toBeNull();
  await render();
  expect(panel().textContent).toContain(member.displayName);
  api.teamWorkspace.mockResolvedValueOnce(workspace).mockResolvedValueOnce({ member, projects: [{ ...project, canStartAgent: false }] });
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  expect(panel().textContent).not.toContain(member.displayName);
  expect(open()).toBeNull();
  await act(async () => panel().querySelector<HTMLButtonElement>('[role="alert"] button')!.click());
  expect(panel().textContent).toContain(member.displayName);
  api.teamWorkspace.mockResolvedValue({ ...workspace, member: { ...member, revokedAt: '2026-05-01' } });
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  expect(panel().textContent).not.toContain(member.displayName);
  expect(open()).toBeNull();
  await choose('app');
  expect(panel().querySelector('.theme-settings')).not.toBeNull();
});
