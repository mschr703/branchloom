import { describe, expect, it } from 'vitest';
import { selectionBarPosition, whiteboardStatus } from '../../src/renderer/whiteboard-surface';

const calm = { connection: 'live', stale: false, conflicts: 0, pending: 0 } as const;

describe('team whiteboard status', () => {
  it('stays quiet only while the shown state is current and everything arrived', () => {
    expect(whiteboardStatus(calm)).toEqual({ tone: 'live', parts: ['live'] });
    expect(whiteboardStatus({ ...calm, connection: 'connecting' })).toEqual({ tone: 'connecting', parts: ['connecting'] });
  });

  it('never calls an outdated board live just because the connection still answers', () => {
    expect(whiteboardStatus({ ...calm, stale: true })).toEqual({ tone: 'warning', parts: ['stale'] });
    expect(whiteboardStatus({ ...calm, connection: 'offline', stale: true })).toEqual({ tone: 'warning', parts: ['offline'] });
  });

  it('names waiting changes and conflicts next to a broken connection', () => {
    expect(whiteboardStatus({ ...calm, pending: 2 })).toEqual({ tone: 'connecting', parts: ['pending'] });
    expect(whiteboardStatus({ ...calm, connection: 'offline', pending: 1 })).toEqual({ tone: 'warning', parts: ['offline', 'pending'] });
    expect(whiteboardStatus({ ...calm, conflicts: 1, pending: 1 })).toEqual({ tone: 'conflict', parts: ['conflict', 'pending'] });
    expect(whiteboardStatus({ ...calm, connection: 'offline', conflicts: 1 })).toEqual({ tone: 'conflict', parts: ['offline', 'conflict'] });
  });
});

describe('actions beside the marked elements', () => {
  const canvas = { width: 600, height: 400 };
  const bar = { width: 200, height: 48 };

  it('sits centred above the selection and moves below when there is no room', () => {
    expect(selectionBarPosition({ x: 200, y: 150, width: 100, height: 60 }, bar, canvas)).toEqual({ x: 150, y: 92 });
    expect(selectionBarPosition({ x: 200, y: 20, width: 100, height: 60 }, bar, canvas)).toEqual({ x: 150, y: 90 });
  });

  it('stays inside a narrow canvas and on top of a selection that fills it', () => {
    expect(selectionBarPosition({ x: 0, y: 150, width: 40, height: 40 }, bar, canvas)).toEqual({ x: 8, y: 92 });
    expect(selectionBarPosition({ x: 580, y: 150, width: 40, height: 40 }, bar, canvas)).toEqual({ x: 392, y: 92 });
    expect(selectionBarPosition({ x: 20, y: 10, width: 500, height: 385 }, bar, canvas)).toEqual({ x: 170, y: 8 });
    expect(selectionBarPosition({ x: 20, y: 150, width: 40, height: 40 }, { width: 640, height: 48 }, canvas)?.x).toBe(8);
    // The tools cover the left edge.
    expect(selectionBarPosition({ x: 0, y: 150, width: 40, height: 40 }, bar, canvas, 70)).toEqual({ x: 70, y: 92 });
    expect(selectionBarPosition({ x: 200, y: 150, width: 100, height: 60 }, bar, canvas, 70)).toEqual({ x: 150, y: 92 });
  });

  it('leaves with a selection that was scrolled out of view', () => {
    expect(selectionBarPosition({ x: -300, y: 150, width: 100, height: 60 }, bar, canvas)).toBeNull();
    expect(selectionBarPosition({ x: 200, y: 401, width: 100, height: 60 }, bar, canvas)).toBeNull();
  });
});
