import { taskSections } from './idea-task-sections';
import { draftTasks, selectedTaskText, taskPrompt, taskRecipient } from './idea-task-plan';
import { TASK_IDEA_LIMIT, type TaskRequest } from '../shared/idea-task-plan';
import { createHash, randomUUID } from 'node:crypto';
import { planningProfile, rememberPlanningProfile } from './project-planning-profile';
import { checkedChoices, finishTransfer, forgetTransfer, heldIdeas, pendingTransfer, rememberTransfer, transferOutcome,
  type PendingTransfer } from './project-planning-held';
import { claudeCause } from '../shared/claude-failures';
import { deviceManagerErrors } from '../shared/device-manager';
import { effectiveKind, needsManualReview, transferPriority } from '../shared/planning-triage';
import { planningPortions, validPlanningArea, validPlanningDivision, type PlanningChange, type PlanningChoice, type PlanningPlace, type PlanningProfile, type PlanningScope } from '../shared/project-planning';
import type { PlanningEdit, PlanningInventory, PlanningSuggestion, ProjectPlanningRequest, ProjectPlanningState } from '../shared/project-planning';
import type { AgentPreset, CardPriority } from '../shared/types';
import type { StudioStore } from './store';
import { TeamRemoteAccessDeniedError, type TeamRemoteClient } from './team-remote-client';
import type { DeviceManagerService } from './device-manager';
import { localCardReferences } from './card-reference';
import { REFERENCE_LIMIT } from '../shared/card-reference';
import { boardReviewProfiles } from './board-review-service';
import { suspiciousTeamPlanText } from './team-plan-snapshot';
import { projectPlanningData } from './project-planning-store';
import { isTextAdvisor } from './text-advisor';
import { runIsolatedTextReview } from './device-manager-cli';
import { projectPauseRequested } from './project-pause';
import { assertSafeModelContext } from './sensitive-content';
import { TEAM_ORDER_CYCLE, TEAM_ORDER_LOCKED } from '../shared/team-run-order';
import { designProjectPlan, planningCallLimit, planningRows, plannedPortions, type PlannerRunner } from './project-planning-model';
import { ReserveError } from './usage-reserve';
import { isTeamSilence } from '../shared/team-outage';

type Remote = Pick<TeamRemoteClient, 'projectPlanning' | 'checkProjectPlanning'> &
  Partial<Pick<TeamRemoteClient, 'checkoutSession' | 'board' | 'cardReferences' | 'workspace'>>;
type Manager = Pick<DeviceManagerService,'settings'>;
/** A proposal that waits for a person. It repeats nothing from the goal, the cards or the answer. */
export type FinishedProposal = PlanningScope & { id:string; projectName?:string; agentId:string; at:string };
type Job = {
  id:string; scope:PlanningScope; data:PlanningInventory; digest:string; created:number; agent:AgentPreset; goal:string;
  controller:AbortController; completed:number; covered:number; batches:number; sorted:number;
  descriptions?:ProjectPlanningState['descriptions'];
  profile?:PlanningProfile;
  status: ProjectPlanningState['status']; error?: ProjectPlanningState['error']; cause?: ProjectPlanningState['cause'];
  suggestions:PlanningSuggestion[]; unclassified:string[];
  /** Only together with `ready`. */
  finished?:Pick<FinishedProposal,'projectName'|'at'>;
};
const unavailable = 'Project planning unavailable.';
const invalid = 'Invalid project planning request.';
const stale = 'Team data changed. Reload before retrying.';
/** After an hour the board has probably moved on. */
const lifetime = 60*60_000;
/** How long a plan keeps asking a team server that does not answer. After that its finished parts are lost. */
const patience = 5*60_000;
const validId = (id:unknown) => typeof id === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id);

function scopeOf({projectId,team,source}: PlanningScope):PlanningScope {
  if ((source !== undefined && source !== 'ideas') || !validId(projectId) || team !== undefined && (!team || !validId(team.workspaceId) || !validId(team.expectedMemberId)))
    throw Error(invalid);
  return {projectId, ...(source && {source}), ...(team && {team:{workspaceId:team.workspaceId,expectedMemberId:team.expectedMemberId}})};
}

function sameScope(a:PlanningScope,b:PlanningScope) {
  return a.source===b.source && a.projectId===b.projectId && a.team?.workspaceId===b.team?.workspaceId &&
    a.team?.expectedMemberId===b.team?.expectedMemberId;
}

/** Never forward a model answer, device profile, private goal or card title to the coordinator. A confirmed area is
 * the only name that leaves the proposal. */
function selectedEdits(job:Job,edits:PlanningEdit[]):PlanningEdit[] {
  const available=new Map(job.suggestions.map(row=>[row.id,row]));
  const known:CardPriority[]=['none','low','medium','high','urgent'];
  if (!Array.isArray(edits) || !edits.length || edits.length>available.size) throw Error(invalid);
  return Array.from(edits,edit=>{
    const row=available.get(edit?.id);
    if (!row || !known.includes(edit.priority) || !Array.isArray(edit.after) || edit.after.length>8 ||
        new Set(edit.after).size!==edit.after.length || [...edit.after].some(id=>!row.after.includes(id)) ||
        edit.area!==undefined && (!job.data.areas || !validPlanningArea(edit.area)) ||
        edit.columnId!==undefined && !movable(job.data,row.id,edit.columnId) ||
        edit.passage!==undefined && (edit.passage!==row.passage || edit.columnId!==row.columnId) ||
        edit.division!==undefined && (!row.passages || edit.reference || !validPlanningDivision(edit.division,row.passages.length)) ||
        edit.reference!==undefined && (!job.data.cardReferences || edit.reference!==true)) throw Error(invalid);
    available.delete(row.id);
    return {id:row.id,priority:edit.priority,after:[...edit.after],...(edit.area && {area:edit.area}),...(edit.columnId && {columnId:edit.columnId}),
      ...(edit.passage && {passage:edit.passage}),
      ...(edit.reference && {reference:edit.reference}),...(edit.division && {division:edit.division})};
  });
}

/** Only another column or area. This says nothing about the type of the card, so an unclear one needs no decision first. */
function sortsOnly(data:PlanningInventory,{id,priority,after,reference,columnId,area}:PlanningEdit) {
  return !reference && !after.length && !!(columnId || area) && priority===data.cards.find(card=>card.id===id)?.priority;
}

/** The board checks both ends again when it saves. */
function movable(data:PlanningInventory,id:string,columnId:string) {
  const from=data.cards.find(card=>card.id===id)?.columnId;
  return (data.ideaColumns ? [columnId] : [from,columnId]).every(end=>data.boardColumns?.some(column=>column.id===end));
}

/** Refuse a place that this inventory cannot store, instead of quietly appending the cards. */
function placeOf({place}:{place?:PlanningPlace},data:PlanningInventory) {
  if (place===undefined) return {};
  if (!data.placement || place!=='start' && place!=='end') throw Error(invalid);
  return {place};
}

/** The coordinator answered and changed nothing. Any other failure can also happen after the cards were saved. */
const rejected=(reason:unknown)=>reason instanceof Error && [stale,TEAM_ORDER_LOCKED,TEAM_ORDER_CYCLE].includes(reason.message);
const denied=(reason:unknown)=>reason instanceof TeamRemoteAccessDeniedError ||
  reason instanceof Error && reason.message.includes('not permitted');

/** Asks again while the team server does not answer. A refusal is an answer and ends the plan at once. */
async function patiently(ask:()=>Promise<void>,signal:AbortSignal) {
  for (const end=Date.now()+patience;;) {
    try { return await ask(); }
    catch (reason) { if (!isTeamSilence(reason) || signal.aborted || Date.now()>=end) throw reason; }
    await new Promise<void>(resolve=>{
      const done=()=>{ clearTimeout(timer); signal.removeEventListener('abort',done); resolve(); };
      const timer=setTimeout(done,4_000);
      signal.addEventListener('abort',done,{once:true});
    });
  }
}

/** What a person can act on. The message itself may come from a program, so it goes no further. */
function draftFailure(reason: unknown): Pick<ProjectPlanningState, 'error' | 'cause'> {
  if (reason instanceof ReserveError) return { error: 'reserve' };
  if (isTeamSilence(reason)) return { error: 'offline' };
  const message = reason instanceof Error ? reason.message : '', cause = claudeCause(message);
  return message === deviceManagerErrors.timeout ? { error: 'timeout' }
    : message === deviceManagerErrors.invalidAnswer ? { error: 'answer' } : { error: 'agent', ...(cause && { cause }) };
}

/** A passage is precisely the text the person saw. Missing, truncated and newly protected passages all need review. */
function draftSources(data: PlanningInventory, ids: string[]) {
  const cards = new Map(data.cards.map(card => [card.id, card]));
  const sources: NonNullable<ProjectPlanningState['taskSources']> = [], unavailable: string[] = [];
  for (const id of ids) {
    const card = cards.get(id);
    try { sources.push({ id, text: selectedTaskText(card ? [card] : [], [id]) }); }
    catch { unavailable.push(id); }
  }
  return { sources, unavailable };
}

/** Recheck the selection against the displayed inventory, without binding a model call to later board moves. */
function draftRecipient(scope: PlanningScope, digest: string, sources: ProjectPlanningState['taskSources']) {
  const selection = createHash('sha256').update(JSON.stringify([digest, sources])).digest('hex');
  return (agent: AgentPreset, profile?: PlanningProfile) =>
    createHash('sha256').update(taskRecipient(scope, agent, profile)).update(selection).digest('hex');
}

/** One bounded local model job. Only confirmed apply or manual transfer requests can change the board. */
export class ProjectPlanningService {
  private job?:Job;
  private running?:Job;
  private closed=false;
  private applying=false;
  private drafting?: { scope: PlanningScope; requestId: string; controller: AbortController };
  get busy() { return !!this.running || !!this.drafting || this.applying; }
  constructor(private store:StudioStore, private remote:Remote, private manager?:Manager,
    private run:PlannerRunner=runIsolatedTextReview, /** A proposal is ready. */ private ready:()=>void=()=>{}) {}

  /** At most one, because this device keeps one proposal at a time. */
  finished():FinishedProposal[] {
    const job=this.job;
    return job?.finished && Date.now()-job.created<=lifetime
      ? [{...job.scope,id:job.id,agentId:job.agent.id,...job.finished}] : [];
  }

  private async projectName({projectId,team}:PlanningScope):Promise<string|undefined> {
    try {
      return team ? (await this.remote.workspace!(team.workspaceId)).projects.find(project=>project.id===projectId)?.name :
        this.store.project(projectId).name;
    } catch { return; }
  }

  private async inventory(scope:PlanningScope, includeDescriptions=false, taskDraft=false):Promise<PlanningInventory> {
    const {projectId,team,source}=scope;
    const change:PlanningChange = {action:'read', ...(source && {source}), ...(includeDescriptions && {includeDescriptions:true}),
      ...(taskDraft && {taskDraft:true}), whole:true};
    if (this.closed) throw Error(unavailable);
    const data=team ? await this.remote.projectPlanning({projectId,...team},change) :
      projectPlanningData(this.store,projectId,change);
    if (this.closed || data.cards.length>5000) throw Error(unavailable);
    if (projectPauseRequested(this.store,projectId)) return {...data,canPlan:false,canApply:false};
    return data;
  }

  private preferred(scope:PlanningScope) {
    return planningProfile(this.store,scope,this.remote,this.manager).catch(()=>({profileUnavailable:true,profile:undefined}));
  }

  private state(data:PlanningInventory,job?:Job,preferred?:Pick<ProjectPlanningState,'profile'|'profileUnavailable'|'profileGap'>):ProjectPlanningState {
    const agents=this.store.agents().filter(isTextAdvisor).map(({id,name,kind,model})=>({id,name,kind,model}));
    const profile=job?.profile ?? preferred?.profile;
    // Keep excerpts in the planning process. Renderer polling returns only the summary counts.
    const cards = data.cards.map(({description,descriptionTruncated,passages,...card})=>card);
    const batches=job?.batches ?? planningPortions(data.cards).length;
    return {...data,cards,cardReferences:(job?.data ?? data).cardReferences,descriptions:job?.descriptions,agents,profile,profileUnavailable:preferred?.profileUnavailable,
      profileGap:preferred?.profileGap,
      preferredAgentId:profile?.agentId ?? job?.agent.id,
      status:job?.status??'idle', jobId:job?.id, jobAgentId:job?.agent.id, jobGoal:job?.goal,
      batches,completed:job?.completed??0,total:planningCallLimit(batches),covered:job?.covered??0,...(job && {sorted:job.sorted}),
      suggestions:job?.suggestions??[],unclassified:job?.unclassified??[],error:job?.error,...(job?.cause && {cause:job.cause})};
  }

  private stop(job:Job,reason:'stopped'|'stale'|'timeout') {
    job.controller.abort();
    job.status=reason==='timeout' ? 'failed' : reason;
    job.suggestions=[];
    job.unclassified=[];
    if (reason==='timeout') job.error=reason;
    if (reason==='stale') { job.error='changed'; job.goal=''; }
  }

  private async current(job:Job) {
    const {team,projectId}=job.scope;
    if (this.closed || job.controller.signal.aborted || this.job!==job || projectPauseRequested(this.store,projectId))
      throw Error(unavailable);
    const agent=this.store.agents().find(a=>a.id===job.agent.id);
    if (!agent || !isTextAdvisor(agent) || JSON.stringify(agent)!==JSON.stringify(job.agent)) throw Error(unavailable);
    if (team) await this.remote.checkProjectPlanning({projectId,...team},job.digest,job.scope.source);
    else {
      const current=await this.inventory(job.scope);
      if (!current.canPlan || current.digest!==job.digest) throw Error(stale);
    }
    job.controller.signal.throwIfAborted();
  }

  /** Ends a plan that no longer applies. A team server that does not answer has not said so. */
  private async holds(job:Job) {
    try { await this.current(job); }
    catch (reason) {
      if (job.status==='running' && !isTeamSilence(reason)) this.stop(job,'stale');
      throw reason;
    }
  }

  /** The same check decides again when the person confirms. Without its answer, this proposal offers no references. */
  private async protections(job:Job) {
    const {projectId,team,source}=job.scope;
    const found=new Map<string,Pick<PlanningSuggestion,'protected' | 'waiting'>>();
    if (source || !job.data.cardReferences) return found;
    const ids=job.data.cards.map(card=>card.id);
    try {
      for (let start=0;start<ids.length;start+=REFERENCE_LIMIT) {
        const request={projectId,action:'preview' as const,cardIds:ids.slice(start,start+REFERENCE_LIMIT)};
        const result=team ? await this.remote.cardReferences?.({projectId,...team},request) : localCardReferences(this.store,request);
        for (const {id,protection,waiting} of result!.preview!)
          found.set(id,{...(protection && {protected:protection}),...(waiting.length && {waiting})});
      }
    } catch { job.data={...job.data,cardReferences:undefined}; }
    return found;
  }

  private async execute(job:Job,data:PlanningInventory,rows:ReturnType<typeof planningRows>) {
    let checking=false;
    const watch=setInterval(async()=>{
      if (checking || job.status!=='running') return;
      checking=true;
      await this.holds(job).catch(()=>{});
      checking=false;
    },4_000);
    const deadline=setTimeout(()=>{ if(job.status==='running') this.stop(job,'timeout'); },45*60_000);
    // Before every paid call and before the result, the server has to confirm that the plan still applies.
    const confirmed=()=>patiently(()=>this.holds(job),job.controller.signal);
    try {
      const answer=await designProjectPlan({cards:data.cards,rows,goal:job.goal,
        agent:job.profile ? {...job.agent,model:job.profile.model} : job.agent,effort:job.profile?.effort,columns:data.boardColumns,ideas:!!job.scope.source,
        signal:job.controller.signal,run:this.run,before:confirmed,
        progress:(covered,sorted)=>{ job.completed++; job.covered=covered; job.sorted=sorted; }});
      const [protections,projectName]=await Promise.all([this.protections(job),this.projectName(job.scope)]);
      await confirmed();
      job.controller.signal.throwIfAborted();
      const cards=new Map(data.cards.map(card=>[card.id,card]));
      const agents=this.store.agents().filter(agent=>agent.enabled);
      const mappings=boardReviewProfiles(this.store,job.scope);
      const names={code:'coding',planning:'planning',test:'testing',design:'design',general:null};
      job.suggestions=answer.suggestions.map(row=>{
        const matches=agents.filter(a=>a.role && a.role===names[row.role]);
        const reviewer=mappings.find(m=>m.role===row.reviewer);
        const {columnId,passage,area:topic,...rest}=row, found=protections.get(row.id);
        // An existing area stays. Reviewed or planned work keeps its place and version.
        const kept=data.boardColumns && cards.get(row.id)!.area;
        const name=job.scope.source ? row.phase : found?.protected ? undefined : topic;
        const area=kept || data.areas && name && !(job.scope.team && suspiciousTeamPlanText(name)) && name;
        return {...rest, ...found, ...(area && {area}), ...(columnId && !found?.protected && {columnId, ...(passage && {passage})}), agentName:matches.length===1 ? matches[0]!.name : undefined,
          reviewerName:reviewer ? agents.find(a=>a.id===reviewer.agent_id && isTextAdvisor(a))?.name : undefined };
      });
      job.unclassified=answer.unclassified;
      job.finished={at:new Date().toISOString(),...(projectName && {projectName})};
      job.status='ready';
    } catch (reason) {
      if (!job.controller.signal.aborted) {
        job.status='failed';
        job.error=isTeamSilence(reason) ? 'offline' : 'agent';
        job.cause=reason instanceof Error ? claudeCause(reason.message) : undefined;
      }
    } finally {
      clearInterval(watch);
      clearTimeout(deadline);
      if(this.running===job) this.running=undefined;
    }
    if (job.status==='ready') this.ready();
  }

  /** Send one confirmed set. After a lost answer, the current inventory decides instead of an error message. */
  private async promote(scope:PlanningScope,change:Extract<PlanningChange,{action:'apply'}>,before:PlanningInventory,
    job?:Job,choices?:PlanningChoice[]):Promise<ProjectPlanningState> {
    const {projectId,team}=scope;
    const open=pendingTransfer(this.store,scope);
    if (open) {
      // Settle an earlier transfer without an answer first. It stays on record until a read has reported its result.
      const current=await this.inventory(scope);
      if (current.digest!==before.digest || transferOutcome(open,current)==='saved') throw Error(stale);
    }
    const pending:PendingTransfer={digest:before.digest,completed:before.excluded.completed,
      ids:change.edits.map(edit=>edit.id),...(choices && {choices})};
    rememberTransfer(this.store,scope,pending);
    const sizes=new Map(before.cards.map(card=>[card.id,card.size]));
    let result:PlanningInventory;
    try {
      result=team ? await this.remote.projectPlanning({projectId,...team},change) :
        projectPlanningData(this.store,projectId,change);
    } catch (reason) {
      if (!team || rejected(reason)) {
        forgetTransfer(this.store,scope);
        throw reason;
      }
      let current:PlanningInventory;
      try { current=await this.inventory(scope); }
      catch (failure) {
        if (denied(failure)) throw reason;
        return {...this.state(before,job),interrupted:'unknown'};
      }
      if (transferOutcome(pending,current)==='saved') return this.promoted(scope,current,pending,true);
      forgetTransfer(this.store,scope);
      throw reason;
    }
    // The answer of a team server to a transfer names no sizes. Whatever is still open was there before.
    if (before.textLimit && !result.textLimit) result={...result,textLimit:before.textLimit,
      cards:result.cards.map(card=>({...card,size:sizes.get(card.id)}))};
    return this.promoted(scope,result,pending);
  }

  private async promoted(scope:PlanningScope,result:PlanningInventory,pending:PendingTransfer,recovered=false):Promise<ProjectPlanningState> {
    // The proposal belongs to the inventory before this transfer.
    if (this.job?.digest===pending.digest && sameScope(this.job.scope,scope)) this.job=undefined;
    let held:Pick<ProjectPlanningState,'held'|'heldUnavailable'>;
    try {
      finishTransfer(this.store,scope,result,pending,recovered);
      held={held:heldIdeas(this.store,scope,result)};
    } catch {
      forgetTransfer(this.store,scope);
      held={heldUnavailable:true};
    }
    // The cards exist already. A missing profile must not turn the result into an error.
    const preferred=result.canPlan ? await this.preferred(scope) : undefined;
    return {...this.state(result,undefined,preferred),...held,status:'applied',applied:pending.ids.length,
      ...(recovered && {interrupted:'saved' as const})};
  }

  /** Resolve only IDs proven by the original transfer. These labels belong to
   * the open dialog, never the saved draft, a planner prompt or a new receipt. */
  private async receiptViews({ projectId, team }: PlanningScope, ids: Set<string>) {
    const views = new Map<string, { currentTitle: string; revision: number }>();
    const take = ({ id, title, revision }: { id: string; title: string; revision: number }) => {
      if (!ids.has(id) || !Number.isSafeInteger(revision) || revision < 0 || !title.trim() ||
          title === '[Sensitive title hidden]' || suspiciousTeamPlanText(title)) return;
      views.set(id, { currentTitle: title, revision });
    };
    if (!team) {
      const row = this.store.db.prepare(`SELECT id, title, content_revision AS revision FROM cards
        WHERE id=? AND project_id=? AND archived_at IS NULL AND id NOT IN (SELECT card_id FROM local_card_trash)
          AND id NOT IN (SELECT id FROM card_references)`);
      for (const id of ids) {
        const card = row.get(id, projectId) as { id: string; title: string; revision: number } | undefined;
        if (card) take(card);
      }
      return views;
    }

    if (!this.remote.board || !this.remote.cardReferences) return views;
    const target = { projectId, ...team };
    const references = await this.remote.cardReferences(target, { projectId, action: 'list' });
    if (!references) return views;
    if (references.projectId !== projectId) throw Error(stale);
    const blocked = new Set(references.items.map(item => item.id));
    const board = await this.remote.board({ ...target, cards: 'all' });
    const cards = new Map(board.cards.map(card => [card.id, card]));
    if (cards.size !== board.cards.length) throw Error(stale);
    for (const id of ids) {
      if (blocked.has(id)) continue;
      let card = cards.get(id);
      if (!card && board.truncated) {
        const focused = await this.remote.board({ ...target, focusCardId: id });
        const matches = focused.cards.filter(item => item.id === id);
        if (matches.length > 1) throw Error(stale);
        card = matches[0];
      }
      if (card) take(card);
    }
    return views;
  }

  /** A conversation is private to the Ideas room. It neither replaces a board proposal nor creates a card. */
  private async taskDraft(scope: PlanningScope, request: TaskRequest): Promise<ProjectPlanningState> {
    if (scope.source !== 'ideas') throw Error(invalid);
    if (request.action === 'stopTasks') {
      if (this.drafting?.requestId !== request.requestId || !sameScope(scope, this.drafting.scope)) throw Error(stale);
      this.drafting.controller.abort();
      return { ...this.state(await this.inventory(scope)), status: 'stopped' };
    }
    const ids = request.ideaIds;
    if (!Array.isArray(ids) || ids.length > TASK_IDEA_LIMIT || new Set(ids).size !== ids.length || ![...ids].every(validId)) throw Error(invalid);
    const read = () => this.inventory(scope, !!ids.length, true);
    if (request.action === 'prepareTasks' || request.action === 'taskSection') {
      if (request.action === 'taskSection' && (this.drafting || !validId(request.id))) throw Error(invalid);
      const showReceipt = request.action === 'prepareTasks' ? !!request.checkPlan : request.operation === 'open';
      const session = scope.team && showReceipt ? await this.remote.checkoutSession?.(scope.team.workspaceId) : undefined;
      if (session && session.memberId !== scope.team?.expectedMemberId) throw Error(stale);
      const initial = await read();
      const preferred = initial.canPlan ? await this.preferred(scope) : undefined;
      // Loading a team profile can span a membership change. Authorize the final snapshot.
      const data = scope.team && initial.canPlan ? await read() : initial;
      const state = this.state(data, undefined, preferred);
      if (!data.canPlan) return state;
      const { sources, unavailable } = draftSources(data, ids);
      if (unavailable.length) return { ...state, status: 'failed', error: 'unsafe', taskChanges: unavailable };
      const recipient = draftRecipient(scope, data.digest, sources);
      const recipients = Object.fromEntries(this.store.agents().filter(isTextAdvisor)
        .map(agent => [agent.id, recipient(agent, preferred?.profile)]));
      const sections = () => taskSections(this.store, scope, sources, request.action === 'taskSection' ? request : undefined,
        request.action === 'prepareTasks' ? request.checkPlan : undefined,
        request.action === 'prepareTasks' ? request.checkAncestors : undefined);
      const result: ProjectPlanningState = { ...state, ...sections(),
        recipients, taskSources: sources, taskText: sources.map(source => source.text).join('\n\n') };
      const entries = [...(result.taskIdentity?.applied ?? []), ...(result.taskSection?.ancestors ?? [])];
      const proven = new Set<string>();
      for (const entry of entries) {
        delete entry.currentTitle;
        delete entry.revision;
        if (entry.cardId && validId(entry.cardId)) proven.add(entry.cardId);
      }
      if (showReceipt && proven.size && data.canApply && (!scope.team || session)) {
        const views = await this.receiptViews(scope, proven);
        if (scope.team && session) {
          // A role, the source ideas or the destination cards may have changed
          // while paging. Never fall back to a local card of the same name or ID.
          const now = await this.inventory(scope, false, true);
          if (!now.canPlan || !now.canApply || now.digest !== data.digest) throw Error(stale);
          await this.remote.checkoutSession!(scope.team.workspaceId, session);
        }
        if (this.closed || projectPauseRequested(this.store, scope.projectId)) throw Error(stale);
        // Only open and prepare are read operations. A prior receipt or its
        // original stage may have disappeared while the team board was loading.
        const current: Pick<ProjectPlanningState, 'taskIdentity' | 'taskSection'> = sections();
        if (JSON.stringify(current.taskIdentity) !== JSON.stringify(result.taskIdentity) ||
            JSON.stringify(current.taskSection?.ancestors) !== JSON.stringify(result.taskSection?.ancestors)) throw Error(stale);
        for (const entry of entries) {
          const view = entry.cardId && views.get(entry.cardId);
          if (view) Object.assign(entry, view);
        }
      }
      return result;
    }
    if (this.busy || !validId(request.requestId) || request.confirmed !== true || typeof request.digest !== 'string' ||
        !request.digest || request.digest.length > 64 ||
        request.remember !== undefined && request.remember !== true) throw Error(invalid);
    const controller = new AbortController();
    this.drafting = { scope, requestId: request.requestId, controller };
    try {
      let data = await read();
      if (!data.canPlan) throw Error(stale);
      const { sources, unavailable } = draftSources(data, ids);
      if (unavailable.length) throw Error(stale);
      const { profile } = await this.preferred(scope);
      const agent = this.store.agents().find(item => item.id === request.agentId && isTextAdvisor(item));
      if (!agent || request.recipient !== draftRecipient(scope, request.digest, sources)(agent, profile) ||
          request.remember && profile && profile.origin !== 'saved') throw Error(stale);
      const chosen = profile?.agentId === agent.id ? profile : undefined;
      const state = this.state(data);
      let prompt: string;
      try { prompt = taskPrompt(request); }
      catch { return { ...state, status: 'failed', error: 'unsafe' }; }
      const changed = new Set<string>();
      const verify = () => {
        controller.signal.throwIfAborted();
        const current = this.store.agents().find(item => item.id === agent.id);
        if (this.closed || projectPauseRequested(this.store, scope.projectId) || !current ||
            !isTextAdvisor(current) || JSON.stringify(current) !== JSON.stringify(agent)) throw Error(stale);
      };
      const check = async () => {
        verify();
        if (scope.team && data.canApply) {
          try {
            await this.remote.checkProjectPlanning({ projectId: scope.projectId, ...scope.team }, data.digest, scope.source);
            return verify();
          } catch (reason) {
            // Only a changed inventory or a write lock warrants another authenticated read.
            if (!(reason instanceof Error) || ![stale, TEAM_ORDER_LOCKED].includes(reason.message)) throw reason;
          }
        }
        // A running queue locks the ordinary digest endpoint. Avoid downloading every description on each tick.
        let next = await this.inventory(scope, false, true);
        verify();
        if (!next.canPlan) throw Error(stale);
        if (ids.length && next.digest !== data.digest) {
          next = await read();
          verify();
          if (!next.canPlan) throw Error(stale);
          const current = new Map(draftSources(next, ids).sources.map(({ id, text }) => [id, text]));
          for (const { id, text } of sources) if (current.get(id) !== text) changed.add(id);
        }
        data = next;
      };
      await check();
      if (changed.size) throw Error(stale);
      if (request.remember) rememberPlanningProfile(this.store, scope, agent.id);
      const holds = () => check().catch(reason => { if (!isTeamSilence(reason)) controller.abort(); throw reason; });
      let checking: Promise<void> | undefined;
      const watch = setInterval(() => {
        checking ??= holds().catch(() => {}).finally(() => { checking = undefined; });
      }, 4000);
      try {
        const taskPlan = await draftTasks(this.run, controller.signal, prompt, agent, chosen, request.depth);
        const preferred = request.remember ? await this.preferred(scope) : { profile };
        clearInterval(watch);
        await checking;
        await patiently(holds, controller.signal);
        controller.signal.throwIfAborted();
        const recipient = draftRecipient(scope, data.digest, sources);
        const recipients = changed.size ? {} : Object.fromEntries(this.store.agents().filter(isTextAdvisor)
          .map(item => [item.id, recipient(item, preferred.profile)]));
        return { ...this.state(data, undefined, preferred), recipients, status: 'ready', taskPlan, completed: 1, total: 1,
          ...(!changed.size && taskSections(this.store, scope, sources)),
          ...(changed.size && { taskChanges: [...changed], canApply: false, digest: request.digest }) };
      } catch (reason) {
        return controller.signal.aborted ? { ...state, cards: [], canPlan: false, canApply: false, status: 'stopped' }
          : { ...state, status: 'failed', ...draftFailure(reason) };
      } finally { clearInterval(watch); }
    } finally { this.drafting = undefined; }
  }

  async handle(request:ProjectPlanningRequest):Promise<ProjectPlanningState> {
    if (this.closed || !request) throw Error(unavailable);
    const scope=scopeOf(request);
    if (request.action === 'taskSection' || request.action === 'prepareTasks' || request.action === 'draftTasks' || request.action === 'stopTasks')
      return this.taskDraft(scope, request);
    if (this.drafting && ['start', 'apply', 'transfer'].includes(request.action)) throw Error(unavailable);
    const tracked=this.job;
    const job=tracked && sameScope(tracked.scope,scope) ? tracked : undefined;
    if (request.action==='transfer') {
      // Manual transfer never grants a model run, accepts arbitrary edits, or replaces an existing proposal.
      if (scope.source!=='ideas' || request.confirmed!==true || !validId(request.columnId) ||
          !Array.isArray(request.ideaIds) || !request.ideaIds.length || request.ideaIds.length>5000 ||
          request.ideaIds.some(id=>!validId(id)) || new Set(request.ideaIds).size!==request.ideaIds.length) throw Error(invalid);
      if (job || this.applying || this.running || projectPauseRequested(this.store,scope.projectId)) throw Error(stale);
      this.applying=true;
      try {
        const {projectId,team}=scope;
        const before=await this.inventory(scope);
        if (!before.canApply || request.digest!==before.digest ||
            !before.ideaColumns?.some(column=>column.id===request.columnId)) throw Error(stale);
        const available=new Map(before.cards.map(card=>[card.id,card]));
        const held=heldIdeas(this.store,scope,before);
        const deferred=new Map(held?.rows.map(row=>[row.id,row]));
        if (request.reviewed!==undefined && (!Array.isArray(request.reviewed) || request.reviewed.length>request.ideaIds.length))
          throw Error(invalid);
        if (request.references!==undefined && (!before.cardReferences || !Array.isArray(request.references) ||
            new Set(request.references).size!==request.references.length)) throw Error(invalid);
        const reviewed=new Set(request.reviewed), references=new Set(request.references);
        const edits=request.ideaIds.map(id=>{
          const card=available.get(id);
          if (!card) throw Error(stale);
          const area=before.areas && deferred.get(id)?.area;
          if (references.delete(id)) return {id,priority:'none' as const,after:[],reference:true as const,...(area && {area})};
          if (needsManualReview(effectiveKind(card,held,deferred.get(id))) && !reviewed.delete(id)) throw Error(invalid);
          return {id,priority:transferPriority(card,held,deferred.get(id)),after:[],...(area && {area})};
        });
        if (reviewed.size || references.size) throw Error(invalid);
        return await this.promote(scope,{action:'apply',source:'ideas',digest:before.digest,
          columnId:request.columnId,reorder:true,edits,confirmed:true,...placeOf(request,before)},before);
      } finally { this.applying=false; }
    }
    if ('jobId' in request && (!job || job.id!==request.jobId)) throw Error(stale);
    if (request.action==='stop' && job?.status==='running') this.stop(job,'stopped');
    if (request.action==='apply') {
      if (this.applying || !job || job.status!=='ready' || job.id!==request.jobId ||
          request.confirmed!==true || typeof request.reorder!=='boolean' || request.digest!==job.digest ||
          Date.now()-job.created>lifetime || projectPauseRequested(this.store,scope.projectId)) throw Error(stale);
      const edits=selectedEdits(job,request.edits);
      const choices=scope.source || request.choices || edits.some(edit=>edit.reference) ? checkedChoices(job.suggestions,edits.filter(edit=>scope.source || !sortsOnly(job.data,edit)),request.choices) : [];
      const base = {action:'apply' as const,digest:job.digest,edits,reorder:request.reorder,confirmed:true as const};
      if (scope.source && (!request.reorder || !job.data.ideaColumns?.some(col=>col.id===request.columnId))) throw Error(invalid);
      if (!scope.source && request.columnId !== undefined) throw Error(invalid);
      const place=placeOf(request,job.data);
      this.applying=true;
      try {
        if (scope.source)
          return await this.promote(scope,{...base,source:scope.source,columnId:request.columnId!,...place},job.data,job,choices);
        const {projectId,team}=scope;
        const result=team ? await this.remote.projectPlanning({projectId,...team},base) :
          projectPlanningData(this.store,projectId,base);
        this.job=undefined;
        return {...this.state(result),status:'applied',applied:edits.length};
      } finally { this.applying=false; }
    }
    if (request.action==='discard') {
      if (!job || job.id!==request.jobId || job.status==='running' || this.applying) throw Error(stale);
      this.job=undefined;
    }
    // The full board can exceed several megabytes. Poll only the authenticated
    // digest while this device still holds that exact snapshot.
    if (request.action==='status' && scope.team && job?.status==='running') {
      await this.holds(job).catch(()=>{});
      if (!job.controller.signal.aborted && job===this.job) return this.state(job.data,job);
    }
    const details=request.action==='start' && request.confirmed===true && request.includeDescriptions===true;
    let data=await this.inventory(scope,details);
    if (request.action==='start') {
      if (request.rememberProfile!==undefined && request.rememberProfile!==true) throw Error(invalid);
      const profile=request.profileKey!==undefined ? (await this.preferred(scope)).profile : undefined;
      if (request.profileKey!==undefined && (!profile || profile.key!==request.profileKey ||
          profile.agentId!==request.agentId || request.rememberProfile)) throw Error(stale);
      if (this.closed || projectPauseRequested(this.store,scope.projectId)) throw Error(stale);
      if (this.busy || !data.canPlan || !data.cards.length || request.confirmed!==true ||
          request.digest!==data.digest || typeof request.goal!=='string' || request.goal.length>1000 ||
          request.goal.includes('\0') || typeof request.agentId!=='string') throw Error(stale);
      if (scope.source==='ideas') {
        const ids = request.ideaIds;
        if (!Array.isArray(ids) || !ids.length || ids.length>data.cards.length || !data.ideaColumns?.length)
          throw Error(invalid);
        const selected = new Set(ids);
        const cards = data.cards.filter(card=>selected.has(card.id));
        if (cards.length!==ids.length) throw Error(invalid);
        data = {...data,cards};
      } else if (request.ideaIds!==undefined) throw Error(invalid);
      const agent=this.store.agents().find(a=>a.id===request.agentId);
      if (!agent || !isTextAdvisor(agent)) throw Error(invalid);
      const next:Job={ id:randomUUID(), scope, data, digest:data.digest,created:Date.now(),agent,profile,goal:request.goal.trim(),
        status:'running',controller:new AbortController(),completed:0,covered:0,batches:0,sorted:0,suggestions:[],unclassified:[] };
      if (details) next.descriptions = {
        used:data.cards.filter(c=>c.description).length,
        shortened:data.cards.filter(c=>c.description && c.descriptionTruncated).length,
        hidden:data.cards.filter(c=>!c.description && c.descriptionTruncated).length,
      };
      let rows:ReturnType<typeof planningRows>;
      try {
        assertSafeModelContext([{field:'Goal',text:next.goal}]);
        rows=planningRows(data.cards);
        next.batches=plannedPortions(data.cards,rows).length;
      } catch {
        return {...this.state(data),status:'failed',error:'unsafe'};
      }
      if (request.rememberProfile) rememberPlanningProfile(this.store,scope,agent.id);
      this.job=this.running=next;
      void this.execute(next,data,rows);
      return this.state(data,next);
    }
    if (!['read','status','stop','discard'].includes(request.action)) throw Error(invalid);
    const pending=request.action==='read' && !this.applying ? pendingTransfer(this.store,scope) : undefined;
    const interrupted=pending && transferOutcome(pending,data);
    if (interrupted==='saved') return this.promoted(scope,data,pending!,true);
    if (pending) forgetTransfer(this.store,scope);
    const active=this.job;
    const current=active && sameScope(active.scope,scope) ? active : undefined;
    if (current && (data.digest!==current.digest || !data.canPlan || Date.now()-current.created>lifetime))
      this.stop(current,'stale');
    const preferred=!current && data.canPlan && (request.action==='read' || request.action==='discard')
      ? await this.preferred(scope) : undefined;
    if (this.closed) throw Error(unavailable);
    // Never add ideas to an in-progress or ready preview when the user selected only a subset.
    if (current && current.digest===data.digest && scope.source && data.canPlan) data=current.data;
    return {...this.state(data,current,preferred),...(interrupted && {interrupted}),
      ...(!current && scope.source && {held:heldIdeas(this.store,scope,data)})};
  }

  cancelProject(projectId:string) {
    if (this.drafting?.scope.projectId === projectId) this.drafting.controller.abort();
    if (this.job?.scope.projectId===projectId) this.stop(this.job,'stale');
  }
  dispose() {
    this.closed=true;
    this.drafting?.controller.abort();
    if(this.job) this.stop(this.job,'stopped');
    this.job=undefined;
  }
}
