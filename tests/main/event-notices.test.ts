import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { recordAgentQuestion } from '../../src/main/agent-questions';
import { changeCardWait, releaseCardWaits } from '../../src/main/card-waits';
import { noticeSources } from '../../src/main/event-notice-source';
import { EventNotices, type EventNoticeDevice } from '../../src/main/event-notices';
import { reviseReviewedPlan, saveReviewedPlan } from '../../src/main/plan-review';
import { ProjectQueueEngine } from '../../src/main/queue';
import { saveStandstills } from '../../src/main/standstills';
import { StudioStore } from '../../src/main/store';
import { WorkflowEngine } from '../../src/main/workflows';
import { EVENT_KINDS, type EventNoticeStatus } from '../../src/shared/event-notices';

const cleanup: Array<() => void> = [];
afterEach(() => { vi.useRealTimers(); for (const run of cleanup.splice(0).reverse()) run(); });

const allOn = Object.fromEntries(EVENT_KINDS.map((kind) => [kind, { notify: true, sound: 'off' as const }]));

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-event-notices-'));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  cleanup.push(() => store.close());
  const project = store.createProject({ name: 'Secret project', path: root });
  const { columns, agents } = store.snapshot(project.id);
  const card = (title = 'Secret card') => store.createCard({ projectId: project.id, columnId: columns[0]!.id, title });
  const run = (cardId: string, agentId = agents[0]!.id) => {
    const session = store.createSession({ cardId, agentId });
    store.db.prepare(`INSERT INTO session_card_revisions (session_id, card_id, content_revision)
      SELECT ?, id, content_revision FROM cards WHERE id = ?`).run(session.id, cardId);
    return session;
  };
  const notify = vi.fn<EventNoticeDevice['notify']>();
  const signal = vi.fn<EventNoticeDevice['signal']>();
  const device = { notify, signal, focused: () => false };
  let time = Date.now();
  const open = (extra: Partial<EventNoticeDevice> = {}) => {
    const notices = new EventNotices(store, root, { ...device, ...extra }, () => new Date(time));
    cleanup.push(() => notices.dispose());
    return notices;
  };
  return { root, store, project, columns, agents, card, run, notify, signal, open, wait: (ms: number) => { time += ms; },
    /** The app keeps looking, so the computer is awake. */
    pass: (notices: EventNotices, minutes: number) => { for (; minutes > 0; minutes--) { time += 60_000; notices.look(); } } };
}

it('announces a finished card by its own name and opens the card', () => {
  const f = fixture(), card = f.card('Bridge');
  const flow = f.store.createWorkflow({ projectId: f.project.id, name: 'Automatik: Bridge', cardIds: [card.id], steps: [
    { id: 'work', columnId: f.columns[0]!.id, agentId: f.agents[0]!.id, requireApproval: false }, { id: 'look', columnId: f.columns[1]!.id, agentId: null, requireApproval: false }] });
  f.store.db.prepare("UPDATE workflows SET state = 'paused', current_step = 1 WHERE id = ?").run(flow.id);
  f.store.db.prepare("INSERT INTO workflow_progress (workflow_id, step_index, card_id, state) VALUES (?, 1, ?, 'manual_wait')").run(flow.id, card.id);
  expect(noticeSources(f.store, 'waiting', '', new Date(), new Set(), [])).toEqual([expect.objectContaining({ title: 'Bridge', cards: [card.id],
    open: { kind: 'card', id: `look:${flow.id}`, projectId: f.project.id, sourceId: card.id } })]);
});

const kinds = (status: EventNoticeStatus) => status.recent.map((item) => item.kind);
const ask = (store: StudioStore, sessionId: string) =>
  recordAgentQuestion(store, { sessionId, requestId: randomUUID(), question: 'Which secret should I use?' });

function check(store: StudioStore, projectId: string, cardId: string, id: string, status = 'failed') {
  const stamp = new Date(Date.now() + 1).toISOString();
  store.db.prepare(`INSERT INTO card_qa_reports (id,card_id,project_id,requested_url,final_url,started_at,ended_at,status,diagnostics_json,note)
    VALUES (?,?,?,?,?,?,?,?,?,?)`).run(id, cardId, projectId, 'http://127.0.0.1:5173/', null, stamp, stamp, status, '[]', null);
}

describe('event notices', () => {
  it('stay completely off until a person turns an event on', () => {
    const { store, card, run, notify, signal, open } = fixture();
    const notices = open();
    expect(Object.values(notices.status().preferences.events)).toEqual(EVENT_KINDS.map(() => ({ notify: false, sound: 'off' })));
    const session = run(card().id);
    ask(store, session.id);
    store.finishSession(session.id, 'failed', 1);
    notices.look();
    expect(notify).not.toHaveBeenCalled();
    expect(signal).not.toHaveBeenCalled();
    expect(notices.status().recent).toEqual([]);
  });

  it('announce each event exactly once and only for the chosen kinds', () => {
    const { store, project, card, run, notify, open } = fixture();
    const notices = open();
    notices.save({ events: { question: { notify: true, sound: 'off' }, crash: { notify: true, sound: 'off' } } });
    const asking = card(), failing = card(), finishing = card();
    const first = run(asking.id), second = run(failing.id), third = run(finishing.id);
    ask(store, first.id);
    notices.look();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.lastCall![1]).toEqual({ kind: 'card', id: `card:${asking.id}`, projectId: project.id, sourceId: asking.id });
    store.finishSession(third.id, 'exited', 0);
    store.finishSession(second.id, 'failed', 1);
    notices.look(); notices.look(); notices.look();
    expect(notify).toHaveBeenCalledTimes(2);
    expect(notify.mock.lastCall![1]).toMatchObject({ sourceId: failing.id });
    expect(kinds(notices.status())).toEqual(['crash', 'question']);
  });

  it('do not announce what happened before the event was turned on or before the start', () => {
    const { store, card, run, notify, open } = fixture();
    const before = open();
    const old = run(card().id);
    ask(store, old.id);
    before.save({ events: allOn });
    before.look();
    expect(notify).not.toHaveBeenCalled();
    before.dispose();

    ask(store, old.id);
    const restarted = open();
    restarted.look();
    expect(restarted.status().preferences.events.question.notify).toBe(true);
    expect(notify).not.toHaveBeenCalled();
    ask(store, old.id);
    restarted.look();
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('say that a card is free once it waits for nothing any more', () => {
    const { store, project, columns, card, notify, open } = fixture();
    const first = card('Draw the menu'), second = card('Agree on prices'), next = card('Print the menu'), known = card('Known already');
    const finish = (id: string) => store.moveCard({ id, columnId: columns.find(item => item.name === 'Done')!.id });
    const revision = (id: string) => store.db.prepare('SELECT content_revision FROM cards WHERE id=?').pluck().get(id) as number;
    const release = (id: string, child: string) => releaseCardWaits(store, { prerequisiteCardId: id, revision: revision(id), cardIds: [child], released: true });
    const link = (cardId: string, prerequisiteCardId: string, waits = true) => changeCardWait(store, { cardId, prerequisiteCardId, waits });
    for (const one of [first, second]) link(next.id, one.id);
    link(known.id, first.id);
    finish(first.id); release(first.id, known.id);
    const notices = open();
    notices.save({ events: { free: { notify: true, sound: 'off' } } });
    release(first.id, next.id);
    finish(second.id);
    notices.look();
    expect(notify).not.toHaveBeenCalled();

    release(second.id, next.id);
    notices.look(); notices.look();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.lastCall!.slice(0, 2)).toEqual([{ title: 'Karte ist frei', body: 'In Branchloom ansehen.' },
      { kind: 'card', id: `card:${next.id}`, projectId: project.id, sourceId: next.id }]);
    const releasedAt = store.db.prepare('SELECT max(released_at) FROM card_dependency_releases').pluck().get();
    expect(notices.status().recent).toMatchObject([{ kind: 'free', title: 'Print the menu', projectName: 'Secret project', at: releasedAt }]);

    // Blocked again and free again is news. A card without any link never waited.
    releaseCardWaits(store, { prerequisiteCardId: second.id, revision: revision(second.id), cardIds: [next.id], released: false });
    notices.look();
    expect(notices.status().recent).toEqual([]);
    release(second.id, next.id);
    notices.look();
    expect(notify).toHaveBeenCalledTimes(2);
    for (const one of [first, second]) link(next.id, one.id, false);
    expect(notices.status().recent).toEqual([]);
  });

  it('do not call a card free that is already worked on, finished, archived, a reference or shared with a team', () => {
    const { store, project, columns, card, run, notify, open } = fixture();
    const first = card(), done = columns.find(item => item.name === 'Done')!.id;
    const cards = Array.from({ length: 6 }, () => card());
    for (const { id } of cards) changeCardWait(store, { cardId: id, prerequisiteCardId: first.id, waits: true });
    const notices = open();
    notices.save({ events: { free: { notify: true, sound: 'off' } } });
    store.moveCard({ id: first.id, columnId: done });
    const revision = store.db.prepare('SELECT content_revision FROM cards WHERE id=?').pluck().get(first.id) as number;
    releaseCardWaits(store, { prerequisiteCardId: first.id, revision, cardIds: cards.map(item => item.id), released: true });
    const session = run(cards[0]!.id);
    store.finishSession(session.id, 'exited', 0);
    store.moveCard({ id: cards[1]!.id, columnId: done });
    store.setCardArchived({ id: cards[2]!.id, archived: true });
    store.db.prepare('UPDATE cards SET completed_at=? WHERE id=?').run(new Date().toISOString(), cards[3]!.id);
    store.db.prepare("INSERT INTO card_references VALUES (?, 's', '2026-01-01T00:00:00.000Z')").run(cards[5]!.id);
    notices.look();
    expect(notices.status().recent.map(item => item.open.sourceId)).toEqual([cards[4]!.id]);
    expect(notify).toHaveBeenCalledTimes(1);
    store.db.prepare("INSERT INTO team_workspaces (id, name, created_at) VALUES ('w', 'Team', ?)").run(new Date().toISOString());
    store.db.prepare(`INSERT INTO team_projects (workspace_id, project_id, added_at) VALUES ('w', ?, ?)`).run(project.id, new Date().toISOString());
    expect(notices.status().recent).toEqual([]);
  });

  it('keep every private text out of the notification', () => {
    const { store, card, run, notify, open } = fixture();
    const notices = open();
    notices.save({ events: allOn, language: 'en' });
    ask(store, run(card().id).id);
    notices.look();
    expect(notify.mock.lastCall![0]).toEqual({ title: 'Question from an agent', body: 'Open Branchloom to see it.' });
    expect(notices.status().recent[0]).toMatchObject({ title: 'Secret card', projectName: 'Secret project' });
  });

  it('count several events of one kind in a single notification without choosing one of them', () => {
    const { store, card, run, notify, open } = fixture();
    const notices = open();
    notices.save({ events: allOn, language: 'de' });
    for (let index = 0; index < 3; index++) ask(store, run(card(`Card ${index}`).id).id);
    notices.look();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.lastCall!.slice(0, 2)).toEqual([{ title: 'Rückfrage von einem Agenten (3)', body: 'In Branchloom ansehen.' }, null]);
    expect(notices.status().recent).toHaveLength(3);
  });

  it('report a stopped run as nothing and an interrupted run through the existing inbox only', () => {
    const { store, card, run, notify, open } = fixture();
    const notices = open();
    notices.save({ events: allOn });
    store.finishSession(run(card().id).id, 'stopped', null);
    store.interruptSessionOnShutdown(run(card().id).id);
    notices.look();
    expect(notify).not.toHaveBeenCalled();
  });

  it('announce a failed check with its report and leave out a passed one', () => {
    const { store, project, card, notify, open } = fixture();
    const notices = open();
    notices.save({ events: allOn });
    const target = card();
    check(store, project.id, target.id, 'passed-check', 'passed');
    check(store, project.id, target.id, 'failed-check');
    notices.look();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.lastCall![1]).toEqual({ kind: 'qa', id: 'qa:failed-check', projectId: project.id, sourceId: target.id });
  });

  it('announce a finished plan once', () => {
    const { store, project, columns, notify, open } = fixture();
    const save = () => saveReviewedPlan(store, { projectId: project.id, request: 'Secret request', proposal: {
      title: 'Plan', explanation: 'Synthetic.', cards: [{ title: 'Task', description: 'Test.' }], columnIds: [columns[1]!.id] } });
    const notices = open();
    notices.planned(save().id);
    notices.save({ events: allOn });
    notices.look();
    expect(notify).not.toHaveBeenCalled();
    const plan = save();
    notices.planned(plan.id); notices.planned(plan.id); notices.look();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.lastCall![1]).toEqual({ kind: 'plan', id: `plan:${plan.id}`, projectId: project.id, sourceId: plan.id });
    reviseReviewedPlan(store, { planId: plan.id, fingerprint: plan.fingerprint, proposal: { ...plan.proposal, title: 'Edited by the person' } });
    notices.look();
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('announce ten minutes without output once and again after new output', () => {
    const { store, card, run, notify, open, pass } = fixture();
    const notices = open();
    notices.save({ events: allOn });
    const session = run(card().id);
    store.appendOutput(session.id, 'Working');
    pass(notices, 9);
    expect(notify).not.toHaveBeenCalled();
    pass(notices, 2); notices.look();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(kinds(notices.status())).toEqual(['silent']);
    store.db.prepare('UPDATE sessions SET last_output_at = ? WHERE id = ?').run(new Date(Date.now() + 11 * 60_000).toISOString(), session.id);
    notices.look();
    expect(notify).toHaveBeenCalledTimes(1);
    pass(notices, 11);
    expect(notify).toHaveBeenCalledTimes(2);
  });

  it('do not count the time in which the computer slept as silence', () => {
    const { store, card, run, notify, open, wait, pass } = fixture();
    const notices = open();
    notices.save({ events: allOn });
    const session = run(card().id);
    store.appendOutput(session.id, 'Working');
    pass(notices, 5);
    wait(8 * 3_600_000); notices.look();
    pass(notices, 9);
    expect(notify).not.toHaveBeenCalled();
    pass(notices, 1);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(kinds(notices.status())).toEqual(['silent']);
    // It is still the same silence after the next night.
    wait(8 * 3_600_000); notices.look();
    expect(kinds(notices.status())).toEqual(['silent']);
    pass(notices, 12);
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('do not report silence while the agent waits for the answer to its question', () => {
    const { store, card, run, notify, open, wait } = fixture();
    const notices = open();
    notices.save({ events: allOn });
    ask(store, run(card().id).id);
    notices.look();
    wait(30 * 60_000); notices.look();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(kinds(notices.status())).toEqual(['question']);
  });

  it('announce a workflow that needs a decision, but not one the person paused', () => {
    const { store, project, columns, agents, card, notify, open } = fixture();
    const runner = { start: ({ cardId, agentId }: { cardId: string; agentId: string }) => store.createSession({ cardId, agentId }), hasLiveProcess: () => true, stop: (id: string) => { store.finishSession(id, 'stopped', null); } };
    const engine = new WorkflowEngine(store, runner as never);
    const notices = open();
    notices.save({ events: allOn });
    const step = (requireApproval: boolean) => ({ id: randomUUID(), columnId: columns[1]!.id, agentId: agents[0]!.id, requireApproval });
    const gated = store.createWorkflow({ projectId: project.id, name: 'Gated', cardIds: [card().id], steps: [step(true)] });
    const free = store.createWorkflow({ projectId: project.id, name: 'Free', cardIds: [card().id], steps: [step(false)] });
    engine.setState({ id: free.id, state: 'running' });
    expect(engine.setState({ id: free.id, state: 'paused' })).toMatchObject({ state: 'paused' });
    const untouched = store.createWorkflow({ projectId: project.id, name: 'Untouched', cardIds: [card().id], steps: [step(false)] });
    store.setWorkflowState(untouched.id, 'running'); store.setWorkflowState(untouched.id, 'paused');
    expect(store.workflow(untouched.id).pauseReason).toBe('user');
    notices.look();
    expect(notify).not.toHaveBeenCalled();
    expect(engine.setState({ id: gated.id, state: 'running' })).toMatchObject({ state: 'paused', pauseReason: 'approval' });
    notices.look(); notices.look();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.lastCall![1]).toEqual({ kind: 'workflow', id: `workflow:${gated.id}`, projectId: project.id, sourceId: gated.id });
  });

  it('announce a queue that stopped by itself, but not one the person paused', () => {
    const { store, project, columns, agents, card, notify, open } = fixture();
    const engine = new WorkflowEngine(store, { start: () => { throw new Error('unused'); } } as never);
    const queue = new ProjectQueueEngine(store, engine);
    cleanup.push(() => queue.dispose());
    const notices = open();
    notices.save({ events: allOn });
    const template = store.createWorkflow({ projectId: project.id, name: 'Route', cardIds: [card().id],
      steps: [{ id: randomUUID(), columnId: columns[1]!.id, agentId: agents[0]!.id, requireApproval: false }] });
    store.saveProjectQueue({ projectId: project.id, state: 'running', templateWorkflowId: template.id, activeWorkflowId: null, pauseReason: null });
    expect(queue.setState({ projectId: project.id, state: 'paused' }).state).toBe('paused');
    notices.look();
    expect(notify).not.toHaveBeenCalled();
    store.saveProjectQueue({ projectId: project.id, state: 'running', templateWorkflowId: template.id, activeWorkflowId: null, pauseReason: null });
    notices.look();
    store.saveProjectQueue({ projectId: project.id, state: 'paused', templateWorkflowId: template.id, activeWorkflowId: null,
      pauseReason: 'Queue hat 50 sofortige Übergänge erreicht.' });
    notices.look(); notices.look();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.lastCall![1]).toEqual({ kind: 'queue', id: `queue:${project.id}`, projectId: project.id, sourceId: project.id });
  });

  it('announce a stopped queue through the workflow that needs the decision', () => {
    const { store, project, columns, agents, card, notify, open } = fixture();
    const engine = new WorkflowEngine(store, { start: () => { throw new Error('unused'); } } as never);
    const notices = open();
    notices.save({ events: allOn });
    const flow = store.createWorkflow({ projectId: project.id, name: 'Gated', cardIds: [card().id],
      steps: [{ id: randomUUID(), columnId: columns[1]!.id, agentId: agents[0]!.id, requireApproval: true }] });
    engine.setState({ id: flow.id, state: 'running' });
    store.saveProjectQueue({ projectId: project.id, state: 'paused', templateWorkflowId: flow.id, activeWorkflowId: flow.id, pauseReason: 'Freigabe fehlt.' });
    notices.look();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.lastCall![1]).toMatchObject({ kind: 'workflow', sourceId: flow.id });
  });

  it('do not lose an event when another setting changes at the same moment', () => {
    const { store, card, run, notify, open } = fixture();
    const notices = open();
    notices.save({ events: { done: { notify: true, sound: 'off' } } });
    store.finishSession(run(card().id).id, 'exited', 0);
    notices.save({ volume: 20, events: { crash: { notify: true, sound: 'off' } } });
    notices.look();
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('report one cause once: the failed run, not also the workflow it paused', () => {
    const { store, project, columns, agents, card, notify, open, wait } = fixture();
    const started: string[] = [];
    const engine = new WorkflowEngine(store, { start: ({ cardId, agentId }: { cardId: string; agentId: string }) => {
      const session = store.createSession({ cardId, agentId }); started.push(session.id); return session;
    }, hasLiveProcess: () => false, stop: () => undefined } as never);
    const notices = open();
    notices.save({ events: allOn });
    const flow = store.createWorkflow({ projectId: project.id, name: 'Route', cardIds: [card().id],
      steps: [{ id: randomUUID(), columnId: columns[1]!.id, agentId: agents[0]!.id, requireApproval: false }] });
    engine.setState({ id: flow.id, state: 'running' });
    const failed = store.finishSession(started[0]!, 'failed', 1);
    notices.look();
    engine.onSessionFinished(failed);
    expect(store.workflow(flow.id)).toMatchObject({ state: 'paused', pauseReason: 'review' });
    wait(3_000); notices.look();
    wait(10 * 60_000); notices.look();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(kinds(notices.status())).toEqual(['crash']);
  });

  it('announce that an agent does not get on once, under its own kind if that is on', () => {
    for (const both of [true, false]) {
      const { store, card, run, notify, open, wait, pass } = fixture();
      const notices = open();
      notices.save({ events: both ? allOn : { report: allOn.report! } });
      const session = run(card().id), now = Date.now();
      store.appendOutput(session.id, 'Working');
      const at = store.db.prepare('SELECT last_output_at FROM sessions WHERE id = ?').pluck().get(session.id) as string;
      pass(notices, 11);
      expect(notify).toHaveBeenCalledTimes(both ? 1 : 0);
      // What the manager writes into the chat after 15 minutes.
      const { news } = saveStandstills(store.db, [{ key: `silent:${session.id}:${at}`, sessionId: session.id, projectId: session.projectId, cardId: session.cardId, title: '', kind: 'silent', since: at, text: '' }], now);
      store.db.prepare("INSERT INTO manager_watch_reports (project_id, origin, started_at, ended_at, state, attention, result_json) VALUES (?, 'notice', ?, ?, 'done', 1, ?)")
        .run(session.projectId, new Date(now + 16 * 60_000).toISOString(), new Date(now + 16 * 60_000).toISOString(), JSON.stringify({ hints: [{ key: news[0]!.key, kind: 'silent' }] }));
      wait(5 * 60_000); notices.look(); notices.look();
      expect(notify).toHaveBeenCalledTimes(1);
      expect(kinds(notices.status())).toEqual([both ? 'silent' : 'report']);
    }
  });

  it('stay silent during quiet hours and do not repeat those events afterwards', () => {
    const { store, card, run, notify, signal, open } = fixture();
    const night = new Date(2026, 11, 22, 23, 30), morning = new Date(2026, 11, 23, 8, 30);
    let time = night;
    const notices = new EventNotices(store, fixture().root, { notify, signal, focused: () => false }, () => time);
    cleanup.push(() => notices.dispose());
    notices.save({ events: { question: { notify: true, sound: 'bell' } }, quiet: { enabled: true, start: '22:00', end: '08:00' } });
    ask(store, run(card().id).id);
    notices.look();
    expect(notify).not.toHaveBeenCalled();
    expect(signal).toHaveBeenLastCalledWith({ sound: 'off', volume: 60 });
    expect(kinds(notices.status())).toEqual(['question']);
    time = morning;
    notices.look();
    expect(notify).not.toHaveBeenCalled();
    ask(store, run(card().id).id);
    notices.look();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(signal).toHaveBeenLastCalledWith({ sound: 'bell', volume: 60 });
  });

  it('play one sound for one moment, the most urgent one, and show no system notice in the foreground', () => {
    const { store, card, run, notify, signal, open } = fixture();
    const notices = open({ focused: () => true });
    notices.save({ volume: 30, events: { question: { notify: true, sound: 'drop' }, done: { notify: true, sound: 'chord' } } });
    const done = run(card().id);
    store.finishSession(done.id, 'exited', 0);
    ask(store, run(card().id).id);
    notices.look();
    expect(notify).not.toHaveBeenCalled();
    expect(signal).toHaveBeenCalledTimes(1);
    expect(signal).toHaveBeenCalledWith({ sound: 'drop', volume: 30 });
    expect(kinds(notices.status())).toHaveLength(2);
  });

  it('leave out muted agents', () => {
    const { store, agents, card, run, notify, open } = fixture();
    const notices = open();
    notices.save({ events: allOn, mutedAgentIds: [agents[0]!.id] });
    ask(store, run(card().id, agents[0]!.id).id);
    store.finishSession(run(card().id, agents[1]!.id).id, 'exited', 0);
    notices.look();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(kinds(notices.status())).toEqual(['done']);
  });

  it('hide an event whose card was archived in the meantime', () => {
    const { store, card, run, open } = fixture();
    const notices = open();
    notices.save({ events: allOn });
    const target = card();
    store.finishSession(run(target.id).id, 'exited', 0);
    notices.look();
    expect(notices.status().recent).toHaveLength(1);
    store.db.prepare('UPDATE cards SET archived_at = ? WHERE id = ?').run(new Date().toISOString(), target.id);
    expect(notices.status().recent).toEqual([]);
  });

  it('look by itself only while an event is on, and soon after a run changed', () => {
    vi.useFakeTimers();
    const { store, card, run, notify, open } = fixture();
    const notices = open();
    notices.changed();
    expect(vi.getTimerCount()).toBe(0);
    notices.save({ events: { done: { notify: true, sound: 'off' } } });
    store.finishSession(run(card().id).id, 'exited', 0);
    notices.changed(); notices.changed();
    vi.advanceTimersByTime(2_000);
    expect(notify).toHaveBeenCalledTimes(1);
    store.finishSession(run(card().id).id, 'exited', 0);
    vi.advanceTimersByTime(5_000);
    expect(notify).toHaveBeenCalledTimes(2);
    notices.save({ events: { done: { notify: false, sound: 'off' } } });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('keep the settings after a restart and reject broken input without losing them', () => {
    const { root, open } = fixture();
    const notices = open();
    notices.save({ events: { plan: { notify: false, sound: 'chord' } }, volume: 80, language: 'fr' });
    for (const input of [null, { events: { plan: { notify: 'yes', sound: 'bell' } } }, { events: { other: { notify: true, sound: 'off' } } },
      { events: { plan: { notify: true, sound: 'https://example.test/a.mp3' } } }, { volume: 101 }, { quiet: { enabled: true, start: '25:00', end: '08:00' } },
      { mutedAgentIds: ['x'] }, { language: 'xx' }, { unknown: true }])
      expect(() => notices.save(input as never)).toThrow('Invalid event notice settings.');
    const saved = open().status().preferences;
    expect(saved.events.plan).toEqual({ notify: false, sound: 'chord' });
    expect(saved).toMatchObject({ volume: 80, language: 'fr' });
    expect(readFileSync(join(root, 'event-notices.json'), 'utf8')).not.toContain('Secret');
    writeFileSync(join(root, 'event-notices.json'), '{broken');
    expect(open().status().preferences.events.plan).toEqual({ notify: false, sound: 'off' });
  });

  it('say when the operating system could not show a notification, until one works again', () => {
    const { store, card, run, open } = fixture();
    let works = false;
    const notices = open({ notify: (_text, _open, done) => done(works) });
    notices.save({ events: allOn });
    store.finishSession(run(card().id).id, 'exited', 0);
    notices.look();
    expect(notices.status().failed).toBe(true);
    works = true;
    store.finishSession(run(card().id).id, 'exited', 0);
    notices.look();
    expect(notices.status().failed).toBe(false);
  });
});
