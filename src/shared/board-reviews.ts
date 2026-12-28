import type { RoleScope } from './custom-roles';
import type { DesignReviewMark, ReviewerLevel } from './design-review';

export type ReviewDiscipline = 'design' | 'ux' | 'qa' | 'security' | 'custom';
export interface BoardReviewer {
  id: string;
  kind: ReviewDiscipline;
  name: string;
  /** A local selection. No executable profile or private prompt is synced. */
  agentId?: string;
  level?: ReviewerLevel;
  mission?: string;
  advisoryOnly?: boolean;
}
export interface BoardReview {
  id: string;
  cardId: string;
  role: string;
  required: boolean;
  instruction: string;
  status: 'planned' | 'ready' | 'approved' | 'stale';
  approvedAt?: string;
  canSign: boolean;
  canRequire?: boolean;
  /** Opaque binding to this exact card and its most recent result. */
  version: string;
}
export interface BoardReviewData {
  revision: number;
  canEdit: boolean;
  reviews: BoardReview[];
  suggestions: { cardId: string; role: string; reason: 'visual' | 'interaction' | 'contract' | 'access' }[];
  /** What reviewers said about finished work, only on a team board. Missing when the team server is older. */
  marks?: DesignReviewMark[];
}
export interface BoardReviewState extends BoardReviewData {
  reviewers: BoardReviewer[];
  agents: { id: string; name: string; kind: string; model: string | null }[];
  /** A text opinion is advisory only. Approval is a separate, human action. */
  opinions: { id: string; text: string; agentName: string; at: string }[];
}
export type BoardReviewChange = { action: 'list' } | { revision: number } & (
  { action: 'assign'; role: string; cardIds: string[]; required: boolean; instruction?: string }
  | { action: 'remove'; ids: string[] }
  | { action: 'update'; id: string; required: boolean; instruction: string }
  | { action: 'sign'; id: string; version: string; confirmed: true }
);
export type BoardReviewRequest = RoleScope & (BoardReviewChange
  | { action: 'profile'; role: string; agentId: string | null; level?: ReviewerLevel }
  | { action: 'consult'; revision: number; id: string; version: string; agentId: string; evidence?: string; confirmed: true }
  | { action: 'stop'; id: string });

/** Validate responses before they can be used to open a card or prepare a model input. */
export function checkedBoardReviewData(input: unknown): BoardReviewData {
  const x = input as BoardReviewData;
  const validId = (s: unknown) => typeof s === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(s);
  const known = ['design','ux','qa','security'];
  const reasons = ['visual','interaction','contract','access'];
  const invalid = 'Invalid team reviews';
  if (!x || typeof x.canEdit !== 'boolean' || !Number.isSafeInteger(x.revision) || x.revision < 0 ||
    !Array.isArray(x.reviews) || x.reviews.length > 500 || !Array.isArray(x.suggestions) || x.suggestions.length > 100)
    throw Error(invalid);
  const ids = new Set<string>(), pairs = new Set<string>();
  const reviews = x.reviews.map(row => {
    if (!row || !validId(row.id) || !validId(row.cardId) || !known.includes(row.role) ||
      typeof row.required !== 'boolean' || typeof row.instruction !== 'string' || row.instruction.length > 500 ||
      typeof row.canSign !== 'boolean' || typeof row.canRequire !== 'boolean' || !['planned','ready','approved','stale'].includes(row.status) ||
      typeof row.version !== 'string' || !/^[a-f0-9]{64}$/.test(row.version) ||
      (row.approvedAt !== undefined && (typeof row.approvedAt !== 'string' || !Number.isFinite(Date.parse(row.approvedAt)))) ||
      (row.status === 'approved') !== !!row.approvedAt ||
      ids.has(row.id) || pairs.has(row.cardId + '/' + row.role)) throw Error(invalid);
    ids.add(row.id);
    pairs.add(row.cardId + '/' + row.role);
    const {id,cardId,role,required,instruction,status,approvedAt,version,canSign,canRequire} = row;
    return {id,cardId,role,required,instruction,status,version,canSign,canRequire,...(approvedAt ? {approvedAt} : {})};
  });
  const suggestions = x.suggestions.map(item => {
    if (!item || !validId(item.cardId) || !known.includes(item.role) ||
      reasons[known.indexOf(item.role)] !== item.reason || pairs.has(item.cardId + '/' + item.role)) throw Error(invalid);
    pairs.add(item.cardId + '/' + item.role);
    return {cardId:item.cardId,role:item.role,reason:item.reason};
  });
  return {revision:x.revision,canEdit:x.canEdit,reviews,suggestions};
}
