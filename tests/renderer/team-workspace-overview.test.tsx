// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { TeamMemberOverview, TeamMemberColorControl, TeamMemberRoleControl, memberMonogram, sortTeamMembers } from '../../src/renderer/components/TeamWorkspaceView';
import { SharedCardSummary } from '../../src/renderer/components/RemoteTeamBoardView';
import type { HostedTeamWorkspace } from '../../src/main/team-local-service';
import type { CollaborativeTeamBoard } from '../../src/main/team-remote-client';

const hosted: HostedTeamWorkspace = {
  workspaceId: 'workspace', name: 'Synthetic team', projectId: 'project', coordinatorUrl: 'http://127.0.0.1:5000',
  defaultMemberAccess: 'none', members: [
    { id: 'owner', workspaceId: 'workspace', displayName: 'Alex Morgan', role: 'owner', roleRevision: 0, revokedAt: null, projectAccess: null, extraCapabilities: [] },
    { id: 'editor', workspaceId: 'workspace', displayName: 'Jo', role: 'editor', roleRevision: 0, revokedAt: null, projectAccess: 'edit', extraCapabilities: ['manage_task'] },
    { id: 'revoked', workspaceId: 'workspace', displayName: 'Former member', role: 'viewer', roleRevision: 0, revokedAt: '2026-11-27T00:00:00Z', projectAccess: 'read', extraCapabilities: [] },
  ],
};

it('keeps a team card assignee distinct from the observed agent runner and handles unavailable roster states', () => {
  const card: CollaborativeTeamBoard['cards'][number] = { id: 'card', columnId: 'column', title: 'Review navigation',
    priority: 'none', runningSince: null, revision: 2, assigneeMemberId: 'member',
    memberRun: { runId: 'run', actorId: 'runner', actorName: 'Ada', state: 'running', updatedAt: '2026-11-29T10:30:00.000Z' } };
  const member = { id: 'member', displayName: 'Bert Novak', role: 'developer' as const, roleRevision: 0,
    projectAccess: 'edit' as const, canEditDraft: true, canManageTask: true, canStartAgent: true };
  const observedAt = '2026-11-29T10:30:30.000Z';
  const assigned = renderToStaticMarkup(<SharedCardSummary card={card} observedAt={observedAt} members={[member]} />);
  expect(assigned).toContain('Zuständig: Bert Novak');
  expect(assigned).toContain('Ada · Laufend gemeldet');
  expect(assigned).toContain('Review navigation');
  const stale = renderToStaticMarkup(<SharedCardSummary card={card} observedAt="2026-11-29T10:31:00.000Z"
    members={[member]} />);
  expect(stale).toContain('Ada · Zustand ungewiss · keine aktuelle Meldung');
  const unknown = renderToStaticMarkup(<SharedCardSummary card={card} observedAt={observedAt} members={null} />);
  expect(unknown).toContain('Zuständigkeit derzeit nicht auflösbar');
  const revoked = renderToStaticMarkup(<SharedCardSummary card={card} observedAt={observedAt} members={[]} />);
  expect(revoked).toContain('Mitglied nicht mehr verfügbar');
  const unassigned = renderToStaticMarkup(<SharedCardSummary card={{ ...card, assigneeMemberId: null }} observedAt={observedAt} members={[member]} />);
  expect(unassigned).not.toContain('Zuständig:');
});

describe('team member overview', () => {
  it('connects authenticated live presence and persisted card changes to the right member without calling an unseen member offline', () => {
    const members = [
      { id: 'owner', displayName: 'Owner', role: 'owner' as const, roleRevision: 0, projectAccess: 'edit' as const,
        canEditDraft: true, canManageTask: true, canStartAgent: true, colorKey: 'green' as const,
        lastCardChangeAt: '2026-12-12T12:15:00.000Z' },
      { id: 'editor', displayName: 'Editor', role: 'editor' as const, roleRevision: 0, projectAccess: 'edit' as const,
        canEditDraft: true, canManageTask: true, canStartAgent: false, lastCardChangeAt: null },
    ];
    const presence = [{ memberId: 'owner', displayName: 'Owner', view: 'team' as const,
      observedAt: '2026-12-12T12:15:01.000Z' }];
    const live = renderToStaticMarkup(<TeamMemberOverview hosted={null} projectMembers={members}
      presence={presence} presenceState="live" />);
    expect(live).toContain('Online · Team');
    expect(live).toContain('Letzte Kartenänderung:');
    expect(live).toContain('Keine aktuelle Ansicht gemeldet');
    expect(live).not.toContain('Keine belegte Kartenänderung');
    expect(live).toContain('data-color="green"');
    expect(live).not.toContain('offline');
    const unavailable = renderToStaticMarkup(<TeamMemberOverview hosted={null} projectMembers={members}
      presence={presence} presenceState="unavailable" />);
    expect(unavailable).toContain('Live-Status nicht erreichbar');
    expect(unavailable).not.toContain('Online · Team');
  });

  it('names the open card from the authorized board and opens that exact card', async () => {
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const onOpenCard = vi.fn();
    const member = { id: 'editor', displayName: 'Editor', role: 'editor' as const, roleRevision: 0,
      projectAccess: 'edit' as const, canEditDraft: true, canManageTask: false, canStartAgent: false };
    const presence = [{ memberId: 'editor', displayName: 'Editor', view: 'board' as const,
      cardId: 'card-1', observedAt: '2026-12-12T12:15:01.000Z' }];
    const cards = [{ id: 'card-1', title: 'Review navigation', columnId: 'todo', priority: 'none' as const,
      planningArea: null, nextStep: null, runningSince: null, revision: 1, assigneeMemberId: null,
      plannedDueDate: null, completedAt: null, memberRun: null }];
    try {
      await act(async () => { root.render(<TeamMemberOverview hosted={null} projectMembers={[member]}
        presence={presence} presenceState="live" cards={cards} onOpenCard={onOpenCard} />); });
      const link = host.querySelector<HTMLButtonElement>('.team-member-card-link')!;
      expect(link.textContent).toBe('Review navigation');
      await act(async () => { link.click(); });
      expect(onOpenCard).toHaveBeenCalledWith('card-1');
      await act(async () => { root.render(<TeamMemberOverview hosted={null} projectMembers={[member]}
        presence={presence} presenceState="live" cards={[]} onOpenCard={onOpenCard} />); });
      expect(host.textContent).toContain('Karte laden');
      expect(host.textContent).not.toContain('Review navigation');
      await act(async () => { host.querySelector<HTMLButtonElement>('.team-member-card-link')!.click(); });
      expect(onOpenCard).toHaveBeenLastCalledWith('card-1');
    } finally { await act(async () => { root.unmount(); }); host.remove(); }
  });

  it('saves a self-selected color for only the current project', async () => {
    const previous = window.studio;
    const changeTeamMemberColor = vi.fn().mockResolvedValue({ memberId: 'editor', colorKey: 'blue', revision: 1, repeated: false });
    Object.defineProperty(window, 'studio', { configurable: true, value: { changeTeamMemberColor } });
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host); const onSaved = vi.fn();
    try {
      await act(async () => { root.render(<TeamMemberColorControl member={{ id: 'editor', displayName: 'Editor', colorKey: 'green', colorRevision: 0 }}
        workspaceId="workspace" projectId="project-one" onSaved={onSaved} />); });
      const select = host.querySelector<HTMLSelectElement>('select')!;
      const action = host.querySelector<HTMLButtonElement>('button')!;
      await act(async () => { select.value = 'blue'; select.dispatchEvent(new Event('change', { bubbles: true })); });
      await act(async () => { action.click(); });
      expect(changeTeamMemberColor).toHaveBeenCalledWith(expect.objectContaining({ workspaceId: 'workspace',
        projectId: 'project-one', memberId: 'editor', colorKey: 'blue', expectedRevision: 0 }));
      expect(onSaved).toHaveBeenCalledOnce();
    } finally { await act(async () => { root.unmount(); }); host.remove();
      Object.defineProperty(window, 'studio', { configurable: true, value: previous }); }
  });

  it('drops an unsaved color choice when the project changes with the same color revision', async () => {
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const member = { id: 'editor', displayName: 'Editor', colorKey: 'green' as const, colorRevision: 0 };
    try {
      await act(async () => { root.render(<TeamMemberColorControl member={member} workspaceId="workspace"
        projectId="project-one" onSaved={() => undefined} />); });
      await act(async () => { const select = host.querySelector('select')!;
        select.value = 'blue'; select.dispatchEvent(new Event('change', { bubbles: true })); });
      expect(host.querySelector('select')?.value).toBe('blue');
      await act(async () => { root.render(<TeamMemberColorControl member={member} workspaceId="workspace"
        projectId="project-two" onSaved={() => undefined} />); });
      expect(host.querySelector('select')?.value).toBe('green');
      expect(host.querySelector('button')?.disabled).toBe(true);
    } finally { await act(async () => { root.unmount(); }); host.remove(); }
  });

  it('lets a hosted Owner assign project colors to members while members can change only their own', () => {
    const projectMembers = [
      { id: 'owner', displayName: 'Owner User', role: 'owner' as const, roleRevision: 0,
        colorKey: 'stone' as const, colorRevision: 0, projectAccess: 'edit' as const,
        canEditDraft: true, canManageTask: true, canStartAgent: true },
      { id: 'member', displayName: 'Member User', role: 'developer' as const, roleRevision: 0,
        colorKey: 'green' as const, colorRevision: 0, projectAccess: 'edit' as const,
        canEditDraft: true, canManageTask: false, canStartAgent: false },
    ];
    const owner = renderToStaticMarkup(<TeamMemberOverview hosted={null} projectMembers={projectMembers}
      currentMemberId="owner" workspaceId="workspace" projectId="project" onRoleChanged={() => undefined}
      canAssignColors />);
    expect(owner.match(/class="team-member-color-control"/g)).toHaveLength(2);
    const member = renderToStaticMarkup(<TeamMemberOverview hosted={null} projectMembers={projectMembers}
      currentMemberId="member" workspaceId="workspace" projectId="project" onRoleChanged={() => undefined} />);
    expect(member.match(/class="team-member-color-control"/g)).toHaveLength(1);
  });

  it('lists actual non-revoked members and their effective project access', () => {
    const html = renderToStaticMarkup(<TeamMemberOverview hosted={hosted} currentMemberId="owner" />);
    expect(html).toContain('Alex Morgan');
    expect(html).toContain('Jo');
    expect(html).not.toContain('Former member');
    expect(html).toContain('Darf alles');
    expect(html).toContain('Owner');
    expect(html).toContain('>Du<');
    expect(html).not.toContain('online');
  });

  it('shows the authenticated project roster to a guest without inventing online state', () => {
    const html = renderToStaticMarkup(<TeamMemberOverview hosted={null} currentMemberId="member" projectMembers={[
      { id: 'owner', displayName: 'Owner User', role: 'owner', roleRevision: 0, projectAccess: 'edit', canEditDraft: true, canManageTask: true, canStartAgent: true },
      { id: 'member', displayName: 'Guest User', role: 'developer', roleRevision: 0, projectAccess: 'edit', canEditDraft: true, canManageTask: false, canStartAgent: false },
    ]} />);
    expect(html).toContain('Guest User');
    expect(html).toContain('Owner User');
    expect(html).toContain('Darf Entwürfe bearbeiten');
    expect(html).toContain('Darf alles');
    expect(html).toContain('>Du<');
    expect(html).not.toContain('online');
    expect(html).not.toContain('0 Mitglieder');
    expect(memberMonogram('Alex Morgan')).toBe('AM');
    expect(memberMonogram('Jo')).toBe('JO');
  });

  it('states rights as rights, so nobody takes them for buttons', () => {
    const person = { roleRevision: 0, projectAccess: 'edit' as const, canEditDraft: true, canManageTask: true, canStartAgent: true };
    const roster = [
      { ...person, id: 'owner', displayName: 'Owner User', role: 'owner' as const },
      { ...person, id: 'admin', displayName: 'Admin User', role: 'admin' as const },
      { ...person, id: 'cards', displayName: 'Card User', role: 'editor' as const, canStartAgent: false },
      { ...person, id: 'runs', displayName: 'Run User', role: 'developer' as const, canManageTask: false },
      { ...person, id: 'drafts', displayName: 'Draft User', role: 'developer' as const, canManageTask: false, canStartAgent: false },
      { ...person, id: 'guest', displayName: 'Guest User', role: 'viewer' as const, projectAccess: 'read' as const,
        canEditDraft: false, canManageTask: false, canStartAgent: false },
    ];
    const host = document.createElement('div');
    host.innerHTML = renderToStaticMarkup(<TeamMemberOverview hosted={null} currentMemberId="guest" projectMembers={roster} />);
    expect(host.querySelector('.team-member-columns')!.textContent).toContain('Rechte im Projekt');
    const rights = Object.fromEntries([...host.querySelectorAll('.team-members-list > li')].map(row =>
      [row.querySelector('strong')!.textContent, row.querySelector('.team-member-access')!.textContent]));
    expect(rights).toEqual({
      'Owner User': 'Darf alles',
      'Admin User': 'Darf Karten ändern und Agenten starten',
      'Card User': 'Darf Karten ändern',
      'Run User': 'Darf Entwürfe bearbeiten und Agenten starten',
      'Draft User': 'Darf Entwürfe bearbeiten',
      'Guest User': 'Darf nur lesen',
    });
    expect(host.querySelector('.team-member-access button')).toBeNull();
  });

  it('shows the owner of a team on this device the rights that the team server really checks', () => {
    const person = { workspaceId: 'workspace', roleRevision: 0, revokedAt: null, projectAccess: 'edit' as const, extraCapabilities: [] };
    const members: HostedTeamWorkspace['members'] = [
      { ...person, id: 'admin', displayName: 'Admin User', role: 'admin' },
      // A plain member may not change cards. The owner grants that separately.
      { ...person, id: 'plain', displayName: 'Plain User', role: 'editor' },
      { ...person, id: 'cards', displayName: 'Card User', role: 'editor', extraCapabilities: ['manage_task'] },
      { ...person, id: 'runs', displayName: 'Run User', role: 'developer', extraCapabilities: ['start_agent'] },
      { ...person, id: 'guest', displayName: 'Guest User', role: 'viewer' },
      { ...person, id: 'helper', displayName: 'Helper User', role: 'viewer', extraCapabilities: ['manage_task'] },
      { ...person, id: 'reader', displayName: 'Reader User', role: 'editor', projectAccess: 'read', extraCapabilities: ['manage_task'] },
      { ...person, id: 'none', displayName: 'Other User', role: 'editor', projectAccess: 'none' },
    ];
    const host = document.createElement('div');
    host.innerHTML = renderToStaticMarkup(<TeamMemberOverview hosted={{ ...hosted, members }} />);
    expect(Object.fromEntries([...host.querySelectorAll('.team-members-list > li')].map(row =>
      [row.querySelector('strong')!.textContent, row.querySelector('.team-member-access')!.textContent]))).toEqual({
      'Admin User': 'Darf Karten ändern und Agenten starten',
      'Plain User': 'Darf Entwürfe bearbeiten',
      'Card User': 'Darf Karten ändern',
      'Run User': 'Darf Entwürfe bearbeiten und Agenten starten',
      'Guest User': 'Darf nur lesen',
      'Helper User': 'Darf Karten ändern',
      'Reader User': 'Darf nur lesen',
      'Other User': 'Kein Projektzugang',
    });
  });

  it('does not silently show a stale roster when the coordinator becomes unavailable', () => {
    const html = renderToStaticMarkup(<TeamMemberOverview hosted={null} projectMembers={null} rosterError="Coordinator is unavailable." />);
    expect(html).toContain('Mitgliederliste nicht erreichbar');
    expect(html).not.toContain('Guest User');
  });

  it('does not describe a default viewer as able to work on the project', () => {
    const viewer = { id: 'viewer', workspaceId: 'workspace', displayName: 'Read Only', role: 'viewer' as const, roleRevision: 0,
      revokedAt: null, projectAccess: null, extraCapabilities: [] };
    const html = renderToStaticMarkup(<TeamMemberOverview hosted={{ ...hosted, defaultMemberAccess: 'edit', members: [viewer] }} />);
    expect(html).toContain('Read Only');
    expect(html).toContain('Darf nur lesen');
    expect(html).not.toMatch(/Karten ändern|Entwürfe bearbeiten/);
  });

  it('sorts real host members by role, name, or effective project access without changing the source list', async () => {
    const members: HostedTeamWorkspace['members'] = [
      { id: 'viewer', workspaceId: 'workspace', displayName: 'Mae', role: 'viewer', roleRevision: 0, revokedAt: null, projectAccess: 'read', extraCapabilities: [] },
      { id: 'owner', workspaceId: 'workspace', displayName: 'Zoe', role: 'owner', roleRevision: 0, revokedAt: null, projectAccess: null, extraCapabilities: [] },
      { id: 'developer', workspaceId: 'workspace', displayName: 'Bob', role: 'developer', roleRevision: 0, revokedAt: null, projectAccess: 'none', extraCapabilities: [] },
      { id: 'editor', workspaceId: 'workspace', displayName: 'Ada', role: 'editor', roleRevision: 0, revokedAt: null, projectAccess: 'edit', extraCapabilities: [] },
      { id: 'second', workspaceId: 'workspace', displayName: 'Pia', role: 'viewer', roleRevision: 0, revokedAt: null, projectAccess: 'read', extraCapabilities: [] },
      { id: 'third', workspaceId: 'workspace', displayName: 'Rio', role: 'viewer', roleRevision: 0, revokedAt: null, projectAccess: 'read', extraCapabilities: [] },
      { id: 'revoked', workspaceId: 'workspace', displayName: 'Former', role: 'admin', roleRevision: 0, revokedAt: '2026-11-27T00:00:00Z', projectAccess: 'edit', extraCapabilities: [] },
    ];
    const team = { ...hosted, members };
    expect(sortTeamMembers(members, 'access', team.defaultMemberAccess).map((member) => member.displayName)).toEqual(['Ada', 'Zoe', 'Mae', 'Pia', 'Rio', 'Bob']);
    expect(members[0]?.displayName).toBe('Mae');
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const names = () => [...host.querySelectorAll('.team-member-identity strong')].map((element) => element.textContent);
    try {
      // A handful of people needs no sorting.
      await act(async () => { root.render(<TeamMemberOverview hosted={{ ...team, members: members.slice(0, 4) }} currentMemberId="owner" />); });
      expect(names()).toEqual(['Zoe', 'Ada', 'Bob', 'Mae']);
      expect(host.querySelector('select[aria-label="Mitglieder sortieren"]')).toBeNull();
      await act(async () => { root.render(<TeamMemberOverview hosted={team} currentMemberId="owner" />); });
      expect(names()).toEqual(['Zoe', 'Ada', 'Bob', 'Mae', 'Pia', 'Rio']);
      const select = host.querySelector<HTMLSelectElement>('select[aria-label="Mitglieder sortieren"]');
      expect(select).not.toBeNull();
      await act(async () => { select!.value = 'name'; select!.dispatchEvent(new Event('change', { bubbles: true })); });
      expect(names()).toEqual(['Ada', 'Bob', 'Mae', 'Pia', 'Rio', 'Zoe']);
      await act(async () => { select!.value = 'access'; select!.dispatchEvent(new Event('change', { bubbles: true })); });
      expect(names()).toEqual(['Ada', 'Zoe', 'Mae', 'Pia', 'Rio', 'Bob']);
      expect(host.textContent).not.toContain('Former');
      expect(host.textContent).not.toContain('online');
    } finally {
      await act(async () => { root.unmount(); });
      host.remove();
    }
  });

  it('requires an explicit second click before the owner changes a member role', async () => {
    const previous = window.studio;
    const changeTeamMemberRole = vi.fn().mockResolvedValue({ memberId: 'editor', role: 'developer', revision: 1, repeated: false });
    Object.defineProperty(window, 'studio', { configurable: true, value: { changeTeamMemberRole } });
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const onSaved = vi.fn();
    try {
      await act(async () => { root.render(<TeamMemberRoleControl member={hosted.members[1]!} workspaceId="workspace" onSaved={onSaved} />); });
      const role = host.querySelector<HTMLSelectElement>('select');
      const action = host.querySelector<HTMLButtonElement>('button');
      expect(role).not.toBeNull(); expect(action).not.toBeNull();
      await act(async () => { role!.value = 'developer'; role!.dispatchEvent(new Event('change', { bubbles: true })); });
      await act(async () => { action!.click(); });
      expect(changeTeamMemberRole).not.toHaveBeenCalled();
      expect(action!.textContent).toContain('bestätigen');
      await act(async () => { action!.click(); });
      expect(changeTeamMemberRole).toHaveBeenCalledWith(expect.objectContaining({ workspaceId: 'workspace', memberId: 'editor', role: 'developer', expectedRevision: 0 }));
      expect(onSaved).toHaveBeenCalledOnce();
    } finally {
      await act(async () => { root.unmount(); }); host.remove();
      Object.defineProperty(window, 'studio', { configurable: true, value: previous });
    }
  });

  it('retries a lost role-change response with the original mutation ID', async () => {
    const previous = window.studio;
    const changeTeamMemberRole = vi.fn()
      .mockRejectedValueOnce(new Error('Coordinator is unavailable.'))
      .mockResolvedValueOnce({ memberId: 'editor', role: 'developer', revision: 1, repeated: true });
    Object.defineProperty(window, 'studio', { configurable: true, value: { changeTeamMemberRole } });
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    try {
      await act(async () => { root.render(<TeamMemberRoleControl member={hosted.members[1]!} workspaceId="workspace" onSaved={() => undefined} />); });
      const select = host.querySelector<HTMLSelectElement>('select')!;
      const action = host.querySelector<HTMLButtonElement>('button')!;
      await act(async () => { select.value = 'developer'; select.dispatchEvent(new Event('change', { bubbles: true })); });
      await act(async () => { action.click(); });
      await act(async () => { action.click(); });
      expect(host.querySelector('[role=alert]')?.textContent).toContain('Der Teamserver ist gerade nicht erreichbar.');
      expect(host.textContent).not.toContain('Coordinator is unavailable.');
      await act(async () => { action.click(); });
      await act(async () => { action.click(); });
      expect(changeTeamMemberRole).toHaveBeenCalledTimes(2);
      expect(changeTeamMemberRole.mock.calls[1][0].mutationId).toBe(changeTeamMemberRole.mock.calls[0][0].mutationId);
    } finally {
      await act(async () => { root.unmount(); }); host.remove();
      Object.defineProperty(window, 'studio', { configurable: true, value: previous });
    }
  });

  it('only offers role changes on other visible members to the confirmed project owner', () => {
    const member = { roleRevision: 4, projectAccess: 'edit' as const, canStartAgent: false, canManageTask: false, canEditDraft: true };
    const people = [{ ...member, id: 'owner', displayName: 'Owner', role: 'owner' as const },
      { ...member, id: 'member', displayName: 'Jo', role: 'editor' as const }];
    const props = { hosted: null, workspaceId: 'ws', projectId: 'project', currentMemberId: 'owner',
      projectMembers: people, onRoleChanged: vi.fn(), agentAccess: 'owner' as const };
    const owner = renderToStaticMarkup(<TeamMemberOverview {...props} />);
    expect(owner).toContain('Rolle von Jo ändern');
    expect(owner).not.toContain('Rolle von Owner ändern');
    for (const change of [{ currentMemberId: 'member' }, { agentAccess: undefined }, { rosterError: 'Offline' },
      { projectId: undefined }, { boardUnavailable: true }, { projectMembers: people.slice(1) }]) {
      expect(renderToStaticMarkup(<TeamMemberOverview {...props} {...change} />)).not.toContain('team-member-role-control');
    }
  });

  it('explains admin permissions, invalidates a preview on project switches and binds the confirmed revision', async () => {
    const previous = window.studio;
    const changeTeamMemberRole = vi.fn().mockResolvedValue({ memberId: 'editor', role: 'admin', revision: 5, repeated: false });
    Object.defineProperty(window, 'studio', { configurable: true, value: { changeTeamMemberRole } });
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const onSaved = vi.fn();
    const render = (projectId: string) => act(async () => {
      root.render(<TeamMemberRoleControl member={{ ...hosted.members[1]!, roleRevision: 4 }} workspaceId="workspace"
        projectScope={{ projectId, expectedMemberId: 'owner' }} onSaved={onSaved} />);
    });
    try {
      await render('first');
      const select = host.querySelector('select')!;
      const action = host.querySelector('button')!;
      const preview = async () => {
        await act(async () => { select.value = 'admin'; select.dispatchEvent(new Event('change', { bubbles: true })); });
        await act(async () => { action.click(); });
        expect(changeTeamMemberRole).not.toHaveBeenCalled();
        expect(host.textContent).toContain('Mitglied → Admin');
        expect(host.textContent).toContain('Agenten starten, Pläne freigeben und Ergebnisse teilen');
        expect(host.textContent).toContain('ganze Team');
      };
      await preview();
      await render('second');
      expect(action.disabled).toBe(true);
      expect(select.value).toBe('editor');
      expect(host.textContent).not.toContain('Mitglied → Admin');
      await preview();
      await act(async () => { action.click(); });
      expect(changeTeamMemberRole).toHaveBeenCalledExactlyOnceWith({ workspaceId: 'workspace',
        projectScope: { projectId: 'second', expectedMemberId: 'owner' }, role: 'admin', memberId: 'editor',
        expectedRevision: 4, mutationId: expect.any(String) });
      expect(onSaved).toHaveBeenCalledOnce();
    } finally {
      await act(async () => { root.unmount(); }); host.remove();
      Object.defineProperty(window, 'studio', { configurable: true, value: previous });
    }
  });

  it('explains why an invitation for viewing still needs explicit project access after promotion', async () => {
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const onSaved = vi.fn();
    try {
      await act(async () => { root.render(<TeamMemberRoleControl workspaceId="workspace"
        member={{ id: 'guest', role: 'viewer', roleRevision: 0, displayName: 'Jo' }}
        projectScope={{ projectId: 'project', expectedMemberId: 'owner' }} onSaved={onSaved} />); });
      const role = host.querySelector('select')!;
      await act(async () => { role.value = 'editor'; role.dispatchEvent(new Event('change', { bubbles: true })); });
      await act(async () => { host.querySelector('button')!.click(); });
      expect(host.textContent).toContain('Ein Projektcode für „Ansicht“ vergibt nur Leserechte');
      expect(host.textContent).toContain('zusätzlich eine Freigabe zur Bearbeitung');
      expect(onSaved).not.toHaveBeenCalled();
    } finally { await act(async () => { root.unmount(); }); host.remove(); }

    const readOnly = { projectAccess: 'read' as const, canStartAgent: false, canManageTask: false, canEditDraft: false };
    const people = [
      { ...readOnly, id: 'owner', displayName: 'Owner', role: 'owner' as const, roleRevision: 0, projectAccess: 'edit' as const },
      { ...readOnly, id: 'guest', displayName: 'Jo', role: 'editor' as const, roleRevision: 1 },
    ];
    const overview = renderToStaticMarkup(<TeamMemberOverview hosted={null} projectMembers={people}
      currentMemberId="owner" agentAccess="owner" workspaceId="workspace" projectId="project" onRoleChanged={onSaved} />);
    expect(overview).toContain('Nur lesen · Bearbeitungszugang separat freigeben');
    expect(overview).not.toContain('Darf Agenten starten');
  });
});
