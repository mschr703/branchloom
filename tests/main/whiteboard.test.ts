import { afterEach, describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StudioStore } from '../../src/main/store';
import { createTeamWorkspace } from '../../src/main/team-workspace';
import { listIdeas, previewIdeaSelection, previewIdeaSynthesis, saveIdea, saveIdeaSynthesis } from '../../src/main/ideas';
import { convertReviewedIdeaToCard } from './idea-conversion';
import { savedWhiteboardProjectContext, whiteboardCardNotes } from '../../src/main/whiteboard-card-context';
import { MAX_WHITEBOARD_EDGES, MAX_WHITEBOARD_NODES, acceptWhiteboardEdgeDraft, acceptWhiteboardNodeDraft, createWhiteboardEdge, createWhiteboardNode, createWhiteboardSection, deleteWhiteboardEdge, deleteWhiteboardNode, deleteWhiteboardSection, previewWhiteboardTaskPromotion, promoteWhiteboardNodeToCard, updateWhiteboardEdge, updateWhiteboardNode, updateWhiteboardSection, whiteboardMaterialUrl, whiteboardSnapshot } from '../../src/main/whiteboard';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-whiteboard-'));
  roots.push(root);
  const file = join(root, 'store.sqlite');
  const store = new StudioStore(file);
  const folder = join(root, 'repo');
  mkdirSync(join(folder, 'src', 'renderer'), { recursive: true });
  const project = store.createProject({ name: 'Synthetic project', path: folder });
  const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title: 'Build a canvas' });
  return { root, file, store, project, card };
}

describe('project whiteboard', () => {
  it('keeps a draft note when it is linked to an existing card', () => {
    const { store, file, project, card } = fixture();
    const note = createWhiteboardNode(store, { projectId: project.id, title: 'Quiet welcome screen',
      description: 'Use plain language.', x: 10, y: 20, shape: 'note', planState: 'draft' });
    const linked = updateWhiteboardNode(store, { projectId: project.id, id: note.id,
      title: 'Quiet welcome screen with one action', reference: { kind: 'card', cardId: card.id }, expectedUpdatedAt: note.updatedAt });
    expect(linked).toMatchObject({ title: card.title, description: 'Quiet welcome screen with one action\n\nUse plain language.',
      reference: { kind: 'card', cardId: card.id }, planState: 'draft' });
    expect(savedWhiteboardProjectContext(store, project.id)).toBe('');
    store.close();
    const reopened = new StudioStore(file);
    expect(whiteboardSnapshot(reopened, project.id).nodes.find((item) => item.id === note.id)?.description)
      .toBe('Quiet welcome screen with one action\n\nUse plain language.');
    const newLinked = createWhiteboardNode(reopened, { projectId: project.id, title: 'Another thought',
      x: 30, y: 40, shape: 'note', planState: 'draft', reference: { kind: 'card', cardId: card.id } });
    expect(newLinked).toMatchObject({ title: card.title, description: 'Another thought', planState: 'draft' });
    reopened.close();
  });

  it('keeps a bounded checklist as a local draft through edits, approval, and restart', () => {
    const { store, file, project } = fixture();
    const initialCards = store.snapshot(project.id).cards.length;
    const draft = createWhiteboardNode(store, { projectId: project.id, title: 'Review release', x: 12, y: 24,
      shape: 'note', contentKind: 'checklist', checklistItems: [{ id: 'check-one', text: 'Inspect the preview', done: false }], planState: 'draft' });
    expect(draft).toMatchObject({ shape: 'note', contentKind: 'checklist', planState: 'draft',
      checklistItems: [{ id: 'check-one', text: 'Inspect the preview', done: false }] });
    expect(savedWhiteboardProjectContext(store, project.id)).not.toContain('Inspect the preview');
    expect(store.snapshot(project.id).cards).toHaveLength(initialCards);
    expect(store.snapshot(project.id).sessions).toHaveLength(0);
    expect(() => updateWhiteboardNode(store, { projectId: project.id, id: draft.id,
      checklistItems: [{ id: 'check-one', text: 'Changed', done: true }], expectedUpdatedAt: 'stale' })).toThrow('seit dem Entwurf');
    const changed = updateWhiteboardNode(store, { projectId: project.id, id: draft.id,
      checklistItems: [{ id: 'check-one', text: 'Inspect the preview', done: true },
        { id: 'check-two', text: 'Review the result', done: false }], expectedUpdatedAt: draft.updatedAt });
    expect(() => acceptWhiteboardNodeDraft(store, { projectId: project.id, nodeId: draft.id, expectedUpdatedAt: draft.updatedAt }))
      .toThrow('changed since review');
    expect(acceptWhiteboardNodeDraft(store, { projectId: project.id, nodeId: draft.id, expectedUpdatedAt: changed.updatedAt }).planState).toBe('accepted');
    expect(savedWhiteboardProjectContext(store, project.id)).toContain('[x] Inspect the preview');
    store.close();
    const reopened = new StudioStore(file);
    expect(whiteboardSnapshot(reopened, project.id).nodes.find((item) => item.id === draft.id))
      .toMatchObject({ contentKind: 'checklist', planState: 'accepted', checklistItems: [
        { id: 'check-one', text: 'Inspect the preview', done: true },
        { id: 'check-two', text: 'Review the result', done: false },
      ] });
    reopened.close();
  });

  it('requires renewed plan acceptance after checklist content edits but not after moving it', () => {
    const { store, project } = fixture();
    const draft = createWhiteboardNode(store, { projectId: project.id, title: 'Release checklist', x: 0, y: 0,
      shape: 'note', contentKind: 'checklist', checklistItems: [{ id: 'check-one', text: 'Inspect the preview', done: false }], planState: 'draft' });
    const accepted = acceptWhiteboardNodeDraft(store, { projectId: project.id, nodeId: draft.id, expectedUpdatedAt: draft.updatedAt });
    expect(savedWhiteboardProjectContext(store, project.id)).toContain('[ ] Inspect the preview');
    const moved = updateWhiteboardNode(store, { projectId: project.id, id: draft.id, x: 50, expectedUpdatedAt: accepted.updatedAt });
    expect(moved.planState).toBe('accepted');
    expect(savedWhiteboardProjectContext(store, project.id)).toContain('[ ] Inspect the preview');
    const renamed = updateWhiteboardNode(store, { projectId: project.id, id: draft.id,
      title: 'Revised release checklist', expectedUpdatedAt: moved.updatedAt });
    expect(renamed.planState).toBe('draft');
    expect(savedWhiteboardProjectContext(store, project.id)).toBe('');
    const reaccepted = acceptWhiteboardNodeDraft(store, { projectId: project.id, nodeId: draft.id, expectedUpdatedAt: renamed.updatedAt });
    expect(savedWhiteboardProjectContext(store, project.id)).toContain('Revised release checklist');
    const checked = updateWhiteboardNode(store, { projectId: project.id, id: draft.id,
      checklistItems: [{ id: 'check-one', text: 'Inspect the preview', done: true }], expectedUpdatedAt: reaccepted.updatedAt });
    expect(checked.planState).toBe('draft');
    expect(savedWhiteboardProjectContext(store, project.id)).toBe('');
    store.close();
  });

  it('keeps autosaved plain text out of agent plan context until renewed acceptance', () => {
    const { store, project } = fixture();
    const created = createWhiteboardNode(store, { projectId: project.id, title: 'Review scope', x: 20, y: 30,
      shape: 'decision', planState: 'draft' });
    const accepted = acceptWhiteboardNodeDraft(store, { projectId: project.id, nodeId: created.id, expectedUpdatedAt: created.updatedAt });
    expect(savedWhiteboardProjectContext(store, project.id)).toContain('Review scope');
    const moved = updateWhiteboardNode(store, { projectId: project.id, id: created.id, x: 45, expectedUpdatedAt: accepted.updatedAt });
    expect(moved.planState).toBe('accepted');
    const edited = updateWhiteboardNode(store, { projectId: project.id, id: created.id, title: 'Revised scope', expectedUpdatedAt: moved.updatedAt });
    expect(edited.planState).toBe('draft');
    expect(savedWhiteboardProjectContext(store, project.id)).toBe('');
    store.close();
  });

  it('rejects invalid checklists without creating or changing Whiteboard data', () => {
    const { store, project } = fixture();
    const input = { projectId: project.id, title: 'Tasks', x: 0, y: 0, shape: 'note' as const,
      contentKind: 'checklist' as const, planState: 'draft' as const };
    const count = whiteboardSnapshot(store, project.id).nodes.length;
    expect(() => createWhiteboardNode(store, { ...input, checklistItems: Array.from({ length: 51 }, (_, index) =>
      ({ id: `item-${index}`, text: 'Valid', done: false })) })).toThrow('at most 50');
    expect(() => createWhiteboardNode(store, { ...input, checklistItems: [{ id: 'one', text: ' ', done: false }] })).toThrow('item text');
    expect(() => createWhiteboardNode(store, { ...input, checklistItems: [
      { id: 'one', text: 'One', done: false }, { id: 'one', text: 'Two', done: false },
    ] })).toThrow('duplicated');
    expect(() => createWhiteboardNode(store, { ...input, planState: 'accepted' })).toThrow('draft note');
    expect(() => createWhiteboardNode(store, { ...input, shape: 'card' })).toThrow('draft note');
    expect(whiteboardSnapshot(store, project.id).nodes).toHaveLength(count);
    const saved = createWhiteboardNode(store, input);
    expect(() => updateWhiteboardNode(store, { projectId: project.id, id: saved.id,
      checklistItems: [{ id: 'bad space', text: 'Invalid', done: false }], expectedUpdatedAt: saved.updatedAt })).toThrow('ID is invalid');
    expect(whiteboardSnapshot(store, project.id).nodes.find((item) => item.id === saved.id)?.checklistItems).toEqual([]);
    store.db.prepare('UPDATE whiteboard_nodes SET checklist_json = ? WHERE id = ?').run('{broken', saved.id);
    const degraded = whiteboardSnapshot(store, project.id).nodes.find((item) => item.id === saved.id)!;
    expect(degraded).toMatchObject({ checklistError: true, checklistItems: [] });
    updateWhiteboardNode(store, { projectId: project.id, id: saved.id, title: 'Repositioned plan', expectedUpdatedAt: degraded.updatedAt });
    expect(store.db.prepare('SELECT checklist_json FROM whiteboard_nodes WHERE id = ?').get(saved.id)).toEqual({ checklist_json: '{broken' });
    store.close();
  });

  it('stores safe material links without loading them and rejects unsafe schemes or credentials', () => {
    const { store, file, project } = fixture();
    const saved = createWhiteboardNode(store, { projectId: project.id, title: 'Reference', x: 0, y: 0, shape: 'document', materialUrl: 'https://example.test/guide?q=1' });
    expect(saved.materialUrl).toBe('https://example.test/guide?q=1');
    expect(whiteboardMaterialUrl(store, { projectId: project.id, nodeId: saved.id })).toBe('https://example.test/guide?q=1');
    for (const bad of ['javascript:alert(1)', 'data:text/html,test', 'https://user:pass@example.test/private', 'not-a-url'])
      expect(() => createWhiteboardNode(store, { projectId: project.id, title: 'Unsafe', x: 0, y: 0, materialUrl: bad })).toThrow('Material URL');
    expect(() => createWhiteboardNode(store, { projectId: project.id, title: 'Too long', x: 0, y: 0, materialUrl: `https://example.test/${'a'.repeat(2048)}` })).toThrow('Material URL');
    const cleared = updateWhiteboardNode(store, { projectId: project.id, id: saved.id, materialUrl: null, expectedUpdatedAt: saved.updatedAt });
    expect(cleared.materialUrl).toBeNull();
    expect(() => whiteboardMaterialUrl(store, { projectId: project.id, nodeId: saved.id })).toThrow('no material URL');
    store.close();
    const reopened = new StudioStore(file);
    expect(whiteboardSnapshot(reopened, project.id).nodes[0]?.materialUrl).toBeNull();
    reopened.close();
  });

  it('keeps idea placements source-bound, draft, and idempotent until explicit acceptance', () => {
    const { store, file, project } = fixture();
    const idea = saveIdea(store, { projectId: project.id, title: 'A new flow', body: 'Sketch the path', category: 'idea', turns: [] });
    const first = createWhiteboardNode(store, { projectId: project.id, title: idea.title, description: idea.body, shape: 'note', x: 10, y: 20,
      reference: { kind: 'idea', ideaId: idea.id }, planState: 'draft' });
    expect(first).toMatchObject({ reference: { kind: 'idea', ideaId: idea.id }, planState: 'draft' });
    const same = createWhiteboardNode(store, { projectId: project.id, title: 'Duplicate click', x: 500, y: 500,
      reference: { kind: 'idea', ideaId: idea.id }, planState: 'draft' });
    expect(same.id).toBe(first.id);
    expect(whiteboardSnapshot(store, project.id).nodes).toHaveLength(1);
    const otherRoot = mkdtempSync(join(tmpdir(), 'branchloom-whiteboard-other-idea-'));
    roots.push(otherRoot);
    const other = store.createProject({ name: 'Other project', path: otherRoot });
    expect(() => createWhiteboardNode(store, { projectId: other.id, title: 'Foreign', x: 0, y: 0,
      reference: { kind: 'idea', ideaId: idea.id } })).toThrow('does not belong');
    expect(() => acceptWhiteboardNodeDraft(store, { projectId: project.id, nodeId: first.id, expectedUpdatedAt: 'stale' })).toThrow('changed');
    const accepted = acceptWhiteboardNodeDraft(store, { projectId: project.id, nodeId: first.id, expectedUpdatedAt: first.updatedAt });
    expect(accepted.planState).toBe('accepted');
    expect(() => acceptWhiteboardNodeDraft(store, { projectId: project.id, nodeId: first.id, expectedUpdatedAt: first.updatedAt })).toThrow('already accepted');
    store.close();
    const reopened = new StudioStore(file);
    expect(whiteboardSnapshot(reopened, project.id).nodes[0]).toMatchObject({ id: first.id, planState: 'accepted', reference: { kind: 'idea', ideaId: idea.id } });
    reopened.close();
  });

  it('persists spatial sections and keeps node membership within its project', () => {
    const { store, file, project } = fixture();
    const section = createWhiteboardSection(store, { projectId: project.id, title: 'Research', x: 20, y: 30, width: 400, height: 500 });
    const node = createWhiteboardNode(store, { projectId: project.id, title: 'Question', x: 30, y: 60, shape: 'note', sectionId: section.id });
    expect(whiteboardSnapshot(store, project.id).sections).toMatchObject([{ id: section.id, title: 'Research', width: 400 }]);
    expect(node.sectionId).toBe(section.id);
    const otherRoot = mkdtempSync(join(tmpdir(), 'branchloom-whiteboard-other-section-'));
    roots.push(otherRoot);
    const other = store.createProject({ name: 'Other project', path: otherRoot });
    expect(() => createWhiteboardNode(store, { projectId: other.id, title: 'Wrong section', x: 0, y: 0, sectionId: section.id })).toThrow('does not belong');
    expect(() => updateWhiteboardSection(store, { projectId: project.id, id: section.id, title: 'Updated', expectedUpdatedAt: 'stale' })).toThrow('changed');
    const renamed = updateWhiteboardSection(store, { projectId: project.id, id: section.id, title: 'Updated', expectedUpdatedAt: section.updatedAt });
    expect(renamed.title).toBe('Updated');
    const moved = updateWhiteboardSection(store, { projectId: project.id, id: section.id, x: 45, y: 55, expectedUpdatedAt: renamed.updatedAt });
    expect(moved).toMatchObject({ x: 45, y: 55 });
    expect(whiteboardSnapshot(store, project.id).nodes[0]).toMatchObject({ x: 55, y: 85, sectionId: section.id });
    store.close();
    const reopened = new StudioStore(file);
    expect(whiteboardSnapshot(reopened, project.id).nodes[0]).toMatchObject({ x: 55, y: 85, sectionId: section.id });
    const beforeRelease = whiteboardSnapshot(reopened, project.id).nodes[0]!;
    const beforeRevision = reopened.db.prepare('SELECT content_revision FROM whiteboard_nodes WHERE id = ?').get(node.id) as { content_revision: number };
    deleteWhiteboardSection(reopened, { projectId: project.id, id: section.id });
    const released = whiteboardSnapshot(reopened, project.id).nodes[0]!;
    expect(released.sectionId).toBeNull();
    expect(released.updatedAt).not.toBe(beforeRelease.updatedAt);
    expect(reopened.db.prepare('SELECT content_revision FROM whiteboard_nodes WHERE id = ?').get(node.id))
      .toEqual({ content_revision: beforeRevision.content_revision + 1 });
    expect(() => updateWhiteboardNode(reopened, { projectId: project.id, id: node.id, title: 'Stale editor', expectedUpdatedAt: beforeRelease.updatedAt })).toThrow('seit dem Entwurf');
    reopened.close();
  });

  it('does not partially move a section when one member would leave the canvas bounds', () => {
    const { store, project } = fixture();
    const section = createWhiteboardSection(store, { projectId: project.id, title: 'Boundary', x: 0, y: 0 });
    const member = createWhiteboardNode(store, { projectId: project.id, title: 'Far edge', x: 99_999, y: 0, sectionId: section.id });
    expect(() => updateWhiteboardSection(store, { projectId: project.id, id: section.id, x: 10, expectedUpdatedAt: section.updatedAt })).toThrow('Position');
    expect(whiteboardSnapshot(store, project.id).sections?.[0]).toMatchObject({ x: 0, y: 0 });
    expect(whiteboardSnapshot(store, project.id).nodes[0]).toMatchObject({ id: member.id, x: 99_999 });
    store.close();
  });

  it('migrates existing free sections without changing their shape or adopting nearby nodes', () => {
    const { store, file, project: { id: projectId } } = fixture();
    const free = createWhiteboardSection(store, { projectId, title: 'Research', x: 15, y: 20 });
    const note = createWhiteboardNode(store, { projectId, title: 'Question', x: 40, y: 80, sectionId: free.id });
    store.db.exec('ALTER TABLE whiteboard_sections DROP COLUMN layout');
    store.close();
    const reopened = new StudioStore(file);
    expect(whiteboardSnapshot(reopened, projectId)).toEqual({ nodes: [note], sections: [free], edges: [] });
    const column = createWhiteboardSection(reopened, { projectId, title: 'Stack', x: 0, y: 0, layout: 'column' });
    expect(column).toMatchObject({ width: 372, height: 180, layout: 'column' });
    expect(whiteboardSnapshot(reopened, projectId).nodes).toEqual([note]);
    expect(() => createWhiteboardSection(reopened, { projectId, title: 'Unknown', x: 0, y: 0, layout: 'grid' as 'column' }))
      .toThrow('layout');
    expect(() => updateWhiteboardSection(reopened, { projectId, id: column.id, width: 500 })).toThrow('Inhalt');
    reopened.close();
  });

  it('stacks and reorders column members, preserving task links, approvals and conflicts across restart', () => {
    const { store, file, project: { id: projectId }, card } = fixture();
    const column = createWhiteboardSection(store, { projectId, title: 'Plan', x: 20, y: 30, layout: 'column' });
    const sectionId = column.id;
    const task = createWhiteboardNode(store, { projectId, sectionId, title: card.title, x: -40, y: 0,
      reference: { kind: 'card', cardId: card.id } });
    expect(task).toMatchObject({ x: 95, y: 82, width: null, height: null });
    const list = createWhiteboardNode(store, { projectId, sectionId, title: 'Checks', x: 0, y: 500,
      shape: 'note', contentKind: 'checklist', planState: 'draft', width: 340 });
    expect(list).toMatchObject({ x: 36, y: 204 });
    const note = createWhiteboardNode(store, { projectId, sectionId, title: 'Start', x: 0, y: task.y,
      shape: 'note', planState: 'draft', width: 400, height: 80 });
    expect(note).toMatchObject({ x: 36, y: 82 });
    const after = whiteboardSnapshot(store, projectId);
    expect(after.sections?.[0]).toMatchObject({ width: 432, height: 502 });
    expect(after.nodes.find(item => item.id === task.id)).toMatchObject({
      x: 125, y: 174, reference: task.reference, linkedTask: task.linkedTask, planState: 'accepted',
    });
    expect(after.nodes.find(item => item.id === list.id)).toMatchObject({ x: 66, y: 296, planState: 'draft' });
    expect(() => updateWhiteboardNode(store, { projectId, id: task.id, y: 0, expectedUpdatedAt: task.updatedAt }))
      .toThrow('seit dem Entwurf');
    expect(() => updateWhiteboardSection(store, { projectId, id: sectionId, y: 0, expectedUpdatedAt: column.updatedAt }))
      .toThrow('changed');
    const last = updateWhiteboardNode(store, { projectId, id: note.id, x: -800, y: 999, expectedUpdatedAt: note.updatedAt });
    expect(last).toMatchObject({ x: 36, y: 436, planState: 'draft' });
    const resized = updateWhiteboardNode(store, { projectId, id: last.id, width: null, height: 160, y: 0,
      expectedUpdatedAt: last.updatedAt });
    expect(resized).toMatchObject({ x: 95, y: 436, width: null, height: 160 });
    const snapshot = whiteboardSnapshot(store, projectId);
    expect(snapshot.sections?.[0]).toMatchObject({ width: 372, height: 582, layout: 'column' });
    expect(snapshot.nodes.find(item => item.id === resized.id)).toEqual(resized);
    const revision = (id: string) => (store.db.prepare('SELECT content_revision AS revision FROM whiteboard_nodes WHERE id = ?')
      .get(id) as { revision: number }).revision;
    const before = [revision(task.id), revision(list.id), revision(note.id)];
    updateWhiteboardNode(store, { projectId, id: list.id, height: 320 });
    expect([revision(task.id), revision(list.id), revision(note.id)]).toEqual([before[0], before[1]! + 1, before[2]! + 1]);
    const grown = whiteboardSnapshot(store, projectId);
    expect(grown.nodes.find(item => item.id === note.id)?.y).toBe(536);
    expect(grown.sections?.[0]?.height).toBe(682);
    store.close();
    const reopened = new StudioStore(file);
    expect(whiteboardSnapshot(reopened, projectId)).toEqual(grown);
    reopened.close();
  });

  it('restacks both columns on transfer, deletion and release and moves the remaining stack as one', () => {
    const { store, project: { id: projectId } } = fixture();
    const first = createWhiteboardSection(store, { projectId, title: 'A', x: 0, y: -100, layout: 'column' });
    const second = createWhiteboardSection(store, { projectId, title: 'B', x: 500, y: 100, layout: 'column' });
    const insert = (sectionId: string, title: string) =>
      createWhiteboardNode(store, { projectId, sectionId, title, x: 0, y: 1000 });
    const one = insert(first.id, 'One');
    const two = insert(first.id, 'Two');
    const three = insert(second.id, 'Three');
    const get = (id: string) => whiteboardSnapshot(store, projectId).nodes.find(item => item.id === id)!;
    const appended = updateWhiteboardNode(store, { projectId, id: one.id, sectionId: second.id });
    expect(appended).toMatchObject({ x: 575, y: 274, sectionId: second.id });
    expect(get(two.id)).toMatchObject({ x: 75, y: -48 });
    const inserted = updateWhiteboardNode(store, { projectId, id: two.id, sectionId: second.id, y: three.y });
    expect(inserted.y).toBe(152);
    expect(get(three.id).y).toBe(274);
    expect(get(one.id).y).toBe(396);
    deleteWhiteboardNode(store, { projectId, id: three.id });
    expect(get(one.id).y).toBe(274);
    const moved = updateWhiteboardSection(store, { projectId, id: second.id, title: 'Moved', x: -50, y: 0 });
    expect(moved).toMatchObject({ layout: 'column', title: 'Moved', height: 300 });
    expect(get(two.id)).toMatchObject({ x: 25, y: 52 });
    expect(get(one.id)).toMatchObject({ x: 25, y: 174 });
    const free = updateWhiteboardNode(store, { projectId, id: two.id, x: -400, y: -200, sectionId: null });
    expect(free).toMatchObject({ x: -400, y: -200, sectionId: null });
    expect(get(one.id).y).toBe(52);
    expect(whiteboardSnapshot(store, projectId).sections?.every(value => value.height === 180)).toBe(true);
    deleteWhiteboardSection(store, { projectId, id: second.id });
    expect(get(one.id)).toMatchObject({ x: 25, y: 52, sectionId: null, planState: one.planState });
    store.close();
  });

  it('rolls back both stacks if an insertion, transfer or resize exceeds column or coordinate limits', () => {
    const { store, project: { id: projectId } } = fixture();
    const source = createWhiteboardSection(store, { projectId, title: 'Source', x: 0, y: 0, layout: 'column' });
    const target = createWhiteboardSection(store, { projectId, title: 'Target', x: 600, y: 99_200, layout: 'column' });
    const insert = (sectionId: string, height: number) =>
      createWhiteboardNode(store, { projectId, sectionId, title: 'Note', x: 0, y: 100_000, height });
    const node = insert(source.id, 400);
    insert(source.id, 400);
    insert(target.id, 700);
    const last = insert(target.id, 700);
    const before = whiteboardSnapshot(store, projectId);
    expect(() => updateWhiteboardNode(store, { projectId, id: node.id, sectionId: target.id })).toThrow('voll');
    expect(() => insert(target.id, 72)).toThrow('Position');
    expect(() => updateWhiteboardSection(store, { projectId, id: target.id, y: 99_300 })).toThrow('Position');
    expect(() => updateWhiteboardNode(store, { projectId, id: last.id, width: 1_001 })).toThrow('Größe');
    expect(whiteboardSnapshot(store, projectId)).toEqual(before);
    store.close();
  });

  it('keeps team projects on free sections, including after a local project joins a team', () => {
    const { store, project: { id: projectId } } = fixture();
    const column = createWhiteboardSection(store, { projectId, title: 'Local', x: 0, y: 0, layout: 'column' });
    const node = createWhiteboardNode(store, { projectId, sectionId: column.id, title: 'Note', x: 20, y: 30 });
    createTeamWorkspace(store.db, { workspaceName: 'Shared', ownerName: 'Owner', projectId });
    expect(whiteboardSnapshot(store, projectId).sections?.[0]).not.toHaveProperty('layout');
    expect(() => createWhiteboardSection(store, { projectId, title: 'Column', x: 0, y: 0, layout: 'column' }))
      .toThrow('lokalen Projekten');
    expect(createWhiteboardSection(store, { projectId, title: 'Shared area', x: 0, y: 0 })).not.toHaveProperty('layout');
    expect(updateWhiteboardNode(store, { projectId, id: node.id, x: 42, y: 95 })).toMatchObject({ x: 42, y: 95 });
    store.close();
  });

  it('promotes one reviewed visual task to one real board card and preserves its node link', () => {
    const { store, file, project } = fixture();
    const columnId = store.snapshot(project.id).columns[0]!.id;
    const draft = createWhiteboardNode(store, { projectId: project.id, title: 'Build navigation', description: 'An explicit task',
      x: 20, y: 30, shape: 'step', planState: 'draft' });
    const draftCard = createWhiteboardNode(store, { projectId: project.id, title: 'Draft task', x: 120, y: 30, shape: 'card', planState: 'draft' });
    const note = createWhiteboardNode(store, { projectId: project.id, title: 'Context only', x: 220, y: 30, shape: 'note', planState: 'draft' });
    for (const candidate of [draft, draftCard, note])
      expect(() => promoteWhiteboardNodeToCard(store, { projectId: project.id, nodeId: candidate.id, columnId, expectedUpdatedAt: candidate.updatedAt })).toThrow('Accept the Whiteboard draft');
    const acceptedDraft = acceptWhiteboardNodeDraft(store, { projectId: project.id, nodeId: draft.id, expectedUpdatedAt: draft.updatedAt });
    expect(() => promoteWhiteboardNodeToCard(store, { projectId: project.id, nodeId: draft.id, columnId, expectedUpdatedAt: 'stale' })).toThrow('changed');
    const before = store.snapshot(project.id).cards.length;
    const preview = previewWhiteboardTaskPromotion(store, { projectId: project.id, nodeId: draft.id, columnId });
    const card = promoteWhiteboardNodeToCard(store, { projectId: project.id, nodeId: draft.id, columnId, expectedUpdatedAt: acceptedDraft.updatedAt, previewToken: preview.previewToken });
    expect(card).toMatchObject({ title: draft.title, description: draft.description, columnId });
    expect(whiteboardSnapshot(store, project.id).nodes.find((item) => item.id === draft.id))
      .toMatchObject({ planState: 'accepted', reference: { kind: 'card', cardId: card.id } });
    expect(() => promoteWhiteboardNodeToCard(store, { projectId: project.id, nodeId: draft.id, columnId, expectedUpdatedAt: acceptedDraft.updatedAt, previewToken: preview.previewToken })).toThrow('changed');
    const linkedPreview = previewWhiteboardTaskPromotion(store, { projectId: project.id, nodeId: draft.id, columnId });
    expect(linkedPreview).toMatchObject({ mode: 'link', cardId: card.id, title: card.title });
    expect(promoteWhiteboardNodeToCard(store, { projectId: project.id, nodeId: draft.id, columnId, expectedUpdatedAt: linkedPreview.nodeUpdatedAt, previewToken: linkedPreview.previewToken }).id).toBe(card.id);
    expect(store.snapshot(project.id).cards).toHaveLength(before + 1);
    store.close();
    const reopened = new StudioStore(file);
    expect(whiteboardSnapshot(reopened, project.id).nodes.find((item) => item.id === draft.id)?.reference)
      .toEqual({ kind: 'card', cardId: card.id });
    reopened.close();
  });

  it('keeps a running queue away from a Whiteboard task accepted into a manual non-To-Do column', () => {
    const { store, file, project } = fixture();
    const columns = store.snapshot(project.id).columns;
    const todo = columns.find((column) => column.name.trim().toLowerCase() === 'to do')!;
    const manual = columns.find((column) => column.id !== todo.id && !column.autoStart)!;
    const idea = saveIdea(store, { projectId: project.id, title: 'Review a new direction', body: 'Keep the original thought', category: 'idea', turns: [] });
    const sketch = createWhiteboardNode(store, { projectId: project.id, title: 'Build the reviewed direction',
      x: 120, y: 80, shape: 'step', reference: { kind: 'idea', ideaId: idea.id }, planState: 'draft' });
    const accepted = acceptWhiteboardNodeDraft(store, { projectId: project.id, nodeId: sketch.id, expectedUpdatedAt: sketch.updatedAt });
    store.saveProjectQueue({ projectId: project.id, state: 'running', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null });
    expect(() => previewWhiteboardTaskPromotion(store, { projectId: project.id, nodeId: sketch.id, columnId: todo.id }))
      .toThrow('Pause the project queue');
    const review = previewWhiteboardTaskPromotion(store, { projectId: project.id, nodeId: sketch.id, columnId: manual.id });
    expect(review).toMatchObject({ mode: 'create', columnId: manual.id, title: accepted.title, sourceIdeaId: idea.id });
    const card = promoteWhiteboardNodeToCard(store, { projectId: project.id, nodeId: sketch.id,
      columnId: manual.id, expectedUpdatedAt: accepted.updatedAt, previewToken: review.previewToken });
    expect(card.columnId).toBe(manual.id);
    expect(store.queueCandidates(project.id).some((candidate) => candidate.id === card.id)).toBe(false);
    expect(store.snapshot(project.id).sessions).toHaveLength(0);
    store.close();
    const reopened = new StudioStore(file);
    expect(listIdeas(reopened, project.id).find((item) => item.id === idea.id)?.cardId).toBe(card.id);
    expect(whiteboardSnapshot(reopened, project.id).nodes.find((item) => item.id === sketch.id)?.reference)
      .toEqual({ kind: 'card', cardId: card.id });
    expect(reopened.card(card.id).columnId).toBe(manual.id);
    reopened.close();
  });

  it('accepts a selected local task only with its current preview and persists one linked card', () => {
    const { store, file, project } = fixture();
    const projectId = project.id;
    const columnId = store.snapshot(projectId).columns.find(column => !column.autoStart)!.id;
    const draft = createWhiteboardNode(store, { projectId, title: 'Update the menu', description: 'Use keyboard navigation',
      x: 20, y: 30, shape: 'step', planState: 'draft' });
    const input = { projectId, nodeId: draft.id, columnId, acceptDraft: true as const };
    const preview = previewWhiteboardTaskPromotion(store, input);
    const application = { ...input, expectedUpdatedAt: draft.updatedAt, previewToken: preview.previewToken };
    expect(preview).toMatchObject({ title: draft.title, description: draft.description, mode: 'create', cardId: null });
    expect(whiteboardSnapshot(store, projectId).nodes[0]).toMatchObject({ planState: 'draft', reference: null });
    expect(() => promoteWhiteboardNodeToCard(store, { ...application, acceptDraft: undefined })).toThrow('Accept the Whiteboard draft');
    expect(() => promoteWhiteboardNodeToCard(store, { ...application, previewToken: '0'.repeat(64) })).toThrow('changed since preview');
    const before = store.snapshot(projectId).cards.length;
    store.db.exec('CREATE TEMP TRIGGER block_link BEFORE UPDATE ON whiteboard_nodes BEGIN SELECT RAISE(IGNORE); END');
    expect(() => promoteWhiteboardNodeToCard(store, application)).toThrow('changed since review');
    store.db.exec('DROP TRIGGER block_link');
    expect(store.snapshot(projectId).cards).toHaveLength(before);
    expect(whiteboardSnapshot(store, projectId).nodes[0]).toMatchObject({ planState: 'draft', reference: null });
    const card = promoteWhiteboardNodeToCard(store, application);
    expect(() => promoteWhiteboardNodeToCard(store, application)).toThrow('changed since review');
    store.close();
    const reopened = new StudioStore(file);
    expect(whiteboardSnapshot(reopened, projectId).nodes[0]).toMatchObject({
      id: draft.id, planState: 'accepted', reference: { kind: 'card', cardId: card.id },
    });
    expect(reopened.snapshot(projectId).cards).toHaveLength(before + 1);
    expect(reopened.snapshot(projectId).sessions).toHaveLength(0);
    reopened.close();
  });

  it('keeps questions, notes, linked boxes, ideas and shared projects outside local selection acceptance', () => {
    const { store, project, card } = fixture();
    const projectId = project.id;
    const columnId = store.snapshot(projectId).columns.find(column => !column.autoStart)!.id;
    const idea = saveIdea(store, { projectId, title: 'Confirm individually', body: 'Review first', category: 'idea', turns: [] });
    const draft = { projectId, title: 'Plan', x: 10, y: 10, shape: 'card' as const, planState: 'draft' as const };
    for (const options of [{ title: 'Which mode?' }, { title: '需要什么？' }, { shape: 'decision' }, { shape: 'note' },
      { reference: { kind: 'idea', ideaId: idea.id } }, { reference: { kind: 'card', cardId: card.id } }] as const) {
      const node = createWhiteboardNode(store, { ...draft, ...options });
      expect(() => previewWhiteboardTaskPromotion(store, { projectId, nodeId: node.id, columnId, acceptDraft: true }))
        .toThrow('individually');
    }
    const task = createWhiteboardNode(store, draft);
    const input = { projectId, nodeId: task.id, columnId, acceptDraft: true as const };
    const preview = previewWhiteboardTaskPromotion(store, input);
    createTeamWorkspace(store.db, { workspaceName: 'Shared', ownerName: 'Owner', projectId });
    expect(() => promoteWhiteboardNodeToCard(store, { ...input, expectedUpdatedAt: task.updatedAt, previewToken: preview.previewToken }))
      .toThrow('shared Whiteboard');
    expect(whiteboardSnapshot(store, projectId).nodes.find(node => node.id === task.id))
      .toMatchObject({ planState: 'draft', reference: null });
    expect(store.snapshot(projectId).cards).toHaveLength(1);
    store.close();
  });

  it('binds a task promotion to the reviewed node and destination without creating a card on a stale preview', () => {
    const { store, project } = fixture();
    const column = store.snapshot(project.id).columns[0]!;
    const draft = createWhiteboardNode(store, { projectId: project.id, title: 'Build a flow', description: 'Plan text',
      x: 10, y: 20, shape: 'step', planState: 'draft' });
    expect(() => previewWhiteboardTaskPromotion(store, { projectId: project.id, nodeId: draft.id, columnId: column.id }))
      .toThrow('Accept the Whiteboard draft');
    const accepted = acceptWhiteboardNodeDraft(store, { projectId: project.id, nodeId: draft.id, expectedUpdatedAt: draft.updatedAt });
    const before = store.snapshot(project.id).cards.length;
    const preview = previewWhiteboardTaskPromotion(store, { projectId: project.id, nodeId: draft.id, columnId: column.id });
    expect(preview).toMatchObject({ mode: 'create', cardId: null, title: 'Build a flow', description: 'Plan text',
      columnId: column.id, columnName: column.name, nodeUpdatedAt: accepted.updatedAt });
    expect(store.snapshot(project.id).cards).toHaveLength(before);
    expect(() => promoteWhiteboardNodeToCard(store, { projectId: project.id, nodeId: draft.id,
      columnId: column.id, expectedUpdatedAt: accepted.updatedAt })).toThrow('current preview');
    store.updateColumn({ id: column.id, name: 'Ready to plan' });
    expect(() => promoteWhiteboardNodeToCard(store, { projectId: project.id, nodeId: draft.id,
      columnId: column.id, expectedUpdatedAt: accepted.updatedAt, previewToken: preview.previewToken })).toThrow('changed since preview');
    expect(store.snapshot(project.id).cards).toHaveLength(before);
    expect(whiteboardSnapshot(store, project.id).nodes.find((item) => item.id === draft.id)).toMatchObject({ planState: 'accepted', reference: null });
    const fresh = previewWhiteboardTaskPromotion(store, { projectId: project.id, nodeId: draft.id, columnId: column.id });
    const card = promoteWhiteboardNodeToCard(store, { projectId: project.id, nodeId: draft.id,
      columnId: column.id, expectedUpdatedAt: fresh.nodeUpdatedAt, previewToken: fresh.previewToken });
    expect(card.columnId).toBe(column.id);
    expect(store.snapshot(project.id).cards).toHaveLength(before + 1);
    store.close();
  });

  it('retains the source idea when a deliberate sketch becomes a task', () => {
    const { store, file, project, card: unrelatedCard } = fixture();
    const columnId = store.snapshot(project.id).columns[0]!.id;
    const idea = saveIdea(store, { projectId: project.id, title: 'Rough thought', body: 'Explore a route', category: 'idea', turns: [] });
    expect(() => createWhiteboardNode(store, { projectId: project.id, title: idea.title, x: 0, y: 0,
      reference: { kind: 'idea', ideaId: idea.id } })).toThrow('must begin as a draft');
    const note = createWhiteboardNode(store, { projectId: project.id, title: idea.title, x: 0, y: 0,
      shape: 'note', reference: { kind: 'idea', ideaId: idea.id }, planState: 'draft' });
    expect(() => updateWhiteboardNode(store, { projectId: project.id, id: note.id,
      reference: null, expectedUpdatedAt: note.updatedAt })).toThrow('Promote the idea-sourced');
    expect(() => updateWhiteboardNode(store, { projectId: project.id, id: note.id,
      reference: { kind: 'card', cardId: unrelatedCard.id }, expectedUpdatedAt: note.updatedAt })).toThrow('Promote the idea-sourced');
    expect(store.db.prepare('SELECT card_id FROM ideas WHERE id = ?').get(idea.id)).toEqual({ card_id: null });
    expect(() => promoteWhiteboardNodeToCard(store, { projectId: project.id, nodeId: note.id, columnId, expectedUpdatedAt: note.updatedAt })).toThrow('Accept the Whiteboard draft');
    const task = updateWhiteboardNode(store, { projectId: project.id, id: note.id, title: 'Implement route', shape: 'step', expectedUpdatedAt: note.updatedAt });
    expect(() => promoteWhiteboardNodeToCard(store, { projectId: project.id, nodeId: task.id, columnId, expectedUpdatedAt: task.updatedAt })).toThrow('Accept the Whiteboard draft');
    const acceptedTask = acceptWhiteboardNodeDraft(store, { projectId: project.id, nodeId: task.id, expectedUpdatedAt: task.updatedAt });
    const preview = previewWhiteboardTaskPromotion(store, { projectId: project.id, nodeId: task.id, columnId });
    const card = promoteWhiteboardNodeToCard(store, { projectId: project.id, nodeId: task.id, columnId, expectedUpdatedAt: acceptedTask.updatedAt, previewToken: preview.previewToken });
    const linked = whiteboardSnapshot(store, project.id).nodes.find((item) => item.id === task.id);
    expect(linked).toMatchObject({ reference: { kind: 'card', cardId: card.id }, sourceIdeaId: idea.id, planState: 'accepted' });
    expect(() => updateWhiteboardNode(store, { projectId: project.id, id: task.id,
      reference: null, expectedUpdatedAt: linked!.updatedAt })).toThrow('Promote the idea-sourced');
    expect(() => updateWhiteboardNode(store, { projectId: project.id, id: task.id,
      reference: { kind: 'card', cardId: unrelatedCard.id }, expectedUpdatedAt: linked!.updatedAt })).toThrow('Promote the idea-sourced');
    expect(convertReviewedIdeaToCard(store, { projectId: project.id, ideaId: idea.id, columnId }).id).toBe(card.id);
    expect(createWhiteboardNode(store, { projectId: project.id, title: 'Retry placement', x: 700, y: 700,
      reference: { kind: 'idea', ideaId: idea.id } }).id).toBe(task.id);
    store.close();
    const reopened = new StudioStore(file);
    expect(whiteboardSnapshot(reopened, project.id).nodes.find((item) => item.id === task.id))
      .toMatchObject({ reference: { kind: 'card', cardId: card.id }, sourceIdeaId: idea.id });
    reopened.close();
  });

  it('promotes only an accepted idea-origin note and keeps manual start gates', () => {
    const { store, project } = fixture();
    const columnId = store.snapshot(project.id).columns[0]!.id;
    const idea = saveIdea(store, { projectId: project.id, title: 'Plan onboarding', body: 'Discuss first', category: 'idea', turns: [] });
    const draft = createWhiteboardNode(store, { projectId: project.id, title: idea.title, description: idea.body,
      x: 0, y: 0, shape: 'note', reference: { kind: 'idea', ideaId: idea.id }, planState: 'draft' });
    const ordinary = createWhiteboardNode(store, { projectId: project.id, title: 'Context only',
      x: 200, y: 0, shape: 'note' });
    expect(() => promoteWhiteboardNodeToCard(store, { projectId: project.id, nodeId: draft.id, columnId, expectedUpdatedAt: draft.updatedAt })).toThrow('Accept the Whiteboard draft');
    expect(() => promoteWhiteboardNodeToCard(store, { projectId: project.id, nodeId: ordinary.id, columnId, expectedUpdatedAt: ordinary.updatedAt })).toThrow('accepted idea note');
    const accepted = acceptWhiteboardNodeDraft(store, { projectId: project.id, nodeId: draft.id, expectedUpdatedAt: draft.updatedAt });
    store.saveProjectQueue({ projectId: project.id, state: 'running', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null });
    expect(() => promoteWhiteboardNodeToCard(store, { projectId: project.id, nodeId: accepted.id, columnId, expectedUpdatedAt: accepted.updatedAt })).toThrow('Pause the project queue');
    store.saveProjectQueue({ projectId: project.id, state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null });
    const agent = store.snapshot(project.id).agents[0]!;
    store.updateColumn({ id: columnId, agentId: agent.id, autoStart: true });
    expect(() => promoteWhiteboardNodeToCard(store, { projectId: project.id, nodeId: accepted.id, columnId, expectedUpdatedAt: accepted.updatedAt })).toThrow('without automatic agent start');
    store.updateColumn({ id: columnId, autoStart: false });
    const before = store.snapshot(project.id).cards.length;
    const preview = previewWhiteboardTaskPromotion(store, { projectId: project.id, nodeId: accepted.id, columnId });
    expect(preview.synthesisSources).toEqual([]);
    const card = promoteWhiteboardNodeToCard(store, { projectId: project.id, nodeId: accepted.id, columnId, expectedUpdatedAt: accepted.updatedAt, previewToken: preview.previewToken });
    expect(card).toMatchObject({ title: idea.title, description: idea.body });
    expect(whiteboardSnapshot(store, project.id).nodes.find((item) => item.id === accepted.id))
      .toMatchObject({ sourceIdeaId: idea.id, reference: { kind: 'card', cardId: card.id }, planState: 'accepted' });
    expect(store.db.prepare('SELECT card_id FROM ideas WHERE id = ?').get(idea.id)).toEqual({ card_id: card.id });
    expect(store.snapshot(project.id).cards).toHaveLength(before + 1);
    const linkedPreview = previewWhiteboardTaskPromotion(store, { projectId: project.id, nodeId: accepted.id, columnId });
    expect(linkedPreview).toMatchObject({ mode: 'link', cardId: card.id, sourceIdeaId: idea.id });
    expect(promoteWhiteboardNodeToCard(store, { projectId: project.id, nodeId: accepted.id, columnId, expectedUpdatedAt: linkedPreview.nodeUpdatedAt, previewToken: linkedPreview.previewToken }).id).toBe(card.id);
    store.close();
  });

  it('links Ideenraum conversion to a placed Whiteboard node without approving its draft', () => {
    const { store, file, project } = fixture();
    const columnId = store.snapshot(project.id).columns[0]!.id;
    const idea = saveIdea(store, { projectId: project.id, title: 'Collect feedback', body: 'Ask the team', category: 'idea', turns: [] });
    const placed = createWhiteboardNode(store, { projectId: project.id, title: idea.title, x: 0, y: 0,
      shape: 'note', reference: { kind: 'idea', ideaId: idea.id }, planState: 'draft' });
    const card = convertReviewedIdeaToCard(store, { projectId: project.id, ideaId: idea.id, columnId });
    const linked = whiteboardSnapshot(store, project.id).nodes.find((item) => item.id === placed.id)!;
    expect(linked).toMatchObject({ reference: { kind: 'card', cardId: card.id }, sourceIdeaId: idea.id, planState: 'draft' });
    const notes = () => whiteboardCardNotes(store, card.id);
    expect(notes().total).toBe(0);
    const accepted = acceptWhiteboardNodeDraft(store, { projectId: project.id, nodeId: placed.id, expectedUpdatedAt: linked.updatedAt });
    expect(accepted.planState).toBe('accepted');
    // The box says the same as its card, so there is still nothing to add.
    expect(notes().total).toBe(0);
    const added = updateWhiteboardNode(store, { projectId: project.id, id: placed.id, description: 'Start with the kitchen garden' });
    expect(notes().total).toBe(0);
    acceptWhiteboardNodeDraft(store, { projectId: project.id, nodeId: placed.id, expectedUpdatedAt: added.updatedAt });
    expect(notes().entries.join()).toContain('Start with the kitchen garden');
    expect(convertReviewedIdeaToCard(store, { projectId: project.id, ideaId: idea.id, columnId }).id).toBe(card.id);
    store.close();
    const reopened = new StudioStore(file);
    expect(whiteboardSnapshot(reopened, project.id).nodes.find((item) => item.id === placed.id))
      .toMatchObject({ reference: { kind: 'card', cardId: card.id }, sourceIdeaId: idea.id, planState: 'accepted' });
    reopened.close();
  });

  it('retains reviewed synthesis source IDs through a deliberate plan and canonical card', () => {
    const { store, file, project } = fixture();
    const columnId = store.snapshot(project.id).columns[0]!.id;
    const first = saveIdea(store, { projectId: project.id, title: 'Review layout', body: 'Check the first screen', category: 'idea', turns: [] });
    const second = saveIdea(store, { projectId: project.id, title: 'Review setup', body: 'Check the installation', category: 'idea', turns: [] });
    const firstSketch = createWhiteboardNode(store, { projectId: project.id, title: first.title, x: 80, y: 80,
      shape: 'note', reference: { kind: 'idea', ideaId: first.id }, planState: 'draft' });
    const selection = previewIdeaSelection(store, { projectId: project.id, ideaIds: [first.id, second.id] });
    const input = { projectId: project.id, ideaIds: [first.id, second.id], selectionPreviewToken: selection.previewToken,
      title: 'Review release', body: 'Combine both checks', category: 'idea' as const };
    const synthesis = previewIdeaSynthesis(store, input);
    const saved = saveIdeaSynthesis(store, { ...input, previewToken: synthesis.previewToken });
    const draft = createWhiteboardNode(store, { projectId: project.id, title: saved.title, description: saved.body,
      x: 0, y: 0, shape: 'note', reference: { kind: 'idea', ideaId: saved.id }, planState: 'draft' });
    const accepted = acceptWhiteboardNodeDraft(store, { projectId: project.id, nodeId: draft.id, expectedUpdatedAt: draft.updatedAt });
    const preview = previewWhiteboardTaskPromotion(store, { projectId: project.id, nodeId: accepted.id, columnId });
    expect(preview.synthesisSources).toEqual([
      { id: first.id, title: first.title, reviewedUpdatedAt: first.updatedAt, currentUpdatedAt: first.updatedAt, currentDisposition: 'open' },
      { id: second.id, title: second.title, reviewedUpdatedAt: second.updatedAt, currentUpdatedAt: second.updatedAt, currentDisposition: 'open' },
    ]);
    const card = promoteWhiteboardNodeToCard(store, { projectId: project.id, nodeId: accepted.id, columnId,
      expectedUpdatedAt: accepted.updatedAt, previewToken: preview.previewToken });
    expect(store.snapshot(project.id).cards.filter((item) => item.id === card.id)).toHaveLength(1);
    expect(whiteboardSnapshot(store, project.id).nodes.find((item) => item.id === draft.id))
      .toMatchObject({ reference: { kind: 'card', cardId: card.id }, sourceIdeaId: saved.id, planState: 'accepted' });
    store.close();
    const reopened = new StudioStore(file);
    expect(listIdeas(reopened, project.id).find((item) => item.id === saved.id)?.synthesisSources).toEqual([
      { id: first.id, title: first.title, reviewedUpdatedAt: first.updatedAt },
      { id: second.id, title: second.title, reviewedUpdatedAt: second.updatedAt },
    ]);
    expect(listIdeas(reopened, project.id).filter((item) => item.id === first.id || item.id === second.id)
      .every((item) => item.cardId === card.id && !item.acceptedPlanNodeId && item.updatedAt === (item.id === first.id ? first.updatedAt : second.updatedAt))).toBe(true);
    expect(whiteboardSnapshot(reopened, project.id).nodes.find((item) => item.id === draft.id)?.reference)
      .toEqual({ kind: 'card', cardId: card.id });
    expect(whiteboardSnapshot(reopened, project.id).nodes.find((item) => item.id === firstSketch.id))
      .toMatchObject({ reference: { kind: 'card', cardId: card.id }, sourceIdeaId: first.id, planState: 'draft' });
    reopened.close();
  });

  it('rejects a stale synthesis source preview and leaves changed originals open on fresh Whiteboard promotion', () => {
    const { store, project } = fixture();
    const columnId = store.snapshot(project.id).columns[0]!.id;
    const first = saveIdea(store, { projectId: project.id, title: 'Review layout', body: 'Original content', category: 'idea', turns: [] });
    const second = saveIdea(store, { projectId: project.id, title: 'Review setup', body: 'Check install', category: 'idea', turns: [] });
    const selection = previewIdeaSelection(store, { projectId: project.id, ideaIds: [first.id, second.id] });
    const input = { projectId: project.id, ideaIds: [first.id, second.id], selectionPreviewToken: selection.previewToken,
      title: 'Review release', body: 'One deliberate task', category: 'idea' as const };
    const synthesis = previewIdeaSynthesis(store, input);
    const saved = saveIdeaSynthesis(store, { ...input, previewToken: synthesis.previewToken });
    const draft = createWhiteboardNode(store, { projectId: project.id, title: saved.title, x: 0, y: 0,
      shape: 'note', reference: { kind: 'idea', ideaId: saved.id }, planState: 'draft' });
    const accepted = acceptWhiteboardNodeDraft(store, { projectId: project.id, nodeId: draft.id, expectedUpdatedAt: draft.updatedAt });
    const preview = previewWhiteboardTaskPromotion(store, { projectId: project.id, nodeId: accepted.id, columnId });
    const changed = saveIdea(store, { projectId: project.id, id: second.id, title: second.title, body: 'Changed content', category: 'idea', turns: [] });
    expect(() => promoteWhiteboardNodeToCard(store, { projectId: project.id, nodeId: accepted.id, columnId,
      expectedUpdatedAt: accepted.updatedAt, previewToken: preview.previewToken })).toThrow('changed since preview');
    expect(store.snapshot(project.id).cards).toHaveLength(1);
    const fresh = previewWhiteboardTaskPromotion(store, { projectId: project.id, nodeId: accepted.id, columnId });
    expect(fresh.synthesisSources?.map((source) => source.currentDisposition)).toEqual(['open', 'open']);
    expect(fresh.synthesisSources?.[1]?.currentUpdatedAt).toBe(changed.updatedAt);
    const card = promoteWhiteboardNodeToCard(store, { projectId: project.id, nodeId: accepted.id, columnId,
      expectedUpdatedAt: accepted.updatedAt, previewToken: fresh.previewToken });
    const current = listIdeas(store, project.id);
    expect(current.find((item) => item.id === first.id)).toMatchObject({ cardId: card.id, updatedAt: first.updatedAt, body: first.body });
    expect(current.find((item) => item.id === second.id)).toMatchObject({ cardId: null, updatedAt: changed.updatedAt, body: changed.body });
    store.close();
  });

  it('links a later Whiteboard placement when its idea was converted earlier', () => {
    const { store, project } = fixture();
    const columnId = store.snapshot(project.id).columns[0]!.id;
    const idea = saveIdea(store, { projectId: project.id, title: 'Existing task', body: 'Keep one card', category: 'idea', turns: [] });
    const card = convertReviewedIdeaToCard(store, { projectId: project.id, ideaId: idea.id, columnId });
    const placed = createWhiteboardNode(store, { projectId: project.id, title: idea.title, x: 0, y: 0,
      reference: { kind: 'idea', ideaId: idea.id }, planState: 'draft' });
    expect(placed).toMatchObject({ reference: { kind: 'card', cardId: card.id }, sourceIdeaId: idea.id, planState: 'draft' });
    expect(convertReviewedIdeaToCard(store, { projectId: project.id, ideaId: idea.id, columnId }).id).toBe(card.id);
    expect(whiteboardSnapshot(store, project.id).nodes.find((item) => item.id === placed.id))
      .toMatchObject({ reference: { kind: 'card', cardId: card.id }, sourceIdeaId: idea.id, planState: 'draft' });
    store.close();
  });

  it('accepts a draft connection only after both endpoint boxes are accepted', () => {
    const { store, file, project } = fixture();
    const one = createWhiteboardNode(store, { projectId: project.id, title: 'Start', x: 0, y: 0, planState: 'draft' });
    const two = createWhiteboardNode(store, { projectId: project.id, title: 'End', x: 250, y: 0, planState: 'draft' });
    expect(() => createWhiteboardEdge(store, { projectId: project.id, sourceId: one.id, targetId: two.id })).toThrow('accepted Whiteboard boxes');
    const connection = createWhiteboardEdge(store, { projectId: project.id, sourceId: one.id, targetId: two.id, planState: 'draft' });
    expect(connection.planState).toBe('draft');
    expect(() => acceptWhiteboardEdgeDraft(store, { projectId: project.id, edgeId: connection.id, expectedUpdatedAt: connection.updatedAt })).toThrow('Accept both');
    acceptWhiteboardNodeDraft(store, { projectId: project.id, nodeId: one.id, expectedUpdatedAt: one.updatedAt });
    acceptWhiteboardNodeDraft(store, { projectId: project.id, nodeId: two.id, expectedUpdatedAt: two.updatedAt });
    expect(() => acceptWhiteboardEdgeDraft(store, { projectId: project.id, edgeId: connection.id, expectedUpdatedAt: 'stale' })).toThrow('changed');
    const accepted = acceptWhiteboardEdgeDraft(store, { projectId: project.id, edgeId: connection.id, expectedUpdatedAt: connection.updatedAt });
    expect(accepted.planState).toBe('accepted');
    store.close();
    const reopened = new StudioStore(file);
    expect(whiteboardSnapshot(reopened, project.id).edges[0]?.planState).toBe('accepted');
    reopened.close();
  });
  it('migrates saved legacy connections to neutral line styles without changing their links', () => {
    const root = mkdtempSync(join(tmpdir(), 'branchloom-whiteboard-old-edge-'));
    roots.push(root);
    const file = join(root, 'legacy.sqlite');
    const legacy = new Database(file);
    legacy.exec(`
      CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, path TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL);
      CREATE TABLE whiteboard_nodes (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        title TEXT NOT NULL, description TEXT NOT NULL, x REAL NOT NULL, y REAL NOT NULL, reference_kind TEXT,
        card_id TEXT, folder_path TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE whiteboard_edges (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        source_id TEXT NOT NULL REFERENCES whiteboard_nodes(id) ON DELETE CASCADE,
        target_id TEXT NOT NULL REFERENCES whiteboard_nodes(id) ON DELETE CASCADE,
        label TEXT NOT NULL, created_at TEXT NOT NULL, UNIQUE(project_id, source_id, target_id));
    `);
    const stamp = '2026-01-01T00:00:00.000Z';
    legacy.prepare('INSERT INTO projects VALUES (?, ?, ?, ?)').run('project', 'Old project', root, stamp);
    const insertNode = legacy.prepare('INSERT INTO whiteboard_nodes VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    insertNode.run('one', 'project', 'One', '', 0, 0, null, null, null, stamp, stamp);
    insertNode.run('two', 'project', 'Two', '', 200, 0, null, null, null, stamp, stamp);
    legacy.prepare('INSERT INTO whiteboard_edges VALUES (?, ?, ?, ?, ?, ?)').run('link', 'project', 'one', 'two', 'old link', stamp);
    legacy.close();
    const store = new StudioStore(file);
    expect(store.db.prepare('SELECT plan_state AS planState FROM whiteboard_nodes WHERE id = ?').get('one'))
      .toEqual({ planState: 'accepted' });
    expect(store.db.prepare('SELECT content_kind AS contentKind, checklist_json AS checklistJson FROM whiteboard_nodes WHERE id = ?').get('one'))
      .toEqual({ contentKind: 'plain', checklistJson: '[]' });
    expect(store.db.prepare('SELECT plan_state AS planState FROM whiteboard_edges WHERE id = ?').get('link'))
      .toEqual({ planState: 'accepted' });
    expect(whiteboardSnapshot(store, 'project').edges[0]).toMatchObject({ id: 'link', sourceId: 'one', targetId: 'two', lineStyle: 'solid', endMarker: 'none', updatedAt: stamp });
    const changed = updateWhiteboardEdge(store, { projectId: 'project', id: 'link', lineStyle: 'dashed', endMarker: 'arrow', expectedUpdatedAt: stamp });
    expect(changed).toMatchObject({ label: 'old link', lineStyle: 'dashed', endMarker: 'arrow' });
    const migratedIdea = saveIdea(store, { projectId: 'project', title: 'Legacy thought', body: 'Context', category: 'idea', turns: [] });
    const ideaNode = createWhiteboardNode(store, { projectId: 'project', title: migratedIdea.title, x: 500, y: 0,
      reference: { kind: 'idea', ideaId: migratedIdea.id }, planState: 'draft' });
    expect(ideaNode).toMatchObject({ sourceIdeaId: migratedIdea.id, reference: { kind: 'idea', ideaId: migratedIdea.id } });
    store.close();
    const reopened = new StudioStore(file);
    expect(whiteboardSnapshot(reopened, 'project').edges[0]).toMatchObject({ id: 'link', lineStyle: 'dashed', endMarker: 'arrow' });
    expect(whiteboardSnapshot(reopened, 'project').nodes.find((item) => item.id === ideaNode.id)?.sourceIdeaId).toBe(migratedIdea.id);
    reopened.close();
  });

  it('validates connection appearance and rejects stale or cross-project edits', () => {
    const { store, project } = fixture();
    const otherRoot = mkdtempSync(join(tmpdir(), 'branchloom-whiteboard-other-edge-'));
    roots.push(otherRoot);
    const other = store.createProject({ name: 'Other project', path: otherRoot });
    const one = createWhiteboardNode(store, { projectId: project.id, title: 'One', x: 0, y: 0 });
    const two = createWhiteboardNode(store, { projectId: project.id, title: 'Two', x: 200, y: 0 });
    expect(() => createWhiteboardEdge(store, { projectId: project.id, sourceId: one.id, targetId: two.id, lineStyle: 'invalid' as never })).toThrow('Linienstil');
    expect(() => createWhiteboardEdge(store, { projectId: project.id, sourceId: one.id, targetId: two.id, endMarker: 'invalid' as never })).toThrow('Pfeilende');
    const link = createWhiteboardEdge(store, { projectId: project.id, sourceId: one.id, targetId: two.id, lineStyle: 'dashed', endMarker: 'arrow' });
    expect(link).toMatchObject({ lineStyle: 'dashed', endMarker: 'arrow' });
    expect(() => updateWhiteboardEdge(store, { projectId: other.id, id: link.id, lineStyle: 'solid' })).toThrow('nicht gefunden');
    expect(() => updateWhiteboardEdge(store, { projectId: project.id, id: link.id, lineStyle: 'invalid' as never })).toThrow('Linienstil');
    expect(() => updateWhiteboardEdge(store, { projectId: project.id, id: link.id, endMarker: 'invalid' as never })).toThrow('Pfeilende');
    const changed = updateWhiteboardEdge(store, { projectId: project.id, id: link.id, lineStyle: 'solid', endMarker: 'none', label: 'explains', expectedUpdatedAt: link.updatedAt });
    expect(changed).toMatchObject({ label: 'explains', lineStyle: 'solid', endMarker: 'none' });
    expect(() => updateWhiteboardEdge(store, { projectId: project.id, id: link.id, lineStyle: 'dashed', expectedUpdatedAt: link.updatedAt })).toThrow('seit dem Entwurf');
    store.close();
  });

  it('adds the default shape to boxes saved before the shape palette', () => {
    const root = mkdtempSync(join(tmpdir(), 'branchloom-whiteboard-old-shape-'));
    roots.push(root);
    const file = join(root, 'legacy.sqlite');
    const legacy = new Database(file);
    legacy.exec(`
      CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, path TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL);
      CREATE TABLE whiteboard_nodes (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        title TEXT NOT NULL, description TEXT NOT NULL, x REAL NOT NULL, y REAL NOT NULL, reference_kind TEXT,
        card_id TEXT, folder_path TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    `);
    const stamp = '2026-01-01T00:00:00.000Z';
    legacy.prepare('INSERT INTO projects VALUES (?, ?, ?, ?)').run('project', 'Old project', root, stamp);
    legacy.prepare('INSERT INTO whiteboard_nodes VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run('old-box', 'project', 'Saved box', '', 0, 0, null, null, null, stamp, stamp);
    legacy.close();
    const store = new StudioStore(file);
    expect(whiteboardSnapshot(store, 'project').nodes[0]).toMatchObject({ id: 'old-box', shape: 'card', width: null, height: null });
    expect(updateWhiteboardNode(store, { projectId: 'project', id: 'old-box', shape: 'decision' }).shape).toBe('decision');
    store.close();
  });

  it('persists visual node shapes, updates them, and rejects invalid values', () => {
    const { store, file, project } = fixture();
    const decision = createWhiteboardNode(store, { projectId: project.id, title: 'Choose route', x: 10, y: 20, shape: 'decision' });
    const ordinary = createWhiteboardNode(store, { projectId: project.id, title: 'Context', x: 30, y: 40 });
    expect(decision.shape).toBe('decision');
    expect(ordinary.shape).toBe('card');
    expect(() => createWhiteboardNode(store, { projectId: project.id, title: 'Invalid', x: 0, y: 0, shape: 'hexagon' as never })).toThrow('Form');
    expect(() => updateWhiteboardNode(store, { projectId: project.id, id: decision.id, shape: 'hexagon' as never })).toThrow('Form');
    expect(updateWhiteboardNode(store, { projectId: project.id, id: decision.id, shape: 'step' }).shape).toBe('step');
    store.close();
    const reopened = new StudioStore(file);
    expect(whiteboardSnapshot(reopened, project.id).nodes.map(({ shape }) => shape).sort()).toEqual(['card', 'step']);
    reopened.close();
  });

  it('keeps legacy auto-size and persists bounded geometry only after an explicit update', () => {
    const { store, file, project } = fixture();
    const node = createWhiteboardNode(store, { projectId: project.id, title: 'Resizable', x: 20, y: 30 });
    expect(node).toMatchObject({ width: null, height: null });
    expect(() => updateWhiteboardNode(store, { projectId: project.id, id: node.id, width: 50, expectedUpdatedAt: node.updatedAt })).toThrow('Größe');
    expect(() => updateWhiteboardNode(store, { projectId: project.id, id: node.id, height: 701, expectedUpdatedAt: node.updatedAt })).toThrow('Größe');
    expect(whiteboardSnapshot(store, project.id).nodes[0]).toMatchObject({ width: null, height: null });
    const sized = updateWhiteboardNode(store, { projectId: project.id, id: node.id, x: 25, y: 35, width: 320, height: 160, expectedUpdatedAt: node.updatedAt });
    expect(sized).toMatchObject({ x: 25, y: 35, width: 320, height: 160 });
    expect(() => updateWhiteboardNode(store, { projectId: project.id, id: node.id, width: 400, expectedUpdatedAt: node.updatedAt })).toThrow('seit dem Entwurf');
    store.close();
    const reopened = new StudioStore(file);
    expect(whiteboardSnapshot(reopened, project.id).nodes[0]).toMatchObject({ width: 320, height: 160 });
    expect(updateWhiteboardNode(reopened, { projectId: project.id, id: node.id, width: null }).width).toBeNull();
    reopened.close();
  });

  it('adds the asset library to databases whose old shape column rejects new values', () => {
    const root = mkdtempSync(join(tmpdir(), 'branchloom-whiteboard-asset-migration-'));
    roots.push(root);
    const file = join(root, 'legacy.sqlite');
    const legacy = new Database(file);
    legacy.exec(`
      CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, path TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL);
      CREATE TABLE whiteboard_nodes (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        title TEXT NOT NULL, description TEXT NOT NULL, x REAL NOT NULL, y REAL NOT NULL,
        shape TEXT NOT NULL DEFAULT 'card' CHECK (shape IN ('card', 'step', 'decision')),
        reference_kind TEXT, card_id TEXT, folder_path TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    `);
    const stamp = '2026-01-01T00:00:00.000Z';
    legacy.prepare('INSERT INTO projects VALUES (?, ?, ?, ?)').run('project', 'Old project', root, stamp);
    legacy.prepare('INSERT INTO whiteboard_nodes VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run('old-step', 'project', 'Old process', '', 0, 0, 'step', null, null, null, stamp, stamp);
    legacy.close();

    const store = new StudioStore(file);
    expect(whiteboardSnapshot(store, 'project').nodes[0]?.shape).toBe('step');
    const shapes = ['terminator', 'document', 'data', 'note', 'text'] as const;
    const created = shapes.map((shape, index) => createWhiteboardNode(store, { projectId: 'project', title: shape, x: index * 250, y: 0, shape }));
    for (const item of created) {
      const row = store.db.prepare('SELECT shape, visual_kind FROM whiteboard_nodes WHERE id = ?').get(item.id) as { shape: string; visual_kind: string };
      expect(row).toEqual({ shape: 'card', visual_kind: item.shape });
    }
    expect(updateWhiteboardNode(store, { projectId: 'project', id: created[0].id, shape: 'decision' }).shape).toBe('decision');
    expect(updateWhiteboardNode(store, { projectId: 'project', id: created[1].id, title: 'Renamed' }).shape).toBe('document');
    store.close();

    const reopened = new StudioStore(file);
    const nodes = whiteboardSnapshot(reopened, 'project').nodes;
    expect(nodes.find((item) => item.id === 'old-step')?.shape).toBe('step');
    expect(nodes.find((item) => item.id === created[0].id)?.shape).toBe('decision');
    expect(nodes.find((item) => item.id === created[1].id)).toMatchObject({ title: 'Renamed', shape: 'document' });
    expect(new Set(nodes.map((item) => item.shape))).toEqual(new Set(['step', 'decision', 'document', 'data', 'note', 'text']));
    reopened.close();
  });

  it('persists boxes, real folder links, card links and edges after restart', () => {
    const { store, file, project, card } = fixture();
    const folder = createWhiteboardNode(store, { projectId: project.id, title: 'Renderer', description: 'UI ownership', x: 13.1234, y: -20, reference: { kind: 'folder', path: 'src/renderer' } });
    const task = createWhiteboardNode(store, { projectId: project.id, title: 'Canvas card', x: 250, y: 10, reference: { kind: 'card', cardId: card.id } });
    const edge = createWhiteboardEdge(store, { projectId: project.id, sourceId: folder.id, targetId: task.id, label: 'contains' });
    expect(folder).toMatchObject({ x: 13.12, reference: { kind: 'folder', path: join('src', 'renderer') } });
    expect(whiteboardSnapshot(store, project.id).edges[0]).toEqual(edge);
    store.close();
    const reopened = new StudioStore(file);
    expect(whiteboardSnapshot(reopened, project.id).nodes).toHaveLength(2);
    expect(whiteboardSnapshot(reopened, project.id).edges[0]?.targetId).toBe(task.id);
    expect(() => updateWhiteboardNode(reopened, { projectId: project.id, id: task.id, title: 'Changed title' })).toThrow('on the Board');
    reopened.updateCard({ id: card.id, title: 'Changed title' });
    updateWhiteboardNode(reopened, { projectId: project.id, id: task.id, x: 300 });
    expect(whiteboardSnapshot(reopened, project.id).nodes.find((item) => item.id === task.id)).toMatchObject({ x: 300, title: 'Changed title', reference: { kind: 'card', cardId: card.id }, linkedTask: { cardId: card.id, columnId: card.columnId, archived: false } });
    deleteWhiteboardEdge(reopened, { projectId: project.id, id: edge.id });
    deleteWhiteboardNode(reopened, { projectId: project.id, id: folder.id });
    expect(whiteboardSnapshot(reopened, project.id)).toMatchObject({ nodes: [{ id: task.id }], edges: [] });
    reopened.close();
  });

  it('rejects cross-project card and edge references, duplicate connections, invalid positions and escaping folders', () => {
    const { store, project, card } = fixture();
    const secondRoot = mkdtempSync(join(tmpdir(), 'branchloom-whiteboard-other-'));
    roots.push(secondRoot);
    const second = store.createProject({ name: 'Other', path: secondRoot });
    const one = createWhiteboardNode(store, { projectId: project.id, title: 'One', x: 0, y: 0 });
    const two = createWhiteboardNode(store, { projectId: project.id, title: 'Two', x: 100, y: 0 });
    const other = createWhiteboardNode(store, { projectId: second.id, title: 'Other', x: 0, y: 0 });
    expect(() => createWhiteboardNode(store, { projectId: second.id, title: 'Invalid', x: 0, y: 0, reference: { kind: 'card', cardId: card.id } })).toThrow('Karte gehört nicht');
    expect(() => createWhiteboardNode(store, { projectId: project.id, title: 'Invalid', x: 0, y: 0, reference: { kind: 'folder', path: '..' } })).toThrow('außerhalb');
    expect(() => createWhiteboardNode(store, { projectId: project.id, title: 'Invalid', x: Number.NaN, y: 0 })).toThrow('Position');
    expect(() => createWhiteboardEdge(store, { projectId: project.id, sourceId: one.id, targetId: other.id })).toThrow('Projektgrenze');
    expect(() => createWhiteboardEdge(store, { projectId: project.id, sourceId: one.id, targetId: one.id })).toThrow('selbst');
    createWhiteboardEdge(store, { projectId: project.id, sourceId: one.id, targetId: two.id });
    expect(() => createWhiteboardEdge(store, { projectId: project.id, sourceId: one.id, targetId: two.id })).toThrow('existiert bereits');
    expect(whiteboardSnapshot(store, second.id).edges).toEqual([]);
    const ownEdge = whiteboardSnapshot(store, project.id).edges[0]!;
    expect(() => updateWhiteboardNode(store, { projectId: second.id, id: one.id, title: 'Tampered' })).toThrow('nicht zu diesem Projekt');
    expect(() => deleteWhiteboardNode(store, { projectId: second.id, id: one.id })).toThrow('nicht zu diesem Projekt');
    expect(() => deleteWhiteboardEdge(store, { projectId: second.id, id: ownEdge.id })).toThrow('nicht gefunden');
    expect(new Set(whiteboardSnapshot(store, project.id).nodes.map((item) => item.id))).toEqual(new Set([one.id, two.id]));
    expect(whiteboardSnapshot(store, project.id).edges).toMatchObject([{ id: ownEdge.id }]);
    store.close();
  });

  it('removes linked edges with a box and clears references to deleted cards', () => {
    const { store, project, card } = fixture();
    const one = createWhiteboardNode(store, { projectId: project.id, title: 'Card', x: 0, y: 0, reference: { kind: 'card', cardId: card.id } });
    const two = createWhiteboardNode(store, { projectId: project.id, title: 'Second', x: 100, y: 0 });
    createWhiteboardEdge(store, { projectId: project.id, sourceId: one.id, targetId: two.id });
    store.db.prepare('DELETE FROM cards WHERE id = ?').run(card.id);
    expect(whiteboardSnapshot(store, project.id).nodes.find((item) => item.id === one.id)?.reference).toBeNull();
    updateWhiteboardNode(store, { projectId: project.id, id: one.id, y: 40 });
    deleteWhiteboardNode(store, { projectId: project.id, id: one.id });
    expect(whiteboardSnapshot(store, project.id).edges).toEqual([]);
    store.close();
  });

  it('bounds large project graphs before creation or rendering', () => {
    const { store, project } = fixture();
    const stamp = new Date().toISOString();
    const insertNode = store.db.prepare('INSERT INTO whiteboard_nodes (id, project_id, title, description, x, y, reference_kind, card_id, folder_path, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?, ?)');
    store.db.transaction(() => {
      for (let index = 0; index < MAX_WHITEBOARD_NODES; index++) insertNode.run(`node-${index}`, project.id, `Box ${index}`, '', index, 0, stamp, stamp);
    })();
    expect(whiteboardSnapshot(store, project.id).nodes).toHaveLength(MAX_WHITEBOARD_NODES);
    expect(() => createWhiteboardNode(store, { projectId: project.id, title: 'One too many', x: 0, y: 0 })).toThrow('Maximal 500');
    const insertEdge = store.db.prepare('INSERT INTO whiteboard_edges (id, project_id, source_id, target_id, label, created_at) VALUES (?, ?, ?, ?, ?, ?)');
    store.db.transaction(() => {
      for (let index = 0; index < MAX_WHITEBOARD_EDGES; index++) insertEdge.run(`edge-${index}`, project.id, `node-${index % 500}`, `node-${(index % 500 + Math.floor(index / 500) + 1) % 500}`, '', stamp);
    })();
    expect(whiteboardSnapshot(store, project.id).edges).toHaveLength(MAX_WHITEBOARD_EDGES);
    expect(() => createWhiteboardEdge(store, { projectId: project.id, sourceId: 'node-0', targetId: 'node-3' })).toThrow('Maximal 1000');
    store.db.prepare('DELETE FROM whiteboard_edges WHERE id = ?').run('edge-999');
    insertEdge.run('edge-extra-a', project.id, 'node-0', 'node-3', '', stamp);
    insertEdge.run('edge-extra-b', project.id, 'node-0', 'node-4', '', stamp);
    expect(() => whiteboardSnapshot(store, project.id)).toThrow('Anzeige-Limit');
    store.close();
  });
});
