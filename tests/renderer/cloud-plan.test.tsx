// @vitest-environment jsdom
import { act, useLayoutEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { SavedTeamConnection } from '../../src/main/team-connection-store';
import { AccountActions, ProfileTrigger, useAccountEntry } from '../../src/renderer/components/AccountEntry';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import { confirmedCloudPlan, useCloudPlan } from '../../src/renderer/use-cloud-plan';
import type { TeamProjects } from '../../src/renderer/use-team-projects';
import type { Membership, PersonalAccount } from '../../src/shared/personal-account';

const now = Date.parse('2027-01-10T12:00:00.000Z');
const later = '2027-02-03T12:00:00.000Z';
const own: Membership = { workspaceId: 'north', workspaceName: 'North', memberId: 'me', displayName: 'Alex', role: 'owner',
  projects: [], access: { status: 'active', endsAt: later } };
const person = (...teams: Membership[]): PersonalAccount => ({
  account: { id: 'alex', username: 'alex', displayName: 'Alex Doe', picture: null, revision: 1 }, teams });
const checked = (rows: [string, string | null][] = []): TeamProjects['checked'] =>
  new Map(rows.map(([id, memberId]) => [id, memberId ? { memberId, role: 'owner' as const } : null]));
const plan = (account: PersonalAccount | null, rows?: [string, string | null][], older: [string, string][] = []) =>
  confirmedCloudPlan(account, checked(rows), new Map(older), now);

it('only counts confirmed access of an owned team', () => {
  expect(plan(person(own))).toEqual({ kind: 'cloud', endsAt: later });
  expect(plan(person(own), [['north', 'me']])).toEqual({ kind: 'cloud', endsAt: later });
  expect(plan(null)).toBeNull();
  // Guests use the team's access. It is not their own subscription.
  for (const role of ['admin', 'editor', 'developer', 'viewer'] as const) expect(plan(person({ ...own, role }))).toBeNull();
  expect(plan(person({ ...own, access: undefined }))).toBeNull();
  expect(plan(person({ ...own, access: { status: 'active', endsAt: new Date(now).toISOString() } }))).toBeNull();
  // The team server denied this membership or knows another one.
  expect(plan(person(own), [['north', null]])).toBeNull();
  expect(plan(person(own), [['north', 'someone']])).toBeNull();
});

it('drops personal and older owner access when the same member is now a viewer', () => {
  const current: TeamProjects['checked'] = new Map([[own.workspaceId, { memberId: own.memberId, role: 'viewer' as const }]]);
  expect(confirmedCloudPlan(person(own), current, new Map(), now)).toBeNull();
  expect(confirmedCloudPlan(null, current, new Map([[own.workspaceId, later]]), now)).toBeNull();
});

it('prefers full access over a trial, and the longest period', () => {
  const beta: Membership = { ...own, workspaceId: 'trial', access: { status: 'active', endsAt: '2028-01-01T00:00:00.000Z', kind: 'beta' } };
  expect(plan(person(beta))).toEqual({ kind: 'beta', endsAt: '2028-01-01T00:00:00.000Z' });
  expect(plan(person(beta, own))).toEqual({ kind: 'cloud', endsAt: later });
  expect(plan(person(own), [], [['old', '2027-05-01T00:00:00.000Z']])?.endsAt).toBe('2027-05-01T00:00:00.000Z');
  expect(plan(null, [['old', null]], [['old', later]])).toBeNull();
});

let root: Root, host: HTMLElement;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const connection = (row: Partial<SavedTeamConnection> = {}) => ({ workspaceId: 'old', memberId: 'me', displayName: 'Alex', role: 'owner',
  coordinatorUrl: 'https://team.example/cloud', ...row }) as SavedTeamConnection;
function Header({ account, connections = [], fallback }: { account: PersonalAccount | null; connections?: SavedTeamConnection[];
  fallback?: { displayName: string; picture: null } }) {
  const value = useCloudPlan(account, { checked: new Map(), connections });
  return <UiLanguageContext.Provider value="de">
    <AccountActions.Provider value={{ open: vi.fn(), personal: account, plan: value }}><ProfileTrigger disabled={false} fallback={fallback} /></AccountActions.Provider>
  </UiLanguageContext.Provider>;
}
const badge = () => host.querySelector('.cloud-plan-badge')?.textContent ?? null;

async function personalHeader() {
  vi.useFakeTimers({ now });
  const beta = person({ ...own, access: { status: 'active', endsAt: later, kind: 'beta' } });
  const personalAccount = vi.fn(async () => beta);
  vi.stubGlobal('studio', { personalAccount });
  let identity!: ReturnType<typeof useAccountEntry>;
  function AccountHeader() {
    const entry = useAccountEntry();
    useLayoutEffect(() => { identity = entry; });
    const plan = useCloudPlan(entry.confirmedPersonal, { checked: new Map(), connections: [] });
    return <UiLanguageContext.Provider value="de">
      <AccountActions.Provider value={{ open: entry.open, personal: entry.personal, plan }}>
        <ProfileTrigger disabled={false} />
      </AccountActions.Provider>
    </UiLanguageContext.Provider>;
  }
  await act(async () => root.render(<AccountHeader />));
  return { personalAccount, beta, get identity() { return identity; } };
}

it('keeps the profile but hides the trial until a failed account refresh recovers', async () => {
  const f = await personalHeader();
  const button = host.querySelector('button')!;
  const expectTrial = () => {
    expect(badge()).toBe('Cloud-Beta');
    expect(button.title).toContain('Cloud-Beta bis 03.02.2027');
    expect(button.getAttribute('aria-label')).toBe('Profil und Teams · Alex Doe · Cloud-Beta bis 03.02.2027');
  };
  expectTrial();
  f.personalAccount.mockRejectedValueOnce(Error('offline'));
  await act(async () => { await expect(f.identity.reload()).rejects.toThrow('offline'); });
  expect(f.identity.personal).toEqual(f.beta);
  expect(f.identity.confirmedPersonal).toBeNull();
  expect(badge()).toBeNull();
  expect(button.title).toBe('Profil und Teams');
  expect(button.getAttribute('aria-label')).toBe('Profil und Teams · Alex Doe');
  await act(async () => { await f.identity.reload(); });
  expectTrial();
});

it('ignores a late refresh failure after replacing the account with confirmed access', async () => {
  const f = await personalHeader();
  const pending = Promise.withResolvers<PersonalAccount>();
  f.personalAccount.mockReturnValueOnce(pending.promise);
  let failed!: ReturnType<typeof f.identity.reload>;
  await act(async () => { failed = f.identity.reload(); });
  const latest = person(own);
  await act(async () => f.identity.replace(latest));
  await act(async () => {
    pending.reject(Error('offline'));
    await expect(failed).rejects.toThrow('offline');
  });
  expect(f.identity.confirmedPersonal).toEqual(latest);
  expect(badge()).toBe('Cloud');
  expect(host.querySelector('button')!.title).toContain('Cloud-Zugang bis 03.02.2027');
});

it('shows the badge at the profile and removes it when the period ends', async () => {
  vi.useFakeTimers({ now });
  vi.stubGlobal('studio', {});
  await act(async () => root.render(<Header account={person(own)} />));
  expect(badge()).toBe('Cloud');
  const button = host.querySelector('button')!;
  expect(button.getAttribute('aria-label')).toBe('Profil und Teams · Alex Doe · Cloud-Zugang bis 03.02.2027');
  expect(button.title).toContain('Cloud-Zugang bis 03.02.2027');
  await act(async () => { vi.advanceTimersByTime(Date.parse(later) - now + 1000); });
  expect(badge()).toBeNull();
  expect(button.getAttribute('aria-label')).toBe('Profil und Teams · Alex Doe');
});

it('keeps the profile plain without own access or without a profile', async () => {
  vi.useFakeTimers({ now });
  vi.stubGlobal('studio', {});
  await act(async () => root.render(<Header account={person({ ...own, role: 'editor' })} />));
  expect(badge()).toBeNull();
  await act(async () => root.render(<Header account={null} />));
  expect(badge()).toBeNull();
  expect(host.querySelector('button')!.getAttribute('aria-label')).toBe('Profil und Teams');
});

it('asks the team server for owners who sign in per team, and stays silent when it does not answer', async () => {
  const cloudTeamCapacity = vi.fn(async (): Promise<unknown> => ({ seats: 5, used: 1, endsAt: '2099-02-03T12:00:00.000Z' }));
  vi.stubGlobal('studio', { cloudTeamCapacity });
  const alex = { displayName: 'Alex', picture: null };
  await act(async () => root.render(<Header account={null} fallback={alex} connections={[connection(),
    connection({ workspaceId: 'guest', role: 'editor' }), connection({ workspaceId: 'mine', personal: true }),
    connection({ workspaceId: 'here', coordinatorUrl: 'http://127.0.0.1:4000' })]} />));
  expect(cloudTeamCapacity.mock.calls).toEqual([['old']]);
  expect(badge()).toBe('Cloud');
  cloudTeamCapacity.mockRejectedValue(Error('CLOUD_UNAVAILABLE'));
  await act(async () => root.render(<Header account={null} fallback={alex} connections={[connection({ workspaceId: 'next' })]} />));
  expect(cloudTeamCapacity).toHaveBeenLastCalledWith('next');
  expect(badge()).toBeNull();
});
