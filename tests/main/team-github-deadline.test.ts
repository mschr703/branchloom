import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { checkedGithubDeadlines, type GithubDeadlineChange } from '../../src/shared/team-github-deadline';

const workspaceId = randomUUID(), projectId = randomUUID(), me = randomUUID(), other = randomUUID();
const dueAt = '2027-01-06T13:05:00.000Z';
const member = { id: me, workspaceId, displayName: 'Robin', role: 'developer', revokedAt: null };
const path = '/v1/workspace/github-deadlines';

/** One saved connection. Every answer is synthetic. */
function device(answer: (request: { url: string; method: string; body: unknown }) => unknown, status = 200) {
  const connection = { workspaceId, memberId: me, coordinatorUrl: 'https://teams.example.test/cloud', credential: 'c'.repeat(43) };
  const transport = vi.fn(async (url: unknown, init: RequestInit = {}) => Response.json(answer({ url: String(url),
    method: init.method!, body: init.body && JSON.parse(String(init.body)) }), { status }));
  return { client: new TeamRemoteClient({ get: async () => connection } as never, {} as never, transport as never), transport };
}
const workspace = (extra: object, capabilities: object = { githubInvites: 1, githubDeadlines: 1 }) =>
  ({ member: { ...member, ...extra }, projects: [], protocolCapabilities: capabilities });

it('reads the own date and the offer only as the service sends them', async () => {
  expect(await device(() => workspace({ githubDue: dueAt })).client.workspace(workspaceId))
    .toMatchObject({ githubInvites: true, githubDeadlines: true, githubDue: dueAt });
  // A service from before the dates sends neither.
  const earlier = await device(() => workspace({}, { githubInvites: 1 })).client.workspace(workspaceId);
  expect(earlier).not.toHaveProperty('githubDeadlines');
  expect(earlier).not.toHaveProperty('githubDue');
  for (const githubDue of [null, 0, '', 'tomorrow', '2027-13-41T00:00:00.000Z'])
    await expect(device(() => workspace({ githubDue })).client.workspace(workspaceId)).rejects.toThrow('invalid team member');
});

it('passes the date of a member on to the roster and refuses a broken one', async () => {
  const row = { id: me, displayName: 'Robin', role: 'developer', roleRevision: 0, projectAccess: 'edit', canEditDraft: true,
    canManageTask: false, canStartAgent: false };
  const roster = (extra: object) => device(() => ({ members: [{ ...row, ...extra }, { ...row, id: other }] })).client
    .projectMembers({ workspaceId, projectId });
  const [robin, kim] = await roster({ githubDue: dueAt });
  expect(robin!.githubDue).toBe(dueAt);
  expect(kim).not.toHaveProperty('githubDue');
  await expect(roster({ githubDue: 'soon' })).rejects.toThrow('invalid team member');
});

it('sends exactly the chosen members with the date the owner saw', async () => {
  const rows = [{ memberId: other, displayName: 'Kim', role: 'editor', state: 'deadline', dueAt, seenAt: dueAt, internal: 'dropped' }];
  const { client, transport } = device(({ method, body }) => ({ members: rows, method, body }));
  const scope = { workspaceId, expectedMemberId: me };
  const { internal: _, ...kim } = rows[0]!;
  expect(await client.githubDeadlines(scope)).toEqual([kim]);
  const members = [{ memberId: other, expectedDueAt: null }];
  await client.githubDeadlines({ ...scope, change: { action: 'set', days: 14, members } });
  await client.githubDeadlines({ ...scope, change: { action: 'lift', members: [{ memberId: other, expectedDueAt: dueAt }] } });
  await client.noteGithubDeadline({ ...scope, dueAt });
  expect(transport.mock.calls.map(([url, init]) => [String(url).slice('https://teams.example.test/cloud'.length), init!.method,
    init!.body && JSON.parse(String(init!.body))])).toEqual([[path, 'GET', undefined],
    [path, 'POST', { action: 'set', days: 14, members }],
    [path, 'POST', { action: 'lift', members: [{ memberId: other, expectedDueAt: dueAt }] }],
    [path, 'POST', { action: 'seen', dueAt }]]);
});

it('sends nothing for another account or an impossible change', async () => {
  const { client, transport } = device(() => ({ members: [] }));
  const change = (value: object) => client.githubDeadlines({ workspaceId, expectedMemberId: me, change: value as GithubDeadlineChange });
  const chosen = { memberId: other, expectedDueAt: null };
  for (const value of [{ action: 'set', days: 3, members: [chosen] }, { action: 'set', days: 7, members: [] },
    { action: 'set', days: 7, members: [chosen, chosen] }, { action: 'end', members: [chosen] },
    { action: 'lift', members: [{ memberId: 'kim', expectedDueAt: null }] }, { action: 'lift', members: [{ memberId: other }] }])
    await expect(change(value)).rejects.toThrow('Invalid GitHub date');
  await expect(client.noteGithubDeadline({ workspaceId, expectedMemberId: me, dueAt: 'soon' })).rejects.toThrow('Invalid GitHub date');
  await expect(client.githubDeadlines({ workspaceId, expectedMemberId: other })).rejects.toThrow('Team account changed');
  expect(transport).not.toHaveBeenCalled();
});

it('says that the list has changed when the service refuses an outdated date', async () => {
  const { client } = device(() => ({ error: 'Access denied', githubIssue: 'deadlineChanged' }), 409);
  await expect(client.githubDeadlines({ workspaceId, expectedMemberId: me, change: { action: 'set', days: 7,
    members: [{ memberId: other, expectedDueAt: null }] } })).rejects.toThrow('Team data changed');
});

it('accepts only a complete and consistent list', () => {
  const row = { memberId: other, displayName: 'Kim', role: 'editor', state: 'open' };
  expect(checkedGithubDeadlines({ members: [row, { ...row, memberId: me, state: 'required', codePaused: true,
    github: { id: '101', login: 'kim-example', token: 'dropped' } }] }))
    .toEqual([row, { ...row, memberId: me, state: 'required', codePaused: true, github: { id: '101', login: 'kim-example' } }]);
  for (const broken of [null, {}, { members: [null] }, { members: [row, row] }, { members: [{ ...row, role: 'owner' }] },
    { members: [{ ...row, state: 'deadline' }] }, { members: [{ ...row, dueAt }] }, { members: [{ ...row, state: 'gone' }] },
    { members: [{ ...row, state: 'deadline', dueAt: 'soon' }] }, { members: [{ ...row, codePaused: false }] },
    { members: [{ ...row, github: { id: 101, login: 'kim' } }] }, { members: [{ ...row, seenAt: 1 }] }])
    expect(() => checkedGithubDeadlines(broken)).toThrow('invalid list');
});
