// @vitest-environment jsdom
import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TeamWorkspaceSettings } from '../../src/renderer/components/TeamWorkspaceSettings';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { LanguagePreference } from '../../src/renderer/language';

const person = (id: string, role: string, more = {}) => ({ id, workspaceId: 'workspace', displayName: id, role, revokedAt: null,
  roleRevision: 0, projectAccess: null, extraCapabilities: [], ...more });
const owner = person('owner', 'owner');
const project = { id: 'project', name: 'Synthetic project' };
const expiresAt = '2099-01-01T00:00:00.000Z';
const row = (id: string, role: string, more = {}) => ({ id, role, projectId: project.id,
  createdAt: '2026-12-22T09:00:00.000Z', expiresAt, ...more });
const boxLabel = 'GitHub-Verbindung erforderlich';
let host: HTMLDivElement, root: ReturnType<typeof createRoot>;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

function setup({ offers = { planningRole: true, githubInvites: true } as object, local = false, invitations = [] as object[],
  members = [owner] as object[] } = {}) {
  const rows = [...invitations];
  const state = { offers };
  const issued = (role: string, more = {}) => {
    rows.push(row('fresh', role === 'planner' ? 'developer' : role, { ...(role === 'planner' && { planningOnly: true }), ...more }));
    return { inviteId: 'fresh', inviteSecret: 'x'.repeat(43), expiresAt, ...more };
  };
  const api = {
    ownedTeamWorkspaces: vi.fn(async () => local ? [{ workspaceId: 'workspace', name: 'Team', projectCount: 1, memberCount: 1 }] : []),
    hostedTeamProject: vi.fn(async () => ({ workspaceId: 'workspace', projectId: project.id, name: 'Team',
      coordinatorUrl: 'http://127.0.0.1:4567', defaultMemberAccess: 'edit', members })),
    teamTailnetStatus: vi.fn(async () => ({ enabled: false, coordinatorUrl: null, reconnecting: false })),
    teamWorkspace: vi.fn(async () => ({ member: owner, projects: [project], ...state.offers })),
    teamInvitations: vi.fn(async () => [...rows]),
    teamProjectMembers: vi.fn(async () => members),
    inviteHostedMember: vi.fn(async (input: { role: string; githubRequired?: boolean }) => ({
      ...issued(input.role, input.githubRequired === undefined ? {} : { githubRequired: input.githubRequired }),
      shortCode: '0123-4567-89AB-CDEF', coordinatorUrl: 'https://service.example.test/cloud' })),
    inviteTeamMember: vi.fn(async (input: { role: string }) => ({ ...issued(input.role), coordinatorUrl: 'http://127.0.0.1:4567' })),
  };
  vi.stubGlobal('studio', api);
  const render = (mode: ComponentProps<typeof TeamWorkspaceSettings>['mode'] = 'invite', language: LanguagePreference = 'de') =>
    act(async () => root.render(<UiLanguageContext.Provider value={language}>
      <TeamWorkspaceSettings mode={mode} workspaceId="workspace" projectId={project.id} projectName={project.name} />
    </UiLanguageContext.Provider>));
  const role = () => host.querySelector<HTMLSelectElement>('.team-workspace-invite select')!;
  const choose = (value: string) => act(async () => {
    role().value = value;
    role().dispatchEvent(new Event('change', { bubbles: true }));
  });
  const box = () => host.querySelector<HTMLInputElement>('.team-workspace-invite input[type="checkbox"]');
  const toggle = () => act(async () => box()!.click());
  const click = (label: string) => act(async () => {
    const button = [...host.querySelectorAll('button')].find(item => item.textContent?.trim() === label);
    expect(button, label).toBeTruthy();
    button!.click();
  });
  const issue = () => host.querySelector('.team-workspace-invitation');
  return { api, state, render, role, choose, box, toggle, click, issue };
}

it('fixes the GitHub condition to the role and lets only a planning code go without it', async () => {
  const f = setup();
  await f.render();
  expect(f.box()?.closest('label')?.textContent).toContain(boxLabel);
  expect(f.box()).toMatchObject({ checked: true, disabled: true });
  expect(host.textContent).toContain('Nur bei „Nur Planung“ abwählbar.');
  expect([...f.role().options].map(option => option.value)).toEqual(['editor', 'developer', 'planner', 'viewer', 'admin']);

  await f.choose('planner');
  expect(f.box()).toMatchObject({ checked: true, disabled: false });
  expect(host.querySelector('#team-invite-role-hint')?.textContent).toContain('Quellcode, Code-Belege und Agentenstarts bleiben gesperrt');
  expect(host.textContent).not.toContain('Nur bei „Nur Planung“ abwählbar.');
  await f.toggle();
  expect(f.box()?.checked).toBe(false);

  for (const role of ['developer', 'admin', 'viewer', 'editor']) {
    await f.choose(role);
    expect(f.box(), role).toMatchObject({ checked: true, disabled: true });
    await f.choose('planner');
    expect(f.box(), role).toMatchObject({ checked: true, disabled: false });
    await f.toggle();
  }
  await f.click('Einladung erstellen');
  expect(f.api.inviteHostedMember).toHaveBeenCalledExactlyOnceWith({ workspaceId: 'workspace', projectId: project.id,
    role: 'planner', expectedMemberId: 'owner', githubRequired: false });
  expect(f.issue()?.textContent).toContain('Nur Planung');
  expect(f.issue()?.textContent).toContain('Ohne GitHub-Verbindung möglich');
});

it('sends the condition for a role with code and shows it next to the new code', async () => {
  const f = setup();
  await f.render();
  await f.choose('developer');
  await f.click('Einladung erstellen');
  expect(f.api.inviteHostedMember).toHaveBeenCalledExactlyOnceWith({ workspaceId: 'workspace', projectId: project.id,
    role: 'developer', expectedMemberId: 'owner', githubRequired: true });
  expect(f.issue()?.textContent).toContain('Entwicklung');
  expect(f.issue()?.textContent).toContain(boxLabel);
  await f.choose('planner');
  expect(f.issue()).toBeNull();
});

it('promises nothing that an older service does not know', async () => {
  const f = setup({ offers: {} });
  await f.render();
  expect(f.box()).toBeNull();
  expect([...f.role().options].map(option => option.value)).toEqual(['editor', 'developer', 'viewer', 'admin']);
  await f.click('Einladung erstellen');
  expect(f.api.inviteHostedMember).toHaveBeenCalledExactlyOnceWith({ workspaceId: 'workspace', projectId: project.id,
    role: 'editor', expectedMemberId: 'owner' });
  expect(f.issue()?.textContent).toContain('Mitglied');
  expect(f.issue()?.textContent).not.toContain('GitHub');
});

it('invites for planning from this computer without a GitHub condition', async () => {
  const f = setup({ local: true });
  await f.render();
  expect(f.box()).toBeNull();
  await f.choose('planner');
  await f.click('Einladung erstellen');
  expect(f.api.inviteTeamMember).toHaveBeenCalledExactlyOnceWith({ projectId: project.id, role: 'planner', transport: 'local' });
  expect(f.issue()?.textContent).toContain('Nur Planung');
  expect(host.textContent).not.toContain('GitHub-Verbindung');
});

it.each([
  ['the GitHub condition', { planningRole: true }, 'planner'],
  ['the planning role', { githubInvites: true }, 'viewer'],
])('creates no code when the service no longer offers %s that was shown', async (_name, offers, left) => {
  const f = setup();
  await f.render();
  await f.choose('planner');
  await f.toggle();
  f.state.offers = offers;
  await f.click('Einladung erstellen');
  expect(f.api.inviteHostedMember).not.toHaveBeenCalled();
  expect(host.querySelector('[role="alert"]')?.textContent).toBe('Die Regeln für Einladungen haben sich geändert. Prüfe Rolle und GitHub-Verbindung und erstelle den Code dann erneut.');
  expect(f.role().value).toBe(left);
  expect(f.box()?.checked ?? 'none').toBe('githubInvites' in offers ? true : 'none');
  await f.click('Einladung erstellen');
  expect(f.api.inviteHostedMember).toHaveBeenCalledOnce();
});

it('names the role and the condition of every open code', async () => {
  const f = setup({ invitations: [row('a', 'developer', { planningOnly: true, githubRequired: false }),
    row('b', 'editor', { githubRequired: true }), row('c', 'viewer')] });
  await f.render();
  const lines = [...host.querySelectorAll('.team-workspace-active-invites li')].map(item => item.textContent ?? '');
  expect(lines[0]).toMatch(/^Nur Planung · bis .*Ohne GitHub-Verbindung möglich/);
  expect(lines[1]).toMatch(/^Mitglied · bis .*GitHub-Verbindung erforderlich/);
  expect(lines[2]).toMatch(/^Ansicht · bis /);
  expect(lines[2]).not.toContain('GitHub');
});

it.each([false, true])('shows who takes part in planning only (own computer: %s)', async local => {
  const f = setup({ local, members: [owner, person('Kim', 'developer', { planningOnly: true }), person('Lee', 'developer')] });
  await f.render('rights');
  const lines = [...host.querySelectorAll('.team-workspace-member-line')].map(item => item.textContent ?? '');
  expect(lines[1]).toContain('Nur Planung');
  expect(lines[2]).toContain('Entwicklung');
});

it.each([
  ['en', 'Planning only · No code', 'GitHub connection required'],
  ['fr', 'Planification seule · Sans code', 'Connexion GitHub obligatoire'],
  ['zh-CN', '仅规划 · 无代码权限', '需要关联 GitHub'],
  ['ru', 'Только планирование · Без кода', 'Требуется подключение GitHub'],
] as const)('offers the same choice in %s', async (language, option, label) => {
  const f = setup();
  await f.render('invite', language);
  expect([...f.role().options].map(item => item.textContent)).toContain(option);
  expect(f.box()?.closest('label')?.textContent).toContain(label);
});
