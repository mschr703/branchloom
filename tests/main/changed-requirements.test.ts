import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';
import { AgentCardMetadataBridge } from '../../src/main/agent-card-metadata-bridge';
import { localCardKnowledge } from '../../src/main/card-knowledge';
import { localCardReferences } from '../../src/main/card-reference';
import { decideDecisionDraft, keepDecision, suggestDecisions } from '../../src/main/decisions';
import { bindDecisionSources, exchangeManagerDecisions, managerDecisionStale, requireCurrentManagerRevision, requirementChanges } from '../../src/main/manager-run-decisions';
import { addStarterRules, deleteReviewRule, updateReviewRule } from '../../src/main/review-rules';
import { decideRuleSuggestion, suggestRules } from '../../src/main/rule-suggestions';
import { bindRunSources } from '../../src/main/run-source-access';
import { recordSessionStartPackage } from '../../src/main/session-evidence';
import { composeStart, decisionsPart, projectRulePart, rulesPart } from '../../src/main/start-package';
import { StudioStore } from '../../src/main/store';
import { postTeamProjectMessage } from '../../src/main/team-project-discussion';
import { createTeamWorkspace } from '../../src/main/team-workspace';
import { decisionPost } from '../../src/shared/team-decision';

const LAMPS = 'Die Lampen am Fenster sind gelb.';

/** Five cards as in a small train project. Every run starts with what the app would really send along. */
function train() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-requirements-'));
  const file = join(root, 'studio.sqlite'), path = join(root, 'project');
  mkdirSync(path);
  const f = { store: new StudioStore(file) };
  onTestFinished(() => { if (f.store.db.open) f.store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });
  const projectId = f.store.createProject({ name: 'Beispielprojekt', path }).id, columnId = f.store.snapshot(projectId).columns[0]!.id;
  const card = (title: string, description = '') => f.store.createCard({ projectId, columnId, title, description }).id;
  const seats = card('Sitze im Abteil'), camera = card('Kamera am Fenster'), aisle = card('Breite vom Gang'), music = card('Musik im Zug'), timetable = card('Fahrplan am Bahnhof');
  const cards = [seats, camera, aisle, music, timetable], lamp = card('Lampen in der Küche');
  /** The person kept what they said in the chat. */
  const decide = (what: string, named: string[] = [lamp], replaces: string[] = []) => {
    const draft = suggestDecisions(f.store, projectId, [{ decision: what, reason: '', cards: named, words: what, replaces }], what)[0]!;
    return decideDecisionDraft(f.store, { projectId, id: draft.id, keep: true, language: 'de' })!;
  };
  const run = (cardId: string, { task = '', thread = null as string | null, silent = false } = {}) => {
    const { id } = f.store.createSession({ cardId, agentId: f.store.agents()[0]!.id });
    const decided = silent ? null : decisionsPart(f.store, f.store.card(cardId), task), rules = projectRulePart(f.store, projectId);
    const launch = composeStart([{ id: 'title', text: 'Task' }, ...(task ? [{ id: 'own-task' as const, text: task }] : []), ...(decided ? [decided] : []), ...(rules ? [rules] : [])]);
    bindDecisionSources(f.store, id, thread, decided?.decisions ?? [], thread && decided ? 'sent' : undefined, silent ? undefined : launch);
    recordSessionStartPackage(f.store, id, launch);
    return id;
  };
  const finish = (cardId: string, input: Parameters<typeof run>[1] = {}) => { const id = run(cardId, input); f.store.finishSession(id, 'exited', 0); return id; };
  /** What holds a result back can always be explained, and nothing else is. */
  const held = () => cards.filter(id => {
    const { changed } = requirementChanges(f.store, id);
    try { requireCurrentManagerRevision(f.store, id); expect(changed).toEqual([]); return false; }
    catch (error) { expect(changed, String(error)).not.toEqual([]); return true; }
  });
  const hints = () => cards.filter(id => requirementChanges(f.store, id).nearby.length);
  const reopen = () => { f.store.close(); f.store = new StudioStore(file); };
  return Object.assign(f, { projectId, card, cards, seats, camera, aisle, music, timetable, lamp, decide, run, finish, held, hints, reopen });
}

describe('a single word in common', () => {
  it('is shown at the card and holds no result back', () => {
    const f = train(), runs = f.cards.map(id => f.finish(id));
    f.decide(LAMPS);
    expect(runs.map(id => managerDecisionStale(f.store, id))).toEqual([false, false, false, false, false]);
    expect(f.held()).toEqual([]);
    expect(f.hints()).toEqual([f.camera]);
    expect(requirementChanges(f.store, f.camera)).toEqual({ changed: [], nearby: [
      { kind: 'decision', change: 'new', text: LAMPS, via: 'possible', cards: ['Lampen in der Küche'], words: ['Fenster'] }] });
  });

  it.each([['Kamera am Fenster', LAMPS, 'In den Fenstern spiegelt sich sonst das Licht.', 'Fenster'],
    ['Лампа у двери', 'Лампы горят всю ночь.', 'Лампу видно издалека.', 'Лампы']])('counts the forms of one word once and needs no named card: %s', (title, what, why, word) => {
    const f = train(), id = f.card(title), run = f.finish(id);
    keepDecision(f.store, { projectId: f.projectId, what, why, replaces: [], language: 'de' });
    expect(managerDecisionStale(f.store, run)).toBe(false);
    expect(requirementChanges(f.store, id).nearby).toMatchObject([{ text: what, words: [word] }]);
  });

  it.each([['Daten aus Datei lesen', 'Die Daten kommen aus einer Datei je Monat.'], ['Eingabe im Eingang', 'Jede Eingabe landet zuerst im Eingang.'],
    ['Termin im Terminal', 'Ein Termin erscheint nie im Terminal.']])('takes two words that only begin alike for two: %s', (title, what) => {
    const f = train(), id = f.card(title), run = f.finish(id);
    f.decide(what);
    expect(managerDecisionStale(f.store, run)).toBe(true);
    expect(requirementChanges(f.store, id).changed[0]!.words).toHaveLength(2);
  });

  it('is not all there is when the other word is one that many cards use', () => {
    const f = train();
    ['Fenster streichen', 'Fenster abdichten'].forEach(title => f.card(title));
    f.finish(f.camera);
    f.decide('Die Kamera am Fenster bleibt aus.');
    expect(f.held()).toEqual([f.camera]);
    // Somebody else's card must not turn a held result into a free one.
    f.card('Fenster messen');
    expect(f.held()).toEqual([f.camera]);
    expect(requirementChanges(f.store, f.camera).changed).toMatchObject([{ words: ['Kamera', 'Fenster'] }]);
  });

  it('counts the overlapping pairs of a Chinese word once', () => {
    const f = train(), camera = f.card('窗边的摄像头'), sound = f.card('车厢里的音乐');
    const runs = [camera, sound].map(id => f.finish(id));
    f.decide('窗边的灯是黄色。');
    expect(runs.map(id => managerDecisionStale(f.store, id))).toEqual([false, false]);
    expect(requirementChanges(f.store, camera).nearby).toMatchObject([{ words: ['窗边的'] }]);
    f.decide('摄像头比窗边的灯高。');
    expect(runs.map(id => managerDecisionStale(f.store, id))).toEqual([true, false]);
  });

  it('still holds back what is connected in any other way', () => {
    const f = train();
    f.store.updateCard({ id: f.music, labels: ['Ton'] });
    f.store.updateCard({ id: f.timetable, description: 'Siehe [[Abfahrt nach der Uhr]].' });
    f.store.db.prepare('INSERT INTO card_run_dependencies(child_card_id,prerequisite_card_id,created_at) VALUES (?,?,?)').run(f.aisle, f.seats, new Date().toISOString());
    f.cards.forEach(id => f.finish(id));
    f.decide('Die Lampen hängen über Kamera und Fenster.');
    expect(f.held()).toEqual([f.camera]);
    f.decide('Es gibt nur noch acht Plätze.', [f.seats]);
    expect(f.held()).toEqual([f.seats, f.camera, f.aisle]);
    f.store.saveNote({ projectId: f.projectId, title: 'Alles etwas leiser.', body: '', tags: ['entscheidung', 'ton'], links: [] });
    f.store.saveNote({ projectId: f.projectId, title: 'Abfahrt nach der Uhr', body: '', tags: ['entscheidung'], links: [] });
    expect(f.held()).toEqual(f.cards);
    expect(f.hints()).toEqual([]);
  });

  it('is told to a working agent, who goes on without a reply', () => {
    const f = train(), id = f.run(f.camera), other = f.run(f.music);
    f.decide(LAMPS);
    expect(exchangeManagerDecisions(f.store, id, { decisions: 'read' })).toMatchObject({ status: 'unchanged', nearby: [{ what: LAMPS, sharedWords: ['Fenster'] }] });
    expect(exchangeManagerDecisions(f.store, other, { decisions: 'read' })).toEqual({ status: 'unchanged' });
    f.store.finishSession(id, 'exited', 0);
    // Reading proves nothing about the result, so the person still sees it.
    expect(f.held()).toEqual([]);
    expect(f.hints()).toEqual([f.camera]);
  });

  it('reaches the agent through its own tool, which also says how to treat it', async () => {
    const f = train(), bridge = new AgentCardMetadataBridge(f.store, () => undefined), id = f.run(f.camera);
    await bridge.start();
    onTestFinished(() => bridge.close());
    f.decide(LAMPS);
    const { BRANCHLOOM_AGENT_QUESTION_URL: url, BRANCHLOOM_AGENT_QUESTION_TOKEN: token } = bridge.environment(id);
    const answer = await fetch(url!, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ decisions: 'read' }) });
    expect(await answer.json()).toMatchObject({ status: 'unchanged', nearby: [{ what: LAMPS }], nearbyNote: expect.stringContaining('No reply is needed') });
    // The instructions ask to stop for a possible match. This one is less than that.
    expect(bridge.instructions(f.projectId)).toContain('If the answer has a nearbyNote, follow it and go on without a reply.');
  });

  it('tells a working agent when a decision from its start no longer holds', () => {
    const f = train(), lamps = f.decide(LAMPS), id = f.run(f.camera);
    expect(exchangeManagerDecisions(f.store, id, { decisions: 'read' })).toEqual({ status: 'unchanged' });
    f.decide('Die Lampen in der Küche hängen tiefer.', [f.lamp], [lamps.id]);
    expect(exchangeManagerDecisions(f.store, id, { decisions: 'read' })).toMatchObject({ status: 'unchanged', withdrawn: [LAMPS] });
  });

  it('is remembered once an agent has read it, so that the agent and the person hear when it no longer holds', () => {
    const f = train(), id = f.run(f.camera), lamps = f.decide(LAMPS), read = () => exchangeManagerDecisions(f.store, id, { decisions: 'read' });
    expect(read()).toMatchObject({ status: 'unchanged', nearby: [{ what: LAMPS }] });
    f.decide('Alle Lampen leuchten rot.', [f.lamp], [lamps.id]);
    expect(read()).toMatchObject({ status: 'unchanged', withdrawn: [LAMPS] });
    f.store.finishSession(id, 'exited', 0);
    expect(f.held()).toEqual([]);
    expect(requirementChanges(f.store, f.camera).nearby).toEqual([{ kind: 'decision', change: 'gone', text: LAMPS }]);
    f.store.deleteNote(lamps.id);
    expect(requirementChanges(f.store, f.camera).nearby).toEqual([{ kind: 'decision', change: 'gone' }]);
  });

  it('is one of five at most for a working agent, who is told that there are more', () => {
    const f = train(), id = f.run(f.camera);
    ['rot', 'blau', 'gelb', 'lila', 'rosa', 'grau'].forEach(color => f.decide(`Der Vorhang am Fenster ist ${color}.`));
    const answer = exchangeManagerDecisions(f.store, id, { decisions: 'read' }) as { nearby: unknown[]; nearbyNote: string };
    expect(answer.nearby).toHaveLength(5);
    expect(answer.nearbyNote).toContain('1 more');
    expect(requirementChanges(f.store, f.camera).nearby).toHaveLength(6);
  });

  it('goes away with a new run that started with the decision', () => {
    const f = train();
    f.finish(f.camera);
    f.decide(LAMPS);
    expect(f.hints()).toEqual([f.camera]);
    f.finish(f.camera);
    expect(f.hints()).toEqual([]);
    expect(f.held()).toEqual([]);
  });

  it('stays visible when the same conversation goes on without being told', () => {
    const f = train(), thread = randomUUID(), first = f.finish(f.camera);
    f.store.db.prepare('UPDATE sessions SET codex_thread_id=? WHERE id=?').run(thread, first);
    f.decide(LAMPS);
    const second = f.finish(f.camera, { thread, silent: true });
    f.store.db.prepare('UPDATE sessions SET codex_thread_id=? WHERE id=?').run(thread, second);
    expect(f.hints()).toEqual([f.camera]);
    f.finish(f.camera, { thread, task: 'Mach weiter.' });
    expect(f.hints()).toEqual([]);
    expect(f.held()).toEqual([]);
  });

  it('holds back what the same conversation was never told, also when too many cards used its words at that time', () => {
    const f = train(), thread = randomUUID(), first = f.finish(f.camera);
    f.store.db.prepare('UPDATE sessions SET codex_thread_id=? WHERE id=?').run(thread, first);
    const others = ['eins', 'zwei', 'drei', 'vier'].map(name => f.card(`Fenster ${name} mit Kamera`));
    f.decide('Die Kamera am Fenster bleibt aus.');
    f.finish(f.camera, { thread, silent: true });
    expect(f.held()).toEqual([]);
    others.slice(2).forEach(id => f.store.db.prepare('UPDATE cards SET archived_at=? WHERE id=?').run(new Date().toISOString(), id));
    expect(f.held()).toEqual([f.camera]);
  });

  it('is a hint again when the decision an agent was given changes, and says so when it is gone', () => {
    const f = train(), lamps = f.decide(LAMPS);
    f.finish(f.camera);
    expect(f.hints()).toEqual([]);
    const next = f.decide('Die Lampen am Fenster sind rot.', [f.lamp], [lamps.id]);
    expect(f.held()).toEqual([]);
    const gone = { kind: 'decision', change: 'gone', text: LAMPS };
    expect(requirementChanges(f.store, f.camera).nearby).toMatchObject([{ change: 'new', text: 'Die Lampen am Fenster sind rot.', words: ['Fenster'] }, gone]);
    f.decide('Die Lampen in der Küche hängen tiefer.', [f.lamp], [next.id]);
    expect(f.held()).toEqual([]);
    expect(requirementChanges(f.store, f.camera).nearby).toEqual([gone]);
    // Another hint must not hide it.
    f.decide('Jede Kamera bekommt eine Abdeckung.');
    expect(requirementChanges(f.store, f.camera).nearby).toMatchObject([{ change: 'new', text: 'Jede Kamera bekommt eine Abdeckung.' }, gone]);
  });

  it('says what an edited decision reads now, whether or not it still has a word in common', () => {
    const f = train(), { id } = f.decide(LAMPS), cards = ['Lampen in der Küche'];
    const say = (title: string) => { f.store.saveNote({ projectId: f.projectId, id, title, body: '', tags: ['entscheidung'], links: [] }); return requirementChanges(f.store, f.camera).nearby; };
    f.finish(f.camera);
    expect(say('Die Lampen am Fenster sind rot.')).toEqual([{ kind: 'decision', change: 'changed', text: 'Die Lampen am Fenster sind rot.', via: 'possible', cards, words: ['Fenster'] }]);
    expect(say('Die Lampen im Flur sind rot.')).toEqual([{ kind: 'decision', change: 'changed', text: 'Die Lampen im Flur sind rot.', cards }]);
    expect(say(LAMPS)).toEqual([]);
  });

  it('holds the result back when the words of the order made it more than a single word', () => {
    const f = train(), lamps = f.decide(LAMPS);
    f.finish(f.camera, { task: 'Richte die Kamera auf die Lampen aus.' });
    expect(f.held()).toEqual([]);
    f.decide('Die Lampen am Fenster sind rot.', [f.lamp], [lamps.id]);
    expect(f.held()).toEqual([f.camera]);
  });
});

describe('a board that grows', () => {
  const NEW = ['Brücke', 'Tunnel', 'Signal', 'Weiche', 'Schranke', 'Bahnsteig', 'Uhr'];

  it('does not turn a decision from before the start into a change', () => {
    const f = train();
    ['Fenster putzen', 'Fenster im Speisewagen', 'Vorhang am Fenster'].forEach(title => f.card(title));
    f.decide(LAMPS);
    f.cards.forEach(id => f.finish(id));
    NEW.forEach(title => f.card(title));
    // An agent may set labels on its own.
    f.store.updateCard({ id: f.camera, labels: ['Technik'] });
    expect(f.held()).toEqual([]);
    expect(f.hints()).toEqual([]);
    f.decide('Die Lampen am Fenster sind rot.');
    expect(f.hints()).toEqual([f.camera]);
  });

  it('holds back what the agent never got when more than a single word connects it, although it is older than the run', () => {
    const f = train(), what = 'Die Kamera am Fenster bleibt aus.';
    const [other] = ['Kamera und Fenster putzen', 'Kamera vor dem Fenster', 'Fenster mit Kamera'].map(title => f.card(title));
    f.store.db.prepare('UPDATE notes SET updated_at=? WHERE id=?').run('2026-01-01T00:00:00.000Z', f.decide(what).id);
    f.finish(f.camera);
    expect(f.held()).toEqual([]);
    f.store.setCardArchived({ id: other!, archived: true });
    expect(f.held()).toEqual([f.camera]);
    expect(requirementChanges(f.store, f.camera)).toEqual({ nearby: [], changed: [
      { kind: 'decision', change: 'moved', text: what, via: 'possible', cards: ['Lampen in der Küche'], words: ['Kamera', 'Fenster'] }] });
  });

  it('holds back what the agent never got because of a single word in a shared project', () => {
    const f = train(), [other] = ['Fenster putzen', 'Fenster im Speisewagen', 'Vorhang am Fenster'].map(title => f.card(title));
    const { credential } = createTeamWorkspace(f.store.db, { workspaceName: 'Beispielteam', projectId: f.projectId, ownerName: 'Mara' });
    postTeamProjectMessage(f.store, { credential, projectId: f.projectId, mutationId: randomUUID(), topicCardId: null, body: decisionPost({ what: LAMPS, why: '', cards: [], replaces: [] }) });
    f.finish(f.camera);
    expect(f.held()).toEqual([]);
    f.store.setCardArchived({ id: other!, archived: true });
    expect(f.held()).toEqual([f.camera]);
    expect(requirementChanges(f.store, f.camera).nearby).toEqual([]);
  });

  it('does not take back what the agent already followed', () => {
    const f = train(), both = f.decide('Die Lampen hängen über Kamera und Fenster.');
    f.cards.forEach(id => f.finish(id));
    ['Kamera und Fenster putzen', 'Kamera vor dem Fenster', 'Fenster ohne Kamera'].forEach(title => f.card(title));
    expect(f.held()).toEqual([]);
    f.decide('Die Lampen hängen nirgends.', [f.lamp], [both.id]);
    expect(f.held()).toEqual([f.camera]);
  });

  it('asks again when the person changes what the card is about', () => {
    const f = train();
    f.decide('Die Lampen sind gelb und hängen tief.');
    f.finish(f.music);
    f.store.updateCard({ id: f.music, description: 'Die Musik spielt, sobald die Lampen gelb sind.' });
    expect(f.held()).toEqual([f.music]);
  });

  it('does not call a decision new that is older than the run, and asks nothing when the agent was given it', () => {
    const f = train(), old = (title: string, tag: string) => f.store.db.prepare('UPDATE notes SET updated_at=? WHERE id=?').run('2026-01-01T00:00:00.000Z',
      f.store.saveNote({ projectId: f.projectId, title, body: '', tags: ['entscheidung', tag], links: [] }).id);
    old(LAMPS, 'licht');
    old('Alles etwas leiser.', 'ton');
    f.cards.forEach(id => f.finish(id));
    f.store.updateCard({ id: f.camera, labels: ['Licht'] });
    f.store.updateCard({ id: f.music, labels: ['Ton'] });
    expect(f.held()).toEqual([f.music]);
    expect(f.hints()).toEqual([]);
    expect(requirementChanges(f.store, f.music).changed).toEqual([{ kind: 'decision', change: 'moved', text: 'Alles etwas leiser.', via: 'possible' }]);
  });
});

describe('project rules', () => {
  it('compares each rule on its own, so switching one off and on again changes nothing', () => {
    const f = train();
    // The list puts the rule that changed last on top, so this one moves.
    const { id, body } = addStarterRules(f.store, { projectId: f.projectId, rules: ['Antworte auf Deutsch.', 'Keine Blitze.'] }).at(-1)!;
    f.cards.forEach(card => f.finish(card));
    const set = (change: { enabled: boolean } | { body: string }) => updateReviewRule(f.store, { projectId: f.projectId, id, ...change });
    set({ enabled: false });
    expect(f.held()).toEqual(f.cards);
    set({ enabled: true });
    expect(f.held()).toEqual([]);
    set({ body: 'Antworte auf Englisch.' });
    expect(f.held()).toEqual(f.cards);
    set({ body });
    expect(f.held()).toEqual([]);
    deleteReviewRule(f.store, { projectId: f.projectId, id });
    expect(f.held()).toEqual(f.cards);
  });
});

describe('a rule that is only about how the agent writes to the person', () => {
  const GERMAN = 'Antworte auf Deutsch.', CALM = 'Keine Blitze im Tunnel.';
  /** The person accepts what Branchloom made of their words, and says what it is for. */
  const say = (f: ReturnType<typeof train>, body: string, talkOnly = true) => {
    const [found] = suggestRules(f.store, { projectId: f.projectId, cardId: null, sessionId: null }, [{ rule: body, words: body }], [{ source: 'manager', text: body }]);
    return decideRuleSuggestion(f.store, { projectId: f.projectId, id: found!.id, accept: true, talkOnly })!;
  };
  const set = (f: ReturnType<typeof train>, id: string, change: { enabled?: boolean; body?: string; talkOnly?: boolean }) => updateReviewRule(f.store, { projectId: f.projectId, id, ...change });
  const nearby = (f: ReturnType<typeof train>) => requirementChanges(f.store, f.music).nearby;
  const hint = (change: string, text?: string) => ({ kind: 'rule', change, ...(text && { text }), talkOnly: true });

  it('is shown before the result goes in and holds nothing back, also after a restart', () => {
    const f = train();
    f.cards.forEach(card => f.finish(card));
    say(f, GERMAN);
    f.reopen();
    expect(f.held()).toEqual([]);
    expect(f.cards.map(card => requirementChanges(f.store, card))).toEqual(f.cards.map(() => ({ changed: [], nearby: [hint('new', GERMAN)] })));
    // One about the result still does, and the two are told apart.
    say(f, CALM, false);
    expect(f.held()).toEqual(f.cards);
    expect(requirementChanges(f.store, f.music)).toEqual({ changed: [{ kind: 'rule', change: 'new', text: CALM }], nearby: [hint('new', GERMAN)] });
    // Every new run gets both.
    f.finish(f.music);
    expect(requirementChanges(f.store, f.music)).toEqual({ changed: [], nearby: [] });
  });

  it('is what the person says it is, in both directions and at once', () => {
    const f = train();
    f.finish(f.seats);
    const { id } = say(f, GERMAN, false);
    f.finish(f.music);
    expect(f.held()).toEqual([f.seats]);
    set(f, id, { talkOnly: true });
    expect([f.held(), f.hints()]).toEqual([[], [f.seats]]);
    set(f, id, { talkOnly: false });
    expect([f.held(), f.hints()]).toEqual([[f.seats], []]);
  });

  it('says what an edited one reads now, and names one that is gone', () => {
    const f = train(), { id } = say(f, GERMAN);
    f.cards.forEach(card => f.finish(card));
    expect(nearby(f)).toEqual([]);
    set(f, id, { body: 'Antworte kurz und auf Deutsch.' });
    expect(nearby(f)).toEqual([hint('changed', 'Antworte kurz und auf Deutsch.')]);
    set(f, id, { body: GERMAN });
    expect(nearby(f)).toEqual([]);
    set(f, id, { enabled: false });
    expect(nearby(f)).toEqual([hint('gone', GERMAN)]);
    deleteReviewRule(f.store, { projectId: f.projectId, id });
    expect(nearby(f)).toEqual([hint('gone')]);
    expect(f.held()).toEqual([]);
    set(f, addStarterRules(f.store, { projectId: f.projectId, rules: [GERMAN] })[0]!.id, { talkOnly: true });
    expect(nearby(f)).toEqual([]);
  });

  it('can become one while it is edited, and the words it had before hold nothing back either', () => {
    const f = train(), { id } = say(f, GERMAN, false);
    f.finish(f.music);
    set(f, id, { body: 'Antworte kurz und auf Deutsch.', talkOnly: true });
    expect(f.held()).toEqual([]);
    expect(nearby(f)).toEqual([hint('changed', 'Antworte kurz und auf Deutsch.')]);
    // The other way round it is about the result again.
    set(f, id, { body: 'Alle Texte im Spiel auf Deutsch.', talkOnly: false });
    expect(f.held()).toEqual([f.music]);
  });

  it('reaches a working agent, who goes on without a reply', () => {
    const f = train(), id = f.run(f.music), read = () => exchangeManagerDecisions(f.store, id, { decisions: 'read' });
    expect(read()).toEqual({ status: 'unchanged' });
    const rule = say(f, GERMAN);
    expect(read()).toEqual({ status: 'unchanged', talkRules: [GERMAN], nearbyNote: expect.stringMatching(/^talkRules are all .*No reply is needed\.$/) });
    // A decision with only one word in common stands next to it, under the same note.
    f.decide('Die Musik in der Küche bleibt leise.');
    expect(read()).toMatchObject({ nearby: [{ sharedWords: ['Musik'] }], talkRules: [GERMAN], nearbyNote: expect.stringMatching(/^These share only one word.*talkRules are all/) });
    // The person still sees it, because reading says nothing about the result.
    f.store.finishSession(id, 'exited', 0);
    expect(nearby(f)).toMatchObject([{ kind: 'decision' }, hint('new', GERMAN)]);
    // One that no longer holds is not in the list any more, even when nothing is left.
    const next = f.run(f.seats);
    set(f, rule.id, { enabled: false });
    expect(exchangeManagerDecisions(f.store, next, { decisions: 'read' })).toMatchObject({ status: 'unchanged', talkRules: [] });
  });

  it('comes along with a change that needs an answer, and the same receipt stays good when one is added', () => {
    const f = train(), id = f.run(f.music), read = () => exchangeManagerDecisions(f.store, id, { decisions: 'read' }) as { receipt: string; version: string; projectRules: string[] };
    say(f, CALM, false);
    const first = read();
    expect(first).toMatchObject({ status: 'changed', projectRules: [CALM] });
    say(f, GERMAN);
    const second = read();
    expect(second).toMatchObject({ status: 'changed', receipt: first.receipt, version: first.version, projectRules: [GERMAN, CALM] });
    exchangeManagerDecisions(f.store, id, { decisions: 'reply', receipt: second.receipt, outcome: 'considered' });
    f.store.finishSession(id, 'exited', 0);
    expect(requirementChanges(f.store, f.music)).toEqual({ changed: [], nearby: [hint('new', GERMAN)] });
  });

  it('counts like any other in a shared project, where nobody would see the hint', () => {
    const f = train(), { id } = say(f, GERMAN);
    createTeamWorkspace(f.store.db, { workspaceName: 'Beispielteam', projectId: f.projectId, ownerName: 'Mara' });
    f.finish(f.music);
    expect(f.held()).toEqual([]);
    set(f, id, { enabled: false });
    expect(f.held()).toEqual([f.music]);
    expect(requirementChanges(f.store, f.music)).toEqual({ changed: [{ kind: 'rule', change: 'gone', text: GERMAN }], nearby: [] });
  });
});

describe('the explanation', () => {
  const changed = (f: ReturnType<typeof train>, id: string) => requirementChanges(f.store, id).changed;

  it('names rules and decisions in the words the person saved, and how they came to the card', () => {
    const f = train();
    f.store.db.prepare('INSERT INTO card_run_dependencies(child_card_id,prerequisite_card_id,created_at) VALUES (?,?,?)').run(f.aisle, f.seats, new Date().toISOString());
    const [flashes] = addStarterRules(f.store, { projectId: f.projectId, rules: ['Keine Blitze.'] }), seats = f.decide('Es gibt zehn Plätze.', [f.seats]);
    f.cards.forEach(id => f.finish(id));
    expect(f.cards.map(id => requirementChanges(f.store, id))).toEqual(f.cards.map(() => ({ changed: [], nearby: [] })));

    addStarterRules(f.store, { projectId: f.projectId, rules: ['Antworte auf Deutsch.'] });
    updateReviewRule(f.store, { projectId: f.projectId, id: flashes!.id, enabled: false });
    const rules = [{ kind: 'rule', change: 'new', text: 'Antworte auf Deutsch.' }, { kind: 'rule', change: 'gone', text: 'Keine Blitze.' }];
    expect(changed(f, f.music)).toEqual(rules);
    f.decide('Es gibt nur noch acht Plätze.', [f.seats], [seats.id]);
    const before = { kind: 'decision', change: 'gone', text: 'Es gibt zehn Plätze.' }, now = { kind: 'decision', change: 'new', text: 'Es gibt nur noch acht Plätze.' };
    expect(changed(f, f.seats)).toEqual([...rules, { ...now, via: 'direct' }, before]);
    expect(changed(f, f.aisle)).toEqual([...rules, { ...now, via: 'prerequisite', cards: ['Sitze im Abteil'] }, before]);
    f.decide('Die Lampen hängen über Kamera und Fenster.');
    expect(changed(f, f.camera)).toEqual([...rules,
      { kind: 'decision', change: 'new', text: 'Die Lampen hängen über Kamera und Fenster.', via: 'possible', cards: ['Lampen in der Küche'], words: ['Kamera', 'Fenster'] }]);
    expect(changed(f, f.music)).toEqual(rules);
  });

  it('says what an edited rule or decision reads now, and names what is gone next to what came', () => {
    const f = train();
    const [rule] = addStarterRules(f.store, { projectId: f.projectId, rules: ['Antworte auf Deutsch.'] }), seats = f.decide('Es gibt zehn Plätze.', [f.seats]);
    const edit = (title: string, body: string) => f.store.saveNote({ projectId: f.projectId, id: seats.id, title, body, tags: ['entscheidung'], links: [] });
    f.finish(f.seats);
    updateReviewRule(f.store, { projectId: f.projectId, id: rule!.id, body: 'Antworte auf Englisch.' });
    edit('Es gibt zwölf Plätze.', '');
    const english = { kind: 'rule', change: 'changed', text: 'Antworte auf Englisch.' };
    expect(changed(f, f.seats)).toEqual([english, { kind: 'decision', change: 'changed', text: 'Es gibt zwölf Plätze.', via: 'direct' }]);
    // Only the reason is a different one.
    edit('Es gibt zehn Plätze.', 'Der Wagen ist kürzer.');
    expect(changed(f, f.seats)).toEqual([english, { kind: 'decision', change: 'changed', text: 'Es gibt zehn Plätze.', via: 'direct' }]);

    addStarterRules(f.store, { projectId: f.projectId, rules: ['Texte bleiben kurz.'] });
    f.decide('Jeder Platz hat einen Tisch.', [f.seats]);
    deleteReviewRule(f.store, { projectId: f.projectId, id: rule!.id });
    f.store.deleteNote(seats.id);
    expect(changed(f, f.seats)).toEqual([{ kind: 'rule', change: 'new', text: 'Texte bleiben kurz.' }, { kind: 'rule', change: 'gone' },
      { kind: 'decision', change: 'new', text: 'Jeder Platz hat einen Tisch.', via: 'direct' }, { kind: 'decision', change: 'gone' }]);
  });

  it('gives the words of a decision that still holds, only no longer for this card', () => {
    const f = train();
    f.store.db.prepare('INSERT INTO card_run_dependencies(child_card_id,prerequisite_card_id,created_at) VALUES (?,?,?)').run(f.aisle, f.seats, new Date().toISOString());
    f.decide('Alles wird aus Holz gebaut.', [f.seats]);
    f.finish(f.aisle);
    f.store.db.prepare('DELETE FROM card_run_dependencies').run();
    expect(f.held()).toEqual([f.aisle]);
    expect(changed(f, f.aisle)).toEqual([{ kind: 'decision', change: 'moved', text: 'Alles wird aus Holz gebaut.', cards: ['Sitze im Abteil'] }]);
  });

  it('says that a rule holds again when the agent looked while it was off', () => {
    const f = train(), [rule] = addStarterRules(f.store, { projectId: f.projectId, rules: ['Antworte auf Deutsch.'] }), id = f.run(f.music);
    const set = (enabled: boolean) => updateReviewRule(f.store, { projectId: f.projectId, id: rule!.id, enabled });
    set(false);
    exchangeManagerDecisions(f.store, id, { decisions: 'read' });
    set(true);
    f.store.finishSession(id, 'exited', 0);
    expect(f.held()).toEqual([f.music]);
    expect(changed(f, f.music)).toEqual([{ kind: 'rule', change: 'again', text: 'Antworte auf Deutsch.' }]);
  });

  it('keeps words back that must not be shown, and shortens a long rule', () => {
    const f = train();
    f.finish(f.music);
    addStarterRules(f.store, { projectId: f.projectId, rules: ['Der Schlüssel ist api_key=abcdefghijklmnop1234567890.', 'Sehr lang. '.repeat(60).trim()] });
    const [first, second] = changed(f, f.music).sort((a, b) => Number(!!a.text) - Number(!!b.text));
    expect(first).toEqual({ kind: 'rule', change: 'new' });
    expect(second!.text!.length).toBeLessThanOrEqual(201);
  });

  it('says of a source whether it is still released, and lets only a new run go on', () => {
    const f = train(), { projectId } = f, source = f.card('Maße vom Abteil', 'Das Abteil ist zwei Meter breit.');
    const { preview } = localCardReferences(f.store, { projectId, action: 'preview', cardIds: [source] });
    localCardReferences(f.store, { projectId, action: 'convert', confirmed: true, cards: preview!.map(({ id, stamp }) => ({ id, stamp })) });
    const knowledge = (action: 'release' | 'withdraw') => localCardKnowledge(f.store, { projectId, action, confirmed: true,
      cards: localCardKnowledge(f.store, { projectId, action: 'knowledge', cardIds: [source] }).cards.map(({ id, stamp }) => ({ id, stamp })) });
    const finishWithSource = () => { const id = f.run(f.seats); bindRunSources(f.store.db, id, f.seats, null, [source]); f.store.finishSession(id, 'exited', 0); };
    const said = () => { expect(f.held()).toEqual([f.seats]); return requirementChanges(f.store, f.seats).changed; };
    knowledge('release');
    finishWithSource();
    f.finish(f.music);
    expect(f.held()).toEqual([]);
    knowledge('withdraw');
    expect(said()).toEqual([{ kind: 'source', change: 'gone' }]);
    knowledge('release');
    expect(said()).toEqual([{ kind: 'source', change: 'changed' }]);
    // A release belongs to the exact text that somebody looked at.
    f.store.updateCard({ id: source, description: 'Das Abteil ist drei Meter breit.' });
    expect(said()).toEqual([{ kind: 'source', change: 'gone' }]);
    knowledge('release');
    finishWithSource();
    expect(f.held()).toEqual([]);
  });

  it('compares with what a working agent last answered for', () => {
    const f = train(), id = f.run(f.music);
    const [rule] = addStarterRules(f.store, { projectId: f.projectId, rules: ['Antworte auf Deutsch.'] });
    const { receipt } = exchangeManagerDecisions(f.store, id, { decisions: 'read' }) as { receipt: string };
    exchangeManagerDecisions(f.store, id, { decisions: 'reply', receipt, outcome: 'considered' });
    f.store.finishSession(id, 'exited', 0);
    expect(f.held()).toEqual([]);
    updateReviewRule(f.store, { projectId: f.projectId, id: rule!.id, enabled: false });
    expect(f.held()).toEqual([f.music]);
    expect(changed(f, f.music)).toEqual([{ kind: 'rule', change: 'gone', text: 'Antworte auf Deutsch.' }]);
  });
});

describe('results from before this version', () => {
  const sha = (text: string) => createHash('sha256').update(text).digest('hex');

  it('stay as they were, with their one stamp for all rules and a single word that already counted', () => {
    const f = train(), rules = ['Antworte auf Deutsch.', 'Keine Blitze.'];
    const [rule] = addStarterRules(f.store, { projectId: f.projectId, rules }), lamps = f.decide(LAMPS);
    const id = f.finish(f.camera), later = f.finish(f.music);
    const together = 'rules:' + sha(rulesPart(f.store.db.prepare('SELECT body FROM review_rules ORDER BY updated_at DESC, rowid DESC').pluck().all() as string[]).text);
    const possible = 'possible:' + sha(JSON.stringify([lamps.id, lamps.what, lamps.why]));
    const old = f.store.db.prepare('UPDATE manager_run_decisions SET original=?, selected=? WHERE session_id=?');
    old.run(JSON.stringify([possible, together].sort()), JSON.stringify([lamps.id]), id);
    old.run(JSON.stringify([together]), '[]', later);
    f.store.db.exec('ALTER TABLE manager_run_decisions DROP COLUMN known');
    f.reopen();
    expect(f.held()).toEqual([]);
    expect(f.hints()).toEqual([]);
    f.decide('Die Lampen am Fenster sind rot.', [f.lamp], [lamps.id]);
    expect(f.held()).toEqual([f.camera]);
    updateReviewRule(f.store, { projectId: f.projectId, id: rule!.id, enabled: false });
    expect(f.held()).toEqual([f.camera, f.music]);
  });

  it('are not held back by a later rule that is only about the talk', () => {
    const f = train(), texts = ['Antworte auf Deutsch.', 'Keine Blitze.', 'Sag mir zuerst das Ergebnis.', 'Schreib mir ohne Fremdwörter.'];
    addStarterRules(f.store, { projectId: f.projectId, rules: texts.slice(0, 2) });
    const id = f.finish(f.music);
    f.store.db.prepare('UPDATE manager_run_decisions SET original=? WHERE session_id=?').run(JSON.stringify(['rules:' + sha(rulesPart(texts.slice(0, 2)).text)]), id);
    expect(f.held()).toEqual([]);
    const add = (body: string) => addStarterRules(f.store, { projectId: f.projectId, rules: [body] }).find(rule => rule.body === body)!.id;
    const set = (id: string, talkOnly: boolean) => updateReviewRule(f.store, { projectId: f.projectId, id, talkOnly });
    const later = texts.slice(2).map(add);
    expect(f.held()).toEqual([f.music]);
    later.forEach(id => set(id, true));
    expect(f.held()).toEqual([]);
    expect(requirementChanges(f.store, f.music).nearby).toEqual([texts[3], texts[2]].map(text => ({ kind: 'rule', change: 'new', text, talkOnly: true })));
    // One from the start can become such a rule as well. Only its place in the list must stay.
    set(f.store.db.prepare('SELECT id FROM review_rules WHERE body=?').pluck().get(texts[0]) as string, true);
    expect(f.held()).toEqual([]);
    set(later[0]!, false);
    expect(f.held()).toEqual([f.music]);
  });

  it('get the hint for a decision that came later', () => {
    const f = train();
    f.finish(f.camera);
    f.store.db.exec('ALTER TABLE manager_run_decisions DROP COLUMN known');
    f.reopen();
    f.decide(LAMPS);
    expect(f.held()).toEqual([]);
    expect(f.hints()).toEqual([f.camera]);
  });
});
