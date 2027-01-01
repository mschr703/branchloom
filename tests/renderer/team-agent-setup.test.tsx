// @vitest-environment jsdom
import { act, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import type { TeamProjectMember } from '../../src/main/team-remote-client';
import { teamGitVersionMissing, type TeamAgentSetup } from '../../src/shared/team-agent-setup';
import { reviewBaseMessages } from '../../src/shared/team-review-base';
import { teamTerminalMessages } from '../../src/shared/team-terminal';
import { StopTeamStateFollow, TeamAgentSetupPanel } from '../../src/renderer/components/TeamAgentSetupPanel';
import { TeamWorkspaceView } from '../../src/renderer/components/TeamWorkspaceView';

vi.mock('../../src/renderer/components/TeamProjectDiscussion', () => ({ TeamProjectDiscussion: () => null }));

const scope = { workspaceId: 'team', projectId: 'project' };
const commit = 'a'.repeat(40);
const checkoutPath = 'C:\\synthetic\\project';
const unset: TeamAgentSetup = {
  kind: 'unset', commit: null, revision: 0, canManage: true, checkoutPath: null, localCommit: null, ready: false,
};
const empty: TeamAgentSetup = { ...unset, kind: 'empty', revision: 1, commit };
const ready: TeamAgentSetup = { ...empty, checkoutPath, localCommit: commit, ready: true };
const owner: TeamProjectMember = {
  id: 'owner', displayName: 'Jo', role: 'owner', roleRevision: 0, projectAccess: 'edit',
  canStartAgent: true, canEditDraft: true, canManageTask: true,
};
const developer: TeamProjectMember = {
  ...owner, id: 'dev', displayName: 'Kim', role: 'developer', roleRevision: 4, canStartAgent: false, canManageTask: false,
};

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
  vi.unstubAllGlobals();
});

function setup(initial = unset, me = owner) {
  const api = {
    teamWorkspace: vi.fn().mockResolvedValue({ member: me, projects: [{ ...me, id: scope.projectId, name: 'Project' }] }),
    teamBoard: vi.fn().mockResolvedValue({ cards: [] }),
    teamProjectPresence: vi.fn().mockResolvedValue([]),
    teamProjectMembers: vi.fn().mockResolvedValue([owner, me.id === owner.id ? developer : me]),
    hostedTeamProject: vi.fn().mockResolvedValue(null),
    canStopTeamStateFollow: vi.fn().mockResolvedValue(true),
    teamAgentSetup: vi.fn().mockResolvedValue(initial),
    useLocalReviewBase: vi.fn(),
    recoverTeamCorrection: vi.fn(),
    manageOwnerCopy: vi.fn(),
    fetchTeamProjectState: vi.fn(),
    chooseTeamAgentFolder: vi.fn().mockResolvedValue(null),
    publishTeamAgentBase: vi.fn().mockResolvedValue(ready),
    prepareTeamAgentCheckout: vi.fn().mockResolvedValue({ ...ready, canManage: false }),
    setTeamAgentStart: vi.fn().mockImplementation(async ({ memberId, grant }) => ({ memberId, canStartAgent: grant })),
    teamMemberCheckout: vi.fn().mockResolvedValue(checkoutPath),
    chooseTeamMemberCheckout: vi.fn().mockResolvedValue(null),
  };
  vi.stubGlobal('studio', api);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  cleanups.push(async () => { await act(async () => root.unmount()); host.remove(); });
  const render = (element: ReactElement = <TeamWorkspaceView {...scope} />) => act(async () => root.render(element));
  const button = (text: string) => [...host.querySelectorAll('button')].find((item) => item.textContent === text);
  const click = async (text: string) => {
    const target = button(text);
    expect(target, text).toBeDefined();
    await act(async () => target!.click());
  };
  const toggle = () => host.querySelector<HTMLButtonElement>('[role="switch"][aria-label="Darf Agenten starten: Kim"]');
  return { api, host, render, click, button, toggle };
}

function copyConfirmation() {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const changed = vi.fn();
  window.addEventListener('branchloom:team-base-changed', changed);
  cleanups.push(async () => {
    window.removeEventListener('branchloom:team-base-changed', changed);
    vi.useRealTimers();
  });
  return { changed, tick: (ms = 400) => act(async () => { await vi.advanceTimersByTimeAsync(ms); }) };
}

it.each([true, false])('reflects the selected repository while keeping legacy folder controls unavailable (compact %s)', async compact => {
  const { host, api, render, button } = setup({ ...unset, repositoryRequired: true });
  await render(<TeamAgentSetupPanel {...scope} owner compact={compact} />);
  expect(host.textContent).toContain('Team → GitHub-Repositories');
  expect(button('Git-Ordner wählen')).toBeUndefined();
  api.teamAgentSetup.mockResolvedValue({ ...ready, kind: 'commit', repositoryName: 'example/cloud' });
  await act(async () => { window.dispatchEvent(new Event('branchloom:team-base-changed')); });
  expect(host.textContent).toContain('example/cloud');
  expect(host.textContent).toContain(commit.slice(0, 7));
  expect(button('Git-Ordner wählen')).toBeUndefined();
  expect(button('Ändern')).toBeUndefined();
  expect(api.publishTeamAgentBase).not.toHaveBeenCalled();
});

it('requires confirmation for an empty project and keeps subsequent changes behind Ändern', async () => {
  const { api, host, render, click, button } = setup();
  await render();
  expect(host.querySelector('[aria-label="Gemeinsamer Projektstand"]')).not.toBeNull();
  await click('Ohne Code beginnen');
  expect(api.publishTeamAgentBase).not.toHaveBeenCalled();
  await click('Abbrechen');
  expect(api.publishTeamAgentBase).not.toHaveBeenCalled();
  await click('Ohne Code beginnen');
  await click('Leeren Start bestätigen');
  expect(api.publishTeamAgentBase).toHaveBeenCalledExactlyOnceWith({ ...scope, expectedMemberId: owner.id, kind: 'empty', commit: null, expectedRevision: 0 });
  expect(host.textContent).toContain('Arbeitskopie auf diesem Gerät bereit');
  expect(button('Git-Ordner wählen')).toBeUndefined();
  await click('Ändern');
  expect(button('Git-Ordner wählen')).toBeDefined();
  await click('Abbrechen');
  expect(button('Git-Ordner wählen')).toBeUndefined();
  expect(api.prepareTeamAgentCheckout).not.toHaveBeenCalled();
});

it('shares only the displayed commit ID after confirmation, never the chosen folder', async () => {
  const { api, host, render, click } = setup(ready);
  const next = 'b'.repeat(40);
  const choiceId = 'c897107e-9572-430a-b07a-732ede207004';
  api.chooseTeamAgentFolder.mockResolvedValue({ ...ready, choiceId, localCommit: next, ready: false });
  api.publishTeamAgentBase.mockResolvedValue({ ...ready, kind: 'commit', revision: 2, commit: next, localCommit: next });
  await render();
  await click('Ändern');
  await click('Git-Ordner wählen');
  expect(api.chooseTeamAgentFolder).toHaveBeenCalledExactlyOnceWith({ ...scope, expectedMemberId: owner.id, forPublication: true });
  expect(api.publishTeamAgentBase).not.toHaveBeenCalled();
  expect(host.textContent).toContain(next);
  expect(host.textContent).toContain('Dateien und Ordnerpfad bleiben auf diesem Gerät');
  expect(host.textContent).toContain('für das ganze Team');
  await click('Commit teilen');
  expect(api.publishTeamAgentBase).toHaveBeenCalledExactlyOnceWith({ ...scope, expectedMemberId: owner.id, kind: 'commit', commit: next, expectedRevision: 1, choiceId });
  expect(host.textContent).toContain('Arbeitskopie bereit in project');
});

it('only lets the owner toggle start for editors and developers with edit access, then refreshes the roster', async () => {
  const { api, host, render, toggle } = setup();
  let members: TeamProjectMember[] = [owner, developer,
    { ...developer, id: 'editor', displayName: 'Ari', role: 'editor' },
    { ...developer, id: 'viewer', role: 'viewer' },
    { ...developer, id: 'read', projectAccess: 'read', canEditDraft: false },
    { ...owner, id: 'admin', role: 'admin' }];
  api.teamProjectMembers.mockImplementation(async () => members);
  await render();
  expect([...host.querySelectorAll('[role="switch"]')].map((item) => item.getAttribute('aria-label')).sort())
    .toEqual(['Darf Agenten starten: Ari', 'Darf Agenten starten: Kim']);
  // What the switch does stands once below the list, not in every row and not further down.
  expect(host.querySelector('.team-people-directory')!.textContent!.split('auf dem eigenen Gerät und mit dem eigenen Konto')).toHaveLength(2);
  expect(host.querySelector('.team-people-setup')!.textContent).not.toContain('je Mitglied');
  for (const grant of [true, false]) {
    expect(toggle()?.getAttribute('aria-checked')).toBe(String(!grant));
    members = members.map((member) => member.id === developer.id ? { ...member, canStartAgent: grant } : member);
    await act(async () => toggle()!.click());
    expect(api.setTeamAgentStart).toHaveBeenLastCalledWith({
      ...scope, memberId: developer.id, grant, expectedRoleRevision: 4, expectedCanStartAgent: !grant,
    });
    expect(toggle()?.getAttribute('aria-checked')).toBe(String(grant));
  }
  expect(api.teamProjectMembers).toHaveBeenCalledTimes(3);
  expect(api.teamAgentSetup).toHaveBeenCalledTimes(1);
});

it('explains no switch where there is none', async () => {
  const { api, host, render } = setup();
  api.teamProjectMembers.mockResolvedValue([owner]);
  await render();
  expect(host.querySelector('.team-members-list')!.textContent).toContain('Darf alles');
  expect(host.textContent).not.toContain('mit dem eigenen Konto');
});

it('does not silently clear a refused grant on a background roster refresh', async () => {
  const { api, host, render, toggle } = setup();
  api.setTeamAgentStart.mockRejectedValue(new Error('Bitte neu laden.'));
  await render();
  await act(async () => toggle()!.click());
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(api.teamProjectMembers).toHaveBeenCalledTimes(2);
  expect(host.querySelector('[role="alert"]')?.textContent).toBe('Bitte neu laden.');
  expect(toggle()?.getAttribute('aria-checked')).toBe('false');
});

it('keeps local hosting unchanged and directs unapproved members to the team owner', async () => {
  const local = setup();
  await local.render(<TeamWorkspaceView {...scope} localOwner />);
  expect(local.host.querySelector('.team-agent-setup, [role="switch"]')).toBeNull();
  expect(local.api.teamAgentSetup).not.toHaveBeenCalled();
  const member = setup(unset, developer);
  await member.render();
  expect(member.host.textContent).toContain('brauchst du eine Freigabe');
  expect(member.host.querySelector('.team-agent-setup, [role="switch"]')).toBeNull();
  expect(member.api.teamAgentSetup).not.toHaveBeenCalled();
});

it('allows a member to create a local working copy without changing the shared base', async () => {
  const { api, host, render, click } = setup({ ...empty, canManage: false }, { ...developer, canStartAgent: true });
  await render();
  await click('Arbeitskopie anlegen');
  expect(api.prepareTeamAgentCheckout).toHaveBeenCalledExactlyOnceWith({ ...scope, expectedMemberId: developer.id });
  expect(host.textContent).toContain('Arbeitskopie auf diesem Gerät bereit');
  expect(host.textContent).not.toContain('Ändern');
  expect(host.querySelector('[role="switch"]')).toBeNull();
  expect(api.publishTeamAgentBase).not.toHaveBeenCalled();
});

it.each(['host', 'commit'] as const)('copies only the complete confirmed %s commit on explicit request', async kind => {
  const writeText = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('clipboard unavailable'));
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  const hash = kind === 'host' ? 'a1b2'.repeat(10) : '1234'.repeat(16);
  const { api, host, render } = setup({ ...ready, kind, commit: hash, localCommit: hash, canManage: false },
    { ...developer, canStartAgent: true });
  await render();
  const copy = host.querySelector<HTMLButtonElement>('[aria-label="Vollständigen Commit-Hash kopieren"]')!;
  expect(writeText).not.toHaveBeenCalled();
  await act(async () => copy.click());
  expect(writeText).toHaveBeenCalledExactlyOnceWith(hash);
  expect(host.textContent).toContain('Kopiert');
  await act(async () => copy.click());
  expect(host.textContent).toContain('Kopieren nicht möglich');
  expect(host.querySelector('.team-agent-commit code')?.textContent).toBe(hash);
  expect(api.publishTeamAgentBase).not.toHaveBeenCalled();
});

it('reveals setup after a live grant and removes it on revocation without leaving Members', async () => {
  const { api, host, render, click, button } = setup({ ...empty, canManage: false }, developer);
  const folderId = 'c0d1780b-578e-4354-a573-ba26151761aa';
  api.prepareTeamAgentCheckout.mockResolvedValue({ ...ready, checkoutPath: folderId, canManage: false });
  await render();
  const membersTab = host.querySelector('[data-area="members"]');
  expect(host.textContent).toContain('brauchst du eine Freigabe');
  for (const canStartAgent of [true, false]) {
    const member = { ...developer, canStartAgent };
    api.teamWorkspace.mockResolvedValue({ member, projects: [{ ...member, id: scope.projectId, name: 'Project' }] });
    api.teamProjectMembers.mockResolvedValue([owner, member]);
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(host.querySelector('[data-area="members"]')).toBe(membersTab);
    if (canStartAgent) {
      expect(button('Arbeitskopie anlegen')).toBeDefined();
      expect(host.textContent).not.toContain('brauchst du eine Freigabe');
      await click('Arbeitskopie anlegen');
      expect(host.textContent).toContain('Arbeitskopie auf diesem Gerät bereit');
      expect(host.textContent).not.toContain(folderId);
    } else {
      expect(host.querySelector('.team-agent-setup')).toBeNull();
      expect(host.textContent).toContain('brauchst du eine Freigabe');
    }
  }
  // The mounted panel also rechecks its base on the visibility event that refreshes rights.
  const actorScope = { ...scope, expectedMemberId: developer.id };
  expect(api.teamAgentSetup.mock.calls).toEqual([[actorScope], [actorScope]]);
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(api.teamAgentSetup).toHaveBeenCalledTimes(2);
});

it('leaves host repositories immutable and reports only a matching checkout to the card', async () => {
  const base = { ...empty, kind: 'host' as const, canManage: false, revision: 0 };
  const { api, render, click, button } = setup(base);
  const onCheckoutChange = vi.fn();
  await render();
  expect(button('Ändern')).toBeUndefined();
  expect(button('Darf Agenten starten')).toBeDefined();
  expect(button('Ordner wählen')).toBeDefined();
  await render(<TeamAgentSetupPanel {...scope} compact onCheckoutChange={onCheckoutChange} />);
  api.chooseTeamAgentFolder.mockResolvedValueOnce({ ...base, checkoutPath, localCommit: 'c'.repeat(40) })
    .mockResolvedValueOnce({ ...base, checkoutPath, localCommit: commit, ready: true });
  await click('Ordner wählen');
  expect(onCheckoutChange).toHaveBeenLastCalledWith(null);
  await click('Ordner wählen');
  expect(onCheckoutChange).toHaveBeenLastCalledWith(checkoutPath);
  await click('Ordner wählen'); // cancelled
  expect(onCheckoutChange).toHaveBeenLastCalledWith(checkoutPath);
  expect(api.publishTeamAgentBase).not.toHaveBeenCalled();
});

it('offers a fetch for a valid local host checkout missing the new commit and enables it only after receipt', async () => {
  const behind: TeamAgentSetup = { ...ready, kind: 'host', revision: 0, canManage: false,
    commit: 'e'.repeat(40), ready: false, canFetch: true };
  const { api, render, click, button, host } = setup(behind, { ...developer, canStartAgent: true });
  const onCheckoutChange = vi.fn();
  await render(<TeamAgentSetupPanel {...scope} memberId={developer.id} compact onCheckoutChange={onCheckoutChange} />);
  expect(host.textContent).toContain('Es gibt einen neuen gemeinsamen Stand. Er fehlt noch in deinem Ordner.');
  expect(host.textContent).not.toContain('Dein Ordner passt nicht zum Projektstand.');
  expect(button('Neuen Stand holen')?.disabled).toBe(false);
  expect(api.fetchTeamProjectState).not.toHaveBeenCalled();
  expect(onCheckoutChange).toHaveBeenLastCalledWith(null);

  // Fetch adds the commit to this checkout without switching the person's branch.
  api.fetchTeamProjectState.mockResolvedValueOnce({ ...behind, ready: true, canFetch: undefined });
  await click('Neuen Stand holen');
  expect(api.fetchTeamProjectState).toHaveBeenCalledExactlyOnceWith({ ...scope, expectedMemberId: developer.id });
  expect(onCheckoutChange).toHaveBeenLastCalledWith(checkoutPath);
  expect(button('Neuen Stand holen')).toBeUndefined();
  expect(api.chooseTeamAgentFolder).not.toHaveBeenCalled();
});

it('keeps a local host checkout unavailable without a fetch source and offers another folder', async () => {
  const behind: TeamAgentSetup = { ...ready, kind: 'host', revision: 0, canManage: false,
    commit: 'e'.repeat(40), ready: false };
  const { api, render, button, host } = setup(behind, { ...developer, canStartAgent: true });
  const onCheckoutChange = vi.fn();
  await render(<TeamAgentSetupPanel {...scope} memberId={developer.id} compact onCheckoutChange={onCheckoutChange} />);
  expect(button('Neuen Stand holen')).toBeUndefined();
  expect(button('Neuen Stand verwenden …')).toBeUndefined();
  expect(button('Ordner wählen')?.disabled).toBe(false);
  expect(host.textContent).not.toContain('Neuen Stand holen');
  expect(host.textContent).not.toContain('Arbeitskopie bereit in');
  expect(onCheckoutChange).toHaveBeenLastCalledWith(null);
  expect(api.fetchTeamProjectState).not.toHaveBeenCalled();
});

it('discards a pending folder selection when the project changes', async () => {
  const { api, render, click, button } = setup();
  let finish!: (value: TeamAgentSetup) => void;
  api.chooseTeamAgentFolder.mockReturnValue(new Promise<TeamAgentSetup>((resolve) => { finish = resolve; }));
  await render(<TeamAgentSetupPanel {...scope} owner />);
  await click('Git-Ordner wählen');
  await render(<TeamAgentSetupPanel {...scope} projectId="other" owner />);
  await act(async () => finish({ ...unset, checkoutPath, localCommit: commit }));
  expect(button('Commit teilen')).toBeUndefined();
  expect(button('Git-Ordner wählen')?.disabled).toBe(false);
  expect(api.publishTeamAgentBase).not.toHaveBeenCalled();
});

it('does not publish an open folder choice for a previous account in the same project', async () => {
  const { api, render, click, button } = setup();
  let resolve!: (value: TeamAgentSetup) => void;
  api.chooseTeamAgentFolder.mockReturnValueOnce(new Promise<TeamAgentSetup>(finish => { resolve = finish; }));
  await render(<TeamAgentSetupPanel {...scope} owner memberId={owner.id} />);
  await click('Git-Ordner wählen');
  expect(api.chooseTeamAgentFolder).toHaveBeenCalledExactlyOnceWith({ ...scope, expectedMemberId: owner.id, forPublication: true });
  await render(<TeamAgentSetupPanel {...scope} owner memberId="second" />);
  await act(async () => resolve({ ...unset, checkoutPath, localCommit: commit }));
  expect(button('Commit teilen')).toBeUndefined();
  expect(api.publishTeamAgentBase).not.toHaveBeenCalled();
  await click('Git-Ordner wählen');
  expect(api.chooseTeamAgentFolder).toHaveBeenLastCalledWith({ ...scope, expectedMemberId: 'second', forPublication: true });
});

it('limits the legacy folder picker and its late answer to the expected member', async () => {
  const { api, render, click, host } = setup();
  const onCheckoutChange = vi.fn();
  const show = (memberId: string) => render(<TeamAgentSetupPanel {...scope} memberId={memberId} compact onCheckoutChange={onCheckoutChange} />);
  api.teamAgentSetup.mockRejectedValue(new Error('Bitte den Teamserver aktualisieren.'));
  api.teamMemberCheckout.mockResolvedValueOnce(null).mockResolvedValue(checkoutPath);
  let resolve!: (path: string) => void;
  api.chooseTeamMemberCheckout.mockReturnValueOnce(new Promise<string>(finish => { resolve = finish; }));
  await show(owner.id);
  await click('Ordner wählen');
  expect(api.chooseTeamMemberCheckout).toHaveBeenCalledExactlyOnceWith({ ...scope, expectedMemberId: owner.id });
  await show(developer.id);
  await act(async () => resolve('/private/other'));
  expect(api.teamMemberCheckout).toHaveBeenLastCalledWith({ ...scope, expectedMemberId: developer.id });
  expect(onCheckoutChange).toHaveBeenLastCalledWith(checkoutPath);
  expect(onCheckoutChange).not.toHaveBeenCalledWith('/private/other');
  expect(host.textContent).not.toContain('other');
});

it('requires a new change action if the shared base changes while the picker is open', async () => {
  const { api, render, click, button } = setup();
  api.chooseTeamAgentFolder.mockResolvedValue({ ...empty, checkoutPath, localCommit: 'c'.repeat(40) });
  await render();
  await click('Git-Ordner wählen');
  expect(button('Commit teilen')).toBeUndefined();
  expect(button('Ändern')).toBeDefined();
  expect(api.publishTeamAgentBase).not.toHaveBeenCalled();
});

it('limits the legacy checkout fallback to the card and the explicit server upgrade response', async () => {
  const { api, host, render, click } = setup();
  api.teamAgentSetup.mockRejectedValue(new Error("Error invoking remote method 'setup': Error: Bitte den Teamserver aktualisieren."));
  await render();
  expect(host.querySelector('[role="alert"]')?.textContent).toBe('Bitte den Teamserver aktualisieren.');
  expect(host.querySelector('[role="switch"]')).toBeNull();
  expect(api.teamMemberCheckout).not.toHaveBeenCalled();
  const onCheckoutChange = vi.fn();
  await render(<TeamAgentSetupPanel {...scope} compact onCheckoutChange={onCheckoutChange} />);
  expect(api.teamMemberCheckout).toHaveBeenCalledExactlyOnceWith(scope);
  expect(onCheckoutChange).toHaveBeenLastCalledWith(checkoutPath);
  await click('Ordner wählen');
  expect(api.chooseTeamMemberCheckout).toHaveBeenCalledExactlyOnceWith(scope);
  expect(onCheckoutChange).toHaveBeenLastCalledWith(checkoutPath);
});

it.each([['Kein Zugriff.', 'Kein Zugriff.'], ...['', 'Hosted team: '].map(kind => [kind + 'Coordinator is unavailable.', 'Der Teamserver ist nicht erreichbar.'])])(
  'never falls back to saved paths after %s', async (message, visible) => {
  const { api, host, render } = setup();
  api.teamAgentSetup.mockRejectedValue(new Error(message));
  const onCheckoutChange = vi.fn();
  await render(<TeamAgentSetupPanel {...scope} compact onCheckoutChange={onCheckoutChange} />);
  expect(host.querySelector('[role="alert"]')?.textContent).toContain(visible);
  expect(api.teamMemberCheckout).not.toHaveBeenCalled();
  expect(onCheckoutChange).toHaveBeenLastCalledWith(null);
});

it('reads the base again on its own once the team server answers, and never after a refusal', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  cleanups.push(async () => { vi.useRealTimers(); });
  const { api, host, render } = setup(ready);
  const onCheckoutChange = vi.fn();
  const panel = (disabled: boolean) => render(<TeamAgentSetupPanel {...scope} compact disabled={disabled} onCheckoutChange={onCheckoutChange} />);
  const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  const alert = () => host.querySelector('[role="alert"]')?.textContent;
  const gone = new Error("Error invoking remote method 'studio:teamAgentSetup': Error: Coordinator is unavailable.");
  // The card was opened without a connection.
  api.teamAgentSetup.mockRejectedValue(gone);
  await panel(true);
  expect(alert()).toContain('Der Teamserver ist nicht erreichbar.');
  api.teamAgentSetup.mockResolvedValue(ready);
  await panel(false);
  expect(alert()).toBeUndefined();
  expect(onCheckoutChange).toHaveBeenLastCalledWith(checkoutPath);

  // The connection is lost while the card is open.
  api.teamAgentSetup.mockRejectedValue(gone);
  await tick(15_000);
  expect(alert()).toContain('Der Teamserver ist nicht erreichbar.');
  expect(onCheckoutChange).toHaveBeenLastCalledWith(null);
  api.teamAgentSetup.mockResolvedValue(ready);
  await tick(5_000);
  expect(alert()).toBeUndefined();
  expect(onCheckoutChange).toHaveBeenLastCalledWith(checkoutPath);

  api.teamAgentSetup.mockRejectedValue(new Error('Kein Zugriff.'));
  await tick(15_000);
  expect(alert()).toContain('Kein Zugriff.');
  const asked = api.teamAgentSetup.mock.calls.length;
  await tick(60_000);
  expect(api.teamAgentSetup).toHaveBeenCalledTimes(asked);
});

it('confirms the exact peer copy locally and never republishes the project base', async () => {
  const next = 'e'.repeat(40);
  const old: TeamAgentSetup = { ...ready, kind: 'commit', revision: 3, commit: next, ready: false, canManage: false };
  const { api, click, render, button } = setup(old, developer);
  const onCheckoutChange = vi.fn();
  const copy = 'C:\\synthetic\\copy';
  api.useLocalReviewBase.mockResolvedValue({ ...old, localCommit: next, ready: true, checkoutPath: copy });
  await render(<TeamAgentSetupPanel {...scope} memberId={developer.id} compact onCheckoutChange={onCheckoutChange} />);
  await click('Neuen Stand verwenden …');
  expect(api.useLocalReviewBase).not.toHaveBeenCalled();
  await click('Zurück');
  expect(button('Arbeitskopie verwenden')).toBeUndefined();
  await click('Neuen Stand verwenden …');
  await click('Arbeitskopie verwenden');
  expect(api.useLocalReviewBase).toHaveBeenCalledExactlyOnceWith({ ...scope, memberId: developer.id, commit: next,
    confirmed: true, expectedRevision: 3 });
  expect(onCheckoutChange).toHaveBeenLastCalledWith(copy);
  expect(api.publishTeamAgentBase).not.toHaveBeenCalled();
});

it.each([false, true])('offers an optional private copy when Git already knows the shared commit (compact %s)', async compact => {
  const next = 'e'.repeat(40), copy = 'C:\\synthetic\\copy';
  const known: TeamAgentSetup = { ...ready, kind: 'commit', revision: 3, commit: next, canManage: false };
  const { api, click, render, button, host } = setup(known, { ...developer, canStartAgent: true });
  const { tick } = copyConfirmation();
  const onCheckoutChange = vi.fn();
  const panel = (disabled = false) => render(<TeamAgentSetupPanel {...scope} memberId={developer.id} compact={compact}
    disabled={disabled} onCheckoutChange={onCheckoutChange} />);
  api.useLocalReviewBase.mockResolvedValue({ ...known, localCommit: next, checkoutPath: copy });
  await panel();
  expect(onCheckoutChange).toHaveBeenLastCalledWith(checkoutPath);
  expect(host.textContent).toContain('Im Ordner ist ein anderer Stand geöffnet.');
  await click('Getrennte Kopie wählen …');
  expect(host.textContent).toContain(commit.slice(0, 12));
  expect(host.textContent).toContain(next.slice(0, 12));
  expect(host.textContent).toContain('Dein bisheriger Ordner und deine Änderungen bleiben erhalten.');
  await click('Zurück');
  expect(onCheckoutChange).toHaveBeenLastCalledWith(checkoutPath);
  await click('Getrennte Kopie wählen …');
  await panel(true);
  await click('Arbeitskopie verwenden');
  expect(api.useLocalReviewBase).not.toHaveBeenCalled();
  await panel();
  await tick();
  await click('Arbeitskopie verwenden');
  expect(api.useLocalReviewBase).toHaveBeenCalledExactlyOnceWith({ ...scope, memberId: developer.id, commit: next,
    expectedRevision: 3, confirmed: true, expectedCheckout: { path: checkoutPath, head: commit } });
  expect(onCheckoutChange).toHaveBeenLastCalledWith(copy);
  expect(button('Getrennte Kopie wählen …')).toBeUndefined();
  expect(api.fetchTeamProjectState).not.toHaveBeenCalled();
  expect(api.chooseTeamAgentFolder).not.toHaveBeenCalled();
  expect(api.publishTeamAgentBase).not.toHaveBeenCalled();
});

it.each(['owner', 'author'])('chooses a correction only in a separate copy after explicit confirmation (%s)', async role => {
  const staged = role === 'owner', next = 'e'.repeat(40), copy = 'C:\\synthetic\\corrected';
  const me = staged ? owner : { ...developer, canStartAgent: true };
  const base: TeamAgentSetup = { ...ready, kind: 'commit', revision: 3, commit: next, corrected: true, canManage: staged,
    ready: !staged, ...(staged && { correctionReady: true as const }) };
  const { api, click, render, button, host } = setup(base, me);
  const { tick, changed } = copyConfirmation();
  const onCheckoutChange = vi.fn();
  api.useLocalReviewBase.mockResolvedValue({ ...base, ready: true, localCommit: next, checkoutPath: copy });
  await render(<TeamAgentSetupPanel {...scope} owner={staged} memberId={me.id} onCheckoutChange={onCheckoutChange} />);
  const status = host.querySelector('[role=status]')?.textContent;
  if (staged) {
    expect(status).toContain('Die Korrektur ist für eine getrennte Kopie bereit.');
    expect(status).not.toContain('für neue Agentenläufe verfügbar');
  } else {
    expect(status).toContain('Teamstand 3 ist für neue Agentenläufe verfügbar.');
    expect(status).toContain('In „project“ bleiben deine bisherigen Dateien und Änderungen erhalten.');
    expect(status).toContain('Zum Wechsel wähle „Getrennte Kopie wählen …“.');
    expect(status).not.toContain('Teamstand 2');
    expect(api.useLocalReviewBase).not.toHaveBeenCalled();
  }
  expect(onCheckoutChange).toHaveBeenLastCalledWith(staged ? null : checkoutPath);
  expect(button('Neuen Stand verwenden …')).toBeUndefined();
  await click('Getrennte Kopie wählen …');
  expect(host.textContent).toContain('Dein bisheriger Ordner und deine Änderungen bleiben erhalten.');
  if (!staged) expect(host.querySelector('[role=status]')?.textContent).toContain('Teamstand 3');
  await tick();
  await click('Zurück');
  expect(api.useLocalReviewBase).not.toHaveBeenCalled();
  button('Getrennte Kopie wählen …')!.focus();
  await click('Getrennte Kopie wählen …');
  const confirm = button('Arbeitskopie verwenden')!;
  expect(confirm.disabled).toBe(true);
  await click('Arbeitskopie verwenden');
  await tick(399);
  expect(confirm.disabled).toBe(true);
  await tick(1);
  expect(confirm.disabled).toBe(false);
  expect(document.activeElement).toBe(confirm);
  const heldEnter = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter', repeat: true });
  await act(async () => {
    if (confirm.dispatchEvent(heldEnter)) confirm.click();
    confirm.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }));
  });
  expect(heldEnter.defaultPrevented).toBe(true);
  expect(api.useLocalReviewBase).not.toHaveBeenCalled();
  expect(changed).not.toHaveBeenCalled();
  await click('Arbeitskopie verwenden');
  expect(changed).toHaveBeenCalledOnce();
  expect(api.teamAgentSetup).toHaveBeenCalledOnce();
  expect(api.useLocalReviewBase).toHaveBeenCalledExactlyOnceWith({ ...scope, memberId: me.id, commit: next,
    expectedRevision: 3, confirmed: true, expectedCheckout: { path: checkoutPath, head: commit } });
  expect(onCheckoutChange).toHaveBeenLastCalledWith(copy);
  expect(button('Getrennte Kopie wählen …')).toBeUndefined();
  expect(host.querySelector('[role=status]')?.textContent).not.toContain('Zum Wechsel wähle');
  expect(api.fetchTeamProjectState).not.toHaveBeenCalled();
  expect(api.publishTeamAgentBase).not.toHaveBeenCalled();
});

it.each([
  ['owner', '„Ergebnisse“ die zugehörige Karte und wähle „Änderungen“ → „Kopie erneut vorbereiten“'],
  ['owner without a folder', 'Wähle den Git-Ordner mit der Korrektur.'],
  ['other member', 'Bitte den Owner um eine Git-Kopie des freigegebenen Stands'],
] as const)('explains how to locate a missing correction without fetching or offering an unbound switch (%s)', async (role, hint) => {
  const isOwner = role !== 'other member';
  const base: TeamAgentSetup = { ...ready, kind: 'commit', revision: 3, commit: 'e'.repeat(40), corrected: true,
    ready: false, canManage: isOwner, ...(role === 'owner without a folder' && { checkoutPath: null, localCommit: null }),
    // A folder is required for Git. A prepared copy is never fetched over.
    ...(role !== 'owner' && { canFetch: true as const }), ...(!isOwner && { correctionReady: true as const }) };
  const me = isOwner ? owner : { ...developer, canStartAgent: true };
  const { api, render, host, button } = setup(base, me);
  const onCheckoutChange = vi.fn();
  await render(<TeamAgentSetupPanel {...scope} owner={isOwner} memberId={me.id} onCheckoutChange={onCheckoutChange} />);
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(host.textContent).toContain(hint);
  expect(host.textContent).not.toMatch(/Clone repository|Neuen Stand automatisch holen|Auf diesem Gerät steht die Umstellung noch aus/);
  expect(button('Ordner wählen')).toBeDefined();
  for (const label of ['Getrennte Kopie wählen …', 'Neuen Stand verwenden …', 'Neuen Stand holen', 'Arbeitskopie verwenden'])
    expect(button(label)).toBeUndefined();
  expect(onCheckoutChange).toHaveBeenLastCalledWith(null);
  expect(api.fetchTeamProjectState).not.toHaveBeenCalled();
  expect(api.useLocalReviewBase).not.toHaveBeenCalled();
  expect(api.chooseTeamAgentFolder).not.toHaveBeenCalled();
  expect(api.publishTeamAgentBase).not.toHaveBeenCalled();
});

const recoveryCommit = 'e'.repeat(40);
const correctionSource = { transferId: 'sent', cardId: 'card', runId: 'run', baseCommit: commit };
const missingCopy: TeamAgentSetup = { ...ready, kind: 'commit', revision: 3, corrected: true, commit: recoveryCommit,
  correctionSource, ready: false };
const inspected = { step: 'review', baseCommit: commit, commit: recoveryCommit, revision: 3, sourceName: 'project',
  choiceId: 'local-choice', files: ['src/file.ts', 'index.html'], fileCount: 2 };
const recoveryScope = { ...scope, expectedMemberId: owner.id, transferId: 'sent', expectedRevision: 3, commit: recoveryCommit };

const offeredCopy: TeamAgentSetup = { ...missingCopy, ready: true, localCommit: recoveryCommit,
  correctionSource: { ...correctionSource, canOffer: true } };
const recipientCopy: TeamAgentSetup = { ...missingCopy, canManage: false, correctionSource: undefined,
  incomingCorrection: { ...correctionSource, grantId: 'grant' } };
const copyRecipient = { name: 'Kim', memberId: 'member-00000001', token: 'private-token', grantId: null };

const stopBoth = 'Automatischen Abruf für Git und Team-Pakete ausschalten';
const stoppedHere = 'Der automatische Abruf für Git und Team-Pakete ist für dieses Projekt auf diesem Gerät ausgeschaltet.';

it.each(['members', 'card'] as const)('hides the offline stop without a saved choice in %s', async area => {
  const { api, render, button, host } = setup();
  const stop = vi.fn();
  Object.assign(api, { stopTeamStateFollow: stop });
  api.canStopTeamStateFollow.mockResolvedValue(false);
  api.teamWorkspace.mockRejectedValue(Error('Coordinator is unavailable.'));
  api.teamAgentSetup.mockRejectedValue(Error('Coordinator is unavailable.'));
  await render(area === 'members' ? <TeamWorkspaceView {...scope} expectedMemberId={owner.id} />
    : <TeamAgentSetupPanel {...scope} memberId={owner.id} compact owner />);
  expect(api.canStopTeamStateFollow).toHaveBeenCalledExactlyOnceWith({ ...scope, expectedMemberId: owner.id });
  expect(button(stopBoth)).toBeUndefined();
  expect(host.textContent).not.toContain(stoppedHere);
  expect(stop).not.toHaveBeenCalled();
  expect(api.fetchTeamProjectState).not.toHaveBeenCalled();
});

it('ignores a late preference from a previous member and never shows the local read error', async () => {
  const { api, render, button, host } = setup();
  const stop = vi.fn();
  Object.assign(api, { stopTeamStateFollow: stop });
  let finish!: (value: boolean) => void;
  api.canStopTeamStateFollow.mockReturnValueOnce(new Promise<boolean>(resolve => { finish = resolve; }))
    .mockRejectedValueOnce(Error(checkoutPath));
  await render(<StopTeamStateFollow {...scope} expectedMemberId="first" />);
  expect(button(stopBoth)).toBeUndefined();
  await render(<StopTeamStateFollow {...scope} expectedMemberId="second" />);
  await act(async () => { finish(true); });
  expect(api.canStopTeamStateFollow).toHaveBeenCalledTimes(2);
  expect(button(stopBoth)).toBeUndefined();
  expect(host.textContent).not.toContain(checkoutPath);
  expect(stop).not.toHaveBeenCalled();
});

it.each(['teamWorkspace', 'teamBoard', 'teamProjectMembers'] as const)(
  'keeps one local stop in Members after the four-second %s refresh loses contact', async source => {
    const member = { ...developer, workspaceId: scope.workspaceId, canStartAgent: true };
    const { api, click, render, host } = setup(recipientCopy, member);
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    cleanups.push(async () => { vi.useRealTimers(); });
    const stop = vi.fn().mockResolvedValue(undefined);
    Object.assign(api, { stopTeamStateFollow: stop });
    api.recoverTeamCorrection.mockResolvedValue(inspected);
    await render(<TeamWorkspaceView {...scope} expectedMemberId={member.id} />);
    await click('Korrektur prüfen');
    expect(host.textContent).toContain(inspected.files[0]);
    api[source].mockRejectedValue(Error('Coordinator request failed (HTTP 503).'));
    await act(async () => { await vi.advanceTimersByTimeAsync(4_000); });
    expect(host.querySelector('.team-agent-setup')).toBeNull();
    expect(host.textContent).not.toContain(inspected.files[0]);
    expect([...host.querySelectorAll('button')].filter(item => item.textContent === stopBoth)).toHaveLength(1);
    expect(stop).not.toHaveBeenCalled();
    await click(stopBoth);
    expect(stop).toHaveBeenCalledExactlyOnceWith({ ...scope, expectedMemberId: member.id });
    expect(host.textContent).toContain(stoppedHere);
    if (source === 'teamBoard') {
      let fail!: (error: Error) => void;
      api.teamBoard.mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }));
      await act(async () => { await vi.advanceTimersByTimeAsync(4_000); });
      // Nobody refused anything, so the page around it stays.
      expect(host.querySelector('.team-work-area-switch')).not.toBeNull();
      expect(host.textContent).toContain(stoppedHere);
      await act(async () => { fail(Error('Coordinator request failed (HTTP 503).')); });
      expect(host.textContent).toContain(stoppedHere);
      expect(api.canStopTeamStateFollow).toHaveBeenCalledExactlyOnceWith({ ...scope, expectedMemberId: member.id });
    }
    expect(api.fetchTeamProjectState).not.toHaveBeenCalled();
    expect(api.recoverTeamCorrection).toHaveBeenCalledTimes(1);
  });

it.each([401, 403])('honors a roster refusal (%s) even when the board is offline in Members', async code => {
  const { api, render, host, button } = setup(recipientCopy, { ...developer, canStartAgent: true });
  const stop = vi.fn();
  Object.assign(api, { stopTeamStateFollow: stop });
  await render();
  expect(button('Korrektur prüfen')).toBeDefined();
  api.teamBoard.mockRejectedValue(Error('Coordinator is unavailable.'));
  api.teamProjectMembers.mockRejectedValue(Error('Coordinator request failed (HTTP ' + code + ').'));
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(button(stopBoth)).toBeUndefined();
  expect(api.canStopTeamStateFollow).not.toHaveBeenCalled();
  expect(host.querySelector('.team-agent-setup, .team-members-list, .team-work-area-switch')).toBeNull();
  expect(host.textContent).not.toContain(developer.displayName);
  expect(stop).not.toHaveBeenCalled();
});

it('needs a pinned member for a local stop when Members opens without any server response', async () => {
  const { api, render, button, click } = setup();
  const stop = vi.fn().mockResolvedValue(undefined);
  Object.assign(api, { stopTeamStateFollow: stop });
  api.teamWorkspace.mockRejectedValue(Error('Hosted team: Coordinator is unavailable.'));
  await render();
  expect(button(stopBoth)).toBeUndefined();
  await render(<TeamWorkspaceView {...scope} expectedMemberId={developer.id} />);
  await click(stopBoth);
  expect(stop).toHaveBeenCalledExactlyOnceWith({ ...scope, expectedMemberId: developer.id });
  expect(api.teamAgentSetup).not.toHaveBeenCalled();
});

it('requires a new review after cancelling, stopping offline and regaining start rights in Members', async () => {
  const member = { ...developer, workspaceId: scope.workspaceId, canStartAgent: true };
  const { api, click, render, button, host } = setup(recipientCopy, member);
  const { tick, changed } = copyConfirmation();
  const poll = () => act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  const stop = vi.fn().mockResolvedValue(undefined), follow = vi.fn();
  Object.assign(api, { stopTeamStateFollow: stop, setTeamStateFollow: follow });
  const selected = { ...recipientCopy, incomingCorrection: undefined, ready: true, localCommit: recoveryCommit, checkoutPath: '/reviewed' };
  api.recoverTeamCorrection.mockResolvedValueOnce(inspected)
    .mockResolvedValueOnce({ ...inspected, choiceId: 'fresh-choice' })
    .mockResolvedValueOnce({ step: 'active', setup: selected });
  await render(<TeamWorkspaceView {...scope} expectedMemberId={member.id} />);
  await click('Korrektur prüfen');
  await click('Abbrechen');
  api.teamWorkspace.mockRejectedValueOnce(Error('Coordinator request failed (HTTP 503).'));
  await poll();
  await click(stopBoth);

  api.teamProjectMembers.mockResolvedValueOnce([owner, { ...member, canStartAgent: false }]);
  await poll();
  expect(host.querySelector('.team-agent-setup')).toBeNull();
  expect(button(stopBoth)).toBeUndefined();
  api.teamAgentSetup.mockResolvedValue({ ...recipientCopy, canFetch: true,
    incomingCorrection: { ...correctionSource, grantId: 'fresh-grant' },
    follow: { on: false, packets: false, packetTarget: '6'.repeat(64) } });
  await poll();
  expect(api.recoverTeamCorrection).toHaveBeenCalledOnce();
  expect(button('Arbeitskopie verwenden')).toBeUndefined();
  for (const name of ['teamStateFollow', 'teamPacketFollow'])
    expect(host.querySelector<HTMLInputElement>('input[name=' + name + ']')?.checked).toBe(false);
  await click('Korrektur prüfen');
  expect(api.recoverTeamCorrection).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'prepare', grantId: 'fresh-grant' }));
  await tick();
  expect(changed).not.toHaveBeenCalled();
  await click('Arbeitskopie verwenden');
  expect(api.recoverTeamCorrection).toHaveBeenLastCalledWith({ ...recoveryScope, expectedMemberId: member.id,
    action: 'use', grantId: 'fresh-grant', choiceId: 'fresh-choice', confirmed: true });
  expect(changed).toHaveBeenCalledOnce();
  expect(follow).not.toHaveBeenCalled();
  expect(api.fetchTeamProjectState).not.toHaveBeenCalled();
});

it('clears the file review on loss of contact and only stops both local downloads for the displayed member on request', async () => {
  const { api, host, render, click, button } = setup(recipientCopy, { ...developer, canStartAgent: true });
  const stop = vi.fn().mockResolvedValue(undefined);
  Object.assign(api, { stopTeamStateFollow: stop });
  api.recoverTeamCorrection.mockResolvedValue(inspected);
  await render(<TeamAgentSetupPanel {...scope} memberId={developer.id} />);
  await click('Korrektur prüfen');
  expect(host.textContent).toContain(inspected.files[0]);
  api.teamAgentSetup.mockRejectedValue(Error('Hosted team: Coordinator is unavailable.'));
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(host.textContent).toContain('Der Teamserver ist nicht erreichbar.');
  expect(host.innerHTML).not.toContain(inspected.files[0]);
  expect(host.innerHTML).not.toContain(recoveryCommit.slice(0, 12));
  expect(host.innerHTML).not.toContain(checkoutPath);
  expect(button('Arbeitskopie verwenden')).toBeUndefined();
  expect(stop).not.toHaveBeenCalled();
  const reads = api.teamAgentSetup.mock.calls.length;
  await click(stopBoth);
  expect(stop).toHaveBeenCalledExactlyOnceWith({ ...scope, expectedMemberId: developer.id });
  expect(host.textContent).toContain(stoppedHere);
  expect(button(stopBoth)).toBeUndefined();
  expect(api.teamAgentSetup).toHaveBeenCalledTimes(reads);
  expect(api.fetchTeamProjectState).not.toHaveBeenCalled();
  expect(api.recoverTeamCorrection).toHaveBeenCalledTimes(1);
});

it('offers a local stop after an unsuccessful switch without replaying it or leaking a local error', async () => {
  const follow = { on: true, packets: true, packetTarget: '8'.repeat(64) };
  const { api, render, host, button, click } = setup({ ...recipientCopy, canFetch: true, follow }, { ...developer, canStartAgent: true });
  const change = vi.fn().mockRejectedValue(Error('Coordinator request failed (HTTP 503).'));
  const stop = vi.fn().mockRejectedValueOnce(Error(checkoutPath)).mockResolvedValue(undefined);
  Object.assign(api, { setTeamStateFollow: change, stopTeamStateFollow: stop });
  await render(<TeamAgentSetupPanel {...scope} compact memberId={developer.id} />);
  await act(async () => host.querySelector<HTMLInputElement>('input[name=teamPacketFollow]')!.click());
  expect(host.querySelector('input[name=teamStateFollow]')).toBeNull();
  expect(button('Neuen Stand holen')).toBeUndefined();
  expect(stop).not.toHaveBeenCalled();
  await click(stopBoth);
  expect(host.innerHTML).not.toContain(checkoutPath);
  expect(host.textContent).toContain('Das Ausschalten konnte nicht bestätigt werden.');
  await click(stopBoth);
  expect(host.textContent).toContain(stoppedHere);
  expect(change).toHaveBeenCalledTimes(1);
  expect(stop).toHaveBeenCalledTimes(2);
  expect(api.fetchTeamProjectState).not.toHaveBeenCalled();
});

it('drops a delayed local stop across accounts and never offers it without a member or on refusal', async () => {
  const { api, host, render, button, click } = setup();
  let resolve!: () => void;
  const stop = vi.fn().mockReturnValue(new Promise<void>(done => { resolve = done; }));
  Object.assign(api, { stopTeamStateFollow: stop });
  api.teamAgentSetup.mockRejectedValue(Error('Coordinator is unavailable.'));
  await render(<TeamAgentSetupPanel {...scope} />);
  expect(button(stopBoth)).toBeUndefined();
  await render(<StopTeamStateFollow {...scope} expectedMemberId="first" />);
  await click(stopBoth);
  expect(button(stopBoth)?.disabled).toBe(true);
  await render(<StopTeamStateFollow {...scope} expectedMemberId="second" />);
  await act(async () => { resolve(); });
  expect(host.textContent).not.toContain(stoppedHere);
  expect(button(stopBoth)?.disabled).toBe(false);
  expect(stop).toHaveBeenCalledExactlyOnceWith({ ...scope, expectedMemberId: 'first' });
  api.teamAgentSetup.mockRejectedValue(Error('Kein Zugriff.'));
  await render(<TeamAgentSetupPanel {...scope} memberId="second" />);
  expect(button(stopBoth)).toBeUndefined();
});

it('keeps Git following separate from personal pickup and pins an explicit download to the displayed grant and folder', async () => {
  const packetTarget = '7'.repeat(64), mine = { ...scope, expectedMemberId: developer.id };
  const follow = { on: false, packets: false, packetTarget };
  const available: TeamAgentSetup = { ...recipientCopy, canFetch: true, follow };
  const { api, click, render, host, button } = setup(available, { ...developer, canStartAgent: true });
  const change = vi.fn().mockResolvedValue({ ...available, follow: { ...follow, on: true } });
  Object.assign(api, { setTeamStateFollow: change });
  api.fetchTeamProjectState.mockResolvedValueOnce({ ...available, ready: true, incomingCorrection: undefined,
    canFetch: undefined, follow: { ...follow, on: true } });
  await render(<TeamAgentSetupPanel {...scope} memberId={developer.id} />);
  expect(button('Korrektur prüfen')).toBeDefined();
  expect(host.textContent).toContain('Die Dateien in deinem Ordner bleiben unverändert.');
  await act(async () => host.querySelector<HTMLInputElement>('input[name=teamStateFollow]')!.click());
  expect(change).toHaveBeenCalledExactlyOnceWith({ ...mine, on: true });
  expect(host.querySelector<HTMLInputElement>('input[name=teamPacketFollow]')!.checked).toBe(false);
  expect(api.fetchTeamProjectState).not.toHaveBeenCalled();
  await click('Neuen Stand holen');
  expect(api.fetchTeamProjectState).toHaveBeenCalledExactlyOnceWith({ ...mine, packetTarget, grantId: 'grant' });
  expect(button('Getrennte Kopie wählen …')).toBeDefined();
  expect(api.recoverTeamCorrection).not.toHaveBeenCalled();
  expect(api.useLocalReviewBase).not.toHaveBeenCalled();
});

it.each([false, true])('uses one-time Git without packet fields, a folder switch or automatic following (compact %s)', async compact => {
  const follow = { on: false, packets: false, packetTarget: '8'.repeat(64) };
  const old: TeamAgentSetup = { ...recipientCopy, localCommit: '1'.repeat(40), canFetch: true, follow };
  const { api, click, render, button, host } = setup(old, { ...developer, canStartAgent: true });
  const change = vi.fn();
  Object.assign(api, { setTeamStateFollow: change });
  api.fetchTeamProjectState.mockResolvedValueOnce({ ...old, ready: true, incomingCorrection: undefined, canFetch: undefined });
  await render(<TeamAgentSetupPanel {...scope} compact={compact} memberId={developer.id} />);
  expect(host.textContent).toContain('„Neuen Stand holen“ lädt dein freigegebenes Paket');
  await click('Einmal über Git holen');
  expect(api.fetchTeamProjectState).toHaveBeenCalledExactlyOnceWith({ ...scope, expectedMemberId: developer.id });
  expect(change).not.toHaveBeenCalled();
  expect(api.useLocalReviewBase).not.toHaveBeenCalled();
  expect(api.recoverTeamCorrection).not.toHaveBeenCalled();
  expect(button('Einmal über Git holen')).toBeUndefined();
  expect(button('Getrennte Kopie wählen …')).toBeDefined();
});

it('offers a separate package click if one-time Git did not deliver the correction', async () => {
  const packetTarget = '9'.repeat(64), mine = { ...scope, expectedMemberId: developer.id };
  const old: TeamAgentSetup = { ...recipientCopy, localCommit: '1'.repeat(40), canFetch: true,
    follow: { on: false, packets: false, packetTarget } };
  const { api, click, render, host } = setup(old, { ...developer, canStartAgent: true });
  api.fetchTeamProjectState
    .mockRejectedValueOnce(Error("Error invoking remote method 'fetchTeamProjectState': Error: " + teamGitVersionMissing))
    .mockResolvedValueOnce({ ...old, ready: true, incomingCorrection: undefined, canFetch: undefined });
  await render(<TeamAgentSetupPanel {...scope} memberId={developer.id} />);
  await click('Einmal über Git holen');
  expect(api.fetchTeamProjectState).toHaveBeenCalledExactlyOnceWith(mine);
  expect(api.teamAgentSetup).toHaveBeenCalledTimes(2);
  expect(host.textContent).toContain('Versuche das freigegebene Paket über „Neuen Stand holen“');
  await click('Neuen Stand holen');
  expect(api.fetchTeamProjectState.mock.calls).toEqual([[mine], [{ ...mine, grantId: 'grant', packetTarget }]]);
  expect(api.useLocalReviewBase).not.toHaveBeenCalled();
  expect(api.recoverTeamCorrection).not.toHaveBeenCalled();
});

it('discards the package suggestion if the grant was revoked during one-time Git', async () => {
  const old: TeamAgentSetup = { ...recipientCopy, canFetch: true,
    follow: { on: false, packets: false, packetTarget: '8'.repeat(64) } };
  const { api, click, render, button, host } = setup(old, { ...developer, canStartAgent: true });
  await render(<TeamAgentSetupPanel {...scope} memberId={developer.id} />);
  api.fetchTeamProjectState.mockRejectedValueOnce(Error(teamGitVersionMissing));
  api.teamAgentSetup.mockResolvedValue({ ...old, incomingCorrection: undefined });
  await click('Einmal über Git holen');
  expect(api.fetchTeamProjectState).toHaveBeenCalledExactlyOnceWith({ ...scope, expectedMemberId: developer.id });
  expect(button('Einmal über Git holen')).toBeUndefined();
  expect(button('Korrektur prüfen')).toBeUndefined();
  expect(host.textContent).not.toContain('Versuche das freigegebene Paket');
  expect(host.textContent).toContain('Bitte den Owner, deine Rechte und die Freigabe dieser Fassung zu prüfen.');
});

it('can opt out of personal packets after the approved version is ready, even without a Git remote', async () => {
  const packetTarget = '8'.repeat(64), mine = { ...scope, expectedMemberId: developer.id };
  const follow = { on: false, packets: false, packetTarget };
  const { api, render, host, button } = setup({ ...recipientCopy, follow }, { ...developer, canStartAgent: true });
  const received = { ...recipientCopy, ready: true, incomingCorrection: undefined };
  const change = vi.fn().mockResolvedValueOnce({ ...received, follow: { ...follow, packets: true } })
    .mockResolvedValueOnce({ ...received, follow });
  Object.assign(api, { setTeamStateFollow: change });
  const box = () => host.querySelector<HTMLInputElement>('input[name=teamPacketFollow]');
  await render(<TeamAgentSetupPanel {...scope} memberId={developer.id} />);
  expect(button('Einmal über Git holen')).toBeUndefined();
  expect(button('Neuen Stand holen')).toBeDefined();
  expect(button('Korrektur prüfen')).toBeDefined();
  expect(host.querySelector('input[name=teamStateFollow]')).toBeNull();
  expect(box()!.checked).toBe(false);
  expect(host.textContent).toContain('Ein Widerruf entfernt bereits geladene Kopien nicht.');
  await act(async () => box()!.click());
  expect(change).toHaveBeenCalledExactlyOnceWith({ ...mine, on: false, packets: true, packetTarget });
  expect(box()!.checked).toBe(true);
  await act(async () => box()!.click());
  expect(change).toHaveBeenLastCalledWith({ ...mine, on: false, packets: false });
  expect(box()).toBeNull();
  expect(api.recoverTeamCorrection).not.toHaveBeenCalled();
  expect(api.useLocalReviewBase).not.toHaveBeenCalled();
});

it.each([reviewBaseMessages.denied, reviewBaseMessages.changed, reviewBaseMessages.unconfirmed])(
  'hides a stale personal offer after automatic pickup fails and only opens a freshly checked grant (%s)', async problem => {
    const follow = { on: true, packets: true, packetTarget: '6'.repeat(64) };
    const previous = { ...recipientCopy, canFetch: true as const, follow: { ...follow, problem } };
    const { api, click, render, host, button } = setup(previous, { ...developer, canStartAgent: true });
    await render(<TeamAgentSetupPanel {...scope} memberId={developer.id} />);
    expect(host.textContent).toContain(problem === reviewBaseMessages.denied
      ? 'Bitte den Owner, deine Rechte und die Freigabe dieser Fassung zu prüfen.'
      : problem === reviewBaseMessages.unconfirmed ? 'Der Abruf ist noch nicht bestätigt. Dein Arbeitsordner bleibt unverändert. Prüfe den Teamstand erneut.' : reviewBaseMessages.changed);
    expect(host.textContent).not.toContain('Der Owner hat Teamstand');
    expect(button('Korrektur prüfen')).toBeUndefined();
    expect(button('Neuen Stand holen')).toBeUndefined();
    for (const name of ['teamStateFollow', 'teamPacketFollow']) {
      const toggle = host.querySelector<HTMLInputElement>('input[name=' + name + ']')!;
      expect(toggle.checked).toBe(true);
      expect(toggle.disabled).toBe(false);
    }
    api.teamAgentSetup.mockResolvedValueOnce({ ...previous, follow, incomingCorrection: undefined });
    await click('Erneut prüfen');
    expect(api.teamAgentSetup).toHaveBeenLastCalledWith({ ...scope, expectedMemberId: developer.id });
    expect(host.textContent).toContain('Bitte den Owner, deine Rechte und die Freigabe dieser Fassung zu prüfen.');
    expect(button('Korrektur prüfen')).toBeUndefined();
    api.teamAgentSetup.mockResolvedValue({ ...previous, follow,
      incomingCorrection: { ...correctionSource, grantId: 'renewed' } });
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(api.recoverTeamCorrection).not.toHaveBeenCalled();
    api.recoverTeamCorrection.mockResolvedValueOnce(null);
    await click('Korrektur prüfen');
    expect(api.recoverTeamCorrection).toHaveBeenCalledExactlyOnceWith({
      ...recoveryScope, expectedMemberId: developer.id, action: 'prepare', pickPrevious: false, grantId: 'renewed',
    });
    expect(api.fetchTeamProjectState).not.toHaveBeenCalled();
    expect(api.useLocalReviewBase).not.toHaveBeenCalled();
  });

it('keeps the previous folder available when automatic pickup cannot find its base', async () => {
  const follow = { on: false, packets: true, packetTarget: '6'.repeat(64), problem: reviewBaseMessages.missing };
  const { api, render, host, button } = setup({ ...recipientCopy, localCommit: '0'.repeat(40), follow },
    { ...developer, canStartAgent: true });
  await render(<TeamAgentSetupPanel {...scope} memberId={developer.id} />);
  expect(host.textContent).toContain('Teamstand 2 ist in diesem Ordner gerade nicht verfügbar.');
  expect(button('Bisherige Kopie wählen')).toBeDefined();
  expect(api.recoverTeamCorrection).not.toHaveBeenCalled();
});

it('only shares the approved copy with a named recipient and requires separate confirmation to revoke', async () => {
  const { api, click, render, button, host } = setup(offeredCopy);
  const { changed, tick } = copyConfirmation();
  const other = { ...copyRecipient, memberId: 'member-00000002', token: 'other-token' };
  const shared = { ...other, grantId: 'private-grant', token: 'new-token' };
  api.manageOwnerCopy.mockResolvedValueOnce({ members: [copyRecipient, other] })
    .mockResolvedValueOnce({ members: [copyRecipient, shared] })
    .mockResolvedValueOnce({ members: [copyRecipient, other] });
  await render(<TeamAgentSetupPanel {...scope} owner memberId={owner.id} />);
  expect(api.manageOwnerCopy).not.toHaveBeenCalled();
  await click('Kopie teilen …');
  expect(api.manageOwnerCopy).toHaveBeenCalledExactlyOnceWith({ ...recoveryScope, action: 'list' });
  const second = () => host.querySelectorAll<HTMLButtonElement>('.team-copy-recipients li button')[1]!;
  expect(host.textContent).toContain('Kim · 00000001');
  expect(host.textContent).toContain('Kim · 00000002');
  await act(async () => second().click());
  expect(host.textContent).toContain('Diese Fassung für Kim · 00000002 freigeben?');
  expect(host.textContent).toContain('Verliert das Mitglied sein Startrecht');
  expect(host.textContent).toContain('Name, E-Mail und Nachricht');
  expect(button('Diese Fassung freigeben')?.disabled).toBe(true);
  await click('Abbrechen');
  expect(document.activeElement).toBe(second());
  expect(api.manageOwnerCopy).toHaveBeenCalledOnce();
  await act(async () => second().click());
  await tick();
  const confirm = button('Diese Fassung freigeben')!;
  expect(document.activeElement).toBe(confirm);
  await act(async () => { confirm.click(); confirm.click(); });
  expect(api.manageOwnerCopy).toHaveBeenCalledTimes(2);
  expect(api.manageOwnerCopy).toHaveBeenLastCalledWith({ ...recoveryScope, action: 'allow',
    memberId: other.memberId, token: other.token, confirmed: true });
  expect(host.textContent).not.toMatch(/private-grant|private-token|other-token|new-token/);
  await click('Widerrufen …');
  expect(host.textContent).toContain('Zugriff für Kim · 00000002 widerrufen?');
  expect(host.textContent).toContain('Bereits heruntergeladene Kopien bleiben erhalten.');
  expect(button('Zugriff widerrufen')?.disabled).toBe(true);
  await tick();
  await click('Zugriff widerrufen');
  expect(api.manageOwnerCopy).toHaveBeenCalledTimes(3);
  expect(api.manageOwnerCopy).toHaveBeenLastCalledWith({ ...recoveryScope, action: 'revoke',
    memberId: other.memberId, token: shared.token, confirmed: true });
  expect(button('Widerrufen …')).toBeUndefined();
  expect(api.recoverTeamCorrection).not.toHaveBeenCalled();
  expect(api.publishTeamAgentBase).not.toHaveBeenCalled();
  expect(changed).not.toHaveBeenCalled();
});

it('rereads the named grant list after a lost write response without repeating the write or disclosing the error', async () => {
  const { api, click, render, button, host } = setup(offeredCopy);
  const { tick } = copyConfirmation();
  api.manageOwnerCopy.mockResolvedValueOnce({ members: [copyRecipient] })
    .mockRejectedValueOnce(Error('/private/member.dat'))
    .mockResolvedValueOnce({ members: [{ ...copyRecipient, grantId: 'ack' }] });
  await render(<TeamAgentSetupPanel {...scope} owner memberId={owner.id} />);
  await click('Kopie teilen …');
  await click('Freigeben …');
  await tick();
  await click('Diese Fassung freigeben');
  expect(host.querySelector('[role=alert]')?.textContent).toContain('Die Änderung ist nicht bestätigt.');
  expect(host.textContent).not.toContain('member.dat');
  expect(button('Diese Fassung freigeben')).toBeUndefined();
  await click('Erneut prüfen');
  expect(api.manageOwnerCopy.mock.calls.map(([input]) => input.action)).toEqual(['list', 'allow', 'list']);
  expect(button('Widerrufen …')).toBeDefined();
});

it.each([
  { checkoutPath: null, localCommit: null, ready: false },
  { checkoutPath: '/local/other', localCommit: commit, ready: true },
])('allows only revocation after leaving the approved checkout ($checkoutPath)', async folder => {
  const { api, click, render, button, host } = setup(offeredCopy);
  const { tick } = copyConfirmation();
  const existing = { ...copyRecipient, grantId: 'live', token: 'current' };
  const unapproved = { name: 'Lou', memberId: 'new', token: 'other', grantId: null };
  api.manageOwnerCopy.mockResolvedValue({ members: [existing, unapproved] });
  await render(<TeamAgentSetupPanel {...scope} owner memberId={owner.id} />);
  await click('Kopie teilen …');
  await click('Freigeben …');
  await tick();
  expect(button('Diese Fassung freigeben')?.disabled).toBe(false);
  api.teamAgentSetup.mockResolvedValue({ ...offeredCopy, ...folder });
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(button('Diese Fassung freigeben')).toBeUndefined();
  expect(button('Kopie teilen …')).toBeUndefined();
  await click('Freigaben prüfen …');
  expect(host.textContent).toContain('Du kannst Freigaben widerrufen.');
  expect(host.textContent).not.toContain('Lou');
  expect(button('Freigeben …')).toBeUndefined();
  await click('Widerrufen …');
  expect(button('Zugriff widerrufen')?.disabled).toBe(true);
  await tick();
  api.manageOwnerCopy.mockResolvedValueOnce({ members: [copyRecipient, unapproved] });
  await click('Zugriff widerrufen');
  expect(api.manageOwnerCopy.mock.calls).toEqual([
    [{ ...recoveryScope, action: 'list' }], [{ ...recoveryScope, action: 'list' }],
    [{ ...recoveryScope, action: 'revoke', memberId: existing.memberId, token: existing.token, confirmed: true }],
  ]);
  expect(host.textContent).toContain('Für diese Fassung gibt es keine aktiven Freigaben.');
  expect(button('Freigeben …')).toBeUndefined();
  expect(api.recoverTeamCorrection).not.toHaveBeenCalled();
  expect(api.chooseTeamAgentFolder).not.toHaveBeenCalled();
  expect(api.useLocalReviewBase).not.toHaveBeenCalled();
});

it('drops an open offer when its approval or matching local copy is missing', async () => {
  const { api, click, render, button } = setup(offeredCopy);
  api.manageOwnerCopy.mockResolvedValue({ members: [copyRecipient] });
  await render(<TeamAgentSetupPanel {...scope} owner memberId={owner.id} />);
  await click('Kopie teilen …');
  await click('Freigeben …');
  for (const setup of [{ ...offeredCopy, correctionSource }, { ...offeredCopy, localCommit: commit },
    { ...offeredCopy, repositoryName: 'game' }, { ...offeredCopy, canManage: false }]) {
    api.teamAgentSetup.mockResolvedValue(setup);
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(button('Diese Fassung freigeben')).toBeUndefined();
    expect(button('Kopie teilen …')).toBeUndefined();
  }
  expect(api.manageOwnerCopy).toHaveBeenCalledOnce();
});

it('refreshes an open copy choice without changing folders or silently substituting a later revision', async () => {
  const staged = { ...missingCopy, correctionReady: true as const };
  const { api, click, render, button, host } = setup(staged);
  const { tick } = copyConfirmation();
  await render(<TeamAgentSetupPanel {...scope} owner memberId={owner.id} />);
  await click('Getrennte Kopie wählen …');
  await tick();
  const confirm = button('Arbeitskopie verwenden')!;
  expect(confirm.disabled).toBe(false);
  let resolve!: (setup: TeamAgentSetup) => void;
  api.teamAgentSetup.mockReturnValueOnce(new Promise<TeamAgentSetup>(finish => { resolve = finish; }));
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(confirm.disabled).toBe(true);
  await click('Arbeitskopie verwenden');
  button('Zurück')!.focus();
  await act(async () => resolve({ ...staged }));
  expect(button('Arbeitskopie verwenden')).toBe(confirm);
  expect(confirm.disabled).toBe(false);
  expect(document.activeElement).toBe(button('Zurück'));
  const current = { ...staged, revision: 4, commit: 'f'.repeat(40), correctionSource: { ...correctionSource, transferId: 'later' } };
  api.teamAgentSetup.mockResolvedValue(current);
  await act(async () => { window.dispatchEvent(new Event('branchloom:team-base-changed')); });
  expect(button('Arbeitskopie verwenden')).toBeUndefined();
  expect(host.textContent).toContain('Deine Auswahl gilt nicht mehr.');
  expect(api.useLocalReviewBase).not.toHaveBeenCalled();
  expect(api.fetchTeamProjectState).not.toHaveBeenCalled();
  api.useLocalReviewBase.mockResolvedValue({ ...current, ready: true, checkoutPath: '/corrected', localCommit: current.commit });
  await click('Getrennte Kopie wählen …');
  expect(host.textContent).not.toContain('Deine Auswahl gilt nicht mehr.');
  expect(button('Arbeitskopie verwenden')?.disabled).toBe(true);
  await tick();
  await click('Arbeitskopie verwenden');
  expect(api.useLocalReviewBase).toHaveBeenCalledExactlyOnceWith({ ...scope, memberId: owner.id, commit: current.commit,
    expectedRevision: 4, confirmed: true, expectedCheckout: { path: checkoutPath, head: commit } });
});

it.each([
  ['Team account changed before the request was sent.', 'Prüfe dein Konto oben rechts.'],
  [reviewBaseMessages.denied, 'Dir fehlt die Freigabe für diese Korrektur.'],
])('offers the team and only rereads the copy after a refused switch: %s', async (reason, label) => {
  const staged = { ...missingCopy, canManage: false, ready: true };
  const { api, click, render, button, host } = setup(staged, developer);
  const { tick } = copyConfirmation();
  const onOpenTeam = vi.fn();
  api.useLocalReviewBase.mockRejectedValueOnce(new Error(reason));
  await render(<TeamAgentSetupPanel {...scope} memberId={developer.id} compact onOpenTeam={onOpenTeam} />);
  await click('Getrennte Kopie wählen …');
  await tick();
  await click('Arbeitskopie verwenden');
  expect(host.querySelector('[role=alert]')?.textContent).toContain(label);
  expect(button('Arbeitskopie verwenden')).toBeUndefined();
  expect(onOpenTeam).not.toHaveBeenCalled();
  await click('Team öffnen');
  expect(onOpenTeam).toHaveBeenCalledOnce();
  await click('Erneut prüfen');
  expect(button('Getrennte Kopie wählen …')).toBeDefined();
  expect(api.useLocalReviewBase).toHaveBeenCalledOnce();
  expect(api.fetchTeamProjectState).not.toHaveBeenCalled();
  expect(api.teamAgentSetup).toHaveBeenLastCalledWith({ ...scope, expectedMemberId: developer.id });
});

it('requires a separate review and explicit choice under the same named grant before switching folders', async () => {
  const { api, click, render, button, host } = setup(recipientCopy, { ...developer, canStartAgent: true });
  const { tick, changed } = copyConfirmation();
  const onCheckoutChange = vi.fn(), copy = 'C:\\synthetic\\reviewed';
  const target = { ...recoveryScope, expectedMemberId: developer.id, grantId: 'grant' };
  const selected: TeamAgentSetup = { ...recipientCopy, incomingCorrection: undefined,
    ready: true, checkoutPath: copy, localCommit: recoveryCommit };
  api.recoverTeamCorrection.mockResolvedValueOnce(inspected).mockResolvedValueOnce({ step: 'active', setup: selected });
  await render(<TeamAgentSetupPanel {...scope} memberId={developer.id} onCheckoutChange={onCheckoutChange} />);
  expect(host.textContent).toContain('Der Owner hat Teamstand 3 für dich freigegeben.');
  expect(button('Kopie teilen …')).toBeUndefined();
  expect(api.recoverTeamCorrection).not.toHaveBeenCalled();
  await click('Korrektur prüfen');
  expect(api.recoverTeamCorrection).toHaveBeenCalledExactlyOnceWith({ ...target, action: 'prepare', pickPrevious: false });
  expect(host.textContent).toContain('src/file.ts');
  expect(host.textContent).not.toContain(checkoutPath);
  expect(button('Arbeitskopie verwenden')?.disabled).toBe(true);
  expect(onCheckoutChange).toHaveBeenLastCalledWith(null);
  await tick();
  await click('Arbeitskopie verwenden');
  expect(api.recoverTeamCorrection).toHaveBeenLastCalledWith({ ...target, action: 'use', choiceId: inspected.choiceId, confirmed: true });
  expect(changed).toHaveBeenCalledOnce();
  expect(onCheckoutChange).toHaveBeenLastCalledWith(copy);
  expect(button('Korrektur prüfen')).toBeUndefined();
  expect(api.fetchTeamProjectState).not.toHaveBeenCalled();
  expect(api.useLocalReviewBase).not.toHaveBeenCalled();
  expect(api.manageOwnerCopy).not.toHaveBeenCalled();
});

it('drops the file choice after a grant changes and refuses a revoked confirmation on the new grant', async () => {
  const { api, render, click, button, host } = setup(recipientCopy, { ...developer, canStartAgent: true });
  const { tick, changed } = copyConfirmation();
  const onCheckoutChange = vi.fn();
  api.recoverTeamCorrection.mockResolvedValueOnce(inspected)
    .mockResolvedValueOnce({ ...inspected, choiceId: 'rechecked' }).mockRejectedValueOnce(Error(reviewBaseMessages.denied));
  await render(<TeamAgentSetupPanel {...scope} memberId={developer.id} onCheckoutChange={onCheckoutChange} />);
  await click('Korrektur prüfen');
  await tick();
  expect(button('Arbeitskopie verwenden')?.disabled).toBe(false);
  api.teamAgentSetup.mockResolvedValue({ ...recipientCopy, incomingCorrection: { ...correctionSource, grantId: 'new-grant' } });
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(button('Arbeitskopie verwenden')).toBeUndefined();
  expect(host.textContent).not.toContain('src/file.ts');
  expect(api.recoverTeamCorrection).toHaveBeenCalledOnce();
  await click('Korrektur prüfen');
  expect(api.recoverTeamCorrection).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'prepare', grantId: 'new-grant' }));
  await tick();
  await click('Arbeitskopie verwenden');
  expect(api.recoverTeamCorrection).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'use', grantId: 'new-grant', choiceId: 'rechecked' }));
  expect(host.querySelector('[role=alert]')?.textContent).toContain('Dir fehlt die Freigabe für diese Korrektur.');
  expect(host.textContent).toContain('Bitte den Owner, die Freigabe zu prüfen.');
  expect(button('Arbeitskopie verwenden')).toBeUndefined();
  expect(changed).not.toHaveBeenCalled();
  expect(onCheckoutChange).toHaveBeenLastCalledWith(null);
  api.teamAgentSetup.mockResolvedValue({ ...recipientCopy, incomingCorrection: undefined, canFetch: true });
  await click('Erneut prüfen');
  expect(button('Korrektur prüfen')).toBeUndefined();
  expect(host.textContent).toContain('Bitte den Owner, deine Rechte und die Freigabe dieser Fassung zu prüfen.');
  expect(host.textContent).not.toContain('Bitte den Owner um eine Git-Kopie');
  // Revoking the copy grant does not remove independent access to this folder's own Git remote.
  expect(api.fetchTeamProjectState).not.toHaveBeenCalled();
  api.fetchTeamProjectState.mockResolvedValueOnce({ ...recipientCopy, incomingCorrection: undefined, ready: true });
  await click('Neuen Stand holen');
  expect(api.fetchTeamProjectState).toHaveBeenCalledExactlyOnceWith({ ...scope, expectedMemberId: developer.id });
  expect(api.recoverTeamCorrection).toHaveBeenCalledTimes(3);
});

it('lets a recipient supply a separate previous copy after a missing Git object, and only activates the new version', async () => {
  const follow = { on: false, packets: false, packetTarget: '9'.repeat(64) };
  const old: TeamAgentSetup = { ...recipientCopy, localCommit: '1'.repeat(40), canFetch: true, follow };
  const { api, click, render, host, button } = setup(old, { ...developer, canStartAgent: true });
  const { tick, changed } = copyConfirmation();
  const onOpenTeam = vi.fn(), onCheckoutChange = vi.fn(), latest = 'C:\\synthetic\\latest';
  api.fetchTeamProjectState.mockRejectedValue(Error(reviewBaseMessages.missing));
  api.recoverTeamCorrection.mockResolvedValueOnce({ ...inspected, sourceName: 'previous' })
    .mockResolvedValueOnce({ step: 'active', setup: { ...recipientCopy, incomingCorrection: undefined,
      ready: true, checkoutPath: latest, localCommit: recoveryCommit } });
  await render(<TeamAgentSetupPanel {...scope} compact memberId={developer.id} onOpenTeam={onOpenTeam} />);
  expect(host.textContent).toContain('Team → Mitglieder');
  expect(host.textContent).toContain('Bisherige Kopie wählen');
  await click('Neuen Stand holen');
  expect(host.textContent).toContain('Teamstand 2 ist in diesem Ordner gerade nicht verfügbar.');
  await click('Team öffnen');
  expect(onOpenTeam).toHaveBeenCalledOnce();
  await render(<TeamAgentSetupPanel {...scope} memberId={developer.id} onCheckoutChange={onCheckoutChange} />);
  expect(button('Bisherige Kopie wählen')).toBeDefined();
  await click('Neuen Stand holen');
  expect(host.querySelector('[role=alert]')?.textContent).toContain('Teamstand 2');
  expect(host.textContent).toContain('Du musst sie in Branchloom nicht aktivieren.');
  expect(document.activeElement).toBe(button('Bisherige Kopie wählen'));
  expect(api.recoverTeamCorrection).not.toHaveBeenCalled();
  await click('Bisherige Kopie wählen');
  const target = { ...recoveryScope, expectedMemberId: developer.id, grantId: 'grant' };
  expect(api.recoverTeamCorrection).toHaveBeenCalledExactlyOnceWith({ ...target, action: 'prepare', pickPrevious: true });
  expect(host.textContent).toContain('previous');
  expect(button('Arbeitskopie verwenden')?.disabled).toBe(true);
  expect(changed).not.toHaveBeenCalled();
  await tick();
  await click('Arbeitskopie verwenden');
  expect(api.recoverTeamCorrection).toHaveBeenLastCalledWith({ ...target, action: 'use', choiceId: inspected.choiceId, confirmed: true });
  expect(changed).toHaveBeenCalledOnce();
  expect(onCheckoutChange).toHaveBeenLastCalledWith(latest);
  expect(api.fetchTeamProjectState).toHaveBeenCalledTimes(2);
  expect(api.chooseTeamAgentFolder).not.toHaveBeenCalled();
  expect(api.useLocalReviewBase).not.toHaveBeenCalled();
});

it('does not offer the previous source if the named grant was revoked during retrieval', async () => {
  const follow = { on: false, packets: false, packetTarget: '7'.repeat(64) };
  const old: TeamAgentSetup = { ...recipientCopy, localCommit: '1'.repeat(40), canFetch: true, follow };
  const { api, click, render, host, button } = setup(old, { ...developer, canStartAgent: true });
  await render(<TeamAgentSetupPanel {...scope} memberId={developer.id} />);
  api.fetchTeamProjectState.mockRejectedValueOnce(Error(reviewBaseMessages.missing));
  api.teamAgentSetup.mockResolvedValue({ ...old, canFetch: undefined, incomingCorrection: undefined });
  await click('Neuen Stand holen');
  expect(api.fetchTeamProjectState).toHaveBeenLastCalledWith({ ...scope, expectedMemberId: developer.id, grantId: 'grant', packetTarget: follow.packetTarget });
  expect(api.teamAgentSetup).toHaveBeenLastCalledWith({ ...scope, expectedMemberId: developer.id });
  expect(host.textContent).toContain('Bitte den Owner, deine Rechte und die Freigabe dieser Fassung zu prüfen.');
  expect(button('Bisherige Kopie wählen')).toBeUndefined();
  expect(button('Arbeitskopie verwenden')).toBeUndefined();
  expect(api.recoverTeamCorrection).not.toHaveBeenCalled();
});

it('guides a named recipient from the card to the prior source and allows cancelling without binding a folder', async () => {
  const { api, render, click, button, host } = setup({ ...recipientCopy, checkoutPath: null, localCommit: null }, { ...developer, canStartAgent: true });
  const onOpenTeam = vi.fn();
  api.recoverTeamCorrection.mockResolvedValueOnce(inspected);
  await render(<TeamAgentSetupPanel {...scope} compact memberId={developer.id} onOpenTeam={onOpenTeam} />);
  expect(host.textContent).toContain('Team → Mitglieder');
  expect(button('Bisherige Kopie wählen')).toBeUndefined();
  await click('Team öffnen');
  expect(onOpenTeam).toHaveBeenCalledOnce();
  await render(<TeamAgentSetupPanel {...scope} memberId={developer.id} />);
  expect(api.recoverTeamCorrection).not.toHaveBeenCalled();
  expect(host.textContent).toContain('Teamstand 2');
  await click('Bisherige Kopie wählen');
  expect(api.recoverTeamCorrection).toHaveBeenCalledExactlyOnceWith({ ...recoveryScope, expectedMemberId: developer.id,
    grantId: 'grant', action: 'prepare', pickPrevious: true });
  await click('Abbrechen');
  expect(host.textContent).not.toContain('src/file.ts');
  expect(button('Bisherige Kopie wählen')).toBeDefined();
  expect(api.recoverTeamCorrection).toHaveBeenCalledOnce();
  expect(api.chooseTeamAgentFolder).not.toHaveBeenCalled();
  expect(api.useLocalReviewBase).not.toHaveBeenCalled();
});

it('shows the opened source version separately from the approved change and never selects on preview', async () => {
  const { api, render, click, host } = setup({ ...recipientCopy, checkoutPath: null, localCommit: null },
    { ...developer, canStartAgent: true });
  const sourceHead = '7'.repeat(40);
  api.recoverTeamCorrection.mockResolvedValueOnce({ ...inspected, sourceHead });
  await render(<TeamAgentSetupPanel {...scope} memberId={developer.id} />);
  expect(host.textContent).toContain('Ein anderer Stand darf geöffnet bleiben');
  await click('Bisherige Kopie wählen');
  const label = (sha: string) => host.querySelector('code[title="' + sha + '"]')?.parentElement;
  expect(label(sourceHead)?.textContent).toContain('Im Quellordner geöffnet');
  expect(label(commit)?.textContent).toContain('Basis');
  expect(label(commit)).toBe(label(recoveryCommit));
  expect(label(sourceHead)).not.toBe(label(commit));
  await click('Abbrechen');
  expect(api.recoverTeamCorrection).toHaveBeenCalledOnce();
  expect(api.chooseTeamAgentFolder).not.toHaveBeenCalled();
  expect(api.useLocalReviewBase).not.toHaveBeenCalled();
});

it('reviews only the owner’s local correction, then selects the reviewed copy once on explicit confirmation', async () => {
  const { api, click, render, button, host } = setup(missingCopy);
  const { tick, changed } = copyConfirmation();
  const onCheckoutChange = vi.fn(), copy = 'C:\\synthetic\\corrected';
  const files = Array.from({ length: 8 }, (_, i) => 'src/page-' + i + '.ts');
  api.recoverTeamCorrection.mockResolvedValueOnce({ ...inspected, files, fileCount: 12 })
    .mockResolvedValueOnce({ step: 'active', setup: { ...missingCopy, ready: true, checkoutPath: copy, localCommit: recoveryCommit } });
  await render(<TeamAgentSetupPanel {...scope} owner memberId={owner.id} onCheckoutChange={onCheckoutChange} />);
  expect(api.recoverTeamCorrection).not.toHaveBeenCalled();
  expect(button('Ordner wählen')).toBeDefined();
  expect(host.textContent).not.toContain('Zwischenstände');
  await click('Korrektur prüfen');
  expect(api.recoverTeamCorrection).toHaveBeenCalledExactlyOnceWith({ ...recoveryScope, action: 'prepare', pickPrevious: false });
  expect(host.textContent).toContain('Teamstand 3');
  expect(host.textContent).toContain('Quelle project');
  expect(host.textContent).toContain(commit.slice(0, 12));
  expect(host.textContent).toContain(recoveryCommit.slice(0, 12));
  expect(host.textContent).toContain('8/12');
  expect([...host.querySelectorAll('details li')].map(li => li.textContent)).toEqual(files);
  expect(host.textContent).not.toContain(checkoutPath);
  expect(onCheckoutChange).toHaveBeenLastCalledWith(null);
  expect(button('Ordner wählen')).toBeUndefined();
  const confirm = button('Arbeitskopie verwenden')!;
  await tick(399);
  expect(confirm.disabled).toBe(true);
  await tick(1);
  expect(document.activeElement).toBe(confirm);
  const held = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter', repeat: true });
  await act(async () => {
    if (confirm.dispatchEvent(held)) confirm.click();
    confirm.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }));
  });
  expect(held.defaultPrevented).toBe(true);
  expect(api.recoverTeamCorrection).toHaveBeenCalledOnce();
  expect(changed).not.toHaveBeenCalled();
  await act(async () => { confirm.click(); confirm.click(); });
  expect(api.recoverTeamCorrection).toHaveBeenCalledTimes(2);
  expect(api.recoverTeamCorrection).toHaveBeenLastCalledWith({ ...recoveryScope, action: 'use', confirmed: true, choiceId: inspected.choiceId });
  expect(changed).toHaveBeenCalledOnce();
  expect(onCheckoutChange).toHaveBeenLastCalledWith(copy);
  expect(button('Korrektur prüfen')).toBeUndefined();
  expect(api.useLocalReviewBase).not.toHaveBeenCalled();
  expect(api.fetchTeamProjectState).not.toHaveBeenCalled();
  expect(api.publishTeamAgentBase).not.toHaveBeenCalled();
});

it('keeps the same recovery review through preparation and polling, then shows the staged copy on cancel', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  const { api, click, render, button, host } = setup(missingCopy);
  cleanups.push(async () => { vi.useRealTimers(); });
  let finish!: (value: typeof inspected) => void;
  api.recoverTeamCorrection.mockReturnValueOnce(new Promise<typeof inspected>(resolve => { finish = resolve; }));
  await render(<TeamAgentSetupPanel {...scope} owner memberId={owner.id} />);
  await click('Korrektur prüfen');
  api.teamAgentSetup.mockResolvedValue({ ...missingCopy, correctionReady: true });
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(button('Getrennte Kopie wählen …')).toBeUndefined();
  await act(async () => finish(inspected));
  const confirm = button('Arbeitskopie verwenden')!;
  expect(confirm.disabled).toBe(true);
  await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
  expect(api.teamAgentSetup).toHaveBeenCalledTimes(3);
  expect(button('Arbeitskopie verwenden')).toBe(confirm);
  expect(document.activeElement).toBe(confirm);
  expect(confirm.disabled).toBe(false);
  expect([...host.querySelectorAll('details li')].map(li => li.textContent)).toEqual(inspected.files);
  await click('Abbrechen');
  expect(host.textContent).not.toContain('src/file.ts');
  expect(button('Getrennte Kopie wählen …')).toBeDefined();
  expect(api.recoverTeamCorrection).toHaveBeenCalledOnce();
  expect(api.useLocalReviewBase).not.toHaveBeenCalled();
});

it.each(['reply', 'failure'])('ignores a stale folder %s in the same turn as a confirmed correction', async stale => {
  const { api, click, render, button, host } = setup(missingCopy);
  const { tick, changed } = copyConfirmation();
  const onCheckoutChange = vi.fn(), copy = 'C:\\synthetic\\corrected';
  const selected = { ...missingCopy, ready: true, checkoutPath: copy, localCommit: recoveryCommit };
  api.recoverTeamCorrection.mockResolvedValueOnce(inspected).mockResolvedValueOnce({ step: 'active', setup: selected });
  await render(<TeamAgentSetupPanel {...scope} owner memberId={owner.id} onCheckoutChange={onCheckoutChange} />);
  await click('Korrektur prüfen');
  await tick();
  let finish!: () => void;
  api.teamAgentSetup.mockReturnValueOnce(new Promise<TeamAgentSetup>((resolve, reject) => {
    finish = () => stale === 'reply' ? resolve(missingCopy) : reject(Error(reviewBaseMessages.denied));
  }));
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(api.teamAgentSetup).toHaveBeenCalledTimes(2);
  changed.mockImplementationOnce(finish);
  await act(async () => {
    button('Arbeitskopie verwenden')!.click();
    // Settle the prior read before React flushes the selection and runs cleanup.
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(changed).toHaveBeenCalledOnce();
  expect(onCheckoutChange).toHaveBeenLastCalledWith(copy);
  expect(button('Korrektur prüfen')).toBeUndefined();
  expect(host.querySelector('[role=alert]')).toBeNull();
  api.teamAgentSetup.mockResolvedValue(missingCopy);
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(onCheckoutChange).toHaveBeenLastCalledWith(null);
  expect(button('Korrektur prüfen')).toBeDefined();
  expect(api.recoverTeamCorrection).toHaveBeenCalledTimes(2);
});

it.each([
  ['folder', { checkoutPath: 'C:\\synthetic\\other' }],
  ['local commit', { localCommit: 'd'.repeat(40) }],
  ['permission', { canManage: false }],
  ['revision', { revision: 4 }],
  ['transfer', { correctionSource: { ...correctionSource, transferId: 'other' } }],
] as const)('discards the file review if a refresh changes the %s', async (_label, change) => {
  const { api, click, render, button, host } = setup(missingCopy);
  api.recoverTeamCorrection.mockResolvedValueOnce(inspected);
  await render(<TeamAgentSetupPanel {...scope} owner memberId={owner.id} />);
  await click('Korrektur prüfen');
  expect(host.textContent).toContain('src/file.ts');
  api.teamAgentSetup.mockResolvedValue({ ...missingCopy, correctionReady: true, ...change });
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(host.textContent).not.toContain('src/file.ts');
  expect(button('Arbeitskopie verwenden')).toBeUndefined();
  expect(api.recoverTeamCorrection).toHaveBeenCalledOnce();
  expect(api.useLocalReviewBase).not.toHaveBeenCalled();
});

it('shows the exact source before picking and offers the approved folder if intermediate versions are missing', async () => {
  const latest = { ...missingCopy, revision: 4, localCommit: null, checkoutPath: null };
  const { api, click, render, button, host } = setup(latest);
  api.recoverTeamCorrection.mockRejectedValueOnce(Error(reviewBaseMessages.missing));
  api.chooseTeamAgentFolder.mockResolvedValueOnce({ ...latest, checkoutPath, localCommit: recoveryCommit, ready: true });
  await render(<TeamAgentSetupPanel {...scope} owner memberId={owner.id} />);
  const source = host.querySelector('code[title="' + correctionSource.baseCommit + '"]');
  expect(source?.textContent).toBe(correctionSource.baseCommit.slice(0, 12));
  expect(source?.parentElement?.textContent).toContain('Quelle · Teamstand 3');
  expect(host.textContent).toContain('Teamstand 4');
  expect(host.textContent).toContain('Zwischenstände');
  expect(api.recoverTeamCorrection).not.toHaveBeenCalled();
  await click('Bisherige Kopie wählen');
  expect(api.recoverTeamCorrection).toHaveBeenCalledExactlyOnceWith({
    ...recoveryScope, expectedRevision: 4, action: 'prepare', pickPrevious: true,
  });
  expect(host.querySelector('[role=alert]')?.textContent).toContain('nicht als Quelle');
  expect(host.textContent).toContain('Quelle · Teamstand 3');
  expect(host.textContent).toContain('Git-Kopie des freigegebenen Stands');
  expect(button('Arbeitskopie verwenden')).toBeUndefined();
  expect(api.chooseTeamAgentFolder).not.toHaveBeenCalled();
  await click('Ordner wählen');
  expect(api.chooseTeamAgentFolder).toHaveBeenCalledExactlyOnceWith({ ...scope, expectedMemberId: owner.id });
  expect(host.querySelector('[role=alert]')).toBeNull();
  expect(button('Bisherige Kopie wählen')).toBeUndefined();
  expect(api.recoverTeamCorrection).toHaveBeenCalledOnce();
  expect(api.useLocalReviewBase).not.toHaveBeenCalled();
  expect(api.fetchTeamProjectState).not.toHaveBeenCalled();
  expect(api.publishTeamAgentBase).not.toHaveBeenCalled();
});

it.each([reviewBaseMessages.denied, reviewBaseMessages.changed])('requires a new check after refusing the source (%s)', async reason => {
  const { api, click, render, button, host } = setup({ ...missingCopy, localCommit: 'd'.repeat(40) });
  api.recoverTeamCorrection.mockRejectedValueOnce(Error(reason));
  await render(<TeamAgentSetupPanel {...scope} owner memberId={owner.id} />);
  await click('Bisherige Kopie wählen');
  expect(host.querySelector('[role=alert]')).not.toBeNull();
  expect(host.textContent).not.toContain('Quelle · Teamstand');
  expect(button('Ordner wählen')).toBeUndefined();
  expect(button('Erneut prüfen')).toBeDefined();
  expect(api.chooseTeamAgentFolder).not.toHaveBeenCalled();
});

it.each(['missing', 'different'])('uses a previous folder only as a source and can cancel before and after the review (%s)', async kind => {
  const { api, click, render, button, host } = setup({ ...missingCopy, checkoutPath: kind === 'missing' ? null : checkoutPath,
    localCommit: kind === 'missing' ? null : 'd'.repeat(40) });
  const { tick, changed } = copyConfirmation();
  api.recoverTeamCorrection.mockResolvedValueOnce(null).mockResolvedValue(inspected);
  await render(<TeamAgentSetupPanel {...scope} owner memberId={owner.id} />);
  expect(host.textContent).toContain('als Quelle');
  await click('Bisherige Kopie wählen');
  expect(button('Arbeitskopie verwenden')).toBeUndefined();
  expect(host.querySelector('[role=alert]')).toBeNull();
  await click('Bisherige Kopie wählen');
  const cancel = button('Abbrechen')!;
  cancel.focus();
  await tick();
  expect(document.activeElement).toBe(cancel);
  await act(async () => { cancel.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' })); });
  expect(button('Arbeitskopie verwenden')).toBeUndefined();
  await click('Bisherige Kopie wählen');
  await click('Abbrechen');
  expect(host.textContent).not.toContain('src/file.ts');
  expect(api.recoverTeamCorrection.mock.calls).toEqual(Array(3).fill([{ ...recoveryScope, action: 'prepare', pickPrevious: true }]));
  expect(changed).not.toHaveBeenCalled();
  expect(api.chooseTeamAgentFolder).not.toHaveBeenCalled();
  expect(api.publishTeamAgentBase).not.toHaveBeenCalled();
});

it('drops recovery after member change, suspension and a fresh team revision, including a late picker reply', async () => {
  const { api, click, render, button, host } = setup(missingCopy);
  const { changed } = copyConfirmation();
  let resolve!: (view: typeof inspected) => void;
  api.recoverTeamCorrection.mockImplementationOnce(() => new Promise(done => { resolve = done; })).mockResolvedValue(inspected);
  const panel = (id = owner.id, disabled = false) => render(<TeamAgentSetupPanel {...scope} owner memberId={id} disabled={disabled} />);
  await panel();
  await click('Korrektur prüfen');
  await panel('other');
  await act(async () => { resolve(inspected); });
  expect(button('Arbeitskopie verwenden')).toBeUndefined();
  await panel();
  await click('Korrektur prüfen');
  expect(host.textContent).toContain('src/file.ts');
  await panel(owner.id, true);
  await panel();
  expect(button('Arbeitskopie verwenden')).toBeUndefined();
  await click('Korrektur prüfen');
  api.teamAgentSetup.mockResolvedValue({ ...missingCopy, revision: 4, commit: 'f'.repeat(40) });
  await act(async () => { window.dispatchEvent(new Event('branchloom:team-base-changed')); });
  expect(host.textContent).not.toContain('src/file.ts');
  expect(button('Arbeitskopie verwenden')).toBeUndefined();
  expect(changed).toHaveBeenCalledOnce();
  expect(api.recoverTeamCorrection.mock.calls.every(([request]) => request.action === 'prepare')).toBe(true);
});

it.each([
  ['stale review', { ...inspected, revision: 4 }, 'Der Teamstand hat sich geändert.'],
  ['wrong source', { ...inspected, baseCommit: 'c'.repeat(40) }, 'Der Teamstand hat sich geändert.'],
  ['private path', { ...inspected, sourceName: '/private/picker' }, 'Der Teamstand hat sich geändert.'],
  ['private file', { ...inspected, files: ['../private/data'], fileCount: 1 }, 'Der Teamstand hat sich geändert.'],
  ['no files', { ...inspected, files: [], fileCount: 0 }, 'Der Teamstand hat sich geändert.'],
  ['failure', Error('/private/diagnosis'), 'Die Korrektur konnte nicht geprüft werden.'],
] as const)('rejects unusable correction previews without exposing local data (%s)', async (_case, reply, hint) => {
  const { api, render, click, button, host } = setup(missingCopy);
  if (reply instanceof Error) api.recoverTeamCorrection.mockRejectedValueOnce(reply);
  else api.recoverTeamCorrection.mockResolvedValueOnce(reply);
  await render(<TeamAgentSetupPanel {...scope} owner memberId={owner.id} />);
  await click('Korrektur prüfen');
  expect(host.querySelector('[role=alert]')?.textContent).toContain(hint);
  expect(host.textContent).not.toContain('/private/');
  expect(button('Arbeitskopie verwenden')).toBeUndefined();
  expect(api.recoverTeamCorrection).toHaveBeenCalledOnce();
});

it.each([
  [reviewBaseMessages.denied, 'Dir fehlt die Freigabe'],
  [reviewBaseMessages.changed, 'Der Teamstand hat sich geändert.'],
  [teamTerminalMessages.active, 'Warte, bis das Teamterminal'],
  ['/private/diagnosis', 'Der Wechsel konnte nicht bestätigt werden.'],
] as const)('drops the local choice and reloads without repeating a refused switch (%s)', async (reason, hint) => {
  const { api, render, click, button, host } = setup(missingCopy);
  const { tick, changed } = copyConfirmation();
  api.recoverTeamCorrection.mockResolvedValueOnce(inspected).mockRejectedValueOnce(Error(reason));
  await render(<TeamAgentSetupPanel {...scope} owner memberId={owner.id} />);
  await click('Korrektur prüfen');
  await tick();
  await click('Arbeitskopie verwenden');
  expect(host.querySelector('[role=alert]')?.textContent).toContain(hint);
  expect(host.textContent).not.toContain('/private/');
  expect(button('Arbeitskopie verwenden')).toBeUndefined();
  await click('Erneut prüfen');
  expect(button('Korrektur prüfen')).toBeDefined();
  expect(api.recoverTeamCorrection).toHaveBeenCalledTimes(2);
  expect(changed).not.toHaveBeenCalled();
});

it('offers local recovery only to the current owner in the full setup for an active single project', async () => {
  const { api, render, button } = setup(missingCopy);
  await render();
  expect(button('Korrektur prüfen')).toBeDefined();
  api.teamWorkspace.mockResolvedValue({ member: owner, projects: [{ ...owner, id: scope.projectId, name: 'Project', archived: true }] });
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(button('Korrektur prüfen')).toBeUndefined();
  for (const props of [{ owner: false, memberId: developer.id }, { owner: true, memberId: owner.id, compact: true }, { owner: true }]) {
    await render(<TeamAgentSetupPanel {...scope} {...props} />);
    expect(button('Korrektur prüfen')).toBeUndefined();
  }
  for (const options of [{ canManage: false }, { ready: true }, { correctionReady: true }, { repositoryRequired: true }, { repositoryName: 'team/code' }]) {
    api.teamAgentSetup.mockResolvedValue({ ...missingCopy, ...options });
    await render(<TeamAgentSetupPanel key={Object.keys(options)[0]} {...scope} owner memberId={owner.id} />);
    expect(button('Korrektur prüfen')).toBeUndefined();
  }
  expect(api.recoverTeamCorrection).not.toHaveBeenCalled();
});

it('does not announce success when the reply points back to the original folder', async () => {
  const { api, click, render, button, host } = setup(missingCopy);
  const { tick, changed } = copyConfirmation();
  const onCheckoutChange = vi.fn();
  api.recoverTeamCorrection.mockResolvedValueOnce(inspected)
    .mockResolvedValueOnce({ step: 'active', setup: { ...missingCopy, localCommit: recoveryCommit, ready: true } });
  await render(<TeamAgentSetupPanel {...scope} owner memberId={owner.id} onCheckoutChange={onCheckoutChange} />);
  await click('Korrektur prüfen');
  await tick();
  await click('Arbeitskopie verwenden');
  expect(host.querySelector('[role=alert]')?.textContent).toContain('Der Teamstand hat sich geändert.');
  expect(button('Arbeitskopie verwenden')).toBeUndefined();
  expect(onCheckoutChange).toHaveBeenLastCalledWith(null);
  expect(changed).not.toHaveBeenCalled();
});

it('drops a separate-copy confirmation on member change and keeps a blocked switch explicit', async () => {
  const known: TeamAgentSetup = { ...ready, kind: 'commit', commit: 'e'.repeat(40), canManage: false };
  const { api, click, render, button, host } = setup(known);
  const { tick, changed } = copyConfirmation();
  const onCheckoutChange = vi.fn();
  const panel = (memberId: string) => render(<TeamAgentSetupPanel {...scope} memberId={memberId} compact
    onCheckoutChange={onCheckoutChange} />);
  await panel(owner.id);
  await click('Getrennte Kopie wählen …');
  await panel(developer.id);
  expect(button('Arbeitskopie verwenden')).toBeUndefined();
  expect(api.useLocalReviewBase).not.toHaveBeenCalled();
  api.useLocalReviewBase.mockRejectedValueOnce(Error(teamTerminalMessages.active));
  await click('Getrennte Kopie wählen …');
  button('Zurück')!.focus();
  await tick();
  expect(document.activeElement).toBe(button('Zurück'));
  await click('Arbeitskopie verwenden');
  expect(changed).not.toHaveBeenCalled();
  expect(host.querySelector('[role=alert]')?.textContent).toContain('Warte, bis das Teamterminal');
  expect(onCheckoutChange).toHaveBeenLastCalledWith(null);
  await click('Erneut prüfen');
  expect(button('Arbeitskopie verwenden')).toBeUndefined();
  expect(api.useLocalReviewBase).toHaveBeenCalledOnce();
  expect(onCheckoutChange).toHaveBeenLastCalledWith(checkoutPath);
});

it('fetches the new shared state into the own folder with one click, and offers it again after a failure', async () => {
  const next = 'e'.repeat(40);
  const old: TeamAgentSetup = { ...ready, kind: 'commit', revision: 3, commit: next, ready: false, canManage: false, canFetch: true };
  const { api, click, render, button, host } = setup(old, developer);
  const onCheckoutChange = vi.fn();
  await render(<TeamAgentSetupPanel {...scope} memberId={developer.id} compact onCheckoutChange={onCheckoutChange} />);
  expect(host.textContent).toContain('Es gibt einen neuen gemeinsamen Stand. Er fehlt noch in deinem Ordner.');
  expect(button('Neuen Stand verwenden …')).toBeUndefined();
  api.fetchTeamProjectState.mockRejectedValueOnce(new Error("Error invoking remote method 'fetchTeamProjectState': Error: Der neue Stand ist noch nicht hochgeladen. Bitte den Owner, ihn hochzuladen, zum Beispiel zu GitHub."));
  await click('Neuen Stand holen');
  expect(host.querySelector('[role=alert]')?.textContent).toBe('Der neue Stand ist noch nicht hochgeladen. Bitte den Owner, ihn hochzuladen, zum Beispiel zu GitHub.');
  await click('Erneut prüfen');
  let finish!: (value: TeamAgentSetup) => void;
  api.fetchTeamProjectState.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  await click('Neuen Stand holen');
  expect(host.textContent).toContain('Neuer Stand wird geholt …'); expect(button('Neuen Stand holen')!.disabled).toBe(true);
  await act(async () => finish({ ...old, ready: true, canFetch: undefined }));
  expect(host.textContent).toContain('Arbeitskopie bereit in');
  expect(api.fetchTeamProjectState).toHaveBeenLastCalledWith({ ...scope, expectedMemberId: developer.id });
  expect(onCheckoutChange).toHaveBeenLastCalledWith(checkoutPath);
  expect(api.useLocalReviewBase).not.toHaveBeenCalled();
});

it('lets everybody get a new state by itself on the own device, and says why the folder stays behind', async () => {
  const next = 'e'.repeat(40), box = () => host.querySelector<HTMLInputElement>('input[name=teamStateFollow]');
  const old: TeamAgentSetup = { ...ready, kind: 'commit', revision: 3, commit: next, ready: false, canManage: false, canFetch: true, follow: { on: false } };
  const { api, render, host } = setup(old, developer), setTeamStateFollow = vi.fn();
  Object.assign(api, { setTeamStateFollow });
  await render(<TeamAgentSetupPanel {...scope} memberId={developer.id} compact />);
  expect(host.textContent).toContain('Neuen Stand automatisch holen'); expect(box()!.checked).toBe(false);
  setTeamStateFollow.mockResolvedValue({ ...old, ready: true, canFetch: undefined, follow: { on: true, stays: 'changes' } });
  await act(async () => box()!.click());
  expect(setTeamStateFollow).toHaveBeenCalledExactlyOnceWith({ ...scope, expectedMemberId: developer.id, on: true });
  // On a card there is no more to say once an agent can start.
  expect(box()).toBeNull(); expect(host.textContent).toContain('Arbeitskopie bereit in');

  api.teamAgentSetup.mockResolvedValue({ ...old, ready: true, canFetch: undefined, follow: { on: true, stays: 'changes' } });
  await render(<TeamAgentSetupPanel key="team" {...scope} memberId={developer.id} />);
  expect(box()!.checked).toBe(true);
  expect(host.textContent).toContain('Dein Ordner bleibt beim alten, weil darin ungesicherte Änderungen liegen.');
  api.teamAgentSetup.mockResolvedValue({ ...old, follow: { on: true, problem: 'Der neue Stand ist noch nicht hochgeladen. Bitte den Owner, ihn hochzuladen, zum Beispiel zu GitHub.' } });
  await render(<TeamAgentSetupPanel key="problem" {...scope} memberId={developer.id} compact />);
  expect(host.textContent).toContain('Der neue Stand ist noch nicht hochgeladen.');
});

it('gives the owner the switch for uploading, and the one for getting only when there is something to get', async () => {
  const gitUpload = vi.fn(async () => ({ repositoryId: 'r1', on: false, target: { place: 'here', address: 'github.com/mara/shop', branch: 'main' }, open: false, busy: false, problem: null, own: 0, waiting: false, lastSuccessAt: null, nextAt: null }));
  const { api, render, host } = setup({ ...ready, kind: 'commit', canManage: true, follow: { on: false } });
  Object.assign(api, { gitUpload, onGitUpload: () => () => undefined });
  await render(<TeamAgentSetupPanel {...scope} memberId={owner.id} owner />);
  expect(gitUpload).toHaveBeenCalledExactlyOnceWith({ ...scope, memberId: owner.id, look: true });
  expect(host.textContent).toContain('Übernommenes automatisch hochladen');
  expect(host.textContent).not.toContain('Neuen Stand automatisch holen');
  await render(<TeamAgentSetupPanel key="card" {...scope} memberId={owner.id} compact />);
  expect(host.textContent).not.toContain('automatisch hochladen');
});

it('says before sharing that the others cannot fetch a commit that is not uploaded', async () => {
  const { api, click, render, host } = setup({ ...ready, kind: 'commit' });
  const warning = 'Dieser Stand ist noch nicht hochgeladen. Lade ihn zuerst hoch, zum Beispiel zu GitHub, sonst kann ihn dein Team nicht holen.';
  await render(<TeamAgentSetupPanel {...scope} owner />);
  api.chooseTeamAgentFolder.mockResolvedValue({ ...ready, kind: 'commit', localCommit: 'c'.repeat(40), ready: false, uploaded: false });
  await click('Ändern'); await click('Git-Ordner wählen');
  expect(host.textContent).toContain(warning);
  await click('Abbrechen');
  api.chooseTeamAgentFolder.mockResolvedValue({ ...ready, kind: 'commit', localCommit: 'c'.repeat(40), ready: false, uploaded: true });
  await click('Ändern'); await click('Git-Ordner wählen');
  expect(host.textContent).toContain('Commit teilen'); expect(host.textContent).not.toContain(warning);
});

it('forgets a pending activation on account switch and rejects a different local revision', async () => {
  const old: TeamAgentSetup = { ...ready, kind: 'commit', commit: 'e'.repeat(40), ready: false, canManage: false };
  const { api, click, render, button, host } = setup(old);
  const onCheckoutChange = vi.fn();
  await render(<TeamAgentSetupPanel {...scope} memberId={owner.id} compact onCheckoutChange={onCheckoutChange} />);
  await click('Neuen Stand verwenden …');
  await render(<TeamAgentSetupPanel {...scope} memberId={developer.id} compact onCheckoutChange={onCheckoutChange} />);
  expect(button('Arbeitskopie verwenden')).toBeUndefined();
  await click('Neuen Stand verwenden …');
  api.useLocalReviewBase.mockResolvedValue({ ...old, localCommit: old.commit, revision: 9, ready: true });
  await click('Arbeitskopie verwenden');
  expect(host.querySelector('[role=alert]')).toBeTruthy();
  expect(onCheckoutChange).toHaveBeenLastCalledWith(null);
});
