export const WHITEBOARD_MIN_WIDTH = 140;
export const WHITEBOARD_MAX_WIDTH = 1000;
export const WHITEBOARD_MIN_HEIGHT = 72;
export const WHITEBOARD_MAX_HEIGHT = 700;
export const WHITEBOARD_MAX_POSITION = 100_000;
/** Places are kept with two decimals. */
export const savedWhiteboardPosition = (value: number): number => Math.round(value * 100) / 100;

export const WHITEBOARD_COLUMN_WIDTH = 372;
export const WHITEBOARD_COLUMN_MIN_HEIGHT = 180;
export const WHITEBOARD_COLUMN_TOP = 52;
export const WHITEBOARD_COLUMN_PADDING = 16;
export const WHITEBOARD_COLUMN_GAP = 12;
/** An area or a column cannot grow beyond this. */
export const WHITEBOARD_SECTION_MAX_HEIGHT = 1800;

/** Automatic dimensions stay nullable in storage so leaving a column restores free sizing. */
export function whiteboardColumnNodeSize(item: {
  width?: number | null; height?: number | null; contentKind?: 'plain' | 'checklist' | 'image';
}): { width: number; height: number } {
  const image = item.contentKind === 'image';
  const checklist = item.contentKind === 'checklist';
  return {
    width: item.width ?? (image ? 240 : checklist ? 260 : 222),
    height: item.height ?? (image ? 300 : checklist ? 220 : 110),
  };
}

export function validWhiteboardResizeGeometry(value: { x: number; y: number; width: number; height: number }): boolean {
  const width = Math.round(value.width);
  const height = Math.round(value.height);
  return Number.isFinite(value.x) && Math.abs(value.x) <= WHITEBOARD_MAX_POSITION
    && Number.isFinite(value.y) && Math.abs(value.y) <= WHITEBOARD_MAX_POSITION
    && Number.isFinite(value.width) && width >= WHITEBOARD_MIN_WIDTH && width <= WHITEBOARD_MAX_WIDTH
    && Number.isFinite(value.height) && height >= WHITEBOARD_MIN_HEIGHT && height <= WHITEBOARD_MAX_HEIGHT;
}
