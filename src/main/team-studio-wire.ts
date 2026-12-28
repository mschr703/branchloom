import { createHash } from 'node:crypto';
import { isCreationId } from '../shared/creations';
import type { TeamStudioRequest, TeamStudioResult, TeamStudioScope } from '../shared/team-studio-placement';

export type StudioCommand = TeamStudioScope & TeamStudioRequest & { device: string; nonce: string };
export const studioDigest = (values: unknown[]) => createHash('sha256').update(JSON.stringify(values)).digest('hex');
const digest = (v: unknown) => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const positive = (v: unknown) => typeof v === 'string' && /^[1-9][0-9]{0,15}$/.test(v) && Number.isSafeInteger(Number(v));
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

export function studioCommand(v: unknown): StudioCommand {
  if (!object(v) || ![v.projectId, v.workspaceId, v.expectedMemberId, v.device, v.nonce, v.creationId].every(isCreationId)
    || !positive(v.gameId) || !positive(v.placeId) || !digest(v.modelHash) || !digest(v.anchorHash)
    || (v.action === 'inspect' ? Object.keys(v).length !== 11
      : (v.action !== 'bind' && v.action !== 'deliver') || v.confirmed !== true || !digest(v.seal) || Object.keys(v).length !== 13))
    throw Error('Invalid request body');
  return v as StudioCommand;
}

/** Bind even a syntactically valid reply to this request, including the per-attempt nonce. */
export const studioReplyTo = (q: StudioCommand) => studioDigest([q.projectId, q.workspaceId, q.expectedMemberId,
  q.device, q.nonce, q.creationId, q.gameId, q.placeId, q.modelHash, q.anchorHash, q.action, q.action === 'inspect' ? null : q.seal]);

export function studioAnswer(value: unknown, command: StudioCommand): TeamStudioResult {
  const invalid = () => Error('Ungültige Studio-Bestätigung des Teamservers.');
  if (!object(value) || Object.keys(value).length !== 2 || value.replyTo !== studioReplyTo(command) || !object(value.result)) throw invalid();
  const result = value.result, keys = Object.keys(result).length;
  switch (result.status) {
    case 'bind':
    case 'ready':
      if (keys !== 2 || !digest(result.seal) || command.action !== 'inspect' &&
        !(result.status === 'ready' && command.action === 'bind')) throw invalid();
      break;
    case 'deliver':
    case 'verify':
      if (keys !== 2 || typeof result.id !== 'string' || !/^[a-f0-9]{32}$/.test(result.id) ||
        result.status === 'deliver' && command.action !== 'deliver') throw invalid();
      break;
    case 'owner': case 'changed': case 'blocked': case 'conflict':
      if (keys !== 1) throw invalid();
      break;
    default: throw invalid();
  }
  return result as TeamStudioResult;
}
