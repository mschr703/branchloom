import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowUpRight, Check, ListTree, X } from 'lucide-react';
import type { RoleScope } from '../../shared/custom-roles';
import { planDepths, type PlanDepth, type TaskRequest, checkedTaskPlan, LEFT_OUT, missingTasks, TASK_IDEA_LIMIT, TASK_MESSAGE_LIMIT, TASK_SOURCE_LIMIT, taskLayers, type TaskPlan, type TaskTransfer } from '../../shared/idea-task-plan';
import { claudeFailures } from '../../shared/claude-failures';
import type { ProjectPlanningState } from '../../shared/project-planning';
import { isTodoColumn } from '../../shared/queue-route';
import { PLAN_LIMITS } from '../../shared/workflow-plan';
import type { StarterCardsCall, TaskAppendPreview } from '../../shared/starter-pack';
import { deferSection, type TaskAncestor } from '../../shared/idea-task-ancestors';
import { IdeaTaskAncestors, taskAncestors } from './IdeaTaskAncestors';
import { IdeaTaskTarget } from './IdeaTaskTarget';
import { boardLabels } from '../board-language';
import { coreFailure, shownFailure } from '../phrase-book';
import { PlanDrafts } from '../plan-drafts';
import { useUiLanguage } from '../ui-language';
import { useModalDialog } from '../use-modal-dialog';
import { levelName } from './AgentSetup';
import { withProgram } from './AgentIdentity';
import { ProgramStatus, useDevicePrograms } from './AgentAvailability';
import { availabilityText } from './agent-availability-language';
import { reviewCopy } from './board-review-language';
import { ConversationPlanButton, useTaskWorkflow } from './ConversationPlan';
import { IdeaTaskGraph, TaskWaitNames, taskFieldIssue, type TaskFieldIssue } from './IdeaTaskGraph';
import { taskText } from './idea-task-language';
import { ideasCopy } from './ideas-language';
import { MemberAgentProfile } from './MemberAgentProfile';
import { planningText } from './project-planning-language';
import './idea-task-plan.css';

export type StarterPlan = { goal: string; firstProject?: true; consumed: () => void };
type Props = {
  scope: RoleScope;
  goal?: string;
  handoff?: { discussion: string; approved?: string; include: (key?: string) => void };
  inRoom?: boolean;
  /** Keep a plan opened from the board mounted even when the room already has the primary button. */
  roomHasEntry?: boolean;
  saveForPlan?: () => Promise<string | undefined>;
  hasQuestion?: boolean;
  chosen?: string[];
  starterPlan?: StarterPlan;
  disabled?: boolean;
  onApplied?: () => unknown;
  onOpenCard?: (id: string) => unknown;
};
type Approval = Extract<StarterCardsCall, { action: 'create' }>;
type Draft = {
  source: string; message: string; plan?: TaskPlan; depth?: PlanDepth; sectionId?: string;
  sources: NonNullable<ProjectPlanningState['taskSources']>; changed?: string[];
  focus: string; columnId: string; approval?: Approval; reserved?: string[];
  ancestors?: TaskAncestor[];
  stageChoice?: { keys: string[]; adding: boolean; sectionId?: string };
};

// Prefer a whole dependency layer near an even split. Leave room for all remaining
// tasks in the other templates and avoid a one-card handoff on either side.
function firstWorkflowStage(layers: ReturnType<typeof taskLayers>, count: number, includeLater = false) {
  const limit = PLAN_LIMITS.tasks, stages = Math.ceil(count / limit), target = count / stages;
  if (count <= limit) return count;
  let end = 0, best = 0;
  for (const layer of layers) {
    end += includeLater ? layer.length : layer.filter(task => !task.later).length;
    if (end > limit || count - end < 2) break;
    if (end < 2 || count - end > (stages - 1) * limit) continue;
    if (!best || Math.abs(end - target) < Math.abs(best - target)) best = end;
  }
  // A single wide layer may have to be split. Its existing order is stable.
  return best || Math.round(target);
}

const drafts = new PlanDrafts<Draft>();
const draftKey = (context: string, source: string, ids: string[]) => JSON.stringify([context, source, ids]);
const contextOf = (projectId: string, team?: Props['scope']['team']) => JSON.stringify([projectId, team?.workspaceId, team?.expectedMemberId]);
const unsent = (draft?: Draft) => !draft?.approval && draft?.plan?.tasks.length || 0;
/** How many tasks wait in the plan that opens in a project of one's own when no idea is selected. */
export const waitingTasks = (projectId: string) => unsent(drafts.get(draftKey(contextOf(projectId), '', [])));
function withoutCurrent(items: TaskAncestor[]) {
  return items.map(({ child, key, title, transferId, cardId }) => ({ child, key, title, transferId, ...(cardId && { cardId }) }));
}

/** Fresh answers may invalidate links, but never silently remove or redirect one. */
function refreshedLinks(kept: TaskAncestor[], live?: TaskAncestor[]): TaskAncestor[] {
  return withoutCurrent(kept).map(item => {
    const matches = live?.filter(row => row.child === item.child && row.key === item.key && row.transferId === item.transferId);
    const found = matches?.length === 1 && matches[0];
    return found && found.cardId && found.cardId === item.cardId && found.title === item.title
      ? { ...item, currentTitle: found.currentTitle, revision: found.revision } : item;
  });
}

function rememberDraft(key: string, draft: Draft) {
  drafts.delete(key);
  if (drafts.size >= 24) drafts.delete(drafts.keys().next().value!);
  drafts.set(key, draft.ancestors?.length ? { ...draft, ancestors: withoutCurrent(draft.ancestors) } : draft);
}
type Opening = { key: string; context: string; goal: string; chosen: string[] };

export function taskPlanningAvailable() {
  return typeof window !== 'undefined' && typeof window.studio?.projectPlanning === 'function' && typeof window.studio?.starterCards === 'function';
}

export function IdeaTaskPlan({ scope, goal = '', handoff, inRoom, roomHasEntry, saveForPlan, hasQuestion, chosen = [], starterPlan, disabled, onApplied, onOpenCard }: Props) {
  const t = taskText(useUiLanguage());
  const previewId = useId();
  const newNote = !scope.team && !chosen.length ? saveForPlan : undefined;
  const discussion = newNote ? undefined : handoff?.discussion;
  const [opened, setOpened] = useState<Opening>();
  const context = contextOf(scope.projectId, scope.team);
  const fingerprint = discussion ? JSON.stringify([context, chosen, discussion]) : undefined;
  const included = !!fingerprint && handoff?.approved === fingerprint;
  useEffect(() => {
    // Returning to a previous selection should not opt its private discussion back in.
    if (inRoom && handoff?.approved && !included) handoff.include(undefined);
  }, [inRoom, included, handoff?.approved, handoff?.include]);
  const open = (source: string, ids: string[], keySource = source) => setOpened({ key: draftKey(context, keySource, ids), context, goal: source, chosen: ids });
  const available = taskPlanningAvailable();
  useEffect(() => {
    if (available && starterPlan) { open(starterPlan.goal, [], starterPlan.firstProject ? '' : starterPlan.goal); starterPlan.consumed(); }
  }, [starterPlan, available]);
  if (!available) return null;
  const kept = newNote ? undefined : drafts.get(draftKey(context, included ? discussion! : goal, chosen));
  const waiting = unsent(kept), rest = kept?.approval && kept.plan ? kept.plan.tasks.length - kept.approval.cards.length : 0;
  const trigger = !roomHasEntry && <button type="button" className={inRoom ? 'primary-button' : 'secondary-button small'} disabled={disabled} aria-haspopup="dialog"
      aria-describedby={inRoom ? previewId : undefined}
      onClick={async () => {
        if (!newNote) return open(included ? discussion! : goal, chosen);
        const id = await newNote();
        if (id) open('', [id]);
      }}>
      <ListTree size={16} aria-hidden />{t(newNote ? 'saveAndPlan' : 'plan')}</button>;
  return <>
    {inRoom ? <div className="idea-plan-entry" data-start={!chosen.length || undefined}>
      <small role="status">{newNote ? t('noteContext') : chosen.length ? t('selectedIdeas') + ' · ' + chosen.length : t('noSelection')}</small>
      {discussion && <label><input type="checkbox" disabled={disabled} checked={included}
        onChange={event => handoff?.include(event.currentTarget.checked ? fingerprint : undefined)} />{t('handoff')}</label>}
      {trigger}
      <small id={previewId}>{waiting ? t('draftWaiting').replace('{count}', String(waiting)) : rest > 0 ? t('deferredWaiting').replace('{count}', String(rest)) : t(hasQuestion ? 'openQuestion' : newNote ? 'notePreview' : chosen.length || discussion ? 'preview' : 'startPreview')}</small>
    </div> : trigger}
    {!!goal && <ConversationPlanButton scope={scope} goal={goal} disabled={disabled} templateLabel={t('workflow')} />}
    {opened?.context === context && createPortal(<PlanDialog key={opened.key} opening={opened} scope={scope} close={() => setOpened(undefined)}
      onApplied={onApplied} onOpenCard={onOpenCard} />, document.body)}
  </>;
}

function PlanDialog({ scope, opening, close, onApplied, onOpenCard }: Pick<Props, 'scope' | 'onApplied' | 'onOpenCard'> & {
  opening: Opening; close: () => void;
}) {
  const language = useUiLanguage(), t = taskText(language), p = planningText(language, true), b = boardLabels(language), r = reviewCopy(language);
  const openWorkflow = useTaskWorkflow(scope);
  const dialog = useModalDialog(), request = useRef(''), locked = useRef(false);
  const canceled = useRef(''), stopInFlight = useRef(''), focusAfter = useRef<boolean | 'saved' | HTMLButtonElement>(false);
  const [data, setData] = useState<ProjectPlanningState>();
  const [draft, setDraft] = useState<Draft>();
  const [transfer, setTransfer] = useState<TaskTransfer | { state: 'kept'; planId: string; appended?: never }>();
  const [targeting, setTargeting] = useState(false);
  const [agentId, choose] = useState(''), [remember, setRemember] = useState(false);
  const [editedTitle, setEditedTitle] = useState<string>();
  const [notice, inform] = useState<'stopped' | 'discarded'>();
  const issueId = useId(), stageSizeId = useId(), requestInfoId = useId();
  const [repair, setRepair] = useState<TaskFieldIssue | 'message'>();
  const [region, show] = useState<'list' | 'talk' | 'edit'>('list');
  const [pending, setPending] = useState<'read' | 'draft' | 'stopping' | 'apply' | 'transferring' | undefined>('read'), [error, fail] = useState('');
  const [reload, read] = useState(0);
  const props = { ...scope, source: 'ideas' as const };
  const prepare = (checkPlan?: TaskPlan, ancestors?: TaskAncestor[]) => window.studio.projectPlanning({ ...props, action: 'prepareTasks', ideaIds: opening.chosen,
    ...(checkPlan && { checkPlan, ...(ancestors?.length && { checkAncestors: withoutCurrent(ancestors) }) }) });
  const initial = (response: ProjectPlanningState): Draft => {
    const source = [opening.goal, response.taskText].filter(Boolean).join('\n\n');
    return { source, sources: response.taskSources ?? [],
      columnId: (response.ideaColumns?.find(isTodoColumn) ?? response.ideaColumns?.[0])?.id ?? '',
      focus: '', message: '' };
  };
  function review(response: ProjectPlanningState, kept?: Draft) {
    if (response.status === 'stale' || response.error === 'changed') { fail(p('stale')); return false; }
    if (!response.canPlan) { setData(undefined); fail(p('unavailable')); return false; }
    if (response.status === 'failed' && !(kept && response.taskChanges?.length)) {
      fail(p(response.error ?? 'unavailable')); return false;
    }
    setData(response);
    if (kept?.sectionId && !kept.approval && response.taskSections && !response.taskSections.some(item => item.id === kept.sectionId)) {
      drafts.delete(opening.key); setDraft(initial(response)); fail(p('stale')); return false;
    }
    if (!kept) { setDraft(initial(response)); return true; }
    if (kept.approval) { setDraft(kept); return true; }
    const now = new Map(response.taskSources?.map(({ id, text }) => [id, text]));
    const changed = response.taskChanges ?? kept.sources.filter(({ id, text }) => now.get(id) !== text).map(source => source.id);
    // Never silently replace a conversation or its manual edits with a new selection.
    setDraft({ ...kept, changed });
    if (changed.length) { show('talk'); return false; }
    return true;
  }
  function update(patch: Partial<Draft>) {
    inform(undefined);
    setDraft(current => {
      if (!current) return current;
      const revised = patch.plan !== undefined || patch.source !== undefined;
      return { ...current, ...(revised && { sectionId: undefined, stageChoice: undefined }), ...patch };
    });
  }
  useEffect(() => { if (draft) rememberDraft(opening.key, draft); }, [opening.key, draft]);
  useEffect(() => {
    let current = true;
    setPending('read'); fail(''); setTransfer(undefined); setDraft(undefined); setData(undefined); setTargeting(false);
    async function load() {
      // The selected ideas may have changed since confirmation. Check the original transfer first.
      const saved = await window.studio.taskTransfer({ ...scope, action: 'read' });
      if (!current) return;
      if (saved) { setTransfer(saved); return; }
      if (opening.chosen.length > TASK_IDEA_LIMIT) { fail(t('tooMuch')); return; }
      const kept = drafts.get(opening.key);
      let check = kept?.ancestors?.length || kept?.reserved?.length ? kept?.plan : undefined;
      // An unfinished edit is still editable, but cannot reuse an old card revision.
      if (check) try { checkedTaskPlan(check); } catch { check = undefined; }
      const response = await prepare(check, kept?.ancestors);
      if (!current) return;
      review(response, kept?.ancestors?.length ? { ...kept,
        ancestors: refreshedLinks(kept.ancestors, response.taskSection?.ancestors) } : kept);
      choose(response.profile?.agentId ?? ''); setRemember(false);
    }
    void load().catch(() => { if (current) fail(p('unavailable')); }).finally(() => { if (current) setPending(undefined); });
    return () => { current = false; };
  }, [reload]);
  useEffect(() => () => {
    if (request.current) void window.studio.projectPlanning({ ...props, action: 'stopTasks', requestId: request.current }).catch(() => undefined);
    request.current = '';
  }, []);

  const busy = !!pending, agent = data?.agents.find(item => item.id === agentId);
  const profile = data?.profile?.agentId === agentId ? data.profile : undefined;
  const plan = draft?.plan, nodes = plan?.tasks ?? [], layers = taskLayers(nodes);
  const active = layers.flat().filter(task => !task.later);
  // deferSection returns an explicit list of earlier links, even for an independent continuation.
  // A continuation can select a complete stage at once. Never grow a partial selection or an ordinary parked draft.
  const continuation = !!draft?.ancestors && !!nodes.length;
  const nextStage = continuation && !active.length;
  const stageSize = nextStage ? firstWorkflowStage(layers, nodes.length, true) :
    scope.team && active.length > PLAN_LIMITS.tasks ? firstWorkflowStage(layers, active.length) : 0;
  const teamLimit = t('teamLimit').replace('{limit}', String(PLAN_LIMITS.tasks));
  const prior = taskAncestors(active, draft?.ancestors);
  const external = new Set(prior.rows.map(row => row.key));
  // Show known links even before selection. Only the active review above can authorise a transfer.
  const visible = draft?.ancestors?.length && nodes.length !== active.length
    ? taskAncestors(nodes.map(node => ({ ...node, later: false })), draft.ancestors) : prior;
  const earlierNames = new Map(visible.rows.filter(row => row.parents.every(parent => !parent.issue))
    .map(row => [row.key, row.parents.map(parent => parent.name)]));
  const approval = draft?.approval;
  const independent = active.filter(task => !task.after.length && !external.has(task.key)).length;
  const selection = t(continuation ? 'stageSelection' : 'taskSelection')
    .replace('{n}', String(active.length)).replace('{total}', String(nodes.length));
  const dependencies = t('dependencies').replace('{free}', String(independent)).replace('{linked}', String(active.length - independent));
  const missing = missingTasks(nodes).length > 0;
  let invalid = false;
  try { if (nodes.length) checkedTaskPlan(plan); } catch { invalid = true; }
  const issue = invalid ? taskFieldIssue(nodes, editedTitle) : undefined;
  useEffect(() => {
    if (repair === 'message') {
      if (region !== 'talk') return;
      dialog.current?.querySelector<HTMLTextAreaElement>('.itp-change')?.focus();
      setRepair(undefined);
      return;
    }
    if (!repair || region !== 'edit' || draft?.focus !== repair.key) return;
    dialog.current?.querySelector<HTMLTextAreaElement>('.itp-editor [data-field=' + repair.field + ']')?.focus();
    setRepair(undefined);
  }, [repair, region, draft?.focus, dialog]);
  const long = (draft?.source.length ?? 0) > TASK_SOURCE_LIMIT;
  const recipient = data?.recipients?.[agentId];
  const choices = !transfer && !approval && data?.canPlan ? data.agents : [];
  const programs = useDevicePrograms(choices, JSON.stringify([opening.context, reload, data?.recipients]));
  const program = availabilityText(language);
  const detected = programs.status(agent);
  const unavailable = detected !== null && detected !== 'found';
  const absent = !!choices.length && choices.every(item => {
    const state = programs.status(item);
    return state === 'missing' || state === 'unresolved';
  });
  useEffect(() => { if (pending) inform(undefined); }, [pending]);
  const reserved = draft?.reserved?.length ? new Set(draft.reserved) : undefined;
  const bound = !!reserved || data?.taskSections?.some(section => section.id === draft?.sectionId && section.bound);
  const asking = pending === 'draft' || pending === 'stopping';
  useEffect(() => {
    const area = dialog.current;
    if (!area?.open) return;
    if (pending === 'draft') area.querySelector<HTMLButtonElement>('.itp-stop')?.focus();
    if (pending || !focusAfter.current) return;
    const restore = focusAfter.current;
    focusAfter.current = false;
    if (restore instanceof HTMLButtonElement) {
      if (area.contains(restore) && (document.activeElement === document.body || document.activeElement === area))
        restore.focus({ preventScroll: true });
      return;
    }
    const target = area.querySelector<HTMLElement>('.itp-message, .itp-created, .itp-receipt button') ??
      (restore === 'saved' ? area.querySelector<HTMLElement>('.itp-stage-saved') : null) ??
      (region === 'list' ? area.querySelector<HTMLElement>('.itp-node button[aria-pressed=true]') : null) ??
      [...area.querySelectorAll<HTMLTextAreaElement>('.itp-talk textarea')].at(-1);
    target?.focus();
  }, [pending, region, dialog, transfer, bound, draft?.sectionId, error]);
  const changed = draft?.sources.filter(source => draft.changed?.includes(source.id)) ?? [];
  const taken = reserved ? nodes.filter(item => reserved.has(item.key)) : active;
  const depth = draft?.depth ?? 'full';
  const combined = [draft?.source, draft?.message].filter(Boolean).join('\n\n');
  const canSend = !!(!bound && !unavailable && combined.length <= TASK_SOURCE_LIMIT && !changed.length && data?.canPlan && agent && recipient && draft && (draft.source.trim() || draft.message.trim()) && (!plan?.tasks.length || draft.message.trim()) && !long && !invalid && !missing);
  const target = data?.ideaColumns?.find(column => column.id === draft?.columnId);
  const canApply = !!(prior.valid && !bound && !changed.length && target && data?.canApply && data.canPlan && active.length && !missing && !invalid && !draft?.message.trim());
  const single = !prior.rows.length && active.length === 1 && !active[0]!.after.length ? active[0] : undefined;
  const addition = single && [single.title.trim(), single.result.trim(), t('test') + ' · ' + single.test.trim()].join('\n\n');
  const compare = targeting && !!addition && canApply && !approval;
  const incomplete = approval?.plan?.append ? t('pendingAppend') : t('incomplete');
  async function stop() {
    const requestId = request.current;
    if (!requestId || stopInFlight.current === requestId) return;
    // The request may still deliver a proposal while cancellation travels back to the device.
    canceled.current = stopInFlight.current = requestId;
    setPending('stopping'); fail('');
    try {
      const result = await window.studio.projectPlanning({ ...props, action: 'stopTasks', requestId });
      if (result.status !== 'stopped') throw Error();
    } catch {
      if (request.current !== requestId) return;
      stopInFlight.current = '';
      setPending('draft'); fail(t('stopFailed'));
    }
  }
  async function ask() {
    if (locked.current || !canSend || !draft || !recipient || !data) return;
    locked.current = true;
    const requestId = request.current = crypto.randomUUID();
    focusAfter.current = true;
    setPending('draft'); fail('');
    try {
      const result = await window.studio.projectPlanning({ ...props, action: 'draftTasks', confirmed: true, requestId, ideaIds: opening.chosen,
        digest: data.digest, agentId, recipient, depth, text: draft.source, message: draft.message, plan: plan?.tasks.length || plan?.question ? plan : undefined, ...(remember && { remember: true as const }) });
      if (request.current !== requestId) return;
      if (canceled.current === requestId) {
        fail(''); inform(result.status === 'stopped' ? 'stopped' : 'discarded');
        return;
      }
      if (result.recipients) { setData(result); setRemember(false); }
      if (result.status === 'stale' || result.error === 'changed') { fail(p('stale')); return; }
      if (!result.taskPlan) {
        fail(result.cause ? shownFailure(language, claudeFailures[result.cause]) : p(result.status === 'stopped' ? 'stopped' : result.error ?? 'agent'));
        return;
      }
      const revision = { ...result.taskPlan, tasks: result.taskPlan.tasks.map(item => ({ ...item })) };
      // A regenerated key is not a licence to move a live dependency to another task.
      // Keep the editable draft intact if a rewrite cannot be matched exactly.
      if (draft.ancestors?.some(edge => {
        const before = nodes.find(task => task.key === edge.child);
        const after = revision.tasks.find(task => task.key === edge.child);
        return !before || !after || before.title.trim() !== after.title.trim();
      })) { fail(t('keepLinks')); return; }
      // The manager can revise a proposal, but a person's deferral survives
      // the rewrite. Ambiguous replacements stay out of the selected set.
      const savedForLater = nodes.filter(task => task.later);
      for (const task of revision.tasks) {
        if (savedForLater.some(before => before.key === task.key || before.title.trim() === task.title.trim())) task.later = true;
      }
      show(revision.tasks.length && !result.taskChanges?.length ? 'list' : 'talk');
      update({ plan: revision, changed: result.taskChanges, source: combined, message: '',
        focus: revision.tasks.find(task => task.key === draft.focus)?.key ?? revision.tasks[0]?.key ?? '' });
    } catch {
      if (request.current === requestId) {
        if (canceled.current === requestId) { fail(''); inform('discarded'); }
        else fail(p('stale'));
      }
    }
    finally {
      if (request.current === requestId) {
        request.current = canceled.current = stopInFlight.current = '';
        locked.current = false; setPending(undefined);
      }
    }
  }
  async function section(operation: 'save' | 'open' | 'remove' | 'clearOthers', id: string, next?: string) {
    if (!data?.taskSelection || !draft || busy || locked.current || changed.length || approval) return;
    if (operation === 'save' && (!plan || !nodes.length || invalid || missing || long || draft.message.trim())) return;
    const empty = !plan && !draft.source.trim() && !draft.message.trim();
    if (!(operation === 'open' && empty) && !window.confirm(t(operation === 'save' ? 'saveHint' : operation === 'open' ? 'replaceStage' : operation === 'clearOthers' ? 'clearStages' : 'discardStage'))) return;
    const base = { action: 'taskSection', source: 'ideas', ideaIds: opening.chosen, selection: data.taskSelection, id } as const;
    const call: Extract<TaskRequest, { action: 'taskSection' }> = operation === 'save'
      ? { ...base, operation, confirmed: true, section: { plan: plan!, depth, text: draft.source,
          ...(draft.ancestors?.length && { ancestors: withoutCurrent(draft.ancestors) }) } }
      : operation === 'open' ? { ...base, operation } : { ...base, operation, confirmed: true };
    locked.current = true;
    if (operation === 'save' || operation === 'open') focusAfter.current = true;
    setPending('read'); fail('');
    try {
      const current = await window.studio.projectPlanning({ ...scope, ...call });
      if (!dialog.current?.open) return;
      if (!current.canPlan || current.taskSelection !== data.taskSelection || !current.taskSections) {
        fail(p('stale')); return;
      }
      setData(current);
      if (operation === 'open') {
        const saved = current.taskSection;
        if (!saved) { fail(p('stale')); return; }
        setDraft({ ...initial(current), depth: saved.depth, source: saved.text, plan: saved.plan, ancestors: saved.ancestors,
          sectionId: id, reserved: current.taskIdentity?.reserved, focus: saved.plan.tasks[0]!.key });
        show('list');
      } else if (operation === 'save') {
        if (!current.taskSavedId || !current.taskSections.some(item => item.id === current.taskSavedId)) throw Error();
        if (next) startStage(next);
        else {
          focusAfter.current = 'saved';
          update({ sectionId: current.taskSavedId });
        }
      } else {
        for (const [key, kept] of drafts) {
          if (!kept.sectionId || kept.approval || JSON.parse(key)[0] !== opening.context) continue;
          if (!current.taskSections.some(item => item.id === kept.sectionId) && (operation === 'clearOthers' || kept.sectionId === id))
            drafts.delete(key);
        }
        if (draft.sectionId === id) { setDraft(initial(current)); show('talk'); }
      }
    } catch { fail(p('stale')); }
    finally { locked.current = false; setPending(undefined); }
  }
  function toggleStage() {
    if (!draft || !plan || busy || bound || approval || missing || locked.current) return;
    const undo = draft.stageChoice;
    if (!undo && !stageSize) return;
    const adding = undo?.adding ?? nextStage;
    const keys = undo?.keys ?? (adding ? layers.flat().slice(0, stageSize) : active.slice(stageSize)).map(task => task.key);
    // Only the topological prefix changes. Earlier card links are still reviewed on the selected children.
    const later = adding ? !!undo : !undo;
    const tasks = nodes.map(task => keys.includes(task.key) ? { ...task, later } : task);
    if (missingTasks(tasks).length) return;
    update({ plan: { ...plan, tasks }, ...(undo ? { sectionId: undo.sectionId } :
      { stageChoice: { keys, adding, sectionId: draft.sectionId } }) });
    show('list');
  }
  function deferred() {
    if (!plan || !bound) return;
    const rest = deferSection(plan, taken, data?.taskIdentity, draft?.ancestors);
    const checks = rest.ancestors.filter(edge => taken.some(item => item.key === edge.key)).map(edge =>
      t('prior') + ' · ' + edge.title + ' → ' + rest.plan.tasks.find(item => item.key === edge.child)?.title);
    const text = [draft!.source, ...checks].join('\n\n');
    focusAfter.current = true;
    update({ ...rest, sectionId: undefined, reserved: undefined, focus: rest.plan.tasks[0]?.key ?? '',
      source: text.length <= TASK_SOURCE_LIMIT ? text : draft!.source, message: '' });
    show('list');
  }
  function startStage(label: string) {
    if (!draft || !plan) return;
    // The full brief remains editable. No new call until the user reviews and sends it.
    const source = [draft.source, t('previously') + ' · ' + active.map(node => node.title).join(', '),
      ...(plan.assumptions ?? []).map(item => t('assumptions') + ' · ' + item),
      ...(plan.gaps ?? []).map(item => t('gaps') + ' · ' + item),
      t('continue') + ' · ' + label].join('\n\n');
    update({ source, plan: undefined, ancestors: undefined, sectionId: undefined, reserved: undefined, message: '', focus: '' });
    show('talk');
  }
  // A team may have accepted the last card even if the reply was lost.
  // Read only the original transfer. Never infer its state from a list of returned titles.
  async function checkTransfer(planId: string, { afterKeep, reason, count }: { afterKeep?: boolean; reason?: string; count?: number }) {
    if (!dialog.current?.open) return;
    focusAfter.current = true;
    try {
      const current = await window.studio.taskTransfer({ ...scope, action: 'read' });
      if (!dialog.current?.open) return;
      if (!current && !afterKeep) { fail(reason || t('incomplete')); return; }
      if (!current || current.planId !== planId || current.state === 'aside' || current.appended ||
          current.state === 'complete' && count !== undefined && current.cardIds.length !== count) throw Error();
      setTransfer(current);
      if (current.state === 'complete') {
        try { await onApplied?.(); } catch { fail(p('refreshFailed')); }
      } else if (afterKeep) fail(t('orderUnknown'));
      else if (!current.orderPending && reason) fail(reason);
    } catch {
      if (!dialog.current?.open) return;
      setTransfer(undefined); setDraft(undefined); setData(undefined);
      fail(afterKeep ? t('orderUnknown') : p('unavailable'));
    }
  }

  async function apply(append?: TaskAppendPreview) {
    if (locked.current || !draft || !data?.canApply || transfer || !approval && !canApply) return;
    if (!approval && (compare !== !!append || append && (!addition || append.target.source !== data.digest))) return;
    locked.current = true;
    const trigger = document.activeElement;
    setPending('apply'); fail('');
    let call = approval;
    try {
      // The write checks this full digest again. A retry must retain its exact approval and mutation IDs.
      if (!call) {
        const fresh = await prepare(plan, draft.ancestors);
        if (!dialog.current?.open || !review(fresh, draft)) return;
        if (prior.rows.length) {
          const links = refreshedLinks(draft.ancestors ?? [], fresh.taskSection?.ancestors);
          const live = taskAncestors(active, links);
          if (append || !live.valid || JSON.stringify([...live.existing]) !== JSON.stringify([...prior.existing]) ||
            JSON.stringify(live.rows) !== JSON.stringify(prior.rows)) {
            update({ ancestors: links });
            fail(p('stale'));
            return;
          }
        }
        if (fresh.taskIdentity?.reserved.length) {
          update({ reserved: fresh.taskIdentity.reserved });
          show('talk'); return;
        }
        let sectionId = draft.sectionId;
        let stored = fresh.taskSections?.find(item => item.id === sectionId);
        if (fresh.taskIdentity?.bound || sectionId && (!stored || stored.bound ||
            fresh.taskIdentity && stored.transferId !== fresh.taskIdentity.transferId)) {
          fail(p('stale')); return;
        }
        const column = fresh.ideaColumns?.find(item => item.id === (append?.target.columnId ?? draft.columnId));
        if (!fresh.canApply || !column || (append ? append.target.source !== fresh.digest : column.name !== target?.name)) {
          fail(p('stale')); return;
        }
        const preserve = !sectionId && !!fresh.taskSelection && (nodes.length > active.length || !!plan?.next?.length);
        // The first question determines the dialog's heading and action. A card title can itself be a question.
        const confirmation = append ? [t('appendAsk'), column.name + ' · ' + append.title, addition,
          scope.team && t('shareAppend'), t('unchanged'), preserve && t('saveWithApproval')] :
          [t('approve'), scope.team && active.length > PLAN_LIMITS.tasks && teamLimit + ' ' + t('teamAll'),
            active.map((node, index) => (index + 1) + '. ' + node.title).join('\n'), p('target') + ' · ' + column.name,
            scope.team ? t('team') : t('localCriteria'), t('onlyNew'), p('safe'), preserve && t('saveWithApproval')];
        if (!window.confirm(confirmation.filter(Boolean).join('\n\n'))) {
          if (trigger instanceof HTMLButtonElement) focusAfter.current = trigger;
          return;
        }
        if (preserve) {
          const saved = await window.studio.projectPlanning({ ...props, action: 'taskSection', operation: 'save',
            selection: fresh.taskSelection!, ideaIds: opening.chosen, confirmed: true, id: crypto.randomUUID(),
            section: { plan: plan!, depth, text: draft.source,
              ...(draft.ancestors?.length && { ancestors: withoutCurrent(draft.ancestors) }) } });
          if (!dialog.current?.open) return;
          sectionId = saved.taskSavedId;
          stored = saved.taskSections?.find(item => item.id === sectionId);
          if (!saved.canPlan || !sectionId || !stored || saved.taskSelection !== fresh.taskSelection) {
            fail(p('stale')); return;
          }
          setData(saved);
          update({ sectionId });
          if (stored.bound || !saved.canApply || saved.digest !== fresh.digest) { fail(p('stale')); return; }
        }
        call = { ...scope, action: 'create', columnId: column.id, ordered: true,
          plan: { id: stored?.transferId ?? fresh.taskIdentity?.transferId ?? crypto.randomUUID(), confirmed: true, digest: fresh.digest,
            ...(append && { append: append.target, confirmationId: crypto.randomUUID() }),
            ...(fresh.taskSelection && { sourceIds: fresh.taskSources?.map(source => source.id) ?? [] }) },
          cards: active.map(({ key, title, result, test, after, priority, role }) => ({
            key, title: title.trim(), after, priority,
            ...(prior.existing.has(key) && { existing: prior.existing.get(key)! }),
            // A local card has one editable source of truth for its test, including after a review.
            ...(!append && !scope.team && { criterion: test.trim() }),
            description: append ? addition! : [result.trim(), scope.team && t('test') + ' · ' + test.trim(),
              role === 'manual' ? t('myself') : p('byRole') + ' · ' + p(role)].filter(Boolean).join('\n\n'),
          })) };
        // A successful write can lose its reply, even if this dialog unmounts during the request.
        const confirmed = { ...draft, sectionId, approval: call };
        rememberDraft(opening.key, confirmed);
        setDraft(confirmed);
        setTargeting(false);
      }
      const expected = call.cards;
      if (!call.plan?.append) setPending('transferring');
      const result = await window.studio.starterCards(call);
      if (!dialog.current?.open) return;
      if (result.notApplied && !result.cards.length) {
        update({ approval: undefined });
        fail(call.plan?.append ? p('stale') : p('applyFailed'));
        return;
      }
      if (result.failure || result.unordered || result.cards.length !== call.cards.length ||
        call.plan?.append && result.cards[0]?.cardId !== call.plan.append.id ||
        result.cards.some((card, index) => !card.cardId || card.key !== expected[index]?.key) ||
        new Set(result.cards.map(card => card.cardId)).size !== call.cards.length) {
        if (scope.team && call.plan && !call.plan.append) {
          const reason = result.failure && coreFailure(language, result.failure);
          await checkTransfer(call.plan.id, { count: expected.length, reason: reason ?? undefined });
          return;
        }
        if (scope.team && call.plan?.append && result.pendingDeliveryId)
          setTransfer({ state: 'pending', planId: call.plan.id, appended: true, deliveryId: result.pendingDeliveryId, titles: expected.map(card => card.title) });
        fail((result.failure && coreFailure(language, result.failure)) || (call.plan?.append ? t('pendingAppend') : t('incomplete')));
        return;
      }
      // Only a deliberate action on the receipt acknowledges it. The app may close before it is shown.
      focusAfter.current = true;
      setTransfer({ state: 'complete', planId: call.plan!.id, cardIds: result.cards.map(card => card.cardId!),
        ...(!call.plan?.append && nodes.length > call.cards.length && (draft.sectionId || data.taskSelection) &&
          { deferredCount: nodes.length - call.cards.length }),
        ...(call.plan?.append && { appended: true }) });
      try { await onApplied?.(); } catch { fail(p('refreshFailed')); }
    } catch {
      if (scope.team && call?.plan && !call.plan.append) await checkTransfer(call.plan.id, { count: call.cards.length });
      else fail(call?.plan?.append ? t('pendingAppend') : call ? t('incomplete') : p('applyFailed'));
    }
    finally { locked.current = false; setPending(undefined); }
  }
  function finishApproval(planId: string, editable: boolean, orderOnly: boolean) {
    for (const [key, kept] of drafts) {
      const call = kept.approval;
      if (!call?.plan || call.plan.id !== planId || orderOnly && call.plan.append || call.projectId !== scope.projectId ||
          call.team?.workspaceId !== scope.team?.workspaceId || call.team?.expectedMemberId !== scope.team?.expectedMemberId) continue;
      if (editable) drafts.set(key, { ...kept, approval: undefined });
      else drafts.delete(key);
    }
  }
  const overLimit = !!scope.team && transfer?.state === 'complete' && !transfer.appended && transfer.cardIds.length > PLAN_LIMITS.tasks;
  const offerWorkflow = !!openWorkflow && !overLimit && transfer?.state === 'complete' && !transfer.appended && transfer.cardIds.length > 1;
  const mayLeaveWorkflow = () => !scope.team || !offerWorkflow || window.confirm(t('leaveWorkflow'));
  const orderPending = !!scope.team && transfer?.state === 'pending' && !transfer.appended &&
    transfer.orderPending === true && !!transfer.deliveryId;
  async function continueTransfer() {
    if (busy || locked.current || transfer?.state !== 'complete' || !transfer.deferredCount || transfer.appended) return;
    locked.current = true;
    setPending('read'); fail('');
    try {
      const current = await prepare();
      const matches = current.taskSections?.filter(item => item.transferId === transfer.planId && item.bound &&
        item.count === transfer.cardIds.length + transfer.deferredCount!);
      if (!current.canPlan || !current.canApply || !current.taskSelection || matches?.length !== 1) throw Error();
      const saved = await window.studio.projectPlanning({ ...props, action: 'taskSection', operation: 'open',
        ideaIds: opening.chosen, selection: current.taskSelection, id: matches[0]!.id });
      const stage = saved.taskSection, receipt = saved.taskIdentity;
      if (!dialog.current?.open) return;
      if (!saved.canPlan || !saved.canApply || saved.taskSelection !== current.taskSelection ||
          !stage || !receipt?.bound || receipt.transferId !== transfer.planId ||
          receipt.applied?.length !== transfer.cardIds.length ||
          receipt.applied.some((row, i) => row.cardId !== transfer.cardIds[i])) throw Error();
      const selected = taskLayers(stage.plan.tasks).flat().filter(task => !task.later);
      if (selected.length !== receipt.applied.length || selected.some((item, index) => receipt.applied?.[index]?.key !== item.key))
        throw Error();
      const rest = deferSection(stage.plan, selected, receipt, stage.ancestors);
      if (rest.plan.tasks.length !== transfer.deferredCount) throw Error();
      if (!mayLeaveWorkflow()) return;
      const next = await window.studio.taskTransfer({ ...scope, action: 'acknowledge', planId: transfer.planId });
      if (next !== null || !dialog.current?.open) throw Error();
      finishApproval(transfer.planId, false, false);
      focusAfter.current = true;
      setTransfer(undefined); setData(saved);
      setDraft({ ...initial(saved), ...rest, depth: stage.depth, source: stage.text, focus: rest.plan.tasks[0]?.key ?? '' });
      choose(saved.profile?.agentId ?? ''); setRemember(false); show('list');
    } catch { if (dialog.current?.open) fail(p('stale')); }
    finally { locked.current = false; setPending(undefined); }
  }
  async function recover(action: 'resume' | 'acknowledge' | 'setAside' | 'read' | 'keepCards', destination?: 'first' | 'workflow') {
    if (!transfer || locked.current || destination === 'workflow' && !offerWorkflow) return;
    const deliveryId = transfer.state === 'pending' ? transfer.deliveryId : undefined;
    if (action === 'setAside' && (!deliveryId || !transfer.appended || !scope.team ||
      !window.confirm(t('asideAsk')))) return;
    if (action === 'keepCards' && (!orderPending || !window.confirm(t('keepAsk')))) return;
    if (action === 'acknowledge' && !mayLeaveWorkflow()) return;
    locked.current = true;
    setPending(action === 'resume' && !transfer.appended ? 'transferring' : 'apply'); fail('');
    try {
      const next = await window.studio.taskTransfer(action === 'read' ? { ...scope, action } : action === 'keepCards' || action === 'setAside'
        ? { ...scope, action, planId: transfer.planId, confirmed: true, deliveryId: deliveryId! }
        : { ...scope, action, planId: transfer.planId, ...(deliveryId && { deliveryId }) });
      if (!dialog.current?.open) return;
      // Opening the form is reversible. Only its atomic save acknowledges this exact transfer.
      if (action === 'read') {
        if (next?.state !== 'complete' || next.appended || transfer.state !== 'complete' ||
            next.planId !== transfer.planId || next.cardIds.length !== transfer.cardIds.length ||
            next.cardIds.some((id, i) => id !== transfer.cardIds[i])) throw Error();
      } else if (action === 'keepCards') {
        if (next !== null) throw Error();
      } else if (action === 'resume' || action === 'setAside') {
        if (!next || next.planId !== transfer.planId || !!next.appended !== !!transfer.appended) throw Error();
        setTransfer(next);
        if (next.state === 'complete') {
          try { await onApplied?.(); } catch { fail(p('refreshFailed')); }
        } else if (next.state === 'pending' && next.failure && !next.orderPending) fail(coreFailure(language, next.failure) ?? t('incomplete'));
        if (next.state !== 'aside') return;
      } else if (next || transfer.state !== 'complete') throw Error();
      finishApproval(transfer.planId, next?.state === 'aside' && next.status === 'stopped', action === 'keepCards');
      if (next?.state === 'aside') return;
      if (action === 'keepCards') {
        setDraft(undefined); setData(undefined);
        focusAfter.current = true;
        setTransfer({ state: 'kept', planId: transfer.planId });
        try { await onApplied?.(); } catch { fail(p('refreshFailed')); }
        return;
      }
      if (destination === 'workflow' && openWorkflow && next?.state === 'complete') {
        if (openWorkflow(next)) close();
        return;
      }
      if (destination === 'first' && onOpenCard && transfer.state === 'complete') { close(); onOpenCard(transfer.cardIds[0]!); }
      else read(reload + 1);
    } catch {
      if (action === 'keepCards') {
        // After an uncertain response only the service may offer this transfer again.
        finishApproval(transfer.planId, false, true);
        await checkTransfer(transfer.planId, { afterKeep: true });
      } else { setTransfer(undefined); setDraft(undefined); setData(undefined); fail(p('unavailable')); }
    }
    finally { locked.current = false; setPending(undefined); }
  }
  const focusProfile = () => dialog.current?.querySelector<HTMLSelectElement>('.itp-recipient select')?.focus();
  const noProgram = agent ? detected === 'missing' || detected === 'unresolved' : absent;
  const actions = !bound && data?.canPlan && <>
    <div id={requestInfoId}>
      {agent ? <p className="itp-address" role="status">{t('recipient')} · <bdi>{withProgram(agent.name, agent.kind, language)}</bdi></p>
        : !plan && !!data.agents.length && <button type="button" className="text-button" disabled={busy || !!approval}
            onClick={focusProfile}>{p('select')}</button>}
      <small>{t(plan ? 'scope' : noProgram ? 'noProgram' : 'firstScope')}</small>
    </div>
    <div className="itp-row">
      <button type="button" className={plan ? 'secondary-button' : 'primary-button'} aria-describedby={requestInfoId}
        disabled={busy || !!approval || !canSend} onClick={() => void ask()}>{plan ? t('revise') : t('send')}</button>
      {!plan && <button type="button" className="text-button" disabled={busy || !!approval}
        onClick={() => update({ plan: { concept: '', question: '', tasks: [] } })}>{t('manual')}</button>}
    </div>
  </>;
  return <dialog ref={dialog} className="itp-dialog" aria-labelledby="itp-heading" data-expanded={!!plan && !bound && !transfer && !compare || undefined}
    onKeyDown={event => event.stopPropagation()} onCancel={event => { event.preventDefault(); if (!busy) close(); }}>
    <header>
      <div><h2 id="itp-heading">{transfer?.state === 'kept' ? t('keepCards') : transfer?.state === 'aside' ? t('asideDone') : transfer ? transfer.appended && transfer.state === 'complete' ? t('appended') :
        approval && transfer.state === 'complete' ? t('done') : t('previous') : compare ? t('append') : t('heading')}</h2>
        {data && !transfer && !approval && !compare && !asking && !bound && <>
          {nodes.length > 0 && <small aria-live="polite" aria-atomic="true">
            {selection}{active.length > 0 && ' · ' + dependencies}
          </small>}
          <small>{[nextStage ? t('chooseStage') : !continuation && t('pending'), active.length > 0 && t('noAgentOnApply')].filter(Boolean).join(' · ')}</small>
        </>}</div>
      <button type="button" className="icon-button" disabled={busy} onClick={close} aria-label={r('close')}><X size={18} aria-hidden /></button>
    </header>
    {notice && !error && !busy && <p role="status" tabIndex={-1} className="itp-message">
      {notice === 'stopped' ? p('stopped') : t('discarded')}</p>}
    {error && <div role="alert" tabIndex={-1} className="itp-row itp-message">{error}
      {!transfer && !approval && !busy && <button className="text-button" type="button" onClick={() => read(reload + 1)}>{b('reload')}</button>}
    </div>}
    {pending === 'read' && <p role="status">{p('loading')}</p>}
    {pending === 'transferring' && <p role="status">{t('transferring')}</p>}
    {transfer && <div className="itp-receipt">{transfer.state === 'kept' ? <>
      <p role="status" tabIndex={-1} className="itp-message">{t('kept')}</p>
      <button type="button" className="primary-button" disabled={busy} onClick={() => read(reload + 1)}>{t('back')}</button>
    </> : transfer.state === 'aside' ? <>
      <p role="status">{t(transfer.status === 'stopped' ? 'asideStopped' : transfer.status === 'unsupported' ? 'asideOld' : 'asideUnknown')}</p>
      <button type="button" className="primary-button" disabled={busy} onClick={() => read(reload + 1)}>{t('back')}</button>
    </> : transfer.state === 'pending' ? <>
      <p role="status" tabIndex={-1} className="itp-message">{transfer.appended ? t('pendingAppend') : orderPending ? t('orderPending') : t('incomplete')}</p>
      <ol>{transfer.titles.map((title, index) => <li key={index}>{title}</li>)}</ol>
      <div className="itp-row">
        {transfer.appended && scope.team && <button type="button" className="text-button" disabled={busy}
          onClick={() => void recover('setAside')}>{t('aside')}</button>}
        {orderPending && <button type="button" className="text-button" disabled={busy}
          onClick={() => void recover('keepCards')}>{t('keepCards')}</button>}
        <button type="button" className="primary-button" disabled={busy} onClick={() => void recover('resume')}>{t('retry')}</button>
      </div>
    </> : <>
      {transfer.appended ? <p role="status">{t('unchanged')}</p> : approval ? <>
        <ol className="itp-created" aria-label={t('done')} tabIndex={-1}>{approval.cards.map(card => {
          const existing = (card.existing ?? []).map(item => draft?.ancestors?.find(link => link.child === card.key &&
            link.cardId === item.cardId)?.currentTitle ?? '#' + item.cardId.slice(0, 6));
          return <li key={card.key}><bdi>{card.title}</bdi>
            <small>{card.after.length || existing.length
              ? <>{t('waits')} <TaskWaitNames cards={approval.cards} after={card.after} existing={existing} /></>
              : t('first')}</small></li>;
        })}</ol>
        {!offerWorkflow && <small>{p('safe')}</small>}
      </> : <p role="status">{t('done')} ({transfer.cardIds.length})</p>}
      {overLimit && <p role="status">{teamLimit}</p>}
      {offerWorkflow && <p role="status">{t(scope.team ? transfer.teamDraft ? 'resumeTeamHint' : 'teamWorkflowHint' : 'workflowHint')}</p>}
      {offerWorkflow && scope.team && !!transfer.deferredCount && <p>{t('returnToStage')}</p>}
      <div className="itp-row itp-complete">
        {offerWorkflow && <button type="button" className="primary-button" disabled={busy} aria-haspopup={scope.team ? undefined : "dialog"}
          onClick={() => void recover('read', 'workflow')}>{t(scope.team && transfer.teamDraft ? 'resumeTeam' : 'workflowForCards')}<ArrowUpRight size={16} aria-hidden /></button>}
        {!!transfer.deferredCount && !transfer.appended && <button type="button" className="secondary-button" disabled={busy}
          onClick={() => void continueTransfer()}>{t('continueLater')} ({transfer.deferredCount})</button>}
        {onOpenCard && <button type="button" className={offerWorkflow ? 'secondary-button' : 'primary-button'} disabled={busy}
          onClick={() => void recover('acknowledge', 'first')}>
          {transfer.appended ? ideasCopy[language].openCard : p('openFirst')}{!offerWorkflow && <ArrowUpRight size={16} aria-hidden />}</button>}
        <button type="button" className="text-button" disabled={busy} onClick={() => void recover('acknowledge')}>{t('reset')}</button>
      </div>
    </>}</div>}
    {!transfer && draft && data && compare && <IdeaTaskTarget key={data.digest} scope={scope} digest={data.digest} addition={addition!}
      busy={busy} back={() => { setTargeting(false); fail(''); }} apply={item => void apply(item)} />}
    {!transfer && draft && data && !compare && <>
      {plan && !bound && <div className="itp-regions">
        {(['list', 'talk', 'edit'] as const).map(item => <button key={item} type="button" className="text-button"
          aria-pressed={region === item} disabled={item === 'edit' && !nodes.length} onClick={() => show(item)}>{t(item)}</button>)}
      </div>}
      <div className="itp-fields" data-initial={!plan && !bound || undefined}>
      <fieldset className="itp-main" disabled={busy || !!approval} data-region={plan && !bound ? region : 'talk'}>
        <section className="itp-talk">
          {!!changed.length && <div className="itp-missing">
            <p role="alert">{t('changed')}</p>
            {changed.map(({ id, text }) => <p key={id}><mark>{text}</mark></p>)}
            <button type="button" className="text-button" onClick={() => {
              if (!window.confirm(t('replace'))) return;
              drafts.delete(opening.key); read(reload + 1);
            }}>{t('reset')}</button>
          </div>}
          {!!data.taskSections && (!!data.taskSections.length || !!data.otherTaskSections) && <details className="itp-saved"
            open={!plan && (!draft.source.trim() || scope.team && data.taskSections.some(item => item.bound)) || undefined}>
            <summary>{t('savedStage')} · {data.taskSections.length}</summary>
            {data.taskSections.map(item => <div key={item.id} className="itp-row">
              <button type="button" className="text-button" disabled={!!changed.length} title={t('openStage')}
                onClick={() => void section('open', item.id)}>{item.label} ({item.count}){item.bound && ' · ' + t('alreadySent')}</button>
              <button type="button" className="icon-button" disabled={!!changed.length} aria-label={t('discardStage') + ' ' + item.label}
                onClick={() => void section('remove', item.id)}><X size={15} aria-hidden /></button>
            </div>)}
            {!!data.otherTaskSections && <button type="button" className="text-button" disabled={!!changed.length}
              onClick={() => void section('clearOthers', crypto.randomUUID())}>{t('otherStages')} ({data.otherTaskSections})</button>}
          </details>}
          {data.canPlan && <div className="itp-recipient">
            <label>{t('recipient')}<select value={agentId} onChange={event => { choose(event.target.value); setRemember(false); }}>
              <option value="">{p('select')}</option>
              {data.agents.map(item => {
                const state = programs.status(item);
                return <option key={item.id} value={item.id}>{withProgram(item.name, item.kind, language)}
                  {state && state !== 'pending' && ' · ' + program(state)}</option>;
              })}
            </select></label>
            {agent && <small>{profile?.model ?? agent.model ?? agent.kind} · {profile && !profile.effort ? '–' : levelName(profile?.effort ?? 'low', language)}</small>}
            <ProgramStatus key={agentId} state={detected ?? (absent ? 'noneFound' : null)}
              kind={agent?.kind} refresh={() => { if (!agent) focusProfile(); programs.refresh(); }}
              team={!!scope.team} disabled={busy} />
            {data.profileUnavailable && <small>{p('profileUnavailable')}</small>}
            {!data.agents.length && (typeof window.studio.saveAgent === 'function'
              ? <MemberAgentProfile forManager disabled={busy} onSaved={() => read(reload + 1)} /> : <small>{p('noProfile')}</small>)}
            {agent && !profile && (!data.profile || data.profile.origin === 'saved') &&
              <label className="itp-check"><input type="checkbox" checked={remember} onChange={event => setRemember(event.target.checked)} />{p('rememberProfile')}</label>}
          </div>}
          <label>{t('depth')}<select value={depth} disabled={bound}
            onChange={event => update({ depth: event.target.value as PlanDepth })}>
            {planDepths.map(mode => <option key={mode} value={mode}>{t(mode)}</option>)}
          </select></label>
          <small>{t(depth === 'quick' ? 'firstOnly' : depth === 'balanced' ? 'outline' : 'detail')}</small>
          <label>{t('source')}<textarea readOnly={bound} value={draft.source} rows={plan ? 6 : 8} maxLength={TASK_SOURCE_LIMIT}
            onFocus={event => { if (!plan && !bound) event.currentTarget.scrollIntoView?.({ block: 'nearest' }); }}
            onChange={event => update({ source: event.target.value })} /></label>
          {(long || combined.length > TASK_SOURCE_LIMIT) && <small role="alert">{t('tooMuch')}</small>}
          {plan?.stage && <strong>{plan.stage}</strong>}
          {plan?.concept && <p><strong>{p('concept')}</strong> · {plan.concept}</p>}
          {plan?.question && <p role="status">{plan.question}</p>}
          {bound && <>
            <p role="status">{reserved ? t('reserved') : t('alreadySent')}</p>
            <ul>{taken.map(node => <li key={node.key}>{node.title}</li>)}</ul>
            {nodes.length > taken.length && <button type="button" className="secondary-button"
              onClick={deferred}>{t('continueLater')} ({nodes.length - taken.length})</button>}
          </>}
          {plan && (['assumptions', 'gaps'] as const).map(field => plan[field]?.length ?
            <div key={field}><strong>{t(field)}</strong><ul>{plan[field].map(item => <li key={item}>{item}</li>)}</ul></div> : null)}
          {plan && JSON.stringify(plan).includes(LEFT_OUT) && <small>{t('leftOut')}</small>}
          {!!nodes.length && data.taskSelection && !bound && (draft.sectionId
            ? !changed.length && <p className="itp-stage-saved" role="status" tabIndex={-1}>
              <Check size={16} aria-hidden />{t('stageStored')}
            </p>
            : <button type="button" className="secondary-button"
              disabled={!!changed.length || !!draft.message.trim() || invalid || missing || long}
              onClick={() => void section('save', crypto.randomUUID())}>{t('saveStage')}</button>)}
          {!!nodes.length && !!plan?.next?.length && data.taskSelection && <div><strong>{t('stages')}</strong>
            {plan.next.map(label => <button key={label} type="button" className="text-button itp-stage"
              disabled={!!changed.length || !!draft.message.trim() || invalid || missing || long}
              onClick={() => draft.sectionId ? startStage(label) : void section('save', crypto.randomUUID(), label)}>
              {label} <ArrowUpRight size={14} aria-hidden /></button>)}
          </div>}
          {plan && !bound && <label>{t('change')}<textarea className="itp-change" value={draft.message} rows={3} maxLength={TASK_MESSAGE_LIMIT}
            onChange={event => update({ message: event.target.value })} /></label>}
          {plan && actions}
          {!bound && !data.canPlan && <p>{p(!data.ideaColumns?.length ? 'noTarget' : 'unavailable')}</p>}
          {scope.team && <small>{t('team')}</small>}
        </section>
        {plan && !bound && <IdeaTaskGraph nodes={nodes} external={external} earlierNames={earlierNames}
          focus={draft.focus} issue={issue} issueId={issueId}
          disabled={busy || !!approval} showList={() => show('list')} select={key => { update({ focus: key }); show('edit'); }}
          change={(tasks, edited) => { if (edited) setEditedTitle(edited); update({ plan: { ...plan, tasks },
            ancestors: draft.ancestors?.filter(item => tasks.some(task => task.key === item.child)) }); if (!tasks.length) show('list'); }} />}
      </fieldset>
      </div>
      {approval && !busy && !error && <p role="status">{incomplete}</p>}
      {!plan && actions && <footer className="itp-first-actions" hidden={asking}>{actions}</footer>}
      {asking ? <footer><span role="status">{t(pending === 'stopping' ? 'stopping' : 'asking')}</span>
        <button type="button" className="secondary-button itp-stop" disabled={pending === 'stopping'} onClick={() => void stop()}>{t('stop')}</button></footer> :
        plan && !bound && <footer>
          {!approval && <IdeaTaskAncestors review={prior} />}
          {!approval && !prior.valid && <button type="button" className="text-button" disabled={busy}
            onClick={() => read(reload + 1)}>{b('reload')}</button>}
          {invalid && <small role="alert">{issue
            ? <button id={issueId} className="text-button itp-repair" type="button" disabled={busy || !!approval}
                onClick={() => { update({ focus: issue.key }); show('edit'); setRepair(issue); }}>
                <ArrowUpRight size={14} aria-hidden />#{issue.number} · {issue.duplicate ? t('duplicateTitle') : t(issue.field) + ' · ' + t('fillField')}</button>
            : t('invalid')}</small>}
          {!invalid && !approval && !!draft.message.trim() && <button type="button" className="text-button itp-repair"
            disabled={busy} onClick={() => { show('talk'); setRepair('message'); }}>
            <ArrowUpRight size={14} aria-hidden />{t('pendingChange')}</button>}
          {!changed.length && !error && !data.canApply && <div className="itp-row">
            <small role="status">{p(data.ideaColumns?.length ? 'noWrite' : 'noTarget')}</small>
            <button type="button" className="text-button" disabled={busy} onClick={() => read(reload + 1)}>{b('reload')}</button>
          </div>}
          {!approval && (!!stageSize || draft.stageChoice) && <div className="itp-row">
            <small id={stageSizeId} role="status">{nextStage || draft.stageChoice?.adding ? t('nextTeamHint') : draft.stageChoice
              ? p('later') + ' · ' + (nodes.length - active.length) + ' · ' + t('teamRest')
              : teamLimit + (canApply ? ' ' + t('teamAll') : '')}</small>
            <button type="button" className={nextStage ? 'secondary-button' : 'text-button'} aria-describedby={stageSizeId} disabled={busy || missing}
              onClick={toggleStage}>{draft.stageChoice?.adding ? t('undoNextTeamStage') :
                draft.stageChoice ? t('restoreSelection') + ' (' + (active.length + draft.stageChoice.keys.length) + ')'
                  : t(nextStage ? 'nextTeamStage' : 'firstTeamStage') + ' (' + stageSize + ')'}</button>
          </div>}
          {single && !approval && <button type="button" className="text-button" disabled={busy || !canApply}
            onClick={() => { fail(''); setTargeting(true); }}>{t('existing')}</button>}
          {!approval?.plan?.append && <label>{p('target')}<select value={target?.id ?? ''} disabled={busy || !!approval} onChange={event => update({ columnId: event.target.value })}>
            {!target && <option value="">{p('select')}</option>}
            {data.ideaColumns?.map(column => <option key={column.id} value={column.id}>{column.name}</option>)}
          </select></label>}
          <button type="button" className="primary-button" disabled={busy || !data.canApply || !approval && !canApply} onClick={() => void apply()}>
            <Check size={16} aria-hidden />{approval ? t('retry') : t('confirm')} ({active.length})</button>
        </footer>}
    </>}
  </dialog>;
}
