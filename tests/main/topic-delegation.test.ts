import { expect, it } from 'vitest';
import { decideForTeam, readTeamDecisions } from '../../src/main/team-decisions';
import { validTopicChange, type DecisionTopicChange } from '../../src/shared/team-decision-topics';
import { testedDetail } from '../../src/shared/topic-delegation';
import { fixture } from './team-joint-fixture';

async function verified() {
  const point = { unit: 'stud' as const, x: 31, y: 1, z: 8, heading: 90, width: 5, height: 6 };
  const f = await fixture(true, undefined, { point, measure: async (group, id) =>
    JSON.stringify({ ...point, heading: group.check!.mappingCardId === id ? 90 : 270 }) });
  await f.checkout();
  const build = await f.both(), result = await f.owner.local.build(build);
  const target = { ...build, commit: result.commit };
  const scope = { ...f.project, memberId: f.ownerId };
  const act = (change: DecisionTopicChange, member = f.owner) => decideForTeam(member.store.db, member.remote,
    { ...scope, memberId: member.memberId, action: 'topic', change });
  const read = () => readTeamDecisions(f.owner.store.db, f.owner.remote, scope);
  const overview = async () => (await f.owner.remote.teamManagerCoordination({ ...f.project, expectedMemberId: f.ownerId })).groups[0]!;
  expect(testedDetail(await overview())).toBeUndefined();
  const reviewed = await f.owner.local.check({ ...target, action: 'manual', witnessed: true,
    steps: [{ state: 'passed', expected: 'Reach the station', observed: 'Reached the station' }] });
  await f.owner.local.publish(target);
  await f.owner.local.setCheckStatus({ ...target, action: 'share-checks', expectedRevision: 0, reviewed: reviewed.localChecks! });
  const detail = testedDetail(await overview())!;
  expect(detail.commit).toBe(result.commit);
  const grant = { kind: 'assign' as const, topic: 'Rails', previous: null, members: [f.ownerId, f.guestId].map(id => ({ id, roleRevision: 0 })),
    delegation: { now: true, minutes: 1 } };
  const rule = (await act(grant)).topics!.rules[0]!;
  expect(rule.delegation).toEqual(grant.delegation);
  const open = (timing: 'now' | 'later' | 'ask') => act({ kind: 'detail', rule: rule.id, detail, timing });
  const due = (id: string) => act({ kind: 'settle', id });
  return { ...f, act, open, due, detail, rule, grant, read, target };
}

it('records only the exact, tested draft after advance permission and requires no second confirmation', async () => {
  const f = await verified();
  const command = { kind: 'detail', rule: f.rule.id, detail: f.detail, timing: 'now' } as const;
  expect(validTopicChange({ ...command, options: ['Delete', 'Publish'] })).toBe(false);
  await expect(f.act(command, f.guest)).rejects.toThrow();
  await expect(f.act({ ...command, detail: { ...f.detail, commit: 'a'.repeat(40) } })).rejects.toThrow();
  const next = await f.open('now');
  expect(next.current).toHaveLength(1);
  expect(next.current[0]?.what).toContain('Im Entwurf beibehalten');
  expect(next.current[0]?.why).toContain(f.detail.commit.slice(0, 12));
  expect(next.current[0]?.cards).toHaveLength(2);
  expect(next.topics!.questions[0]!.deadline?.state).toBe('managed');
  await expect(f.open('now')).rejects.toThrow();
});

it('does not answer early and serializes the manager with a competing reply from the other person', async () => {
  const f = await verified(), next = await f.open('later');
  const q = next.topics!.questions[0]!;
  expect(q.deadline?.state).toBe('pending');
  f.advance(59_999);
  await expect(f.due(q.id)).rejects.toThrow();
  f.advance(1);
  const [delivered, human] = await Promise.all([f.due(q.id), f.act({ kind: 'answer', id: q.id, option: 1 }, f.guest)]);
  expect(delivered.current).toHaveLength(1);
  expect(human.outcome?.id).toBe(delivered.current[0]!.id);
  expect((await f.read()).current).toHaveLength(1);
});

it.each(['wait', 'object'] as const)('leaves the answer with people after %s', async reason => {
  const f = await verified(), next = await f.open('later'), id = next.topics!.questions[0]!.id;
  f.advance(60_001);
  expect((await f.read()).topics!.questions[0]!.deadline).toMatchObject({ state: 'delivery', remaining: 0 });
  await expect(f.act({ kind: 'settle', id }, f.guest)).rejects.toThrow();
  await f.act({ kind: 'wait', id, reason }, f.guest);
  expect((await f.due(id)).current).toEqual([]);
  expect((await f.read()).topics!.questions[0]!.deadline?.state).toBe(reason);
  await f.act({ kind: 'retire', id });
  await expect(f.open('now')).rejects.toThrow();
  await expect(f.open('later')).rejects.toThrow();
  const reassigned = await f.act({ ...f.grant, previous: f.rule.id });
  const rule = reassigned.topics!.rules[0]!.id;
  await expect(f.act({ kind: 'detail', rule, timing: 'now', detail: f.detail })).rejects.toThrow();
  const manual = await f.act({ kind: 'detail', rule, timing: 'ask', detail: f.detail });
  const fresh = manual.topics!.questions[0]!;
  expect(fresh.deadline).toMatchObject({ state: 'ask', due: null });
  expect((await f.due(fresh.id)).current).toEqual([]);
  expect((await f.act({ kind: 'answer', id: fresh.id, option: 1 }, f.guest)).current).toHaveLength(1);
});

it('does not turn a missed deadline into an approval when the manager returns', async () => {
  const f = await verified(), next = await f.open('later'), id = next.topics!.questions[0]!.id;
  f.advance(60_001);
  expect((await f.read()).topics!.questions[0]!.deadline).toMatchObject({ state: 'delivery', remaining: 0 });
  f.advance(61_000);
  await expect(f.due(id)).rejects.toThrow();
  expect((await f.read()).topics!.questions[0]!.deadline?.state).toBe('expired');
  expect((await f.read()).current).toEqual([]);
  f.advance(-61_000);
  expect((await f.read()).topics!.questions[0]!.deadline?.state).toBe('expired');
  expect((await f.due(id)).current).toEqual([]);
  expect((await f.act({ kind: 'answer', id, option: 1 }, f.guest)).current).toHaveLength(1);
});

it('rechecks the current role, even after changing it back, before accepting the timed decision', async () => {
  const f = await verified(), next = await f.open('later'), id = next.topics!.questions[0]!.id;
  f.advance(60_000);
  f.serverStore.db.prepare('UPDATE team_members SET role_revision=role_revision+2 WHERE id=?').run(f.guestId);
  await expect(f.due(id)).rejects.toThrow();
  expect((await f.read()).current).toEqual([]);
  const closed = await f.act({ kind: 'retire', id });
  expect(closed.topics!.questions).toEqual([]);
  await expect(f.due(id)).rejects.toThrow();
});

it('preserves a reply by the second delegate immediately before the deadline', async () => {
  const f = await verified(), next = await f.open('later'), id = next.topics!.questions[0]!.id;
  f.advance(59_999);
  const human = await f.act({ kind: 'answer', id, option: 1 }, f.guest);
  f.advance(1);
  const late = await f.due(id);
  expect(late.current).toHaveLength(1);
  expect(late.current[0]?.what).toContain('Anschluss erneut prüfen');
  expect(late.current[0]?.id).toBe(human.outcome?.id);
});

it('rejects a withdrawn verification even when the owner still holds the delegation', async () => {
  const f = await verified(), next = await f.open('later'), id = next.topics!.questions[0]!.id;
  await f.owner.local.setCheckStatus({ ...f.target, action: 'withdraw-checks', expectedRevision: 1 });
  f.advance(60_000);
  await expect(f.due(id)).rejects.toThrow();
  expect((await f.read()).current).toEqual([]);
});
