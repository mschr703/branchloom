import { describe, expect, it } from 'vitest';
import { startFolderConflict } from '../../src/renderer/parallel-run-gate';
import type { CardRunGate } from '../../src/shared/parallel-runs';

const gate: CardRunGate = {
  cardId: 'next', projectId: 'project', capacity: 2, runningCount: 1,
  running: [{ cardId: 'first', title: 'First', sessionId: 'session', worktreePath: null }],
  dependency: null, dependencies: [], blockers: [], canStart: true,
};
const isolated = { ...gate, running: [{ ...gate.running[0]!, worktreePath: 'C:\\synthetic\\worktree' }] };

describe('parallel run start control', () => {
  it('blocks a second UI start while the first agent uses the project folder, even with an own folder selected', () => {
    expect(startFolderConflict(gate, true)).toEqual({ heldBy: 'First' });
    expect(startFolderConflict(gate, false)).toEqual({ heldBy: 'First' });
  });

  it('requires an own folder for the next card when all existing runs are isolated', () => {
    expect(startFolderConflict(isolated, false)).toEqual({ heldBy: null });
    expect(startFolderConflict(isolated, true)).toBeNull();
  });

  it('knows that the folder is free as soon as the only place is', () => {
    const full = { ...gate, capacity: 1, canStart: false, waitsForSlot: true };
    expect(startFolderConflict(full, false)).toBeNull();
    expect(startFolderConflict({ ...full, running: isolated.running }, false)).toBeNull();
    // With two places another agent may still run when one of them gets free.
    expect(startFolderConflict({ ...full, capacity: 2, runningCount: 2 }, false)).toEqual({ heldBy: 'First' });
  });

  it('says nothing without a run', () => {
    expect(startFolderConflict(null, false)).toBeNull();
    expect(startFolderConflict({ ...gate, runningCount: 0, running: [] }, false)).toBeNull();
  });
});
