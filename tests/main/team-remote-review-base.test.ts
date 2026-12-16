import { randomBytes, randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import type { TeamConnectionStore } from '../../src/main/team-connection-store';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { TeamRemoteAccessDeniedError, TeamRemoteClient } from '../../src/main/team-remote-client';
import { reviewBaseMessages } from '../../src/shared/team-review-base';
import { fixture } from './team-joint-fixture';

const project = { workspaceId: randomUUID(), projectId: randomUUID() };
const memberId = randomUUID();
const pinned = { ...project, expectedMemberId: memberId };
const scope = { ...project, groupId: randomUUID(), memberId, revision: 1 };

function transport() {
  const connection = { workspaceId: project.workspaceId, memberId, coordinatorUrl: 'https://test.invalid',
    credential: randomBytes(32).toString('base64url') };
  const get = vi.fn(async () => ({ ...connection }));
  const request = vi.fn(async (_url: string, _init?: RequestInit): Promise<Response> =>
    Response.json({ ...project, proposals: [], groups: [], canManage: false, canAnalyze: false, truncated: false }));
  const remote = new TeamRemoteClient({ get } as unknown as TeamConnectionStore,
    {} as TeamJoinAttemptStore, request as unknown as typeof fetch);
  return { connection, get, request, remote };
}

it.each(['teamManagerCoordination', 'memberRunEvents', 'activeMemberRuns', 'board', 'projectMembers',
  'projectPresence', 'teamManagerSettings',
  'teamCoordination', 'analyzeTeamCoordination'] as const)(
  'pins %s to the expected member and checks the session again after the response', async (method) => {
    const { remote, request, connection } = transport();
    const cardId = randomUUID();
    const analysis = { expectedManagerId: randomUUID(), expectedManagerRevision: 7 };
    const read = (expectedMemberId: string) => {
      const input = { ...project, expectedMemberId };
      if (method === 'teamManagerSettings') return remote.teamManagerSettings(project.workspaceId, expectedMemberId);
      if (method === 'teamCoordination') return remote.teamCoordination({ ...input, cardId });
      if (method === 'analyzeTeamCoordination') return remote.analyzeTeamCoordination({ ...input, ...analysis });
      return remote[method](input);
    };
    for (const other of [randomUUID(), '']) {
      await expect(read(other)).rejects.toBeInstanceOf(TeamRemoteAccessDeniedError);
    }
    expect(request).not.toHaveBeenCalled();
    request.mockImplementationOnce(async () => {
      connection.memberId = randomUUID();
      return Response.json({ ...project, events: [], hasMore: false, runs: [], observedAt: new Date().toISOString(),
        proposals: [], groups: [], canManage: false, canAnalyze: false, truncated: false });
    });
    await expect(read(memberId)).rejects.toBeInstanceOf(TeamRemoteAccessDeniedError);
    expect(request).toHaveBeenCalledOnce();
    const [url, init] = request.mock.calls[0]!;
    expect(url).not.toContain(memberId);
    expect(init?.redirect).toBe('error');
    if (method === 'analyzeTeamCoordination') {
      expect(init?.method).toBe('POST');
      expect(JSON.parse(String(init?.body))).toStrictEqual({ workspaceId: project.workspaceId, ...analysis });
    } else {
      expect(init?.method).toBe('GET');
      expect(init?.body).toBeUndefined();
    }
  },
);

it('binds a handoff preview to the selected card and discards a response from a superseded session', async () => {
  const { remote, request, connection } = transport();
  const cardId = randomUUID();
  const read = (expectedMemberId: string) => remote.teamHandoffPreview({ ...project, cardId, expectedMemberId });
  await expect(read(randomUUID())).rejects.toBeInstanceOf(TeamRemoteAccessDeniedError);
  await expect(read('')).rejects.toThrow();
  expect(request).not.toHaveBeenCalled();
  request.mockImplementationOnce(async () => {
    connection.credential = randomBytes(32).toString('base64url');
    return Response.json({});
  });
  await expect(read(memberId)).rejects.toBeInstanceOf(TeamRemoteAccessDeniedError);
  expect(request).toHaveBeenCalledOnce();
  const [url, init] = request.mock.calls[0]!;
  expect(url).toBe(connection.coordinatorUrl + '/v1/projects/' + project.projectId + '/cards/' + cardId + '/handoff-preview');
  expect(init?.method).toBe('GET');
  expect(init?.redirect).toBe('error');
  expect(init?.body).toBeUndefined();
});

it('previews only a current predecessor reference over HTTP without exposing its note or starting the child', async () => {
  const f = await fixture(false);
  const cardId = f.inventory.input.cardId, parent = f.shop.input.cardId;
  const preview = () => f.guest.remote.teamHandoffPreview({ ...f.project, cardId, expectedMemberId: f.guestId });
  await expect(preview()).resolves.toMatchObject({ state: 'idle', entries: [] });
  await f.owner.remote.changeTeamRunOrder({ ...f.project, action: 'add', expectedMemberId: f.ownerId, confirmed: true,
    childCardId: cardId, prerequisiteCardId: parent, mutationId: randomUUID(), expectedChildRevision: 0,
    expectedPrerequisiteRevision: 0 });
  await expect(preview()).resolves.toMatchObject({ state: 'ready', entries: [{ cardId: parent, status: 'missing' }] });
  const deviceId = f.owner.device.deviceId();
  const { run, coordination } = await f.owner.remote.reserveMemberRun({ ...f.project, cardId: parent, deviceId,
    expectedRevision: 0, mutationId: randomUUID(), coordinationVersion: 1 });
  const target = { ...f.project, deviceId, runId: run.id };
  await f.owner.remote.claimMemberRun({ ...target, coordination });
  await f.owner.remote.reportMemberRun({ ...target, state: 'running' });
  const text = 'Use the shared inventory field.';
  const { group } = await f.owner.remote.postTeamCoordination({ ...target, cardId: parent, groupId: f.request.groupId,
    revision: f.request.revision, mutationId: randomUUID(), kind: 'note', text });
  const note = group!.messages.at(-1)!;
  await expect(preview()).resolves.toMatchObject({ state: 'blocked', entries: [{ cardId: parent, status: 'blocked' }] });
  await f.owner.remote.reportMemberRun({ ...target, state: 'succeeded', exitCode: 0, changedPaths: ['shop.json'] });
  const events = () => f.guest.remote.memberRunEvents({ ...f.project, expectedMemberId: f.guestId });
  const before = await events();
  await expect(preview()).resolves.toStrictEqual({
    projectId: f.project.projectId, cardId, groupId: f.request.groupId, groupRevision: f.request.revision,
    lastMessageId: note.id, messageCount: 1, state: 'ready', entries: [{
      cardId: parent, status: 'current', runId: run.id, messageId: note.id, createdAt: note.createdAt,
      limit: expect.any(Number), characters: text.length,
    }],
  });
  await expect(events()).resolves.toStrictEqual(before);
}, 20_000);

it('rejects history for another session, partial sources and unconfirmed project references', async () => {
  const { remote, request, connection } = transport();
  const source = () => ({ cardId: randomUUID(), runId: randomUUID() });
  const entry = { sources: [source(), source()], groupId: randomUUID(), groupRevision: 7,
    revision: 3, commit: 'e'.repeat(40), adoptedAt: new Date().toISOString() };
  const reply = { projectId: project.projectId, entries: [entry], truncated: false };
  for (const other of [randomUUID(), '']) await expect(remote.reviewBaseHistory({ ...pinned, expectedMemberId: other })).rejects.toThrow();
  expect(request).not.toHaveBeenCalled();
  request.mockResolvedValueOnce(Response.json({ ...reply, extra: 'unexpected', entries: [{ ...entry, path: 'input.txt',
    sources: entry.sources.map(item => ({ ...item, details: 'not shared' })) }] }));
  await expect(remote.reviewBaseHistory(pinned)).resolves.toStrictEqual(reply);
  expect(request.mock.calls[0]?.[0]).toMatch(/\/review-bases$/);
  expect(request.mock.calls[0]?.[0]).not.toContain(memberId);
  expect(request.mock.calls[0]?.[1]?.method).toBe('GET');
  expect(request.mock.calls[0]?.[1]?.body).toBeUndefined();
  const entries = Array.from({ length: 20 }, (_, i) => ({ ...entry, revision: 22 - i, commit: 'a'.repeat(64),
    groupId: randomUUID(), sources: [source(), source()] }));
  const full = { ...reply, entries, truncated: true };
  request.mockResolvedValueOnce(Response.json(full));
  await expect(remote.reviewBaseHistory(pinned)).resolves.toStrictEqual(full);
  for (const invalid of [{ projectId: randomUUID() }, { entries: [entry, entry] }, { truncated: true },
    { entries: [entry, { ...entry, revision: 4 }] }, { entries: [...entries, { ...entry, revision: 2 }] },
    ...[{ revision: 1 }, { revision: 2.5 }, { sources: [source()] }, { sources: Array.from({ length: 9 }, source) },
      { sources: [source(), { ...source(), cardId: 'not-a-card' }] },
      { sources: [source(), { runId: randomUUID() }] }, { sources: [source(), { cardId: randomUUID() }] },
      { sources: [source(), { ...source(), runId: 'unknown' }] }, { sources: undefined },
      { sources: [{ ...source(), cardId: memberId }, { ...source(), cardId: memberId.toUpperCase() }] },
      { sources: [{ ...source(), runId: memberId }, { ...source(), runId: memberId.toUpperCase() }] },
      { groupId: 'other' }, { groupId: undefined }, { groupRevision: 0 }, { groupRevision: 1.5 }, { groupRevision: undefined },
      { adoptedAt: null }, { adoptedAt: '2026-03-01' }, { adoptedAt: '2026-02-31T12:00:00.000Z' },
      { commit: 'a'.repeat(39) }, { commit: 'z'.repeat(40) }, { commit: '0'.repeat(40) }, { commit: 'A'.repeat(64) }]
      .map(value => ({ entries: [{ ...entry, ...value }] }))]) {
    request.mockResolvedValueOnce(Response.json({ ...reply, ...invalid }));
    await expect(remote.reviewBaseHistory(pinned), JSON.stringify(invalid)).rejects.toThrow();
  }
  request.mockImplementationOnce(async () => {
    connection.memberId = randomUUID();
    return Response.json(reply);
  });
  await expect(remote.reviewBaseHistory(pinned)).rejects.toBeInstanceOf(TeamRemoteAccessDeniedError);
});

it('also refuses a replaced session for the same member before sending or returning a manager overview', async () => {
  const { remote, get, request, connection } = transport();
  await expect(remote.teamManagerCoordination(pinned)).resolves.toMatchObject(project);
  request.mockClear();
  get.mockResolvedValueOnce({ ...connection }).mockResolvedValueOnce({ ...connection, coordinatorUrl: 'https://changed.invalid' });
  await expect(remote.teamManagerCoordination(pinned)).rejects.toBeInstanceOf(TeamRemoteAccessDeniedError);
  expect(request).not.toHaveBeenCalled();
  request.mockImplementationOnce(async () => {
    connection.credential = randomBytes(32).toString('base64url');
    return Response.json({ ...project, proposals: [], groups: [], canManage: false, canAnalyze: false, truncated: false });
  });
  await expect(remote.teamManagerCoordination(pinned)).rejects.toBeInstanceOf(TeamRemoteAccessDeniedError);
  expect(request).toHaveBeenCalledOnce();
});

it('limits review status replies, permits the separate staging payload, and discards it on a session change', async () => {
  const { remote, request, connection } = transport();
  const actor = await remote.checkoutSession(scope.workspaceId);
  const bytes = 'x'.repeat(20_000);
  const command = { action: 'stage-review-base', deviceId: randomUUID() };
  request.mockImplementation(async () => Response.json({ bytes }));
  await expect(remote.jointResult(scope, { action: 'review-base' }, actor)).rejects.toThrow('too large');
  await expect(remote.jointResult(scope, command, actor)).resolves.toEqual({ bytes });
  expect(JSON.parse(String(request.mock.calls[1]![1]?.body))).toStrictEqual({ ...command, ...scope });
  request.mockImplementationOnce(async () => {
    connection.credential = randomBytes(32).toString('base64url');
    return Response.json({ bytes });
  });
  await expect(remote.jointResult(scope, command, actor)).rejects.toBeInstanceOf(TeamRemoteAccessDeniedError);
  await expect(remote.jointResult(scope, command, actor)).rejects.toBeInstanceOf(TeamRemoteAccessDeniedError);
  expect(request).toHaveBeenCalledTimes(3);
});

it('distinguishes an active run, an unsupported coordinator and denied delivery without disclosing raw responses', async () => {
  const { remote, request } = transport();
  const actor = await remote.checkoutSession(scope.workspaceId);
  for (const [status, message] of [[424, reviewBaseMessages.active], [403, reviewBaseMessages.denied],
    [401, reviewBaseMessages.denied], [404, reviewBaseMessages.legacy], [501, reviewBaseMessages.legacy]] as const) {
    request.mockResolvedValueOnce(Response.json({ error: 'Do not display this response' }, { status }));
    await expect(remote.jointResult(scope, { action: 'stage-review-base' }, actor)).rejects.toThrowError(new Error(message));
  }
  request.mockResolvedValueOnce(Response.json({}, { status: 403 }));
  await expect(remote.jointResult(scope, { action: 'status' }, actor)).rejects.toBeInstanceOf(TeamRemoteAccessDeniedError);
});

it('allows delivery and activation only on the recipient device recorded for the approved run', async () => {
  const f = await fixture();
  const { owner, guest, project: { workspaceId } } = f;
  const { fingerprint } = await f.both();
  const [ownerSession, guestSession, overview] = await Promise.all([
    owner.remote.checkoutSession(workspaceId), guest.remote.checkoutSession(workspaceId), owner.local.overview(f.request),
  ]);
  // Only test the protocol here. The checkout tests independently exercise actual Git objects.
  const report = { fingerprint, commit: 'a'.repeat(overview.baseCommit.length), selection: overview.selection, confirmed: true as const };
  await owner.remote.jointResult(f.request, { ...report, action: 'publish', checkedAt: new Date().toISOString(),
    reproducible: true, outcome: 'fields-passed' }, ownerSession);
  for (const [user, contribution] of [[owner, f.shop], [guest, f.inventory]] as const) {
    await user.local.branchConsent({ ...contribution.input, ...report, expectedRevision: 0, grant: true });
  }
  const guestId = guest.device.deviceId();
  const ownerId = owner.device.deviceId();
  const ownerRequest = (action: string, fields: Record<string, unknown> = {}) =>
    owner.remote.jointResult(f.request, { ...report, action, deviceId: ownerId, ...fields }, ownerSession);
  const guestRequest = (action: string, fields: Record<string, unknown> = {}) =>
    guest.remote.jointResult(f.guestRequest, { ...report, action, deviceId: guestId, ...fields }, guestSession);
  const target = { ...f.guestRequest, ...report };
  const wrongDevice = vi.spyOn(guest.device, 'deviceId').mockReturnValue(ownerId);
  try {
    // The local service must ignore any renderer-supplied device ID.
    const withForgedDevice = { ...target, deviceId: guestId };
    await expect(guest.local.reviewBaseSharing(withForgedDevice)).resolves.toBeNull();
  } finally { wrongDevice.mockRestore(); }
  await expect(guestRequest('review-base', { deviceId: ownerId })).resolves.toMatchObject({ sharing: null });
  const first = await owner.local.reviewBaseSharing({ ...f.request, ...report });
  await ownerRequest('review-base-consent', { grant: true, expectedRevision: 0, seal: first!.seal });
  const second = await guest.local.reviewBaseSharing(target);
  const grant = { grant: true, expectedRevision: 0, seal: second!.seal };
  await expect(guestRequest('review-base-consent', { ...grant, deviceId: ownerId })).rejects.toThrow(reviewBaseMessages.denied);
  await guestRequest('review-base-consent', grant);
  const { seal } = (await guest.local.reviewBaseSharing(target))!;
  await expect(ownerRequest('stage-review-base', { seal })).rejects.toThrow(reviewBaseMessages.denied);
  await expect(guestRequest('stage-review-base', { seal, deviceId: ownerId })).rejects.toThrow(reviewBaseMessages.denied);
  const delivery = await guestRequest('stage-review-base', { seal }) as { stageId: string };
  expect(delivery).toMatchObject({ contributions: [
    { runId: f.shop.run.id }, { runId: f.inventory.run.id },
  ] });
  const { stageId } = delivery;
  await expect(guestRequest('review-base-ready', { seal, stageId, deviceId: ownerId })).rejects.toThrow(reviewBaseMessages.denied);
  await expect(guestRequest('review-base-ready', { seal, stageId: randomUUID() })).rejects.toThrow();
  expect((await guest.local.reviewBaseSharing(target))?.staged).toBe(false);
  await guestRequest('review-base-ready', { seal, stageId });
  const { proof, baseRevision } = await ownerRequest('review-base') as { proof: string; baseRevision: number };
  const history = () => guest.remote.reviewBaseHistory({ workspaceId, projectId: f.project.projectId,
    expectedMemberId: f.guestRequest.memberId });
  await expect(history()).resolves.toStrictEqual({ projectId: f.project.projectId, entries: [], truncated: false });
  await ownerRequest('promote-base', { proof, expectedRevision: baseRevision });
  const activate = { stageId, seal, expectedRevision: baseRevision + 1 };
  const saved = await history();
  const sources = [f.shop.input, f.inventory.input].map(({ cardId, runId }) => ({ cardId, runId }));
  expect(saved).toStrictEqual({ projectId: f.project.projectId, truncated: false, entries: [{
    revision: activate.expectedRevision, commit: report.commit, adoptedAt: expect.any(String),
    groupId: f.request.groupId, groupRevision: f.request.revision, sources: expect.arrayContaining(sources),
  }] });
  expect(saved.entries[0]?.sources).toHaveLength(2);
  await expect(guestRequest('review-base-active', { ...activate, deviceId: ownerId })).rejects.toThrow();
  await expect(guestRequest('review-base-active', { ...activate, stageId: randomUUID() })).rejects.toThrow();
  await expect(guestRequest('review-base-active', activate)).resolves.toMatchObject({
    ...f.guestRequest, commit: report.commit, stageId, seal, baseRevision: activate.expectedRevision,
  });
}, 20_000);

it('forwards the optional member guard and only the named review actions across preload', async () => {
  const invoke = vi.fn().mockResolvedValue(null);
  const exposeInMainWorld = vi.fn();
  vi.doMock('electron', () => ({ contextBridge: { exposeInMainWorld }, ipcRenderer: { invoke, on: vi.fn() } }));
  try {
    await import('../../src/main/preload');
    const [name, api] = exposeInMainWorld.mock.calls[0]!;
    expect(name).toBe('studio');
    expect(api.jointResult).toBeUndefined();
    for (const method of ['teamBoard', 'teamManagerCoordination', 'teamMemberRunEvents', 'teamActiveMemberRuns',
      'teamCoordination', 'analyzeTeamCoordination', 'reviewBaseHistory', 'teamProjectMembers', 'teamProjectPresence']) {
      await api[method](pinned);
      expect(invoke).toHaveBeenLastCalledWith('studio:' + method, pinned);
    }
    await api.teamManagerSettings(project.workspaceId, memberId);
    expect(invoke).toHaveBeenLastCalledWith('studio:teamManagerSettings', project.workspaceId, memberId);
    const target = { ...pinned, cardId: randomUUID() };
    await api.teamHandoffPreview(target);
    expect(invoke).toHaveBeenLastCalledWith('studio:teamHandoffPreview', target);
    for (const method of ['reviewBaseSharing', 'setReviewBaseSharing', 'stageReviewBase', 'prepareReviewBase',
      'promoteReviewBase', 'useLocalReviewBase']) {
      await api[method](scope);
      expect(invoke).toHaveBeenLastCalledWith('studio:' + method, scope);
    }
  } finally { vi.doUnmock('electron'); }
});
