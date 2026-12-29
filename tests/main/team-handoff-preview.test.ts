import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { fixture } from './team-joint-fixture';
import { approveCardDependency, reserveCardSession, setCardRunDependencies } from '../../src/main/parallel-runs';
import { teamAgentContext } from '../../src/main/team-agent-bridge';
import { coordinationForCard, postLocalCoordination, recordTeamCoordinationLaunch } from '../../src/main/team-coordination';
import { teamHandoffPreview } from '../../src/main/team-handoff-preview';
import { acceptTeamMemberInvite, createTeamMemberInvite, setTeamProjectAccess } from '../../src/main/team-workspace';
import { checkedTeamHandoffPreview, teamHandoffExcerpt } from '../../src/shared/team-handoff-preview';

async function pair() {
  const f = await fixture(false);
  const { serverStore: store, project, owner, guest } = f;
  const { projectId } = project;
  const a = f.shop.run.cardId, b = f.inventory.run.cardId;
  const revision = (id: string) => store.db.prepare('SELECT content_revision FROM cards WHERE id = ?').pluck().get(id) as number;
  const create = (title: string) => store.createCard({ title, projectId, columnId: store.card(a).columnId, description: '' }).id;
  const connect = (child = b, parent = a) => setCardRunDependencies(store, { cardId: child, prerequisiteCardIds: [parent] });
  const preview = (card = b) => teamHandoffPreview(store, f.credential, projectId, card);
  const read = (cardId = b) => guest.remote.teamHandoffPreview({ ...project, cardId, expectedMemberId: f.guestId });
  async function begin(user = owner, cardId = a) {
    const deviceId = user.device.deviceId();
    const res = await user.remote.reserveMemberRun({ ...project, cardId, deviceId, expectedRevision: revision(cardId),
      mutationId: randomUUID(), coordinationVersion: 1 });
    const target = { ...project, deviceId, runId: res.run.id };
    const claim = await user.remote.claimMemberRun({ ...target, coordination: res.coordination });
    await user.remote.reportMemberRun({ ...target, state: 'running' });
    const scope = { ...target, cardId, groupId: res.coordination?.id ?? f.request.groupId,
      revision: res.coordination?.revision ?? f.request.revision };
    const post = async (text: string, kind: 'note' | 'question' | 'answer' = 'note', replyTo?: string) => {
      const response = await user.remote.postTeamCoordination({ ...scope, mutationId: randomUUID(), kind, text, replyTo });
      return response.group!.messages.at(-1)!;
    };
    const finish = (success = true, changedPaths = ['result.json']) => user.remote.reportMemberRun({ ...target,
      state: success ? 'succeeded' : 'failed', exitCode: success ? 0 : 1, changedPaths });
    return { ...target, claim, post, finish, scope };
  }
  return { ...f, store, projectId, a, b, create, connect, preview, read, begin, revision };
}

it('references the same corrected and clipped note as the real claim without another copy of its text', async () => {
  const f = await pair();
  const a = await f.begin(), b = await f.begin(f.guest, f.b);
  for (let i = 0; i < 3; i++) {
    const question = await b.post('Which field ' + i + '?', 'question');
    await a.post('Field ' + i, 'answer', question.id);
  }
  await f.guest.remote.readTeamRunCoordination(b.scope);
  const previous = await a.post('Previous field');
  const latest = await a.post('Only the current note. ' + 'Source words '.repeat(32) + 'End correction 🧭');
  const last = await b.post('Recent unrelated note');
  await a.finish();
  await b.finish();
  f.connect();
  const db = f.store.db;
  // Equal times must never change insertion order.
  db.prepare('UPDATE team_coordination_messages SET created_at = ? WHERE id = ?').run(latest.createdAt, previous.id);
  const changes = () => db.prepare('SELECT total_changes()').pluck().get();
  const count = changes();
  const view = f.preview();
  expect(changes()).toBe(count);
  expect(await f.read()).toEqual(view);
  expect(view).toMatchObject({ state: 'ready', cardId: f.b, groupId: f.request.groupId,
    groupRevision: f.request.revision, messageCount: 9, lastMessageId: last.id });
  expect(view.entries).toHaveLength(1);
  const source = view.entries[0]!;
  if (source.status !== 'current') throw Error('Expected the current handoff');
  expect(source).toMatchObject({ cardId: f.a, runId: a.runId, messageId: latest.id, createdAt: latest.createdAt });
  expect(JSON.stringify(view)).not.toMatch(/Previous field|Only the current|End correction|Which field|Recent unrelated|Source words/);
  const visible = teamHandoffExcerpt(latest.text, source.limit);
  expect(visible.length).toBe(source.characters);
  expect(visible.length).toBeLessThan(latest.text.length);
  expect(visible).toContain(' […] ');
  expect(visible.endsWith('End correction 🧭')).toBe(true);
  const next = await f.begin(f.guest, f.b);
  const { group } = await f.guest.remote.readTeamRunCoordination(next.scope);
  const prompt = teamAgentContext(group!, f.b, false, true, undefined, undefined, next.claim.handoff);
  expect(prompt).toContain(JSON.stringify({ kind: 'note', cardId: f.a, id: latest.id, currentHandoff: true, text: visible }));
  expect(prompt).not.toContain('Previous field');
  await next.finish();
});

it('distinguishes no order, missing notes, earlier attempts, an active or failed retry and a changed plan', async () => {
  const f = await pair();
  expect(f.preview()).toMatchObject({ state: 'idle', entries: [] });
  f.connect();
  expect(f.preview()).toMatchObject({ state: 'ready', entries: [{ cardId: f.a, status: 'missing' }] });
  const first = await f.begin();
  const obsolete = await first.post('Previous note');
  await first.finish();
  expect(f.preview().entries[0]).toMatchObject({ status: 'current', messageId: obsolete.id });
  const retry = await f.begin();
  expect(f.preview()).toMatchObject({ state: 'blocked', entries: [{ cardId: f.a, status: 'blocked' }] });
  await retry.finish();
  expect(f.preview().entries).toEqual([{ cardId: f.a, status: 'older' }]);
  const failure = await f.begin();
  await failure.post('Do not rely on a failed attempt');
  await failure.finish(false);
  expect((await f.read()).entries).toEqual([{ cardId: f.a, status: 'blocked' }]);
  f.store.updateCard({ id: f.a, title: 'Revised task' });
  expect(f.preview()).toMatchObject({ state: 'stale', entries: [{ cardId: f.a, status: 'blocked' }] });
});

it('keeps unbound and outside dependencies separate without disclosing another agreement', async () => {
  const f = await pair();
  const a = await f.begin();
  const note = await a.post('A note reserved to this agreement');
  await a.finish();
  const c = f.create('Third'), d = f.create('Fourth');
  f.connect(c, f.a);
  expect(await f.read(c)).toMatchObject({ state: 'unbound', groupId: null, groupRevision: null,
    messageCount: 0, lastMessageId: null, entries: [{ cardId: f.a, status: 'outside' }] });
  await f.owner.remote.saveTeamCoordination({ ...f.project, cardId: c, cardIds: [c, d], agreement: 'Separate agreement',
    groupId: null, expectedRevision: 0, expectedCards: { [c]: f.revision(c), [d]: 0 }, expectedMessages: 0 });
  const other = await f.read(c);
  expect(other.entries).toEqual([{ cardId: f.a, status: 'outside' }]);
  expect(JSON.stringify(other)).not.toContain(a.runId);
  expect(JSON.stringify(other)).not.toContain(note.id);
  expect(JSON.stringify(other)).not.toContain('A note reserved');
});

it('does not mark answers as fetched or turn outstanding questions into current notes', async () => {
  const f = await pair();
  const a = await f.begin(), b = await f.begin(f.guest, f.b);
  await a.post('An earlier note');
  const question = await a.post('Which unit?', 'question');
  await b.post('Centimetres', 'answer', question.id);
  await a.finish();
  await b.finish();
  f.connect();
  const fetchCount = () => f.store.db.prepare('SELECT count(*) FROM team_coordination_fetches').pluck().get();
  expect(fetchCount()).toBe(0);
  expect((await f.read()).state).toBe('blocked');
  expect(f.preview().entries).toEqual([{ status: 'blocked', cardId: f.a }]);
  expect(fetchCount()).toBe(0);
  const retry = await f.begin();
  await retry.post('Unit missing', 'question');
  await retry.finish();
  expect(f.preview().state).toBe('blocked');
});

it('removes a direct handoff when its upstream input or author permission changes', async () => {
  const f = await pair();
  const earlier = f.create('Earlier');
  await (await f.begin(f.guest, earlier)).finish(true, []);
  f.connect(f.a, earlier);
  f.connect();
  const a = await f.begin();
  await a.post('Depends on the earlier result');
  await a.finish();
  expect(f.preview().entries[0]?.status).toBe('current');
  const grant = (grant: boolean) => f.owner.remote.setTeamAgentStart({ ...f.project, memberId: f.guestId,
    grant, expectedRoleRevision: 0, expectedCanStartAgent: !grant });
  await grant(false);
  expect(f.preview().state).toBe('blocked');
  await grant(true);
  expect(f.preview().entries[0]?.status).toBe('current');
  f.store.updateCard({ id: earlier, plannedDueDate: '2028-08-03' });
  expect(f.preview().entries).toEqual([{ status: 'blocked', cardId: f.a }]);
});

it('limits the preview to the selected project and its active readers, including the HTTP account binding', async () => {
  const f = await pair();
  f.connect();
  const { db } = f.store;
  const invite = createTeamMemberInvite(db, f.credential, f.project.workspaceId, 'viewer');
  const viewer = acceptTeamMemberInvite(db, invite.secret, 'Reader');
  const read = () => teamHandoffPreview(f.store, viewer.credential, f.projectId, f.b);
  expect(read()).toEqual(f.preview());
  setTeamProjectAccess(db, f.credential, f.projectId, viewer.member.id, 'none');
  expect(read).toThrow();
  expect(() => teamHandoffPreview(f.store, f.credential, randomUUID(), f.b)).toThrow();
  const other = f.store.createProject({ name: 'Other', path: f.guest.home }).id;
  const column = f.store.snapshot(other).columns[0]!;
  const card = f.store.createCard({ title: 'Other card', description: '', projectId: other, columnId: column.id });
  expect(() => f.preview(card.id)).toThrow();
  await expect(f.guest.remote.teamHandoffPreview({ ...f.project, cardId: f.b, expectedMemberId: f.ownerId })).rejects.toThrow();
});

it('references only a reviewed local session and never reveals its ID or private QA note', async () => {
  const f = await pair();
  f.connect();
  const local = reserveCardSession(f.store, { cardId: f.a, agentId: f.store.agents()[0]!.id });
  const group = coordinationForCard(f.store, f.a)!;
  recordTeamCoordinationLaunch(f.store, f.a, local.id, group);
  const post = (text: string) => postLocalCoordination(f.store, { ...f.project, cardId: f.a,
    groupId: group.id, revision: group.revision, runId: local.id, mutationId: randomUUID(), kind: 'note', text });
  post('Previous shared detail');
  const current = post('Latest shared detail').messages.at(-1)!;
  const ended = f.store.finishSession(local.id, 'exited', 0);
  expect(f.preview().state).toBe('blocked');
  const reportId = randomUUID();
  const at = new Date(Date.parse(ended.endedAt!) + 1000).toISOString();
  f.store.db.prepare(`INSERT INTO card_qa_reports
    (id, project_id, card_id, status, content_revision, started_at, ended_at, requested_url, diagnostics_json)
    VALUES (?, ?, ?, 'passed', ?, ?, ?, 'https://test.invalid', '[]')`)
    .run(reportId, f.projectId, f.a, f.revision(f.a), at, at);
  approveCardDependency(f.store, { cardId: f.b, prerequisiteCardId: f.a, qaReportId: reportId, note: 'Private QA detail' });
  const preview = await f.read();
  expect(preview.entries).toMatchObject([{ status: 'current', runId: null, messageId: current.id }]);
  const wire = JSON.stringify(preview);
  for (const hidden of [local.id, current.text, 'Private QA detail', reportId]) expect(wire).not.toContain(hidden);
  const next = await f.begin(f.guest, f.b);
  expect(next.claim.handoff?.predecessors[0]?.noteIds).toContain(current.id);
  const prompt = teamAgentContext(coordinationForCard(f.store, f.b)!, f.b, false, true, undefined, undefined, next.claim.handoff);
  expect(prompt).toContain(current.text);
  expect(prompt).not.toContain('Previous shared detail');
  expect(prompt).not.toContain(local.id);
});

it('rejects unsolicited fields, stale identities, contradictory states, duplicate sources and impossible budgets', () => {
  const projectId = randomUUID(), cardId = randomUUID();
  const item = { cardId: randomUUID(), runId: randomUUID(), messageId: randomUUID(), createdAt: new Date().toISOString(),
    status: 'current', limit: 480, characters: 41 };
  const good = { projectId, cardId, groupId: randomUUID(), groupRevision: 1, state: 'ready',
    messageCount: 1, lastMessageId: item.messageId, entries: [item] };
  const check = (v: unknown) => checkedTeamHandoffPreview(v, projectId, cardId);
  expect(check(good)).toEqual(good);
  const change = (patch: object) => ({ ...good, entries: [{ ...item, ...patch }] });
  const add = (patch: object) => ({ ...good, messageCount: 2, entries: [item, { ...item, ...patch }] });
  for (const altered of [null, [], { ...good, projectId: randomUUID() }, { ...good, cardId: randomUUID() },
    { ...good, state: 'blocked' }, { ...good, state: 'idle' }, { ...good, groupRevision: null },
    { ...good, messageCount: 0 }, { ...good, lastMessageId: randomUUID() }, { ...good, extra: 'unexpected' },
    { ...good, entries: Array(9).fill(item) }, { ...good, entries: [{ status: 'blocked', cardId: item.cardId }] },
    change({ cardId }), change({ text: 'Not part of this response' }), change({ limit: 240 }),
    change({ limit: 481 }), change({ characters: 0 }), change({ characters: 481 }), change({ createdAt: 'missing' }),
    change({ runId: 'private' }), change({ messageId: null }), change({ status: 'older' }),
    add({ cardId: randomUUID(), runId: randomUUID() }), add({ messageId: randomUUID(), runId: randomUUID() }),
    add({ cardId: randomUUID(), messageId: randomUUID() })]) expect(() => check(altered)).toThrow();
});

it('keeps the end of corrections and avoids sliced surrogate pairs on either side of the gap', () => {
  const first = 'A'.repeat(75) + '🪴' + 'x'.repeat(70);
  const second = '🪴' + 'Z'.repeat(39);
  const preview = teamHandoffExcerpt(first + second, 120);
  expect(preview).toContain(' […] ');
  expect(preview.endsWith('Z'.repeat(39))).toBe(true);
  expect(preview.length).toBeLessThanOrEqual(120);
  expect(Buffer.from(preview, 'utf8').toString('utf8')).toBe(preview);
});

it('withholds partial inputs until every prerequisite is ready and preserves each note and run pairing', async () => {
  const f = await pair();
  const c = f.create('Second contributor');
  await f.owner.remote.saveTeamCoordination({ ...f.project, cardId: f.b, cardIds: [f.a, f.b, c],
    groupId: f.request.groupId, agreement: 'Use both inputs.', expectedRevision: f.request.revision,
    expectedCards: { [f.a]: 0, [f.b]: 0, [c]: 0 }, expectedMessages: 0 });
  setCardRunDependencies(f.store, { cardId: f.b, prerequisiteCardIds: [f.a, c] });
  const a = await f.begin();
  const other = await f.begin(f.guest, c);
  const aNote = await a.post('First input');
  const cNote = await other.post('Second input');
  await a.finish();
  const pending = await f.read();
  expect(pending.state).toBe('blocked');
  expect(pending.entries.every(entry => entry.status === 'blocked')).toBe(true);
  await other.finish();
  const complete = await f.read();
  expect(complete.state).toBe('ready');
  expect(complete.groupRevision).toBe(f.request.revision + 1);
  expect(complete.entries).toEqual(expect.arrayContaining([
    expect.objectContaining({ cardId: f.a, status: 'current', runId: a.runId, messageId: aNote.id }),
    expect.objectContaining({ cardId: c, status: 'current', runId: other.runId, messageId: cNote.id }),
  ]));
});
