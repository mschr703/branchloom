import { describe, expect, it } from 'vitest';
import { validWhiteboardResizeGeometry } from '../../src/shared/whiteboard-geometry';

describe('Whiteboard direct resize bounds', () => {
  it('allows a finite resize draft within the persisted geometry limits', () => {
    expect(validWhiteboardResizeGeometry({ x: -250.5, y: 180.25, width: 320.4, height: 159.8 })).toBe(true);
  });

  it('rejects invalid dimensions or positions before they reach the inspector', () => {
    expect(validWhiteboardResizeGeometry({ x: 120, y: 120, width: -92, height: -44 })).toBe(false);
    expect(validWhiteboardResizeGeometry({ x: 120, y: 120, width: 139, height: 160 })).toBe(false);
    expect(validWhiteboardResizeGeometry({ x: 120, y: 120, width: 320, height: 701 })).toBe(false);
    expect(validWhiteboardResizeGeometry({ x: Number.NaN, y: 120, width: 320, height: 160 })).toBe(false);
    expect(validWhiteboardResizeGeometry({ x: 100_001, y: 120, width: 320, height: 160 })).toBe(false);
  });
});
