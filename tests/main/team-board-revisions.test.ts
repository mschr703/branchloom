import { expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { StudioStore } from '../../src/main/store';
import { createTeamWorkspace } from '../../src/main/team-workspace';

it('uses the owner board revisions for the whole selection and rejects a stale bulk move atomically', () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-board-revisions-'));
  const store = new StudioStore(join(root, 'test.sqlite'));
  try {
    const path = join(root, 'project'); mkdirSync(path);
    const project = store.createProject({ name: 'Example', path });
    const projectId = project.id;
    const initial = store.snapshot(projectId);
    expect(initial.team).toBeUndefined();
    const [one, two] = ['One', 'Two'].map((title) => store.createCard({ projectId, title, columnId: initial.columns[0]!.id }));
    const { workspaceId } = createTeamWorkspace(store.db, { workspaceName: 'Sample', projectId, ownerName: 'Owner' });
    const before = store.snapshot(projectId).team!;
    expect(before.workspaceId).toBe(workspaceId);
    const move = { action: 'move' as const, columnId: initial.columns[1]!.id, projectId,
      cardIds: [one!.id, two!.id], expectedRevisions: before.revisions };
    store.updateCard({ id: two!.id, title: 'Updated' });
    expect(() => store.bulkUpdateCards(move)).toThrow('Teamkarte');
    expect(store.card(one!.id).columnId).toBe(initial.columns[0]!.id);
    const latest = store.snapshot(projectId).team!.revisions;
    store.bulkUpdateCards({ ...move, expectedRevisions: latest });
    const after = store.snapshot(projectId);
    for (const id of move.cardIds) {
      expect(store.card(id).columnId).toBe(move.columnId);
      expect(after.team!.revisions[id]).toBe(latest[id]! + 1);
    }
    expect(store.activeSessionForProject(projectId)).toBeFalsy();
  } finally { store.close(); rmSync(root, { force: true, recursive: true }); }
});
