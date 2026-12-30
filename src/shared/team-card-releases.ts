import { validManagerId } from './team-manager-check-validation';
import { checkedFinishedPaths } from './team-finished-card';
import { TEAM_RUN_READY, TEAM_RUN_WAITING, type TeamRunDependency, type TeamRunGate } from './team-run-gate';

/** What the team knows about a card a person finished by hand, for one link. Without `releasedAt` the confirmation is missing. */
export interface TeamHandFinish {
  releasedAt: string | null;
  /** The person who confirmed. The server names them. */
  by?: string;
  /** It was released before and changed since. */
  again?: true;
}

/** Travels next to the older `runGate`. Apps without this field keep showing the card as waiting and cannot start it. */
export type TeamHandLink = TeamHandFinish & { cardId: string };

export interface TeamCardRelease {
  workspaceId: string; projectId: string; expectedMemberId: string;
  /** The finished card, in the revision the person saw. */
  cardId: string; expectedRevision: number;
  /** The cards that wait for it. All of them are released together or none. */
  cardIds: string[];
  released: boolean;
  /** Inspect one waiting card before confirming exactly the inspected basis. */
  renewal?: { action: 'inspect' } | { action: 'approve'; token: string };
}
/** `free` names the cards that wait for nothing any more. */
export interface TeamCardReleaseResult {
  cardId: string; released: boolean; cardIds: string[]; free: string[];
  /** Only the inspection returns file names. It never frees a card. */
  renewal?: { token: string; commit: string; revision: number; paths: string[] };
}

export const TEAM_RELEASE_LIMIT = 200;
export const TEAM_RELEASE_BYTES = 20_480;
// Inspection may return 100 paths of 300 UTF-16 units, each escaped as six JSON bytes.
export const TEAM_RELEASE_INSPECTION_BYTES = 192 * 1024;
export const TEAM_RELEASE_INVALID = 'Invalid team card release.';
export const TEAM_RELEASE_DENIED = 'Team card release is not permitted.';
export const TEAM_RELEASE_CHANGED = 'Team card release changed. Reload before retrying.';
/** Local checkout check only. Never accept this as a reply from a team server. */
export const TEAM_RENEWAL_CHECKOUT = 'TEAM_RENEWAL_CHECKOUT';
export const TEAM_RELEASE_OPEN = 'This team card is not finished yet. It cannot release another card.';
export const TEAM_RELEASE_BUSY = 'An agent is still working on one of these team cards. Wait for its run to end.';
export const TEAM_RELEASE_AGREEMENT = 'The agreement of the finished team card needs attention before it can release another card.';
export const TEAM_RELEASE_UNSUPPORTED = 'This team server cannot release cards finished by hand yet.';
export const TEAM_RELEASE_ANSWERS: readonly unknown[] = [TEAM_RELEASE_INVALID, TEAM_RELEASE_CHANGED, TEAM_RELEASE_OPEN, TEAM_RELEASE_BUSY, TEAM_RELEASE_AGREEMENT];

/** Reasons a person can answer for after looking at the finished card. Everything else needs the run, the plan or the agreement. */
const answerable: readonly string[] = [TEAM_RUN_WAITING.missing, TEAM_RUN_WAITING.local, TEAM_RUN_WAITING.failed, TEAM_RUN_WAITING.unverified,
  TEAM_RUN_WAITING.access, TEAM_RUN_WAITING.changed, TEAM_RUN_WAITING.base];
export const handCanRelease = (dependency: Pick<TeamRunDependency, 'status' | 'detail' | 'source'>): boolean =>
  dependency.status === 'blocked' && dependency.source !== 'plan' && answerable.includes(dependency.detail);

function exact(value: unknown, required: readonly string[], optional: readonly string[] = []): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return required.every(key => Object.hasOwn(value, key)) && Object.keys(value).every(key => required.includes(key) || optional.includes(key))
    ? value as Record<string, unknown> : null;
}

const cardList = (value: unknown, limit: number): value is string[] => Array.isArray(value) && value.length <= limit &&
  value.every(validManagerId) && new Set(value.map(id => (id as string).toLowerCase())).size === value.length;

const validToken = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

export function checkedTeamCardRelease(value: unknown): TeamCardRelease {
  const item = exact(value, ['workspaceId', 'projectId', 'expectedMemberId', 'cardId', 'expectedRevision', 'cardIds', 'released'], ['renewal']) as unknown as TeamCardRelease | null;
  if (!item || ![item.workspaceId, item.projectId, item.expectedMemberId, item.cardId].every(validManagerId) || !Number.isSafeInteger(item.expectedRevision) ||
    item.expectedRevision < 0 || typeof item.released !== 'boolean' || !cardList(item.cardIds, TEAM_RELEASE_LIMIT) || !item.cardIds.length ||
    item.cardIds.includes(item.cardId)) throw new Error(TEAM_RELEASE_INVALID);
  const { workspaceId, projectId, expectedMemberId, cardId, expectedRevision, cardIds, released } = item;
  const change: TeamCardRelease = { workspaceId, projectId, expectedMemberId, cardId, expectedRevision, cardIds: [...cardIds], released };
  if (Object.hasOwn(item, 'renewal')) {
    if (!released || cardIds.length !== 1 || !cardIds[0] || cardIds[0].toLowerCase() === cardId.toLowerCase())
      throw new Error(TEAM_RELEASE_INVALID);
    if (exact(item.renewal, ['action'])?.action === 'inspect') change.renewal = { action: 'inspect' };
    else {
      const approval = exact(item.renewal, ['action', 'token']);
      if (approval?.action !== 'approve' || !validToken(approval.token)) throw new Error(TEAM_RELEASE_INVALID);
      change.renewal = { action: 'approve', token: approval.token };
    }
  }
  return change;
}

export function checkedTeamCardReleaseResult(value: unknown, input: TeamCardRelease): TeamCardReleaseResult {
  const inspect = input.renewal?.action === 'inspect';
  const item = exact(value, ['cardId', 'released', 'cardIds', 'free', ...(inspect ? ['renewal'] : [])]) as unknown as TeamCardReleaseResult | null;
  if (!item || item.cardId !== input.cardId || item.released !== input.released || !cardList(item.cardIds, TEAM_RELEASE_LIMIT) ||
    item.cardIds.join() !== input.cardIds.join() || !cardList(item.free, TEAM_RELEASE_LIMIT) || item.free.some(id => !input.cardIds.includes(id)))
    throw new Error(TEAM_RELEASE_INVALID);
  const answer: TeamCardReleaseResult = { cardId: item.cardId, released: item.released, cardIds: [...item.cardIds], free: [...item.free] };
  if (inspect) {
    const basis = exact(item.renewal, ['token', 'commit', 'revision', 'paths']);
    if (item.free.length || !basis || !validToken(basis.token) || typeof basis.commit !== 'string' ||
      !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(basis.commit) || /^0+$/.test(basis.commit) ||
      typeof basis.revision !== 'number' || !Number.isSafeInteger(basis.revision) || basis.revision < 2)
      throw new Error(TEAM_RELEASE_INVALID);
    try {
      answer.renewal = { token: basis.token, commit: basis.commit, revision: basis.revision, paths: checkedFinishedPaths(basis.paths) };
    } catch { throw new Error(TEAM_RELEASE_INVALID); }
  }
  return answer;
}

/** The form older apps accept. They would refuse the whole board over a word they do not know. */
export function olderRunGate(gate: TeamRunGate): TeamRunGate {
  const dependencies = gate.dependencies.map(({ prerequisiteCardId, source, status, detail, runId, waits }): TeamRunDependency =>
    status === 'released' ? { prerequisiteCardId, source, status: 'blocked', detail: waits ?? TEAM_RUN_WAITING.missing, runId } : { prerequisiteCardId, source, status, detail, runId });
  return { cardId: gate.cardId, canStart: dependencies.every(item => item.status !== 'blocked'), dependencies };
}

export function handLinks(gate: TeamRunGate): TeamHandLink[] {
  return gate.dependencies.flatMap(({ prerequisiteCardId, hand }) => hand ? [{ cardId: prerequisiteCardId, ...hand }] : []);
}

/** Puts the two parts of a card together again. A confirmation counts only where a person can really answer for the missing proof. */
export function gateWithHands(gate: TeamRunGate, value: unknown): TeamRunGate {
  const fail = (): never => { throw new Error('Invalid team card prerequisites.'); };
  if (!Array.isArray(value)) return fail();
  const hands = new Map<string, TeamHandFinish>();
  for (const raw of value) {
    const item = exact(raw, ['cardId', 'releasedAt'], ['by', 'again']) as unknown as TeamHandLink | null;
    if (!item || hands.has(item.cardId) || item.by !== undefined && !validManagerId(item.by) || item.again !== undefined && item.again !== true ||
      item.releasedAt !== null && (typeof item.releasedAt !== 'string' || !Number.isFinite(Date.parse(item.releasedAt)) || new Date(item.releasedAt).toISOString() !== item.releasedAt) ||
      !gate.dependencies.some(dependency => dependency.prerequisiteCardId === item.cardId && handCanRelease(dependency))) return fail();
    hands.set(item.cardId, { releasedAt: item.releasedAt, ...(item.by && { by: item.by }), ...(item.again && { again: true }) });
  }
  const dependencies = gate.dependencies.map(dependency => {
    const hand = hands.get(dependency.prerequisiteCardId);
    return hand ? withHand(dependency, hand) : dependency;
  });
  return { cardId: gate.cardId, canStart: dependencies.every(item => item.status !== 'blocked'), dependencies };
}

export const withHand = (dependency: TeamRunDependency, hand: TeamHandFinish): TeamRunDependency => hand.releasedAt
  ? { ...dependency, status: 'released', detail: TEAM_RUN_READY.released, waits: dependency.detail, hand } : { ...dependency, hand };
