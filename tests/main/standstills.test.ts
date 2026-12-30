import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { answerAgentQuestions, recordAgentQuestion } from '../../src/main/agent-questions';
import { cardLinks } from '../../src/main/card-links';
import { noticeSources } from '../../src/main/event-notice-source';
import { localCardStates } from '../../src/main/local-card-states';
import { ManagerWatch } from '../../src/main/manager-watch';
import { watchOverview } from '../../src/main/manager-watch-store';
import type { RunSign } from '../../src/main/open-commands';
import { projectChatSettings } from '../../src/main/project-chat-recipient';
import { stateFields } from '../../src/main/project-card-states';
import { setProjectRunPause } from '../../src/main/project-pause';
import { markStandstills } from '../../src/main/standstills';
import { openLimitWait } from '../../src/main/usage-limit-wait';
import { finishedCard, put } from './finished-card';

const MINUTE = 60_000;
let card: ReturnType<typeof finishedCard>;
let now: number, watch: ManagerWatch, signs: Map<string, RunSign>, stopped: string[], reported: string[];

const never = () => { throw new Error('Nobody starts or changes anything here'); };
const build = () => new ManagerWatch(card.store, { takesPoints: never, complete: never, launch: never, retry: never, boardChanged: never, stop: id => { stopped.push(id); card.store.finishSession(id, 'stopped', null); },
  sign: id => signs.get(id) ?? null }, { now: () => now, execute: never, onReport: id => { reported.push(id); } });
/** The app looks every half minute, and so does this one. */
const wait = async (minutes: number) => { for (let left = minutes * 2; left > 0; left--) { now += MINUTE / 2; await watch.poll(); } };
const at = (id: string, time = now) => card.store.db.prepare('UPDATE sessions SET last_output_at = ? WHERE id = ?').run(new Date(time).toISOString(), id);
/** The agent does something that can be seen, and maybe waits for a command from then on. */
const sign = (id: string, command: string | null = null) => { at(id); signs.set(id, { at: now, command: command === null ? null : { command, at: now } }); };
const begin = (where: { card?: string } = {}) => {
  const session = card.begin(where);
  card.store.db.prepare('UPDATE sessions SET started_at = ? WHERE id = ?').run(new Date(now).toISOString(), session.id);
  sign(session.id);
  return session;
};
const view = () => watchOverview(card.store, card.projectId);
const notices = () => view().reports.filter(report => report.by === 'notice');
const hint = () => notices()[0]!.hints[0]!;
const shown = (id: string) => markStandstills(card.store.db, [card.store.session(id)])[0]!.standstill;
const print = (id: string, text: string) => card.store.db.prepare("UPDATE sessions SET output = output || ? WHERE id = ?").run(text, id);
const fail = (id: string, times: number, error = 'Error: Cannot find module "left-pad"') => { for (let i = 0; i < times; i++) print(id, `> npm test\r\n${error}\r\nBefehl beendet (Exit 1): npm test\r\n`); };
const secondCard = () => card.store.createCard({ projectId: card.projectId, columnId: card.columnId, title: 'Regal' }).id;

beforeEach(() => {
  card = finishedCard({ title: 'Kasse' });
  now = Date.now(); signs = new Map(); stopped = []; reported = [];
  watch = build();
});
afterEach(() => { watch.dispose(); card.remove(); });

describe('an agent that does not get on', () => {
  it('is reported after 15 minutes without a sign, without any order, and goes on', async () => {
    const run = begin(), since = new Date(now).toISOString();
    await wait(14.5);
    expect(view().reports).toEqual([]);
    expect(shown(run.id)).toBeUndefined();
    await wait(1);
    expect(view()).toMatchObject({ order: null, reports: [{ by: 'notice', state: 'done', seen: false, cards: [], actions: [],
      hints: [{ kind: 'silent', cardId: card.cardId, title: 'Kasse', proof: { kind: 'silent', since, text: '' } }] }] });
    expect(hint().over).toBeUndefined();
    expect(shown(run.id)).toEqual({ kind: 'silent', since, text: '' });
    expect(card.store.session(run.id).state).toBe('running');
    expect(stopped).toEqual([]);
    expect(reported).toEqual([card.projectId]);
  });

  it('is named once, and only after twice the time when it happens again', async () => {
    const run = begin();
    await wait(16);
    await wait(60);
    expect(notices()).toHaveLength(1);
    now += 1; sign(run.id);
    expect(hint().over).toBe('moves');
    expect(shown(run.id)).toBeUndefined();
    await wait(29);
    expect(notices()).toHaveLength(1);
    await wait(2);
    expect(notices()).toHaveLength(2);
    expect(notices().map(report => report.hints[0]!.over)).toEqual([undefined, 'moves']);
  });

  it('is left alone while its stream still gives signs that are not shown', async () => {
    const run = begin();
    for (let i = 0; i < 6; i++) { await wait(10); signs.set(run.id, { at: now, command: null }); }
    expect(notices()).toEqual([]);
  });

  it('gets 30 minutes for one command, then the command is named without the shell around it', async () => {
    const run = begin();
    now += 5; sign(run.id, `/bin/bash -lc 'npm run dev -- --token=synthetic'`);
    const since = new Date(now).toISOString();
    await wait(29);
    expect(notices()).toEqual([]);
    // Signs during a command, as from a program that reports its progress, do not make it end.
    signs.set(run.id, { ...signs.get(run.id)!, at: now });
    await wait(2);
    expect(hint().proof).toMatchObject({ kind: 'command', since });
    expect(hint().proof!.text).toMatch(/^npm run dev/);
    signs.set(run.id, { at: now, command: null }); now += 1; at(run.id);
    expect(hint().over).toBe('moves');
  });

  it('says nothing about a terminal and about a program that gives no signs', async () => {
    const quiet = begin();
    signs.delete(quiet.id);
    const terminal = begin({ card: secondCard() });
    card.store.db.prepare("UPDATE session_run_evidence SET mode = 'interactive' WHERE session_id = ?").run(terminal.id);
    await wait(90);
    expect(notices()).toEqual([]);
  });

  it('counts no time in which the computer slept', async () => {
    begin();
    await wait(5);
    now += 8 * 60 * MINUTE;
    await wait(14);
    expect(notices()).toEqual([]);
    await wait(3);
    expect(notices()).toHaveLength(1);
  });

  it('is not called silent by the first look after the computer slept', async () => {
    card.store.saveAgent({ ...card.store.agent(card.agentId), command: process.execPath });
    card.store.saveWorkflowAgentSettings({ agentId: card.agentId, model: null, effort: null });
    watch.save({ projectId: card.projectId, goal: 'Schau nach', everyHours: 3, level: 'report', language: 'de', recipientKey: projectChatSettings(card.store).recipient!.key });
    await wait(3);
    begin();
    const look = () => view().reports.find(report => report.by === 'plan')!, { startedAt } = look();
    now += 8 * 60 * MINUTE;
    await wait(1);
    expect(look().startedAt).not.toBe(startedAt);
    expect(look().hints).toEqual([]);
  });

  it('is reported when the same error came four times in a row, and nobody stops it', async () => {
    const run = begin();
    fail(run.id, 3); await wait(3);
    expect(notices()).toEqual([]);
    fail(run.id, 1); sign(run.id); await wait(0.5);
    expect(hint().proof).toMatchObject({ kind: 'repeat', times: 4, text: 'Error: Cannot find module "left-pad"' });
    fail(run.id, 4); sign(run.id); await wait(0.5);
    expect(notices()).toHaveLength(1);
    expect(hint().proof).toMatchObject({ times: 8 });
    expect(card.store.session(run.id).state).toBe('running');
    print(run.id, '> npm test\r\n12 passed\r\nBefehl beendet (Exit 0): npm test\r\n'); await wait(0.5);
    expect(hint().over).toBe('moves');
    expect(shown(run.id)).toBeUndefined();
    expect(reported).toHaveLength(2);
  });

  it('is left to the manager where it may act: there the approved stop after six times stays', async () => {
    card.store.saveAgent({ ...card.store.agent(card.agentId), command: process.execPath });
    card.store.saveWorkflowAgentSettings({ agentId: card.agentId, model: null, effort: null });
    watch.save({ projectId: card.projectId, goal: 'Schau nach', everyHours: 3, level: 'click', language: 'de', recipientKey: projectChatSettings(card.store).recipient!.key });
    const run = begin();
    await wait(3);
    fail(run.id, 5); sign(run.id); await wait(1);
    expect(notices()).toEqual([]);
    fail(run.id, 1); sign(run.id); await wait(1);
    expect(stopped).toEqual([run.id]);
    expect(notices()).toEqual([]);
    expect(view().reports.map(report => report.by)).toContain('stuck');
  });
});

describe('an agent that waits for somebody', () => {
  const ask = (sessionId: string) => {
    const { contentRevision } = card.store.db.prepare('SELECT content_revision AS contentRevision FROM cards WHERE id = ?').get(card.cardId) as { contentRevision: number };
    card.store.db.prepare('INSERT INTO session_card_revisions (session_id, card_id, content_revision) VALUES (?, ?, ?)').run(sessionId, card.cardId, contentRevision);
    const question = recordAgentQuestion(card.store, { sessionId, requestId: randomUUID(), question: 'Soll die Kasse links stehen?' });
    card.store.db.prepare('UPDATE agent_questions SET asked_at = ? WHERE id = ?').run(new Date(now).toISOString(), question.id);
    return question;
  };

  it('is reported with its question, and the silence that follows is not told as well', async () => {
    const run = begin(), question = ask(run.id);
    await wait(1.5);
    expect(notices()).toEqual([]);
    await wait(60);
    expect(notices()).toHaveLength(1);
    expect(hint()).toMatchObject({ key: `question:${question.id}`, kind: 'question', proof: { kind: 'question', text: 'Soll die Kasse links stehen?' } });
    // The question has its own place on the board.
    expect(shown(run.id)).toBeUndefined();
    answerAgentQuestions(card.store, { projectId: card.projectId, questionIds: [question.id], expectedRevisions: { [question.id]: question.cardRevision }, answer: 'Ja' }, () => {});
    expect(hint().over).toBe('answered');
  });

  it('is reported after a failure, until somebody starts it again or closes the card', async () => {
    await wait(3);
    const run = begin();
    card.store.finishSession(run.id, 'failed', 1);
    card.store.db.prepare('UPDATE sessions SET ended_at = ? WHERE id = ?').run(new Date(now).toISOString(), run.id);
    await wait(2);
    expect(hint()).toMatchObject({ kind: 'crash', cardId: card.cardId, proof: { kind: 'crash' } });
    expect(hint().over).toBeUndefined();
    now += 1_000; begin();
    expect(hint().over).toBe('again');
    await wait(1);
    expect(notices()).toHaveLength(1);
  });

  it('is reported at a usage limit only when the person has to decide', async () => {
    const run = begin();
    card.store.finishSession(run.id, 'failed', 1);
    card.store.db.prepare("UPDATE sessions SET codex_thread_id = ? WHERE id = ?").run(randomUUID(), run.id);
    openLimitWait(card.store, run.id, { reachedAt: new Date(now).toISOString(), resetsAt: null, kind: null } as unknown as Parameters<typeof openLimitWait>[2]);
    await wait(3);
    expect(notices()).toHaveLength(1);
    expect(hint()).toMatchObject({ kind: 'waiting', proof: { kind: 'limit', text: 'Codex' } });
  });
});

describe('what was told', () => {
  it('stays told over a restart, and an old question is not lost', async () => {
    const run = begin();
    await wait(16);
    watch.dispose(); card.reopen(); watch = build();
    expect(card.store.session(run.id).state).not.toBe('running');
    expect(hint().over).toBe('ended');
    await wait(20);
    expect(notices()).toHaveLength(1);
  });

  it('waits while the project is paused and follows afterwards', async () => {
    begin();
    setProjectRunPause(card.store, { projectId: card.projectId, paused: true });
    await wait(20);
    expect(notices()).toEqual([]);
    card.store.db.prepare('DELETE FROM project_run_pauses').run();
    await wait(1);
    expect(notices()).toHaveLength(1);
  });

  it('leaves the reports of ordered looks in place, however many notices come', async () => {
    card.store.db.prepare("INSERT INTO manager_watch_reports (project_id, origin, started_at, ended_at, state, result_json) VALUES (?, 'plan', ?, ?, 'done', '{}')").run(card.projectId, new Date(now).toISOString(), new Date(now).toISOString());
    const run = begin();
    for (let i = 0; i < 40; i++) { fail(run.id, 4, `Error: number ${'abcdefghij'[i % 10]}${'abcdefghij'[Math.floor(i / 10)]} is missing`); sign(run.id); await wait(3); }
    expect(notices()).toHaveLength(10);
    expect(view().reports.filter(report => report.by === 'plan')).toHaveLength(1);
    expect(card.store.db.prepare("SELECT count(*) FROM manager_watch_reports WHERE origin = 'notice'").pluck().get()).toBe(30);
  });

  it('disappears with its run and holds no card back from deletion', async () => {
    const run = begin(), links = () => cardLinks(card.store.db, card.projectId, card.cardId, true), before = links();
    await wait(16);
    expect(links()).toEqual(before);
    card.store.db.prepare('DELETE FROM sessions WHERE id = ?').run(run.id);
    expect(card.store.db.prepare('SELECT count(*) FROM run_standstills').pluck().get()).toBe(0);
    expect(hint().over).toBe('ended');
  });

  it('is announced until somebody has read it or the agent got on', async () => {
    const run = begin(), sources = () => noticeSources(card.store, 'report', new Date(0).toISOString(), new Date(now), new Set(), []);
    await wait(16);
    const [notice] = sources();
    expect(sources()).toHaveLength(1);
    expect(notice).toMatchObject({ title: 'Kasse', cards: [card.cardId], open: { kind: 'manager', projectId: card.projectId }, same: { kind: 'silent' } });
    expect(noticeSources(card.store, 'silent', '', new Date(now), new Set(), []).map(item => item.key)).toEqual([notice!.same!.key]);
    now += 1; sign(run.id); await wait(0.5);
    expect(sources()).toEqual([]);
    await wait(31);
    expect(sources()).toHaveLength(1);
    watch.read({ projectId: card.projectId, upTo: notices()[0]!.id });
    expect(sources()).toEqual([]);
  });

  it('is what the manager knows when somebody asks what is stuck, without the command itself', async () => {
    const run = begin();
    now += 1; sign(run.id, 'npm run dev');
    await wait(31);
    const state = localCardStates(card.store, card.store.snapshot(card.projectId)).get(card.cardId)!;
    const fields = stateFields(state, card.store.card(card.cardId), 'Arbeit', false, () => undefined);
    expect(fields.run).toMatch(/^running, but the same command has not ended for \d+ minutes$/);
    expect(JSON.stringify(fields)).not.toContain('npm');
  });
});

it('leaves a finished run alone', async () => {
  await card.run(cwd => put(cwd, 'page.css', 'a { }\n'));
  await wait(40);
  expect(notices()).toEqual([]);
});
