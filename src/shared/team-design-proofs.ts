export const PROOF_WIDTH = 480;
export const PROOF_HEIGHT = 300;
export const PROOF_BODY_LIMIT = 580_000;
export const PROOF_TTL = 7 * 24 * 60 * 60 * 1000;
export const PROOF_MAX = 12;
export const PROOF_UNAVAILABLE = 'Die Aufnahme ist abgelaufen, wurde entfernt oder gehört zu einem anderen Stand.';
export const PROOF_DENIED = 'Für diese Aufnahme fehlt die Berechtigung. Prüfe Projektzugriff und Ergebnisfreigabe.';

export type ProofScope = { projectId: string; workspaceId: string; expectedMemberId: string };
export type ProofKey = ProofScope & { runId: string };
export type HostedProofScope = Pick<ProofScope, 'workspaceId' | 'projectId'>;
export type HostedProofKey = ProofKey & { revision: number };
export type ProofShare = ProofKey & { action: 'share'; deviceId: string; cardId: string; revision: number; picture: string };
export type ProofCommand = ProofShare | (ProofKey & { action: 'remove' });
export interface SharedProof {
  runId: string; cardId: string; memberId: string; revision: number;
  cardTitle: string; memberName: string; sharedAt: number; expiresAt: number;
}
export interface ProofList extends ProofScope {
  owner: boolean; canShare: boolean; approvedRevision: number | null;
  items: SharedProof[];
}
export interface ProofPreview { token: string; picture: string; revision: number; cardTitle: string; expiresAt: number }
export interface ProofImage { runId: string; picture: string; expiresAt: number }

export function proofId(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

/** Exactly 480 × 300 RGB triples. No user-controlled file format, alpha channel or metadata. */
export function validProofPixels(value: unknown): value is string {
  return typeof value === 'string' && value.length === PROOF_WIDTH * PROOF_HEIGHT * 4 && !/[^A-Za-z0-9+/]/.test(value);
}
