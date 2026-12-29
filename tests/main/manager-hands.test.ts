import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { cardCriteria, createCardCriterion } from '../../src/main/card-acceptance';
import { CardTests } from '../../src/main/card-tests';
import type { CardStart } from '../../src/main/cli';
import { DesignAutomation } from '../../src/main/design-automation';
import { DesignReviews } from '../../src/main/design-reviews';
import { finishedWork } from '../../src/main/finished-work';
import { globalInboxItems } from '../../src/main/global-inbox';
import { localCardStates } from '../../src/main/local-card-states';
import { ManagerWatch } from '../../src/main/manager-watch';
import { sharedBoard, watchOverview } from '../../src/main/manager-watch-store';
import { NEEDS } from '../../src/main/project-card-states';
import { projectChatSettings } from '../../src/main/project-chat-recipient';
import { setProjectRunPause } from '../../src/main/project-pause';
import { RobloxStudio, setProjectStudio } from '../../src/main/roblox-studio';
import { repeatedError } from '../../src/main/stuck-runs';
import { WATCH_LEVELS, type WatchRequest } from '../../src/shared/manager-watch';
import { setProjectRunCapacity } from '../../src/main/parallel-runs';
import { commit, finishedCard, put } from './finished-card';
import { studioStandIn } from './roblox-studio-stand-in';

const HOUR = 3_600_000;
type Draft = { because?: string; title: string; description?: string; points?: string[] };
type Answer = { gaps?: string[]; newCards?: Draft[] };
let card: ReturnType<typeof finishedCard>;
let hold: Promise<void> | undefined;
let prompts: string[], answers: Answer[], now: number, starts: CardStart[], stopped: string[], refuses: string, watch: ManagerWatch, reviews: DesignReviews, automation: DesignAutomation;

/** Every card of the prompt gets an answer. `gaps` holds the points that are missing on the first one. */
const build = () => {
  reviews = new DesignReviews(card.store, { run: () => new Promise(() => {}) });
  const launch = (input: CardStart) => {
    if (refuses) throw new Error(refuses);
    starts.push(input);
    return card.begin({ card: input.cardId, own: input.useWorktree === true });
  };
  automation = new DesignAutomation(card.store, reviews, new CardTests(card.store), launch);
  watch = new ManagerWatch(card.store, { takesPoints: id => automation.takesPoints(id), complete: (id, missing) => automation.complete(id, missing), launch, retry: () => { throw new Error('No queue here'); },
    stop: id => { stopped.push(id); card.store.finishSession(id, 'stopped', null); }, boardChanged: () => {} }, { now: () => now, execute: async call => {
    const { gaps = [], newCards } = answers.shift() ?? {}, prompt = call.stdin!;
    prompts.push(prompt);
    await hold;
    const ids = [...prompt.matchAll(/^# Card (C\d+)$/gm)].map(match => match[1]!);
    writeFileSync(call.outputPath, JSON.stringify({ note: '', cards: ids.map(id => {
      const listed = prompt.split(`# Card ${id}\n`)[1]!.split('\n# Card ')[0]!.match(/^P\d+: .+$/gm) ?? [];
      const missing = id === 'C1' ? gaps : [];
      return { id, reason: missing.length ? 'Es fehlt noch etwas.' : 'Passt.', points: listed.length ? listed.map(line => ({ id: line.split(':')[0], text: '', state: missing.some(text => line.includes(text)) ? 'open' : 'unproven', source: 'none', quote: '' }))
        : (missing.length ? missing : ['Fertig']).map(text => ({ id: '', text, state: missing.length ? 'open' : 'unproven', source: 'none', quote: '' })) };
    }), ...(call.schema?.toString().includes('newCards') || prompt.includes('newCards') ? { newCards: (newCards ?? []).map(draft => ({ because: 'C1', description: 'Beim Prüfen fiel es auf.', points: ['Es geht.'], ...draft })) } : {}) }));
  } });
};
const recipientKey = () => projectChatSettings(card.store).recipient!.key;
const order = async (level: WatchRequest['level'], change: Partial<WatchRequest> = {}) => {
  watch.save({ projectId: card.projectId, goal: 'Schau alle 3 Stunden, ob alles passt', everyHours: 3, language: 'de', recipientKey: recipientKey(), level, ...change });
  await settled();
};
const view = () => watchOverview(card.store, card.projectId);
const settled = () => vi.waitFor(() => expect(view().reports[0]?.state ?? 'running').not.toBe('running'));
const next = async () => { now += 3 * HOUR; await watch.poll(); };
const end = async (exit = 0, change = (cwd: string) => put(cwd, 'page.css', `button { margin: ${starts.length}px }\n`), cardId = card.cardId) => {
  const session = card.store.latestSession(cardId)!;
  await card.finish(session, change, exit);
  automation.ending(card.store.session(session.id)); automation.ended(card.store.session(session.id));
};
/** Another agent has the only place of the project. */
const occupied = () => {
  setProjectRunCapacity(card.store, { projectId: card.projectId, capacity: 1 });
  return card.begin({ card: card.store.createCard({ projectId: card.projectId, columnId: card.columnId, title: 'Andere' }).id });
};
const builder = () => card.store.agents()[0]!.id;
const page = (cwd: string) => put(cwd, 'page.css', 'button { color: green }\n');
const mine = () => card.store.snapshot(card.projectId).managerCards ?? {};
const latest = () => view().reports[0]!;
/** What the manager asks. The finished run of the card itself waits for the person as well. */
const inbox = () => globalInboxItems(card.store).items.filter(({ kind }) => kind !== 'look');
/** What the manager hears in the chat about a card that waits for the person. */
const needs = (id: string) => localCardStates(card.store, card.store.snapshot(card.projectId)).get(id)?.needs ?? [];

beforeEach(() => {
  card = finishedCard({ title: 'Kasse', description: 'Der Knopf Bezahlen ist grün.' });
  card.store.saveAgent({ ...card.store.agent(card.agentId), command: process.execPath });
  card.store.saveWorkflowAgentSettings({ agentId: card.agentId, model: null, effort: null });
  hold = undefined;
  prompts = []; answers = []; now = Date.now() + 1_000; starts = []; stopped = []; refuses = '';
  build();
  now += 2 * 60_000;
});
afterEach(() => { watch.dispose(); reviews.dispose(); card.remove(); });

describe('what the manager may do', () => {
  it('only reports as long as nobody allows more', async () => {
    await card.run(page);
    answers = [{ gaps: ['Der Knopf ist grün.'], newCards: [{ title: 'Impressum anlegen' }] }];
    await order('report');
    expect(prompts[0]).not.toContain('newCards');
    expect(latest()).toMatchObject({ cards: [{ state: 'gaps' }], actions: [], kept: {} });
    now += 60_000; await watch.poll();
    expect(starts).toEqual([]);
    expect(card.store.snapshot(card.projectId).cards).toHaveLength(1);
  });

  it('refuses a level that does not exist, and anything but reports on a shared board', async () => {
    await expect(order('all' as never)).rejects.toThrow('Choose what the manager may do.');
    card.store.db.pragma('foreign_keys = OFF');
    const columns = (card.store.db.pragma('table_info(team_projects)') as { name: string; type: string; notnull: number }[]).filter(column => column.notnull || column.name === 'project_id');
    card.store.db.pragma('ignore_check_constraints = ON');
    card.store.db.prepare(`INSERT INTO team_projects (${columns.map(column => column.name)}) VALUES (${columns.map(() => '?')})`).run(columns.map(column => column.name === 'project_id' ? card.projectId : column.type === 'INTEGER' ? 1 : 'x'));
    expect(sharedBoard(card.store.db, card.projectId)).toBe(true);
    for (const level of WATCH_LEVELS.filter(level => level !== 'report')) await expect(order(level)).rejects.toThrow('Choose what the manager may do.');
    await order('report');
    expect(view()).toMatchObject({ shared: true, order: { level: 'report' } });
  });

  it('keeps an order from before to reports', () => {
    const { db } = card.store;
    db.exec('DROP TABLE manager_watch; CREATE TABLE manager_watch (project_id TEXT PRIMARY KEY, goal TEXT NOT NULL, every_hours INTEGER NOT NULL, state TEXT NOT NULL, question TEXT, language TEXT NOT NULL, recipient_key TEXT NOT NULL, until TEXT NOT NULL, next_at TEXT NOT NULL, failures INTEGER NOT NULL DEFAULT 0)');
    db.prepare("INSERT INTO manager_watch VALUES (?, 'Schau nach', 3, 'on', NULL, 'de', 'key', '2099-01-01', '2099-01-01', 0)").run(card.projectId);
    watch.dispose(); card.reopen(); build();
    expect(view().order).toMatchObject({ goal: 'Schau nach', level: 'report' });
  });
});

describe('work that misses something', () => {
  it('waits until Roblox Studio is free instead of giving up', async () => {
    const { db } = card.store, game = { id: 'studio-1', name: 'Synthetic Garden', placeId: 4711, mode: 'Edit' }, outside = studioStandIn([game]);
    const studio = new RobloxStudio(db, { find: () => outside.command, onChange: () => {}, wanted: () => false, backups: '', settle: 0, pause: 20 });
    onTestFinished(() => studio.dispose());
    card.store.saveAgent({ ...card.store.agents()[0]!, kind: 'claude', args: [] });
    setProjectStudio(db, { projectId: card.projectId, shared: false, place: { key: 'place:4711', name: 'Synthetic Garden' } });
    outside.change({ studios: [] });
    await card.run(page);
    answers = [{ gaps: ['Der Knopf ist grün.'] }];
    await order('click');
    await studio.look(); watch.work();
    expect(starts).toEqual([]);
    expect(latest().actions).toMatchObject([{ kind: 'rework', state: 'waiting' }]);
    outside.change({ studios: [game] });
    await studio.look(); watch.work();
    expect(starts).toHaveLength(1);
    expect(latest().actions).toMatchObject([{ kind: 'rework', state: 'running' }]);
  });

  it('goes back to its agent once, with the points and in the same folder', async () => {
    createCardCriterion(card.store, { cardId: card.cardId, text: 'Der Knopf ist grün.' }); createCardCriterion(card.store, { cardId: card.cardId, text: 'Er steht unten.' });
    await card.run(page);
    answers = [{ gaps: ['Er steht unten.'] }, { gaps: ['Er steht unten.'] }];
    await order('click');
    expect(starts).toMatchObject([{ cardId: card.cardId, agentId: builder(), mode: 'one-shot', useWorktree: true, rework: [{ about: 'manager', reason: 'Es fehlt noch etwas.', points: [{ place: null, text: 'Er steht unten.' }] }] }]);
    expect(latest().actions).toMatchObject([{ kind: 'rework', cardId: card.cardId, state: 'running' }]);
    await end();
    expect(latest().actions).toMatchObject([{ state: 'done' }]);
    await next();
    // Once is enough here. The person decides about the rest.
    expect(prompts).toHaveLength(2);
    expect(starts).toHaveLength(1);
    expect(latest()).toMatchObject({ cards: [{ state: 'gaps' }], actions: [], kept: { [card.cardId]: 'rounds' } });
    expect(inbox()).toMatchObject([{ kind: 'managerCard', category: 'review', sourceId: card.cardId, title: 'Kasse', detail: 'Der Manager vermisst noch etwas: Es fehlt noch etwas.' }]);
    expect(card.store.snapshot(card.projectId).managerGaps).toMatchObject({ [card.cardId]: { reason: 'Es fehlt noch etwas.' } });
    expect(needs(card.cardId)).toContain(NEEDS.look);
    // Moving the card on is an answer as well.
    card.store.moveCard({ id: card.cardId, columnId: card.store.snapshot(card.projectId).columns.at(-1)!.id, position: 0 });
    card.store.db.prepare('UPDATE card_column_events SET recorded_at = ?').run(new Date(now + 1).toISOString());
    expect(inbox()).toEqual([]);
    expect(globalInboxItems(card.store).items).toMatchObject([{ kind: 'look', sourceId: card.cardId }]);
  });

  it('is corrected up to three times when the manager is on its own', async () => {
    await card.run(page);
    answers = Array.from({ length: 4 }, () => ({ gaps: ['Er steht unten.'] }));
    await order('auto');
    for (let round = 1; round <= 3; round++) { expect(starts).toHaveLength(round); await end(); await next(); }
    expect(starts).toHaveLength(3);
    expect(latest().kept).toEqual({ [card.cardId]: 'rounds' });
    // A person has worked on it since, so it begins from the start.
    await card.run(cwd => put(cwd, 'page.css', 'button { color: red }\n'));
    answers = [{ gaps: ['Er steht unten.'] }];
    await next();
    expect(starts).toHaveLength(4);
  });

  it('stays as it is once it is part of the project', async () => {
    const session = await card.run(page);
    card.store.db.pragma('foreign_keys = OFF'); card.store.db.pragma('ignore_check_constraints = ON');
    const columns = (card.store.db.pragma('table_info(integration_items)') as { name: string; type: string; notnull: number }[]).filter(column => column.notnull || ['card_id', 'state'].includes(column.name));
    card.store.db.prepare(`INSERT INTO integration_items (${columns.map(column => column.name)}) VALUES (${columns.map(() => '?')})`)
      .run(columns.map(({ name, type }) => name === 'card_id' ? card.cardId : name === 'state' ? 'integrated' : name === 'project_id' ? card.projectId : name === 'session_id' ? session : type === 'INTEGER' ? 1 : 'x'));
    answers = [{ gaps: ['Er steht unten.'] }];
    await order('auto');
    expect(prompts[0]).toContain('already part of the project');
    expect(starts).toEqual([]);
    expect(latest().kept).toEqual({ [card.cardId]: 'taken' });
    // Only a new card can take care of that.
    card.store.db.prepare("UPDATE manager_watch_cards SET evidence = ''").run();
    answers = [{ gaps: ['Er steht unten.'], newCards: [{ title: 'Knopf nach unten setzen' }] }];
    await next();
    expect(latest()).toMatchObject({ kept: {}, actions: [{ kind: 'card', title: 'Knopf nach unten setzen' }] });
    expect(inbox().map(item => item.title)).not.toContain('Kasse');
  });

  it('starts neither rework nor a substitute card for an unproven gap after a clean restart', async () => {
    await card.run(page, { own: false });
    commit(card.repo);
    await card.run(cwd => put(cwd, 'label.txt', 'Bezahlen\n'), { own: false });
    answers = [{ gaps: ['Der Knopf ist grün.'], newCards: [{ title: 'Knopf grün färben' }] }];
    watch.save({ projectId: card.projectId, goal: 'Prüfe die Kasse.', everyHours: 3, language: 'de', recipientKey: recipientKey(), level: 'auto' });
    await vi.waitFor(() => expect(view().reports[0]?.state).toBe('done'), { timeout: 15_000 });
    expect(prompts[0]).toContain('+Bezahlen');
    expect(prompts[0]).not.toContain('color: green');
    expect(latest()).toMatchObject({ cards: [{ state: 'unproven', points: [{ state: 'unproven', source: null, quote: '' }] }], actions: [] });
    expect(starts).toEqual([]);
    expect(mine()).toEqual({});

    // A failed test on the visible change still counts. Only that failure should reach the agent.
    const { store, cardId, projectId } = card, work = await finishedWork(store, cardId);
    if ('missing' in work) throw new Error(work.missing);
    expect(work).toMatchObject({ earlier: true, mixed: false });
    const at = new Date(now).toISOString();
    store.db.prepare(`INSERT INTO card_test_runs (id, card_id, project_id, origin, script, work, state, exit_code, started_at, finished_at)
      VALUES ('current-test', ?, ?, 'person', 'test', ?, 'failed', 1, ?, ?)`).run(cardId, projectId, work.fingerprint, at, at);
    answers = [{ gaps: ['Der Knopf ist grün.'] }];
    await next();
    expect(latest()).toMatchObject({ cards: [{ state: 'gaps', testFailed: true, points: [{ state: 'unproven' }] }] });
    expect(starts).toMatchObject([{ cardId, rework: [{ command: 'npm run test', points: [{ text: '"npm run test" fails on this work.' }] }] }]);
  }, 60_000);

  it('is left to the person when the folder also holds work of others', async () => {
    put(card.repo, 'other.css', 'someone else\n');
    await card.run(page, { own: false });
    answers = [{ gaps: ['Er steht unten.'] }];
    await order('auto');
    expect(starts).toEqual([]);
    expect(latest().kept).toEqual({ [card.cardId]: 'mixed' });
  });

  it('waits for a free place and for a paused project, and is dropped when somebody else goes on with the card', async () => {
    await card.run(page);
    const busy = occupied();
    answers = [{ gaps: ['Er steht unten.'] }];
    await order('click');
    expect(starts).toEqual([]);
    expect(latest().actions).toMatchObject([{ kind: 'rework', state: 'waiting' }]);
    await card.finish(busy, () => {});
    setProjectRunPause(card.store, { projectId: card.projectId, paused: true });
    await watch.poll();
    expect(starts).toEqual([]);
    setProjectRunPause(card.store, { projectId: card.projectId, paused: false });
    await card.run(cwd => put(cwd, 'page.css', 'button { color: red }\n'));
    await watch.poll();
    expect(starts).toEqual([]);
    expect(latest().actions).toMatchObject([{ kind: 'rework', state: 'dropped', text: 'changed' }]);
  });

  it('says why no agent could begin, and does not try for ever', async () => {
    await card.run(page);
    refuses = 'Agent executable not found';
    answers = [{ gaps: ['Er steht unten.'] }];
    await order('click');
    expect(latest().actions).toMatchObject([{ kind: 'rework', state: 'dropped', text: 'Agent executable not found' }]);
    refuses = ''; await watch.poll();
    expect(starts).toEqual([]);
  });

  it('forgets what is still open when the order ends, over a restart as well', async () => {
    await card.run(page);
    const busy = occupied();
    answers = [{ gaps: ['Er steht unten.'] }];
    await order('click');
    watch.dispose(); card.reopen(); build(); now += 2 * 60_000;
    expect(latest().actions).toMatchObject([{ state: 'waiting' }]);
    watch.stop(card.projectId);
    await card.finish(busy, () => {});
    await watch.poll();
    expect(starts).toEqual([]);
    expect(latest().actions).toEqual([]);
  });

  it.each([0, 1])('never releases pending work at or beyond the deadline (+%i ms)', async offset => {
    await card.run(page);
    const busy = occupied();
    answers = [{ gaps: ['Er steht unten.'] }];
    await order('click');
    expect(latest().actions).toMatchObject([{ state: 'waiting' }]);
    await card.finish(busy, () => {});
    now = Date.parse(view().order!.until) + offset;
    card.store.db.prepare('UPDATE manager_watch SET next_at = ?').run(new Date(now + HOUR).toISOString());
    watch.work();
    await watch.poll();
    expect(starts).toEqual([]);
    expect(view().order).toMatchObject({ state: 'asks', question: 'expired' });
    expect(latest().actions).toEqual([]);
  });

  it('drops queued work if the selected manager has changed since review', async () => {
    await card.run(page);
    const busy = occupied();
    answers = [{ gaps: ['Er steht unten.'] }];
    await order('click');
    expect(latest().actions).toMatchObject([{ state: 'waiting' }]);
    card.store.saveAgent({ ...card.store.agent(card.agentId), model: 'other-model' });
    await card.finish(busy, () => {});
    watch.work();
    expect(starts).toEqual([]);
    expect(view().order).toMatchObject({ state: 'asks', question: 'recipient' });
  });

  it('goes on after a restart, but gives the person two minutes', async () => {
    await card.run(page);
    const busy = occupied();
    answers = [{ gaps: ['Er steht unten.'] }];
    await order('click');
    watch.dispose(); card.reopen(); build();
    await card.finish(busy, () => {});
    await watch.poll();
    expect(starts).toEqual([]);
    now += 2 * 60_000; await watch.poll();
    expect(starts).toHaveLength(1);
  });

  it('is looked at once more when the manager may do more than report', async () => {
    await card.run(page);
    answers = [{ gaps: ['Er steht unten.'] }, { gaps: ['Er steht unten.'] }];
    await order('report');
    await order('click'); await next();
    expect(prompts).toHaveLength(2);
    expect(starts).toHaveLength(1);
  });

  it('is corrected at most five times a day in the whole project', async () => {
    await card.run(page);
    answers = [{}];
    await order('click');
    for (let count = 0; count < 5; count++) card.store.db.prepare("INSERT INTO manager_actions (project_id, card_id, report_id, kind, state, created_at, acted_at) VALUES (?, ?, 0, 'rework', 'done', ?, ?)")
      .run(card.projectId, card.cardId, new Date(now).toISOString(), new Date(now + 3 * HOUR).toISOString());
    card.store.db.prepare("UPDATE manager_watch_cards SET evidence = ''").run();
    answers = [{ gaps: ['Er steht unten.'] }];
    await next();
    expect(starts).toEqual([]);
    expect(latest().actions).toMatchObject([{ kind: 'rework', state: 'waiting' }]);
    now += 24 * HOUR; watch.work();
    expect(starts).toHaveLength(1);
  });
});

describe('new cards', () => {
  const draft: Draft = { title: 'Impressum anlegen', description: 'Auf der Seite fehlt das Impressum.', points: ['Die Seite hat ein Impressum.', 'Der Link steht unten.'] };

  it('land in the first column with their reason and points, and no agent touches them', async () => {
    await card.run(page);
    answers = [{ newCards: [draft] }];
    await order('click');
    const [id, mark] = Object.entries(mine())[0]!;
    expect(mark).toEqual({ because: 'Kasse', at: expect.any(String), held: true, agentId: builder() });
    expect(card.store.card(id)).toMatchObject({ title: 'Impressum anlegen', description: 'Auf der Seite fehlt das Impressum.' });
    expect(cardCriteria(card.store, id).map(({ text }) => text)).toEqual(['Die Seite hat ein Impressum.', 'Der Link steht unten.']);
    expect(latest().actions).toMatchObject([{ kind: 'card', cardId: id, title: 'Impressum anlegen', description: 'Auf der Seite fehlt das Impressum.', state: 'held' }]);
    expect(inbox()).toMatchObject([{ kind: 'managerCard', category: 'approval', sourceId: id, title: 'Impressum anlegen', detail: 'Vom Manager angelegt. Starte einen Agenten oder archiviere die Karte.' }]);
    expect(needs(id)).toEqual([NEEDS.start]);
    await watch.poll();
    expect(starts).toEqual([]);
    // Neither does the queue, which would take every other card of that column.
    const other = card.store.createCard({ projectId: card.projectId, columnId: card.store.card(id).columnId, title: 'Andere' }).id;
    const taken = () => card.store.queueCandidates(card.projectId).map(item => item.id);
    expect(taken()).toContain(other);
    expect(taken()).not.toContain(id);
    expect(card.store.queueLeavesOut(card.projectId)).toBe(0);
    // Somebody took it out and put it back, so somebody has decided.
    const { columns } = card.store.snapshot(card.projectId), { columnId } = card.store.card(id);
    for (const target of [columns.find(column => column.id !== columnId)!.id, columnId]) card.store.moveCard({ id, columnId: target, position: 0 });
    expect(taken()).toContain(id);
  });

  it('start when the person says so', async () => {
    await card.run(page);
    answers = [{ newCards: [draft] }];
    await order('click');
    const [id] = Object.keys(mine());
    watch.startCard(id!);
    expect(starts).toMatchObject([{ cardId: id, agentId: builder(), mode: 'one-shot', useWorktree: true }]);
    expect(mine()[id!]).toMatchObject({ held: false });
    expect(inbox()).toEqual([]);
    expect(latest().actions).toMatchObject([{ kind: 'card', state: 'running' }]);
    expect(() => watch.startCard(card.cardId)).toThrow('Card not found');
    expect(() => watch.startCard(id!)).toThrow('Card not found');
    expect(starts).toHaveLength(1);
  });

  it('stay held when their agent could not start', async () => {
    await card.run(page);
    answers = [{ newCards: [draft] }];
    await order('click');
    const [id] = Object.keys(mine());
    refuses = 'An agent is already running for this card';
    expect(() => watch.startCard(id!)).toThrow('An agent is already running');
    expect(mine()[id!]).toMatchObject({ held: true });
  });

  it('start by themselves when the manager is allowed to work on its own', async () => {
    await card.run(page);
    answers = [{ newCards: [draft] }];
    await order('auto');
    const [id] = Object.keys(mine());
    expect(starts).toMatchObject([{ cardId: id, useWorktree: true }]);
    expect(latest().actions).toMatchObject([{ kind: 'card', state: 'running' }]);
  });

  it.each<[string, () => void]>([
    ['the project has no Git', () => { rmSync(join(card.repo, '.git'), { recursive: true, force: true }); }],
    ['the queue would take its result over unseen', () => { card.store.saveProjectQueue({ projectId: card.projectId, state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null }); card.store.db.prepare('UPDATE project_queues SET auto_integrate_unreviewed = 1').run(); }],
  ])('still wait for a click when %s', async (_case, prepare) => {
    await card.run(page, { own: false });
    prepare();
    answers = [{ newCards: [draft] }];
    await order('auto');
    expect(starts).toEqual([]);
    expect(latest().actions).toMatchObject([{ kind: 'card', state: 'held' }]);
  });

  it('keeps new cards held after automatic permission is withdrawn', async () => {
    await card.run(page);
    const busy = occupied();
    answers = [{ newCards: [draft] }];
    await order('auto');
    expect(Object.values(mine())).toMatchObject([{ held: true }]);
    await order('click');
    await card.finish(busy, () => {});
    await watch.poll();
    expect(starts).toEqual([]);
    expect(Object.values(mine())).toMatchObject([{ held: true }]);
  });

  it.each(['transfer', 'completed', 'pause'] as const)('rejects a stale click after %s', async change => {
    await card.run(page);
    answers = [{ newCards: [draft] }];
    await order('click');
    const id = Object.keys(mine())[0]!;
    if (change === 'transfer') {
      card.store.db.exec('CREATE TABLE IF NOT EXISTS project_team_transfers (project_id TEXT PRIMARY KEY)');
      card.store.db.prepare('INSERT INTO project_team_transfers(project_id) VALUES (?)').run(card.projectId);
    } else if (change === 'completed') card.store.setCardCompleted({ id, completed: true });
    else setProjectRunPause(card.store, { projectId: card.projectId, paused: true });
    expect(() => watch.startCard(id)).toThrow();
    expect(starts).toEqual([]);
  });

  it.each(['expiry', 'new permission', 'pause', 'recipient'] as const)('does not use a pending answer after %s', async change => {
    await card.run(page);
    let release = () => {};
    hold = new Promise<void>(resolve => { release = resolve; });
    answers = [{ newCards: [draft] }];
    const request = { projectId: card.projectId, goal: 'Find gaps', everyHours: 3, language: 'de', recipientKey: recipientKey() } as const;
    watch.save({ ...request, level: 'click' });
    await vi.waitFor(() => expect(prompts).toHaveLength(1));
    if (change === 'expiry') now = Date.parse(view().order!.until);
    else if (change === 'new permission') watch.save({ ...request, level: 'auto', goal: 'New goal' });
    else if (change === 'pause') setProjectRunPause(card.store, { projectId: card.projectId, paused: true });
    else card.store.saveAgent({ ...card.store.agent(card.agentId), model: 'other-model' });
    release();
    await vi.waitFor(() => expect(view().reports.some(report => report.state === 'running')).toBe(false));
    expect(starts).toEqual([]);
    expect(mine()).toEqual({});
    if (change === 'expiry') expect(view().order?.question).toBe('expired');
  });

  it('that waited for a click still wait after the level was raised', async () => {
    await card.run(page);
    answers = [{ newCards: [draft] }];
    await order('click'); await order('auto'); await next();
    expect(Object.values(mine())).toMatchObject([{ held: true }]);
    expect(starts).toEqual([]);
  });

  it('are left out when they exist already, hold a secret or come from a card of the manager', async () => {
    await card.run(page);
    const old = card.store.createCard({ projectId: card.projectId, columnId: card.columnId, title: 'Impressum anlegen' }).id;
    card.store.setCardArchived({ id: old, archived: true });
    answers = [{ newCards: [{ ...draft, title: 'impressum  ANLEGEN!' }, { title: 'Schlüssel tauschen', description: 'ghp_' + 'X'.repeat(30) }, { title: 'Preise prüfen' }] }];
    await order('auto');
    const [id] = Object.keys(mine());
    expect(Object.keys(mine())).toHaveLength(1);
    expect(card.store.card(id!).title).toBe('Preise prüfen');
    await end(0, cwd => put(cwd, 'price.css', 'a { color: red }\n'), id);
    answers = [{ newCards: [{ title: 'Noch eine' }] }];
    await next();
    expect(prompts).toHaveLength(2);
    expect(Object.keys(mine())).toHaveLength(1);
  });

  it('are at most three in one look and five on one day', async () => {
    await card.run(page);
    const some = (...names: string[]) => ({ newCards: names.map(title => ({ title })) });
    answers = [some('A1', 'A2', 'A3', 'A4'), some('B1', 'B2', 'B3')];
    await order('click');
    // The first answer was refused as a whole, the second one counts.
    expect(prompts).toHaveLength(2);
    expect(Object.keys(mine())).toHaveLength(3);
    createCardCriterion(card.store, { cardId: card.cardId, text: 'Neu' });
    answers = [some('C1', 'C2', 'C3')];
    // The same day for the limit, whatever the clock says here.
    card.store.db.prepare('UPDATE manager_cards SET created_at = ?').run(new Date(now + 3 * HOUR).toISOString());
    await next();
    expect(Object.keys(mine())).toHaveLength(5);
  });

  it('can be moved, started or put away like any other card', async () => {
    await card.run(page);
    answers = [{ newCards: [draft, { title: 'Preise prüfen' }] }];
    await order('click');
    const [first, second] = Object.keys(mine()) as [string, string];
    card.store.setCardArchived({ id: first, archived: true });
    expect(latest().actions).toMatchObject([{ state: 'dropped' }, { state: 'held' }]);
    card.begin({ card: second });
    expect(mine()[second]).toMatchObject({ held: false });
    watch.stop(card.projectId);
    // The card stays, and so does the lock on it.
    card.store.setCardArchived({ id: first, archived: false });
    expect(mine()[first]).toMatchObject({ held: true });
  });
});

describe('agents that need a push', () => {
  it('does not use a previous failure to retry a newer failed run', async () => {
    await card.run(page);
    const second = card.store.createCard({ projectId: card.projectId, columnId: card.columnId, title: 'Search' });
    await card.run(page, { card: second.id, exit: 1 });
    let release = () => {};
    hold = new Promise<void>(resolve => { release = resolve; });
    watch.save({ projectId: card.projectId, goal: 'Find gaps', everyHours: 3, language: 'de', recipientKey: recipientKey(), level: 'auto' });
    await vi.waitFor(() => expect(prompts).toHaveLength(1));
    await card.run(() => {}, { card: second.id, exit: 1 });
    release();
    await settled();
    expect(latest().actions).toEqual([]);
    expect(starts).toEqual([]);
  });

  it('starts a failed run once more and then leaves it to the person', async () => {
    await card.run(page, { exit: 1 });
    await order('click');
    expect(prompts).toEqual([]);
    expect(starts).toMatchObject([{ cardId: card.cardId, agentId: builder(), mode: 'one-shot', useWorktree: true }]);
    expect(starts[0]).not.toHaveProperty('rework');
    expect(latest()).toMatchObject({ hints: [{ kind: 'crash' }], actions: [{ kind: 'restart', state: 'running' }] });
    await end(1); await next();
    expect(starts).toHaveLength(1);
    expect(latest()).toMatchObject({ hints: [{ kind: 'crash' }], actions: [] });
  });

  it('hands the points over once more when a correction failed', async () => {
    await card.run(page);
    answers = [{ gaps: ['Er steht unten.'] }];
    await order('click');
    await end(1); await next();
    expect(starts).toHaveLength(2);
    expect(starts[1]).toMatchObject({ rework: [{ about: 'manager', points: [{ text: 'Er steht unten.' }] }] });
  });

  it('does not start what a person stopped', async () => {
    const run = card.begin();
    card.store.finishSession(run.id, 'stopped', null);
    await order('auto');
    expect(starts).toEqual([]);
  });

  it('stops a run that keeps running into the same error, and says which', async () => {
    await order('click');
    const run = card.begin(), attempt = (seconds: number) => `> npm test\r\nError: Cannot find module "left-pad" (${seconds}.31 s)\r\nBefehl beendet (Exit 1).\r\n`;
    card.store.appendOutput(run.id, [1, 2, 3, 4, 5].map(attempt).join('Ich versuche es noch einmal.\r\n'));
    watch.work();
    expect(stopped).toEqual([]);
    card.store.appendOutput(run.id, attempt(6));
    watch.work(); watch.work();
    expect(stopped).toEqual([run.id]);
    expect(latest()).toMatchObject({ by: 'stuck', state: 'done', actions: [{ kind: 'stop', cardId: card.cardId, state: 'done', text: 'Error: Cannot find module "left-pad" (6.31 s)' }] });
    await next();
    expect(starts).toEqual([]);
  });

  it('leaves every run alone as long as it only reports', async () => {
    await order('report');
    const run = card.begin();
    card.store.appendOutput(run.id, '> npm test\r\nError: Cannot find module\r\nBefehl beendet (Exit 1).\r\n'.repeat(9));
    watch.work();
    expect(stopped).toEqual([]);
  });
});

describe('the same error again and again', () => {
  const failed = (message: string, command = 'npm test') => `> ${command}\n${message}\nBefehl beendet (Exit 1).\n`;
  it('counts only when nothing got better in between', () => {
    const same = failed('TypeError: price is undefined');
    expect(repeatedError(same.repeat(6))).toBe('TypeError: price is undefined');
    expect(repeatedError(same.repeat(5))).toBeNull();
    expect(repeatedError(same.repeat(5) + failed('TypeError: total is undefined') + same)).toBeNull();
    expect(repeatedError(same.repeat(5) + '> npm test\nok\nBefehl beendet (Exit 0).\n' + same)).toBeNull();
    // Reading a file in between does not solve anything.
    expect(repeatedError((same + '> cat price.ts\nexport {}\nBefehl beendet (Exit 0).\n').repeat(6))).toBe('TypeError: price is undefined');
  });
  it('knows the lines of Claude Code and says nothing about silence', () => {
    expect(repeatedError('> npm test\nTypeError: price is undefined\nBefehl fehlgeschlagen.\n'.repeat(6))).toBe('TypeError: price is undefined');
    expect(repeatedError('> grep price src\n\nBefehl beendet (Exit 1).\n'.repeat(9))).toBeNull();
    expect(repeatedError('> npm test\n' + 'waiting\n'.repeat(50))).toBeNull();
  });
});
