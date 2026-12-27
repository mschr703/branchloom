import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { markCardReferences } from '../../src/main/card-reference';
import { cardSplitLinks, createCardSplit, previewCardSplit } from '../../src/main/card-split';
import { convertIdeaToCard, listIdeas, previewIdeaCardConversion, previewIdeaSelection, previewIdeaSynthesis, saveIdea, saveIdeaSynthesis } from '../../src/main/ideas';
import { discussProject } from '../../src/main/project-chat';
import { removeFolder } from '../../src/main/remove-folder';
import { StudioStore } from '../../src/main/store';
import { createTeamWorkspace } from '../../src/main/team-workspace';
import type { ProjectChatInput } from '../../src/shared/project-chat';

const part = (title: string, after: number[] = []) => ({ title, card: null, description: title + ' im Kalender.', after, points: [], questions: [], signs: [] });
const parts = [part('Zeiten zeigen'), part('Reservieren', [1])];
const response = { answer: 'Ich trenne die Anzeige von der Reservierung.', basis: 'project', citedSourceIds: [], organizeGoal: '',
  suggestionKind: 'split', suggestionBody: '', suggestionTitle: '', suggestionSteps: [], goalParts: parts };
type Reply = Record<string, unknown>;

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-chat-split-')), store = new StudioStore(join(root, 'studio.sqlite'));
  onTestFinished(() => { store.close(); removeFolder(root); });
  const projectId = store.createProject({ name: 'Synthetic dates', path: root }).id;
  const agentId = store.saveAgent({ name: 'Codex', kind: 'codex', command: process.execPath, args: [], model: null, enabled: true }).id;
  store.saveWorkflowAgentSettings({ agentId, model: null, effort: null });
  const columnId = store.snapshot(projectId).columns.find(column => column.name === 'Planning')!.id;
  const note = (title: string) => saveIdea(store, { projectId, title, body: 'Only in original note', category: 'idea', turns: [] });
  const ideaIds = [note('Terminliste').id, note('Reservierungen').id];
  const selection = previewIdeaSelection(store, { projectId, ideaIds });
  const draft = { projectId, ideaIds, selectionPreviewToken: selection.previewToken, category: 'idea' as const, title: 'Gemeinsamer Kalender',
    body: 'Wir zeigen freie Zeiten. ' + 'Zwischentext '.repeat(130) + 'Alle Reservierungen müssen sichtbar bleiben.' };
  const joined = saveIdeaSynthesis(store, { ...draft, previewToken: previewIdeaSynthesis(store, draft).previewToken });
  const convert = { projectId, columnId, ideaId: joined.id };
  const parent = convertIdeaToCard(store, { ...convert, previewToken: previewIdeaCardConversion(store, convert).previewToken });
  const other = store.createCard({ projectId, columnId, title: 'Neue Farben' });
  const ask = async (text: string, opts: Partial<ProjectChatInput> = {}, ...replies: Reply[]) => {
    const prompts: string[] = [];
    const reply = await discussProject(store, { projectId, turns: [{ role: 'user', text }], ...opts }, async call => {
      const prompt = call.stdin!;
      const board = JSON.parse(/^Board: (.*)$/mu.exec(prompt)?.[1] ?? '{"cards":[]}') as { cards: { id: string; title: string }[] };
      const changeCards = board.cards.filter(card => card.title === parent.title).map(card => card.id);
      const next = replies[Math.min(prompts.length, replies.length - 1)];
      prompts.push(prompt);
      writeFileSync(call.outputPath, JSON.stringify({ ...response, changeCards, ...next }));
    });
    return { ...reply, prompts };
  };
  return { store, projectId, parent, other, ask, columnId, sources: [...ideaIds, joined.id] };
}

it('splits the combined card by short ID, keeps linked notes as sources and creates only after a token-bound preview', async () => {
  const f = fixture();
  const reply = await f.ask('Teile mir die Karte #' + f.parent.id.slice(0, 6) + ' auf.', { focusCardId: f.other.id });
  expect(reply.prompts).toHaveLength(1);
  expect(reply.prompts[0]).toContain('Alle Reservierungen müssen sichtbar bleiben.');
  expect(reply.prompts[0]).not.toContain('Only in original note');
  expect(reply.sources.map(source => source.sourceId).sort()).toEqual([f.parent.id, ...f.sources].sort());
  expect(reply.suggestion?.kind).toBe('split');
  const split = reply.suggestion!.split!;
  expect(split).toMatchObject({ cardId: f.parent.id, items: [{ title: 'Zeiten zeigen', dependsOnIndex: null }, { title: 'Reservieren', dependsOnIndex: 0 }] });
  const input = { cardId: split.cardId, expectedUpdatedAt: split.updatedAt, columnId: f.columnId, items: split.items };
  const preview = previewCardSplit(f.store, input);
  expect(f.store.snapshot(f.projectId).cards).toHaveLength(2);
  expect(() => createCardSplit(f.store, { ...input, token: preview.token, confirm: false })).toThrow('Bestätigung');
  const created = createCardSplit(f.store, { ...input, token: preview.token, confirm: true });
  expect(created.links.children[1]?.dependsOnCardId).toBe(created.cards[0]?.id);
  expect(f.store.card(f.parent.id)).toEqual(f.parent);
  expect(listIdeas(f.store, f.projectId).every(idea => idea.cardId === f.parent.id)).toBe(true);
  expect(f.store.snapshot(f.projectId).sessions).toHaveLength(0);
});

it('resolves the short German follow-up from the explicitly focused card only', async () => {
  const f = fixture();
  const answer = await f.ask('Hey, da ist alles in einer Karte. Teil die bitte auf, pro Ergebnis eine eigene Karte.', { focusCardId: f.parent.id });
  expect(answer.suggestion?.split?.cardId).toBe(f.parent.id);
  expect(answer.prompts[0]).toContain('Return its editable split now');
  expect((await f.ask('Teil die bitte auf.')).suggestion).toBeNull();
});

it('repairs one big card, keeps the focused parent and carries a manual edit through a free-form follow-up', async () => {
  const f = fixture();
  const reply = await f.ask('Teile mir die Karten auf', { focusCardId: f.parent.id }, { suggestionKind: 'task', suggestionTitle: 'Zusammen', suggestionBody: 'Alles in einem' }, {});
  expect(reply.prompts).toHaveLength(2);
  const split = reply.suggestion!.split!;
  split.items[0]!.title = 'Manuell überarbeitet';
  const revised = await f.ask('Kürzer, bitte. Zwei darf sofort starten.', { split }, { goalParts: [part('Manuell überarbeitet'), part('Buchen')] });
  expect(revised.prompts[0]).toContain('Manuell überarbeitet');
  expect(revised.suggestion?.split?.items[1]).toMatchObject({ title: 'Buchen', dependsOnIndex: null });
  expect(cardSplitLinks(f.store, f.parent.id).children).toHaveLength(0);
  f.store.updateCard({ id: f.parent.id, title: 'Geänderte Grundlage' });
  expect(() => previewCardSplit(f.store, { cardId: split.cardId, expectedUpdatedAt: split.updatedAt, columnId: f.columnId, items: split.items })).toThrow('Ausgangskarte');
});

it('never silently changes the parent, invents links, or falls back to ordering unrelated ideas', async () => {
  const f = fixture();
  const text = 'Karte ' + f.parent.id + ' aufteilen';
  for (const bad of [{ changeCards: ['C9999'] }, { goalParts: [parts[0], parts[0]] }, { goalParts: [part('A', [2]), part('B')] },
    { suggestionKind: 'none', organizeGoal: 'Sortieren' }]) {
    const answer = await f.ask(text, {}, bad);
    expect(answer.suggestion).toBeNull();
    expect(answer.organize).toBeUndefined();
  }
  expect((await f.ask('Teile mir die Karte auf')).suggestion).toBeNull();
  const answered = await f.ask('', { turns: [{ role: 'user', text: 'Teile mir die Karte auf.' }, { role: 'assistant', text: 'Welche Karte?' },
    { role: 'user', text: '#' + f.parent.id.slice(0, 8) }] });
  expect(answered.suggestion?.split?.cardId).toBe(f.parent.id);
  expect((await f.ask('Teile die Karten ' + f.parent.id + ' und ' + f.other.id + ' auf')).suggestion).toBeNull();
  markCardReferences(f.store, [f.parent.id]);
  expect((await f.ask(text)).suggestion).toBeNull();
  expect(() => previewCardSplit(f.store, { cardId: f.parent.id, columnId: f.columnId, expectedUpdatedAt: f.parent.updatedAt, items: answered.suggestion!.split!.items })).toThrow('Ausgangskarte');
});

it('turns an unsaved task into an editable multi-card goal with the decisions already given', async () => {
  const f = fixture();
  const taskDraft = { title: 'Termine', body: 'Zeiten und Reservierungen', steps: ['Zeiten anzeigen', 'Buchen'],
    questions: [{ text: 'Welche Tage?', options: ['Alle', 'Werktags'], answer: 'Nur samstags' }] };
  const result = await f.ask('Mach daraus mehrere Karten.', { taskDraft }, { basis: 'general', suggestionKind: 'goal', changeCards: [],
    suggestionTitle: 'Termine', suggestionBody: 'Termin buchen', goalSigns: ['Freie Termine sind sichtbar.', 'Die Buchung wird gespeichert.'],
    goalParts: parts.map((part, index) => ({ ...part, signs: [index + 1] })) });
  expect(result.prompts[0]).toContain('Nur samstags');
  expect(result.suggestion?.goal?.proposal.parts).toHaveLength(2);
  expect(f.store.snapshot(f.projectId).cards).toHaveLength(2);
});

it('rejects a local child-card suggestion in a shared project', async () => {
  const f = fixture();
  createTeamWorkspace(f.store.db, { workspaceName: 'Synthetic team', projectId: f.projectId, ownerName: 'Owner' });
  const result = await f.ask('Teile mir die Karte auf.', { focusCardId: f.parent.id });
  expect(result.suggestion).toBeNull();
  expect(result.prompts[0]).not.toContain('linkedIdeas');
});
