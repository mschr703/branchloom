// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { TeamProjectChatPane } from '../../src/renderer/components/TeamProjectChatPane';
import { ProjectChatHost } from '../../src/renderer/components/ProjectChatHost';

const previousStudio = window.studio;
afterEach(() => { Object.defineProperty(window, 'studio', { configurable: true, value: previousStudio });
  document.body.replaceChildren(); });

async function mount(api: Record<string, unknown>) {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    pendingTeamProjectMessages: vi.fn().mockResolvedValue([]),
    listTeamManagerReplies: vi.fn().mockResolvedValue([]),
    listTeamTopicMutes: vi.fn().mockResolvedValue([]), ...api,
  } });
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  await act(async () => { root.render(<TeamProjectChatPane projectId="project" active />); });
  return { host, root, unmount: async () => { await act(async () => root.unmount()); host.remove(); } };
}

it('opens project planning from a teammate’s general request, keeping the card option and enforcing live admin rights', async () => {
  const body = 'Sortiere unser Spiel und trenne die Erklärungen';
  const message = { id: 'm', projectId: 'remote', topicCardId: null, authorId: 'peer', authorName: 'Alex',
    body, createdAt: '2026-01-03T08:30:00Z' };
  const can = { id: 'remote', canEditDraft: true, canProposePlan: true, canManageTask: true, canAcceptPlan: true, canStartAgent: true };
  const member = { id: 'admin', role: 'admin', workspaceId: 'team' };
  const teamWorkspace = vi.fn().mockResolvedValue({ member, projects: [can] });
  const projectPlanning = vi.fn().mockResolvedValue({ canPlan: true, canApply: true, cards: [], agents: [],
    status: 'idle', total: 0, excluded: { archived: 0, completed: 0, locked: 0 } });
  const proposeTeamCardPlanning = vi.fn(), postTeamProjectMessage = vi.fn(), closeChat = vi.fn();
  const view = await mount({ teamProjectLink: vi.fn().mockResolvedValue(null), teamWorkspace,
    teamBoard: vi.fn().mockResolvedValue({ cards: [{ id: 'one', title: 'Auswahl', revision: 1 }] }),
    listTeamProjectMessages: vi.fn().mockResolvedValue([message]),
    teamManagerSettings: vi.fn().mockResolvedValue({ workspaceId: 'team', repliesSupported: false }),
    projectPlanning, proposeTeamCardPlanning, postTeamProjectMessage });
  try {
    await act(async () => view.root.render(<ProjectChatHost page={false} open onClose={closeChat} scope="team">
      <TeamProjectChatPane projectId="remote" remoteWorkspaceId="team" expectedMemberId="admin" active />
    </ProjectChatHost>));
    const open = view.host.querySelector<HTMLButtonElement>('.team-message-actions .pp-open')!;
    expect(open.textContent).toBe('Board nach dieser Nachricht ordnen');
    expect(projectPlanning).not.toHaveBeenCalled();
    open.focus();
    await act(async () => open.click());
    const dialog = document.querySelector<HTMLDialogElement>('dialog.pp-dialog[open]')!;
    expect(dialog.parentNode).toBe(document.body);
    expect(dialog.querySelector('textarea')?.value).toBe(body);
    expect(dialog.textContent).toContain('keine offenen Karten');
    expect(dialog.textContent).toContain('Standardprofil mit Codex oder Claude Code');
    expect(dialog.querySelector<HTMLButtonElement>('footer .primary-button')?.disabled).toBe(true);
    expect(view.host.querySelector('.team-chat-planning-draft')).toBeNull();
    expect(projectPlanning).toHaveBeenCalledExactlyOnceWith({ action: 'read', projectId: 'remote',
      team: { workspaceId: 'team', expectedMemberId: 'admin' } });
    await act(async () => {
      dialog.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
      dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
    });
    expect(document.querySelector('.pp-dialog')).toBeNull();
    expect(document.activeElement).toBe(open);
    expect(closeChat).not.toHaveBeenCalled();
    await act(async () => open.click());
    teamWorkspace.mockResolvedValue({ member: { ...member, role: 'editor' }, projects: [can] });
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(document.querySelector('.pp-dialog, .team-message-actions .pp-open')).toBeNull();
    const card = [...view.host.querySelectorAll<HTMLButtonElement>('.team-message-actions button')]
      .find(button => button.textContent === 'Planung aus Nachricht vorschlagen')!;
    await act(async () => card.click());
    expect(view.host.querySelector('.team-chat-planning-draft')?.textContent).toContain(body);
    expect(postTeamProjectMessage).not.toHaveBeenCalled();
    expect(proposeTeamCardPlanning).not.toHaveBeenCalled();
    expect(projectPlanning).toHaveBeenCalledTimes(2);
  } finally { await view.unmount(); }
});

it('only opens a linked, currently authorized team conversation', async () => {
  const listTeamProjectMessages = vi.fn().mockResolvedValue([{
    id: 'message', projectId: 'project', mutationId: 'mutation', authorId: 'other',
    authorName: 'Teammate', body: 'Shared plan', createdAt: '2026-12-04T20:00:00.000Z',
  }]);
  const view = await mount({ teamProjectLink: vi.fn().mockResolvedValue({ workspaceId: 'workspace' }),
    teamWorkspace: vi.fn().mockResolvedValue({ member: { id: 'member' }, projects: [{ id: 'project', canEditDraft: false }] }),
    teamBoard: vi.fn().mockResolvedValue({ cards: [] }),
    listTeamProjectMessages });
  try {
    expect(view.host.textContent).toContain('Shared plan');
    expect(view.host.querySelector('textarea')).toBeNull();
    expect(listTeamProjectMessages).toHaveBeenCalledWith({ workspaceId: 'workspace', projectId: 'project', expectedMemberId: 'member', topicCardId: null });
  } finally { await view.unmount(); }
});

it('does not expose a team transcript when the project is not linked', async () => {
  const listTeamProjectMessages = vi.fn();
  const view = await mount({ teamProjectLink: vi.fn().mockResolvedValue(null), listTeamProjectMessages });
  try {
    expect(view.host.textContent).toContain('noch keinem Team-Workspace zugeordnet');
    expect(listTeamProjectMessages).not.toHaveBeenCalled();
  } finally { await view.unmount(); }
});

it('opens an exact remote card without consulting local links, replaying drafts or exposing local controls', async () => {
  const teamProjectLink = vi.fn().mockResolvedValue(null);
  const postTeamProjectMessage = vi.fn();
  const teamWorkspace = vi.fn().mockResolvedValue({ member: { id: 'editor', role: 'editor' },
    projects: [{ id: 'remote', canEditDraft: true, canProposePlan: true }] });
  const teamBoard = vi.fn().mockResolvedValue({ cards: [{ id: 'card', title: 'Review' }] });
  const listTeamProjectMessages = vi.fn().mockResolvedValue([]);
  const view = await mount({ teamProjectLink, teamWorkspace, teamBoard, listTeamProjectMessages, postTeamProjectMessage,
    teamManagerSettings: vi.fn().mockResolvedValue({ workspaceId: 'other', agentId: 'model', agentName: 'Manager' }),
    teamCardRunEvents: vi.fn().mockResolvedValue({ events: [], hasMore: false }) });
  const chat = (active: boolean) => <TeamProjectChatPane projectId="remote" remoteWorkspaceId="other"
    active={active} focusTopic={{ cardId: 'card', token: 1 }} />;
  try {
    teamProjectLink.mockClear();
    await act(async () => view.root.render(chat(true)));
    expect(teamProjectLink).not.toHaveBeenCalled();
    expect(teamBoard).toHaveBeenCalledWith({ workspaceId: 'other', projectId: 'remote',
      expectedMemberId: 'editor', focusCardId: 'card' });
    expect(listTeamProjectMessages).toHaveBeenCalledExactlyOnceWith({ workspaceId: 'other', projectId: 'remote', expectedMemberId: 'editor', topicCardId: 'card' });
    expect(view.host.querySelector('.team-manager-configure')).toBeNull();
    const field = view.host.querySelector<HTMLTextAreaElement>('#team-discussion-body')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, 'My draft');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => view.root.render(chat(false)));
    expect(view.host.textContent).not.toContain('My draft');
    await act(async () => view.root.render(chat(true)));
    expect(view.host.querySelector<HTMLTextAreaElement>('#team-discussion-body')?.value).toBe('My draft');
    await act(async () => view.root.render(chat(false)));
    teamWorkspace.mockResolvedValue({ member: { id: 'different' }, projects: [{ id: 'remote', canEditDraft: false }] });
    await act(async () => view.root.render(chat(true)));
    expect(view.host.querySelector('textarea')).toBeNull();
    expect(view.host.textContent).not.toContain('My draft');
    expect(postTeamProjectMessage).not.toHaveBeenCalled();
  } finally { await view.unmount(); }
});

it('preserves local owner configuration, loads the exact manager run and refuses a relinked project', async () => {
  const teamProjectLink = vi.fn().mockResolvedValue(null);
  const session = { workspaceId: 'host', projectId: 'local', expectedMemberId: 'owner' };
  const teamWorkspace = vi.fn().mockResolvedValue({ member: { id: 'owner', workspaceId: 'host', role: 'owner' },
    projects: [{ id: 'local', canEditDraft: true }] });
  const teamBoard = vi.fn().mockResolvedValue({ cards: [{ id: 'target', title: 'Review' }] });
  const teamCardRunEvents = vi.fn().mockResolvedValue({ events: [], hasMore: false, observedAt: '2026-03-01T10:00:00Z' });
  const listTeamProjectMessages = vi.fn().mockResolvedValue([]);
  const view = await mount({ teamProjectLink, teamWorkspace, teamBoard, teamCardRunEvents, listTeamProjectMessages,
    teamManagerSettings: vi.fn().mockResolvedValue({ workspaceId: 'host', repliesSupported: true, agentId: 'fixed', agentName: 'Manager' }) });
  const render = (active: boolean, token: number) => act(async () => view.root.render(
    <TeamProjectChatPane projectId="local" expectedWorkspaceId="host" expectedMemberId="owner" active={active}
      focusTopic={token === 1 ? { cardId: null, token } : { cardId: 'target', runId: 'exact', token }} />));
  try {
    teamProjectLink.mockResolvedValue({ workspaceId: 'host' });
    await render(true, 1);
    expect(teamBoard).toHaveBeenCalledExactlyOnceWith(session);
    expect(view.host.querySelector('.team-manager-configure')).toBeTruthy();
    await render(false, 1);
    await render(true, 2);
    expect(teamBoard).toHaveBeenLastCalledWith({ ...session, focusCardId: 'target' });
    expect(teamCardRunEvents).toHaveBeenLastCalledWith({ ...session, cardId: 'target', runId: 'exact' });
    expect(listTeamProjectMessages).toHaveBeenLastCalledWith({ ...session, topicCardId: 'target' });
    await render(false, 2);
    teamProjectLink.mockResolvedValue({ workspaceId: 'other' });
    teamWorkspace.mockClear();
    listTeamProjectMessages.mockClear();
    await render(true, 3);
    expect(teamWorkspace).not.toHaveBeenCalled();
    expect(listTeamProjectMessages).not.toHaveBeenCalled();
    expect(view.host.querySelector('.team-manager-configure, #team-discussion-body')).toBeNull();
    expect(view.host.querySelector('[role=alert]')).toBeTruthy();
  } finally { await view.unmount(); }
});

it.each(['wrong account', 'wrong team', 'revoked'])('refuses a stale remote target before loading its board or messages (%s)', async mode => {
  const teamWorkspace = vi.fn().mockResolvedValue({ member: { id: mode === 'wrong account' ? 'other' : 'editor',
    workspaceId: 'ws', revokedAt: mode === 'revoked' ? '2026-03-01T10:00:00Z' : null },
    projects: [{ id: 'remote', canEditDraft: true }] });
  const teamBoard = vi.fn();
  const listTeamProjectMessages = vi.fn();
  const view = await mount({ teamProjectLink: vi.fn().mockResolvedValue(null), teamWorkspace, teamBoard, listTeamProjectMessages });
  try {
    await act(async () => view.root.render(<TeamProjectChatPane projectId="remote" active expectedMemberId="editor"
      remoteWorkspaceId="ws" expectedWorkspaceId={mode === 'wrong team' ? 'other' : 'ws'} />));
    if (mode === 'wrong team') expect(teamWorkspace).not.toHaveBeenCalled();
    expect(teamBoard).not.toHaveBeenCalled();
    expect(listTeamProjectMessages).not.toHaveBeenCalled();
    expect(view.host.querySelector('[role=alert]')).toBeTruthy();
    expect(view.host.querySelector('#team-discussion-body')).toBeNull();
  } finally { await view.unmount(); }
});

it('opens an empty board in a private manager pane and keeps the channel draft untouched', async () => {
  const discard = vi.spyOn(window, 'confirm').mockReturnValue(false);
  const onPrivateChange = vi.fn();
  const postTeamProjectMessage = vi.fn();
  const scope = { workspaceId: 'team', projectId: 'remote', memberId: 'owner' };
  const profile = { ...scope, agentId: 'local', profiles: [{ id: 'local', name: 'Lou', kind: 'codex' }], attempts: 0, limit: 5, revision: 1 };
  const previewDeviceManager = vi.fn(async () => ({ ...profile, question: 'Erste Schritte?', cards: [], approval: 'example' }));
  const startDeviceManager = vi.fn();
  const view = await mount({ teamProjectLink: vi.fn().mockResolvedValue(null),
    teamWorkspace: vi.fn().mockResolvedValue({ member: { id: 'owner', role: 'owner', revokedAt: null, workspaceId: 'team' },
      projects: [{ id: 'remote', canEditDraft: true, canStartAgent: true, canManageTask: true, canAcceptPlan: true }] }),
    teamBoard: vi.fn().mockResolvedValue({ cards: [], columns: [], projectPauseState: 'active' }),
    listTeamProjectMessages: vi.fn().mockResolvedValue([]), postTeamProjectMessage, previewDeviceManager, startDeviceManager,
    teamManagerSettings: vi.fn().mockResolvedValue({ workspaceId: 'team', repliesSupported: false }),
    supportsDeviceManager: () => true, deviceManagerSettings: vi.fn().mockResolvedValue(profile) });
  const click = (text: string) => act(async () => {
    [...view.host.querySelectorAll('button')].find(button => button.textContent?.trim() === text)!.click();
  });
  const input = (selector: string, value: string) => act(async () => {
    const field = view.host.querySelector(selector)!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  try {
    await act(async () => view.root.render(<TeamProjectChatPane projectId="remote" remoteWorkspaceId="team"
      onPrivateChange={onPrivateChange} active />));
    await input('#team-discussion-body', 'Team draft');
    await click('Privat fragen');
    expect(onPrivateChange).toHaveBeenLastCalledWith(true);
    expect(view.host.querySelector('.manager-in-chat')?.textContent).toContain('Nur für dich');
    expect(view.host.querySelector<HTMLTextAreaElement>('.manager-in-chat textarea')?.value).toBe('');
    await click('Erste Aufgaben planen');
    expect(view.host.querySelector<HTMLTextAreaElement>('.manager-in-chat textarea')?.value).toContain('Welche drei Aufgaben');
    expect(previewDeviceManager).not.toHaveBeenCalled();
    await input('.manager-in-chat textarea', 'Erste Schritte?');
    await click('Vorschau ansehen');
    expect(previewDeviceManager).toHaveBeenCalledWith({ ...scope, question: 'Erste Schritte?' });
    expect(view.host.querySelector('.device-manager-preview')?.textContent).toContain('Nur deine Frage');
    expect(startDeviceManager).not.toHaveBeenCalled();
    await click('Zum Teamchat');
    expect(discard).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('Private Entwürfe'));
    expect(view.host.querySelector('.device-manager-preview')?.textContent).toContain('Erste Schritte?');
    discard.mockReturnValue(true);
    await click('Zum Teamchat');
    expect(view.host.querySelector('.manager-in-chat')).toBeNull();
    expect(view.host.querySelector<HTMLTextAreaElement>('#team-discussion-body')?.value).toBe('Team draft');
    expect(onPrivateChange).toHaveBeenLastCalledWith(false);
    expect(postTeamProjectMessage).not.toHaveBeenCalled();
  } finally { discard.mockRestore(); await view.unmount(); }
});

it.each(['same', 'removed', 'switched', 'linked', 'service changed', 'older', 'changed older', 'read outage',
  'profile outage', 'settings outage', 'replaced', 'denied', 'protected', 'protected linked'])('prepares an owner reply only after revalidating its source (%s)', async mode => {
  const postTeamProjectMessage = vi.fn();
  const scope = { workspaceId: 'team', projectId: 'remote', memberId: 'owner' };
  const linked = ['linked', 'service changed', 'older', 'changed older', 'protected linked'].includes(mode);
  const hidden = mode.startsWith('protected');
  const question = (linked ? '@Manager ' : '') + 'Wie planen wir den Hafen?';
  const original = { id: 'm', projectId: 'remote', topicCardId: null, authorId: 'member', authorName: 'Jo',
    mutationId: 'input', createdAt: '2026-01-03T08:30:00Z', body: question, ...(linked ? { managerAnswerId: null } : {}) };
  const profile = { ...scope, agentId: 'local', profiles: [{ id: 'local', name: 'Lou', kind: 'codex' }], attempts: 0, limit: 5, revision: 1 };
  const cards = hidden ? [{ id: 'harbour', title: 'Hafen', columnId: 'todo', priority: 'none', planningArea: null, nextStep: null, runningSince: null,
    revision: 1, assigneeMemberId: null, plannedDueDate: null, completedAt: null, memberRun: null }] : [];
  const previewDeviceManager = vi.fn(async () => ({ ...profile, question, approval: 'example',
    cards: cards.map(({ title }) => ({ number: 1, title, column: 'Offen', activity: 'Kein aktiver Lauf gemeldet', linked: false })),
    ...(hidden && { descriptions: [{ number: 1, state: 'complete', text: 'Der Hafen liegt am Fluss.' }] }) }));
  const answer = 'Der Hafen braucht einen geeigneten Standort.';
  const startDeviceManager = vi.fn(async () => ({ ...scope, attempts: 1, limit: 5, answer, proposals: [], references: [],
    ...(hidden && { usesDescriptions: true }) }));
  const member = { id: 'owner', role: 'owner', revokedAt: null, workspaceId: 'team' };
  const listTeamProjectMessages = vi.fn().mockResolvedValue([original]);
  const teamDiscussionPage = vi.fn().mockResolvedValue({ messages: [original], supportsManagerQuestions: true,
    ...(hidden && { supportsProtectedMessages: true }) });
  const listTeamManagerQuestions = vi.fn().mockResolvedValue({ items: [{ source: original, sourceDigest: 'proof', topicTitle: null, answer: null }],
    full: false, hasMore: false });
  const answerTeamManagerQuestion = vi.fn();
  const teamManagerSettings = vi.fn().mockResolvedValue({ workspaceId: 'team', repliesSupported: false });
  const deviceManagerSettings = vi.fn().mockResolvedValue(profile);
  const view = await mount({ teamProjectLink: vi.fn().mockResolvedValue(null),
    ...(linked || hidden ? { teamDiscussionPage, listTeamManagerQuestions, answerTeamManagerQuestion } : {}),
    teamWorkspace: vi.fn(async () => ({ member: { ...member },
      projects: [{ id: 'remote', canEditDraft: true, canStartAgent: true, canManageTask: true, canAcceptPlan: true }] })),
    teamBoard: vi.fn().mockResolvedValue({ cards, columns: [{ id: 'todo', name: 'Offen', startsAgent: false }], projectPauseState: 'active' }),
    listTeamProjectMessages, postTeamProjectMessage, previewDeviceManager, startDeviceManager,
    teamManagerSettings, supportsDeviceManager: () => true, deviceManagerSettings });
  const click = (text: string) => act(async () => {
    const button = [...view.host.querySelectorAll('button')].find(item => item.textContent?.trim() === text);
    if (!button) throw Error(text);
    button.click();
  });
  try {
    await act(async () => view.root.render(<TeamProjectChatPane projectId="remote" remoteWorkspaceId="team"
      onPrivateChange={vi.fn()} active />));
    await click('Privat mit Manager besprechen');
    expect(view.host.querySelector<HTMLTextAreaElement>('.manager-in-chat textarea')?.value).toBe(question);
    expect(previewDeviceManager).not.toHaveBeenCalled();
    if (hidden) {
      const choice = [...view.host.querySelectorAll('label')].find(item => item.textContent?.includes('Kartenbeschreibungen mitgeben'))!.querySelector('input')!;
      expect(choice.checked).toBe(false);
      await act(async () => choice.click());
    }
    await click('Vorschau ansehen');
    expect(startDeviceManager).not.toHaveBeenCalled();
    await click('An den Agenten senden');
    expect(startDeviceManager).toHaveBeenCalledExactlyOnceWith({ ...scope, question, approval: 'example', confirmed: true,
      ...(hidden && { descriptions: true }) });
    if (mode === 'removed') listTeamProjectMessages.mockResolvedValue([]);
    if (mode === 'switched') member.id = 'other';
    if (mode === 'service changed') teamDiscussionPage.mockResolvedValue({ messages: [original], supportsManagerQuestions: false });
    if (mode === 'older' || mode === 'changed older') teamDiscussionPage.mockResolvedValue({ messages: [], supportsManagerQuestions: true });
    if (mode === 'changed older') listTeamManagerQuestions.mockResolvedValue({ items: [{
      source: { ...original, body: '@Manager Andere Frage' }, sourceDigest: 'another', topicTitle: null, answer: null }],
      full: false, hasMore: false });
    if (mode === 'read outage') listTeamProjectMessages.mockRejectedValueOnce(Error('Timeout'));
    if (mode === 'settings outage') teamManagerSettings.mockRejectedValueOnce(Error('Timeout'));
    if (mode === 'profile outage') deviceManagerSettings.mockRejectedValueOnce(Error('DEVICE_MANAGER_UNAVAILABLE'));
    if (mode === 'replaced') deviceManagerSettings.mockResolvedValue({ ...profile, revision: profile.revision + 1 });
    if (mode === 'denied') listTeamProjectMessages.mockRejectedValueOnce(Error('Team access was revoked'));
    await click('Antwort im Teamchat vorbereiten');
    const retry = mode.endsWith('outage');
    if (retry) {
      expect(view.host.querySelector('.manager-in-chat')?.textContent).toContain(answer);
      expect(view.host.textContent).toContain('Die Antwort bleibt privat');
      expect(view.host.querySelector('#team-discussion-body')).toBeNull();
      await click('Antwort im Teamchat vorbereiten');
    }
    if (hidden) {
      expect(view.host.querySelector('#team-discussion-body')).toBeNull();
      expect(view.host.querySelector('.manager-question-answer')?.textContent).toContain('Geschützt senden');
    }
    if (mode === 'linked' || mode === 'older' || mode === 'changed older') {
      expect(view.host.querySelector('#team-discussion-body')).toBeNull();
      expect(listTeamManagerQuestions).toHaveBeenLastCalledWith({
        workspaceId: 'team', projectId: 'remote', expectedMemberId: 'owner', source: original.id });
    }
    const text = view.host.querySelector<HTMLTextAreaElement>('#team-discussion-body, .manager-question-answer textarea')?.value;
    if (mode === 'same' || mode === 'linked' || mode === 'older' || hidden || retry) expect(text).toContain(answer);
    else {
      expect(text ?? '').toBe('');
      expect(view.host.textContent).not.toContain(answer);
      expect(view.host.querySelector('.manager-in-chat')).toBeNull();
    }
    expect(text ?? '').not.toContain(question);
    expect(startDeviceManager).toHaveBeenCalledOnce();
    expect(answerTeamManagerQuestion).not.toHaveBeenCalled();
    expect(postTeamProjectMessage).not.toHaveBeenCalled();
  } finally { await view.unmount(); }
});

it.each(['active', 'reaccepted', 'different team', 'role lost', 'archived', 'profile changed'])(
  'revalidates deputy, device and project before showing a private reply (%s)', async mode => {
    vi.useFakeTimers();
    const scope = { workspaceId: 'team', projectId: 'remote', memberId: 'admin' };
    const member = { id: scope.memberId, role: 'admin', revokedAt: null, workspaceId: scope.workspaceId };
    const project = { id: 'remote', canEditDraft: true, canStartAgent: true, canManageTask: true, canAcceptPlan: true, archived: false };
    const assignment = { id: 'mandate', deputyId: member.id, deputyName: 'Jo', ownerId: 'owner', ownerName: 'Kim',
      active: true, expiresAt: Date.now() + 60_000 };
    const current = { ...scope, assignment, revision: 3, acceptedHere: true };
    const profile = { ...scope, agentId: 'local', profiles: [{ id: 'local', name: 'Lou', kind: 'codex' }], attempts: 0, limit: 5, revision: 1,
      deputy: assignment, assignmentRevision: current.revision };
    const question = 'Wie planen wir den Hafen?';
    const original = { id: 'm', projectId: 'remote', topicCardId: null, authorId: 'member', authorName: 'Jo',
      mutationId: 'input', createdAt: '2026-01-03T08:30:00Z', body: question };
    const answer = 'Der Hafen braucht einen geeigneten Standort.';
    const postTeamProjectMessage = vi.fn();
    const view = await mount({ teamProjectLink: vi.fn().mockResolvedValue(null),
      teamWorkspace: vi.fn(async () => ({ member: { ...member }, projects: [{ ...project }] })),
      teamBoard: vi.fn().mockResolvedValue({ cards: [], columns: [], projectPauseState: 'active' }),
      listTeamProjectMessages: async () => [original], postTeamProjectMessage,
      previewDeviceManager: async () => ({ ...profile, question, cards: [], approval: 'example' }),
      startDeviceManager: async () => ({ ...scope, attempts: 1, limit: 5, answer, proposals: [], references: [] }),
      teamManagerSettings: async () => ({ workspaceId: 'team', repliesSupported: false }),
      teamManagerDeputy: async () => ({ ...current }), supportsDeviceManager: () => true,
      deviceManagerSettings: async () => ({ ...profile }) });
    const click = (text: string) => act(async () => {
      const button = [...view.host.querySelectorAll('button')].find(item => item.textContent?.trim() === text);
      if (!button) throw Error(text);
      button.click();
    });
    try {
      await act(async () => view.root.render(<TeamProjectChatPane projectId="remote" remoteWorkspaceId="team"
        onPrivateChange={vi.fn()} active />));
      expect(view.host.querySelector('.manager-deputy-identity')?.textContent).toContain('Jo vertritt Kim');
      await click('Privat mit Manager besprechen');
      await click('Vorschau ansehen');
      await click('An den Agenten senden');
      expect(view.host.querySelector('.manager-in-chat')?.textContent).toContain(answer);
      if (mode === 'reaccepted') current.revision++;
      if (mode === 'different team') member.workspaceId = 'other';
      if (mode === 'role lost') member.role = 'editor';
      if (mode === 'archived') project.archived = true;
      if (mode === 'profile changed') profile.assignmentRevision++;
      if (mode === 'active' || mode === 'profile changed') await click('Antwort im Teamchat vorbereiten');
      else await act(async () => { await vi.advanceTimersByTimeAsync(8000); });
      expect(view.host.querySelector('.manager-in-chat')).toBeNull();
      const body = view.host.querySelector<HTMLTextAreaElement>('#team-discussion-body')?.value ?? '';
      if (mode === 'active') expect(body).toContain(answer);
      else expect(body).not.toContain(answer);
      expect(postTeamProjectMessage).not.toHaveBeenCalled();
    } finally { await view.unmount(); vi.useRealTimers(); }
  });

it.each([
  ['Hosted team: Coordinator is unavailable.', true], ['Coordinator request failed (HTTP 503).', true],
  ['Team access was revoked or is unavailable.', false],
])('opens by itself once the team server answers again, but never repeats a refusal (%s)', async (reason, repeats) => {
  vi.useFakeTimers();
  let offline = true;
  const teamWorkspace = vi.fn(async () => {
    if (offline) throw Error("Error invoking remote method 'team-workspace': Error: " + reason);
    return { member: { id: 'editor', role: 'editor' }, projects: [{ id: 'project', canEditDraft: true, canProposePlan: true }] };
  });
  const wait = (ms = 4_000) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  const visible = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  const view = await mount({ teamWorkspace, teamProjectLink: vi.fn().mockResolvedValue({ workspaceId: 'ws' }),
    listTeamProjectMessages: vi.fn().mockResolvedValue([]), teamBoard: vi.fn().mockResolvedValue({ cards: [] }) });
  try {
    const notice = view.host.querySelector('[role=alert]')!;
    expect(teamWorkspace).toHaveBeenCalledTimes(1);
    await wait();
    expect(teamWorkspace).toHaveBeenCalledTimes(repeats ? 2 : 1);
    // The note stays put between two attempts.
    expect(view.host.querySelector('[role=alert]')).toBe(notice);
    expect(view.host.querySelector('[role=status]')).toBeNull();
    visible.mockReturnValue(true);
    await wait(20_000);
    expect(teamWorkspace).toHaveBeenCalledTimes(repeats ? 2 : 1);
    visible.mockReturnValue(false);
    offline = false;
    await wait();
    expect(view.host.querySelector('#team-discussion-body') !== null).toBe(repeats);
    expect(view.host.querySelector('[role=alert]') === null).toBe(repeats);
    if (repeats) return;
    // Only the person asks again after a refusal.
    await act(async () => view.host.querySelector<HTMLButtonElement>('[role=alert] button')!.click());
    expect(view.host.querySelector('#team-discussion-body')).not.toBeNull();
  } finally { await view.unmount(); visible.mockRestore(); vi.useRealTimers(); }
});

it('stops trying when the chat is closed', async () => {
  vi.useFakeTimers();
  const teamWorkspace = vi.fn().mockRejectedValue(Error('Coordinator is unavailable.'));
  const view = await mount({ teamWorkspace, teamProjectLink: vi.fn().mockResolvedValue({ workspaceId: 'ws' }) });
  try {
    await act(async () => view.root.render(<TeamProjectChatPane projectId="project" active={false} />));
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
    expect(teamWorkspace).toHaveBeenCalledTimes(1);
  } finally { await view.unmount(); vi.useRealTimers(); }
});

it('loads one scoped portrait for repeated authors, keeping the name recorded with the message', async () => {
  const message = { id: 'one', projectId: 'project', authorId: 'other', authorName: 'Earlier', body: 'Shared plan',
    createdAt: '2026-01-03T08:30:00Z' };
  const teamMemberProfile = vi.fn().mockResolvedValue({ memberId: 'other', revision: 2, displayName: 'New', picture: 'A'.repeat(36864) });
  const teamProjectMembers = vi.fn().mockResolvedValue([
    { id: 'other', hasProfilePicture: true, profileRevision: 2 }, { id: 'extra', hasProfilePicture: true, profileRevision: 1 },
  ]);
  const view = await mount({ teamProjectLink: vi.fn().mockResolvedValue({ workspaceId: 'workspace' }),
    teamWorkspace: vi.fn().mockResolvedValue({ member: { id: 'member' }, projects: [{ id: 'project', canEditDraft: false }] }),
    teamBoard: vi.fn().mockResolvedValue({ cards: [] }), teamProjectMembers, teamMemberProfile,
    listTeamProjectMessages: vi.fn().mockResolvedValue([message, { ...message, id: 'two' }]) });
  try {
    expect(teamMemberProfile).toHaveBeenCalledExactlyOnceWith({ workspaceId: 'workspace', projectId: 'project',
      expectedMemberId: 'member', memberId: 'other' });
    expect(view.host.querySelectorAll('.team-discussion-avatar canvas')).toHaveLength(1);
    expect(view.host.querySelector('.team-discussion-meta strong')?.textContent).toBe('Earlier');
  } finally { await view.unmount(); }
});

it('keeps the private device manager separate from shared messages for a verified remote owner', async () => {
  const onDeviceManager = vi.fn();
  const requestTeamManagerReply = vi.fn();
  const view = await mount({ teamProjectLink: vi.fn().mockResolvedValue(null),
    teamWorkspace: vi.fn().mockResolvedValue({ member: { id: 'owner', role: 'owner', workspaceId: 'team' },
      projects: [{ id: 'remote', canEditDraft: true, canStartAgent: true, canManageTask: true, canAcceptPlan: true }] }),
    teamBoard: vi.fn().mockResolvedValue({ cards: [] }),
    listTeamProjectMessages: vi.fn().mockResolvedValue([]), requestTeamManagerReply,
    teamManagerSettings: vi.fn().mockResolvedValue({ workspaceId: 'team', repliesSupported: false }),
    supportsDeviceManager: () => true,
    deviceManagerSettings: vi.fn().mockResolvedValue({ workspaceId: 'team', projectId: 'remote', memberId: 'owner',
      agentId: 'local', profiles: [{ id: 'local', name: 'Reviewer', kind: 'codex' }] }) });
  try {
    await act(async () => view.root.render(<TeamProjectChatPane projectId="remote" remoteWorkspaceId="team"
      onDeviceManager={onDeviceManager} active />));
    expect(view.host.querySelector('.team-manager-configure')).toBeNull();
    // The header says which agent answers and where it runs.
    const header = view.host.querySelector('.team-discussion-manager')!;
    expect(header.textContent).toContain('Reviewer');
    expect(header.textContent).toContain('auf diesem Gerät');
    const button = header.querySelector('button')!;
    expect(button.textContent).toBe('Privat fragen');
    await act(async () => button.click());
    expect(onDeviceManager).toHaveBeenCalledOnce();
    expect(requestTeamManagerReply).not.toHaveBeenCalled();
  } finally { await view.unmount(); }
});

it('updates permissions in an open dock and closes the old conversation on a same-workspace account switch', async () => {
  vi.useFakeTimers();
  let current = { id: 'editor', role: 'editor' };
  const teamWorkspace = vi.fn(async () => ({ member: current,
    projects: [{ id: 'project', canEditDraft: current.role === 'editor', canProposePlan: current.role === 'editor' }] }));
  const postTeamProjectMessage = vi.fn();
  const view = await mount({ teamWorkspace, teamProjectLink: vi.fn().mockResolvedValue({ workspaceId: 'ws' }),
    listTeamProjectMessages: vi.fn().mockResolvedValue([]), teamBoard: vi.fn().mockResolvedValue({ cards: [] }),
    postTeamProjectMessage });
  try {
    expect(view.host.querySelector('textarea')).not.toBeNull();
    current = { id: 'editor', role: 'viewer' };
    await act(async () => { await vi.advanceTimersByTimeAsync(4_000); });
    expect(view.host.querySelector('textarea')).toBeNull();
    expect(view.host.textContent).toContain('Entwurfsrechte');
    current = { id: 'new', role: 'editor' };
    await act(async () => { await vi.advanceTimersByTimeAsync(4_000); });
    expect(view.host.querySelector('.team-project-discussion')).toBeNull();
    expect(view.host.textContent).toContain('Teamkonto');
    expect(postTeamProjectMessage).not.toHaveBeenCalled();
  } finally { await view.unmount(); vi.useRealTimers(); }
});

it.each(['owner', 'admin', 'editor', 'viewer', 'archived', 'paused', 'unconfigured', 'empty', 'host'] as const)(
  'names the agent of the team manager only on its own device and never shares an owner profile with a %s', async mode => {
    const member = { id: 'm', workspaceId: 'ws', revokedAt: null, role: ['editor', 'viewer', 'admin'].includes(mode) ? mode : 'owner' };
    const scope = { workspaceId: 'ws', projectId: 'remote', memberId: member.id };
    const canManage = ['admin', 'owner'].includes(member.role);
    const project = { id: 'remote', archived: mode === 'archived', canEditDraft: mode !== 'viewer',
      canAcceptPlan: canManage, canStartAgent: canManage, canManageTask: canManage };
    const message = { id: 'one', projectId: 'remote', topicCardId: null, body: '@Manager Freigabe prüfen?',
      authorId: 'other', authorName: 'Jo', createdAt: '2026-03-01T10:00:00Z' };
    const navigate = vi.fn();
    const settings = vi.fn(async () => ({ ...scope, revision: 1, agentId: mode === 'unconfigured' ? null : 'local',
      profiles: [{ id: 'local', name: 'Lou', kind: 'codex' }], attempts: 0, limit: 5 }));
    const followup = vi.fn();
    const post = vi.fn();
    const view = await mount({ teamProjectLink: async () => null, teamWorkspace: async () => ({ member, projects: [project] }),
      teamBoard: async () => ({ cards: mode === 'empty' ? [] : [{ id: 'hud', title: 'HUD' }], columns: [],
        projectPauseState: mode === 'paused' ? 'paused' : 'active' }),
      teamManagerSettings: async () => ({ workspaceId: 'ws', repliesSupported: mode === 'host' }),
      listTeamProjectMessages: async () => [message], deviceManagerSettings: settings, supportsDeviceManager: () => mode !== 'host',
      deviceManagerFollowup: followup, postTeamProjectMessage: post });
    try {
      await act(async () => view.root.render(<TeamProjectChatPane projectId="remote" remoteWorkspaceId="ws"
        expectedMemberId={member.id} onPrivateChange={vi.fn()} onManagerNavigate={navigate} active />));
      // The channel holds the conversation only. The other areas are in the menu of the app.
      expect(view.host.querySelector('.manager-navigation')).toBeNull();
      const header = view.host.querySelector('.team-discussion-manager')!;
      if (mode === 'archived' || mode === 'host') {
        expect(view.host.querySelector('.manager-marked-questions')).toBeNull();
        expect(header.textContent).not.toContain('Privat fragen');
      } else if (member.role !== 'owner') {
        expect(settings).not.toHaveBeenCalled();
        expect(header.textContent).not.toContain('Lou');
        expect(header.textContent).toContain('antwortet über');
        expect(header.querySelector('.manager-marked-questions')).toBeNull();
      } else {
        expect(header.textContent?.includes('Lou')).toBe(mode !== 'unconfigured');
        expect(header.textContent).toContain('Privat fragen');
        expect(header.querySelector('.manager-marked-questions')).toBeTruthy();
      }
      expect(navigate).not.toHaveBeenCalled();
      expect(followup).not.toHaveBeenCalled();
      expect(post).not.toHaveBeenCalled();
    } finally { await view.unmount(); }
  });
