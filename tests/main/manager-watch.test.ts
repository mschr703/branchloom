import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { decideDesignGuide } from '../../src/main/design-guide';
import { reviewGuidance } from '../../src/main/review-guidance';
import { createCardCriterion } from '../../src/main/card-acceptance';
import { localCardTrash } from '../../src/main/card-trash';
import { decideDecisionDraft, suggestDecisions } from '../../src/main/decisions';
import { noticeSources } from '../../src/main/event-notice-source';
import { recordUnstartedSession } from '../../src/main/local-launch-observations';
import { saveManagerCard } from '../../src/main/manager-action-store';
import { ManagerWatch } from '../../src/main/manager-watch';
import { lookAtProject } from '../../src/main/manager-watch-look';
import { cardWatchCheck, saveOrder, watchOverview, watchPrompt } from '../../src/main/manager-watch-store';
import { projectChatSettings } from '../../src/main/project-chat-recipient';
import { setProjectRunPause } from '../../src/main/project-pause';
import { beginModelCall, readModelCalls } from '../../src/main/model-calls';
import type { WatchRequest } from '../../src/shared/manager-watch';
import { trashRequest } from '../../src/shared/card-trash';
import { commit, finishedCard, put } from './finished-card';

const HOUR = 3_600_000;
type Point = { id?: string; text?: string; state: string; source?: string; quote?: string };
type Answer = { cards: { id: string; reason?: string; points: Point[] }[]; note?: string } | string | Error;
let card: ReturnType<typeof finishedCard>;
let prompts: string[], answers: Answer[], now: number, online: boolean, watch: ManagerWatch, hold: Promise<void> | undefined, counted = false;

/** With this level the manager only reads. What it does otherwise is in manager-hands.test.ts. */
const never = () => { throw new Error('The manager only reports here'); };
const build = () => new ManagerWatch(card.store, { takesPoints: never, complete: never, launch: never, retry: never, stop: never, boardChanged: never }, { now: () => now, online: () => online, execute: async call => {
  const next = answers[prompts.push(call.stdin!) - 1];
  if (counted) beginModelCall().end(true, null);
  await hold;
  if (next === undefined) throw new Error('Unexpected model call');
  if (next instanceof Error) throw next;
  writeFileSync(call.outputPath, typeof next === 'string' ? next : JSON.stringify({ note: next.note ?? '', cards: next.cards.map(({ id, reason = 'Gelesen.', points }) =>
    ({ id, reason, points: points.map(point => ({ id: '', text: '', source: 'none', quote: '', ...point })) })) }));
} });
const recipientKey = () => projectChatSettings(card.store).recipient!.key;
const order = (change: Partial<WatchRequest> = {}) => watch.save({ projectId: card.projectId, goal: 'Schau alle 3 Stunden, ob alles passt', everyHours: 3, level: 'report', language: 'de', recipientKey: recipientKey(), ...change });
const look = async () => watch.look({ projectId: card.projectId, language: 'de', recipientKey: recipientKey() });
const view = () => watchOverview(card.store, card.projectId);
const settled = () => vi.waitFor(() => expect(view().reports[0]?.state ?? 'running').not.toBe('running'));
const criterion = (text: string, cardId = card.cardId) => createCardCriterion(card.store, { cardId, text }).at(-1)!.id;
const page = (cwd: string) => put(cwd, 'page.css', 'button { color: green }\n');

beforeEach(() => {
  card = finishedCard({ title: 'Kasse', description: 'Der Knopf Bezahlen ist grün.' });
  card.store.saveAgent({ ...card.store.agent(card.agentId), command: process.execPath });
  card.store.saveWorkflowAgentSettings({ agentId: card.agentId, model: null, effort: null });
  prompts = []; answers = []; now = Date.now(); online = true; hold = undefined; counted = false;
  watch = build();
});
afterEach(() => { watch.dispose(); card.remove(); });

describe('a look of the manager', () => {
  it.each(['edit', 'archive', 'session', 'files', 'evidence', 'invalid answer'])('drops outdated gaps and new cards after %s during the answer', async mode => {
    await card.run(page);
    const { store, projectId, cardId } = card;
    const result = await lookAtProject(store, { projectId, goal: 'Check the button.', level: 'click', language: 'en', recipientKey: recipientKey() },
      now, async call => {
        prompts.push(call.stdin!);
        if (mode === 'archive') store.setCardArchived({ id: cardId, archived: true });
        else if (mode === 'session') await card.run(page);
        else if (mode === 'files') put(card.folder(), 'page.css', 'button { color: blue }\n');
        else if (mode === 'evidence') card.page(800, 600);
        else store.updateCard({ id: cardId, description: 'The button should now be blue.' });
        writeFileSync(call.outputPath, mode === 'invalid answer' ? '{broken' : JSON.stringify({
          cards: [{ id: 'C1', reason: 'Missing green button.', points: [
            { id: '', text: 'Green button', state: 'open', source: 'none', quote: '' },
          ] }], note: 'Follow up on the old requirement.',
          newCards: [{ because: 'C1', title: 'Add a label', description: 'Mark the button.', points: ['Has a label.'] }],
        }));
      });
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain('color: green');
    expect(result).toMatchObject({ result: { cards: [], note: '' }, judged: [], drafts: [] });
  }, 90_000);

  it('omits a design assessment that lost its approved rules from manager evidence', async () => {
    const { store, projectId, cardId } = card, key = { projectId, workspaceId: null };
    const id = await card.run(page);
    decideDesignGuide(store, { ...key, action: 'save', expectedRevision: 0, draft: { text: 'Green buttons.', requestScreenshot: false } });
    decideDesignGuide(store, { ...key, action: 'approve', expectedRevision: 1 });
    const assessment = { verdict: 'fits', reason: 'Green verdict marker', points: [] };
    store.db.prepare(`INSERT INTO design_reviews (id, card_id, project_id, session_id, state, started_at, reviewer_json, files_json, images_json, answer_json)
      VALUES ('d', ?, ?, ?, 'done', ?, ?, '[]', '[]', ?)`).run(cardId, projectId, id, new Date().toISOString(),
      JSON.stringify({ basis: reviewGuidance(store.db, projectId, cardId).basis }), JSON.stringify(assessment));
    // The writer's original rules are current again, but the newer review's rules are gone.
    decideDesignGuide(store, { ...key, action: 'revoke', expectedRevision: 2 });
    const read = () => lookAtProject(store, { projectId, goal: 'Check the button.', level: 'click', language: 'en', recipientKey: recipientKey() },
      now, async call => {
        prompts.push(call.stdin!);
        writeFileSync(call.outputPath, JSON.stringify({ cards: [{ id: 'C1', reason: 'Green button.', points: [
          { id: '', text: 'Green button', state: 'met', source: 'files', quote: 'color: green' },
        ] }], note: '', newCards: [] }));
      });
    await read();
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).not.toContain(assessment.reason);
    store.db.prepare("UPDATE design_reviews SET reviewer_json=? WHERE id='d'").run(
      JSON.stringify({ basis: reviewGuidance(store.db, projectId, cardId).basis }));
    await read();
    expect(prompts).toHaveLength(2);
    expect(prompts[1]).toContain(assessment.reason);
  }, 90_000);

  it('discards a verdict overtaken by a confirmed requirement and waits for current work without another model call', async () => {
    await card.run(page);
    const { store, projectId, cardId } = card;
    const words = 'Der Bezahlknopf soll jetzt blau sein.';
    const [proposal] = suggestDecisions(store, projectId, [{ decision: words, words, reason: '', cards: [cardId], replaces: [] }], words);
    answers = [{ cards: [{ id: 'C1', points: [{ text: 'Grün', state: 'met', source: 'files', quote: 'color: green' }] }], note: 'Alles in Ordnung.' },
      { cards: [{ id: 'C1', points: [{ text: 'Blau', state: 'met', source: 'files', quote: 'color: blue' }] }] }];
    let release!: () => void;
    hold = new Promise(resolve => { release = resolve; });
    const checking = look();
    try {
      await vi.waitFor(() => expect(prompts).toHaveLength(1), { timeout: 15_000 });
      expect(prompts[0]).not.toContain(words);
      decideDecisionDraft(store, { projectId, id: proposal!.id, keep: true, language: 'de' });
    } finally { release(); }
    await checking;
    expect(view().reports[0]).toMatchObject({ cards: [], hints: [{ cardId, kind: 'waiting' }], note: '', actions: [] });
    expect(cardWatchCheck(store, cardId)).toBeNull();
    await look();
    expect(prompts).toHaveLength(1);
    await card.run(cwd => put(cwd, 'page.css', 'button { color: blue }\n'));
    now = Date.now() + 1_000;
    await look();
    expect(prompts[1]).toContain(words);
    expect(cardWatchCheck(store, cardId)).toMatchObject({ state: 'fits', outdated: false });
  }, 90_000);

  it('judges a finished card by its change and quotes what it found', async () => {
    const id = criterion('Der Knopf ist grün.');
    await card.run(page);
    card.write('Doch ohne Schatten.');
    answers = [{ cards: [{ id: 'C1', reason: 'Der Knopf ist jetzt grün.', points: [{ id: 'P1', state: 'met', source: 'files', quote: 'button { color: green }' }] }] }];
    now = Date.now() + 1_000;
    await look();
    expect(view().reports).toMatchObject([{ by: 'person', state: 'done', seen: false, hints: [], cards: [{ cardId: card.cardId, title: 'Kasse', state: 'fits', reason: 'Der Knopf ist jetzt grün.',
      points: [{ criterionId: id, text: 'Der Knopf ist grün.', state: 'met', source: 'files', quote: 'button { color: green }' }] }] }]);
    expect(prompts[0]).toContain('+button { color: green }');
    expect(prompts[0]).toContain('Der Knopf Bezahlen ist grün.');
    expect(prompts[0]).toContain('- Doch ohne Schatten.');
    expect(cardWatchCheck(card.store, card.cardId)).toMatchObject({ state: 'fits', outdated: false, points: [{ criterionId: id, state: 'met' }] });
    now -= 60_000;
    card.store.db.prepare('UPDATE manager_watch_cards SET checked_at = ?').run(new Date(now).toISOString());
    expect(cardWatchCheck(card.store, card.cardId)).toMatchObject({ outdated: true });
    // The board belongs to the person.
    expect(card.store.card(card.cardId)).toMatchObject({ columnId: card.columnId, completedAt: null });
  });

  it('claims nothing that it cannot quote', async () => {
    criterion('Der Knopf ist grün.'); criterion('Der Test läuft durch.');
    await card.run(page);
    answers = [{ cards: [{ id: 'C1', points: [{ id: 'P1', state: 'met', source: 'files', quote: 'button { color: blue }' }, { id: 'P2', state: 'met', source: 'test', quote: 'all tests passed' }] }] }];
    await look();
    expect(view().reports[0]!.cards[0]).toMatchObject({ state: 'unproven', points: [{ state: 'unproven', source: null, quote: '' }, { state: 'unproven', source: null, quote: '' }] });
  });

  it('requires an added line from the cited card and source when earlier changes are omitted', async () => {
    const { store, projectId, columnId, cardId, repo } = card;
    const other = store.createCard({ projectId, columnId, title: 'Link' }).id;
    await card.run(cwd => put(cwd, 'link.css', 'a { color: violet }\n'), { card: other });
    await card.run(cwd => put(cwd, 'early.css', 'body { margin: 0 }\n'), { own: false });
    commit(repo);
    await card.run(cwd => put(cwd, 'page.css', 'button { color: red }\n'), { own: false });
    const answer = await lookAtProject(store, { projectId, goal: 'Check the button.', level: 'auto', language: 'en', recipientKey: recipientKey() },
      now, async call => {
        prompts.push(call.stdin!);
        writeFileSync(call.outputPath, JSON.stringify({
          cards: [
            { id: 'C1', reason: 'Link', points: [{ id: '', text: 'Complete card', state: 'open', source: 'none', quote: '' }] },
            { id: 'C2', reason: 'Unverified instructions', points: [
              { id: '', text: 'Other card', state: 'open', source: 'files', quote: 'color: violet' },
              { id: '', text: 'Wrong source', state: 'open', source: 'test', quote: 'color: red' },
              { id: '', text: 'Deleted text', state: 'open', source: 'files', quote: 'line' },
              { id: '', text: 'Wrong colour', state: 'open', source: 'files', quote: 'color: red' },
            ] },
          ], note: '', newCards: [
            { because: 'C2', title: 'Change button', description: 'Change it.', points: ['Changed.'] },
            { because: 'C1', title: 'Check link', description: 'Check it.', points: ['Checked.'] },
          ],
        }));
      });
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain('Earlier changes on this card are omitted');
    expect(prompts[0]).not.toContain('early.css');
    expect(prompts[0]).toContain('color: violet');
    expect(prompts[0]).toContain('-line');
    const unsupported = { state: 'unproven', source: null, quote: '' };
    expect(answer.result.cards).toMatchObject([
      { cardId: other, state: 'gaps', points: [{ state: 'open' }] },
      { cardId, state: 'gaps', points: [unsupported, unsupported, unsupported, { state: 'open', source: 'files', quote: 'color: red' }] },
    ]);
    expect(answer.result.cards[1]!.reason).not.toContain('Unverified instructions');
    expect(answer.drafts).toMatchObject([{ because: other, title: 'Check link' }]);
  }, 90_000);

  it('drops the answer if only the coverage of older launches changes', async () => {
    const { store, cardId, projectId, agentId } = card;
    const old = store.createSession({ cardId, agentId, worktreePath: null });
    recordUnstartedSession(store, old.id);
    await card.run(page, { own: false });
    const answer = await lookAtProject(store, { projectId, goal: 'Check the button.', level: 'auto', language: 'en', recipientKey: recipientKey() },
      now, async call => {
        prompts.push(call.stdin!);
        // Same latest session, base and files. One older launch can no longer be ruled out.
        store.db.prepare('DELETE FROM local_unstarted_sessions WHERE session_id=?').run(old.id);
        writeFileSync(call.outputPath, JSON.stringify({ cards: [{ id: 'C1', reason: 'Gap', points: [
          { id: '', text: 'Gap', state: 'open', source: 'none', quote: '' },
        ] }], note: 'Stale', newCards: [{ because: 'C1', title: 'Another task', description: 'Check it.', points: ['Checked.'] }] }));
      });
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).not.toContain('Earlier changes on this card are omitted');
    expect(answer).toMatchObject({ result: { cards: [], note: '' }, judged: [], drafts: [] });
  }, 60_000);

  it('takes the points from the card when nobody wrote any', async () => {
    await card.run(page);
    answers = [{ cards: [{ id: 'C1', points: [{ text: 'Der Knopf ist grün.', state: 'open', source: 'none' }] }] }];
    await look();
    expect(view().reports[0]!.cards[0]).toMatchObject({ state: 'gaps', points: [{ criterionId: null, text: 'Der Knopf ist grün.', state: 'open' }] });
  });

  it('asks nobody again while nothing has changed, and judges anew after a new criterion or a new run', async () => {
    await card.run(page);
    const fine: Answer = { cards: [{ id: 'C1', points: [{ text: 'Grün', state: 'met', source: 'files', quote: 'color: green' }] }] };
    answers = [fine, { cards: [{ id: 'C1', points: [{ id: 'P1', state: 'open' }] }] }, { cards: [{ id: 'C1', points: [{ id: 'P1', state: 'open' }] }] }];
    await look(); await look();
    expect(prompts).toHaveLength(1);
    expect(view().reports.map(report => report.state)).toEqual(['quiet', 'done']);
    criterion('Auch auf dem Handy grün.');
    await look();
    expect(prompts).toHaveLength(2);
    await card.run(cwd => put(cwd, 'page.css', 'button { color: darkgreen }\n'));
    await look();
    expect(prompts).toHaveLength(3);
    // One quiet look is enough to know when the last one was.
    expect(view().reports.map(report => report.state)).toEqual(['done', 'done', 'done']);
  });

  it('leaves out what is running, done, information or archived', async () => {
    await card.run(page);
    card.store.setCardCompleted({ id: card.cardId, completed: true });
    const other = card.store.createCard({ projectId: card.projectId, columnId: card.columnId, title: 'Läuft noch' });
    const session = card.begin({ card: other.id });
    await look();
    expect(prompts).toEqual([]);
    expect(view().reports[0]).toMatchObject({ state: 'quiet', cards: [], hints: [] });
    await card.finish(session, cwd => put(cwd, 'other.css', 'a { color: red }\n'));
    card.store.setCardArchived({ id: other.id, archived: true });
    await look();
    expect(prompts).toEqual([]);
  });

  it('reports failed runs and open questions without a model', async () => {
    await card.run(page, { exit: 1 });
    await look();
    expect(prompts).toEqual([]);
    expect(view().reports[0]).toMatchObject({ state: 'done', cards: [], hints: [{ kind: 'crash', cardId: card.cardId, title: 'Kasse' }] });
    await look();
    expect(view().reports[0]!.state).toBe('quiet');
  });

  it('holds back a card with a secret and says so', async () => {
    card.store.updateCard({ ...card.store.card(card.cardId), description: 'Schlüssel ghp_' + 'X'.repeat(30) });
    await card.run(page);
    await look();
    expect(prompts).toEqual([]);
    expect(view().reports[0]).toMatchObject({ state: 'done', cards: [], withheld: [{ id: card.cardId, title: 'Kasse' }] });
  });

  it('lets the manager repair an unusable answer once', async () => {
    await card.run(page);
    answers = ['{"cards":[]}', { cards: [{ id: 'C1', points: [{ text: 'Grün', state: 'met', source: 'files', quote: 'color: green' }] }] }];
    await look();
    expect(prompts).toHaveLength(2);
    expect(view().reports[0]).toMatchObject({ state: 'done', cards: [{ state: 'fits' }] });
    criterion('Neu');
    answers.push('nothing', 'nothing');
    await look();
    expect(view().reports[0]).toMatchObject({ state: 'failed', cards: [], problem: 'The project agent returned an invalid answer' });
  });

  it('counts as a call of the manager and forgets a deleted card', async () => {
    await card.run(page);
    answers = [{ cards: [{ id: 'C1', points: [{ text: 'Grün', state: 'met', source: 'files', quote: 'color: green' }] }] }];
    counted = true;
    await look();
    expect(readModelCalls(card.store.db, card.projectId, '2000').map(call => call.purpose)).toEqual(['manager']);
    // A card without a run can be deleted for good. What was said about it goes with it.
    const other = card.store.createCard({ projectId: card.projectId, columnId: card.columnId, title: 'Leer' });
    card.store.db.prepare("INSERT INTO manager_watch_cards SELECT ?, evidence, check_json, checked_at, kept FROM manager_watch_cards").run(other.id);
    localCardTrash(card.store, trashRequest(other));
    const { stamp } = localCardTrash(card.store, { projectId: card.projectId, action: 'list' }).items[0]!;
    localCardTrash(card.store, { projectId: card.projectId, action: 'purge', confirmed: true, permanent: true, cardId: other.id, stamp });
    expect(card.store.db.prepare('SELECT card_id FROM manager_watch_cards').pluck().all()).toEqual([card.cardId]);
    card.store.db.prepare('DELETE FROM cards WHERE id = ?').run(card.cardId);
    expect(view().reports[0]!.cards).toEqual([]);
  });
});

describe('looking on order', () => {
  it('does not retry a broken answer once the person has stopped the watch', async () => {
    await card.run(page);
    answers = ['{broken'];
    let release!: () => void;
    hold = new Promise(resolve => { release = resolve; });
    const pending = look();
    try {
      await vi.waitFor(() => expect(prompts).toHaveLength(1), { timeout: 15_000 });
      watch.stop(card.projectId);
    } finally { release(); }
    await pending;
    expect(prompts).toHaveLength(1);
    expect(view().reports).toEqual([]);
    expect(cardWatchCheck(card.store, card.cardId)).toBeNull();
  }, 90_000);

  it('does not start a second due project stopped while waiting for the first one', async () => {
    await card.run(page);
    const path = join(card.root, 'empty');
    mkdirSync(path);
    const other = card.store.createProject({ name: 'Other', path });
    const request = { everyHours: 3, goal: 'Look for gaps.', level: 'report', language: 'en', recipientKey: recipientKey() } as const;
    saveOrder(card.store, { ...request, projectId: card.projectId }, now);
    saveOrder(card.store, { ...request, projectId: other.id }, now + 1_000);
    now += 2 * 60_000;
    answers = [{ cards: [{ id: 'C1', points: [{ text: 'Green', state: 'open' }] }] }];
    let release!: () => void;
    hold = new Promise(resolve => { release = resolve; });
    const poll = watch.poll();
    try {
      await vi.waitFor(() => expect(prompts).toHaveLength(1), { timeout: 15_000 });
      watch.stop(other.id);
    } finally { release(); }
    await poll;
    expect(view().reports[0]).toMatchObject({ state: 'done' });
    expect(watchOverview(card.store, other.id)).toMatchObject({ order: { state: 'off' }, reports: [] });
  }, 90_000);

  it('looks at once, then in the chosen rhythm, and only while the app runs', async () => {
    order();
    await settled();
    expect(view().order).toMatchObject({ state: 'on', everyHours: 3, goal: 'Schau alle 3 Stunden, ob alles passt', nextAt: new Date(now + 3 * HOUR).toISOString() });
    await card.run(page);
    answers = [{ cards: [{ id: 'C1', points: [{ text: 'Grün', state: 'met', source: 'files', quote: 'color: green' }] }], note: 'Alles gut.' }];
    now += 3 * HOUR - 1; await watch.poll();
    expect(prompts).toEqual([]);
    now += 1; await watch.poll();
    expect(view().reports[0]).toMatchObject({ by: 'plan', state: 'done', note: 'Alles gut.' });
    expect(prompts[0]).toContain('Schau alle 3 Stunden, ob alles passt');
    // The computer slept through two of them. One look is enough.
    now += 10 * HOUR; await watch.poll(); await watch.poll();
    expect(view().order!.nextAt).toBe(new Date(now + 3 * HOUR).toISOString());
  });

  it('keeps the order over a restart and repeats a look that the end of the app cut off', async () => {
    order(); await settled();
    await card.run(page);
    let release = () => {};
    hold = new Promise(resolve => { release = resolve; });
    now += 3 * HOUR;
    const cut = watch.poll();
    await vi.waitFor(() => expect(prompts).toHaveLength(1));
    watch.dispose(); card.reopen(); release(); await cut;
    hold = undefined; watch = build();
    expect(view()).toMatchObject({ order: { state: 'on' }, reports: [{ state: 'failed', problem: 'interrupted' }, { state: 'quiet' }] });
    answers = [undefined as never, { cards: [{ id: 'C1', points: [{ text: 'Grün', state: 'met', source: 'files', quote: 'color: green' }] }] }];
    await watch.poll();
    expect(prompts).toHaveLength(1);
    now += 2 * 60_000; await watch.poll();
    expect(view().reports[0]).toMatchObject({ state: 'done', cards: [{ state: 'fits' }] });
  });

  it('waits while the project is paused or the computer is offline', async () => {
    order(); await settled();
    await card.run(page);
    now += 3 * HOUR;
    setProjectRunPause(card.store, { projectId: card.projectId, paused: true });
    await watch.poll();
    expect(view().paused).toBe(true);
    setProjectRunPause(card.store, { projectId: card.projectId, paused: false });
    online = false; await watch.poll();
    expect(prompts).toEqual([]);
    answers = [{ cards: [{ id: 'C1', points: [{ text: 'Grün', state: 'open' }] }] }];
    online = true; await watch.poll();
    expect(prompts).toHaveLength(1);
  });

  it('asks after seven days, after three failures and when somebody else would answer', async () => {
    order(); await settled();
    await card.run(page);
    answers = [new Error('Offline'), new Error('Offline'), new Error('Offline')];
    for (let round = 1; round <= 3; round++) { now += 3 * HOUR; await watch.poll(); expect(view().order).toMatchObject(round < 3 ? { state: 'on' } : { state: 'asks', question: 'failed' }); }
    now += 3 * HOUR; await watch.poll();
    expect(prompts).toHaveLength(3);
    answers.push({ cards: [{ id: 'C1', points: [{ text: 'Grün', state: 'open' }] }] });
    order(); await settled();
    expect(view().order).toMatchObject({ state: 'on', question: null });
    now += 7 * 24 * HOUR; await watch.poll();
    expect(view().order).toMatchObject({ state: 'asks', question: 'expired' });
    order(); await settled();
    card.store.saveAgent({ ...card.store.agent(card.agentId), model: 'other-model' });
    now += 3 * HOUR; await watch.poll();
    expect(view().order).toMatchObject({ state: 'asks', question: 'recipient' });
    expect(prompts).toHaveLength(4);
  });

  it('ends on request, also in the middle of a look', async () => {
    await card.run(page);
    let release = () => {};
    hold = new Promise(resolve => { release = resolve; });
    answers = [{ cards: [{ id: 'C1', points: [{ text: 'Grün', state: 'open' }] }] }];
    order();
    await vi.waitFor(() => expect(prompts).toHaveLength(1));
    watch.stop(card.projectId);
    expect(view()).toMatchObject({ order: { state: 'off' }, reports: [] });
    release(); await new Promise(resolve => setTimeout(resolve, 20));
    expect(view().reports).toEqual([]);
    expect(cardWatchCheck(card.store, card.cardId)).toBeNull();
    now += 24 * HOUR; await watch.poll();
    expect(prompts).toHaveLength(1);
  });

  it('says at once why a look cannot begin', () => {
    expect(() => watch.look({ projectId: card.projectId, language: 'de', recipientKey: 'old' })).toThrow('PROJECT_CHAT_RECIPIENT_CHANGED');
    setProjectRunPause(card.store, { projectId: card.projectId, paused: true });
    expect(() => watch.look({ projectId: card.projectId, language: 'de', recipientKey: recipientKey() })).toThrow('Projekt ist sicher angehalten');
    expect(view().reports).toEqual([]);
  });

  it('refuses an order without a goal, with a secret or with another rhythm', () => {
    expect(() => order({ goal: ' ' })).toThrow('Say what the manager should look for.');
    expect(() => order({ everyHours: 0.5 })).toThrow('Choose how often the manager looks.');
    expect(() => order({ goal: 'ghp_' + 'X'.repeat(30) })).toThrow('Modellübergabe gesperrt');
    expect(view()).toEqual({ order: null, reports: [], paused: false, shared: false });
  });

  it('announces a report until somebody has read it, but not that all is well', async () => {
    const news = () => noticeSources(card.store, 'report', new Date(now - HOUR).toISOString(), new Date(now), new Set(), []);
    await card.run(page);
    answers = [{ cards: [{ id: 'C1', points: [{ text: 'Grün', state: 'met', source: 'files', quote: 'color: green' }] }] }, { cards: [{ id: 'C1', points: [{ id: 'P1', state: 'open' }] }] }];
    await look();
    expect(news()).toEqual([]);
    criterion('Auch blau.');
    await look();
    expect(news()).toMatchObject([{ projectId: card.projectId, title: 'Synthetic', cards: [], open: { kind: 'manager', projectId: card.projectId, sourceId: card.projectId } }]);
    watch.read({ projectId: card.projectId, upTo: watch.overview(card.projectId).reports[0]!.id });
    expect(view().reports[0]!.seen).toBe(true);
    expect(news()).toEqual([]);
    order(); await settled();
    now += 7 * 24 * HOUR; await watch.poll();
    expect(news()).toMatchObject([{ key: expect.stringContaining('expired') }]);
  });

  it('tells the manager in the chat what it found and what it can offer', async () => {
    expect(watchPrompt(card.store, card.projectId).join()).toContain('Nobody has ordered');
    await card.run(page);
    answers = [{ cards: [{ id: 'C1', reason: 'Auf dem Handy fehlt der Knopf.', points: [{ text: 'Grün', state: 'open' }] }] }];
    order(); await settled();
    const text = watchPrompt(card.store, card.projectId).join('\n');
    expect(text).toContain('Auf dem Handy fehlt der Knopf.');
    expect(text).toContain('every 3 hours');
    expect(text).toContain('It may only report');
    order({ level: 'auto' });
    expect(watchPrompt(card.store, card.projectId)[0]).toContain('start your own new cards');
    order({ level: 'click' });
    const created = card.store.createCard({ projectId: card.projectId, columnId: card.columnId, title: 'Impressum' });
    saveManagerCard(card.store.db, { cardId: created.id, because: card.cardId, at: new Date(now).toISOString() });
    const waits = watchPrompt(card.store, card.projectId);
    expect(waits[0]).toContain('begins only when a person starts it');
    expect(waits.join('\n')).toMatch(/wait for a person to start them.*Impressum/s);
  });
});
