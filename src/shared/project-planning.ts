import type { TaskIdentity, TaskRequest, TaskPlan, TaskSection, SectionContent } from './idea-task-plan';
import type { ClaudeCause } from './claude-failures';
import type { ReferenceProtection } from './card-reference';
import type { RoleScope } from './custom-roles';
import type { DeviceManagerEffort } from './device-manager';
import type { IdeaPassage } from './idea-split';
import type { CardPriority, ColumnEffort } from './types';

/** One call takes at most this many entries and about this much of their text, counted in UTF-8 so that every script weighs alike. */
export const planningBatchSize = 80;
export const planningBatchBytes = 240_000;
export const planningFanIn = 8;
/** A full stored team card or idea fits in one portion, also after a local edit. */
export const planningTextLimit = 30_000;
/** What a team server without `planningTexts` sends of each text. */
export const planningExcerptLimit = 1_600;
export const planningAreaLimit = 80;
export const validPlanningArea = (area: unknown): area is string => typeof area === 'string' && !!area &&
  area === area.trim() && area.length <= planningAreaLimit && !/[\x00-\x1f\x7f]/.test(area);

const names = new Intl.Collator('en');
/** The portions of a plan in the order of their calls. Related titles stay together even across distant lists.
 *  Fewer entries or smaller texts never need more portions, so a number announced from upper sizes holds. */
export function planningPortions<T extends Pick<PlanningCard, 'title' | 'size'>>(entries: T[]): T[][] {
  const portions: T[][] = [];
  let bytes = 0;
  const sorted = entries.map((entry, at) => ({ entry, at, key: entry.title.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim() }))
    .sort((a, b) => names.compare(a.key, b.key) || a.at - b.at);
  for (const { entry } of sorted) {
    const size = entry.size ?? 0, last = portions.at(-1);
    if (last && last.length < planningBatchSize && bytes + size <= planningBatchBytes) { last.push(entry); bytes += size; }
    else { portions.push([entry]); bytes = size; }
  }
  return portions;
}

export function planningCallCount(portions: number) {
  let n = portions, calls = n;
  while (n > 1) { n = Math.ceil(n / planningFanIn); calls += n; }
  return calls;
}

/** One broken or late answer may be asked for again. The person confirms this maximum. */
export const planningCallLimit = (portions: number) => portions ? planningCallCount(portions) + 1 : 0;

export type PlanningScope = RoleScope & { source?: 'ideas' };
export type PlanningCard = {
  id: string;
  title: string;
  description?: string;
  descriptionTruncated?: boolean;
  /** The most bytes that the text of this entry can add to a call. Known without the text itself. */
  size?: number;
  columnId: string;
  column: string;
  priority: CardPriority;
  /** Existing prerequisites. Always retained. */
  after: string[];
  /** Board only: the area that this card already has. */
  area?: string;
  /** Local notes that can be divided, only in a read with descriptions. Never sent to a renderer. */
  passages?: IdeaPassage[];
};
/** `purpose` is what people wrote about the column. It helps to choose one and gives no permission. */
export type PlanningColumn = { id: string; name: string; purpose?: string };
export type PlanningInventory = {
  digest: string;
  cards: PlanningCard[];
  /** Counts on the server, including items we will never write. */
  excluded: { archived: number; completed: number; locked: number; /** Local cards kept for context only. */ references?: number };
  canPlan: boolean;
  canApply: boolean;
  /** Present only for drafts. The user must choose a safe destination before creating cards. */
  ideaColumns?: { id: string; name: string }[];
  /** Up to this many characters, each text goes along completely. Missing with an older coordinator, which sends an excerpt. */
  textLimit?: number;
  /** A confirmed area is stored with the card. Missing with an older coordinator. */
  areas?: true;
  /** Columns that never start an agent. Cards may move between them, and a single idea may go to one. Missing with an older coordinator. */
  boardColumns?: PlanningColumn[];
  /** Ideas only: the new cards can go to the start of the column, and the answer names them. */
  placement?: true;
  /** The coordinator can verify an addition to an existing card against the reviewed task and board. */
  taskAppend?: true;
  /** A new or existing card can be kept as a reference that no agent can start. Missing with an older coordinator. */
  cardReferences?: true;
  created?: number;
  /** New cards in confirmed order. Present only after a change that names a place. */
  cardIds?: string[];
};
/** Where new cards go in the chosen column. Without it, an older app expects them at the end. */
export type PlanningPlace = 'start' | 'end';
/** One mixed local note becomes a task and a rule. `task` counts the sentences of the note from 0, and the rest is the rule. */
export type PlanningDivision = { title: string; ruleTitle: string; task: number[] };
/** Both parts need a title and at least one sentence. Without the note at hand, `count` stays open. */
export function validPlanningDivision(value: unknown, count = Infinity): value is PlanningDivision {
  const { title, ruleTitle, task } = (value ?? {}) as PlanningDivision;
  return !!value && Object.keys(value).length === 3 && Array.isArray(task) && task.length > 0 && task.length < count &&
    new Set(task).size === task.length && task.every(index => Number.isInteger(index) && index >= 0 && index < count) &&
    [title, ruleTitle].every(text => typeof text === 'string' && !!text.trim() && text.length <= 160 && !text.includes('\0'));
}
export type PlanningEdit = {
  id: string;
  priority: CardPriority;
  /** Only new links. Existing links cannot be removed here. */
  after: string[];
  /** Topic of the card. Without it, an existing card keeps its own area. */
  area?: string;
  /** An existing card moves to the end of this column. A new card goes there instead of the column for the whole selection. */
  columnId?: string;
  /** Only with `columnId`: the sentence of this card that states how far the work is. */
  passage?: string;
  /** Keep the card for context only. It gets no new link in either direction. An existing card keeps its priority and place. */
  reference?: true;
  /** Local ideas only: just the task becomes a card. The rule and the original stay as notes. */
  division?: PlanningDivision;
};
export type PlanningChange = { action:'read'; source?:'ideas'; includeDescriptions?:true;
  /** Private task drafts may run while the queue owns the board. The transfer digest stays unchanged. */
  taskDraft?:true;
  /** A team server adds open columns, on a board also areas. An older app does not expect them in the answer. */ sorting?:true;
  /** Texts up to `planningTextLimit` stay whole, and each card names its size. An older app or team server knows neither. */ whole?:true } | ({
  action:'apply'; digest:string; confirmed:true;
  /** Proposed relative order. Only selected slots move, within their own column. */
  edits: PlanningEdit[]; reorder:boolean;
} & ({ source?:undefined; columnId?:never } | { source:'ideas'; columnId:string; place?:PlanningPlace }));
export type PlanningRole = 'design' | 'code' | 'test' | 'planning' | 'general';
export type PlanningReview = 'design' | 'ux' | 'qa' | 'security';
export const planningKinds = ['task', 'concept', 'reference', 'mixed', 'unclear'] as const;
export type PlanningKind = typeof planningKinds[number];
export type PlanningChoice = { id: string; kind: PlanningKind; timing: 'now' | 'later'; priority: CardPriority; area?: string };
export type HeldIdeas = { changed: boolean; rows: PlanningChoice[] };
export type PlanningSuggestion = PlanningEdit & {
  kind?: PlanningKind;
  timing?: PlanningChoice['timing'];
  incomplete?: boolean;
  /** The sentences of a mixed note that a division can assign. */
  passages?: string[];
  /** Why an existing card has to stay a task. */
  protected?: ReferenceProtection;
  /** Open cards that would stay blocked if this card became a reference. */
  waiting?: { id: string; title: string }[];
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
  TaskRequest |
  {action:'read'} |
  {action:'transfer'; source:'ideas'; digest:string; columnId:string; ideaIds:string[]; confirmed:true; reviewed?:string[];
    references?:string[]; place?:PlanningPlace} |
  {action:'start'; digest:string; agentId:string; goal:string; confirmed:true; ideaIds?:string[]; includeDescriptions?:boolean;
    profileKey?:string; rememberProfile?:true} |
  {action:'status' | 'stop' | 'discard'; jobId:string} |
  {action:'apply'; jobId:string; digest:string; edits:PlanningEdit[]; reorder:boolean; confirmed:true; columnId?:string;
    choices?:PlanningChoice[]; place?:PlanningPlace}
);
export type PlanningProfile = {
  origin: 'workflow' | 'team' | 'device' | 'ideas' | 'saved';
  agentId: string;
  model: string | null;
  effort: DeviceManagerEffort | null;
  /** Local precondition for reusing the exact displayed settings. Never sent to a coordinator. */
  key: string;
};
/** A saved choice that cannot plan on this device, and a level that planning does not have. */
export type PlanningProfileGap = Pick<PlanningProfile, 'origin' | 'agentId'> & { level?: ColumnEffort };
export type ProjectPlanningState = PlanningInventory & {
  /** A private conversation and its editable proposal. Never part of the team inventory. */
  taskText?: string;
  /** Only the reviewed passages, in selection order. No other idea text goes to the renderer. */
  taskSources?: { id: string; text: string }[];
  /** Selected passages that changed or became unavailable while the manager was answering. */
  taskChanges?: string[];
  taskPlan?: TaskPlan;
  taskSelection?: string;
  taskSavedId?: string;
  taskSections?: TaskSection[];
  otherTaskSections?: number;
  taskIdentity?: TaskIdentity;
  taskSection?: SectionContent;
  recipients?: Record<string, string>;
  /** Private, device-local suggestions for the unpromoted sources only. */
  held?: HeldIdeas;
  heldUnavailable?: boolean;
  agents: {id:string; name:string; kind:import('./types').AgentPreset['kind']; model:string|null}[];
  preferredAgentId?:string;
  profile?:PlanningProfile;
  profileUnavailable?:boolean;
  /** Which saved choice cannot plan here. Missing when only the access could not be confirmed. */
  profileGap?:PlanningProfileGap;
  jobId?:string;
  jobAgentId?:string;
  jobGoal?:string;
  status:'idle' | 'running' | 'ready' | 'stopped' | 'failed' | 'applied' | 'stale';
  /** Actual completed batches and maximum CLI calls, including synthesis. */
  batches?:number;
  /** Batches that the running job has behind it. */
  sorted?:number;
  descriptions?: { used: number; shortened: number; hidden: number };
  completed:number;
  total:number;
  covered:number;
  suggestions:PlanningSuggestion[];
  /** Cards whose placement uses the local fallback because the model returned no classification. */
  unclassified:string[];
  error?:'agent'|'changed'|'unsafe'|'unavailable'|'timeout'|'offline'|'answer'|'reserve';
  /** What Claude Code itself named as the reason. */
  cause?:ClaudeCause;
  applied?:number;
  /** The answer to the last confirmed transfer was lost. Only a later read of the inventory settles what was saved. */
  interrupted?:'saved'|'unsaved'|'changed'|'unknown';
};
