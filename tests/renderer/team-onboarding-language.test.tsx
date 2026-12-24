// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { TeamProjectDiscussion } from '../../src/renderer/components/TeamProjectDiscussion';
import { TeamEntry } from '../../src/renderer/components/TeamAccess';
import { ManagedTeamProjects } from '../../src/renderer/components/ManagedTeamProjects';
import { TeamWorkspaceSettings } from '../../src/renderer/components/TeamWorkspaceSettings';
import { TeamMemberOverview } from '../../src/renderer/components/TeamWorkspaceView';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { LanguagePreference } from '../../src/renderer/language';

const origin = 'https://service.example.test';
const inviteCode = '0123-4567-89AB-CDEF';
const expiresAt = '2099-01-01T10:00:00Z';
const scope = { workspaceId: 'ws', projectId: 'p' };
const team = { workspaceName: 'Team A', projectName: 'Einstellungen', role: 'editor', expiresAt };
const shared = { id: 'p', name: team.projectName, primary: true, access: [] };
const cases = [
  ['de', 'Einladung prüfen', 'Konto anlegen und beitreten', 'Projekt anlegen', 'Einladung erstellen', 'Code kopieren', 'Mitglieder'],
  ['en', 'Check invitation', 'Create account and join', 'Create project', 'Create invitation', 'Copy code', 'Members'],
  ['fr', 'Vérifier l’invitation', 'Créer un compte et rejoindre l’équipe', 'Créer le projet', 'Créer une invitation', 'Copier le code', 'Membres'],
  ['zh-CN', '验证邀请', '创建账户并加入团队', '创建项目', '创建邀请', '复制邀请码', '成员'],
  ['ru', 'Проверить приглашение', 'Создать аккаунт и вступить', 'Создать проект', 'Создать приглашение', 'Копировать код', 'Участники'],
] as const;

function setup(language: LanguagePreference) {
  const api = {
    teamConnections: async () => [],
    ownedTeamWorkspaces: async () => [],
    pendingTeamJoin: async () => null,
    cloudAccountOrigin: async () => origin,
    inspectTeamInviteCode: vi.fn(async () => ({ coordinatorUrl: origin })),
    previewCloudInvitation: vi.fn(async () => team),
    connectCloudAccount: vi.fn(),
    teamWorkspace: async () => ({ member: { id: 'owner', workspaceId: scope.workspaceId, role: 'owner' }, projects: [shared] }),
    cloudTeamCapacity: async () => ({ used: 1, seats: 4, endsAt: expiresAt, projectManagement: true }),
    teamProjectDirectory: async () => ({ workspaceId: 'ws', memberId: 'owner', projects: [shared], limit: 3, members: [] }),
    createManagedTeamProject: vi.fn(async () => ({ id: 'new' })),
    changeManagedProjectAccess: vi.fn(),
    teamInvitations: async () => [],
    inviteHostedMember: vi.fn(async () => ({ inviteId: 'invite', coordinatorUrl: origin + '/cloud', shortCode: inviteCode, expiresAt })),
  };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', api);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(async () => {
    await act(async () => { root.unmount(); });
    host.remove();
    vi.unstubAllGlobals();
  });
  const render = (content: React.ReactNode) => act(async () => {
    root.render(<UiLanguageContext.Provider value={language}>{content}</UiLanguageContext.Provider>);
  });
  const click = (selector: string) => act(async () => { host.querySelector<HTMLElement>(selector)!.click(); });
  const fill = (selector: string, value: string) => act(async () => {
    const field = host.querySelector<HTMLInputElement>(selector)!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  return { api, host, render, click, fill };
}

it.each(cases)('checks a code and displays registration without changing the user or project data in %s',
  async (language, check, register) => {
    const { api, host, render, click, fill } = setup(language);
    await render(<TeamEntry mode="start" />);
    await fill('.team-code-field input', inviteCode);
    expect(host.querySelector('.team-preview-invitation')?.textContent).toBe(check);
    await click('.team-preview-invitation');
    expect(api.previewCloudInvitation).toHaveBeenCalledExactlyOnceWith(inviteCode);
    expect(host.querySelector('.team-code-summary')?.textContent).toContain(team.projectName);
    expect(host.querySelector('.team-workspace-code-join button[type=submit]')?.textContent).toBe(register);
    expect(host.innerHTML).not.toContain(inviteCode);
    await click('.team-workspace-code-join button[type=submit]');
    expect(host.querySelector('[role=alert]')?.textContent?.length).toBeGreaterThan(10);
    expect(api.connectCloudAccount).not.toHaveBeenCalled();
  });

it.each(cases)('keeps project creation and invitations scoped to the owner in %s',
  async (language, _check, _register, create, invite, copy, members) => {
    const { api, host, render, click, fill } = setup(language);
    await render(<ManagedTeamProjects {...scope} visible offline={false} expectedMemberId="owner" onChanged={() => undefined} />);
    await act(async () => {
      host.querySelector('summary')!.click();
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(host.querySelector('button[type=submit]')?.textContent).toBe(create);
    await fill('input', 'Board · Планы');
    await click('button[type=submit]');
    expect(api.createManagedTeamProject).toHaveBeenCalledExactlyOnceWith({
      workspaceId: 'ws', expectedMemberId: 'owner', requestId: expect.any(String), name: 'Board · Планы',
    });
    expect(api.changeManagedProjectAccess).not.toHaveBeenCalled();
    await render(<TeamWorkspaceSettings {...scope} mode="invite" projectName={team.projectName} />);
    expect(host.querySelector('.team-workspace-invite .primary-button')?.textContent).toBe(invite);
    await click('.team-workspace-invite .primary-button');
    expect(api.inviteHostedMember).toHaveBeenCalledExactlyOnceWith({ ...scope, expectedMemberId: 'owner', role: 'editor' });
    expect(host.querySelector('.team-copy-invitation')?.getAttribute('aria-label')).toBe(copy);
    await render(<TeamMemberOverview hosted={null} projectMembers={[]} />);
    expect(host.querySelector('.team-members-overview')?.getAttribute('aria-label')).toBe(members);
  });

it('switches chat controls without rewriting a message, person, project card or unsent draft', async () => {
  const { api, host, render } = setup('fr');
  const message = 'Senden · Allgemein · Команда';
  const draft = 'Nachricht an dein Team … $&';
  const input = {
    id: 'm', projectId: scope.projectId, mutationId: 'original', topicCardId: null,
    authorId: 'other', authorName: 'Mitglieder', body: message, createdAt: '2026-01-01T10:00:00Z',
  };
  Object.assign(api, {
    teamDiscussionPage: async () => ({ messages: [input], topicCardIds: ['card'] }), listTeamTopicMutes: async () => [],
    listTeamManagerReplies: async () => [], pendingTeamProjectMessages: async () => [],
    teamManagerSettings: async () => ({ workspaceId: scope.workspaceId }),
  });
  const view = (language: LanguagePreference) => <UiLanguageContext.Provider value={language}>
    <TeamProjectDiscussion {...scope} memberId="me" canPost active topicCards={[{ id: 'card', title: 'Einstellungen' }]} />
  </UiLanguageContext.Provider>;
  await render(view('fr'));
  const field = host.querySelector<HTMLTextAreaElement>('#team-discussion-body')!;
  expect(field.placeholder).toBe('Message à l’équipe. Utilisez @ pour mentionner quelqu’un.');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, draft);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await render(view('zh-CN'));
  expect(host.querySelector('.team-discussion-channels')?.textContent).toContain('常规');
  expect(host.querySelector('.team-discussion-channels')?.textContent).toContain('Einstellungen');
  expect(host.querySelector('.team-discussion-messages')?.textContent).toContain(message);
  expect(host.querySelector('.team-discussion-messages')?.textContent).toContain(input.authorName);
  expect(field.placeholder).toBe('给团队发消息。输入 @ 可提及某人。');
  expect(field.value).toBe(draft);
});
