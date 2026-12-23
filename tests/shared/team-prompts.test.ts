import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { checkedTeamPromptInput, checkedTeamPromptLibrary, checkedTeamPromptRequest,
  type TeamPromptEntry, type TeamPromptRequest } from '../../src/shared/team-prompts';

const scope = { projectId: randomUUID(), workspaceId: randomUUID(), expectedMemberId: randomUUID() };
const mutation = { confirmed: true, mutationId: randomUUID() } as const;
const prompt = { name: 'Check the route', icon: 'check', message: 'Review {project} and {card}.\n{selection}' } as const;
const local = { ...scope, operation: { ...mutation, action: 'propose', id: randomUUID(), revision: randomUUID() } };
const remote = { ...scope, operation: { ...mutation, action: 'propose', prompt } } as const;
const read = { ...scope, operation: { action: 'read' } } as const;
const entry: TeamPromptEntry = { id: randomUUID(), revision: 1, prompt, authorId: scope.expectedMemberId, state: 'pending' };
const library = { projectId: scope.projectId, workspaceId: scope.workspaceId, memberId: scope.expectedMemberId,
  entries: [entry], canPublish: false, receipt: null };
const receipt = { mutationId: mutation.mutationId, repeated: false };

it('keeps the saved selection and the anonymous template body in separate protocols', () => {
  expect(checkedTeamPromptInput(local)).toEqual(local);
  expect(checkedTeamPromptRequest(remote)).toEqual(remote);
  expect(() => checkedTeamPromptInput(remote)).toThrow();
  expect(() => checkedTeamPromptRequest(local)).toThrow();
  expect(checkedTeamPromptInput(read)).toEqual(read);
  expect(checkedTeamPromptRequest(read)).toEqual(read);
  for (const extra of [{ confirmed: false }, { mutationId: 'stale' }, { revision: null }, { values: {} }, { favorite: true }]) {
    expect(() => checkedTeamPromptInput({ ...local, operation: { ...local.operation, ...extra } })).toThrow();
    expect(() => checkedTeamPromptRequest({ ...remote, operation: { ...remote.operation, ...extra } })).toThrow();
  }
});

it('bounds all fields before storage without breaking unicode or the supported placeholders', () => {
  const request = (change: object) => checkedTeamPromptRequest({ ...scope,
    operation: { ...remote.operation, prompt: { ...prompt, ...change } } });
  expect(request({ name: '東京 🧭' }).operation).toMatchObject({ prompt: { name: '東京 🧭' } });
  for (const bad of [{ name: '' }, { name: '\ud800' }, { name: 'a'.repeat(61) }, { name: '{project}' },
    { name: 'A\u202eB' }, { message: 'unknown {path}' }, { message: 'x'.repeat(601) }, { icon: 'unexpected' },
    { message: '\0' }, { id: randomUUID() }, { favorite: false }, { values: { selection: 'private' } }])
    expect(() => request(bad)).toThrow();
});

it('requires explicit decisions bound to an entry and a positive revision', () => {
  for (const action of ['publish', 'decline', 'withdraw', 'remove']) {
    const operation = { ...mutation, action, id: entry.id, revision: 1 };
    const decision = { ...scope, operation };
    expect(checkedTeamPromptInput(decision)).toEqual(checkedTeamPromptRequest(decision));
    for (const bad of [{ revision: -1 }, { revision: 1.5 }, { revision: 0 }, { revision: '1' },
      { confirmed: null }, { action: 'approve-all' }, { id: 'foreign' }, { prompt }]) {
      const value = { ...scope, operation: { ...operation, ...bad } };
      expect(() => checkedTeamPromptRequest(value)).toThrow();
      expect(() => checkedTeamPromptInput(value)).toThrow();
    }
  }
});

it('rejects mismatched libraries, private proposals of another member and unrequested receipts', () => {
  expect(checkedTeamPromptLibrary(library, read)).toEqual(library);
  const other = { ...entry, authorId: randomUUID() };
  expect(checkedTeamPromptLibrary({ ...library, canPublish: true, entries: [other] }, read).entries).toEqual([other]);
  for (const bad of [{ workspaceId: randomUUID() }, { memberId: randomUUID() }, { projectId: randomUUID() },
    { entries: [entry, entry] }, { entries: [other] }, { entries: [{ ...entry, state: 'unknown' }] },
    { entries: [{ ...entry, prompt: { ...prompt, favorite: true } }] }, { canPublish: 'true' }, { receipt },
    { entries: Array.from({ length: 9 }, () => ({ ...entry, id: randomUUID() })) }])
    expect(() => checkedTeamPromptLibrary({ ...library, ...bad }, read)).toThrow();
});

it('checks the actual change behind each new receipt and accepts current state on replay', () => {
  const approve: TeamPromptRequest = { ...scope, operation: { ...mutation, action: 'publish', id: entry.id, revision: 1 } };
  const reviewed = { ...library, canPublish: true, receipt };
  const published = { ...entry, revision: 2, state: 'published' };
  const result = { ...reviewed, entries: [published] };
  expect(checkedTeamPromptLibrary(result, approve)).toEqual(result);
  expect(() => checkedTeamPromptLibrary(reviewed, approve)).toThrow();
  expect(() => checkedTeamPromptLibrary({ ...result, entries: [{ ...published, revision: 1 }] }, approve)).toThrow();
  expect(() => checkedTeamPromptLibrary({ ...library, entries: [], receipt }, remote)).toThrow();
  expect(() => checkedTeamPromptLibrary({ ...library, receipt: { ...receipt, mutationId: randomUUID() } }, remote)).toThrow();
  expect(() => checkedTeamPromptLibrary({ ...library, receipt }, {
    ...scope, operation: { ...mutation, action: 'withdraw', id: entry.id, revision: 1 },
  })).toThrow();
  const replay = { ...reviewed, entries: [], receipt: { ...receipt, repeated: true } };
  expect(checkedTeamPromptLibrary(replay, approve)).toEqual(replay);
});

const published: TeamPromptEntry = { ...entry, state: 'published', revision: 2 };
const replay = { ...library, canPublish: true, receipt: { ...receipt, repeated: true } };
const decision = (action: 'publish' | 'decline' | 'withdraw' | 'remove', revision = action === 'remove' ? 2 : 1): TeamPromptRequest =>
  ({ ...scope, operation: { ...mutation, action, id: entry.id, revision } });

it('allows replay after publication or later removal, but never a return to pending', () => {
  const approval = decision('publish');
  for (const entries of [[published], [], [{ ...entry, id: randomUUID() }]]) {
    const response = { ...replay, entries };
    expect(checkedTeamPromptLibrary(response, approval)).toEqual(response);
  }
  expect(() => checkedTeamPromptLibrary(replay, approval)).toThrow();
  expect(() => checkedTeamPromptLibrary({ ...replay, entries: [] }, decision('publish', 2))).toThrow();
});

it.each(['decline', 'withdraw', 'remove'] as const)('never restores the original ID on a repeated %s', action => {
  const request = decision(action);
  for (const current of [entry, published]) {
    expect(() => checkedTeamPromptLibrary({ ...replay, entries: [current] }, request)).toThrow();
  }
  const next = { ...replay, entries: [{ ...entry, id: randomUUID() }] };
  expect(checkedTeamPromptLibrary(next, request)).toEqual(next);
  expect(() => checkedTeamPromptLibrary(next, decision(action, action === 'remove' ? 1 : 2))).toThrow();
});

it('uses current reviewer permissions on retries and still permits authors to replay their own actions', () => {
  const reader = { ...replay, entries: [], canPublish: false };
  for (const action of ['publish', 'decline', 'remove'] as const)
    expect(() => checkedTeamPromptLibrary(reader, decision(action))).toThrow();
  for (const canPublish of [false, true]) {
    const response = { ...reader, canPublish };
    expect(checkedTeamPromptLibrary(response, decision('withdraw'))).toEqual(response);
    for (const entries of [[entry], [published], []]) {
      const current = { ...response, entries };
      expect(checkedTeamPromptLibrary(current, remote)).toEqual(current);
    }
  }
});

it.each([['pending', 2], ['published', 1], ['published', 3]] as const)(
  'rejects an impossible %s revision %i even on reads and proposal retries', (state, revision) => {
    const entries = [{ ...entry, state, revision }];
    expect(() => checkedTeamPromptLibrary({ ...library, entries }, read)).toThrow();
    expect(() => checkedTeamPromptLibrary({ ...replay, entries }, remote)).toThrow();
  });
