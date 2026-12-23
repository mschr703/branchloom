// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { App } from '../../src/renderer/App';
import type { ProjectSnapshot } from '../../src/shared/types';

vi.mock('../../src/renderer/components/RemoteTeamBoardView', () => ({ RemoteTeamBoardView: () => <div>Board</div> }));
vi.mock('../../src/renderer/components/TeamPresenceReporter', () => ({ TeamPresenceReporter: () => null }));
vi.mock('../../src/renderer/components/NotificationCenter', () => ({ NotificationCenter: () => null }));
vi.mock('../../src/renderer/components/TeamSharedWhiteboard', async () => {
  const { useContext, useLayoutEffect, useState } = await import('react');
  const { SketchHandoff } = await import('../../src/renderer/sketch-handoff');
  return { TeamSharedWhiteboard: ({ registerLeaveGuard }: { registerLeaveGuard?: (guard: () => boolean) => () => void }) => {
    const handoff = useContext(SketchHandoff), [dirty, setDirty] = useState(false);
    useLayoutEffect(() => registerLeaveGuard?.(() => !dirty), [registerLeaveGuard, dirty]);
    return <div data-testid="whiteboard"><output>{handoff?.sketch?.title}</output><button type="button" onClick={() => handoff?.close()}>Close</button>
      <button type="button" onClick={() => setDirty(!dirty)}>Edit</button></div>;
  } };
});

vi.mock('../../src/renderer/components/BoardView', () => ({ BoardView: () => <div>Board</div> }));
vi.mock('../../src/renderer/components/ProjectChat', async () => {
  const { useState } = await import('react');
  return { ProjectChat: ({ onShowSketch }: { onShowSketch: (sketch: object) => Promise<void> }) => {
    const [problem, setProblem] = useState('');
    return <><button type="button" onClick={() => { setProblem(''); onShowSketch({ title: 'Bauplan' }).catch((reason: Error) => setProblem(reason.message)); }}>Show</button><p role="alert">{problem}</p></>;
  } };
});
vi.mock('../../src/renderer/components/ProjectWhiteboardView', () => ({ ProjectWhiteboardView: ({ sketch }: { sketch?: { title: string } | null }) =>
  <div data-testid="whiteboard"><output>{sketch?.title}</output></div> }));

const id = (end: string) => '11111111-2222-4333-8444-55555555555' + end, at = '2026-01-02T10:00:00.000Z';
const answered = { id: id('1'), projectId: 'project', mutationId: id('2'), sourceMessageId: id('3'), sourceCreatedAt: at, topicCardId: null, question: 'Zeichne den Ablauf', body: 'Hier ist er.',
  citedMessageIds: [id('3')], citedCards: [], agentId: id('4'), agentName: 'Nora', createdAt: at,
  sketch: { title: 'Ablauf', boxes: [{ title: 'Münze', text: '', shape: 'step' }, { title: 'Dose', text: '', shape: 'step' }], lines: [] } };

type Shared = { id: string; name: string; archived: boolean; canEditDraft: boolean };
const plan: Shared = { id: 'project', name: 'Plan', archived: false, canEditDraft: true };

async function setup(studio: object) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal('studio', {
    projects: async () => [], projectOrganization: async () => ({ groups: [], assignments: {}, sort: 'name' }),
    snapshot: () => new Promise(() => {}), pendingTeamJoin: async () => null, onOpenTeamInvitation: () => () => undefined,
    personalAccount: async () => null, ownedTeamWorkspaces: async () => [], hostedTeamProject: async () => null,
    agentQuestionDecisionCount: async () => 0, reviewInboxItems: async () => ({ items: [], hasMore: false }),
    onSessionEvent: () => () => undefined, onBrowserSearchShortcut: () => () => undefined, ...studio,
  });
  const host = document.body.appendChild(document.createElement('div')), root = createRoot(host);
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  await act(async () => root.render(<App />));
  const button = (text: string) => [...host.querySelectorAll<HTMLButtonElement>('.project-chat-host button, [data-testid=whiteboard] button')].find(item => item.textContent === text && !item.closest('[hidden]'));
  const settle = async (ready: () => unknown) => {
    for (let i = 0; i < 10 && !ready(); i++) await act(async () => { await vi.dynamicImportSettled(); });
    expect(ready(), host.textContent?.slice(0, 400)).toBeTruthy();
  };
  const launcher = () => host.querySelector<HTMLButtonElement>('.project-chat-launcher');
  const chatOpen = () => launcher()!.getAttribute('aria-expanded') === 'true';
  return { host, settle, chatOpen,
    press: async (text: string) => { await settle(() => button(text)); await act(async () => button(text)!.click()); },
    openChat: async () => { await settle(launcher); if (!chatOpen()) await act(async () => launcher()!.click()); },
    shown: () => host.querySelector('[data-testid=whiteboard] output')?.textContent,
    /** Another project from the switcher, and its whiteboard. */
    async choose(projectId: string) {
      await act(async () => host.querySelector<HTMLButtonElement>('.project-switcher-trigger')!.click());
      await act(async () => document.querySelector<HTMLButtonElement>(`.project-switcher-project[data-project-id="${projectId}"] button`)!.click());
      await act(async () => host.querySelector<HTMLButtonElement>('.side-nav button[aria-label="Whiteboard"]')!.click());
      await settle(() => host.querySelector('[data-testid=whiteboard]'));
    },
  };
}

function team(projects: Shared[]) {
  const origin = 'https://teams.example.test';
  return setup({
    cloudAccountOrigin: async () => origin,
    teamConnections: async () => [{ workspaceId: 'team', memberId: 'me', coordinatorUrl: origin + '/cloud' }],
    teamWorkspace: async () => ({ member: { workspaceId: 'team', id: 'me', role: 'editor', revokedAt: null }, projects }),
    teamProjectMembers: async () => [], teamBoard: async () => ({ cards: [], columns: [], projectPauseState: 'active' }),
    teamManagerSettings: async () => ({ workspaceId: 'team', repliesSupported: true, agentId: id('4'), agentName: 'Nora' }),
    listTeamProjectMessages: async () => [{ id: id('3'), projectId: 'project', mutationId: id('5'), authorId: 'me', authorName: 'Noa', body: 'Zeichne den Ablauf', topicCardId: null, createdAt: at }],
    listTeamTopicMutes: async () => [], listTeamManagerReplies: async () => [answered], pendingTeamProjectMessages: async () => [],
    teamProjectPresence: async () => [], setTeamProjectPresence: async () => [],
  });
}

it('leads from a drawing in the team chat to the shared whiteboard, and stays there while text is unsaved', async () => {
  const { host, settle, press, openChat, chatOpen, shown } = await team([plan]);
  await openChat();
  await press('Team');
  await press('Auf dem Team-Whiteboard ansehen');
  await settle(() => host.querySelector('[data-testid=whiteboard]'));
  expect(shown()).toBe('Ablauf');
  // The chat would cover the preview.
  expect(chatOpen()).toBe(false);
  await press('Close');
  expect(shown()).toBe('');

  await press('Edit');
  await openChat();
  await press('Auf dem Team-Whiteboard ansehen');
  expect(shown()).toBe('');
  await press('Edit');
  await press('Auf dem Team-Whiteboard ansehen');
  expect(shown()).toBe('Ablauf');
});

it('keeps a drawing in its own project', async () => {
  const { settle, press, openChat, choose, shown } = await team([plan, { ...plan, id: 'other', name: 'Zweites' }]);
  await choose('project');
  await openChat();
  await press('Team');
  await press('Auf dem Team-Whiteboard ansehen');
  await settle(() => shown() === 'Ablauf');
  await choose('other');
  expect(shown()).toBe('');
  await choose('project');
  expect(shown()).toBe('Ablauf');
});

it('shows a private drawing only while the project is shared the way the chat knows', async () => {
  const project = { id: 'local', name: 'Lokal', path: '/synthetic/local', createdAt: '' };
  let link: { workspaceId: string } | null = { workspaceId: 'own' };
  const { host, settle, press, openChat, shown } = await setup({
    projects: async () => [project], teamProjectLink: async () => link,
    snapshot: async () => ({ project, columns: [], cards: [], agents: [], sessions: [], workflows: [], notes: [], runPause: { state: 'active', running: [] },
      queue: { projectId: 'local', state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null } }) as unknown as ProjectSnapshot,
  });
  await openChat();
  await press('Privat');
  await press('Show');
  await settle(() => shown() === 'Bauplan');
  link = { workspaceId: 'someone' };
  await openChat();
  await press('Show');
  expect(host.querySelector('.project-chat-host [role=alert]')?.textContent).toContain('wird jetzt geteilt');
});
