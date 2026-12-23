// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cardWorkspaceCopy } from '../../src/renderer/components/card-workspace-language';
import { baseOptions, TeamCardBaseControl } from '../../src/renderer/components/TeamCardBase';
import { TeamMemberRunSummary } from '../../src/renderer/components/TeamMemberRunSummary';
import { shownFailure } from '../../src/renderer/phrase-book';
import { teamFailure } from '../../src/renderer/team-failure';
import { TEAM_BASE_ANSWERS, TEAM_BASE_OWN_FOLDER, TEAM_BASE_UNSUPPORTED } from '../../src/shared/team-card-base';

const main = 'a'.repeat(40), old = 'b'.repeat(40), next = 'c'.repeat(40);
const branch = (ref: string, commit: string) => ({ ref, name: ref.replace(/^refs\/(heads|remotes)\//, ''), remote: ref.startsWith('refs/remotes/'), commit });
const branches = [branch('refs/heads/main', main), branch('refs/heads/release/2', old), branch('refs/remotes/origin/release/2', old)];
const fixed = { branch: 'release/2', commit: old, by: 'm2', at: '2028-01-01T00:00:00.000Z' };
const members = [{ id: 'm1', displayName: 'Anna' }, { id: 'm2', displayName: 'Mia' }];
const studio: Record<string, ReturnType<typeof vi.fn>> = {};
let host: HTMLElement, root: Root;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  studio.setTeamCardBase = vi.fn().mockResolvedValue({ revision: 5 });
  studio.teamBaseBranches = vi.fn().mockResolvedValue({ checkout: true, branches, known: true, moved: null });
  Object.defineProperty(window, 'studio', { configurable: true, value: studio });
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); Reflect.deleteProperty(window, 'studio'); vi.unstubAllGlobals(); });

const show = (more: object = {}, props: object = {}) => act(async () => root.render(<TeamCardBaseControl language="de" workspaceId="w1" projectId="p1" expectedMemberId="m1"
  card={{ id: 'c1', revision: 4, ...more } as never} members={members as never} checkout="/project" canManageTask onReload={async () => {}} {...props} />));
const select = () => host.querySelector('select');
const button = (label: string) => [...host.querySelectorAll('button')].find(item => item.textContent === label);
const pick = (value: string) => act(async () => { select()!.value = value; select()!.dispatchEvent(new Event('change', { bubbles: true })); });

it('fixes a branch of the own project folder for everybody only after saving', async () => {
  await show();
  expect(studio.teamBaseBranches).toHaveBeenCalledWith({ workspaceId: 'w1', projectId: 'p1', expectedMemberId: 'm1', base: undefined });
  // The same branch on the same commit is one choice, whatever the remote is called here.
  expect([...select()!.options].map(item => item.textContent)).toEqual(['Stand des Projekts', 'main · aaaaaaa', 'release/2 · bbbbbbb']);
  await pick(JSON.stringify(['release/2', old]));
  expect(studio.setTeamCardBase).not.toHaveBeenCalled();
  expect(host.textContent).toContain('Gilt für alle im Team und startet nichts.');
  await act(async () => button('Für alle festlegen')!.click());
  expect(studio.setTeamCardBase!.mock.calls).toEqual([[{ workspaceId: 'w1', projectId: 'p1', cardId: 'c1', expectedMemberId: 'm1', expectedRevision: 4,
    mutationId: expect.any(String), base: { branch: 'release/2', commit: old } }]]);
});

it('shows what is fixed, by whom and what it means, also to people who may not change it', async () => {
  await show({}, { canManageTask: false });
  expect(host.textContent).toBe('BasisbranchStand des Projekts');
  await show({ base: fixed }, { canManageTask: false });
  expect(select()).toBeNull();
  expect(host.textContent).toContain('release/2 · bbbbbbb');
  expect(host.textContent).toContain('Festgelegt von Mia. Läufe dieser Karte starten von release/2 (bbbbbbb), auf jedem Gerät in einem eigenen Ordner');
});

it('can always go back to the project, even without a project folder on this device', async () => {
  await show({}, { checkout: null });
  expect(select()).toBeNull();
  await show({ base: fixed }, { checkout: null });
  expect(studio.teamBaseBranches).not.toHaveBeenCalled();
  await pick('');
  await act(async () => button('Für alle festlegen')!.click());
  expect(studio.setTeamCardBase!.mock.calls[0]![0]).toMatchObject({ base: null, expectedRevision: 4 });
});

it('offers only the way back where connected repositories decide', async () => {
  await show({ base: fixed }, { repositoryBases: true });
  expect([...select()!.options].map(item => item.textContent)).toEqual(['Stand des Projekts', 'release/2 · bbbbbbb']);
  await show({}, { repositoryBases: true });
  expect(host.textContent).toBe('');
});

it('says when this device lacks the commit and when the branch moved on', async () => {
  studio.teamBaseBranches!.mockResolvedValue({ checkout: true, branches: [branch('refs/heads/release/2', next)], known: false, moved: null });
  await show({ base: fixed });
  expect(studio.teamBaseBranches).toHaveBeenCalledWith({ workspaceId: 'w1', projectId: 'p1', expectedMemberId: 'm1', base: { branch: 'release/2', commit: old } });
  expect(button('Neuen Stand wählen')).toBeUndefined();
  expect(host.querySelector('[role="alert"]')!.textContent).toContain('Der Stand bbbbbbb von „release/2“ fehlt in diesem Projektordner. Hole den Branch');
  studio.teamBaseBranches!.mockResolvedValue({ checkout: true, branches: [branch('refs/heads/release/2', next)], known: true, moved: branch('refs/heads/release/2', next) });
  await show({ base: fixed, revision: 5 }, { checkout: '/other' });
  expect(host.textContent).toContain('„release/2“ steht hier inzwischen auf ccccccc.');
  await act(async () => button('Neuen Stand wählen')!.click());
  await act(async () => button('Für alle festlegen')!.click());
  expect(studio.setTeamCardBase!.mock.calls[0]![0]).toMatchObject({ base: { branch: 'release/2', commit: next } });
});

it('reads the branches again after an error and keeps a choice that somebody else overtook', async () => {
  studio.teamBaseBranches!.mockRejectedValueOnce(new Error('busy'));
  await show();
  await act(async () => button('Erneut lesen')!.click());
  await pick(JSON.stringify(['main', main]));
  studio.setTeamCardBase!.mockRejectedValue(new Error('Card changed. Reload before applying this team action.'));
  await act(async () => button('Für alle festlegen')!.click());
  expect(host.querySelector('[role="alert"]')!.textContent).toContain('inzwischen geändert');
  await show({ base: fixed, revision: 5 });
  expect(select()!.selectedOptions[0]!.textContent).toBe('main · aaaaaaa');
  expect(button('Für alle festlegen')!.disabled).toBe(false);
});

it('names two states of one branch apart and leaves out names no team accepts', () => {
  expect(baseOptions(null, [branch('refs/heads/release', old), branch('refs/remotes/origin/release', next), branch('refs/heads/-x', main)]).map(item => item.label))
    .toEqual(['release · bbbbbbb', 'origin/release · ccccccc']);
});

it('says at the run which branch it started from', async () => {
  const run = { id: 'r1', actorId: 'm2', deviceId: 'd1', state: 'running', changedPaths: [], exitCode: null, stopRequestedAt: null, baseBranch: 'release/2' };
  await act(async () => root.render(<TeamMemberRunSummary run={run as never} actorName="Mia" />));
  expect(host.textContent).toContain('Start von release/2');
});

it('explains every refusal in every language', () => {
  for (const language of ['de', 'en', 'fr', 'zh-CN', 'ru'] as const) {
    for (const answer of [...TEAM_BASE_ANSWERS, TEAM_BASE_UNSUPPORTED] as string[]) {
      if (language !== 'en') expect(teamFailure(new Error(answer), language), answer).not.toBe(answer);
    }
    if (language !== 'de') expect(shownFailure(language, new Error(TEAM_BASE_OWN_FOLDER))).not.toBe(TEAM_BASE_OWN_FOLDER);
    expect(cardWorkspaceCopy(language)('teamRuns', { base: 'x', commit: 'y' })).toMatch(/x.*y/);
  }
  expect(shownFailure('en', new Error('Der feste Stand dieser Teamkarte (abc1234 von „release/2“) fehlt in diesem Repository. Bitte den Branch holen oder an der Karte neu wählen.')))
    .toContain('abc1234');
  expect(shownFailure('de', new Error('Local checkout does not contain the fixed base of this card. Fetch its branch first.'))).toContain('Branch');
});
