export const BOARD_CARD_PRESENCE_EVENT = 'branchloom:board-card-presence';

export interface BoardCardLocation {
  projectId: string;
  cardId: string | null;
}

let currentLocation: BoardCardLocation | null = null;

/** Record only the open Board drawer. A selected card is not an edit claim. */
export function publishBoardCardLocation(projectId: string, cardId: string | null): void {
  currentLocation = { projectId, cardId };
  window.dispatchEvent(new CustomEvent<BoardCardLocation>(BOARD_CARD_PRESENCE_EVENT,
    { detail: currentLocation }));
}

export function boardCardLocation(projectId: string): string | null {
  return currentLocation?.projectId === projectId ? currentLocation.cardId : null;
}
