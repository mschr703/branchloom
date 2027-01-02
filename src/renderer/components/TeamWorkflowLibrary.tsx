import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowRight, ArrowUpRight, Pencil, Trash2 } from 'lucide-react';
import type { CollaborativeTeamBoard } from '../../main/team-remote-client';
import { TEAM_ORDER_CHANGED, TEAM_ORDER_CYCLE, TEAM_ORDER_DENIED, TEAM_ORDER_INVALID, TEAM_ORDER_LOCKED } from '../../shared/team-run-order';
import { libraryLimit, type CardBinding, type PlanDetail, type PlanScope, type PlanSummary, type PlanVersion,
  type TeamPlanLibrary, type TeamPlanOperation } from '../../shared/team-workflow-plan';
import type { WorkflowPlanTask, WorkflowPlan, SuggestedCard } from '../../shared/workflow-plan';
import { acceptsTeamDraft, canLinkTeamCard, externalWorkflowLinks } from '../../shared/team-task-workflow';
import { taskTemplate, confirmedBindings } from './team-task-workflow';
import { useConversationPlan, useWorkflowCards, type TaskCardSelection, type ConversationGoal } from './ConversationPlan';
import { useCardChoices } from './workflow-card-choice';
import { useUiLanguage } from '../ui-language';
import { readConfirmedProject } from './useTeamProjectRead';
import { agentRoleName } from './AgentIdentity';
import { WorkflowPlanRoute } from './WorkflowPlanRoute';
import { WorkflowCardCount, WorkflowCardLink } from './WorkflowCardLink';
import { WorkflowPlanStart } from './WorkflowPlanStart';
import { copyWorkflowDraft } from './workflow-draft';
import { draftLabels } from './workflow-draft-language';
import { WorkflowPlanEditor } from './WorkflowPlanEditor';
import { WorkflowPlanGraph } from './WorkflowPlanGraph';
import { workflowLabels } from './workflow-language';
import { workflowPlanLabels } from './workflow-plan-language';
import { teamPlanText } from './team-plan-language';

type Props = PlanScope & {
  initialPlanId?: string;
  initialCardId?: string;
  onOpenWorkflowCard?: (cardId: string, planId: string) => void;
  board: CollaborativeTeamBoard; manage: boolean; disabled: boolean; offline: boolean;
  onAccessDenied: () => void; onOpenCard: (id: string) => void; reload: () => void;
  onEditing: (value: boolean) => void; onSaving: (value: boolean) => void;
};
type Change = Exclude<TeamPlanOperation, { action: 'read' }>;
type Binding = CollaborativeTeamBoard['cards'][number];
type Apply = (change: Change) => Promise<boolean>;
type Mode = 'list' | 'restore' | 'pair' | 'new' | 'edit' | 'review' | 'view';
const mutation = () => ({ mutationId: crypto.randomUUID(), confirmed: true as const });
const version = ({ id, revision }: PlanVersion) => ({ id, revision });
const bind = (card: Binding) => ({ cardId: card.id, revision: card.revision });
const available = (card: Binding) => !card.completedAt && !card.memberRun && !card.runningSince;
// A missing flag on older servers is not proof of availability. Keep any
// positive binding evidence and leave the final check to the apply transaction.
const canBind = (card: Binding) => !card.workflowBound && !card.workflowStep
  && !card.runGate?.dependencies.some(dep => dep.source === 'plan');

type Linked = Map<string, Binding>;
function OutsideLinks({ links }: { links: ReturnType<typeof externalWorkflowLinks> }) {
  const s = teamPlanText(useUiLanguage());
  const title = (card?: Binding) => card?.title && card.title !== '[Sensitive title hidden]' ? card.title : s('unreadableParent');
  return <>{links.map(({ child, parent }, index) => <p key={index}>
    <bdi>{title(child)}</bdi> · {s('outside')} · <bdi>{title(parent)}</bdi>
  </p>)}</>;
}

// Replacing this task with a fresh card would silently lose its board prerequisite.
function keepsOutside(board: Props['board'], linked: Linked | undefined, tasks: WorkflowPlanTask[], bindings: (CardBinding | null)[]) {
  if (!linked) return false;
  const ids = new Set([...linked.values()].map(card => card.id));
  for (const [taskId, card] of linked) {
    if (card.runGate?.dependencies.some(edge => !ids.has(edge.prerequisiteCardId)) &&
        bindings[tasks.findIndex(task => task.id === taskId)]?.cardId !== card.id) return false;
  }
  return externalWorkflowLinks(board, bindings.flatMap(row => row ? [row.cardId] : [])).every(link => link.safe);
}

function Assign({ board, detail, apply, back, linked, suggestions, handoff }: Pick<Props, 'board'> & {
  detail: PlanDetail; apply: Apply; back: () => void; linked?: Linked;
  suggestions?: SuggestedCard[]; handoff?: boolean;
}) {
  const language = useUiLanguage();
  const t = workflowPlanLabels(language), w = workflowLabels(language), s = teamPlanText(language);
  const columns = board.columns.filter(item => item.startsAgent === false);
  const [columnId, setColumnId] = useState(columns[0]?.id ?? '');
  const [bindings, setBindings] = useState<(CardBinding | null)[]>(() => detail.plan.tasks.map(task => {
    const source = linked?.get(task.id);
    return source ? bind(source) : null;
  }));
  const choices = board.cards.filter(available);
  const decision = useCardChoices(detail.plan.tasks, board.cards, bindings, suggestions);
  function choose(index: number, card?: Binding) {
    decision.decide(index);
    setBindings(bindings.map((row, i) => index === i ? card ? bind(card) : null : row));
  }
  const outside = handoff ? externalWorkflowLinks(board, bindings.flatMap(row => row ? [row.cardId] : [])) : [];
  const lost = handoff && !keepsOutside(board, linked, detail.plan.tasks, bindings);
  const stale = bindings.some(item => item && !choices.some(card => card.id === item.cardId && card.revision === item.revision && canBind(card)))
    || lost
    || !columns.some(column => column.id === columnId)
    || detail.plan.tasks.some(task => task.steps.some(step => !columns.some(column => column.id === step.columnId)));
  const sameLinks = detail.plan.tasks.map((task, index) => {
    const current = choices.find(card => card.id === bindings[index]?.cardId);
    return task.after.filter(id => {
      const parent = bindings[detail.plan.tasks.findIndex(item => item.id === id)];
      return parent && current?.runGate?.dependencies.some(dep => dep.prerequisiteCardId === parent.cardId);
    });
  });
  const retained = sameLinks.some(links => links.length > 0);
  const title = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    title.current?.focus({ preventScroll: true });
    title.current?.scrollIntoView?.({ block: 'nearest' });
  }, []);
  return <div className="wf-plan-review team-plan-assign">
    <h3 ref={title} tabIndex={-1}>{detail.name}</h3>
    <p>{s('policy')}</p>
    {bindings.includes(null) && <label>{s('start')}<select value={columnId} onChange={event => setColumnId(event.target.value)}>
      {!columns.some(item => item.id === columnId) && <option value={columnId} disabled>{t('missing')}</option>}
      {columns.map(column => <option key={column.id} value={column.id}>{column.name}</option>)}
    </select></label>}
    {detail.plan.tasks.map((task, index) => {
      const current = bindings[index];
      const suggested = decision.options[index]?.match;
      const shown = choices.find(card => card.id === current?.cardId);
      const kept = sameLinks[index]!;
      return <div className="wf-plan-binding" key={task.id}>
        <div className="wf-plan-inspector">
          <strong>{task.title}</strong>
          {task.after.length ? <small>{[t('after'), ...task.after.map(id =>
            detail.plan.tasks.find(item => item.id === id)?.title)].join(' · ')}</small> :
            !outside.some(row => row.child.id === current?.cardId) && <small>{t('independent')}</small>}
          <OutsideLinks links={outside.filter(row => row.child.id === current?.cardId)} />
          <WorkflowPlanRoute language={language} columns={board.columns} task={task} />
        </div>
        <div>
          {suggested && !current && <p>{t('match')} · <bdi>{suggested.title}</bdi> · #{suggested.id.slice(0, 6)}</p>}
          <label>{s('boardCard')}<select aria-label={s('boardCard') + ' · ' + task.title} value={decision.pending[index] ? '?' : current?.cardId ?? ''} onChange={event => {
            const match = choices.find(card => card.id === event.target.value);
            if (event.target.value && (!match || !canBind(match))) return;
            choose(index, match);
          }}>
            {decision.pending[index] && <option value="?" disabled>{t('decideCard')}</option>}
            <option value="">{t('newCard')}</option>
            {current && !shown && <option value={current.cardId} disabled>{t('missing')}</option>}
            {choices.map(card => <option value={card.id} key={card.id}
              disabled={!canBind(card) || bindings.some((item, i) => i !== index && item?.cardId === card.id)}>
              {card.title} · #{card.id.slice(0, 6)}{!canBind(card) && ' · ' + draftLabels(language)('bound')}</option>)}
          </select></label>
          {!current && task.description && <p>{task.description}</p>}
          {!!kept.length && kept.length !== task.after.length && <p>{s('existingLinks')} · {kept.map(id =>
            detail.plan.tasks.find(item => item.id === id)?.title).join(' · ')}</p>}
          {current && shown && !canBind(shown) ? <p role="alert">{draftLabels(language)('bound')}</p>
            : current && shown && shown.revision !== current.revision && <div>
              <p>{s('cardChanged')} <bdi>{shown.title}</bdi></p>
              <button type="button" className="secondary-button small" aria-label={s('useCurrent') + ' · ' + shown.title}
                onClick={event => {
                  event.currentTarget.closest('.wf-plan-binding')?.querySelector('select')?.focus();
                  choose(index, shown);
                }}>{s('useCurrent')}</button>
            </div>}
        </div>
      </div>;
    })}
    {retained && <p role="status">{s('retained')}</p>}
    {decision.unresolved ? <p role="status">{t('decideCard')}</p> : <WorkflowCardCount language={language} items={bindings} />}
    {stale && <p role="alert">{s(lost ? 'outsideMissing' : 'stale')}</p>}
    <div className="wf-plan-tools">
      <button type="button" className="secondary-button" onClick={back}>{w('cancel')}</button>
      <button type="button" className="primary-button" disabled={stale || decision.unresolved || board.queueState === 'running' || board.projectPauseState !== 'active'}
        onClick={() => void apply({ action: 'apply', ...mutation(), source: version(detail), bindings, columnId })}>{s('apply')}</button>
    </div>
  </div>;
}

function View({ board, detail, apply, manage, onOpenCard, initialCardId, onOpenWorkflowCard, review }:
  Pick<Props, 'board' | 'manage' | 'onOpenCard' | 'initialCardId' | 'onOpenWorkflowCard'> & {
  detail: PlanDetail; apply: Apply; review: () => void;
}) {
  const language = useUiLanguage();
  const t = workflowPlanLabels(language), w = workflowLabels(language), s = teamPlanText(language);
  const { tasks } = detail.plan;
  // Match a return by the server's current card binding, never by title or old position.
  const [selected, select] = useState(() => {
    if (!initialCardId) return tasks[0]!.id;
    if (detail.active && board.cards.some(card => card.id === initialCardId && card.workflowBound))
      return tasks[detail.cards.findIndex(link => link.cardId === initialCardId)]?.id;
  });
  const inspector = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!initialCardId) return;
    inspector.current?.focus({ preventScroll: true });
    inspector.current?.scrollIntoView?.({ block: 'nearest' });
  }, [initialCardId]);
  if (!selected) return <div ref={inspector} tabIndex={-1} role="status">{t('missing')}</div>;
  const index = Math.max(0, tasks.findIndex(item => item.id === selected));
  const task = tasks[index]!;
  const link = detail.cards[index];
  const find = (task: WorkflowPlanTask) => board.cards.find(card => card.id === detail.cards[tasks.indexOf(task)]?.cardId);
  const card = find(task);
  const blocked = (item: WorkflowPlanTask) => {
    const gate = find(item)?.runGate;
    return gate?.canStart === false || item.after.some(id =>
      !gate?.dependencies.some(dep => dep.prerequisiteCardId === detail.cards[tasks.findIndex(other => other.id === id)]?.cardId));
  };
  const situation = (item: WorkflowPlanTask) => {
    const current = find(item);
    const position = detail.cards[tasks.indexOf(item)];
    const progress = position?.progress;
    if (!current || !position) return 'missing';
    if (!progress) return 'legacy';
    if (progress.cardRevision !== current.revision || progress.columnId !== current.columnId) return 'refresh';
    if (current.completedAt || progress.state === 'stale' ||
      (position.step > 0 && current.columnId !== item.steps[position.step - 1]?.columnId)) return 'stale';
    return progress.state;
  };
  const status = (item: WorkflowPlanTask) => {
    const current = find(item);
    const state = situation(item);
    if (!current || state === 'missing') return t('missing');
    const column = board.columns.find(c => c.id === current.columnId)?.name ?? w('removedColumn');
    if (state === 'legacy') return s('oldServer');
    if (state === 'refresh') return s('stale');
    if (state === 'stale') return [s('different'), column].join(' · ');
    if (blocked(item)) return t('blocked');
    if (state === 'waiting') return [t('column'), column].join(' · ');
    const pos = detail.cards[tasks.indexOf(item)]!.step;
    const active = item.steps[pos - 1]!;
    if (state === 'confirmed') return t('step') + ' ' + pos + ' · ' + s('confirmed');
    return t('step') + ' ' + pos + ' · ' + (active.role ? agentRoleName(active.role, language) : w('manualMode'));
  };
  const state = situation(task);
  const waiting = card && card.runGate?.cardId === card.id && !card.runGate.canStart &&
    state !== 'legacy' && state !== 'refresh' && state !== 'stale'
    ? card.runGate.dependencies.flatMap(dep => {
      if (dep.status !== 'blocked') return [];
      const before = board.cards.find(item => item.id === dep.prerequisiteCardId);
      if (!before) return [];
      const parent = tasks[detail.cards.findIndex(item => item.cardId === before.id)];
      return [{ before, parent }];
    }) : [];
  const progress = link?.progress;
  const aligned = state === 'selected' || state === 'confirmed';
  const step = state === 'waiting' || state === 'confirmed' ? task.steps[link?.step ?? -1] : undefined;
  const next = board.columns.find(item => item.id === step?.columnId && item.startsAgent === false);
  const paused = board.queueState === 'running' || board.projectPauseState !== 'active';
  const change = (action: 'advance' | 'confirm' | 'restart') => {
    if (!card || !link || !progress) return;
    if (action === 'restart' && !window.confirm(s('restartQuestion'))) return;
    void apply({ action, ...mutation(), source: version(detail), card: bind(card), step: link.step, stepRevision: progress.revision,
      ...(action === 'confirm' && progress.unchanged && { acceptedUnchanged: true as const }) });
  };
  return <div className="wf-plan-split">
    <div className="wf-plan-overview">
      <WorkflowPlanGraph language={language} tasks={tasks} columns={board.columns} selectedId={task.id}
        card={detail.active ? find : undefined} status={detail.active ? item => {
          const info = status(item);
          return situation(item) === 'confirmed' && !blocked(item) ? s('confirmed') : info;
        } : undefined} onSelect={select} />
    </div>
    <div className="wf-plan-inspector" ref={inspector} tabIndex={-1} role="group" aria-label={card?.title ?? task.title}>
      <strong>{card ? card.title + ' · #' + card.id.slice(0, 6) : task.title}</strong>
      {detail.active && (waiting.length ? <div className="team-plan-waits">
        <span>{t('after')} </span>
        {waiting.map(({ before, parent }) => parent && before.workflowBound
          ? <button type="button" className="text-button" key={before.id} onClick={() => {
            select(parent.id);
            inspector.current?.focus({ preventScroll: true });
            inspector.current?.scrollIntoView?.({ block: 'nearest' });
          }}>{before.title} <ArrowRight size={14} aria-hidden /></button>
          : <span key={before.id}>{before.title}</span>)}
      </div> : <small>{status(task)}</small>)}
      {card && card.title !== task.title && <small>{t('title')} · {task.title}</small>}
      {!detail.active && task.description && <p>{task.description}</p>}
      <WorkflowPlanRoute language={language} columns={board.columns} task={task} current={link && aligned ? link.step - 1 : undefined} />
      {card && <button type="button" className="text-button" onClick={() => detail.active && card.workflowBound && onOpenWorkflowCard
        ? onOpenWorkflowCard(card.id, detail.id) : onOpenCard(card.id)}>
        {w('goToCard')} <ArrowUpRight size={15} /></button>}
      {manage && !detail.active && <button type="button" className="primary-button" onClick={review}>{t('review')}</button>}
      {manage && card && link && progress && available(card) && <>
        {state === 'waiting' && !link.step && step?.role && !blocked(task) && <>
          {!card.assigneeMemberId && <small>{s('assignFirst')}</small>}
          {!card.coordination && tasks.length > 1 && <small>{s('jointFirst')}</small>}
        </>}
        {next && !blocked(task) &&
          <button type="button" className="secondary-button" disabled={paused} onClick={() => change('advance')}>
            {next.id === card.columnId ? s('next') : s('move')} <ArrowRight size={14} />{next.name}
          </button>}
        {state === 'selected' && progress.unchanged && <p role="status">{s('unchanged')}</p>}
        {state === 'selected' && !blocked(task) && (progress.needsRun ? <p>{s('needsRun')}</p> :
          <button type="button" className="secondary-button" disabled={paused} onClick={() => change('confirm')}>
            {progress.unchanged ? s('acceptUnchanged') : s('finish')} · {link.step}
          </button>)}
        {state === 'stale' && !card.completedAt && <small>{s('restartHelp')}</small>}
        {(state === 'stale' || aligned) && <button type="button" className="text-button" disabled={paused}
          onClick={() => change('restart')}>{s('restart')}</button>}
      </>}
      {state === 'stale' && card?.completedAt && <small>{s('reopen')}</small>}
      {step && !next && <p>{s('inactive')}</p>}
      <small>{s('role')}</small>
    </div>
  </div>;
}

export function TeamWorkflowLibrary(props: Props) {
  const { workspaceId, projectId, expectedMemberId, board, manage, onAccessDenied, onEditing, onSaving } = props;
  const language = useUiLanguage();
  const t = workflowPlanLabels(language), s = teamPlanText(language), w = workflowLabels(language);
  const scope = { workspaceId, projectId, expectedMemberId };
  const columns = board.columns.filter(item => item.startsAgent === false);
  const [library, setLibrary] = useState<TeamPlanLibrary>();
  const [conversation, setConversation] = useState<ConversationGoal>();
  const [suggestions, setSuggestions] = useState<SuggestedCard[]>();
  const [example, setExample] = useState<WorkflowPlan>();
  const [copied, setCopied] = useState(false);
  const [recovery, setRecovery] = useState<'conflict' | 'recovered'>();
  const [linked, setLinked] = useState<Linked>();
  const [handoff, setHandoff] = useState<TaskCardSelection>();
  const [returnCard, setReturnCard] = useState(props.initialCardId);
  const [mode, setMode] = useState<Mode>(props.initialPlanId ? 'view' : 'list');
  const [alert, setAlert] = useState('');
  const [retry, setRetry] = useState<Change>();
  const [pending, setPending] = useState(false);
  const sequence = useRef(0);
  const writing = useRef(false);
  const editing = mode === 'restore' || mode === 'pair' || mode === 'new' || mode === 'edit' || mode === 'review';
  const detail = library?.selected;
  const illustrate = library?.entries.length === 0 && !alert && !board.truncated && columns.length > 0
    && !board.cards.some(item => item.runGate?.dependencies.length);
  useLayoutEffect(() => { onEditing(editing || !!retry); }, [editing, retry, onEditing]);
  useLayoutEffect(() => () => { sequence.current++; }, []);
  useConversationPlan({ projectId, team: { workspaceId, expectedMemberId } }, goal => {
    setLinked(undefined); setExample(undefined); setCopied(false); setSuggestions(undefined);
    setConversation(goal); enter('new');
  }, Boolean(manage && !pending && !props.offline && !props.disabled && !retry && !recovery &&
    library?.supportsConfirmedSteps && columns.length));

  const taskScope = { projectId, team: { workspaceId, expectedMemberId } };
  const allowed = !!(manage && library?.supportsConfirmedSteps && !props.offline && !props.disabled &&
    acceptsTeamDraft(board) && !recovery);
  function openCards(selection: TaskCardSelection) {
    const draft = taskTemplate(board, selection);
    if (!allowed || !draft) {
      const unsafe = allowed && externalWorkflowLinks(board, selection.cardIds).some(link => !link.safe);
      setAlert(s(unsafe ? 'outsideMissing' : 'notReady')); return;
    }
    setConversation(undefined); setCopied(false); setSuggestions(undefined);
    setHandoff(selection); setLinked(draft.links); setExample(draft.plan); enter('new');
  }
  async function reviewCards(selection: TaskCardSelection, id: string) {
    const stored = selection.teamDraft;
    if (!allowed || !stored || pending || writing.current) return;
    const seq = ++sequence.current;
    setPending(true); setAlert('');
    try {
      const current = await window.studio.teamWorkflowPlans({ ...scope, operation: { action: 'read', select: id } });
      if (sequence.current !== seq) return;
      const chosen = current.selected;
      if (!current.supportsConfirmedSteps || current.workspaceId !== workspaceId || current.projectId !== projectId ||
          current.memberId !== expectedMemberId || !chosen || chosen.id !== id || chosen.active ||
          chosen.revision !== (stored.source?.revision ?? 1) || stored.source && stored.source.id !== id)
        throw Error(TEAM_ORDER_CHANGED);
      const links = confirmedBindings(board, selection, chosen.plan.tasks, stored.links);
      if (!links) throw Error(TEAM_ORDER_CHANGED);
      setHandoff(selection); setLinked(links); setSuggestions(undefined); setLibrary(current); enter('review');
    } catch (reason) { if (sequence.current === seq) failure(reason); }
    finally { if (sequence.current === seq) setPending(false); }
  }
  useWorkflowCards(taskScope, selection => {
    if (!allowed || editing || retry || alert) { setAlert(s('notReady')); return; }
    const saved = selection.teamDraft;
    if (saved?.source) void reviewCards(selection, saved.source.id);
    else if (saved) { setHandoff(selection); enter('restore'); }
    else openCards(selection);
  }, Boolean((library || alert) && !props.offline && !pending));

  function editConflict() {
    setRetry(undefined); setRecovery('conflict'); setAlert(s('editConflict'));
  }

  function failure(error: unknown, command?: Change) {
    const message = String(error);
    if (message.includes(TEAM_ORDER_DENIED) || /Team (?:access was revoked|action is not permitted|account changed)/.test(message)) {
      onAccessDenied(); return;
    }
    if (message.includes(TEAM_ORDER_CHANGED) && command?.action === 'save' && command.previous &&
        mode === 'edit' && detail && !detail.active) {
      editConflict(); return;
    }
    if (message.includes(TEAM_ORDER_CHANGED)) setAlert(s('stale'));
    else if (message.includes(TEAM_ORDER_LOCKED)) setAlert(s(command?.action === 'confirm' ? 'checkResult' : 'lock'));
    else if (message.includes(TEAM_ORDER_CYCLE)) setAlert(s('conflict'));
    else if (message.includes(TEAM_ORDER_INVALID)) setAlert(t('invalid'));
    else if (command) { setRetry(command); setAlert(s('confirm')); }
    else setAlert(t('failed'));
  }

  async function read(select: string | null, next: Mode, background = false) {
    if (writing.current || props.offline || retry) return;
    const seq = ++sequence.current;
    if (!background) setPending(true);
    try {
      const current = await window.studio.teamWorkflowPlans({ ...scope, operation: { action: 'read', select } });
      if (sequence.current !== seq) return;
      if (current.workspaceId !== workspaceId || current.projectId !== projectId || current.memberId !== expectedMemberId ||
        (select && current.selected?.id !== select)) throw Error(TEAM_ORDER_CHANGED);
      setLibrary(current); setMode(next); setAlert('');
    } catch (reason) {
      if (sequence.current !== seq) return;
      failure(reason);
      if (select) { setMode('list'); setLibrary(undefined); }
    } finally { if (sequence.current === seq) setPending(false); }
  }
  useEffect(() => {
    if (!editing && !retry && !writing.current && !props.offline && !pending)
      void read(mode === 'view' ? detail?.id ?? props.initialPlanId ?? null : null, mode, true);
  }, [board.observedAt, props.offline]);

  async function apply(command: Change, matches = suggestions) {
    if (writing.current || props.offline || props.disabled || !manage || (retry && retry !== command) || recovery === 'conflict') return false;
    if (!library?.supportsConfirmedSteps && ['apply', 'advance', 'confirm', 'restart'].includes(command.action)) {
      setAlert(s('oldServer')); return false;
    }
    const carry = handoff && command.action === 'save' ? command.plan.tasks.flatMap(task => {
      const card = linked?.get(task.id);
      return card ? [{ taskId: task.id, ...bind(card) }] : [];
    }) : undefined;
    if (handoff && (command.action === 'save' || command.action === 'apply')) {
      const tasks = command.action === 'save' ? command.plan.tasks : detail?.plan.tasks;
      const bindings = command.action === 'save' ? tasks?.map(task =>
        carry?.find(row => row.taskId === task.id) ?? null) : command.bindings;
      if (!tasks || !bindings || !keepsOutside(board, linked, tasks, bindings)) {
        if (retry === command) setRetry(undefined);
        setAlert(s('outsideMissing')); return false;
      }
    }
    if (handoff && (!allowed || carry && (!carry.length || !carry.every(row =>
        board.cards.some(card => card.id === row.cardId && card.revision === row.revision && canLinkTeamCard(card)))))) {
      if (carry && retry === command) setRetry(undefined);
      setAlert(s('notReady')); return false;
    }
    writing.current = true;
    const seq = ++sequence.current;
    setPending(true); onSaving(true); setAlert('');
    try {
      const result = await window.studio.teamWorkflowPlans({ ...scope, operation: command, ...(carry && { fromTaskPlan: carry }) });
      if (seq !== sequence.current) return false;
      // A repeated receipt proves the original save, but returns today's detail.
      // Never replace edits or carry a pending card pair into somebody else's revision.
      if (command.action === 'save' && result.receipt?.repeated &&
          (!result.selected || result.selected.active || result.selected.revision !== (command.previous?.revision ?? 0) + 1 ||
            (command.previous && command.previous.id !== result.selected.id) ||
            JSON.stringify(result.selected.plan) !== JSON.stringify(command.plan))) {
        editConflict(); return false;
      }
      const assign = result.supportsConfirmedSteps && command.action === 'save' && (linked || conversation || matches?.length) &&
        result.selected && !result.selected.active;
      if (assign && handoff?.teamDraft && result.receipt?.repeated && result.selected) {
        const original = confirmedBindings(board, handoff, result.selected.plan.tasks, handoff.teamDraft.links);
        if (!original) { setRetry(undefined); setAlert(s('stale')); return false; }
        setLinked(original);
      }
      // Applying a template and acknowledging the local receipt are separate operations.
      // A missed acknowledgement must never offer to apply a successful command twice.
      if (handoff && command.action === 'apply' && result.selected?.active) {
        try {
          if (await window.studio.taskTransfer({ ...taskScope, action: 'acknowledge', planId: handoff.planId })) throw Error();
        } catch { if (sequence.current === seq) setAlert(s('savedReceipt')); }
        if (sequence.current !== seq) return false;
        setHandoff(undefined);
      }
      setConversation(undefined);
      if (!assign) setSuggestions(undefined);
      if (!assign) setLinked(undefined);
      setRecovery(undefined); setCopied(false); setRetry(undefined); setLibrary(result); setMode(assign ? 'review' : result.selected ? 'view' : 'list');
      if (command.action === 'apply' || command.action === 'advance' || command.action === 'confirm' || command.action === 'restart') props.reload();
      return true;
    } catch (reason) {
      if (seq === sequence.current) { setRetry(undefined); failure(reason, command); }
      return false;
    } finally {
      writing.current = false;
      if (seq === sequence.current) { onSaving(false); setPending(false); }
    }
  }

  // A poll started in the list or preview must never close a newer edit.
  function enter(next: 'restore' | 'pair' | 'new' | 'review' | 'edit') {
    sequence.current++; setAlert(''); setPending(false); setMode(next);
  }
  function copy() {
    if (!detail || !manage || !library?.supportsConfirmedSteps || alert || props.offline || props.disabled || retry || pending) return;
    setLinked(undefined);
    setExample(copyWorkflowDraft(detail.plan, draftLabels(language)('prefix'), 'team', detail.active));
    setCopied(true);
    enter('new');
  }
  // A conflict never retries against a newer revision. Check the same reader
  // on both sides of a list-only read, even when the original has been deleted.
  async function recover(draft: WorkflowPlan) {
    if ((mode !== 'edit' && mode !== 'new') || recovery !== 'conflict' || !manage ||
        props.offline || props.disabled || pending || writing.current || retry) return;
    writing.current = true;
    const seq = ++sequence.current;
    setPending(true); onSaving(true);
    try {
      const { data } = await readConfirmedProject(scope, async (target, { member, project }) => {
        if (sequence.current !== seq || project.archived || !project.canAcceptPlan || !project.canManageTask ||
            (member.role !== 'owner' && member.role !== 'admin')) throw Error(TEAM_ORDER_DENIED);
        return window.studio.teamWorkflowPlans({ ...target, operation: { action: 'read', select: null } });
      });
      if (sequence.current !== seq) return;
      if (data.workspaceId !== workspaceId || data.projectId !== projectId || data.memberId !== expectedMemberId ||
          data.selected || data.receipt) { onAccessDenied(); return; }
      if (!data.supportsConfirmedSteps) { setAlert(s('update')); return; }
      if (data.entries.length >= libraryLimit) { setAlert(s('full')); return; }
      const prefix = draftLabels(language)('prefix');
      const copy = copyWorkflowDraft(draft, prefix, 'team', false);
      // A prefix must not truncate an unsaved name or hide a missing one.
      if (!draft.name.trim() || copy.name !== prefix + ' · ' + draft.name) copy.name = draft.name;
      setLibrary(data); setLinked(undefined); setExample(copy); setCopied(true);
      setRecovery('recovered'); setAlert(''); setMode('new');
    } catch (reason) {
      if (sequence.current !== seq) return;
      if (/(?:Coordinator is unavailable|Team agent worker is unavailable|Coordinator request failed \(HTTP (?:429|5\d\d)\))\.$/.test(String(reason)))
        setAlert(s('checkAccess'));
      else onAccessDenied();
    } finally {
      writing.current = false;
      if (sequence.current === seq) { onSaving(false); setPending(false); }
    }
  }
  const back = () => {
    setReturnCard(undefined);
    setHandoff(undefined); setExample(undefined);
    setConversation(undefined); setSuggestions(undefined);
    setRecovery(undefined); setCopied(false); setLinked(undefined); setAlert(''); setMode('list'); void read(null, 'list');
  };
  const remove = (entry: PlanSummary) => {
    if (!window.confirm(entry.active ? s('question') : t('deleteQuestion'))) return;
    void apply({ action: entry.active ? 'archive' : 'remove', ...mutation(), source: version(entry) });
  };
  return <section className="wf-plan-library" aria-label={t('library')}>
    {alert && <div role="alert">{alert}
      {retry ? <button type="button" className="text-button" disabled={pending || props.offline}
        onClick={() => void apply(retry)}>{w('refresh')}</button>
        : !editing && <button type="button" className="text-button" disabled={pending} onClick={back}>{w('refresh')}</button>}
    </div>}
    <fieldset className="team-plan-content" disabled={pending || props.disabled || !!retry || props.offline} aria-busy={pending}>
      {(mode === 'edit' || mode === 'review' || mode === 'view') && detail?.descriptionsWithheld && <p role="note">{s('withheld')}</p>}
      {handoff && mode === 'restore' ? <div className="wf-plan-review">
        <p>{s('lostReply')}</p>
        <div className="wf-plan-tools">
          {library?.entries.filter(entry => !entry.active && entry.revision === 1 && entry.size >= handoff.teamDraft!.links.length)
            .map(entry => <button type="button" className="secondary-button" key={entry.id} disabled={!allowed}
              onClick={() => void reviewCards(handoff, entry.id)}>{entry.name} · #{entry.id.slice(0, 6)}</button>)}
          <button type="button" className="text-button" onClick={() => openCards(handoff)} disabled={!allowed}>{s('reopenCards')}</button>
          <button type="button" className="text-button" onClick={back}>{w('cancel')}</button>
        </div>
      </div> : mode === 'pair' ? <WorkflowCardLink language={language} cards={board.cards.filter(available)} columns={columns}
        locked={props.offline || board.projectPauseState !== 'active' || board.queueState === 'running' || !manage}
        onSaving={onSaving} canPlan={canBind} onBack={back} onOpen={props.onOpenCard} onDenied={onAccessDenied}
        onPlan={(plan, selection) => { setExample(plan); setLinked(selection); enter('new'); }}
        onConnect={async (first, next, mutationId) => {
          await window.studio.changeTeamRunOrder({ ...scope, mutationId, action: 'add', confirmed: true,
            childCardId: next.id, prerequisiteCardId: first.id, expectedChildRevision: next.revision,
            expectedPrerequisiteRevision: first.revision });
          props.reload();
        }} /> : mode === 'new' || mode === 'edit' ? <>
        <p>{s(handoff ? 'assignedDraft' : 'draft')} {s('role')}</p>
        {handoff && linked && <OutsideLinks links={externalWorkflowLinks(board, [...linked.values()].map(card => card.id))} />}
        <WorkflowPlanEditor key={conversation?.token ?? (mode === 'new' ? 'new-' + (example?.tasks[0]?.id ?? '') : detail?.id)}
          conversation={conversation} language={language} columns={columns}
          suggestionScope={manage ? { projectId, team: { workspaceId, expectedMemberId } } : undefined}
          initialPlan={mode === 'edit' ? detail?.plan : example} copied={copied} linked={linked} onCancel={back}
          protectDraft={!!recovery}
          recovery={recovery === 'conflict' ? { label: s(pending ? 'checking' : 'openCopy'), open: recover } : undefined}
          onSave={async (plan, matches) => {
            setSuggestions(matches);
            if (!await apply({ action: 'save', ...mutation(), ...(handoff && { mutationId: handoff.planId }), plan, previous: mode === 'edit' && detail ? version(detail) : null }, matches))
              throw new Error(t('failed'));
          }} />
      </> : mode === 'review' && detail ? <Assign handoff={!!handoff} board={board} detail={detail} apply={apply} back={back} linked={linked} suggestions={suggestions} />
        : mode === 'view' && detail ? <>
          <div className="wf-plan-tools">
            <button type="button" className="text-button" onClick={back}>{t('library')}</button>
            <strong>{detail.name}</strong>
            {manage && library?.supportsConfirmedSteps && <button type="button" className="text-button"
              disabled={!!alert} onClick={copy}>{draftLabels(language)('copy')}</button>}
            {manage && !detail.active && <button type="button" className="text-button" onClick={() => enter('edit')}>
              <Pencil size={14} />{t('edit')}</button>}
          </div>
          {!library?.supportsConfirmedSteps && !detail.active && <p role="status">{s('oldServer')}</p>}
          <View key={detail.id} board={board} detail={detail} apply={apply} manage={manage && !!library?.supportsConfirmedSteps} onOpenCard={props.onOpenCard}
            initialCardId={props.initialPlanId === detail.id ? returnCard : undefined}
            onOpenWorkflowCard={props.offline ? undefined : props.onOpenWorkflowCard}
            review={() => enter('review')} />
        </> : <>
          {manage ? <WorkflowPlanStart language={language} columns={columns} disabled={!library}
            illustrate={illustrate && library?.supportsConfirmedSteps === true}
            onLink={() => enter('pair')}
            onCreate={plan => { setExample(plan); enter('new'); }} />
            : <div><h3>{t('library')}</h3><p>{s('role')}</p></div>}
          {!library && !alert && <p role="status">{w('loading')}</p>}
          {manage && library && !library.supportsConfirmedSteps && <p role="status">{s('oldServer')}</p>}
          {manage && library && !board.cards.length && !illustrate && <p>{w('startPlanning')}</p>}
          {manage && !columns.length && <p role="status">{s('inactive')}</p>}
          {[true, false].map(active => {
            const entries = library?.entries.filter(plan => plan.active === active);
            if (!entries?.length) return null;
            const view = s(active ? 'open' : 'viewTemplate');
            return <div key={String(active)} className="team-plan-content">
              {active ? <strong>{t('applied')}</strong> : library?.entries.some(plan => plan.active) && <strong>{s('templates')}</strong>}
              {entries.map(entry => <div key={entry.id} className="wf-plan-tools team-plan-row">
                <strong>{entry.name}{active && <small> · #{entry.id.slice(0, 6)}</small>}</strong>
                <button type="button" className="secondary-button" aria-label={view + ' · ' + entry.name}
                  onClick={() => void read(entry.id, 'view')}>{view} <ArrowUpRight size={14} /></button>
                {manage && !active && <button type="button" className="text-button" onClick={() => void read(entry.id, 'edit')}>
                  <Pencil size={14} />{t('edit')}</button>}
                {manage && <button type="button" className="icon-button" title={active ? s('close') : t('delete')}
                  aria-label={(active ? s('close') : t('delete')) + ' · ' + entry.name}
                  onClick={() => remove(entry)}><Trash2 size={15} /></button>}
              </div>)}
            </div>;
          })}
        </>}
    </fieldset>
  </section>;
}
