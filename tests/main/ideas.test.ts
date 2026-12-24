import { afterEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { StudioStore } from '../../src/main/store';
import { convertIdeaToCard, discussIdea, discussIdeaSelection, installIdeas, listIdeas, previewIdeaCardConversion, previewIdeaSelection, previewIdeaSynthesis, saveIdea, saveIdeaSynthesis, validateIdeaReply } from '../../src/main/ideas';
import { convertReviewedIdeaToCard } from './idea-conversion';
import { acceptWhiteboardNodeDraft, createWhiteboardNode, deleteWhiteboardNode, previewWhiteboardTaskPromotion, promoteWhiteboardNodeToCard } from '../../src/main/whiteboard';
import type { PlannerInvocation } from '../../src/main/workflow-planner';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-ideas-test-'));
  roots.push(root);
  const file = join(root, 'studio.sqlite');
  const store = new StudioStore(file);
  const project = store.createProject({ name: 'Synthetic project', path: root });
  const otherRoot = mkdtempSync(join(tmpdir(), 'branchloom-ideas-other-'));
  roots.push(otherRoot);
  const other = store.createProject({ name: 'Other project', path: otherRoot });
  const columns = store.snapshot(project.id).columns;
  const agent = store.saveAgent({ name: 'Codex', kind: 'codex', command: process.execPath, args: ['--unsafe-untrusted-flag'], model: null, enabled: true });
  store.saveWorkflowAgentSettings({ agentId: agent.id, model: 'test-model', effort: 'medium' });
  return { root, file, store, project, other, columns };
}

const create = (store: StudioStore, projectId: string) => saveIdea(store, {
  projectId, title: 'Review ideas', body: 'Compare code and screenshots.', category: 'idea',
  turns: [{ role: 'user', text: 'Could reviews be clearer?' }, { role: 'assistant', text: 'Yes, show a comparison.' }],
});

describe('ideas room', () => {
  it('keeps old saved ideas when adding synthesis source storage', () => {
    const db = new Database(':memory:');
    try {
      db.exec(`CREATE TABLE ideas (
        id TEXT PRIMARY KEY, project_id TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL,
        category TEXT NOT NULL, turns_json TEXT NOT NULL, card_id TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      INSERT INTO ideas VALUES ('old-idea', 'old-project', 'Saved note', 'Keep this text',
        'idea', '[]', NULL, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');`);
      installIdeas(db);
      installIdeas(db);
      expect(db.prepare('SELECT title, body, synthesis_sources_json, synthesis_review_token, create_token, create_payload_hash, placement_draft_json FROM ideas WHERE id = ?')
        .get('old-idea')).toEqual({ title: 'Saved note', body: 'Keep this text',
          synthesis_sources_json: '[]', synthesis_review_token: null, create_token: null, create_payload_hash: null,
          placement_draft_json: null });
    } finally { db.close(); }
  });

  it('treats only an accepted idea plan note as processed and restores open after source deletion', () => {
    const { file, store, project, other } = fixture();
    const source = create(store, project.id);
    const note = createWhiteboardNode(store, { projectId: project.id, title: source.title, description: source.body,
      x: 0, y: 0, shape: 'note', reference: { kind: 'idea', ideaId: source.id }, planState: 'draft' });
    expect(listIdeas(store, project.id)[0]).toMatchObject({ cardId: null, acceptedPlanNodeId: null });
    expect(listIdeas(store, other.id)).toEqual([]);
    acceptWhiteboardNodeDraft(store, { projectId: project.id, nodeId: note.id, expectedUpdatedAt: note.updatedAt });
    expect(listIdeas(store, project.id)[0]).toMatchObject({ cardId: null, acceptedPlanNodeId: note.id });
    expect(() => saveIdea(store, { projectId: project.id, id: source.id, title: 'Rewritten source',
      body: source.body, category: source.category, turns: source.turns })).toThrow('Quelle unverändert');
    expect(store.snapshot(project.id).cards).toHaveLength(0);
    store.close();
    const reopened = new StudioStore(file);
    expect(listIdeas(reopened, project.id)[0]?.acceptedPlanNodeId).toBe(note.id);
    deleteWhiteboardNode(reopened, { projectId: project.id, id: note.id });
    expect(listIdeas(reopened, project.id)[0]?.acceptedPlanNodeId).toBeNull();
    expect(saveIdea(reopened, { projectId: project.id, id: source.id, title: 'Rewritten source',
      body: source.body, category: source.category, turns: source.turns }).title).toBe('Rewritten source');
    reopened.close();
  });

  it('migrates existing databases, saves edits and conversation locally, and separates projects', () => {
    const { file, store, project, other } = fixture();
    const saved = create(store, project.id);
    const edited = saveIdea(store, { projectId: project.id, id: saved.id, title: 'Better reviews', body: 'Visual and code diff.', category: 'roadmap', turns: saved.turns });
    expect(edited.id).toBe(saved.id);
    expect(edited.updatedAt > saved.updatedAt).toBe(true);
    expect(edited.category).toBe('roadmap');
    expect(listIdeas(store, other.id)).toEqual([]);
    expect(() => saveIdea(store, { projectId: other.id, id: saved.id, title: 'Wrong project', body: '', category: 'idea', turns: [] })).toThrow('not found');
    store.close();
    const reopened = new StudioStore(file);
    expect(listIdeas(reopened, project.id)[0]).toMatchObject({ title: 'Better reviews', body: 'Visual and code diff.', category: 'roadmap', turns: saved.turns });
    reopened.close();
  });

  it('keeps the exact card to intake source relation after restart', () => {
    const { file, store, project, other, columns } = fixture();
    const original = create(store, project.id);
    const preview = previewIdeaCardConversion(store, { projectId: project.id, ideaId: original.id, columnId: columns[0]!.id });
    const card = convertIdeaToCard(store, { projectId: project.id, ideaId: original.id,
      columnId: columns[0]!.id, previewToken: preview.previewToken });
    expect(store.snapshot(project.id).sessions).toHaveLength(0);
    store.close();
    const reopened = new StudioStore(file);
    expect(listIdeas(reopened, project.id).filter((idea) => idea.cardId === card.id))
      .toMatchObject([{ id: original.id, title: original.title, body: original.body }]);
    expect(listIdeas(reopened, other.id).filter((idea) => idea.cardId === card.id)).toEqual([]);
    expect(reopened.card(card.id).projectId).toBe(project.id);
    reopened.close();
  });

  it('reviews synthesis origins before card acceptance and rejects a stale origin status', () => {
    const { store, project, columns } = fixture();
    const first = create(store, project.id);
    const second = saveIdea(store, { projectId: project.id, title: 'Second thought', body: 'Original wording', category: 'idea', turns: [] });
    store.db.prepare('INSERT INTO trello_idea_imports (project_id, source_id, idea_id, imported_at) VALUES (?, ?, ?, ?)')
      .run(project.id, 'changed-source', first.id, '2026-01-01T00:00:00.000Z');
    const selection = previewIdeaSelection(store, { projectId: project.id, ideaIds: [first.id, second.id] });
    const request = { projectId: project.id, ideaIds: [first.id, second.id], selectionPreviewToken: selection.previewToken,
      title: 'Reviewed synthesis', body: 'One proposed task', category: 'idea' as const };
    const synthesisReview = previewIdeaSynthesis(store, request);
    const synthesis = saveIdeaSynthesis(store, { ...request, previewToken: synthesisReview.previewToken });
    const conversion = { projectId: project.id, ideaId: synthesis.id, columnId: columns[0]!.id };
    const initial = previewIdeaCardConversion(store, conversion);
    expect(initial.synthesisSources).toEqual([
      { id: first.id, title: first.title, reviewedUpdatedAt: first.updatedAt, currentUpdatedAt: first.updatedAt, currentDisposition: 'open' },
      { id: second.id, title: second.title, reviewedUpdatedAt: second.updatedAt, currentUpdatedAt: second.updatedAt, currentDisposition: 'open' },
    ]);
    expect(store.snapshot(project.id).cards).toHaveLength(0);
    const revised = saveIdea(store, { projectId: project.id, id: first.id, title: 'Revised thought',
      body: first.body, category: first.category, turns: first.turns });
    expect(() => convertIdeaToCard(store, { ...conversion, previewToken: initial.previewToken })).toThrow('changed since preview');
    const current = previewIdeaCardConversion(store, conversion);
    expect(current.synthesisSources?.[0]?.currentUpdatedAt).toBe(revised.updatedAt);
    store.db.prepare('DELETE FROM ideas WHERE id = ? AND project_id = ?').run(second.id, project.id);
    expect(() => convertIdeaToCard(store, { ...conversion, previewToken: current.previewToken })).toThrow('changed since preview');
    const missing = previewIdeaCardConversion(store, conversion);
    expect(missing.synthesisSources?.[1]?.currentUpdatedAt).toBeNull();
    expect(missing.synthesisSources?.[1]?.currentDisposition).toBe('missing');
    const card = convertIdeaToCard(store, { ...conversion, previewToken: missing.previewToken });
    expect(listIdeas(store, project.id).find((item) => item.id === synthesis.id)?.cardId).toBe(card.id);
    expect(listIdeas(store, project.id).find((item) => item.id === first.id)).toMatchObject({ cardId: null, title: revised.title });
    expect(store.db.prepare('SELECT card_id FROM trello_imports WHERE project_id = ? AND source_id = ?')
      .get(project.id, 'changed-source')).toBeUndefined();
    expect(store.snapshot(project.id).sessions).toHaveLength(0);
    store.close();
  });

  it('moves unchanged synthesis sources to one canonical card without rewriting their text or revision', () => {
    const { file, store, project, columns } = fixture();
    const first = create(store, project.id);
    const second = saveIdea(store, { projectId: project.id, title: 'Second source', body: 'Keep this wording', category: 'idea', turns: [] });
    const selection = previewIdeaSelection(store, { projectId: project.id, ideaIds: [first.id, second.id] });
    const base = { projectId: project.id, ideaIds: [first.id, second.id], selectionPreviewToken: selection.previewToken,
      body: 'One reviewed task', category: 'idea' as const };
    const makeSynthesis = (title: string) => {
      const request = { ...base, title };
      const review = previewIdeaSynthesis(store, request);
      return saveIdeaSynthesis(store, { ...request, previewToken: review.previewToken });
    };
    const synthesis = makeSynthesis('Joint task');
    const alternative = makeSynthesis('Alternative joint task');
    const request = { projectId: project.id, ideaId: synthesis.id, columnId: columns[0]!.id };
    const before = previewIdeaCardConversion(store, request);
    const staleAlternative = previewIdeaCardConversion(store, { ...request, ideaId: alternative.id });
    expect(before.synthesisSources?.map((source) => source.currentDisposition)).toEqual(['open', 'open']);
    expect(listIdeas(store, project.id).filter((item) => item.cardId)).toEqual([]);
    const card = convertIdeaToCard(store, { ...request, previewToken: before.previewToken });
    const linked = listIdeas(store, project.id).filter((item) => item.cardId === card.id);
    expect(linked.map((item) => item.id).sort()).toEqual([first.id, second.id, synthesis.id].sort());
    expect(linked.find((item) => item.id === first.id)).toMatchObject({ title: first.title, body: first.body,
      turns: first.turns, updatedAt: first.updatedAt });
    expect(linked.find((item) => item.id === second.id)).toMatchObject({ title: second.title, body: second.body,
      turns: second.turns, updatedAt: second.updatedAt });
    expect(() => convertIdeaToCard(store, { ...request, ideaId: alternative.id,
      previewToken: staleAlternative.previewToken })).toThrow('changed since preview');
    expect(() => saveIdea(store, { projectId: project.id, id: first.id, title: 'Overwrite source',
      body: first.body, category: first.category, turns: first.turns })).toThrow('Quelle unverändert');
    const secondRequest = { ...request, ideaId: alternative.id };
    const secondPreview = previewIdeaCardConversion(store, secondRequest);
    expect(secondPreview.synthesisSources?.map((source) => source.currentDisposition)).toEqual(['processed', 'processed']);
    const secondCard = convertIdeaToCard(store, { ...secondRequest, previewToken: secondPreview.previewToken });
    expect(secondCard.id).not.toBe(card.id);
    expect(listIdeas(store, project.id).filter((item) => item.cardId === card.id).map((item) => item.id).sort())
      .toEqual([first.id, second.id, synthesis.id].sort());
    expect(store.snapshot(project.id).sessions).toHaveLength(0);
    store.close();
    const reopened = new StudioStore(file);
    expect(listIdeas(reopened, project.id).filter((item) => item.cardId === card.id).map((item) => item.id).sort())
      .toEqual([first.id, second.id, synthesis.id].sort());
    reopened.close();
  });

  it('keeps Trello provenance for only the original sources actually linked to the synthesis card', () => {
    const { store, project, other, columns } = fixture();
    const first = create(store, project.id);
    const second = saveIdea(store, { projectId: project.id, title: 'Second source', body: 'Keep this wording', category: 'idea', turns: [] });
    const processed = saveIdea(store, { projectId: project.id, title: 'Already processed', body: 'Earlier task', category: 'idea', turns: [] });
    const sources = [first, second, processed];
    const importedAt = '2026-01-01T00:00:00.000Z';
    for (const [index, source] of sources.entries())
      store.db.prepare('INSERT INTO trello_idea_imports (project_id, source_id, idea_id, imported_at) VALUES (?, ?, ?, ?)')
        .run(project.id, `trello-${index}`, source.id, importedAt);
    const selection = previewIdeaSelection(store, { projectId: project.id, ideaIds: sources.map((source) => source.id) });
    const request = { projectId: project.id, ideaIds: sources.map((source) => source.id), selectionPreviewToken: selection.previewToken,
      title: 'Joint task', body: 'One reviewed task', category: 'idea' as const };
    const review = previewIdeaSynthesis(store, request);
    const synthesis = saveIdeaSynthesis(store, { ...request, previewToken: review.previewToken });
    const prior = convertReviewedIdeaToCard(store, { projectId: project.id, ideaId: processed.id, columnId: columns[0]!.id });
    const foreign = store.createCard({ projectId: other.id, columnId: store.snapshot(other.id).columns[0]!.id, title: 'Other project task' });
    store.db.prepare('INSERT INTO trello_imports (project_id, source_id, card_id, imported_at) VALUES (?, ?, ?, ?)')
      .run(other.id, 'trello-0', foreign.id, importedAt);
    const conversion = { projectId: project.id, ideaId: synthesis.id, columnId: columns[0]!.id };
    const preview = previewIdeaCardConversion(store, conversion);
    expect(preview.synthesisSources?.map((source) => source.currentDisposition)).toEqual(['open', 'open', 'processed']);
    const card = convertIdeaToCard(store, { ...conversion, previewToken: preview.previewToken });
    const mappings = store.db.prepare('SELECT source_id, card_id FROM trello_imports WHERE project_id = ? ORDER BY source_id')
      .all(project.id) as Array<{ source_id: string; card_id: string }>;
    expect(mappings).toEqual([{ source_id: 'trello-0', card_id: card.id }, { source_id: 'trello-1', card_id: card.id },
      { source_id: 'trello-2', card_id: prior.id }]);
    expect(store.db.prepare('SELECT card_id FROM trello_imports WHERE project_id = ? AND source_id = ?')
      .get(other.id, 'trello-0')).toEqual({ card_id: foreign.id });
    expect(listIdeas(store, project.id).find((item) => item.id === processed.id)?.cardId).toBe(prior.id);
    store.close();
  });

  it('rolls back synthesis acceptance if an imported source already belongs to a different Trello card', () => {
    const { store, project, columns } = fixture();
    const first = create(store, project.id);
    const second = saveIdea(store, { projectId: project.id, title: 'Second source', body: 'Keep this wording', category: 'idea', turns: [] });
    store.db.prepare('INSERT INTO trello_idea_imports (project_id, source_id, idea_id, imported_at) VALUES (?, ?, ?, ?)')
      .run(project.id, 'conflicting-source', first.id, '2026-01-01T00:00:00.000Z');
    const selection = previewIdeaSelection(store, { projectId: project.id, ideaIds: [first.id, second.id] });
    const request = { projectId: project.id, ideaIds: [first.id, second.id], selectionPreviewToken: selection.previewToken,
      title: 'Joint task', body: 'One reviewed task', category: 'idea' as const };
    const review = previewIdeaSynthesis(store, request);
    const synthesis = saveIdeaSynthesis(store, { ...request, previewToken: review.previewToken });
    const prior = store.createCard({ projectId: project.id, columnId: columns[0]!.id, title: 'Existing Trello card' });
    store.db.prepare('INSERT INTO trello_imports (project_id, source_id, card_id, imported_at) VALUES (?, ?, ?, ?)')
      .run(project.id, 'conflicting-source', prior.id, '2026-01-01T00:00:00.000Z');
    const conversion = { projectId: project.id, ideaId: synthesis.id, columnId: columns[0]!.id };
    const preview = previewIdeaCardConversion(store, conversion);
    expect(() => convertIdeaToCard(store, { ...conversion, previewToken: preview.previewToken })).toThrow('another card');
    expect(store.snapshot(project.id).cards.map((card) => card.id)).toEqual([prior.id]);
    expect(listIdeas(store, project.id).filter((item) => item.cardId)).toEqual([]);
    expect(store.db.prepare('SELECT card_id FROM trello_imports WHERE project_id = ? AND source_id = ?')
      .get(project.id, 'conflicting-source')).toEqual({ card_id: prior.id });
    store.close();
  });

  it('keeps a linked source note intact until its idea link is removed', () => {
    const { store, project } = fixture();
    const primary = create(store, project.id);
    const source = saveIdea(store, { projectId: project.id, title: 'Linked thought', body: 'Original wording', category: 'idea', turns: [] });
    store.db.prepare('INSERT INTO idea_match_links VALUES (?, ?, ?, ?, ?)')
      .run(project.id, primary.id, 'idea', source.id, '2026-12-10T00:00:00.000Z');
    expect(listIdeas(store, project.id).find((item) => item.id === source.id)?.mergedIntoIdeaId).toBe(primary.id);
    expect(() => saveIdea(store, { projectId: project.id, id: source.id, title: 'Rewritten source',
      body: source.body, category: source.category, turns: source.turns })).toThrow('Quelle unverändert');
    expect(listIdeas(store, project.id).find((item) => item.id === source.id)?.title).toBe(source.title);
    store.db.prepare('DELETE FROM idea_match_links WHERE project_id = ? AND source_kind = ? AND source_id = ?')
      .run(project.id, 'idea', source.id);
    expect(saveIdea(store, { projectId: project.id, id: source.id, title: 'Rewritten source',
      body: source.body, category: source.category, turns: source.turns }).title).toBe('Rewritten source');
    store.close();
  });

  it('creates one idea for a retried token and rejects another project or payload', () => {
    const { file, store, project, other } = fixture();
    const request = { projectId: project.id, title: 'Review navigation', body: 'Check the first screen.',
      category: 'idea' as const, turns: [{ role: 'user' as const, text: 'What is unclear?' }],
      createToken: randomUUID() };
    const first = saveIdea(store, request);
    expect(saveIdea(store, request).id).toBe(first.id);
    expect(listIdeas(store, project.id)).toHaveLength(1);
    expect(() => saveIdea(store, { ...request, title: 'Different idea' })).toThrow('another request');
    expect(() => saveIdea(store, { ...request, turns: [{ role: 'user', text: 'Different turn' }] })).toThrow('another request');
    expect(() => saveIdea(store, { ...request, projectId: other.id })).toThrow('another request');
    expect(() => saveIdea(store, { ...request, id: first.id })).toThrow('Invalid idea create token');
    expect(listIdeas(store, other.id)).toEqual([]);
    store.close();
    const reopened = new StudioStore(file);
    try {
      expect(saveIdea(reopened, request).id).toBe(first.id);
      expect(listIdeas(reopened, project.id)).toHaveLength(1);
      expect(saveIdea(reopened, { projectId: project.id, id: first.id, title: 'Edited later',
        body: request.body, category: 'backlog', turns: request.turns }).id).toBe(first.id);
    } finally { reopened.close(); }
  });

  it('requires explicit conversion, creates one card, and rejects a foreign destination', () => {
    const { store, project, other, columns } = fixture();
    const saved = create(store, project.id);
    expect(store.snapshot(project.id).cards).toHaveLength(0);
    const foreignColumn = store.snapshot(other.id).columns[0]!;
    expect(() => convertReviewedIdeaToCard(store, { projectId: project.id, ideaId: saved.id, columnId: foreignColumn.id })).toThrow('another project');
    const card = convertReviewedIdeaToCard(store, { projectId: project.id, ideaId: saved.id, columnId: columns[0]!.id });
    expect(card).toMatchObject({ title: saved.title, description: saved.body, columnId: columns[0]!.id });
    expect(() => saveIdea(store, { projectId: project.id, id: saved.id, title: 'Rewritten source',
      body: saved.body, category: saved.category, turns: saved.turns })).toThrow('Quelle unverändert');
    expect(convertReviewedIdeaToCard(store, { projectId: project.id, ideaId: saved.id, columnId: columns[1]!.id }).id).toBe(card.id);
    expect(store.snapshot(project.id).cards).toHaveLength(1);
    expect(listIdeas(store, project.id)[0]?.cardId).toBe(card.id);
    expect(() => convertReviewedIdeaToCard(store, { projectId: other.id, ideaId: saved.id, columnId: foreignColumn.id })).toThrow('not found');
    store.close();
  });

  it('reviews a relative board position, rejects a changed order, and inserts one persistent canonical card only on confirmation', () => {
    const { file, store, project, other, columns } = fixture();
    const columnId = columns[0]!.id;
    const first = store.createCard({ projectId: project.id, columnId, title: 'First task' });
    const second = store.createCard({ projectId: project.id, columnId, title: 'Second task' });
    store.createCard({ projectId: other.id, columnId: store.snapshot(other.id).columns[0]!.id, title: 'Foreign task' });
    const saved = create(store, project.id);
    const request = { projectId: project.id, ideaId: saved.id, columnId, afterCardId: first.id };
    const review = previewIdeaCardConversion(store, request);
    expect(review).toMatchObject({ mode: 'create', afterCardId: first.id, placementLabel: 'Nach „First task“' });
    expect(store.snapshot(project.id).cards.map((item) => item.id)).toEqual([first.id, second.id]);
    store.reorderCard({ id: second.id, direction: 'up' });
    expect(() => convertIdeaToCard(store, { ...request, previewToken: review.previewToken })).toThrow('changed since preview');
    expect(store.snapshot(project.id).cards).toHaveLength(2);
    expect(() => previewIdeaCardConversion(store, { ...request, afterCardId: store.snapshot(other.id).cards[0]!.id }))
      .toThrow('Vorgängerkarte');
    const current = previewIdeaCardConversion(store, request);
    const created = convertIdeaToCard(store, { ...request, previewToken: current.previewToken });
    expect(store.snapshot(project.id).cards.map((item) => item.id)).toEqual([second.id, first.id, created.id]);
    expect(store.snapshot(project.id).sessions).toHaveLength(0);
    expect(listIdeas(store, project.id)[0]?.cardId).toBe(created.id);
    store.close();
    const reopened = new StudioStore(file);
    expect(reopened.snapshot(project.id).cards.map((item) => item.id)).toEqual([second.id, first.id, created.id]);
    reopened.close();
  });

  it('previews the existing Whiteboard card with its actual ID and column, then rejects an obsolete review', () => {
    const { store, project, other, columns } = fixture();
    const saved = create(store, project.id);
    const requestedColumnId = columns[0]!.id;
    const actualColumnId = columns[1]!.id;
    const initial = previewIdeaCardConversion(store, { projectId: project.id, ideaId: saved.id, columnId: requestedColumnId });
    expect(initial).toMatchObject({ mode: 'create', cardId: null, columnId: requestedColumnId, title: saved.title });
    expect(store.snapshot(project.id).cards).toHaveLength(0);

    const note = createWhiteboardNode(store, { projectId: project.id, title: saved.title, description: saved.body,
      x: 0, y: 0, shape: 'note', reference: { kind: 'idea', ideaId: saved.id }, planState: 'draft' });
    const accepted = acceptWhiteboardNodeDraft(store, { projectId: project.id, nodeId: note.id, expectedUpdatedAt: note.updatedAt });
    const whiteboardPreview = previewWhiteboardTaskPromotion(store, { projectId: project.id, nodeId: note.id, columnId: actualColumnId });
    const card = promoteWhiteboardNodeToCard(store, { projectId: project.id, nodeId: note.id, columnId: actualColumnId,
      expectedUpdatedAt: accepted.updatedAt, previewToken: whiteboardPreview.previewToken });
    expect(() => convertIdeaToCard(store, { projectId: project.id, ideaId: saved.id, columnId: requestedColumnId,
      previewToken: initial.previewToken })).toThrow('changed since preview');

    const linked = previewIdeaCardConversion(store, { projectId: project.id, ideaId: saved.id, columnId: requestedColumnId });
    expect(linked).toMatchObject({ mode: 'link', cardId: card.id, columnId: actualColumnId,
      columnName: columns[1]!.name, title: card.title, description: card.description });
    expect(() => previewIdeaCardConversion(store, { projectId: project.id, ideaId: saved.id,
      columnId: store.snapshot(other.id).columns[0]!.id })).toThrow('another project');
    expect(convertIdeaToCard(store, { projectId: project.id, ideaId: saved.id, columnId: requestedColumnId,
      previewToken: linked.previewToken }).id).toBe(card.id);
    expect(store.snapshot(project.id).cards).toHaveLength(1);
    const agent = store.snapshot(project.id).agents[0]!;
    for (const column of columns) store.updateColumn({ id: column.id, agentId: agent.id, autoStart: true });
    const withoutManualColumn = previewIdeaCardConversion(store, { projectId: project.id, ideaId: saved.id, columnId: '' });
    expect(withoutManualColumn).toMatchObject({ mode: 'link', cardId: card.id, columnId: actualColumnId });
    expect(convertIdeaToCard(store, { projectId: project.id, ideaId: saved.id, columnId: '',
      previewToken: withoutManualColumn.previewToken }).id).toBe(card.id);
    store.close();
  });

  it('uses the accepted Whiteboard note as the review source before creating a card', () => {
    const { store, project, columns } = fixture();
    const source = create(store, project.id);
    const columnId = columns[0]!.id;
    const oldPreview = previewIdeaCardConversion(store, { projectId: project.id, ideaId: source.id, columnId });
    const note = createWhiteboardNode(store, { projectId: project.id, title: 'Accepted plan title',
      description: 'Accepted plan details', x: 0, y: 0, shape: 'note',
      reference: { kind: 'idea', ideaId: source.id }, planState: 'draft' });
    const accepted = acceptWhiteboardNodeDraft(store, { projectId: project.id, nodeId: note.id,
      expectedUpdatedAt: note.updatedAt });
    expect(() => previewIdeaCardConversion(store, { projectId: project.id, ideaId: source.id, columnId }))
      .toThrow('akzeptierte Planstelle');
    expect(() => convertIdeaToCard(store, { projectId: project.id, ideaId: source.id, columnId,
      previewToken: oldPreview.previewToken })).toThrow('akzeptierte Planstelle');
    expect(store.snapshot(project.id).cards).toHaveLength(0);
    const planPreview = previewWhiteboardTaskPromotion(store, { projectId: project.id, nodeId: accepted.id, columnId });
    expect(planPreview).toMatchObject({ title: 'Accepted plan title', description: 'Accepted plan details',
      sourceIdeaId: source.id, mode: 'create' });
    const card = promoteWhiteboardNodeToCard(store, { projectId: project.id, nodeId: accepted.id, columnId,
      expectedUpdatedAt: accepted.updatedAt, previewToken: planPreview.previewToken });
    expect(card).toMatchObject({ title: 'Accepted plan title', description: 'Accepted plan details' });
    expect(listIdeas(store, project.id)[0]?.cardId).toBe(card.id);
    store.close();
  });

  it('rejects a stale idea, card, column or queue review before changing a card', () => {
    const { store, project, columns } = fixture();
    const saved = create(store, project.id);
    const input = { projectId: project.id, ideaId: saved.id, columnId: columns[0]!.id };
    const beforeEdit = previewIdeaCardConversion(store, input);
    expect(() => previewIdeaCardConversion(store, { ...input, columnId: '' })).toThrow('without automatic agent start');
    saveIdea(store, { projectId: project.id, id: saved.id, title: 'Edited title', body: saved.body,
      category: saved.category, turns: saved.turns });
    expect(() => convertIdeaToCard(store, { ...input, previewToken: beforeEdit.previewToken })).toThrow('changed since preview');
    expect(store.snapshot(project.id).cards).toHaveLength(0);

    const beforeQueue = previewIdeaCardConversion(store, input);
    store.saveProjectQueue({ projectId: project.id, state: 'running', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null });
    expect(() => convertIdeaToCard(store, { ...input, previewToken: beforeQueue.previewToken })).toThrow('Warteschlange');
    store.saveProjectQueue({ projectId: project.id, state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null });
    const beforeColumn = previewIdeaCardConversion(store, input);
    const agent = store.snapshot(project.id).agents[0]!;
    store.updateColumn({ id: input.columnId, agentId: agent.id, autoStart: true });
    expect(() => convertIdeaToCard(store, { ...input, previewToken: beforeColumn.previewToken })).toThrow('without automatic agent start');
    store.updateColumn({ id: input.columnId, autoStart: false });
    expect(() => convertIdeaToCard(store, { ...input, previewToken: '' })).toThrow('current preview');

    const created = convertReviewedIdeaToCard(store, input);
    const beforeMove = previewIdeaCardConversion(store, input);
    store.moveCard({ id: created.id, columnId: columns[1]!.id });
    expect(() => convertIdeaToCard(store, { ...input, previewToken: beforeMove.previewToken })).toThrow('changed since preview');
    const moved = previewIdeaCardConversion(store, input);
    expect(moved).toMatchObject({ mode: 'link', cardId: created.id, columnId: columns[1]!.id });
    expect(convertIdeaToCard(store, { ...input, previewToken: moved.previewToken }).id).toBe(created.id);
    expect(store.snapshot(project.id).cards).toHaveLength(1);
    store.close();
  });

  it('does not place a new card into a running To-do queue', () => {
    const { store, project, columns } = fixture();
    const saved = create(store, project.id);
    store.saveProjectQueue({ projectId: project.id, state: 'running', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null });
    expect(() => convertReviewedIdeaToCard(store, { projectId: project.id, ideaId: saved.id, columnId: columns[0]!.id })).toThrow('Warteschlange');
    expect(store.snapshot(project.id).cards).toHaveLength(0);
    const card = convertReviewedIdeaToCard(store, { projectId: project.id, ideaId: saved.id, columnId: columns[1]!.id });
    expect(card.columnId).toBe(columns[1]!.id);
    expect(store.snapshot(project.id).sessions).toHaveLength(0);
    store.close();
  });

  it('does not convert an idea into a column configured for automatic agent start', () => {
    const { store, project, columns } = fixture();
    const saved = create(store, project.id);
    const agent = store.snapshot(project.id).agents[0]!;
    store.updateColumn({ id: columns[1]!.id, agentId: agent.id, autoStart: true });
    expect(() => convertReviewedIdeaToCard(store, { projectId: project.id, ideaId: saved.id, columnId: columns[1]!.id }))
      .toThrow('without automatic agent start');
    expect(store.snapshot(project.id).cards).toHaveLength(0);
    expect(store.snapshot(project.id).sessions).toHaveLength(0);
    store.close();
  });

  it('runs a bounded read-only Codex discussion only when called, without saving or creating a card', async () => {
    const { root, store, project, other, columns } = fixture();
    writeFileSync(join(root, '.env'), 'PRIVATE_MARKER_DO_NOT_SEND');
    writeFileSync(join(root, 'README.md'), 'Public synthetic context: MAPLE-86');
    const first = store.createCard({ projectId: project.id, columnId: columns[0]!.id, title: 'Review landing' });
    const second = store.createCard({ projectId: project.id, columnId: columns[0]!.id, title: 'Check navigation' });
    const foreign = store.createCard({ projectId: other.id, columnId: store.snapshot(other.id).columns[0]!.id, title: 'Foreign private task' });
    let invocation!: PlannerInvocation;
    const answer = await discussIdea(store, {
      projectId: project.id, title: 'Review idea', body: 'Compare changes.', category: 'backlog',
      turns: [{ role: 'user', text: 'Could we see screenshots?' }],
    }, async (call) => {
      invocation = call;
      writeFileSync(call.outputPath, JSON.stringify({ reply: 'Yes. Which screen?', suggestedTitle: 'Visual review', suggestedBody: 'Compare desktop screenshots.', suggestedCategory: 'idea' }));
    });
    expect(answer.suggestedTitle).toBe('Visual review');
    expect(invocation.cwd).not.toBe(root);
    expect(invocation.args).toContain('read-only');
    expect(invocation.args).toContain('--ignore-user-config');
    expect(invocation.args).toContain('--ephemeral');
    expect(invocation.args).toContain('test-model');
    expect(invocation.args).not.toContain('--unsafe-untrusted-flag');
    expect(invocation.args.at(-1)).toBe('-');
    expect(invocation.stdin).toContain('MAPLE-86');
    expect(invocation.stdin).toContain('Compare changes.');
    expect(invocation.stdin).toContain(first.id);
    expect(invocation.stdin).toContain(second.id);
    expect(invocation.stdin.indexOf(first.id)).toBeLessThan(invocation.stdin.indexOf(second.id));
    expect(invocation.stdin).not.toContain(foreign.id);
    expect(invocation.stdin).not.toContain('Foreign private task');
    expect(invocation.stdin).not.toContain('PRIVATE_MARKER_DO_NOT_SEND');
    expect(listIdeas(store, project.id)).toHaveLength(0);
    expect(store.snapshot(project.id).cards).toHaveLength(2);
    store.close();
  });

  it('returns a structured placement only for a current active card in a manual column', async () => {
    const { store, project, other, columns } = fixture();
    const first = store.createCard({ projectId: project.id, columnId: columns[0]!.id, title: 'First task' });
    const second = store.createCard({ projectId: project.id, columnId: columns[0]!.id, title: 'Second task' });
    const foreign = store.createCard({ projectId: other.id, columnId: store.snapshot(other.id).columns[0]!.id, title: 'Other task' });
    const input = { projectId: project.id, title: '', body: '', category: 'idea' as const,
      turns: [{ role: 'user' as const, text: 'Where should the new idea go?' }] };
    let promptText = '';
    const answerFor = (columnId: string, afterCardId: string, mutate?: () => void) => discussIdea(store, input, async (call) => {
      promptText = call.stdin;
      mutate?.();
      writeFileSync(call.outputPath, JSON.stringify({ reply: 'Review this position.', suggestedTitle: 'New idea',
        suggestedBody: '', suggestedCategory: 'idea', suggestedPlacement: { columnId, afterCardId } }));
    });
    expect((await answerFor(columns[0]!.id, first.id)).suggestedPlacement)
      .toEqual({ columnId: columns[0]!.id, afterCardId: first.id, reviewedOrder: [first.id, second.id],
        reviewedAnchorUpdatedAt: first.updatedAt, reviewedBoard: [first, second].map((card) => ({
          id: card.id, title: card.title, updatedAt: card.updatedAt, columnId: card.columnId,
          columnName: columns[0]!.name, position: card.position })) });
    expect(promptText).not.toContain(first.updatedAt);
    expect((await answerFor(columns[0]!.id, foreign.id)).suggestedPlacement).toBeNull();
    expect((await answerFor(columns[0]!.id, first.id, () => store.reorderCard({ id: second.id, direction: 'up' }))).suggestedPlacement)
      .toBeNull();
    expect(store.snapshot(project.id).cards).toHaveLength(2);
    expect(store.snapshot(project.id).sessions).toHaveLength(0);
    store.close();
  });

  it('stores a reviewed placement as an inert idea draft across restart and clears it after an idea edit', () => {
    const { file, store, project, columns } = fixture();
    const first = store.createCard({ projectId: project.id, columnId: columns[0]!.id, title: 'First task' });
    const second = store.createCard({ projectId: project.id, columnId: columns[0]!.id, title: 'Second task' });
    const placementDraft = { columnId: columns[0]!.id, afterCardId: first.id,
      reviewedOrder: [first.id, second.id], reviewedAnchorUpdatedAt: first.updatedAt,
      reviewedBoard: [first, second].map((card) => ({ id: card.id, title: card.title,
        updatedAt: card.updatedAt, columnId: card.columnId, columnName: columns[0]!.name,
        position: card.position })) };
    const request = { projectId: project.id, title: 'New idea', body: 'Still only a note', category: 'idea' as const,
      turns: [{ role: 'user' as const, text: 'Place this after the first task' }],
      placementDraft, createToken: randomUUID() };
    const saved = saveIdea(store, request);
    expect(saved.placementDraft).toEqual(placementDraft);
    expect(store.snapshot(project.id).cards.map((card) => card.id)).toEqual([first.id, second.id]);
    expect(store.snapshot(project.id).sessions).toHaveLength(0);
    store.close();
    const reopened = new StudioStore(file);
    try {
      expect(listIdeas(reopened, project.id)[0]?.placementDraft).toEqual(placementDraft);
      expect(saveIdea(reopened, request).id).toBe(saved.id);
      const unchanged = saveIdea(reopened, { projectId: project.id, id: saved.id, title: request.title,
        body: request.body, category: request.category, turns: request.turns });
      expect(unchanged.updatedAt).toBe(saved.updatedAt);
      expect(unchanged.placementDraft).toEqual(placementDraft);
      expect(() => saveIdea(reopened, { ...request, placementDraft: { ...placementDraft,
        afterCardId: second.id, reviewedAnchorUpdatedAt: second.updatedAt } })).toThrow('another request');
      const edited = saveIdea(reopened, { projectId: project.id, id: saved.id, title: 'Edited idea',
        body: request.body, category: request.category, turns: request.turns });
      expect(edited.placementDraft).toBeNull();
      expect(listIdeas(reopened, project.id)[0]?.placementDraft).toBeNull();
      expect(reopened.snapshot(project.id).cards).toHaveLength(2);
    } finally { reopened.close(); }
  });

  it('saves the idea but drops a placement when any reviewed card revision or order changed', () => {
    const { store, project, columns } = fixture();
    const first = store.createCard({ projectId: project.id, columnId: columns[0]!.id, title: 'First task' });
    const second = store.createCard({ projectId: project.id, columnId: columns[0]!.id, title: 'Second task' });
    const placementDraft = { columnId: columns[0]!.id, afterCardId: first.id,
      reviewedOrder: [first.id, second.id], reviewedAnchorUpdatedAt: first.updatedAt,
      reviewedBoard: [first, second].map((card) => ({ id: card.id, title: card.title,
        updatedAt: card.updatedAt, columnId: card.columnId, columnName: columns[0]!.name,
        position: card.position })) };
    store.db.prepare('UPDATE cards SET title = ?, updated_at = ? WHERE id = ?')
      .run('Changed non-anchor', '2026-12-31T00:00:00.000Z', second.id);
    const changedOther = saveIdea(store, { projectId: project.id, title: 'After other card change', body: '',
      category: 'idea', turns: [], placementDraft });
    expect(changedOther.placementDraft).toBeNull();
    store.db.prepare('UPDATE cards SET title = ?, updated_at = ? WHERE id = ?')
      .run('Renamed anchor', '2027-01-01T00:00:00.000Z', first.id);
    const renamed = saveIdea(store, { projectId: project.id, title: 'After rename', body: '',
      category: 'idea', turns: [], placementDraft });
    expect(renamed.placementDraft).toBeNull();
    expect(listIdeas(store, project.id).find((item) => item.id === renamed.id)?.placementDraft).toBeNull();
    store.reorderCard({ id: second.id, direction: 'up' });
    const reordered = saveIdea(store, { projectId: project.id, title: 'After reorder', body: '',
      category: 'idea', turns: [], placementDraft });
    expect(reordered.placementDraft).toBeNull();
    expect(store.snapshot(project.id).cards).toHaveLength(2);
    store.close();
  });

  it('labels the board overview as incomplete when more than 80 active cards exist', async () => {
    const { store, project, columns } = fixture();
    let firstId = '';
    let omittedId = '';
    for (let index = 0; index < 81; index++) {
      const card = store.createCard({ projectId: project.id, columnId: columns[0]!.id, title: `Synthetic task ${index}` });
      if (index === 0) firstId = card.id;
      if (index === 80) omittedId = card.id;
    }
    let invocation!: PlannerInvocation;
    await discussIdea(store, { projectId: project.id, title: '', body: '', category: 'idea',
      turns: [{ role: 'user', text: 'Where could this fit?' }] }, async (call) => {
      invocation = call;
      writeFileSync(call.outputPath, JSON.stringify({ reply: 'Review the current board first.', suggestedTitle: '',
        suggestedBody: '', suggestedCategory: null }));
    });
    expect(invocation.stdin).toContain('first 80 of more than 80, incomplete');
    expect(invocation.stdin).toContain(firstId);
    expect(invocation.stdin).not.toContain(omittedId);
    store.close();
  });

  it('previews two saved idea sources before one read-only discussion and rejects stale or foreign sources', async () => {
    const { store, project, other } = fixture();
    const first = create(store, project.id);
    const second = saveIdea(store, { projectId: project.id, title: 'Release notes', body: 'Keep source links.', category: 'roadmap', turns: [] });
    const foreign = create(store, other.id);
    expect(() => previewIdeaSelection(store, { projectId: project.id, ideaIds: [first.id, foreign.id] })).toThrow('fehlende');
    expect(() => previewIdeaSelection(store, { projectId: project.id, ideaIds: [first.id, first.id] })).toThrow('verschiedene');
    const preview = previewIdeaSelection(store, { projectId: project.id, ideaIds: [first.id, second.id] });
    expect(preview.ideas.map((item) => item.id)).toEqual([first.id, second.id]);
    expect(preview.ideas[1]).toMatchObject({ title: 'Release notes', body: 'Keep source links.', category: 'roadmap' });
    expect(store.snapshot(project.id).cards).toHaveLength(0);
    let invocation!: PlannerInvocation;
    const answer = await discussIdeaSelection(store, { projectId: project.id, ideaIds: [first.id, second.id],
      previewToken: preview.previewToken, turns: [{ role: 'user', text: 'How do these fit together?' }] }, async (call) => {
      invocation = call;
      writeFileSync(call.outputPath, JSON.stringify({ reply: 'Both need source links.', suggestedTitle: 'Source review',
        suggestedBody: 'Compare the two notes.', suggestedCategory: 'idea' }));
    });
    expect(answer.reply).toBe('Both need source links.');
    expect(invocation.args).toContain('read-only');
    expect(invocation.stdin).toContain(first.id);
    expect(invocation.stdin).toContain(second.id);
    expect(invocation.stdin).toContain('Discuss the selected saved ideas together');
    expect(invocation.stdin).not.toContain('Current board card overview');
    expect(listIdeas(store, project.id).map((item) => item.cardId)).toEqual([null, null]);
    expect(store.snapshot(project.id).cards).toHaveLength(0);
    saveIdea(store, { projectId: project.id, id: second.id, title: 'Updated release notes', body: second.body,
      category: second.category, turns: second.turns });
    await expect(discussIdeaSelection(store, { projectId: project.id, ideaIds: [first.id, second.id],
      previewToken: preview.previewToken, turns: [{ role: 'user', text: 'Continue?' }] }, async () => {
      throw new Error('Agent must not start');
    })).rejects.toThrow('seit der Vorschau geändert');
    expect(() => previewIdeaSelection(store, { projectId: project.id, ideaIds: [foreign.id, second.id] })).toThrow('fehlende');
    const accepted = createWhiteboardNode(store, { projectId: project.id, title: first.title, description: first.body,
      x: 0, y: 0, shape: 'note', reference: { kind: 'idea', ideaId: first.id }, planState: 'draft' });
    acceptWhiteboardNodeDraft(store, { projectId: project.id, nodeId: accepted.id, expectedUpdatedAt: accepted.updatedAt });
    expect(() => previewIdeaSelection(store, { projectId: project.id, ideaIds: [first.id, second.id] })).toThrow('bereits übernommene');
    store.close();
  });

  it('saves an explicitly reviewed synthesis as one open note with durable source revisions', () => {
    const { file, store, project, other } = fixture();
    const first = create(store, project.id);
    const second = saveIdea(store, { projectId: project.id, title: 'Release notes', body: 'Keep source links.', category: 'roadmap', turns: [] });
    const selection = previewIdeaSelection(store, { projectId: project.id, ideaIds: [first.id, second.id] });
    const request = { projectId: project.id, ideaIds: [first.id, second.id], selectionPreviewToken: selection.previewToken,
      title: 'Combined review', body: 'Compare both sources before implementation.', category: 'idea' as const };
    const preview = previewIdeaSynthesis(store, request);
    expect(preview).toMatchObject({ title: request.title, body: request.body,
      sourceIdeas: [{ id: first.id, reviewedUpdatedAt: first.updatedAt }, { id: second.id, reviewedUpdatedAt: second.updatedAt }] });
    expect(listIdeas(store, project.id)).toHaveLength(2);
    const foreignFirst = create(store, other.id);
    const foreignSecond = create(store, other.id);
    const foreignSelection = previewIdeaSelection(store, { projectId: other.id, ideaIds: [foreignFirst.id, foreignSecond.id] });
    const foreignPreview = previewIdeaSynthesis(store, { ...request, projectId: other.id,
      ideaIds: [foreignFirst.id, foreignSecond.id], selectionPreviewToken: foreignSelection.previewToken });
    expect(() => previewIdeaSynthesis(store, { ...request, selectionPreviewToken: foreignSelection.previewToken }))
      .toThrow('seit dem Gespräch geändert');
    expect(() => saveIdeaSynthesis(store, { ...request, previewToken: foreignPreview.previewToken }))
      .toThrow('seit der Vorschau geändert');
    expect(() => saveIdeaSynthesis(store, { ...request, title: 'Unreviewed change', previewToken: preview.previewToken }))
      .toThrow('seit der Vorschau geändert');
    saveIdea(store, { projectId: project.id, id: second.id, title: 'Updated source', body: second.body,
      category: second.category, turns: second.turns });
    expect(() => saveIdeaSynthesis(store, { ...request, previewToken: preview.previewToken })).toThrow('seit dem Gespräch geändert');
    expect(listIdeas(store, project.id)).toHaveLength(2);
    const currentSelection = previewIdeaSelection(store, { projectId: project.id, ideaIds: [first.id, second.id] });
    const currentRequest = { ...request, selectionPreviewToken: currentSelection.previewToken };
    const currentPreview = previewIdeaSynthesis(store, currentRequest);
    const saved = saveIdeaSynthesis(store, { ...currentRequest, previewToken: currentPreview.previewToken });
    expect(saved).toMatchObject({ title: 'Combined review', cardId: null,
      synthesisSources: [{ id: first.id, title: first.title, reviewedUpdatedAt: first.updatedAt },
        { id: second.id, title: 'Updated source' }] });
    expect(saveIdeaSynthesis(store, { ...currentRequest, previewToken: currentPreview.previewToken }).id).toBe(saved.id);
    expect(() => saveIdeaSynthesis(store, { ...currentRequest,
      selectionPreviewToken: foreignSelection.previewToken, previewToken: currentPreview.previewToken }))
      .toThrow('seit der Vorschau geändert');
    saveIdea(store, { projectId: project.id, id: first.id, title: 'Source changed after confirmation',
      body: first.body, category: first.category, turns: first.turns });
    expect(saveIdeaSynthesis(store, { ...currentRequest, previewToken: currentPreview.previewToken }).id).toBe(saved.id);
    expect(() => saveIdeaSynthesis(store, { ...currentRequest, title: 'Different draft',
      previewToken: currentPreview.previewToken })).toThrow('seit der Vorschau geändert');
    expect(listIdeas(store, project.id)).toHaveLength(3);
    expect(store.snapshot(project.id).cards).toHaveLength(0);
    expect(store.snapshot(project.id).sessions).toHaveLength(0);
    store.close();
    const reopened = new StudioStore(file);
    expect(listIdeas(reopened, project.id).find((item) => item.id === saved.id)?.synthesisSources).toEqual(saved.synthesisSources);
    expect(listIdeas(reopened, project.id).filter((item) => item.id === first.id || item.id === second.id)
      .every((item) => !item.cardId && !item.acceptedPlanNodeId)).toBe(true);
    reopened.close();
  });

  it('rejects malformed ideas, agent replies, unsupported agents, and invalid conversation bounds', async () => {
    const { store, project } = fixture();
    expect(() => saveIdea(store, { projectId: project.id, title: ' ', body: '', category: 'idea', turns: [] })).toThrow('required');
    expect(() => saveIdea(store, { projectId: project.id, title: 'Valid', body: '', category: 'unknown' as 'idea', turns: [] })).toThrow('category');
    expect(() => validateIdeaReply({ reply: 'Hi', suggestedTitle: '', suggestedBody: '', suggestedCategory: 'urgent' })).toThrow('category');
    await expect(discussIdea(store, { projectId: project.id, title: '', body: '', category: 'idea', turns: [{ role: 'assistant', text: 'Hi' }] }, async () => undefined)).rejects.toThrow('last idea turn');
    await expect(discussIdea(store, { projectId: project.id, title: '', body: '', category: 'idea', turns: Array.from({ length: 13 }, () => ({ role: 'user', text: 'x' })) }, async () => undefined)).rejects.toThrow('1-12 turns');
    const otherAgent = store.saveAgent({ name: 'Other', kind: 'gemini', command: process.execPath, args: [], model: null, enabled: true });
    store.saveWorkflowAgentSettings({ agentId: otherAgent.id, model: null, effort: null });
    await expect(discussIdea(store, { projectId: project.id, title: '', body: '', category: 'idea', turns: [{ role: 'user', text: 'Hi' }] }, async () => undefined)).rejects.toThrow('nur Codex CLI und Claude Code');
    store.close();
  });
});
