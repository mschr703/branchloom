import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StudioStore } from '../../src/main/store';
import { deleteProjectChatThread, getProjectChatThread, listProjectChatThreads, saveProjectChatThread } from '../../src/main/project-chat-history';
import type { ProjectChatTurn } from '../../src/shared/project-chat';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-chat-history-'));
  roots.push(root);
  const file = join(root, 'store.sqlite');
  const store = new StudioStore(file);
  const project = store.createProject({ name: 'Synthetic A', path: root });
  const otherPath = join(root, 'other'); mkdirSync(otherPath);
  const other = store.createProject({ name: 'Synthetic B', path: otherPath });
  return { file, store, project, other };
}

const turns: ProjectChatTurn[] = [
  { role: 'user', text: 'What is the preview status?' },
  { role: 'assistant', text: 'The saved task still needs review.', indexedAt: '2026-11-28T12:00:00.000Z', sources: [{
    kind: 'task', sourceId: 'card-1', title: 'Preview review', snippet: 'Unneeded raw source excerpt',
    updatedAt: '2026-11-28T11:59:00.000Z', gitRef: null, path: '/private/source', cardId: 'card-1', sessionId: null,
  }] },
];

describe('local project conversation history', () => {
  it('persists project-scoped turns and source references across a database restart without raw excerpts', () => {
    const { file, store, project, other } = fixture();
    const saved = saveProjectChatThread(store, { projectId: project.id, id: null, turns });
    expect(saved.turns[1]?.sources?.[0]).toMatchObject({ sourceId: 'card-1', title: 'Preview review', snippet: '', path: null });
    const raw = store.db.prepare('SELECT turns_json FROM project_chat_threads WHERE id = ?').get(saved.id) as { turns_json: string };
    expect(raw.turns_json).not.toContain('Unneeded raw source excerpt');
    expect(raw.turns_json).not.toContain('/private/source');
    expect(listProjectChatThreads(store, other.id)).toEqual([]);
    expect(() => getProjectChatThread(store, { projectId: other.id, id: saved.id })).toThrow('not found');
    store.close();

    const reopened = new StudioStore(file);
    try {
      expect(getProjectChatThread(reopened, { projectId: project.id, id: saved.id }).turns).toEqual(saved.turns);
      expect(listProjectChatThreads(reopened, project.id)).toMatchObject([{ id: saved.id, turnCount: 2 }]);
      expect(() => deleteProjectChatThread(reopened, { projectId: other.id, id: saved.id })).toThrow('not found');
      deleteProjectChatThread(reopened, { projectId: project.id, id: saved.id });
      expect(listProjectChatThreads(reopened, project.id)).toEqual([]);
    } finally { reopened.close(); }
  });

  it('updates only a thread in its project and rejects malformed or sensitive history', () => {
    const { store, project, other } = fixture();
    try {
      const saved = saveProjectChatThread(store, { projectId: project.id, id: null, turns });
      expect(() => saveProjectChatThread(store, { projectId: other.id, id: saved.id, turns })).toThrow('not found');
      const updated = saveProjectChatThread(store, { projectId: project.id, id: saved.id, turns: [...turns,
        { role: 'user', text: 'Why?' }, { role: 'assistant', text: 'Because review is still open.', sources: [] }] });
      expect(updated.turns).toHaveLength(4);
      expect(updated.title).toBe('What is the preview status?');
      expect(() => saveProjectChatThread(store, { projectId: project.id, id: null,
        turns: [{ role: 'assistant', text: 'Invented' }, { role: 'user', text: 'Wrong order' }] })).toThrow('alternate');
      const fakeKey = `sk-${'a'.repeat(24)}`;
      expect(() => saveProjectChatThread(store, { projectId: project.id, id: null,
        turns: [{ role: 'user', text: `Use ${fakeKey}` }, { role: 'assistant', text: 'No.' }] })).toThrow('not saved');
      expect(() => saveProjectChatThread(store, { projectId: project.id, id: null,
        turns: [{ role: 'user', text: 'Where is it?' }, { role: 'assistant', text: 'Here.', sources: [{
          kind: 'code', sourceId: `src/${fakeKey}.ts#10`, title: 'Code citation', snippet: '', updatedAt: '2026-11-28T12:00:00.000Z',
          gitRef: null, path: null, cardId: null, sessionId: null,
        }] }] })).toThrow('not saved');
      expect(listProjectChatThreads(store, project.id)).toHaveLength(1);
    } finally { store.close(); }
  });

  it('lists only the latest fifty threads without deleting older saved conversations', () => {
    const { store, project } = fixture();
    try {
      const ids = Array.from({ length: 51 }, () => saveProjectChatThread(store, { projectId: project.id, id: null, turns }).id);
      expect(listProjectChatThreads(store, project.id)).toHaveLength(50);
      expect(getProjectChatThread(store, { projectId: project.id, id: ids[0]! }).id).toBe(ids[0]);
      expect((store.db.prepare('SELECT COUNT(*) AS count FROM project_chat_threads WHERE project_id = ?').get(project.id) as { count: number }).count).toBe(51);
    } finally { store.close(); }
  });
});
