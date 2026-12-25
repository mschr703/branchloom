import { expect, it } from 'vitest';
import type { CollaborativeTeamBoard } from '../../src/main/team-remote-client';
import type { TeamManagerCoordinationOverview } from '../../src/shared/team-manager-coordination';
import { managerMoments, type MomentEvidence } from '../../src/renderer/manager-moments';
import { momentCopy } from '../../src/renderer/components/manager-moment-language';

function setup() {
  const now = new Date(2026, 10, 4, 12, 0);
  const ago = (seconds: number) => new Date(now.getTime() - seconds * 1_000).toISOString();
  const board: CollaborativeTeamBoard = { projectName: 'Game', observedAt: ago(0), queueState: 'off',
    projectPauseState: 'active', truncated: false, columns: [{ id: 'todo', name: 'To Do' }], recentMemberRuns: [],
    cards: ['Logic', 'HUD', 'Shop', 'Map', 'Menu'].map(id => ({ id, title: id, columnId: 'todo', priority: 'none',
      planningArea: null, nextStep: null, plannedDueDate: null, completedAt: null, runningSince: null,
      assigneeMemberId: null, memberRun: null, revision: 1 })) };
  const report: TeamManagerCoordinationOverview = { workspaceId: 'space', projectId: 'game', canManage: true,
    canAnalyze: false, truncated: false, groups: [], proposals: [] };
  const evidence: MomentEvidence = { muted: [], initiative: 'attentive', roster: [] };
  const read = (dismissed: string[] = [], topic?: string) => managerMoments(board, report, evidence, dismissed, topic, now);
  return { now, ago, board, report, evidence, read };
}

it('ranks current issues once per card and returns only a fresh visible target in a deep topic', () => {
  const { ago, board, evidence, report, read } = setup();
  board.recentMemberRuns = [{ runId: 'problem1', actorId: 'worker', actorName: 'Kim', cardId: 'Shop',
    state: 'failed', updatedAt: ago(180) }];
  board.cards[0]!.plannedDueDate = '2026-11-03';
  board.cards[1]!.plannedDueDate = '2026-11-04';
  board.cards[2]!.plannedDueDate = '2026-11-03';
  board.cards[3]!.plannedDueDate = '2026-11-04';
  board.cards[4]!.plannedDueDate = '2026-10-01';
  expect(read().map(m => m.kind)).toEqual(['failed', 'overdue', 'today']);
  const key = read()[0]!.key;
  expect(read([key]).map(m => m.card.id)).not.toContain('Shop');
  board.recentMemberRuns[0]!.runId = 'problem2';
  expect(read([key])[0]!.card.id).toBe('Shop');
  expect(read([], 'Map').map(m => m.card.id)).toEqual(['Map']);
  evidence.initiative = 'balanced';
  expect(read().map(m => m.kind)).toEqual(['failed', 'overdue']);
  evidence.initiative = 'quiet';
  expect(read().map(m => m.kind)).toEqual(['failed']);
  evidence.muted = ['Shop'];
  expect(read()).toEqual([]);
  evidence.muted = [null];
  expect(read()).toEqual([]);
  evidence.muted = [];
  report.canManage = false;
  expect(read()).toEqual([]);
});

it('suppresses old, superseded or unobserved failures and removes data from expired reads', () => {
  const { ago, board, read } = setup();
  const failure = { cardId: 'HUD', actorId: 'worker', actorName: 'Kim', runId: 'fail', state: 'failed' as const, updatedAt: ago(30) };
  board.recentMemberRuns = [failure, { ...failure, runId: 'ok', state: 'succeeded', updatedAt: ago(10) }];
  expect(read()).toEqual([]);
  board.recentMemberRuns = [{ ...failure, stopRequestedAt: ago(40) }];
  expect(read()).toEqual([]);
  board.recentMemberRuns = [failure];
  for (const bad of [ago(24 * 3600 + 1), ago(-1), 'invalid']) {
    failure.updatedAt = bad;
    expect(read()).toEqual([]);
  }
  failure.updatedAt = ago(60);
  board.observedAt = ago(46);
  expect(read()).toEqual([]);
  board.observedAt = 'invalid';
  expect(read()).toEqual([]);
});

it('uses an exact fresh device checkpoint and never guesses from elapsed time or stale run identity', () => {
  const { ago, board, evidence, read } = setup();
  const active = { actorId: 'worker', actorName: 'Kim', runId: 'active', state: 'running' as const,
    updatedAt: ago(2), stopRequestedAt: null };
  board.cards[0]!.memberRun = active;
  const run = { ...active, cardId: 'Logic', cardTitle: 'Logic' };
  const check = { ...run, sourceId: 7, projectId: 'game', reportedAt: ago(180) };
  evidence.active = { runs: [run], checkpoints: [], observedAt: ago(0), truncated: false };
  expect(read()).toEqual([]);
  evidence.active.checkpoints = [check, { ...check, sourceId: 9, reportedAt: ago(12) }];
  expect(read().map(m => m.source)).toEqual(['G9']);
  for (const wrong of [{ actorId: 'other' }, { projectId: 'other' }, { runId: 'other' }, { reportedAt: ago(901) },
    { reportedAt: ago(-1) }, { cardId: 'HUD' }]) {
    evidence.active.checkpoints = [{ ...check, ...wrong }];
    expect(read()).toEqual([]);
  }
  evidence.active.checkpoints = [check];
  active.updatedAt = ago(60);
  expect(read()).toEqual([]);
  active.updatedAt = ago(0);
  evidence.initiative = 'balanced';
  expect(read()).toEqual([]);
});

it('respects muted partners, card revisions and question changes when grouping an agreement', () => {
  const { board, evidence, report, read } = setup();
  for (const card of board.cards.slice(0, 2)) card.coordination = { id: 'pair', openQuestions: 1, askedHere: card.id === 'Logic' ? 1 : 0 };
  const group = { groupId: 'pair', revision: 1, expectedMessages: 1, expectedCards: { Logic: 1, HUD: 1 }, agreement: '',
    cardIds: ['Logic', 'HUD'], stale: false, locked: false, runs: [], state: 'blocked' as const, detail: 'Open' };
  report.groups = [group];
  expect(read().map(m => m.card.id)).toEqual(['HUD']);
  const dismissal = [read()[0]!.key];
  expect(read(dismissal)).toEqual([]);
  group.expectedMessages++;
  expect(read(dismissal, 'Logic').map(m => m.kind)).toEqual(['question']);
  evidence.muted = ['HUD'];
  expect(read([], 'Logic')).toEqual([]);
  evidence.muted = [];
  board.cards[1]!.revision++;
  expect(read()).toEqual([]);
});

it('offers a direct joint review only with matching result receipts and never upgrades a field check to a functional test', () => {
  const { ago, board, report, read } = setup();
  for (const card of board.cards.slice(0, 2)) card.coordination = { id: 'pair', openQuestions: 0 };
  report.groups = [{ groupId: 'pair', revision: 1, expectedMessages: 0, expectedCards: { Logic: 1, HUD: 1 }, agreement: '',
    cardIds: ['Logic', 'HUD'], stale: false, locked: false, state: 'passed', detail: 'Fields match',
    check: { kind: 'json-fields', mappingCardId: 'Logic', recordsCardId: 'HUD', mappingFile: 'layout.json', recordsFile: 'hud.json' },
    runs: ['Logic', 'HUD'].map(cardId => ({ cardId, runId: 'run-' + cardId, at: ago(80), state: 'finished' })) }];
  expect(read()).toMatchObject([{ kind: 'check', groupId: 'pair' }]);
  report.groups[0]!.combinedTest = { state: 'passed', head: 'a'.repeat(40), at: ago(25), detail: 'Confirmed' };
  expect(read()).toEqual([]);
});

it('uses at most one current review and never leaks its title into the saved suppression key', () => {
  const { ago, board, evidence, read } = setup();
  const review = { workspaceId: 'space', projectId: 'game', memberId: 'owner', eventId: 'meeting',
    eventTitle: 'Sensitive agenda title', eventRevision: 3, startsAt: ago(3600), endsAt: ago(300),
    observedAt: ago(2), cardId: 'Shop', cardRevision: 1, cardTitle: 'Shop' };
  const older = { ...review, eventId: 'other', cardId: 'HUD', cardTitle: 'HUD', endsAt: ago(700) };
  evidence.calendar = { memberId: 'owner', reviews: [older, review] };
  expect(read().map(item => item.card.id)).toEqual(['Shop']);
  expect(read()[0]?.key).not.toContain(review.eventTitle);
  expect(read([], 'HUD').map(item => item.card.id)).toEqual(['HUD']);
  expect(read([], 'Map')).toEqual([]);
  evidence.initiative = 'quiet';
  expect(read()).toEqual([]);
  evidence.initiative = 'balanced';
  evidence.calendar.memberId = 'other';
  expect(read()).toEqual([]);
  evidence.calendar.memberId = 'owner';
  evidence.muted = ['HUD'];
  board.cards[2]!.revision++;
  expect(read()).toEqual([]);
  board.cards[2]!.revision--;
  review.observedAt = ago(50);
  expect(read()).toEqual([]);
  review.observedAt = ago(2);
  expect(read().map(item => item.card.id)).toEqual(['Shop']);
});

it('provides every prompt, checkpoint and consent explanation in all five interface languages', () => {
  for (const language of ['de', 'en', 'fr', 'zh-CN', 'ru'] as const) {
    const copy = momentCopy(language);
    for (const kind of ['question', 'failed', 'prerequisite', 'changed', 'blocked', 'overdue', 'today', 'check', 'handoff', 'checkpoint'] as const) {
      expect(copy.label(kind)).toBeTruthy();
      expect(copy.question(kind)).toMatch(/[?？]$/);
    }
    expect(copy.label('consent')).toBeTruthy();
  }
});
