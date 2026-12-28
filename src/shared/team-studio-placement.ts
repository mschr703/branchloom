export type TeamStudioScope = { projectId: string; workspaceId: string; expectedMemberId: string };
export type TeamStudioEvidence = {
  /** Positive decimal IDs read in Studio. A display name does not identify a game. */
  gameId: string;
  placeId: string;
  creationId: string;
  /** SHA-256 of JSON.stringify([model, name]) using the exact saved model. */
  modelHash: string;
  /** SHA-256 of the selected anchor and affected environment, excluding this addition. */
  anchorHash: string;
};
export type TeamStudioRequest = TeamStudioEvidence & (
  { action: 'inspect' } | { action: 'bind' | 'deliver'; seal: string; confirmed: true }
);

/** Only the first delivery response authorizes an append. A verification never does. */
export type TeamStudioResult =
  | { status: 'bind' | 'ready'; seal: string }
  | { status: 'deliver' | 'verify'; id: string }
  | { status: 'owner' | 'conflict' | 'changed' | 'blocked' };
