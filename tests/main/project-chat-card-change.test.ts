import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';
import { localCardReferences } from '../../src/main/card-reference';
import { discussProject } from '../../src/main/project-chat';
import { StudioStore } from '../../src/main/store';
import { confirmTaskRevision, taskRevisionHistory } from '../../src/main/task-revisions';
import { createTeamWorkspace } from '../../src/main/team-workspace';
import { changedDescription } from '../../src/shared/card-change';
import type { ProjectChatInput } from '../../src/shared/project-chat';

type Reply = { answer?: string; basis?: string; cite?: string[]; kind?: string; cards?: string[]; old?: unknown; title?: string; mark?: string; body?: string; column?: unknown; due?: unknown; priority?: unknown };
const wish = 'Bei der Cola-Maschine soll der Preis sichtbar sein.';
const shop = [{ title: 'Cola-Maschine', description: 'Der Automat steht am Bahnhof.\nEine Dose kostet 3 Münzen.' },
  { title: 'Lager bauen', description: 'Zwei Regale und eine Rampe.' }, { title: 'Münzen', description: 'Jeder Fahrgast hat zehn Münzen.' }];

function fixture(cards: { title: string; description?: string }[] = shop) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-chat-change-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  onTestFinished(() => { store.close(); rmSync(root, { force: true, recursive: true }); });
  const project = store.createProject({ name: 'Synthetic vending game', path: root });
  const agent = store.saveAgent({ name: 'Codex', kind: 'codex', command: process.execPath, args: [], model: null, enabled: true });
  store.saveWorkflowAgentSettings({ agentId: agent.id, model: null, effort: null });
  const columnId = store.snapshot(project.id).columns[0]!.id;
  const saved = cards.map(card => store.createCard({ projectId: project.id, columnId, ...card }));
  /** `cards` and `cite` name titles, which become the short numbers from the supplied board. */
  async function ask(message: string | ProjectChatInput, ...answers: Reply[]) {
    const prompts: string[] = [];
    let schema: { required: string[]; properties: Record<string, unknown> } | undefined;
    const input = typeof message === 'string' ? { projectId: project.id, turns: [{ role: 'user' as const, text: message }] } : message;
    const reply = await discussProject(store, { language: 'de', ...input }, async call => {
      const next = answers[prompts.push(call.stdin!) - 1];
      if (!next) throw Error('Unexpected model call');
      schema = JSON.parse(readFileSync(call.args[call.args.indexOf('--output-schema') + 1]!, 'utf8'));
      const board = JSON.parse(/^Board: (.*)$/mu.exec(call.stdin!)?.[1] ?? '{"cards":[]}') as { cards: { id: string; title: string }[] };
      const numbers = (titles: string[] = []) => titles.map(title => board.cards.find(card => card.title === title)?.id ?? title);
      writeFileSync(call.outputPath, JSON.stringify({ answer: next.answer ?? 'An der Cola-Maschine würde ich den Preis ergänzen.', basis: next.basis ?? 'project',
        citedSourceIds: numbers(next.cite), organizeGoal: '', suggestionKind: next.kind ?? 'change', suggestionTitle: '', suggestionBody: next.body ?? '',
        suggestionSteps: [], suggestionBoxes: [], suggestionLines: [], changeCards: numbers(next.cards), changeOld: next.old ?? '',
        changeTitle: next.title ?? '', changeMark: next.mark ?? 'none',
        ...(next.column !== undefined && { changeColumn: next.column }), ...(next.due !== undefined && { changeDue: next.due }), ...(next.priority !== undefined && { changePriority: next.priority }) }));
    });
    return { ...reply, prompts, schema: schema! };
  }
  const column = (name: string) => store.snapshot(project.id).columns.find(item => item.name === name)!.id;
  return { store, project, saved, ask, columnId, column };
}
const cola = { cards: ['Cola-Maschine'], body: 'Der Preis steht sichtbar am Automaten.' };

describe('a wish for an existing card in the private project chat', () => {
  it('becomes a draft for exactly this card and changes nothing', async () => {
    const f = fixture();
    const { suggestion, sources, basis, unproven, prompts } = await f.ask(wish, cola);
    const [card] = f.saved;
    expect(suggestion).toEqual({ kind: 'change', title: 'Cola-Maschine', body: cola.body, steps: [], change: { cardIds: [card!.id] } });
    // The changed card supports the answer, also when the agent forgets to cite it.
    expect(sources.map(hit => hit.sourceId)).toEqual([card!.id]);
    expect({ basis, unproven, calls: prompts.length }).toEqual({ basis: 'project', unproven: undefined, calls: 1 });
    expect(f.store.card(card!.id)).toEqual(card);
    expect(taskRevisionHistory(f.store, { projectId: f.project.id, cardId: card!.id }).total).toBe(0);
  });

  it('can be confirmed as a change of the card with the words of the person as the reason', async () => {
    const f = fixture(), [card] = f.saved, key = { projectId: f.project.id, cardId: card!.id };
    const { suggestion } = await f.ask('Eine Dose soll 5 Münzen kosten.', { cards: ['Cola-Maschine'], old: 'Eine Dose kostet 3 Münzen.', body: 'Eine Dose kostet 5 Münzen.' });
    const description = changedDescription(card!.description, suggestion!.change!.old, suggestion!.body)!;
    const { revisions } = confirmTaskRevision(f.store, { ...key, expectedContentRevision: taskRevisionHistory(f.store, key).contentRevision,
      title: card!.title, description, reason: 'Eine Dose soll 5 Münzen kosten.' });
    expect(f.store.card(card!.id).description).toBe('Der Automat steht am Bahnhof.\nEine Dose kostet 5 Münzen.');
    expect(revisions).toMatchObject([{ fromDescription: card!.description, delivery: 'prepared', sourceSessionId: null }]);
  });

  it('keeps the replaced passage as the card holds it', async () => {
    const { suggestion } = await fixture().ask(wish, { ...cola, old: 'steht am Bahnhof. Eine Dose kostet 3 Münzen.' });
    expect(suggestion!.change).toEqual({ cardIds: [expect.any(String)], old: 'steht am Bahnhof.\nEine Dose kostet 3 Münzen.' });
  });

  it('asks once more for a passage that the card does not hold and then says so', async () => {
    const f = fixture(), wrong = { ...cola, old: 'Eine Dose kostet 4 Münzen.' };
    const repaired = await f.ask(wish, wrong, { ...cola, old: 'Eine Dose kostet 3 Münzen.' });
    expect(repaired.prompts).toHaveLength(2);
    expect(repaired.prompts[1]).toContain('changeOld');
    expect(repaired.suggestion!.change).toEqual({ cardIds: [f.saved[0]!.id], old: 'Eine Dose kostet 3 Münzen.' });
    const stubborn = await f.ask(wish, wrong, wrong);
    expect(stubborn.suggestion).toMatchObject({ body: cola.body, change: { cardIds: [f.saved[0]!.id], unplaced: true } });
    expect(stubborn.suggestion!.change).not.toHaveProperty('old');
  });

  it('offers a short choice when several cards fit, without a passage or title of only one of them', async () => {
    const f = fixture([...shop, { title: 'Snackautomat' }, { title: 'Wasserautomat' }, { title: 'Kaffeeautomat' }]);
    const { suggestion } = await f.ask('Am Automaten soll der Preis sichtbar sein.', { body: 'Der Preis ist sichtbar.', old: 'Eine Dose kostet 3 Münzen.', title: 'Automat',
      cards: ['Snackautomat', 'Wasserautomat', 'Snackautomat', 'Cola-Maschine', 'Kaffeeautomat', 'Münzen'] });
    expect(suggestion).toEqual({ kind: 'change', title: 'Snackautomat', body: 'Der Preis ist sichtbar.', steps: [],
      change: { cardIds: [3, 4, 0, 5].map(index => f.saved[index]!.id) } });
  });

  it('asks once more for an unknown card and then keeps only the answer', async () => {
    const f = fixture();
    const repaired = await f.ask(wish, { ...cola, cards: ['C99'], cite: ['Cola-Maschine'] }, cola);
    expect(repaired.prompts[1]).toContain('changeCards');
    expect(repaired.suggestion!.change!.cardIds).toEqual([f.saved[0]!.id]);
    const lost = await f.ask(wish, { ...cola, cards: [], cite: ['Cola-Maschine'] }, { ...cola, cards: ['C99'], cite: ['Cola-Maschine'] });
    expect(lost).toMatchObject({ suggestion: null, answer: 'An der Cola-Maschine würde ich den Preis ergänzen.' });
  });

  it('never changes an archived card', async () => {
    const f = fixture();
    f.store.setCardArchived({ id: f.saved[0]!.id, archived: true });
    const known = { ...cola, cards: ['task:' + f.saved[0]!.id], basis: 'talk' };
    expect((await f.ask(wish, known, known)).suggestion).toBeNull();
  });

  it('only takes another title that the card does not have yet', async () => {
    const f = fixture();
    expect((await f.ask('Nenn die Karte Getränkeautomat.', { cards: ['Cola-Maschine'], title: ' Getränkeautomat ' })).suggestion)
      .toEqual({ kind: 'change', title: 'Cola-Maschine', body: '', steps: [], change: { cardIds: [f.saved[0]!.id], title: 'Getränkeautomat' } });
    expect((await f.ask(wish, { ...cola, title: 'Cola-Maschine ' })).suggestion!.change).not.toHaveProperty('title');
    expect((await f.ask(wish, { ...cola, title: 'x'.repeat(161) })).suggestion!.change).not.toHaveProperty('title');
  });

  it('marks one card as information or as a task, but not twice', async () => {
    const f = fixture(), id = f.saved[2]!.id, projectId = f.project.id;
    const marked = await f.ask('Die Münzen-Karte erklärt nur das Spiel.', { cards: ['Münzen'], mark: 'info', body: 'Nur Info.', old: 'zehn Münzen' });
    expect(marked.suggestion).toEqual({ kind: 'change', title: 'Münzen', body: '', steps: [], change: { cardIds: [id], mark: 'info' } });
    expect(localCardReferences(f.store, { action: 'list', projectId }).items).toEqual([]);
    expect((await f.ask('Das ist eine Aufgabe.', { cards: ['Münzen'], mark: 'task' })).suggestion).toBeNull();
    const [row] = localCardReferences(f.store, { action: 'preview', projectId, cardIds: [id] }).preview!;
    localCardReferences(f.store, { action: 'convert', projectId, confirmed: true, cards: [{ id, stamp: row!.stamp }] });
    expect((await f.ask('Die Münzen-Karte erklärt nur das Spiel.', { cards: ['Münzen'], mark: 'info' })).suggestion).toBeNull();
    expect((await f.ask('Das ist doch eine Aufgabe.', { cards: ['Münzen'], mark: 'task' })).suggestion!.change).toEqual({ cardIds: [id], mark: 'task' });
  });

  it.each([['no new text', { body: ' ' }], ['the same text again', { old: 'Eine Dose kostet 3 Münzen.', body: 'Eine Dose kostet 3 Münzen.' }],
    ['a sentence that stands there already', { body: 'Eine Dose kostet 3 Münzen.' }]])('offers nothing for %s', async (_case, change) => {
    const { suggestion, prompts } = await fixture().ask(wish, { ...cola, ...change });
    expect({ suggestion, calls: prompts.length }).toEqual({ suggestion: null, calls: 1 });
  });

  it('can remove a passage', async () => {
    const { suggestion } = await fixture().ask('Streich den Preis.', { cards: ['Cola-Maschine'], old: 'Eine Dose kostet 3 Münzen.' });
    expect(suggestion).toMatchObject({ body: '', change: { old: 'Eine Dose kostet 3 Münzen.' } });
  });

  it('explains the change to the agent, but not where it cannot be made', async () => {
    const f = fixture();
    const own = await f.ask(wish, cola);
    expect(own.prompts[0]).toContain('suggestionKind change');
    expect(own.schema.required).toEqual(expect.arrayContaining(['changeCards', 'changeOld', 'changeTitle', 'changeMark', 'changeColumn', 'changeDue', 'changePriority']));
    expect(Object.keys(own.schema.properties)).toEqual(own.schema.required);
    // A shared card changes through the team and its approval.
    createTeamWorkspace(f.store.db, { workspaceName: 'Synthetic team', projectId: f.project.id, ownerName: 'Owner' });
    const shared = await f.ask(wish, { ...cola, cite: ['Cola-Maschine'] });
    expect(shared.prompts[0]).not.toContain('suggestionKind change');
    expect(shared.suggestion).toBeNull();
  });

  it('hands the open draft back so that a follow-up can correct it', async () => {
    const f = fixture(), turns: ProjectChatInput['turns'] = [{ role: 'user', text: wish }, { role: 'assistant', text: 'Gern.', basis: 'project' }, { role: 'user', text: 'Kürzer bitte' }];
    const open = { cardIds: [f.saved[0]!.id, 'gone'], old: 'Eine Dose kostet 3 Münzen.', title: 'Automat', body: 'Lang.' };
    const { prompts } = await f.ask({ projectId: f.project.id, turns, change: open }, cola);
    const given = JSON.parse(/^Open change: (.*)$/mu.exec(prompts[0]!)![1]!);
    expect(given).toEqual({ changeCards: ['C1'], changeOld: open.old, suggestionBody: 'Lang.', changeTitle: 'Automat', changeMark: 'none', changeColumn: '', changeDue: '', changePriority: 'keep' });
    expect((await f.ask(wish, cola)).prompts[0]).not.toContain('Open change');
    expect((await f.ask({ projectId: f.project.id, turns, change: { ...open, cardIds: ['gone'] } }, cola)).prompts[0]).not.toContain('Open change');
    await expect(f.ask({ projectId: f.project.id, turns, change: { ...open, body: 'ghp_' + 'a1B2'.repeat(9) } }, cola)).rejects.toThrow();
    createTeamWorkspace(f.store.db, { workspaceName: 'Synthetic team', projectId: f.project.id, ownerName: 'Owner' });
    expect((await f.ask({ projectId: f.project.id, turns, change: open }, { ...cola, cite: ['Cola-Maschine'] })).prompts[0]).not.toContain('Open change');
  });

  it('keeps the card of the open draft in reach on a board that is too large to list', async () => {
    const f = fixture([...Array.from({ length: 330 }, (_, index) => ({ title: `Kiste ${index}`, description: 'Preis' })), shop[0]!]);
    const turns: ProjectChatInput['turns'] = [{ role: 'user', text: wish }, { role: 'assistant', text: 'Gern.', basis: 'project' }, { role: 'user', text: 'Kürzer bitte' }];
    const change = { cardIds: [f.saved[325]!.id], body: 'Lang.' };
    const { prompts, suggestion } = await f.ask({ projectId: f.project.id, turns, change }, { cards: ['Kiste 325'], body: 'Kurz.' });
    expect(prompts[0]).toContain('Open change');
    expect(suggestion).toMatchObject({ body: 'Kurz.', change: { cardIds: [f.saved[325]!.id] } });
  });

  it('stays out of a question about one run', async () => {
    const f = fixture(), [card] = f.saved;
    const session = f.store.createSession({ cardId: card!.id, agentId: f.store.agents()[0]!.id });
    const reply = await f.ask({ projectId: f.project.id, run: { cardId: card!.id, sessionId: session.id }, turns: [{ role: 'user', text: wish }] },
      { ...cola, cards: ['task:' + card!.id], cite: ['conversation:' + session.id] });
    expect(reply.suggestion).toBeNull();
    expect(reply.prompts[0]).not.toContain('suggestionKind change');
  });

  it.each([['a list instead of names', { cards: [7] }], ['an object as passage', { old: {} }], ['an unknown mark', { mark: 'delete' }], ['an endless title', { title: 7 }],
    ['a number as column', { column: 3 }], ['a date object', { due: {} }], ['an unknown priority', { priority: 'sofort' }]])(
    'asks again for %s', async (_case, broken) => {
      const f = fixture();
      const { prompts, suggestion } = await f.ask(wish, { ...cola, ...broken } as unknown as Reply, cola);
      expect(prompts[1]).toContain('did not match the schema');
      expect(suggestion!.change!.cardIds).toEqual([f.saved[0]!.id]);
    });
});

describe('a wish to place or schedule one card in the private project chat', () => {
  it('becomes a draft for the named column and moves nothing', async () => {
    const f = fixture(), id = f.saved[1]!.id;
    const { suggestion, sources, prompts } = await f.ask('Schieb das Lager nach Review.', { cards: ['Lager bauen'], column: 'Review' });
    expect(suggestion).toEqual({ kind: 'change', title: 'Lager bauen', body: '', steps: [], change: { cardIds: [id], plan: { columnId: f.column('Review') } } });
    expect(sources.map(hit => hit.sourceId)).toEqual([id]);
    expect(prompts).toHaveLength(1);
    expect(f.store.card(id).columnId).toBe(f.columnId);
  });

  it('takes the day and the priority along in the same draft', async () => {
    const f = fixture();
    const { suggestion } = await f.ask('Das Lager ist dringend, bis Freitag, und fang schon mal an.', { cards: ['Lager bauen'], column: ' executing ', due: '2026-12-25', priority: 'urgent' });
    expect(suggestion!.change).toEqual({ cardIds: [f.saved[1]!.id], plan: { columnId: f.column('Executing'), due: '2026-12-25', priority: 'urgent' } });
  });

  it('leaves out what the card already says', async () => {
    const f = fixture(), id = f.saved[1]!.id;
    f.store.updateCard({ id, plannedDueDate: '2026-12-25', priority: 'high' });
    expect((await f.ask('Mach was am Lager.', { cards: ['Lager bauen'], column: 'To Do', due: '2026-12-25', priority: 'low' })).suggestion!.change!.plan).toEqual({ priority: 'low' });
    expect((await f.ask('Mach was am Lager.', { cards: ['Lager bauen'], column: 'To Do', due: '2026-12-25', priority: 'high' })).suggestion).toBeNull();
    expect((await f.ask('Mach was am Lager.', { cards: ['Lager bauen'], due: 'none', priority: 'none' })).suggestion!.change!.plan).toEqual({ due: null, priority: 'none' });
    expect((await f.ask('Mach was an den Münzen.', { cards: ['Münzen'], due: 'none' })).suggestion).toBeNull();
  });

  it.each([['a column that the board does not have', { column: 'Fertig' }, 'changeColumn'], ['a day that does not exist', { due: '2026-02-30' }, 'changeDue'], ['a day in words', { due: 'Freitag' }, 'changeDue']])(
    'asks once more for %s and offers nothing wrong afterwards', async (_case, wrong, named) => {
      const f = fixture();
      const repaired = await f.ask('Schieb das Lager weiter.', { cards: ['Lager bauen'], ...wrong }, { cards: ['Lager bauen'], column: 'Review' });
      expect(repaired.prompts[1]).toContain(named);
      expect(repaired.suggestion!.change!.plan).toEqual({ columnId: f.column('Review') });
      expect((await f.ask('Schieb das Lager weiter.', { cards: ['Lager bauen'], ...wrong }, { cards: ['Lager bauen'], ...wrong })).suggestion).toBeNull();
      expect((await f.ask('Schieb das Lager weiter.', { cards: ['Lager bauen'], priority: 'high', ...wrong }, { cards: ['Lager bauen'], priority: 'high', ...wrong })).suggestion!.change!.plan).toEqual({ priority: 'high' });
    });

  it('finds a column whose long name the agent only sees the beginning of', async () => {
    const f = fixture(), name = 'Wartet auf die Abnahme durch alle Leute in der großen Werkstatt am Hafen';
    const target = f.store.createColumn({ projectId: f.project.id, name });
    const { prompts, suggestion } = await f.ask('Schieb das Lager zur Abnahme.', { cards: ['Lager bauen'], column: name.slice(0, 58) + ' …' });
    expect(prompts).toHaveLength(1);
    expect(suggestion!.change!.plan).toEqual({ columnId: target.id });
  });

  it('never guesses between two columns that look the same to the agent', async () => {
    const f = fixture();
    // The agent only sees the beginning of a long name.
    const long = 'Wartet auf die Abnahme durch alle Leute in der großen Werkstatt am ';
    for (const place of ['Bahnhof', 'Hafen']) f.store.createColumn({ projectId: f.project.id, name: long + place });
    const wrong = { cards: ['Lager bauen'], column: long.slice(0, 58) + ' …', cite: ['Lager bauen'] };
    const { prompts, suggestion } = await f.ask('Schieb das Lager zur Abnahme.', wrong, wrong);
    expect(prompts[0]!.split(wrong.column)).toHaveLength(3);
    expect(prompts).toHaveLength(2);
    expect(suggestion).toBeNull();
  });

  it('keeps the choice between several cards, but only those that would change', async () => {
    const f = fixture();
    f.store.moveCard({ id: f.saved[2]!.id, columnId: f.column('Review') });
    const { suggestion } = await f.ask('Schieb das nach Review.', { cards: ['Münzen', 'Lager bauen', 'Cola-Maschine'], column: 'Review' });
    expect(suggestion).toMatchObject({ title: 'Lager bauen', change: { cardIds: [f.saved[1]!.id, f.saved[0]!.id] } });
  });

  it('asks for one thing at a time and says what is still open', async () => {
    const f = fixture(), both = { ...cola, column: 'Review' };
    const repaired = await f.ask(wish, both, cola);
    expect(repaired.prompts[1]).toContain('new wording first');
    expect(repaired.suggestion!.change).toEqual({ cardIds: [f.saved[0]!.id] });
    const stubborn = await f.ask(wish, both, both);
    expect(stubborn.suggestion).toMatchObject({ body: cola.body, change: { cardIds: [f.saved[0]!.id], later: true } });
    expect(stubborn.suggestion!.change).not.toHaveProperty('plan');
    expect((await f.ask('Nur Info, nach Review.', { cards: ['Münzen'], mark: 'info', column: 'Review' }, { cards: ['Münzen'], mark: 'info', column: 'Review' })).suggestion!.change)
      .toEqual({ cardIds: [f.saved[2]!.id], mark: 'info', later: true });
  });

  it('explains the three fields and what a column with an agent does', async () => {
    const [prompt] = (await fixture().ask(wish, cola)).prompts;
    for (const part of ['changeColumn', 'changeDue', 'changePriority', 'YYYY-MM-DD', 'startsAgent']) expect(prompt).toContain(part);
  });

  it('hands an open draft back with the name of its column', async () => {
    const f = fixture(), turns: ProjectChatInput['turns'] = [{ role: 'user', text: wish }, { role: 'assistant', text: 'Gern.', basis: 'project' }, { role: 'user', text: 'Doch lieber Testing' }];
    const open = (plan: object) => ({ projectId: f.project.id, turns, change: { cardIds: [f.saved[1]!.id], body: '', plan } }) as ProjectChatInput;
    const given = async (plan: object) => JSON.parse(/^Open change: (.*)$/mu.exec((await f.ask(open(plan), cola)).prompts[0]!)![1]!);
    expect(await given({ columnId: f.column('Review'), due: '2026-12-25', priority: 'low' })).toMatchObject({ changeCards: ['C2'], changeColumn: 'Review', changeDue: '2026-12-25', changePriority: 'low' });
    expect(await given({ due: null })).toMatchObject({ changeColumn: '', changeDue: 'none', changePriority: 'keep' });
    expect(await given({ columnId: 'gone', due: 'x'.repeat(9_000), priority: 'sofort' })).toMatchObject({ changeColumn: '', changeDue: '', changePriority: 'keep' });
  });
});
