import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { ideaTransfer } from '../../src/main/idea-transfer';
import { divisiblePassages } from '../../src/main/idea-division';
import { planningDescription } from '../../src/main/planning-description';
import { splitIdea } from '../../src/main/idea-split';
import { listIdeas, saveIdea } from '../../src/main/ideas';
import type { PlannerRunner } from '../../src/main/project-planning-model';
import { heldIdeas } from '../../src/main/project-planning-held';
import { ProjectPlanningService } from '../../src/main/project-planning-service';
import { projectPlanningData } from '../../src/main/project-planning-store';
import { StudioStore } from '../../src/main/store';
import type { TeamRemoteClient } from '../../src/main/team-remote-client';
import { teamIdeaList, teamTrelloIdeas } from '../../src/main/team-trello-ideas';
import { createTeamWorkspace } from '../../src/main/team-workspace';
import { acceptTrelloIdeas, previewTrelloIdeas } from '../../src/main/trello-ideas';
import { createWhiteboardNode } from '../../src/main/whiteboard';
import { quotedPassages } from '../../src/shared/card-passage';
import type { PlanningDivision, PlanningEdit, ProjectPlanningState } from '../../src/shared/project-planning';
import { TEAM_ORDER_INVALID } from '../../src/shared/team-run-order';

const edit = (id: string, more: Partial<PlanningEdit> = {}): PlanningEdit => ({ id, priority: 'none', after: [], ...more });
const text = 'Der Automat nimmt nur Münzen. Zeige den Preis vor dem Kauf an. Scheine kommen immer zurück.';
const division: PlanningDivision = { title: 'Preis anzeigen', ruleTitle: 'Automat', task: [1] };

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-division-')), file = join(root, 'studio.sqlite');
  let store = new StudioStore(file);
  onTestFinished(() => { store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });
  const projectId = store.createProject({ name: 'Synthetic harbour', path: root }).id, columns = store.snapshot(projectId).columns;
  const agentId = store.saveAgent({ kind: 'codex', name: 'Planung', enabled: true, command: 'codex', args: [], model: null }).id;
  const add = (title: string, body: string) => saveIdea(store, { projectId, title, body, category: 'backlog', turns: [] }).id;
  /** A real import, so the note ends with the lines about its list. */
  const collect = (title: string, desc: string) => {
    const json = JSON.stringify({ name: 'Synthetic', lists: [{ id: 'c'.repeat(24), name: 'Wirtschaft' }], cards: [{ id: 'a'.repeat(24), idList: 'c'.repeat(24), name: title, desc, closed: false }] });
    return acceptTrelloIdeas(store, { projectId, json, sourceIds: ['a'.repeat(24)], category: 'backlog', fingerprint: previewTrelloIdeas(store, { projectId, json }).fingerprint }).created[0]!.id;
  };
  const read = () => projectPlanningData(store, projectId, { action: 'read', source: 'ideas' });
  const transfer = (edits: PlanningEdit[]) => projectPlanningData(store, projectId, { action: 'apply', source: 'ideas', confirmed: true, reorder: true, place: 'end', digest: read().digest, columnId: columns[0]!.id, edits });
  const ideas = () => new Map(listIdeas(store, projectId).map(idea => [idea.id, idea]));
  return { get store() { return store; }, projectId, columns, agentId, add, collect, read, transfer, ideas, restart: () => { store.close(); store = new StudioStore(file); } };
}
type Fixture = ReturnType<typeof fixture>;

it('takes only the task of a mixed note to the board and keeps the rule and the original as notes', () => {
  const f = fixture(), mixed = f.collect('Automat', text), next = f.add('Kasse bauen', 'Mit Fach für Münzen.');
  const { cardIds } = f.transfer([edit(mixed, { division, priority: 'high', area: 'Handel', columnId: f.columns[1]!.id }), edit(next, { after: [mixed] })]);
  f.restart();
  const { cards } = f.store.snapshot(f.projectId), card = cards.find(item => item.id === cardIds![0])!;
  expect(cards).toHaveLength(2);
  expect(card).toMatchObject({ title: 'Preis anzeigen', description: 'Zeige den Preis vor dem Kauf an.', priority: 'high', planningArea: 'Handel', columnId: f.columns[1]!.id });
  expect(f.store.db.prepare('SELECT child_card_id, prerequisite_card_id FROM card_run_dependencies').all()).toEqual([{ child_card_id: cardIds![1], prerequisite_card_id: card.id }]);
  const source = f.ideas().get(mixed)!, split = source.split as { role: 'source'; taskId: string; ruleId: string };
  expect(source).toMatchObject({ title: 'Automat', cardId: null, split: { role: 'source' } });
  expect(f.ideas().get(split.taskId)).toMatchObject({ title: 'Preis anzeigen', cardId: card.id });
  expect(f.ideas().get(split.ruleId)).toMatchObject({ title: 'Automat', body: 'Der Automat nimmt nur Münzen. Scheine kommen immer zurück.', cardId: null, trelloList: 'Wirtschaft' });
  // Only the rule is still open, and neither the original nor the new card is offered again.
  expect(f.read().cards.map(item => item.id)).toEqual([split.ruleId]);

  // Taking the transfer back opens the task again. Both parts stay divided, so no text is lost or doubled.
  const undo = ideaTransfer(f.store, { projectId: f.projectId, action: 'read' })!;
  expect(undo).toMatchObject({ stay: [], back: [{ ideaId: split.taskId, title: 'Preis anzeigen' }, { ideaId: next }] });
  ideaTransfer(f.store, { projectId: f.projectId, action: 'undo', stamp: undo.stamp, confirmed: true });
  expect(f.store.snapshot(f.projectId).cards).toEqual([]);
  const open = f.read(), kinds = new Map(heldIdeas(f.store, { projectId: f.projectId, source: 'ideas' }, open)?.rows.map(row => [row.id, row]));
  expect(new Map(open.cards.map(item => [item.title, kinds.get(item.id)?.kind]))).toEqual(new Map([['Preis anzeigen', 'task'], ['Automat', 'concept'], ['Kasse bauen', undefined]]));
  expect(kinds.get(split.taskId)).toMatchObject({ priority: 'high', area: 'Handel' });
});

it('refuses a division that leaves a part empty or cannot be saved, and changes nothing', () => {
  const f = fixture(), mixed = f.add('Automat', text), other = f.add('Kasse bauen', 'Ein Satz.'), placed = f.add('Steg', text), divided = f.add('Kai', text), collecting = f.add('Markt', text);
  createWhiteboardNode(f.store, { projectId: f.projectId, title: 'Steg', x: 0, y: 0, planState: 'draft', reference: { kind: 'idea', ideaId: placed } });
  f.store.db.prepare("INSERT INTO idea_match_links(project_id, idea_id, source_kind, source_id, linked_at) VALUES (?, ?, 'idea', ?, ?)").run(f.projectId, collecting, f.add('Waage', 'Am Markt.'), new Date().toISOString());
  const { taskId, ruleId } = splitIdea(f.store, { projectId: f.projectId, ideaId: divided, expectedUpdatedAt: f.ideas().get(divided)!.updatedAt, confirmed: true, task: { title: 'A', body: text }, rule: { title: 'B', body: text } });
  const { digest } = f.read(), notes = f.ideas().size;
  for (const wrong of [{ task: [] }, { task: [0, 1, 2] }, { task: [3] }, { task: [1, 1] }, { task: [-1] }, { task: [0.5] }, { task: '1' as never }, { title: ' ' }, { title: 'x'.repeat(161) }, { ruleTitle: '' }, { ruleTitle: 5 as never }, { more: 1 } as never])
    expect(() => f.transfer([edit(other), edit(mixed, { division: { ...division, ...wrong } })]), JSON.stringify(wrong)).toThrow(TEAM_ORDER_INVALID);
  for (const id of [other, placed, taskId, ruleId, collecting]) expect(() => f.transfer([edit(id, { division })])).toThrow(TEAM_ORDER_INVALID);
  expect(() => f.transfer([edit(mixed, { division, reference: true })])).toThrow(TEAM_ORDER_INVALID);
  const card = f.store.createCard({ projectId: f.projectId, columnId: f.columns[0]!.id, title: 'Automat', description: text });
  expect(() => projectPlanningData(f.store, f.projectId, { action: 'apply', confirmed: true, reorder: false, digest, edits: [edit(card.id, { division })] })).toThrow(TEAM_ORDER_INVALID);
  expect([f.ideas().size, f.store.snapshot(f.projectId).cards.length]).toEqual([notes, 1]);
});

type Item = { n: number; title: string; topic?: string };
type Split = { title: string; quotes: string[] };
/** Everything with a division is mixed. The rest are tasks. */
const planner = (seen: string[], splits: Record<string, Split>, kind = 'mixed'): PlannerRunner => async (_agent, _signal, schema, prompt, parse) => {
  seen.push(prompt, JSON.stringify(schema));
  const { items } = JSON.parse(prompt.split('\n').find(line => line.startsWith('{"goal"'))!) as { items: Item[] };
  const all = items.map(item => item.n), mixed = items.filter(item => splits[item.title]);
  return parse({ groups: [{ name: 'Erste Fassung', items: all, reason: 'Synthetic', priority: 'high', role: 'code', reviewer: 'none' }], links: [], duplicates: [],
    triage: { task: all.filter(n => !mixed.some(item => item.n === n)), concept: [], reference: [], mixed: [], unclear: [], now: [], [kind]: mixed.map(item => item.n) },
    ...(JSON.stringify(schema).includes('"splits"') && { splits: mixed.map(item => ({ item: item.n, ...splits[item.title]! })) }) });
};
type Remote = Pick<TeamRemoteClient, 'projectPlanning' | 'checkProjectPlanning'>;
async function propose(f: Fixture, run: PlannerRunner, includeDescriptions = true, team?: { workspaceId: string; expectedMemberId: string }, remote = {} as Remote) {
  const service = new ProjectPlanningService(f.store, remote, undefined, run);
  onTestFinished(() => service.dispose());
  const scope = { projectId: f.projectId, source: 'ideas' as const, ...(team && { team }) }, before = await service.handle({ ...scope, action: 'read' });
  let plan: ProjectPlanningState = await service.handle({ ...scope, action: 'start', agentId: f.agentId, goal: '', digest: before.digest, confirmed: true, ideaIds: before.cards.map(card => card.id), ...(includeDescriptions && { includeDescriptions }) });
  while (plan.status === 'running') {
    await new Promise(resolve => setTimeout(resolve, 10));
    plan = await service.handle({ ...scope, action: 'status', jobId: plan.jobId! });
  }
  const confirm = (edits: PlanningEdit[], kinds: Record<string, string> = {}) => service.handle({ ...scope, action: 'apply', jobId: plan.jobId!, digest: plan.digest, edits, reorder: true, confirmed: true, columnId: f.columns[0]!.id,
    choices: plan.suggestions.map(({ id, kind, timing, priority }) => ({ id, kind: (kinds[id] ?? kind) as never, timing: timing!, priority: edits.find(row => row.id === id)?.priority ?? priority })) });
  return { plan, confirm, row: (id: string) => plan.suggestions.find(item => item.id === id)! };
}

it('proposes which sentences of a mixed note are the task and leaves the decision to the person', async () => {
  const f = fixture(), seen: string[] = [], mixed = f.collect('Automat', text), plain = f.add('Kasse bauen', 'Mit Fach.');
  const { plan, row, confirm } = await propose(f, planner(seen, { Automat: { title: 'Preis anzeigen', quotes: ['zeige den Preis vor dem Kauf an'] } }));
  expect(plan.status).toBe('ready');
  expect(seen[0]).toContain('splits: ');
  expect(plan.cards.filter(card => 'passages' in card || 'description' in card)).toEqual([]);
  expect(row(mixed)).toMatchObject({ kind: 'mixed', division, passages: ['Der Automat nimmt nur Münzen.', 'Zeige den Preis vor dem Kauf an.', 'Scheine kommen immer zurück.'] });
  expect(row(plain)).not.toHaveProperty('division');
  for (const wrong of [{ division: { ...division, task: [0, 1, 2] } }, { division: { ...division, title: '' } }, {}, { division, reference: true as const }])
    await expect(confirm([edit(mixed, wrong)])).rejects.toThrow(/Invalid p/);
  await expect(confirm([edit(plain, { division })])).rejects.toThrow('Invalid project planning request');
  await expect(confirm([edit(mixed, { division })], { [mixed]: 'concept' })).rejects.toThrow('Invalid planning choice');
  // The person may name the task differently and move a sentence.
  const result = await confirm([edit(mixed, { division: { title: 'Preis und Münzen', ruleTitle: 'Rückgabe', task: [1, 0] } })]);
  expect(result).toMatchObject({ status: 'applied', created: 1 });
  expect(f.store.snapshot(f.projectId).cards).toMatchObject([{ title: 'Preis und Münzen', description: 'Der Automat nimmt nur Münzen. Zeige den Preis vor dem Kauf an.' }]);
  const rule = [...f.ideas().values()].find(idea => idea.title === 'Rückgabe')!;
  expect(rule.body).toBe('Scheine kommen immer zurück.');
  // Nobody has to sort the rule again.
  expect(result.held?.rows.find(held => held.id === rule.id)).toMatchObject({ kind: 'concept' });
});

it('offers no division where the text does not carry one', async () => {
  const f = fixture();
  const titles = { Erfunden: text, Alles: 'Zeige den Preis an. Baue eine Kasse.', Einzeln: 'Zeige den Preis an', Steg: text };
  const ids = Object.fromEntries(Object.entries(titles).map(([title, body]) => [title, f.add(title, body)]));
  createWhiteboardNode(f.store, { projectId: f.projectId, title: 'Steg', x: 0, y: 0, planState: 'draft', reference: { kind: 'idea', ideaId: ids.Steg! } });
  const quotes = { Erfunden: ['Baue einen Turm'], Alles: ['Zeige den Preis an', 'Baue eine Kasse'], Einzeln: ['Zeige den Preis an'], Steg: ['Zeige den Preis vor dem Kauf an'] };
  const splits = Object.fromEntries(Object.entries(quotes).map(([title, list]) => [title, { title: 'Aufgabe', quotes: list }]));
  const { plan, row } = await propose(f, planner([], splits));
  expect(plan.status).toBe('ready');
  for (const [title, id] of Object.entries(ids)) expect(row(id), title).not.toHaveProperty('division');
  // A person can still divide a note with several sentences.
  expect(Object.keys(ids).filter(title => row(ids[title]!).passages)).toEqual(['Erfunden', 'Alles']);
  // An explanation or a clear task needs no division, even if the answer names one.
  const g = fixture(), mixed = g.add('Automat', text), task = await propose(g, planner([], { Automat: { title: 'Preis', quotes: ['Zeige den Preis'] } }, 'concept'));
  expect(task.row(mixed)).not.toHaveProperty('division');
  // Without descriptions the agent has seen no sentence that it could quote.
  const seen: string[] = [], blind = await propose(g, planner(seen, { Automat: { title: 'Preis', quotes: ['Zeige den Preis'] } }), false);
  expect(blind.row(mixed)).not.toHaveProperty('division');
  expect(seen.join()).not.toContain('splits');
});

it('allows a verified split in the middle of a complete long note but never in a shortened copy', async () => {
  const f = fixture(), body = 'Noch ein Satz. '.repeat(700) + text + ' Noch ein Satz.'.repeat(700);
  const id = f.add('Lang', body), seen: string[] = [];
  const excerpt = planningDescription(body);
  expect(excerpt.descriptionTruncated).toBe(true);
  expect(excerpt.description).not.toContain('Zeige den Preis');
  expect(divisiblePassages({ ...f.read().cards[0]!, ...excerpt })).toBeUndefined();
  const { plan, row } = await propose(f, planner(seen, { Lang: { title: 'Preis', quotes: ['Zeige den Preis vor dem Kauf an'] } }));
  expect(plan.status).toBe('ready');
  expect(seen.join()).toContain('Zeige den Preis vor dem Kauf an');
  expect(row(id).division?.task).toEqual([701]);
  expect(row(id).passages?.[701]).toBe('Zeige den Preis vor dem Kauf an.');
  expect(f.ideas().get(id)?.body).toBe(body);
});

it('finds every quoted sentence, also when one quote covers a whole list', () => {
  const rows = ['Offen:', '- Steg bauen', '- Laterne aufhängen', '- Seile spannen', '- Boje setzen', 'Ein Satz.', 'Noch einer.'];
  expect(quotedPassages(rows, ['Noch einer', '- Steg bauen\n- Laterne aufhängen\n- Seile spannen\n- Boje setzen', 'steg bauen', 'gibt es nicht', '- '])).toEqual([1, 2, 3, 4, 6]);
});

it('leaves the lines about the Trello list out, also after somebody edited the note', () => {
  const f = fixture(), mixed = f.collect('Automat', text), { body } = f.ideas().get(mixed)!;
  saveIdea(f.store, { id: mixed, projectId: f.projectId, title: 'Automat', body: 'Er steht am Kai. ' + body, category: 'backlog', turns: [] });
  const [entry] = projectPlanningData(f.store, f.projectId, { action: 'read', source: 'ideas', includeDescriptions: true }).cards;
  expect(entry!.passages!.map(passage => passage.text)).toEqual(['Er steht am Kai.', ...text.split(/(?<=[.]) /)]);
});

it('never divides shared ideas', async () => {
  const f = fixture(), { credential, workspaceId, owner } = createTeamWorkspace(f.store.db, { workspaceName: 'Team', projectId: f.projectId, ownerName: 'Owner' });
  teamTrelloIdeas(f.store, f.projectId, { action: 'collect', confirmed: true, items: [{ title: 'Automat', description: text, listName: 'Wirtschaft', sourceId: 'a'.repeat(24) }] }, credential);
  const { id } = teamIdeaList(f.store, f.projectId, credential).ideas[0]!, { digest } = projectPlanningData(f.store, f.projectId, { action: 'read', source: 'ideas' }, credential);
  const change = { action: 'apply' as const, source: 'ideas' as const, confirmed: true as const, reorder: true, digest, columnId: f.columns[0]!.id, edits: [edit(id, { division })] };
  expect(() => projectPlanningData(f.store, f.projectId, change, credential)).toThrow(TEAM_ORDER_INVALID);
  // The own device asks nobody for a division either, and sends none.
  const seen: string[] = [], agents: Remote = { checkProjectPlanning: async () => {}, projectPlanning: async (_scope, request) => projectPlanningData(f.store, f.projectId, request, credential) };
  const { plan, row, confirm } = await propose(f, planner(seen, { Automat: { title: 'Preis', quotes: ['Zeige den Preis'] } }), true, { workspaceId, expectedMemberId: owner.id }, agents);
  expect([plan.status, row(id).kind, row(id).division, row(id).passages]).toEqual(['ready', 'mixed', undefined, undefined]);
  expect(seen.join()).not.toContain('splits');
  await expect(confirm([edit(id, { division })])).rejects.toThrow('Invalid project planning request');
});

it('shows no Trello address to the manager and still divides the note with its links', async () => {
  const f = fixture(), link = 'https://trello.com/c/AbCd1234/27-preisliste-fuer-die-neue-startseite-ordn';
  const mixed = f.collect('Preisliste', `Preise gelten immer für ein Jahr, siehe ${link}. Zeige die Preise wie auf ${link}. Rabatte stehen extra.`);
  // Made in the same millisecond, the notes would stand in any order, and the manager numbers them by age.
  f.store.db.prepare('UPDATE ideas SET created_at = ? WHERE id = ?').run('2026-01-01T00:00:00.000Z', mixed);
  const twins = ['EfGh5678', 'IjKl9012'].map(name => f.add('Dazu gehört', `Mehr steht auf https://trello.com/c/${name}.`));
  const prompts: string[] = [];
  const run: PlannerRunner = async (_agent, _signal, _schema, prompt, parse) => {
    prompts.push(prompt);
    return parse({ groups: [{ items: [1, 2, 3], name: 'Preise', reason: 'Synthetic', priority: 'none', role: 'code', reviewer: 'none' }], links: [], duplicates: [],
      triage: { task: [2, 3], concept: [], reference: [], mixed: [1], unclear: [], now: [] },
      splits: [{ item: 1, title: 'Preise zeigen', quotes: ['Zeige die Preise wie auf Link zu einer Trello-Karte.'] }] });
  };
  const service = new ProjectPlanningService(f.store, {} as TeamRemoteClient, undefined, run);
  onTestFinished(() => service.dispose());
  const scope = { projectId: f.projectId, source: 'ideas' as const }, before = await service.handle({ ...scope, action: 'read' });
  let plan = await service.handle({ ...scope, action: 'start', agentId: f.agentId, goal: '', digest: before.digest, confirmed: true, includeDescriptions: true, ideaIds: before.cards.map(card => card.id) });
  while (plan.status === 'running') { await new Promise(resolve => setTimeout(resolve, 10)); plan = await service.handle({ ...scope, action: 'status', jobId: plan.jobId! }); }
  expect(prompts.join('\n')).toContain('Zeige die Preise wie auf Link zu einer Trello-Karte.');
  expect(prompts.join('\n')).not.toContain('trello.com');
  const row = (id: string) => plan.suggestions.find(item => item.id === id)!;
  expect(row(mixed)).toMatchObject({ kind: 'mixed', division: { title: 'Preise zeigen', task: [1] } });
  expect(row(mixed).passages![1]).toBe(`Zeige die Preise wie auf ${link}.`);
  // They differ in the card that they link to, so nobody calls them the same.
  expect(twins.map(id => row(id).duplicateOf)).toEqual([null, null]);
  const { cardIds } = f.transfer([edit(mixed, { division: row(mixed).division })]);
  expect(f.store.snapshot(f.projectId).cards.find(card => card.id === cardIds![0])!.description).toBe(`Zeige die Preise wie auf ${link}.`);
  const source = f.ideas().get(mixed)!, { ruleId } = source.split as { ruleId: string };
  expect(source.body).toContain(link);
  expect(f.ideas().get(ruleId)!.body).toBe(`Preise gelten immer für ein Jahr, siehe ${link}. Rabatte stehen extra.`);
});
