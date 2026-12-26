import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';
import { convertIdeaToCard, listIdeas, previewIdeaCardConversion, saveIdea } from '../../src/main/ideas';
import { discussProject } from '../../src/main/project-chat';
import { ideaContext } from '../../src/main/project-idea-context';
import { getProjectChatThread, saveProjectChatThread } from '../../src/main/project-chat-history';
import { StudioStore } from '../../src/main/store';
import { createTeamWorkspace } from '../../src/main/team-workspace';
import type { Idea } from '../../src/shared/ideas';
import type { ProjectChatInput } from '../../src/shared/project-chat';

type Reply = { answer?: string; basis?: string; cite?: string[]; goal?: string; from?: unknown; only?: unknown };
type Row = { id: string; title: string; text?: string; note?: string; list?: string; kind?: string; area?: string; priority?: string };
const order = 'Sortier meine Trello-Ideen ein', goal = 'Verteile die Ideen auf passende Spalten und behalte Erklärungen als Info.';

function fixture(ideas: { title: string; body?: string; list?: string }[] = [
  { title: 'Fahrkarten', body: 'Man kauft sie am Automaten. Der Schaffner prüft sie.', list: 'Ideen' },
  { title: 'Tag und Nacht', body: 'Nachts sind die Laternen an.' }, { title: 'Hunde im Abteil' }]) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-chat-ideas-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  onTestFinished(() => { store.close(); rmSync(root, { force: true, recursive: true }); });
  const project = store.createProject({ name: 'Synthetic night train', path: root });
  const agent = store.saveAgent({ name: 'Codex', kind: 'codex', command: process.execPath, args: [], model: null, enabled: true });
  store.saveWorkflowAgentSettings({ agentId: agent.id, model: null, effort: null });
  const columnId = store.snapshot(project.id).columns[0]!.id;
  const saved = ideas.map(({ title, body = '', list }, index) => {
    const text = list ? `${body}\n\nTrello-Liste: ${list}` : body;
    const idea = saveIdea(store, { projectId: project.id, title, body: text, category: 'idea', turns: [] });
    if (list) store.db.prepare('INSERT INTO trello_idea_imports (project_id, source_id, idea_id, imported_at, source_title, source_body) VALUES (?, ?, ?, ?, ?, ?)')
      .run(project.id, 'trello-' + index, idea.id, idea.createdAt, title, text);
    // Saving within one millisecond leaves the order of the collection open.
    store.db.prepare('UPDATE ideas SET updated_at=? WHERE id=?').run(new Date(Date.UTC(2027, 0, 1) - index * 60_000).toISOString(), idea.id);
    return idea;
  });
  /** `cite` and `only` name titles, which become the short numbers from the supplied collection. */
  async function ask(message: string | ProjectChatInput, ...answers: Reply[]) {
    const prompts: string[] = [];
    let rows: Row[] = [], schema: { required: string[]; properties: Record<string, unknown> } | undefined;
    const input = typeof message === 'string' ? { projectId: project.id, turns: [{ role: 'user' as const, text: message }] } : message;
    const reply = await discussProject(store, { language: 'de', ...input }, async call => {
      const next = answers[prompts.push(call.stdin!) - 1];
      if (!next) throw Error('Unexpected model call');
      schema = JSON.parse(readFileSync(call.args[call.args.indexOf('--output-schema') + 1]!, 'utf8'));
      rows = (JSON.parse(/^Ideas: (.*)$/mu.exec(call.stdin!)?.[1] ?? '{"ideas":[]}') as { ideas: Row[] }).ideas;
      const numbers = (titles: unknown) => Array.isArray(titles) ? titles.map(title => rows.find(row => row.title === title)?.id ?? title) : titles;
      writeFileSync(call.outputPath, JSON.stringify({ answer: next.answer ?? 'Mir fällt auf, dass zwei Ideen zusammengehören.', basis: next.basis ?? 'project',
        citedSourceIds: numbers(next.cite ?? []), organizeGoal: next.goal ?? '', organizeFrom: next.from ?? 'cards', organizeIdeaIds: numbers(next.only ?? []),
        suggestionKind: 'none', suggestionTitle: '', suggestionBody: '', suggestionSteps: [], suggestionBoxes: [], suggestionLines: [],
        changeCards: [], changeOld: '', changeTitle: '', changeMark: 'none' }));
    });
    return { ...reply, prompts, rows, schema: schema! };
  }
  return { store, project, saved, ask, columnId };
}

describe('the collection of ideas in the private project chat', () => {
  it('reaches the manager with short numbers, and a cited idea becomes a source that can be opened', async () => {
    const f = fixture();
    const reply = await f.ask('Was habe ich mir zu den Fahrkarten überlegt?', { answer: 'Laut I1 prüft sie der Schaffner.', cite: ['Fahrkarten'] });
    expect(reply.rows).toEqual([{ id: 'I1', title: 'Fahrkarten', text: 'Man kauft sie am Automaten. Der Schaffner prüft sie.', list: 'Ideen' },
      { id: 'I2', title: 'Tag und Nacht', text: 'Nachts sind die Laternen an.' }, { id: 'I3', title: 'Hunde im Abteil' }]);
    expect(reply.sources).toEqual([expect.objectContaining({ kind: 'idea', sourceId: f.saved[0]!.id, title: 'Fahrkarten', cardId: null })]);
    expect(reply.answer).toBe('Laut „Fahrkarten“ prüft sie der Schaffner.');
    expect(reply.unproven).toBeUndefined();
    expect(reply.supplied!.items.filter(item => item.kind === 'idea').map(item => [item.title, item.column])).toEqual([['Fahrkarten', 'Ideen'], ['Tag und Nacht', null], ['Hunde im Abteil', null]]);
    expect(Object.keys(reply.schema.properties)).toEqual(expect.arrayContaining(['organizeFrom', 'organizeIdeaIds']));
    expect(Object.keys(reply.schema.properties).sort()).toEqual([...reply.schema.required].sort());
  });

  it('leaves out what is already on the board', async () => {
    const f = fixture(), input = { projectId: f.project.id, ideaId: f.saved[1]!.id, columnId: f.columnId };
    const { previewToken } = previewIdeaCardConversion(f.store, input);
    convertIdeaToCard(f.store, { ...input, previewToken });
    const { rows } = await f.ask('Welche Ideen sind noch offen?', { basis: 'missing' });
    expect(rows.map(row => row.title)).toEqual(['Fahrkarten', 'Hunde im Abteil']);
    expect(listIdeas(f.store, f.project.id)).toHaveLength(3);
  });

  it('says that nothing is collected yet', async () => {
    const { prompts } = await fixture([]).ask('Welche Ideen sind noch offen?', { basis: 'missing' });
    expect(prompts[0]).toContain('The collection of ideas is empty.');
    expect(prompts[0]).not.toMatch(/^Ideas: /mu);
  });

  it('counts a statement about the whole collection as supported', async () => {
    const reply = await fixture().ask('Wie viele Ideen habe ich?', { answer: 'Drei Ideen warten.', cite: ['ideas'] });
    expect([reply.answer, reply.unproven, reply.prompts.length]).toEqual(['Drei Ideen warten.', undefined, 1]);
  });

  it('filters a whole idea before using a match from the middle or the opening', async () => {
    const link = 'https://trello.com/c/AbCdEf12/13-beispiel';
    const f = fixture([{ title: 'Kiosk', body: 'Unerwähnt ' + 'Regal. '.repeat(1800) + 'token: synthetic-data' },
      { title: 'Hafen', body: 'Fischmarkt ' + link + ' morgens.' }]);
    const { rows, prompts } = await f.ask('Welche Ideen betreffen Kiosk oder Fischmarkt?', { basis: 'missing' });
    expect(rows[0]).toMatchObject({ note: 'withheld' });
    expect(rows[1]?.text).toContain('morgens');
    expect(prompts[0]).not.toMatch(/Unerwähnt|synthetic-data|trello\.com|AbCdEf12/);
  });

  it('keeps a text with a recognizable secret back and asks anyway', async () => {
    const secret = 'ghp_' + 'a1B2'.repeat(9);
    const { rows, prompts } = await fixture([{ title: 'Zugang', body: 'Token ' + secret }, { title: 'Bahnhof', body: 'Zwei Gleise.' }]).ask('Welche Ideen habe ich?', { basis: 'missing' });
    expect(rows).toEqual([{ id: 'I1', title: 'Zugang', note: 'withheld' }, { id: 'I2', title: 'Bahnhof', text: 'Zwei Gleise.' }]);
    expect(prompts[0]).not.toContain(secret);
  });

  it('gives a large collection only when the person talks about it, and says how much is missing', async () => {
    const f = fixture([...Array.from({ length: 320 }, (_, index) => ({ title: `Notiz ${index}`, body: 'Text '.repeat(200) })), { title: 'Signalhorn', body: 'Der Zug hupt vor jedem Tunnel.' }]);
    const asked = await f.ask('Welche Ideen passen zusammen?', { basis: 'missing' });
    expect(asked.rows).toHaveLength(300);
    expect(asked.rows.reduce((sum, row) => sum + (row.text?.length ?? 0), 0)).toBeLessThanOrEqual(24_000);
    expect(asked.prompts[0]).toContain('"notSupplied":21');
    const other = await f.ask('Wann hupt unser Zug?', { cite: ['Signalhorn'] });
    expect(other.rows.length).toBeLessThanOrEqual(60);
    // The words of the question find the idea behind all the others.
    expect(other.rows.find(row => row.title === 'Signalhorn')?.text).toBe('Der Zug hupt vor jedem Tunnel.');
    // A short follow-up stays with the collection.
    const turns: ProjectChatInput['turns'] = [{ role: 'user', text: 'Welche Ideen passen zusammen?' }, { role: 'assistant', text: 'Notiz 1 und 2.', basis: 'project' }, { role: 'user', text: 'und was noch' }];
    expect((await f.ask({ projectId: f.project.id, turns }, { basis: 'missing' })).rows).toHaveLength(300);
  });

  it('knows what the person already decided, and skips what is planned, merged or divided', () => {
    const idea = (id: string, more: Partial<Idea> = {}): Idea => ({ id, projectId: 'p', title: id, body: '', category: 'idea', turns: [], cardId: null, acceptedPlanNodeId: null, mergedIntoIdeaId: null,
      createdAt: '2027-01-01T00:00:00.000Z', updatedAt: '2027-01-01T00:00:00.000Z', ...more });
    const { rows, total } = ideaContext([idea('Regel', { position: 0, review: { kind: 'concept', area: 'Wirtschaft', priority: 'high' } }), idea('Offen', { position: 1, review: { priority: 'none' } }),
      idea('Karte', { cardId: 'c' }), idea('Plan', { acceptedPlanNodeId: 'n' }), idea('Alt', { mergedIntoIdeaId: 'Regel' }),
      idea('Ganz', { split: { role: 'source' } as Idea['split'] }), idea('Teil', { position: 2, split: { role: 'rule' } as Idea['split'] })], 'Welche Ideen?', [], true);
    expect(rows).toEqual([{ id: 'I1', title: 'Regel', kind: 'concept', area: 'Wirtschaft', priority: 'high' }, { id: 'I2', title: 'Offen' }, { id: 'I3', title: 'Teil' }]);
    expect(total).toBe(3);
  });

  it('stays private to the person: not in a shared project, a run question or small talk', async () => {
    const f = fixture();
    expect((await f.ask('Hallo', { basis: 'talk', answer: 'Hallo!' })).prompts[0]).not.toMatch(/Fahrkarten|Ideas: /u);
    const card = f.store.createCard({ projectId: f.project.id, columnId: f.columnId, title: 'Gleis bauen' });
    const session = f.store.createSession({ cardId: card.id, agentId: f.store.agents()[0]!.id });
    const run = await f.ask({ projectId: f.project.id, run: { cardId: card.id, sessionId: session.id }, turns: [{ role: 'user', text: order }] }, { cite: ['conversation:' + session.id], goal, from: 'ideas' });
    expect(run.prompts[0]).not.toContain('Fahrkarten');
    expect(run.organize).toBeUndefined();
    createTeamWorkspace(f.store.db, { workspaceName: 'Synthetic team', projectId: f.project.id, ownerName: 'Owner' });
    const shared = await f.ask(order, { basis: 'missing', goal, from: 'ideas' });
    expect(shared.prompts[0]).not.toMatch(/Fahrkarten|Ideas: |collection of ideas/u);
    expect(shared.organize).toBeUndefined();
  });
});

describe('an order to sort the ideas in', () => {
  it('leads to the proposal for the ideas, even while the board is empty', async () => {
    const f = fixture(), reply = await f.ask(order, { goal, from: 'ideas', cite: ['Fahrkarten', 'Tag und Nacht'] });
    expect(reply).toMatchObject({ organize: goal, organizeFrom: 'ideas' });
    expect(reply.organizeIds).toBeUndefined();
    expect(f.store.snapshot(f.project.id).cards).toEqual([]);
    expect(listIdeas(f.store, f.project.id).every(idea => !idea.cardId)).toBe(true);
  });

  it('takes the ideas when nothing else could be meant', async () => {
    const f = fixture();
    expect(await f.ask('Sortier das mal ein', { goal, cite: ['ideas'] })).toMatchObject({ organize: goal, organizeFrom: 'ideas' });
    for (const title of ['Gleis bauen', 'Uhr reparieren']) f.store.createCard({ projectId: f.project.id, columnId: f.columnId, title });
    const cards = await f.ask('Sortier die Karten', { goal, cite: ['board'] });
    expect([cards.organize, cards.organizeFrom]).toEqual([goal, undefined]);
  });

  it('names only the ideas that were meant, and those support the answer', async () => {
    const f = fixture(), reply = await f.ask('Bring die Fahrkarten aufs Board', { goal: 'Bring „Fahrkarten“ aufs Board.', from: 'ideas', only: ['Fahrkarten', 'I99', 'Fahrkarten'] });
    expect(reply).toMatchObject({ organizeFrom: 'ideas', organizeIds: [f.saved[0]!.id] });
    expect(reply.sources.map(source => source.title)).toEqual(['Fahrkarten']);
    expect(reply.prompts).toHaveLength(1);
    // All of them is no choice, and an unknown number is none either.
    for (const only of [['Fahrkarten', 'Tag und Nacht', 'Hunde im Abteil'], ['I99'], 'Fahrkarten', [7]])
      expect((await f.ask(order, { goal, from: 'ideas', only, cite: ['ideas'] })).organizeIds).toBeUndefined();
  });

  it('finds no ideas to order where none are left', async () => {
    expect((await fixture([]).ask(order, { basis: 'missing', goal, from: 'ideas' })).organize).toBeUndefined();
  });

  it('survives a restart of the app with its sources', async () => {
    const f = fixture(), { answer, sources, organize, organizeFrom, organizeIds } = await f.ask(order, { goal, from: 'ideas', only: ['Tag und Nacht'] });
    const turns = [{ role: 'user' as const, text: order }, { role: 'assistant' as const, text: answer, sources, organize, organizeFrom, organizeIds }];
    const { id } = saveProjectChatThread(f.store, { projectId: f.project.id, id: null, turns });
    const [, stored] = getProjectChatThread(f.store, { projectId: f.project.id, id }).turns;
    expect(stored).toMatchObject({ organize: goal, organizeFrom: 'ideas', organizeIds: [f.saved[1]!.id], sources: [{ kind: 'idea', sourceId: f.saved[1]!.id, title: 'Tag und Nacht', snippet: '' }] });
    // Without a goal there is nothing to choose from.
    const plain = saveProjectChatThread(f.store, { projectId: f.project.id, id: null, turns: [turns[0]!, { ...turns[1]!, organize: undefined }] });
    expect(Object.keys(plain.turns[1]!)).not.toEqual(expect.arrayContaining(['organizeFrom']));
    for (const wrong of [{ organizeFrom: 'files' }, { organizeIds: 'all' }, { organizeIds: [7] }, { organizeIds: Array.from({ length: 301 }, () => 'x') }])
      expect(() => saveProjectChatThread(f.store, { projectId: f.project.id, id: null, turns: [turns[0]!, { ...turns[1]!, ...wrong } as never] })).toThrow();
  });
});
