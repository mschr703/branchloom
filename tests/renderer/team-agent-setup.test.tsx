// @vitest-environment jsdom
import { act, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import type { TeamProjectMember } from '../../src/main/team-remote-client';
import type { TeamAgentSetup } from '../../src/shared/team-agent-setup';
import { teamTerminalMessages } from '../../src/shared/team-terminal';
import { TeamAgentSetupPanel } from '../../src/renderer/components/TeamAgentSetupPanel';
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
    teamAgentSetup: vi.fn().mockResolvedValue(initial),
    useLocalReviewBase: vi.fn(),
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
  expect(api.publishTeamAgentBase).toHaveBeenCalledExactlyOnceWith({ ...scope, kind: 'empty', commit: null, expectedRevision: 0 });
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
  expect(api.chooseTeamAgentFolder).toHaveBeenCalledExactlyOnceWith({ ...scope, forPublication: true });
  expect(api.publishTeamAgentBase).not.toHaveBeenCalled();
  expect(host.textContent).toContain(next);
  expect(host.textContent).toContain('Dateien und Ordnerpfad bleiben auf diesem Gerät');
  expect(host.textContent).toContain('für das ganze Team');
  await click('Commit teilen');
  expect(api.publishTeamAgentBase).toHaveBeenCalledExactlyOnceWith({ ...scope, kind: 'commit', commit: next, expectedRevision: 1, choiceId });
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
  expect(host.textContent).toContain('Die Korrektur ist für eine getrennte Kopie bereit.');
  expect(onCheckoutChange).toHaveBeenLastCalledWith(staged ? null : checkoutPath);
  expect(button('Neuen Stand verwenden …')).toBeUndefined();
  await click('Getrennte Kopie wählen …');
  expect(host.textContent).toContain('Dein bisheriger Ordner und deine Änderungen bleiben erhalten.');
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
    // Neither a stale fetch flag nor someone else's prepared copy can make this device ready.
    canFetch: true, follow: { on: true }, ...(!isOwner && { correctionReady: true as const }) };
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
