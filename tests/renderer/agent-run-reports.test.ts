import { expect, it } from 'vitest';
import { agentRunReports } from '../../src/renderer/agent-run-reports';
import type { AgentQuestion } from '../../src/shared/agent-questions';
import type { RunLinkedQa, SessionRunEvidence } from '../../src/shared/session-evidence';
import type { ProjectSnapshot, Session } from '../../src/shared/types';

const startedAt = '2026-01-03T08:00:00Z', askedAt = '2026-01-03T08:05:00Z', endedAt = '2026-01-03T08:10:00Z';
const session: Session = { id: 'run', projectId: 'p', cardId: 'c', agentId: 'a', state: 'exited', exitCode: 0,
  startedAt, endedAt, output: 'DO-NOT-SHOW: all tests passed, merged! [JARVIS_STEP_DONE]' };
const running: Session = { ...session, endedAt: null, exitCode: null, state: 'running' };
const snapshot: ProjectSnapshot = {
  project: { id: 'p', name: 'Example', path: 'example', createdAt: startedAt },
  cards: [{ id: 'c', projectId: 'p', columnId: 'todo', title: 'Search', description: 'DO-NOT-SHOW', priority: 'none',
    labels: [], wireframeRequired: false, position: 0, createdAt: startedAt, updatedAt: startedAt, archivedAt: null,
    assigneeMemberId: null }],
  agents: [{ id: 'a', name: 'Renamed', kind: 'codex', command: 'sample', args: [], model: null, enabled: true }],
  queue: { projectId: 'p', state: 'off', templateWorkflowId: null, activeWorkflowId: null,
    pauseReason: null, completedCount: 0, updatedAt: null },
  runPause: { projectId: 'p', state: 'active', requestedAt: null, running: [] },
  columns: [], notes: [], workflows: [], sessions: [session],
};
const receipt: SessionRunEvidence = {
  projectId: 'p', cardId: 'c', sessionId: 'run', linkedQa: [],
  launch: {
    sessionId: 'run', agentName: 'At launch', agentKind: 'codex', mode: 'one-shot', configuredEffort: null,
    configuredModel: null, profileArgumentCount: 0, sources: [], promptDelivery: 'argv',
    git: { scope: 'project', head: 'a'.repeat(40), dirty: false, checkedAt: startedAt },
    version: null, versionCheck: 'unchecked', versionCheckedAt: null, recordedAt: startedAt,
  },
  finalMessage: 'Search added. Tests pending.\n[BRANCHLOOM_REVIEW_PASS]\n[JARVIS_STEP_DONE]',
};
const qa: RunLinkedQa = { reportId: 'first', status: 'failed', startedAt, endedAt: askedAt, linkedAt: endedAt,
  requestedUrl: 'https://example.test/DO-NOT-SHOW', viewportWidth: 800, viewportHeight: 600 };
const question: AgentQuestion = {
  id: 'q', projectId: 'p', cardId: 'c', sessionId: 'run', sessionState: 'running', cardTitle: 'Search',
  cardRevision: 1, currentRevision: 1, cardArchived: false, agentName: 'Agent', receivable: true,
  question: 'Include archived items?', askedAt, answerId: null, answer: null, answerSource: null, answeredAt: null,
  delivery: 'open', deliveredAt: null, deliveryNote: null,
};

it('keeps the session ID through exit, with no report inferred from the transcript or exit code', () => {
  const [start] = agentRunReports({ ...snapshot, sessions: [running] }, 'en', [receipt]);
  const [exit] = agentRunReports(snapshot, 'en');
  expect(start).toMatchObject({ id: 'local:run', state: 'running', at: startedAt, agentName: 'At launch' });
  expect(exit).toMatchObject({ id: start!.id, label: 'Process exited', at: endedAt, state: 'finished', agentName: 'Renamed' });
  for (const row of [start, exit]) {
    expect(row?.report).toBeUndefined();
    expect(JSON.stringify(row)).not.toContain('DO-NOT-SHOW');
  }
});

it('keeps saved answers separate from observed Git and linked QA, even for an already dirty checkout', () => {
  const [entry] = agentRunReports(snapshot, 'de', [{ ...receipt, gitResult: {
    git: { scope: 'project', head: 'b'.repeat(40), dirty: true, checkedAt: endedAt },
    files: ['DO-NOT-SHOW'], fileCount: 1, truncated: false, preexistingChanges: true,
  }, linkedQa: [qa, { ...qa, status: 'passed', reportId: 'last', endedAt },
    { ...qa, status: 'error', reportId: 'before', startedAt: '2025-12-01T10:00:00Z' }] }]);
  expect(entry).toMatchObject({ state: 'finished', label: 'Prozess beendet', report: 'Search added. Tests pending.',
    agentName: 'At launch', commit: 'b'.repeat(40), qaReportId: 'first', qaReportIds: ['first', 'last'] });
  expect(entry?.detail).toContain('Änderungen schon vor dem Start');
  expect(entry?.checks).toBe('Verknüpfte Browser-QA · 1 ohne erfasste Fehler · 1 mit Fehlern');
  expect(JSON.stringify(entry)).not.toContain('DO-NOT-SHOW');
});

it('labels uncertain prior work without claiming the user changed a file', () => {
  const [entry] = agentRunReports(snapshot, 'de', [{ ...receipt,
    launch: { ...receipt.launch!, git: { ...receipt.launch!.git, dirty: null } },
    gitResult: { git: { scope: 'project', head: 'a'.repeat(40), dirty: true, checkedAt: endedAt },
      files: ['DO-NOT-SHOW'], fileCount: 1, truncated: false, preexistingChanges: null } }]);
  expect(entry?.detail).toContain('Änderungen vor dem Start sind unbekannt.');
  expect(entry?.detail).not.toContain('Änderungen schon vor dem Start');
});

it('preserves every valid QA identity in stable order while the original error remains actionable', () => {
  const project = (linkedQa: RunLinkedQa[]) => agentRunReports(snapshot, 'en', [{ ...receipt, linkedQa }])[0]!;
  const pass: RunLinkedQa = { ...qa, reportId: 'another', status: 'passed', endedAt };
  const invalid = { ...qa, reportId: 'invalid', endedAt: '2026-01-03T08:13:00Z' };
  expect(project([qa])).toMatchObject({ qaReportId: 'first', qaReportIds: ['first'] });
  const latest = project([pass, qa, invalid]);
  expect(latest).toMatchObject({ qaReportId: 'first', qaReportIds: ['another', 'first'], checkFailed: true });
  expect(project([invalid, qa, pass])).toEqual(latest);
  expect(project([invalid]).qaReportIds).toBeUndefined();
  expect(JSON.stringify(latest)).not.toContain('DO-NOT-SHOW');
});

it('never upgrades a JSON claim to a passed test, commit or integration receipt', () => {
  const finalMessage = ['```json', JSON.stringify({ summary: 'Added search.', changes: ['Index'],
    tests: 'Tests passed', blockers: ['Awaiting review'], commit: 'a'.repeat(40), integrated: true,
    reasoning: 'DO-NOT-SHOW', logs: ['DO-NOT-SHOW'] }), '```'].join('\n');
  const [item] = agentRunReports(snapshot, 'fr', [{ ...receipt, finalMessage }]);
  expect(item?.report).toBe('Added search.\nModifications — Index\nTests — Tests passed\nPoints bloquants — Awaiting review');
  expect(item?.state).toBe('finished');
  expect(item?.checks).toBeUndefined();
  expect(item?.commit).toBeUndefined();
});

it('rejects events, reasoning and malformed answers instead of displaying raw payloads', () => {
  for (const finalMessage of ['{"type":"reasoning","message":"hidden"}', '{"summary":"incomplete', '<think>hidden</think>',
    '{"type":"item.completed"}\n{"message":"hidden"}', '[JARVIS_STEP_DONE]']) {
    expect(agentRunReports(snapshot, 'en', [{ ...receipt, finalMessage }])[0]?.report).toBeUndefined();
  }
});

it('rejects evidence outside the selected project, card, session or launch, including linked checks', () => {
  const other: SessionRunEvidence[] = [{ ...receipt, projectId: 'other' }, { ...receipt, cardId: 'other' },
    { ...receipt, sessionId: 'other' }, { ...receipt, launch: { ...receipt.launch!, sessionId: 'other' } }];
  const rows = agentRunReports({ ...snapshot, sessions: [session, session, { ...session, projectId: 'other' },
    { ...session, id: 'missing', cardId: 'missing' }] }, 'en', other.map(row => ({ ...row, linkedQa: [qa] })));
  expect(rows).toEqual(agentRunReports(snapshot, 'en'));
});

it('never borrows a launch HEAD, a partial hash, a mismatched scope or a pre-exit Git observation', () => {
  const git = receipt.launch!.git;
  for (const invalid of [git, { ...git, checkedAt: endedAt, head: 'abc1234' },
    { ...git, checkedAt: endedAt, scope: 'card-worktree' as const }]) {
    const [item] = agentRunReports(snapshot, 'en', [{ ...receipt, gitResult: {
      git: invalid, files: [], fileCount: 0, truncated: false, preexistingChanges: false,
    } }]);
    expect(item?.commit).toBeUndefined();
  }
});

it('surfaces only the latest receivable question on that live card and revision', () => {
  const live = { ...snapshot, sessions: [running] };
  const stale = [{ ...question, delivery: 'delivered' as const }, { ...question, receivable: false }, { ...question, projectId: 'other' },
    { ...question, cardId: 'other' }, { ...question, sessionId: 'other' }];
  expect(agentRunReports(live, 'en', [], stale)).toEqual(agentRunReports(live, 'en'));
  expect(agentRunReports(snapshot, 'en', [], [question])[0]?.questionId).toBeUndefined();
  const revised = { ...live, team: { workspaceId: 'w', revisions: { c: 2 } } };
  expect(agentRunReports(revised, 'en', [], [question])[0]?.questionId).toBeUndefined();
  expect(agentRunReports(live, 'zh-CN', [], [{ ...question, id: 'old', askedAt: startedAt }, question])[0])
    .toMatchObject({ state: 'running', questionId: 'q', detail: question.question, at: askedAt, label: '有待回答的问题' });
});

it('surfaces the question a run ended with until it is answered', () => {
  const ended = { ...question, sessionState: 'exited', receivable: false, ended: true };
  expect(agentRunReports(snapshot, 'de', [receipt], [ended])[0]).toMatchObject({ state: 'attention', label: 'Rückfrage offen', questionId: 'q', detail: question.question, at: askedAt });
  expect(agentRunReports(snapshot, 'de', [receipt], [{ ...ended, ended: false, answerId: 'a', delivery: 'prepared' }])[0]).toMatchObject({ state: 'finished' });
});

it('still surfaces it after somebody only sorted the card, also in a shared project', () => {
  const live = { ...snapshot, sessions: [running] }, sorted = { ...question, currentRevision: 2 };
  const shared = (c: number) => ({ ...live, team: { workspaceId: 'w', revisions: { c } } });
  for (const shown of [live, shared(2)]) expect(agentRunReports(shown, 'en', [], [sorted])[0]?.questionId).toBe('q');
  // Somebody edited the card after the questions were read. Only the next read knows whether this one still fits.
  expect(agentRunReports(shared(3), 'en', [], [sorted])[0]?.questionId).toBeUndefined();
});

it('names the usage limit and the planned time instead of a plain stop', () => {
  const limitWait = { program: 'Codex', reachedAt: endedAt, resetsAt: endedAt, resumeAt: endedAt, ask: null, detail: null, waitsForSlot: false };
  const held: Session = { ...session, state: 'stopped', exitCode: null, limitWait };
  const [row] = agentRunReports({ ...snapshot, sessions: [held] }, 'de');
  expect(row).toMatchObject({ state: 'stopped', label: 'Nutzungslimit erreicht' });
  expect(row!.limit).toMatch(/^Geht .* weiter$/);
  const next = (change: object) => agentRunReports({ ...snapshot, sessions: [{ ...held, limitWait: { ...limitWait, ...change } }] }, 'en')[0]!;
  expect(next({ resumeAt: null, ask: 'weekly' })).toMatchObject({ state: 'attention', label: 'Usage limit reached',
    limit: 'The weekly limit is reached. Branchloom continues only if you agree.' });
  // A start error can name a folder. It stays on the card.
  expect(next({ resumeAt: null, ask: 'blocked', detail: '/private/folder is missing' }).limit).toBe('Branchloom does not go on by itself here.');
  expect(next({ waitsForSlot: true }).limit).toBe('Waiting for a free slot');
});

it('keeps failed and interrupted attempts in history after a retry, independent of exit order', () => {
  const sessions: Session[] = [{ ...session, state: 'failed', exitCode: 9 }, { ...running, id: 'retry', startedAt: askedAt },
    { ...session, state: 'failed', id: 'interrupted', exitCode: null }, { ...session, state: 'stopped', id: 'stopped' }];
  const rows = agentRunReports({ ...snapshot, sessions, interruptedSessions: [{ sessionId: 'interrupted',
    projectId: 'p', cardId: 'c', agentName: 'Agent', cardTitle: 'Search', interruptedAt: endedAt, worktreePath: null }] },
    'ru', [receipt]);
  expect(rows.find(row => row.sessionId === 'run')).toMatchObject({ state: 'attention', superseded: true, detail: 'Код выхода 9' });
  expect(rows.find(row => row.sessionId === 'interrupted')).toMatchObject({ label: 'Выполнение прервано', superseded: true });
  expect(rows.find(row => row.sessionId === 'stopped')?.state).toBe('stopped');
  expect(rows.find(row => row.sessionId === 'retry')?.superseded).toBeUndefined();
  expect(rows.some(row => row.report)).toBe(false);
});

it('says that a running agent does not get on, and what shows it', () => {
  const standstill = { kind: 'command' as const, since: askedAt, text: 'npm run dev' };
  const read = (more: Partial<Session> = {}, questions: AgentQuestion[] = []) => agentRunReports({ ...snapshot, sessions: [{ ...running, standstill, ...more }] }, 'en', [receipt], questions)[0]!;
  expect(read()).toMatchObject({ state: 'running', label: 'Command takes long', stuck: { since: askedAt } });
  expect(read().stuck!.text).toMatch(/^This command has been running since .+: npm run dev$/);
  // Its question comes first, and an ended run has its own words.
  expect(read({}, [question])).toMatchObject({ questionId: 'q', label: 'Open question' });
  expect(read({}, [question]).stuck).toBeUndefined();
  expect(read({ state: 'exited', endedAt, exitCode: 0 }).stuck).toBeUndefined();
});
