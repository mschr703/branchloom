/** What a window learns about its open team board. The board itself is still read separately. */
export type TeamBoardWatchInput = { watchId: string; workspaceId: string; projectId: string };
export type TeamBoardWatchEvent = { watchId: string; type: 'connected' | 'changed' | 'disconnected' };
