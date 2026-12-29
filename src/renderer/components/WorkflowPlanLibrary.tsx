import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowUpRight, Pencil, Trash2 } from 'lucide-react';
import type { ProjectSnapshot, Workflow } from '../../shared/types';
import type { ApplyWorkflowPlan, SavedWorkflowPlan, WorkflowPlanTask, WorkflowPlan, WorkflowProfileReview } from '../../shared/workflow-plan';
import { languageLocale, type LanguagePreference } from '../language';
import { shownFailure } from '../phrase-book';
import type { Mutate } from './shared';
import { agentRoleName } from './AgentIdentity';
import { levelName } from './AgentSetup';
import { WorkflowPlanRoute } from './WorkflowPlanRoute';
import { WorkflowLinkReview, matchingLinks } from './WorkflowLinkReview';
import { WorkflowManualReview, hasManualIssue, reviewedStep } from './WorkflowManualReview';
import { WorkflowOrder } from './WorkflowOrder';
import { workflowLinks } from '../workflow-links';
import { WorkflowCardCount, WorkflowCardLink } from './WorkflowCardLink';
import { linkLabels } from './workflow-link-language';
import { WorkflowPlanStart } from './WorkflowPlanStart';
import { workflowPlanAgentReady } from '../../shared/workflow-plan';
import { copyWorkflowDraft } from './workflow-draft';
import { draftLabels } from './workflow-draft-language';
import { WorkflowPlanEditor } from './WorkflowPlanEditor';
import type { SuggestedCard } from '../../shared/workflow-plan';
import { useConversationPlan, type ConversationGoal } from './ConversationPlan';
import { useCardChoices } from './workflow-card-choice';
import { WorkflowPlanGraph } from './WorkflowPlanGraph';
import { canLeaveFeedback } from '../trial-feedback-leave';
import { WorkflowRound } from './WorkflowRound';
import { WorkflowRoundResults } from './WorkflowRoundResults';
import { WorkflowPlanEnd } from './WorkflowPlanEnd';
import { isQueueRoute } from '../../shared/queue-route';
import { workflowPlanLabels } from './workflow-plan-language';
import { workflowLabels } from './workflow-language';

interface Props {
  heading?: boolean;
  /** Stands right below the heading while nothing is being edited. */
  below?: ReactNode;
  language: LanguagePreference;
  snapshot: ProjectSnapshot;
  mutate: Mutate;
  registerLeaveGuard?: (guard: () => boolean) => () => void;
  onOpenCard?: (id: string) => void;
  onQuestion?: (id: string) => void;
  onOpenSession?: (id: string) => void;
  onOpenWorktree?: (cardId: string, target: 'basis' | 'integration') => void;
  pauseCopy: (flow: Workflow) => { description: string; action: string };
}

const profileLabels = {
  de: {
    template: 'Prüfe die Profilzuordnung und speichere die Vorlage erneut.',
    check: 'Die Profilzuordnung fehlt oder hat sich geändert. Prüfe Pfad und Argumente unter „Agenten“. Die Bestätigung startet keinen Lauf.',
    confirm: 'Profil für diesen Schritt bestätigen', full: 'Vollzugriff', workspace: 'Arbeitsbereich', commands: 'Dateien und Befehle', args: 'Argumente',
    metadata: 'Priorität und Labels bearbeiten', browser: 'Lokale Vorschau lesen',
  },
  en: {
    template: 'Review the assigned profiles and save the template again.',
    check: 'The profile binding is missing or has changed. Check the path and arguments in Agents. Confirming does not start a run.',
    confirm: 'Confirm profile for this step', full: 'Full access', workspace: 'Workspace', commands: 'Files and commands', args: 'Arguments',
    metadata: 'Edit priority and labels', browser: 'Read local preview',
  },
  fr: {
    template: 'Vérifiez les profils attribués et enregistrez à nouveau le modèle.',
    check: 'Le profil attribué a changé ou manque. Vérifiez le chemin et les arguments dans Agents. La confirmation ne lance rien.',
    confirm: 'Confirmer le profil pour cette étape', full: 'Accès complet', workspace: 'Espace de travail', commands: 'Fichiers et commandes', args: 'Arguments',
    metadata: 'Modifier la priorité et les étiquettes', browser: 'Lire l’aperçu local',
  },
  'zh-CN': {
    template: '请检查分配的配置并重新保存模板。',
    check: '配置绑定缺失或已更改。请在“智能体”中检查路径和参数。确认操作不会启动运行。',
    confirm: '确认此步骤使用的配置', full: '完全访问', workspace: '工作区', commands: '文件和命令', args: '参数',
    metadata: '编辑优先级和标签', browser: '读取本地预览',
  },
  ru: {
    template: 'Проверьте назначенные профили и сохраните шаблон заново.',
    check: 'Профиль изменился или не был закреплён. Проверьте путь и аргументы в разделе «Агенты». Подтверждение не запускает процесс.',
    confirm: 'Подтвердить профиль для этого шага', full: 'Полный доступ', workspace: 'Рабочая область', commands: 'Файлы и команды', args: 'Аргументы',
    metadata: 'Изменять приоритет и метки', browser: 'Читать локальный предпросмотр',
  },
};

type LocalCard = ProjectSnapshot['cards'][number];
type Linked = Map<string, LocalCard>;
function unboundCards(snapshot: ProjectSnapshot) {
  const busy = new Set(snapshot.workflows.filter(flow => flow.state !== 'done' && flow.state !== 'cancelled' && !flow.queueSkip)
    .flatMap(flow => flow.cardIds));
  for (const session of snapshot.sessions) if (session.state === 'running') busy.add(session.cardId);
  return snapshot.cards.filter(card => !busy.has(card.id) && !card.archivedAt && !card.completedAt);
}

function Review({ language, snapshot, plan, onCancel, onApplied, mutate, registerLeaveGuard, linked, suggestions }: Props & {
  linked?: Linked;
  suggestions?: SuggestedCard[];
  plan: SavedWorkflowPlan; onCancel: () => void; onApplied: (runId: string) => void;
}) {
  const t = workflowPlanLabels(language);
  const w = workflowLabels(language);
  const [requestId] = useState(() => crypto.randomUUID());
  const [bindings, setBindings] = useState<ApplyWorkflowPlan['bindings']>(() => plan.tasks.map(task => {
    const suggestion = plan.importedCards?.find(link => link.taskId === task.id);
    const card = linked?.get(task.id) ?? (suggestion && snapshot.cards.find(item => item.id === suggestion.cardId));
    // A removed card needs a decision. Never silently replace it with a new one.
    return { taskId: task.id, card: card ? { id: card.id, updatedAt: card.updatedAt }
      : suggestion ? { id: suggestion.cardId, updatedAt: '' } : null };
  }));
  const [confirmed, setConfirmed] = useState('');
  const links = matchingLinks(snapshot, plan, bindings);
  const needsConfirmation = links.length > 0 && confirmed !== JSON.stringify(links);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState(false);
  const choices = unboundCards(snapshot);
  const decision = useCardChoices(plan.tasks, snapshot.cards.filter(card => !card.archivedAt), bindings.map(row => row.card), suggestions);
  const stale = bindings.some(({ card }) => card && !choices.some(item => item.id === card.id && item.updatedAt === card.updatedAt))
    || plan.tasks.some(task => task.steps.some(step => !snapshot.columns.some(column => column.id === step.columnId)
      || (step.agentId && !snapshot.agents.some(agent => agent.id === step.agentId && workflowPlanAgentReady(agent) && (agent.role ?? null) === step.role))));
  useLayoutEffect(() => registerLeaveGuard?.(() => !applying), [registerLeaveGuard, applying]);
  async function apply() {
    if (applying || stale || needsConfirmation || decision.unresolved || !canLeaveFeedback()) return;
    setApplying(true);
    const run = await mutate(() => window.studio.applyWorkflowPlan({ projectId: snapshot.project.id, id: plan.id,
      revision: plan.revision, requestId, bindings, ...(links.length ? { reuseLinks: links, confirmReuse: true as const } : {}) }));
    if (run) onApplied(run);
    else { setError(true); setConfirmed(''); setApplying(false); }
  }
  return <div className="wf-plan-review">
    <strong>{plan.name}</strong><p>{t('existing')}</p>
    {plan.tasks.map((task, index) => {
      const current = bindings[index]?.card;
      const match = decision.options[index]?.match;
      return <div className="wf-plan-binding" key={task.id}>
        <div className="wf-plan-inspector">
          <strong>{task.title}</strong>
          <small>{task.after.length ? [t('after'), ...task.after.map(id => plan.tasks.find(item => item.id === id)?.title)].join(' · ') : t('independent')}</small>
          <WorkflowPlanRoute language={language} columns={snapshot.columns} agents={snapshot.agents} task={task} />
        </div>
        <div>
          {match && <p>{t('match')} · <bdi>{match.title}</bdi> · #{match.id.slice(0, 6)}</p>}
          <label>{task.title}<select disabled={applying} value={decision.pending[index] ? '?' : current?.id ?? ''} onChange={event => {
            const card = choices.find(item => item.id === event.target.value);
            decision.decide(index);
            setConfirmed('');
            setBindings(bindings.map((row, i) => i === index ? { ...row, card: card ? { id: card.id, updatedAt: card.updatedAt } : null } : row));
            setError(false);
          }}>
            {decision.pending[index] && <option value="?" disabled>{t('decideCard')}</option>}
            <option value="">{t('newCard')}</option>
            {current && !choices.some(item => item.id === current.id) && <option value={current.id} disabled>{t('missing')}</option>}
            {choices.map(card => <option value={card.id} key={card.id}
              disabled={bindings.some(row => row.taskId !== task.id && row.card?.id === card.id)}>
              {card.title} · #{card.id.slice(0, 6)}</option>)}
          </select></label>
          <p>{current ? choices.find(card => card.id === current.id)?.description : task.description}</p>
          {current && !choices.some(item => item.id === current.id && item.updatedAt === current.updatedAt) &&
            <p role="alert">{linkLabels(language)('missing')}</p>}
        </div>
      </div>;
    })}
    <WorkflowLinkReview language={language} snapshot={snapshot} links={links} confirmed={confirmed} onConfirm={setConfirmed} />
    {decision.unresolved ? <p role="status">{t('decideCard')}</p> : <WorkflowCardCount language={language} items={bindings.map(row => row.card)} />}
    {(error || stale) && <p role="alert">{t('failed')}</p>}
    <div className="wf-plan-tools">
      <button type="button" className="secondary-button" disabled={applying} onClick={onCancel}>{w('cancel')}</button>
      <button type="button" className="primary-button" disabled={applying || stale || needsConfirmation || decision.unresolved} onClick={() => void apply()}>{t('apply')}</button>
    </div>
  </div>;
}

export function waitingForTasks(workflow: Workflow, flows: Workflow[]) {
  return workflow.plan?.after.filter(id => flows.find(item => item.id === id)?.state !== 'done') ?? [];
}

function StepAction({ flow, language, disabled, mutate, label, action }: {
  flow: Workflow; language: LanguagePreference; disabled: boolean; mutate: Mutate; label: string; action: () => Promise<void>;
}) {
  const w = workflowLabels(language);
  const t = profileLabels[language];
  const { projectId, id: workflowId, currentStep: stepIndex, updatedAt } = flow;
  const active = flow.state === 'running';
  const check = !active && !!flow.steps[stepIndex]?.agentId && typeof window.studio?.confirmWorkflowPlanProfile === 'function';
  const [review, setReview] = useState<WorkflowProfileReview | null>();
  const [failed, setFailed] = useState(false);

  const [saving, setSaving] = useState(false);
  const [revision, refresh] = useState(0);
  useEffect(() => {
    if (!check) return;
    let closed = false;
    setReview(undefined); setFailed(false);
    void window.studio.confirmWorkflowPlanProfile({ projectId, workflowId, stepIndex, updatedAt, action: 'preview' })
      .then(result => { if (!closed) setReview(result); })
      .catch(() => { if (!closed) setFailed(true); });
    return () => { closed = true; };
  }, [check, projectId, workflowId, stepIndex, updatedAt, revision]);

  async function confirm() {
    if (!review || saving || disabled) return;
    setSaving(true);
    try {
      await mutate(() => window.studio.confirmWorkflowPlanProfile({ projectId, workflowId, stepIndex, updatedAt,
        action: 'confirm', confirmed: true, digest: review.digest }));
    } finally { setSaving(false); refresh(value => value + 1); }
  }
  if (check && (review || failed)) return <div className="wf-plan-inspector">
    <p role="status">{t.check}</p>
    {review ? <>
      <strong><bdi>{review.name}</bdi> · {review.kind}{review.role && <> · {agentRoleName(review.role, language)}</>}</strong>
      <span>{w('model')} · {review.model ?? w('cliDefault')} · {w('effort')} · {review.effort ? levelName(review.effort, language) : w('cliDefault')}</span>
      <span>{t.args} · {review.argumentCount}{review.access && <> · <strong>{t[review.access]}</strong></>}</span>
      {review.editMetadata && <strong>{t.metadata}</strong>}
      {review.browserOrigin && <strong>{t.browser} · {review.browserOrigin}</strong>}
      <code style={{ overflowWrap: 'anywhere' }}>SHA-256 · {review.digest}</code>
      <button type="button" className="secondary-button" disabled={saving || disabled}
        onClick={() => void confirm()}>{t.confirm}</button>
    </> : <p role="alert">{workflowPlanLabels(language)('failed')}</p>}
    <button type="button" className="text-button" disabled={saving} onClick={() => refresh(value => value + 1)}>{w('refresh')}</button>
  </div>;
  return <button type="button" className={active ? 'secondary-button' : 'primary-button'}
    disabled={disabled || (check && review === undefined)}
    onClick={async () => { await action(); if (check) refresh(value => value + 1); }}>{label}</button>;
}

function Applied({ snapshot, language, mutate, pauseCopy, onOpenCard, onQuestion, onOpenSession, onOpenWorktree, preferred, copy }: Props & {
  preferred: string; copy?: (source: WorkflowPlan, applied: boolean) => void;
}) {
  const t = workflowPlanLabels(language);
  const w = workflowLabels(language);
  const groups = new Map<string, Workflow[]>();
  for (const flow of snapshot.workflows) if (flow.plan) {
    const list = groups.get(flow.plan.runId) ?? [];
    list.push(flow);
    groups.set(flow.plan.runId, list);
  }
  const [runId, setRunId] = useState(preferred || (!snapshot.team && snapshot.workflowRound?.runId) || '');
  const inspector = useRef<HTMLDivElement>(null);
  const [selection, select] = useState('');
  const [busy, setBusy] = useState(false);
  const [commenting, setCommenting] = useState(false);
  const activeRun = snapshot.workflowRound?.endedAt === null ? snapshot.workflowRound.runId : undefined;
  const flows = groups.get(activeRun ?? runId) ?? groups.values().next().value;
  if (!flows?.length) return null;
  const ended = flows.find(flow => flow.state === 'cancelled');
  const partial = !ended && flows.some(flow => flow.state !== 'draft') && flows.some(flow => flow.state !== 'done');
  const current = flows.find(flow => flow.id === selection)
    ?? flows.find(flow => flow.state !== 'done' && !waitingForTasks(flow, flows).length) ?? flows[0]!;
  const tasks: WorkflowPlanTask[] = flows.map(flow => ({
    id: flow.id, title: flow.plan!.task, after: flow.plan!.after, description: '',
    steps: flow.steps.map((step, index) => ({ ...step, instruction: flow.plan!.instructions[index] ?? '',
      role: snapshot.agents.find(agent => agent.id === step.agentId)?.role ?? null })),
  }));
  const task = tasks.find(item => item.id === current.id)!;
  const card = snapshot.cards.find(item => item.id === current.cardIds[0]);
  const waiting = ended ? [] : waitingForTasks(current, flows);
  const pause = pauseCopy(current);
  const active = current.state === 'running';
  async function action() {
    if (busy || (!active && !canLeaveFeedback())) return;
    setBusy(true);
    select(current.id);
    try {
      await mutate(() => window.studio.setWorkflowState({ id: current.id, state: active ? 'paused' : 'running',
        expected: reviewedStep(current) }));
    } finally { setBusy(false); }
  }
  const removeAllowed = snapshot.queue.state === 'off' && flows.every(flow => flow.state === 'draft');
  async function remove() {
    if (busy || !window.confirm(t('clearQuestion')) || !canLeaveFeedback()) return;
    setBusy(true);
    try { await mutate(() => window.studio.discardWorkflowPlanRun({ projectId: snapshot.project.id, runId: current.plan!.runId })); }
    finally { setBusy(false); }
  }

  return <section className="wf-plan-view" aria-label={t('applied')}>
    <div className="wf-plan-tools">
      <label>{t('applied')}<select value={current.plan!.runId} disabled={busy || !!activeRun || commenting}
        onChange={event => { if (!commenting) { setRunId(event.target.value); select(''); } }}>
        {[...groups].map(([id, items]) => <option key={id} value={id}>
          {items[0]!.plan!.name} · {new Date(items[0]!.createdAt).toLocaleString(languageLocale(language))} · #{id.slice(0, 6)}
        </option>)}
      </select></label>
      {copy && <button type="button" className="text-button" disabled={busy}
        onClick={() => copy({ name: current.plan!.name, tasks }, true)}>{draftLabels(language)('copy')}</button>}
      {removeAllowed && <button className="text-button" type="button" disabled={busy} onClick={() => void remove()}>{t('clear')}</button>}
    </div>
    {ended && <p role="status">{w('cancelled')} · {new Date(ended.updatedAt).toLocaleString(languageLocale(language))}</p>}
    {partial && typeof window.studio.endWorkflowPlanRun === 'function' &&
      <WorkflowPlanEnd key={'end-' + current.plan!.runId} projectId={snapshot.project.id} runId={current.plan!.runId}
        language={language} mutate={mutate} busy={busy} blocked={!!activeRun || snapshot.queue.state !== 'off'
          || flows.some(flow => flow.state === 'running') || !!snapshot.runPause?.running?.length} />}
    {(!snapshot.team || activeRun) && <WorkflowRound key={current.plan!.runId + (ended?.updatedAt ?? '')} snapshot={snapshot} flows={flows}
      language={language} mutate={mutate} profileLabels={profileLabels[language]} onSelect={select} />}
    {!snapshot.team && snapshot.workflowRound?.endedAt && typeof window.studio.workflowRoundResults === 'function' &&
      <WorkflowRoundResults key={'results-' + current.plan!.runId} snapshot={snapshot} flows={flows} language={language}
        onCommenting={setCommenting} onOpenCard={onOpenCard} onQuestion={onQuestion} onOpenSession={onOpenSession} onOpenWorktree={onOpenWorktree}
        onSelect={id => {
          select(id);
          inspector.current?.focus({ preventScroll: true });
          inspector.current?.scrollIntoView?.({ block: 'start' });
        }} />}
    <div className="wf-plan-split">
      <WorkflowPlanGraph columns={snapshot.columns} language={language} tasks={tasks} selectedId={current.id} onSelect={select}
        agents={snapshot.agents} activeStep={item => {
          const flow = flows.find(row => row.id === item.id);
          return !ended && flow && flow.state !== 'done' ? flow.currentStep : undefined;
        }}
        card={item => snapshot.cards.find(card => card.id === flows.find(flow => flow.id === item.id)?.cardIds[0])}
        status={item => {
          const flow = flows.find(row => row.id === item.id)!;
          return !ended && flow.state !== 'done' && (waitingForTasks(flow, flows).length || hasManualIssue(snapshot, flow))
            ? t('blocked') : w(flow.state);
        }} />
      <div className="wf-plan-inspector" ref={inspector} tabIndex={-1}>
        <strong>{task.title}</strong>
        {card && onOpenCard && <button type="button" disabled={commenting} className="text-button" onClick={() => onOpenCard(card.id)}>
          {card.title} <ArrowUpRight size={14} /></button>}
        <WorkflowPlanRoute columns={snapshot.columns} agents={snapshot.agents} language={language} task={task} current={ended || current.state === 'done' ? undefined : current.currentStep} />
        <p role="status">{waiting.length ? [t('after'), ...waiting.map(id => flows.find(row => row.id === id)?.plan?.task)].join(' · ')
          : current.state === 'paused' ? pause.description : w(current.state)}</p>
        {!ended && current.startError && <p role="alert">{shownFailure(language, current.startError.message)}</p>}
        {!ended && <WorkflowManualReview key={current.id} language={language} snapshot={snapshot} flow={current} mutate={mutate} />}
        <div className="wf-plan-tools">
          {!ended && current.state !== 'done' && <StepAction key={[current.id, current.currentStep, current.updatedAt, current.state, current.cardReview?.stamp].join('/')}
            flow={current} language={language} mutate={mutate} action={action}
            disabled={busy || !!activeRun || !!current.waitingForExit || waiting.length > 0 || (!active && (hasManualIssue(snapshot, current) || !!card?.archivedAt || snapshot.runPause?.state === 'paused' || snapshot.runPause?.state === 'requested'))}
            label={active ? w('pause') : current.state === 'paused' ? pause.action : w('start')} />}
          <button type="button" className="text-button" onClick={() => {
            const article = document.getElementById('workflow-' + current.id);
            article?.focus();
            article?.scrollIntoView({ block: 'center' });
          }}>{t('details')}</button>
        </div>
      </div>
    </div>
  </section>;
}

export function WorkflowPlanLibrary(props: Props) {
  const { snapshot, language, registerLeaveGuard } = props;
  const projectId = snapshot.project.id;
  const t = workflowPlanLabels(language);
  const w = workflowLabels(language);
  const [items, setItems] = useState<SavedWorkflowPlan[]>([]);
  const [example, setExample] = useState<WorkflowPlan>();
  const [copied, setCopied] = useState(false);
  const [pairing, setPairing] = useState(false);
  const [unlinking, setUnlinking] = useState(false);
  const locked = snapshot.queue?.state === 'running' || (!!snapshot.runPause && snapshot.runPause.state !== 'active');
  const cards = new Map(snapshot.cards.map(card => [card.id, card]));
  const links = workflowLinks(snapshot);
  const [linked, setLinked] = useState<Linked>();
  const choices = unboundCards(snapshot);
  const [edit, setEdit] = useState<SavedWorkflowPlan | 'new'>();
  const [review, setReview] = useState<SavedWorkflowPlan>();
  const [preferred, setPreferred] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [conversation, setConversation] = useState<ConversationGoal>();
  const [suggestions, setSuggestions] = useState<SuggestedCard[]>();
  useConversationPlan({ projectId }, goal => {
    setReview(undefined); setLinked(undefined); setExample(undefined); setCopied(false); setPairing(false);
    setConversation(goal); setEdit('new');
  }, !loading && !failed);

  useEffect(() => {
    let closed = false;
    setLoading(true);
    setFailed(false);
    async function read() {
      try {
        const plans = await window.studio.workflowPlans(projectId);
        if (!closed) setItems(plans);
      } catch { if (!closed) setFailed(true); }
      finally { if (!closed) setLoading(false); }
    }
    void read();
    return () => { closed = true; };
  }, [projectId, refresh]);

  function copy(source: WorkflowPlan, applied: boolean) {
    if (edit || review || pairing || unlinking || loading || failed || snapshot.team) return;
    setLinked(undefined);
    setExample(copyWorkflowDraft(source, draftLabels(language)('prefix'), 'local', applied));
    setCopied(true);
    setEdit('new');
  }

  async function remove(item: SavedWorkflowPlan) {
    if (!window.confirm(t('deleteQuestion'))) return;
    try {
      await window.studio.deleteWorkflowPlan({ projectId, id: item.id, revision: item.revision });
      setItems(old => old.filter(plan => plan.id !== item.id));
    } catch { setFailed(true); }
  }

  return <>
    <section className="wf-plan-library" aria-label={t('library')}>
      {props.heading && (pairing || edit || review) && <h2>{w('workflows')}</h2>}
      {pairing ? <WorkflowCardLink language={language} cards={choices} columns={snapshot.columns}
        locked={locked} registerLeaveGuard={registerLeaveGuard}
        canPlan={() => true} onOpen={props.onOpenCard} onBack={() => setPairing(false)}
        onConnect={async (first, next) => {
          const ref = ({ id, updatedAt }: LocalCard) => ({ id, updatedAt });
          const saved = await window.studio.linkWorkflowCards({ projectId, first: ref(first), next: ref(next), confirmed: true });
          await props.mutate(async () => saved);
        }}
        onPlan={(plan, selection) => { setLinked(selection); setExample(plan); setPairing(false); setEdit('new'); }} />
      : edit ? <WorkflowPlanEditor key={conversation?.token} conversation={conversation} copied={copied} linked={linked} suggestionScope={{ projectId }} initialPlan={edit === 'new' ? example : edit} columns={snapshot.columns} agents={snapshot.agents}
        language={language} onCancel={() => { setConversation(undefined); setEdit(undefined); setCopied(false); setLinked(undefined); setRefresh(value => value + 1); }} registerLeaveGuard={registerLeaveGuard}
        onSave={async (plan, matches) => {
          const saved = await window.studio.saveWorkflowPlan({ projectId, plan,
            previous: edit === 'new' ? null : { id: edit.id, revision: edit.revision } });
          setItems(old => [saved, ...old.filter(item => item.id !== saved.id)]);
          setEdit(undefined);
          setCopied(false);
          setConversation(undefined);
          if (linked || conversation || matches?.length) { setSuggestions(matches); setReview(saved); }
        }} />
        : review ? <Review {...props} plan={review} linked={linked} suggestions={suggestions} onCancel={() => { setSuggestions(undefined); setLinked(undefined); setReview(undefined); setRefresh(value => value + 1); }}
          onApplied={id => { setSuggestions(undefined); setLinked(undefined); setPreferred(id); setReview(undefined); }} />
        : <>
          <WorkflowPlanStart heading={props.heading} below={props.below} language={language} columns={snapshot.columns} agents={snapshot.agents} disabled={loading || unlinking}
            illustrate={!items.length && !links.length && !snapshot.workflows.some(item => !isQueueRoute(item)) && !loading && !failed && !locked}
            onLink={() => setPairing(true)}
            onCreate={plan => { setExample(plan); setEdit('new'); }} />
          <WorkflowOrder language={language} rows={links} locked={locked} onEditing={setUnlinking}
            registerLeaveGuard={registerLeaveGuard} onOpen={props.onOpenCard}
            onRemove={async ({ first, next, revision }) => {
              const ref = ({ id, updatedAt }: LocalCard) => ({ id, updatedAt });
              const saved = await window.studio.linkWorkflowCards({ projectId, first: ref(first), next: ref(next),
                remove: { revision }, confirmed: true });
              await props.mutate(async () => saved);
            }} />
          {loading && <p role="status">{w('loading')}</p>}
          {failed && <div role="alert">{t('failed')} <button type="button" className="text-button"
            onClick={() => setRefresh(value => value + 1)}>{w('refresh')}</button></div>}
          {props.heading && items.length > 0 && <h3>{t('library')}</h3>}
          {items.map(item => <div key={item.id} className="wf-plan-tools">
            <strong>{item.name}</strong>
            {item.importedCards?.[0] && <small>#{item.importedCards[0].cardId.slice(0, 6)} · <bdi>{
              cards.get(item.importedCards[0].cardId)?.title ?? t('missing')}</bdi></small>}
            {item.profileReviewRequired && <span role="status">{profileLabels[language].template}</span>}
            <button type="button" className="secondary-button" onClick={() => setReview(item)} disabled={loading || unlinking || item.profileReviewRequired}>
              <ArrowUpRight size={16} />{t('review')}</button>
            <button type="button" className="text-button" onClick={() => setEdit(item)} disabled={loading || unlinking}>
              <Pencil size={14} />{t('edit')}</button>
            {!snapshot.team && <button type="button" className="text-button" disabled={loading || unlinking || failed}
              onClick={() => copy(item, false)}>{draftLabels(language)('copy')}</button>}
            <button type="button" className="icon-button" disabled={loading || unlinking} title={t('delete')} aria-label={t('delete') + ' · ' + item.name}
              onClick={() => void remove(item)}><Trash2 size={15} /></button>
          </div>)}
        </>}
    </section>
    <Applied {...props} key={preferred} preferred={preferred}
      copy={edit || review || pairing || unlinking || loading || failed || snapshot.team ? undefined : copy} />
  </>;
}
