/** What the local Whiteboard can take back or repeat right now. */
export interface WhiteboardHistoryState { undo: boolean; redo: boolean }

export const WHITEBOARD_STEP_CONFLICT = 'Diese Stelle auf dem Whiteboard wurde inzwischen geändert. Es wurde nichts zurückgenommen.';
