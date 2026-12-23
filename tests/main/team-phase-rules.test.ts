import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { setCardWorkspace } from '../../src/main/card-workspace-view';
import type { SessionRunner } from '../../src/main/cli';
import { globalInboxItems } from '../../src/main/global-inbox';
import { phaseRules, phaseWaits, setPhaseRules } from '../../src/main/phase-rules';
import { phasePreview } from '../../src/main/phase-preview';
import { approvePhaseStart } from '../../src/main/phase-start';
import { applyTeamBoardChange } from '../../src/main/team-board-change';
import { saveTeamMemberReviewRoute } from '../../src/main/team-member-review-route';
import { changeTeamPhaseRules, sharedColumnRules } from '../../src/main/team-phase-rules';
import { cancelTeamMemberRun, changeTeamMemberRole, claimTeamMemberRun, listTeamCardRunEvents, moveTeamCard, reportTeamMemberRun, reserveTeamMemberRun, setTeamCapabilityGrant, teamMemberRunForCard } from '../../src/main/team-workspace';
import { moveApproval, type PhaseRules } from '../../src/shared/phase-rules';
import { TEAM_COLUMN_CONFLICT } from '../../src/shared/team-board-column';
import type { TeamAgentSetting } from '../../src/shared/team-card-agent';
import { TEAM_PHASE_APPROVAL, TEAM_READ_ONLY, TEAM_RULE_REFUSED } from '../../src/shared/team-phase-rules';
import type { Column } from '../../src/shared/types';
import { teamCardFixture } from './team-card-fixture';

const plain: PhaseRules = { start: 'none', access: 'profile', next: 'project', nextColumnId: null };

/** An owner's app with a shared project. The editor may manage cards and start agents on an own device. */
async function fixture() {
  const f = await teamCardFixture();
  for (const capability of ['manage_task', 'start_agent'] as const)
    setTeamCapabilityGrant(f.store.db, f.owner.credential, f.projectId, f.editor.member.id, capability, true);
  const path = f.store.project(f.projectId).path;
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args], { cwd: path, encoding: 'utf8' });
  git('init', '-q', '-b', 'main');
  writeFileSync(join(path, 'start.txt'), 'start');
  git('add', 'start.txt');
  git('commit', '-q', '-m', 'Start');
  const [todo, plan, build, check] = f.store.snapshot(f.projectId).columns as [Column, Column, Column, Column];
  const builder = f.store.saveAgent({ name: 'Private profile', kind: 'codex', command: process.execPath, args: [], model: null, enabled: true });
  f.store.updateColumn({ id: plan.id, agentId: builder.id });
  const cardId = f.card.id;
  const revision = (id = cardId) => f.store.db.prepare('SELECT content_revision FROM cards WHERE id=?').pluck().get(id) as number;
  const version = (id = plan.id) => f.store.db.prepare('SELECT team_revision FROM columns WHERE id=?').pluck().get(id) as number;
  /** The owner in the own app. */
  const rule = (rules: Partial<PhaseRules>, columnId = plan.id) => {
    const expected = phaseRules(f.store, columnId);
    return setPhaseRules(f.store, { projectId: f.projectId, columnId, rules: { ...expected, ...rules }, expected });
  };
  /** Somebody else over the coordinator. */
  const change = (rules: Partial<PhaseRules>, { by = f.admin, columnId = plan.id, hosted = false, ...more }: {
    by?: typeof f.admin; columnId?: string; hosted?: boolean; agent?: TeamAgentSetting | null; expectedRevision?: number } = {}) =>
    changeTeamPhaseRules(f.store, by.credential, { ...f.scope, expectedMemberId: by.member.id, columnId, expectedRevision: version(columnId),
      rules: { ...phaseRules(f.store, columnId), ...rules }, ...more }, hosted);
  const move = (columnId: string, approval?: { runId: string | null }, by = f.editor, id = cardId) => moveTeamCard(f.store, { credential: by.credential,
    projectId: f.projectId, cardId: id, columnId, expectedRevision: revision(id), mutationId: randomUUID(), approval });
  const reserve = (access?: 'read-only', id = cardId) => reserveTeamMemberRun(f.store, { credential: f.editor.credential, projectId: f.projectId, cardId: id,
    deviceId: randomUUID(), mutationId: randomUUID(), expectedRevision: revision(id), access }).run;
  const target = (run: ReturnType<typeof reserve>) => ({ credential: f.editor.credential, projectId: f.projectId, runId: run.id, deviceId: run.deviceId });
  const claim = (run: ReturnType<typeof reserve>) => claimTeamMemberRun(f.store, target(run));
  const finish = (run: ReturnType<typeof reserve>, state: 'succeeded' | 'failed' = 'succeeded', changedPaths = ['src/a.ts']) => {
    claim(run);
    reportTeamMemberRun(f.store, { ...target(run), state: 'running' });
    return reportTeamMemberRun(f.store, { ...target(run), state, exitCode: state === 'succeeded' ? 0 : 1, changedPaths });
  };
  const waits = () => phaseWaits(f.store, f.projectId);
  const at = () => f.store.card(cardId).columnId;
  return { ...f, get store() { return f.store; }, todo, plan, build, check, builder, cardId, revision, version, rule, change, move, reserve, target, claim, finish, waits, at };
}

describe('who sets the rules of a shared column', () => {
  it('lets the owner use every rule and shows the same one to everybody', async () => {
    const f = await fixture();
    const before = f.version();
    expect(f.rule({ start: 'ask', access: 'read-only', next: 'approval', nextColumnId: f.build.id })).toMatchObject({ start: 'ask', access: 'read-only', next: 'approval', nextColumnId: f.build.id });
    expect(f.version()).toBeGreaterThan(before);
    expect(f.store.snapshot(f.projectId).phaseRules![f.plan.id]).toMatchObject({ start: 'ask', next: 'approval' });
    expect(phasePreview(f.store, { projectId: f.projectId, columnId: f.plan.id, cardId: f.cardId })).toMatchObject({ entry: { outcome: 'asks' }, turnEnd: { outcome: 'waits' }, leave: { outcome: 'approval' } });
  });

  it('lets an admin change them with the version they saw, and names them', async () => {
    const f = await fixture();
    const saved = f.change({ next: 'approval', nextColumnId: f.build.id });
    expect(saved).toEqual({ columnId: f.plan.id, revision: f.version(), rules: { ...plain, next: 'approval', nextColumnId: f.build.id } });
    expect(f.store.snapshot(f.projectId).phaseRules![f.plan.id]).toMatchObject({ next: 'approval', by: 'admin' });
    // Two people changed the same column. The second one sees the newer rule first.
    expect(() => f.change({ next: 'stay', nextColumnId: null }, { expectedRevision: f.version() - 1 })).toThrow(TEAM_COLUMN_CONFLICT);
    expect(() => f.change({ next: 'stay', nextColumnId: null }, { by: f.editor })).toThrow('not permitted');
    expect(() => f.change({ next: 'stay', nextColumnId: null }, { by: f.viewer })).toThrow('not permitted');
    expect(phaseRules(f.store, f.plan.id).next).toBe('approval');
    // The owner's own change is the owner's again.
    f.rule({ next: 'stay', nextColumnId: null });
    expect(f.store.snapshot(f.projectId).phaseRules![f.plan.id]).not.toHaveProperty('by');
  });

  it('keeps an automatic start, wider rights and the agent with the device that would run them', async () => {
    const f = await fixture();
    f.rule({ start: 'auto', access: 'read-only' });
    expect(() => f.change({ access: 'profile' })).toThrow(TEAM_RULE_REFUSED.host);
    expect(() => f.change({}, { agent: { kind: 'claude', model: null, effort: null } })).toThrow(TEAM_RULE_REFUSED.host);
    // Taking something away from the host is always possible.
    expect(f.change({ start: 'ask' }).rules).toMatchObject({ start: 'ask', access: 'read-only' });
    expect(f.store.column(f.plan.id).autoStart).toBe(false);
    expect(() => f.change({ start: 'auto' })).toThrow(TEAM_RULE_REFUSED.host);
  });

  it('refuses rules that cannot work, with a reason every language can show', async () => {
    const f = await fixture();
    expect(() => f.change({ start: 'ask' }, { columnId: f.todo.id })).toThrow(TEAM_RULE_REFUSED.agent);
    expect(() => f.change({ next: 'approval', nextColumnId: f.todo.id })).toThrow(TEAM_RULE_REFUSED.next);
    const last = f.store.snapshot(f.projectId).columns.at(-1)!;
    expect(() => f.change({ next: 'move', nextColumnId: last.id })).toThrow(TEAM_RULE_REFUSED.unsafe);
    expect(() => f.change({ access: 'read-only', next: 'move', nextColumnId: f.build.id })).toThrow(TEAM_RULE_REFUSED.reads);
    f.store.updateColumn({ id: f.build.id, agentId: f.store.saveAgent({ name: 'Gem', kind: 'gemini', command: process.execPath, args: [], model: null, enabled: true }).id });
    expect(() => f.change({ access: 'read-only' }, { columnId: f.build.id })).toThrow(TEAM_RULE_REFUSED.reader);
    expect(() => f.change({ start: 'sometimes' as never })).toThrow('Invalid request body');
    expect(phaseRules(f.store, f.plan.id)).toEqual(plain);
  });

  it('gives a column without a device of its own an agent of the team', async () => {
    const f = await fixture();
    f.store.updateColumn({ id: f.plan.id, agentId: null });
    const agent: TeamAgentSetting = { kind: 'claude', model: 'opus', effort: 'high' };
    expect(() => f.change({ start: 'ask' }, { hosted: true })).toThrow(TEAM_RULE_REFUSED.agent);
    expect(f.change({ start: 'ask' }, { hosted: true, agent })).toMatchObject({ rules: { start: 'ask' }, agent });
    f.move(f.plan.id);
    expect(f.waits()[f.cardId]).toMatchObject({ kind: 'start' });
    // No device is always there, so nothing can start at once.
    expect(() => f.change({ start: 'auto' }, { hosted: true })).toThrow(TEAM_RULE_REFUSED.device);
    expect(() => f.change({ access: 'read-only' }, { hosted: true, agent: { kind: 'gemini', model: null, effort: null } })).toThrow(TEAM_RULE_REFUSED.reader);
    expect(f.change({ start: 'none' }, { hosted: true, agent: null })).toMatchObject({ rules: plain, agent: null });
    expect(f.waits()).toEqual({});
  });
});

describe('a start that somebody has to approve', () => {
  it('waits until one device takes the card, and again when it never ran', async () => {
    const f = await fixture();
    f.rule({ start: 'ask' });
    expect(f.waits()).toEqual({});
    f.move(f.plan.id);
    expect(f.waits()[f.cardId]).toMatchObject({ kind: 'start', columnId: f.plan.id });
    expect(globalInboxItems(f.store, { category: 'approval' }).items.some(item => item.sourceId === f.cardId)).toBe(true);
    const run = f.reserve();
    expect(f.waits()).toEqual({});
    cancelTeamMemberRun(f.store, f.target(run));
    expect(f.waits()[f.cardId]).toMatchObject({ kind: 'start' });
    f.finish(f.reserve(), 'failed');
    // The start was approved. What went wrong is up to the people, not to the rule.
    expect(f.waits()).toEqual({});
  });

  it('starts once on the device of the owner and refuses a card that a member took first', async () => {
    const f = await fixture();
    f.rule({ start: 'ask' });
    f.move(f.plan.id);
    const wait = f.waits()[f.cardId]!;
    const starts: string[] = [];
    const runner = { start: (input: { cardId: string; agentId?: string }) => {
      starts.push(input.agentId!);
      return f.store.createSession({ cardId: input.cardId, agentId: input.agentId! });
    } } as unknown as SessionRunner;
    const approve = () => approvePhaseStart(f.store, runner, { projectId: f.projectId, cardId: f.cardId, entry: wait.kind === 'start' ? wait.entry : '' });
    const run = f.reserve();
    await expect(approve()).rejects.toThrow('wartet nicht mehr');
    cancelTeamMemberRun(f.store, f.target(run));
    setCardWorkspace(f.store, { projectId: f.projectId, cardId: f.cardId, choice: { folder: 'project', baseRef: null } });
    await approve();
    await expect(approve()).rejects.toThrow('wartet nicht mehr');
    expect(starts).toEqual([f.builder.id]);
  });
});

describe('going on only with an approval', () => {
  it('refuses every plain move and takes an approval for exactly the run that was seen', async () => {
    const f = await fixture();
    f.rule({ next: 'approval', nextColumnId: f.build.id });
    f.move(f.plan.id);
    expect(() => f.move(f.build.id)).toThrow(TEAM_PHASE_APPROVAL);
    expect(() => applyTeamBoardChange(f.store, f.editor.credential, { ...f.scope, expectedMemberId: f.editor.member.id, mutationId: randomUUID(), action: 'move',
      columnId: f.build.id, cards: [{ cardId: f.cardId, from: f.plan.id, revision: f.revision() }] })).toThrow(TEAM_PHASE_APPROVAL);
    const first = f.finish(f.reserve());
    expect(f.waits()[f.cardId]).toMatchObject({ kind: 'leave', sessionId: first.id });
    expect(() => f.move(f.build.id, { runId: null })).toThrow('Card changed');
    const second = f.finish(f.reserve(), 'failed');
    expect(f.waits()).toEqual({});
    expect(() => f.move(f.build.id, { runId: first.id })).toThrow('Card changed');
    expect(f.at()).toBe(f.plan.id);
    f.move(f.build.id, { runId: second.id });
    expect(f.at()).toBe(f.build.id);
    // Back is free, and the next time asks again.
    f.move(f.plan.id);
    expect(() => f.move(f.build.id)).toThrow(TEAM_PHASE_APPROVAL);
  });

  it('lets the owner approve what a member did, seen in the own app', async () => {
    const f = await fixture();
    f.rule({ next: 'approval', nextColumnId: f.build.id });
    f.move(f.plan.id);
    f.finish(f.reserve(), 'failed');
    const shown = f.store.snapshot(f.projectId), card = shown.cards.find(item => item.id === f.cardId)!;
    const approval = moveApproval(shown, card, f.build.id);
    f.finish(f.reserve());
    expect(() => f.store.moveCard({ id: f.cardId, columnId: f.build.id, approval })).toThrow('geändert');
    // While a member's agent is still at work there is nothing to approve yet.
    expect(shown.phaseBusy).toBeUndefined();
    const run = f.reserve();
    expect(f.store.snapshot(f.projectId).phaseBusy).toEqual([f.cardId]);
    f.finish(run);
    const now = f.store.snapshot(f.projectId);
    f.store.moveCard({ id: f.cardId, columnId: f.build.id, approval: moveApproval(now, now.cards.find(item => item.id === f.cardId)!, f.build.id) });
    expect(f.at()).toBe(f.build.id);
  });
});

describe('a column where agents only read', () => {
  it('reserves only for a device that will keep to it', async () => {
    const f = await fixture();
    f.rule({ access: 'read-only' });
    f.move(f.plan.id);
    // An older app does not know the rule and would start with every right.
    expect(() => f.reserve()).toThrow(TEAM_READ_ONLY);
    const run = f.reserve('read-only');
    expect(run.readOnly).toBe(true);
    expect(f.claim(run).run.readOnly).toBe(true);
  });

  it('does not let a start go through that was reserved before the rule', async () => {
    const f = await fixture();
    f.move(f.plan.id);
    const run = f.reserve();
    expect(run.readOnly).toBeUndefined();
    f.rule({ access: 'read-only' });
    expect(() => f.claim(run)).toThrow(TEAM_READ_ONLY);
  });
});

describe('going on by itself', () => {
  it('moves after a proven change of a member, once, and starts nothing there', async () => {
    const f = await fixture();
    f.rule({ next: 'move', nextColumnId: f.build.id });
    f.move(f.plan.id);
    const run = f.finish(f.reserve());
    expect(f.at()).toBe(f.build.id);
    expect(f.store.db.prepare('SELECT COUNT(*) FROM team_agent_launches').pluck().get()).toBe(0);
    // Only the way to a review column counts as handed over for review. Everything else names where the card went.
    const shown = () => teamMemberRunForCard(f.store.db, f.editor.credential, f.projectId, f.cardId)!;
    expect(shown()).not.toHaveProperty('reviewMove');
    expect(shown().phaseMove).toEqual({ column: f.build.name, movedAt: expect.any(String), committedRevision: run.cardRevision + 1 });
    expect(listTeamCardRunEvents(f.store.db, f.editor.credential, f.projectId, f.cardId).events.at(-1)).not.toHaveProperty('reviewMove');
    f.store.updateColumn({ id: f.check.id, name: 'Kontrolle' });
    f.store.updateColumn({ id: f.build.id, name: 'Review' });
    expect(shown()).toMatchObject({ reviewMove: { afterGroupCheck: false } });
    expect(shown()).not.toHaveProperty('phaseMove');
    f.store.updateColumn({ id: f.build.id, name: f.build.name });
    f.move(f.plan.id);
    f.finish(f.reserve(), 'succeeded', []);
    expect(f.at()).toBe(f.plan.id);
    f.finish(f.reserve(), 'failed');
    expect(f.at()).toBe(f.plan.id);
  });

  it('stays when the next column has become one that starts an agent or ends the work', async () => {
    const f = await fixture();
    f.rule({ next: 'move', nextColumnId: f.build.id });
    f.move(f.plan.id);
    for (const change of [{ agentId: f.store.saveAgent({ name: 'Other', kind: 'codex', command: process.execPath, args: [], model: null, enabled: true }).id, autoStart: true }, { autoStart: false, name: 'Fertig' }]) {
      const run = f.reserve();
      f.store.updateColumn({ id: f.build.id, ...change });
      f.finish(run);
      expect(f.at()).toBe(f.plan.id);
      f.finish(f.reserve());
      expect(f.at()).toBe(f.plan.id);
    }
  });

  it('stays when the rule changed meanwhile or the person who set it lost their rights', async () => {
    const f = await fixture();
    f.change({ next: 'move', nextColumnId: f.build.id });
    f.move(f.plan.id);
    let run = f.reserve();
    f.change({ next: 'stay', nextColumnId: null });
    f.change({ next: 'move', nextColumnId: f.build.id });
    f.finish(run);
    expect(f.at()).toBe(f.plan.id);
    run = f.reserve();
    changeTeamMemberRole(f.store.db, { credential: f.owner.credential, memberId: f.admin.member.id, role: 'editor', expectedRevision: 0, mutationId: randomUUID() });
    f.finish(run);
    expect(f.at()).toBe(f.plan.id);
    expect(f.store.snapshot(f.projectId).phaseRules![f.plan.id]).toMatchObject({ next: 'move', resting: true });
    f.finish(f.reserve());
    expect(f.at()).toBe(f.plan.id);
    expect(phasePreview(f.store, { projectId: f.projectId, columnId: f.plan.id, cardId: null }).turnEnd).toEqual({ outcome: 'stays' });
    // Somebody with rights confirms the rule by saving it again as it is.
    f.rule({ next: 'move', nextColumnId: f.build.id });
    expect(f.store.snapshot(f.projectId).phaseRules![f.plan.id]).toEqual({ ...plain, next: 'move', nextColumnId: f.build.id });
    f.finish(f.reserve());
    expect(f.at()).toBe(f.build.id);
  });

  it('goes before the review column of the project', async () => {
    const f = await fixture();
    const [executing, review] = [f.store.snapshot(f.projectId).columns.find(item => item.name === 'Executing')!, f.store.snapshot(f.projectId).columns.find(item => item.name === 'Review')!];
    saveTeamMemberReviewRoute(f.store, f.owner.credential, f.projectId, { workspaceId: f.scope.workspaceId, memberId: f.owner.owner.id, expectedRevision: 0,
      enabled: true, columns: { sourceColumnId: executing.id, targetColumnId: review.id } });
    expect(sharedColumnRules(f.store, f.projectId)[executing.id]).toEqual({ ...plain, follows: review.id });
    f.rule({ next: 'stay' }, executing.id);
    expect(sharedColumnRules(f.store, f.projectId)[executing.id]).toEqual({ ...plain, next: 'stay' });
    expect(sharedColumnRules(f.store, f.projectId)[review.id]).toEqual(plain);
    f.move(executing.id);
    f.finish(f.reserve());
    expect(f.at()).toBe(executing.id);
    f.rule({ next: 'project' }, executing.id);
    f.finish(f.reserve());
    expect(f.at()).toBe(review.id);
  });
});
