import type { RoleScope } from './custom-roles';
import type { DeviceManagerEffort } from './device-manager';
import type { CardPriority } from './types';

export const planningBatchSize = 80;
export const planningFanIn = 8;
export const planningBatches = (count: number) => Math.ceil(count / planningBatchSize);

export function planningCallCount(count: number) {
  let n = planningBatches(count), calls = n;
  while (n > 1) { n = Math.ceil(n / planningFanIn); calls += n; }
  return calls;
}

export type PlanningScope = RoleScope & { source?: 'ideas' };
export type PlanningCard = {
  id: string;
  title: string;
  description?: string;
  descriptionTruncated?: boolean;
  columnId: string;
  column: string;
  priority: CardPriority;
  /** Existing prerequisites. Always retained. */
  after: string[];
};
export type PlanningInventory = {
  digest: string;
  cards: PlanningCard[];
  /** Counts on the server, including items we will never write. */
  excluded: { archived: number; completed: number; locked: number };
  canPlan: boolean;
  canApply: boolean;
  /** Present only for drafts. The user must choose a safe destination before creating cards. */
  ideaColumns?: { id: string; name: string }[];
  created?: number;
};
export type PlanningEdit = {
  id: string;
  priority: CardPriority;
  /** Only new links. Existing links cannot be removed here. */
  after: string[];
};
export type PlanningChange = { action:'read'; source?:'ideas'; includeDescriptions?:true } | ({
  action:'apply'; digest:string; confirmed:true;
  /** Proposed relative order. Only selected slots move, within their own column. */
  edits: PlanningEdit[]; reorder:boolean;
} & ({ source?:undefined; columnId?:never } | { source:'ideas'; columnId:string }));
export type PlanningRole = 'design' | 'code' | 'test' | 'planning' | 'general';
export type PlanningReview = 'design' | 'ux' | 'qa' | 'security';
export type PlanningSuggestion = PlanningEdit & {
  phase: string;
  reason: string;
  role: PlanningRole;
  agentName?:string;
  reviewerName?:string;
  reviewer: PlanningReview | null;
  /** Advisory only. Nothing here can merge or remove cards. */
  duplicateOf: string | null;
};
export type ProjectPlanningRequest = PlanningScope & (
  {action:'read'} |
  {action:'transfer'; source:'ideas'; digest:string; columnId:string; ideaIds:string[]; confirmed:true} |
  {action:'start'; digest:string; agentId:string; goal:string; confirmed:true; ideaIds?:string[]; includeDescriptions?:boolean;
    profileKey?:string; rememberProfile?:true} |
  {action:'status' | 'stop' | 'discard'; jobId:string} |
  {action:'apply'; jobId:string; digest:string; edits:PlanningEdit[]; reorder:boolean; confirmed:true; columnId?:string}
);
export type PlanningProfile = {
  origin: 'workflow' | 'team' | 'device' | 'ideas' | 'saved';
  agentId: string;
  model: string | null;
  effort: DeviceManagerEffort | null;
  /** Local precondition for reusing the exact displayed settings. Never sent to a coordinator. */
  key: string;
};
export type ProjectPlanningState = PlanningInventory & {
  agents: {id:string; name:string; model:string|null}[];
  preferredAgentId?:string;
  profile?:PlanningProfile;
  profileUnavailable?:boolean;
  jobId?:string;
  jobAgentId?:string;
  jobGoal?:string;
  status:'idle' | 'running' | 'ready' | 'stopped' | 'failed' | 'applied' | 'stale';
  /** Actual completed batches and maximum CLI calls, including synthesis. */
  batches?:number;
  descriptions?: { used: number; shortened: number; hidden: number };
  completed:number;
  total:number;
  covered:number;
  suggestions:PlanningSuggestion[];
  /** Cards whose placement uses the local fallback because the model returned no classification. */
  unclassified:string[];
  error?:'agent'|'changed'|'unsafe'|'unavailable';
  applied?:number;
};
