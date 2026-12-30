import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import type { TeamConnectionStore } from '../../src/main/team-connection-store';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { setCardRunDependencies } from '../../src/main/parallel-runs';
import { currentMemberEvidence } from '../../src/main/team-run-gate';
import { hasSupersededInput } from '../../src/main/team-run-handoff';
import { revokeTeamMember, teamMemberHasProjectCapability } from '../../src/main/team-workspace';
import { hostedProject } from './agent-context-fixture';
import { withdrawnInput } from './input-renewal-fixture';
import { checkedTeamCardRelease, checkedTeamCardReleaseResult, TEAM_RELEASE_BYTES, TEAM_RELEASE_INVALID } from '../../src/shared/team-card-releases';

const child = randomUUID(), token = 'a'.repeat(64);
const request = { workspaceId: randomUUID(), projectId: randomUUID(), expectedMemberId: randomUUID(),
  cardId: randomUUID(), expectedRevision: 0, cardIds: [child], released: true };
const inspect = { ...request, renewal: { action: 'inspect' as const } };
const approve = { ...request, renewal: { action: 'approve' as const, token } };
const answer = { cardId: request.cardId, cardIds: [child], released: true, free: [] as string[] };
const renewal = { token, commit: 'b'.repeat(40), revision: 2, paths: ['src/route.ts'] };

it('allows exactly one next card and keeps inspection distinct from approval', () => {
  expect(checkedTeamCardRelease(inspect)).toEqual(inspect);
  expect(checkedTeamCardRelease(approve)).toEqual(approve);
  for (const input of [inspect, approve]) {
    for (const change of [{ released: false }, { cardIds: [] }, { cardIds: [child, randomUUID()] },
      { cardIds: [request.cardId.toUpperCase()] }, { commit: renewal.commit }])
      expect(() => checkedTeamCardRelease({ ...input, ...change })).toThrow(TEAM_RELEASE_INVALID);
  }
  for (const extra of [undefined, null, [], {}, { action: 'release' }, { action: 'approve' },
    { action: 'inspect', token }, { ...approve.renewal, paths: renewal.paths },
    ...[undefined, null, token.toUpperCase(), token.slice(1), token + '0', 'z'.repeat(64)].map(token => ({ action: 'approve', token }))])
    expect(() => checkedTeamCardRelease({ ...request, renewal: extra })).toThrow(TEAM_RELEASE_INVALID);
});

it('accepts a complete inspection only for its request and never as an ordinary release receipt', () => {
  const preview = { ...answer, renewal };
  for (const commit of [renewal.commit, 'c'.repeat(64)]) {
    const result = { ...answer, renewal: { ...renewal, commit } };
    const checked = checkedTeamCardReleaseResult(result, inspect);
    expect(checked).toEqual(result);
    expect(checked.renewal?.paths).not.toBe(result.renewal.paths);
  }
  for (const invalid of [answer, { ...preview, renewal: undefined }, { ...preview, free: [child] },
    { ...preview, cardIds: [randomUUID()] }, { ...preview, revision: 2 }, { ...preview, released: false }])
    expect(() => checkedTeamCardReleaseResult(invalid, inspect)).toThrow(TEAM_RELEASE_INVALID);
  for (const input of [request, approve]) {
    expect(() => checkedTeamCardReleaseResult(preview, input)).toThrow(TEAM_RELEASE_INVALID);
    for (const free of [[], [child]]) expect(checkedTeamCardReleaseResult({ ...answer, free }, input)).toEqual({ ...answer, free });
  }
});

it('rejects invalid bases, ambiguous files and incomplete or expanded proofs', () => {
  const wrong = [
    { other: true }, { token: token.toUpperCase() }, { token: token.slice(1) }, { token: undefined },
    ...['', 'a'.repeat(48), 'b'.repeat(65), 'F'.repeat(40), '0'.repeat(40), '0'.repeat(64)].map(commit => ({ commit })),
    ...[0, 1, 2.5, '2', Number.MAX_SAFE_INTEGER + 1].map(revision => ({ revision })),
    ...[null, [], [null], [''], ['../x'], ['/x'], ['a//b'], ['a/.Git/config'], ['a\\b'], ['a:b'],
      ['a'.repeat(301)], ['x', 'x'], ['Route', 'route'], ['é.ts', 'e\u0301.ts'],
      Array.from({ length: 101 }, (_, index) => String(index))].map(paths => ({ paths })),
  ];
  for (const change of wrong)
    expect(() => checkedTeamCardReleaseResult({ ...answer, renewal: { ...renewal, ...change } }, inspect)).toThrow(TEAM_RELEASE_INVALID);
});

it('transports all 100 paths on inspection and rejects the same oversized response on approval', async () => {
  const paths = Array.from({ length: 100 }, (_, index) => String(index).padStart(3, '0') + '/' + '路'.repeat(296));
  const result = { ...answer, renewal: { ...renewal, paths } };
  const raw = JSON.stringify(result);
  expect(Buffer.byteLength(raw)).toBeGreaterThan(TEAM_RELEASE_BYTES);
  const connection = { workspaceId: request.workspaceId, memberId: request.expectedMemberId,
    coordinatorUrl: 'http://127.0.0.1:8123', credential: randomUUID() };
  const sent: unknown[] = [];
  let response = raw;
  const client = new TeamRemoteClient({ get: async () => connection } as unknown as TeamConnectionStore,
    {} as TeamJoinAttemptStore, async (_target, init) => {
      sent.push(JSON.parse(String(init?.body)));
      return new Response(response, { headers: { 'Content-Type': 'application/json' } });
    });
  await expect(client.releaseTeamCards(inspect)).resolves.toEqual(result);
  response = JSON.stringify(answer) + ' '.repeat(TEAM_RELEASE_BYTES);
  await expect(client.releaseTeamCards(approve)).rejects.toThrow();
  response = JSON.stringify(answer);
  await expect(client.releaseTeamCards(approve)).resolves.toEqual(answer);
  expect(sent).toEqual([inspect, approve, approve]);
});

it.each(['departure', 'withdrawal', 'departure after QA'] as const)('reviews the adopted files without restoring the author (%s)', async reason => {
  const f = await hostedProject('a'.repeat(40), undefined, 'corrections');
  const next = f.create('Use the route'), sibling = f.create('Use the route separately');
  for (const cardId of [next, sibling]) setCardRunDependencies(f.store, { cardId, prerequisiteCardIds: [f.card] });
  const { grant, gate, review, inspect, approve, finish, reserve } = await withdrawnInput(f, f.card, next, undefined, true);
  const { manifest } = (await f.client().memberResults(f.scope()))[0]!;
  // A marker for a private reference in the old run, never an input for this one.
  const source = randomUUID();
  f.store.db.prepare('INSERT INTO run_reference_access(run_id, member, source_id) VALUES (?,1,?)').run(manifest.runId, source);
  const leave = () => revokeTeamMember(f.store.db, f.developer.credential, f.developer.id);
  if (reason === 'departure') leave();
  else grant(false);
  expect(gate().canStart).toBe(false);
  await expect(inspect()).rejects.toThrow();
  await review();
  let proof = await inspect();
  if (reason === 'departure after QA') {
    const old = proof.token;
    leave();
    await expect(approve(old)).rejects.toThrow();
    await expect(inspect()).rejects.toThrow();
    await expect(reserve(next)).rejects.toThrow();
    await review();
    proof = await inspect();
    expect(proof.token).not.toBe(old);
    await expect(approve(old)).rejects.toThrow();
  }
  expect(proof).toMatchObject({ commit: manifest.headCommit, revision: 2, paths: ['src/route.ts'] });
  await expect(reserve(next)).rejects.toThrow();
  await expect(approve(proof.token)).resolves.toMatchObject({ free: [next] });
  await f.restart('project');
  expect(gate(sibling).canStart).toBe(false);
  const { run } = await finish(next);
  expect(run.task?.predecessors).toMatchObject([{ cardId: f.card, done: 'confirmed', notes: null, git: null,
    code: { commit: manifest.headCommit, reason: null }, reviewed: { revision: 2, paths: ['src/route.ts'] } }]);
  expect(run.task?.predecessors?.[0]).not.toHaveProperty('correction');
  expect(f.store.db.prepare('SELECT predecessor_id FROM team_member_prerequisites WHERE run_id=? AND card_id=?')
    .pluck().get(run.id, f.card)).toBeNull();
  expect(f.store.db.prepare('SELECT 1 FROM run_reference_access WHERE run_id=? AND source_id=?').get(run.id, source)).toBeUndefined();
  expect(hasSupersededInput(f.store.db, run.id)).toBe(false);
  expect(teamMemberHasProjectCapability(f.store.db, f.developer.id, f.projectId, 'share_result')).toBe(false);
  expect(currentMemberEvidence(f.store, f.projectId, [{ id: manifest.runId, cardId: f.card }], true)).toBe(false);
  expect((await f.client().teamAgentBase(f.scope())).correctionSource).toBeUndefined();
  expect((await f.raw('/member-results/' + manifest.transferId + '/package')).ok).toBe(false);
  if (reason === 'withdrawal') {
    f.store.db.prepare('UPDATE run_reference_access SET withdrawn=1 WHERE run_id=? AND source_id=?').run(manifest.runId, source);
    expect(gate().canStart).toBe(false);
    await expect(inspect()).rejects.toThrow();
    await expect(approve(proof.token)).rejects.toThrow();
  }
});
