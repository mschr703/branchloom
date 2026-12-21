export const LIVE_FRAME_MS = 1_000;
export const LIVE_REFRESH_MS = 3_000;
export const LIVE_TTL_MS = 15_000;
export const LIVE_DENIED = 'Für diese Live-Vorschau fehlt die Projektberechtigung.';
export const LIVE_CHANGED = 'Die Live-Freigabe hat sich geändert oder ist abgelaufen. Bitte erneut öffnen.';
export const LIVE_LIMIT = 'Die Live-Vorschau kann gerade kein weiteres Bild annehmen.';

export type LiveScope = { workspaceId: string; projectId: string; expectedMemberId: string };
/** Only the main process can supply a picture. The coordinator accepts no URL, file path or input events. */
export type LiveCommand =
  | { action: 'start'; confirmed: true; commit: string; picture: string }
  | { action: 'update'; streamId: string; commit: string; picture: string }
  | { action: 'keep' | 'stop'; streamId: string };
export type LiveStream = {
  streamId: string; presenterId: string; presenterName: string;
  frameId: string; commit: string; remainingMs: number; picture?: string;
};
export type LiveState = LiveScope & { owner: boolean; canShare: boolean; stream: LiveStream | null };
