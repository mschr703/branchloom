import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StudioStore } from '../../src/main/store';
import { addCardContextReferenceFromWhiteboardNode, cardContextCandidateFromWhiteboardNode, cardContextReferences, previewCardContextReference } from '../../src/main/card-context';
import { acceptWhiteboardNodeDraft, createWhiteboardNode, deleteWhiteboardNode, updateWhiteboardNode } from '../../src/main/whiteboard';

const roots: string[] = [];
const stores: StudioStore[] = [];
afterEach(() => {
  for (const store of stores.splice(0)) if (store.db.open) store.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-wb-context-')); roots.push(root);
  const repo = join(root, 'repo'); mkdirSync(join(repo, 'docs'), { recursive: true });
  writeFileSync(join(repo, 'docs', 'guide.md'), '# Synthetic guide');
  writeFileSync(join(repo, 'docs', 'other.md'), '# Other synthetic file');
  const file = join(root, 'studio.sqlite');
  const store = new StudioStore(file);
  stores.push(store);
  const project = store.createProject({ name: 'Synthetic Whiteboard context', path: repo });
  const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title: 'Context card' });
  const node = createWhiteboardNode(store, { projectId: project.id, title: 'Guide box', x: 0, y: 0, reference: { kind: 'file', path: 'docs/guide.md' } });
  return { root, repo, file, store, project, card, node };
}

describe('Whiteboard file to card context', () => {
  it('rejects draft file and folder sources until explicit plan acceptance', () => {
    const { store, project, card } = fixture();
    for (const reference of [{ kind: 'file', path: 'docs/guide.md' }, { kind: 'folder', path: 'docs' }] as const) {
      const draft = createWhiteboardNode(store, { projectId: project.id, title: 'Unapproved source', x: 0, y: 0,
        reference, planState: 'draft' });
      expect(() => cardContextCandidateFromWhiteboardNode(store, { cardId: card.id, nodeId: draft.id })).toThrow('Accept the Whiteboard draft');
      expect(() => addCardContextReferenceFromWhiteboardNode(store, { cardId: card.id, nodeId: draft.id,
        expectedKind: reference.kind, expectedTarget: reference.path })).toThrow('Accept the Whiteboard draft');
      expect(cardContextReferences(store, card.id)).toEqual([]);
      const accepted = acceptWhiteboardNodeDraft(store, { projectId: project.id, nodeId: draft.id, expectedUpdatedAt: draft.updatedAt });
      expect(accepted.planState).toBe('accepted');
      expect(cardContextCandidateFromWhiteboardNode(store, { cardId: card.id, nodeId: draft.id }))
        .toEqual({ kind: reference.kind, target: reference.path });
    }
    store.close();
  });
  it('prepares only a draft, then explicitly stores a project file across restart', () => {
    const { store, file, card, node } = fixture();
    const target = cardContextCandidateFromWhiteboardNode(store, { cardId: card.id, nodeId: node.id });
    expect(target).toEqual({ kind: 'file', target: 'docs/guide.md' });
    expect(cardContextReferences(store, card.id)).toEqual([]);
    expect(addCardContextReferenceFromWhiteboardNode(store, { cardId: card.id, nodeId: node.id, expectedKind: target.kind, expectedTarget: target.target }))
      .toMatchObject([{ kind: 'file', target: 'docs/guide.md', available: true }]);
    expect(() => addCardContextReferenceFromWhiteboardNode(store, { cardId: card.id, nodeId: node.id, expectedKind: target.kind, expectedTarget: target.target })).toThrow('bereits');
    store.close();
    const reopened = new StudioStore(file); stores.push(reopened);
    expect(cardContextReferences(reopened, card.id)).toMatchObject([{ target: 'docs/guide.md', available: true }]);
    reopened.close();
  });

  it('rejects foreign, unlinked and archived sources', () => {
    const { store, root, project, card, node } = fixture();
    const otherRepo = join(root, 'other-repo'); mkdirSync(otherRepo);
    writeFileSync(join(otherRepo, 'foreign.md'), 'Synthetic foreign file');
    const otherProject = store.createProject({ name: 'Other project', path: otherRepo });
    const foreignNode = createWhiteboardNode(store, { projectId: otherProject.id, title: 'Foreign', x: 0, y: 0, reference: { kind: 'file', path: 'foreign.md' } });
    const folder = createWhiteboardNode(store, { projectId: project.id, title: 'Folder', x: 0, y: 0, reference: { kind: 'folder', path: 'docs' } });
    const empty = createWhiteboardNode(store, { projectId: project.id, title: 'Empty', x: 0, y: 0 });
    expect(() => cardContextCandidateFromWhiteboardNode(store, { cardId: card.id, nodeId: foreignNode.id })).toThrow('anderen Projekt');
    expect(cardContextCandidateFromWhiteboardNode(store, { cardId: card.id, nodeId: folder.id })).toEqual({ kind: 'folder', target: 'docs' });
    expect(() => cardContextCandidateFromWhiteboardNode(store, { cardId: card.id, nodeId: empty.id })).toThrow('keine gespeicherte Datei- oder Ordnerverknüpfung');
    store.setCardArchived({ id: card.id, archived: true });
    expect(() => cardContextCandidateFromWhiteboardNode(store, { cardId: card.id, nodeId: node.id })).toThrow('Archivierte');
    expect(cardContextReferences(store, card.id)).toEqual([]);
    store.close();
  });

  it('rejects changed or deleted boxes and missing or escaping paths at confirmation', () => {
    const { store, repo, root, project, card, node } = fixture();
    const target = cardContextCandidateFromWhiteboardNode(store, { cardId: card.id, nodeId: node.id });
    const changed = updateWhiteboardNode(store, { projectId: project.id, id: node.id, reference: { kind: 'file', path: 'docs/other.md' } });
    expect(() => addCardContextReferenceFromWhiteboardNode(store, { cardId: card.id, nodeId: node.id, expectedKind: target.kind, expectedTarget: target.target })).toThrow('Accept the Whiteboard draft');
    acceptWhiteboardNodeDraft(store, { projectId: project.id, nodeId: node.id, expectedUpdatedAt: changed.updatedAt });
    expect(() => addCardContextReferenceFromWhiteboardNode(store, { cardId: card.id, nodeId: node.id, expectedKind: target.kind, expectedTarget: target.target })).toThrow('geändert');
    expect(cardContextReferences(store, card.id)).toEqual([]);
    rmSync(join(repo, 'docs', 'other.md'));
    expect(() => cardContextCandidateFromWhiteboardNode(store, { cardId: card.id, nodeId: node.id })).toThrow('nicht gefunden');
    writeFileSync(join(root, 'outside.md'), 'Outside synthetic file');
    store.db.prepare('UPDATE whiteboard_nodes SET folder_path = ? WHERE id = ?').run('../outside.md', node.id);
    expect(() => cardContextCandidateFromWhiteboardNode(store, { cardId: card.id, nodeId: node.id })).toThrow('außerhalb');
    deleteWhiteboardNode(store, { projectId: project.id, id: node.id });
    expect(() => addCardContextReferenceFromWhiteboardNode(store, { cardId: card.id, nodeId: node.id, expectedKind: target.kind, expectedTarget: target.target })).toThrow('entfernt');
    expect(cardContextReferences(store, card.id)).toEqual([]);
    store.close();
  });

  it('stores a confirmed folder reference without reading its contents and keeps it after restart', () => {
    const { store, project, card, file } = fixture();
    const folder = createWhiteboardNode(store, { projectId: project.id, title: 'Docs', x: 0, y: 0, reference: { kind: 'folder', path: 'docs' } });
    const candidate = cardContextCandidateFromWhiteboardNode(store, { cardId: card.id, nodeId: folder.id });
    expect(candidate).toEqual({ kind: 'folder', target: 'docs' });
    expect(cardContextReferences(store, card.id)).toEqual([]);
    const [reference] = addCardContextReferenceFromWhiteboardNode(store, { cardId: card.id, nodeId: folder.id, expectedKind: 'folder', expectedTarget: 'docs' });
    expect(reference).toMatchObject({ kind: 'folder', target: 'docs', available: true });
    expect(previewCardContextReference(store, { cardId: card.id, referenceId: reference!.id })).toMatchObject({ kind: 'folder', text: null, truncated: false, note: expect.stringContaining('nicht gelesen') });
    store.close();
    const reopened = new StudioStore(file); stores.push(reopened);
    expect(cardContextReferences(reopened, card.id)).toMatchObject([{ kind: 'folder', target: 'docs', available: true }]);
    reopened.close();
  });

  it('rejects a folder changed to a file, a missing folder and an escaping folder', () => {
    const { store, project, card, repo, root } = fixture();
    const folder = createWhiteboardNode(store, { projectId: project.id, title: 'Docs', x: 0, y: 0, reference: { kind: 'folder', path: 'docs' } });
    const candidate = cardContextCandidateFromWhiteboardNode(store, { cardId: card.id, nodeId: folder.id });
    const changed = updateWhiteboardNode(store, { projectId: project.id, id: folder.id, reference: { kind: 'file', path: 'docs/guide.md' } });
    expect(() => addCardContextReferenceFromWhiteboardNode(store, { cardId: card.id, nodeId: folder.id, expectedKind: candidate.kind, expectedTarget: candidate.target })).toThrow('Accept the Whiteboard draft');
    acceptWhiteboardNodeDraft(store, { projectId: project.id, nodeId: folder.id, expectedUpdatedAt: changed.updatedAt });
    expect(() => addCardContextReferenceFromWhiteboardNode(store, { cardId: card.id, nodeId: folder.id, expectedKind: candidate.kind, expectedTarget: candidate.target })).toThrow('geändert');
    const restored = updateWhiteboardNode(store, { projectId: project.id, id: folder.id, reference: { kind: 'folder', path: 'docs' } });
    acceptWhiteboardNodeDraft(store, { projectId: project.id, nodeId: folder.id, expectedUpdatedAt: restored.updatedAt });
    rmSync(join(repo, 'docs'), { recursive: true });
    expect(() => addCardContextReferenceFromWhiteboardNode(store, { cardId: card.id, nodeId: folder.id, expectedKind: candidate.kind, expectedTarget: candidate.target })).toThrow('nicht gefunden');
    mkdirSync(join(root, 'outside'));
    store.db.prepare('UPDATE whiteboard_nodes SET folder_path = ? WHERE id = ?').run('../outside', folder.id);
    expect(() => addCardContextReferenceFromWhiteboardNode(store, { cardId: card.id, nodeId: folder.id, expectedKind: candidate.kind, expectedTarget: candidate.target })).toThrow('außerhalb');
    expect(cardContextReferences(store, card.id)).toEqual([]);
    store.close();
  });
});
