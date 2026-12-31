import { useEffect, useId, useMemo, useState, type FormEvent } from 'react';
import { ArrowRight, ListVideo, Pause, X } from 'lucide-react';
import { PROJECT_CAPACITIES } from '../../shared/parallel-runs';
import { canOnlyRead } from '../../shared/phase-rules';
import { queueWorkflowIds, type QueueOutlook } from '../../shared/queue-cards';
import { isQueueRoute, isTodoColumn, usualQueueColumns } from '../../shared/queue-route';
import type { AgentPreset, ColumnEffort, ProjectSnapshot, Workflow } from '../../shared/types';
import { workflowPlanAgentReady } from '../../shared/workflow-plan';
import { languageLocale, type LanguagePreference } from '../language';
import { shownFailure } from '../phrase-book';
import { useModalDialog } from '../use-modal-dialog';
import { AgentAvailability, useAgentAvailability } from './AgentAvailability';
import { agentKindName, agentOptionLabel } from './AgentIdentity';
import { AgentModelFields, levelNeedsProof, useCodexModels } from './AgentSetup';
import { CriteriaProposals } from './CriteriaProposals';
import { ProjectGitSetup } from './ProjectGitSetup';
import { leftOutText, QueueTakenCards, QueueWidthNote } from './QueueCards';
import { QueueStartPreview } from './QueueStartPreview';
import { queueCardsText } from './queue-cards-language';
import { QueuedCardQuestions } from './StartQuestions';
import { queueSwitchText } from './queue-switch-language';
import type { Mutate } from './shared';
import { workflowLabels } from './workflow-language';
import './queue-switch.css';

const DAY = 24;
const SHOWN = 4;
/** A reviewer that does not exist yet. It is made when the choice is saved. */
const NEW = 'new';

/** Without an earlier choice: a profile for coding, then Claude Code or Codex. Profiles for other work come last. */
const builds = ({ role, kind }: AgentPreset) => role === 'coding' ? 0 : role ? 3 : kind === 'claude' || kind === 'codex' ? 1 : 2;
const builder = (agents: AgentPreset[]) => [...agents].sort((a, b) => builds(a) - builds(b))[0];

/** How many of the cards the queue has taken an agent works on right now. */
export function runningQueueCards(snapshot: ProjectSnapshot): number {
  const taken = new Set(queueWorkflowIds(snapshot.queue).flatMap(id => snapshot.workflows.find(item => item.id === id)?.cardIds ?? []));
  return new Set(snapshot.sessions.filter(item => item.state === 'running' && taken.has(item.cardId)).map(item => item.cardId)).size;
}

function useQueueOutlook(snapshot: ProjectSnapshot, wanted: boolean) {
  const [answer, setAnswer] = useState<{ projectId: string; outlook: QueueOutlook | null; error: string }>();
  useEffect(() => {
    if (!wanted) return;
    let active = true;
    const projectId = snapshot.project.id;
    void window.studio.queueOutlook(projectId).then(
      outlook => { if (active) setAnswer({ projectId, outlook, error: '' }); },
      (error: unknown) => { if (active) setAnswer({ projectId, outlook: null, error: error instanceof Error ? error.message : String(error) }); });
    return () => { active = false; };
  }, [snapshot, wanted]);
  return answer?.projectId === snapshot.project.id ? answer : undefined;
}

interface Props {
  snapshot: ProjectSnapshot; mutate: Mutate; language: LanguagePreference;
  onOpenCard?: (cardId: string) => void;
  /** Opens the page with the end time, tests and the other rules. */
  onOpenRules?: () => void;
}

/** On the board: whether the queue works, and the way to switch it on. */
export function QueueSwitchButton(props: Props) {
  const { snapshot, language } = props;
  const t = queueSwitchText.speak(language);
  const [open, setOpen] = useState(false);
  const state = snapshot.queue?.state ?? 'off';
  const answer = useQueueOutlook(snapshot, state === 'running');
  const cards = answer?.outlook?.width.cards;
  const running = state === 'running' ? runningQueueCards(snapshot) : 0;
  return <>
    <button type="button" className="queue-switch" data-state={state} aria-haspopup="dialog" onClick={() => setOpen(true)}
      title={state === 'running' && cards ? t('{0} von {1} Karten laufen', running, cards) : t('Karten automatisch abarbeiten')}>
      <ListVideo size={16} aria-hidden="true" />
      <span>{state === 'paused' ? t('Automatik pausiert') : t('Automatik')}</span>
      {state === 'running' && cards ? <b>{running}/{cards}</b> : null}
    </button>
    {open && <QueueSwitchDialog key={snapshot.project.id} {...props} onClose={() => setOpen(false)} />}
  </>;
}

export function QueueSwitchDialog({ snapshot, mutate, language, onOpenCard, onOpenRules, onClose }: Props & { onClose: () => void }) {
  const t = queueSwitchText.speak(language), c = queueCardsText.speak(language), w = workflowLabels(language);
  const title = useId(), reviewHint = useId();
  const dialog = useModalDialog();
  const { queue, project } = snapshot;
  const columns = useMemo(() => [...snapshot.columns].sort((a, b) => a.position - b.position), [snapshot.columns]);
  const later = columns.filter(column => !isTodoColumn(column));
  const usual = usualQueueColumns(columns);
  const plain = snapshot.workflows.find(isQueueRoute);
  const active = queueWorkflowIds(queue);
  const routes = snapshot.workflows.filter(item => !item.plan && !isQueueRoute(item) && !item.name.startsWith(`${plain?.name}: `) && !active.includes(item.id) && item.state === 'draft');
  const agents = snapshot.agents.filter(workflowPlanAgentReady);
  const known = (id: string | null | undefined) => agents.find(agent => agent.id === id)?.id;

  const [work, setWork] = useState(() => later.find(column => column.id === plain?.steps[0]?.columnId)?.id ?? usual.work);
  const [done, setDone] = useState(() => later.find(column => column.id === plain?.steps[1]?.columnId)?.id ?? usual.done);
  const [chosenAgent, setAgentId] = useState(() => known(plain?.steps[0]?.agentId) ?? known(columns.find(column => column.id === usual.work)?.agentId)
    ?? known(snapshot.sessions.filter(session => !session.review).sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0]?.agentId));
  const [chosenReviewer, setReviewer] = useState(() => known(plain?.steps[1]?.agentId) ?? '');
  const lookup = useAgentAvailability(agents, project.id);
  // Without an earlier choice an agent that can start on this computer comes first.
  const agentId = chosenAgent ?? (builder(agents.filter(agent => lookup.status(agent) === 'found')) ?? builder(agents))?.id ?? '';
  const agent = agents.find(item => item.id === agentId), lost = ['missing', 'unresolved'].includes(lookup.status(agent) ?? '');
  const readers = agents.filter(item => item.id !== agentId && canOnlyRead(item.kind));
  // With one program on this computer its second profile still reviews in a run of its own.
  const canAdd = Boolean(agent && canOnlyRead(agent.kind) && !readers.some(item => item.kind === agent.kind));
  const reviewer = chosenReviewer === NEW ? canAdd ? NEW : '' : readers.find(item => item.id === chosenReviewer)?.id ?? '';
  const [model, setModel] = useState(plain?.steps[0]?.model ?? '');
  const [effort, setEffort] = useState<ColumnEffort | ''>(plain?.steps[0]?.effort ?? '');
  const [routeId, setRouteId] = useState(() => routes.some(item => item.id === queue.templateWorkflowId) ? queue.templateWorkflowId! : '');
  const [hours, setHours] = useState(8);
  const [busy, setBusy] = useState(false);
  const [start, setStart] = useState<{ templateId: string; hours: number; endAt?: string }>();
  const codex = useCodexModels(true);

  const answer = useQueueOutlook(snapshot, true);
  const outlook = answer?.outlook;
  const width = outlook?.width;
  // The choice shows at once. The answer of the main process takes its place.
  const [wanted, setWanted] = useState<number>();
  useEffect(() => { if (width?.set === wanted) setWanted(undefined); }, [width?.set, wanted]);
  const noCommit = outlook?.commit === false;
  const needsGit = noCommit && (width!.reason === 'no-git' || Boolean(reviewer));
  // Once shown it stays and says what came of it.
  const [git, setGit] = useState(false);
  useEffect(() => { if (needsGit) setGit(true); }, [needsGit]);
  const off = queue.state === 'off', running = queue.state === 'running';
  const possible = columns.some(isTodoColumn) && later.length > 1;
  const complete = Boolean(agentId && work && done && work !== done) && !(reviewer && noCommit) &&
    !levelNeedsProof(agent, { model, effort }, null, codex.models, 'card-run');
  const ready = !busy && possible && (!off || Boolean(routeId) || complete);
  const saved = snapshot.workflows.find(item => item.id === queue.templateWorkflowId);

  const agentName = (item: AgentPreset) => {
    const name = item.role ? agentOptionLabel(item, item.role, language) : item.name;
    return ['missing', 'unresolved'].includes(lookup.status(item) ?? '') ? lookup.label(item, name) : name;
  };
  async function change(action: () => Promise<unknown>) {
    setBusy(true);
    try { return await mutate(action); } finally { setBusy(false); }
  }
  /** Null when it could not be saved. */
  async function saveRoute(): Promise<Workflow | null> {
    let reviewerId = reviewer || null;
    if (reviewer === NEW) {
      const added = await change(() => window.studio.saveAgent({ name: t('Prüfer'), kind: agent!.kind, command: agent!.command, args: [], model: null, enabled: true, role: 'review' })) as AgentPreset | null;
      if (!added) return null;
      setReviewer(reviewerId = added.id);
    }
    return change(() => window.studio.saveQueueRoute({ projectId: project.id, name: plain?.name ?? t('Automatik'),
      workColumnId: work, doneColumnId: done, agentId, model: model.trim() || null, effort: effort || null, reviewerId })) as Promise<Workflow | null>;
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!ready || running) return;
    let templateId: string | null = off ? routeId : queue.templateWorkflowId;
    if (!templateId) {
      const route = await saveRoute();
      if (!route) return;
      templateId = route.id;
    }
    // One minute of the day is left for reading the check.
    setStart(hours === DAY ? { templateId, hours: 0, endAt: new Date(Date.now() + DAY * 3_600_000 - 60_000).toISOString() } : { templateId, hours });
  }

  const next = <section className="queue-switch-next" aria-label={t('Als Nächstes')}>
    <h3>{t('Als Nächstes')}</h3>
    {answer?.error ? <p role="alert">{shownFailure(language, answer.error)}</p>
      : !outlook ? <p role="status">{w('loading')}</p>
        : outlook.next.length ? <><ol>{outlook.next.slice(0, SHOWN).map(card => <li key={card.id}>{card.title}</li>)}</ol>{outlook.next.length > SHOWN ? <p>{t('… und weitere')}</p> : null}</>
          : <p>{outlook.leftOut ? leftOutText(outlook.leftOut, language) : t('In To Do liegt keine freie Karte.')}</p>}
    {outlook?.waiting.cards.length ? <p>{t(outlook.waiting.more ? 'Mehr als {0} Karten warten auf eine andere.' : '{0} {0|Karte wartet|Karten warten} auf eine andere.', outlook.waiting.cards.length)}</p> : null}
  </section>;

  return <dialog ref={dialog} className="queue-switch-dialog" aria-labelledby={title} onCancel={event => { event.preventDefault(); if (!start) onClose(); }}
    onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <form onSubmit={event => void submit(event)}>
      <header>
        <div><h2 id={title}>{t('Karten automatisch abarbeiten')}</h2><p>{t('Wird eine Karte fertig, startet die nächste aus To Do.')}</p></div>
        <button className="icon-button" type="button" onClick={onClose} aria-label={t('Schließen')}><X size={18} aria-hidden="true" /></button>
      </header>
      <fieldset className="queue-switch-count" disabled={!width || busy}>
        <legend>{c('Karten gleichzeitig')}</legend>
        <div>{PROJECT_CAPACITIES.map(value => <label key={value}>
          <input type="radio" name="queue-switch-count" value={value} checked={(wanted ?? width?.set) === value} onChange={() => {
            setWanted(value);
            void change(() => window.studio.setProjectRunCapacity({ projectId: project.id, capacity: value })).then(saved => { if (saved === null) setWanted(undefined); });
          }} />
          <span>{value}</span></label>)}</div>
        {width && (width.reason || outlook.deviceLimit !== null && outlook.deviceLimit < width.cards) ? <p>
          <QueueWidthNote width={width} deviceLimit={outlook.deviceLimit} language={language} /></p> : null}
      </fieldset>
      {git && !snapshot.team && typeof window.studio.projectGitSetup === 'function' ? <ProjectGitSetup currentOnly projectId={project.id} language={language} disabled={busy}
        onSaving={setBusy} onChanged={() => void mutate(async () => null)} /> : null}
      {!possible ? <p className="inline-note" role="status">{t('Dieses Projekt braucht eine Spalte „To Do“ und zwei weitere Spalten.')}</p> : null}
      {!running && possible ? <div className="queue-switch-fields">
        {off && routes.length ? <label className="is-wide">{t('Ablauf')}<select value={routeId} onChange={event => setRouteId(event.target.value)}>
          <option value="">{t('Ein Agent, dann siehst du nach')}</option>
          {routes.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></label> : null}
        {off && !routeId ? <>
          {agents.length ? <div className="queue-switch-agent">
            <label>{t('Agent')}<select value={agentId} onChange={event => {
              setAgentId(event.target.value); setModel(''); setEffort('');
              // Both change places, so the review does not go away unnoticed.
              if (event.target.value === reviewer) setReviewer(agent && canOnlyRead(agent.kind) ? agentId : '');
            }}>
              {agentId ? null : <option value="">{t('Agent wählen')}</option>}
              {agents.map(item => <option key={item.id} value={item.id}>{agentName(item)}</option>)}
            </select></label>
            <AgentModelFields profile={agent} model={model} effort={effort} codex={codex} place="card-run"
              disabled={busy} onModel={(model, effort) => { setModel(model); setEffort(effort); }} onEffort={setEffort} />
            {lost ? <AgentAvailability key={agentId} agent={agent} lookup={lookup} disabled={busy} /> : null}
          </div> : <p className="inline-note" role="status">{t('Richte zuerst unter „Agenten“ einen Agenten ein.')}</p>}
          {Object.keys(snapshot.cardAgents ?? {}).length ? <p className="queue-switch-hint">{t('Hat eine Karte einen eigenen Agenten, nimmt sie den.')}</p> : null}
          {readers.length || canAdd ? <label className="is-wide">{t('Unabhängige Prüfung')}<select value={reviewer} aria-describedby={reviewer ? reviewHint : undefined} onChange={event => setReviewer(event.target.value)}>
            <option value="">{t('Ohne')}</option>
            {readers.map(item => <option key={item.id} value={item.id}>{agentName(item)}</option>)}
            {canAdd ? <option value={NEW}>{t('Neuer Prüfer mit {0}', agentKindName(agent!.kind, language))}</option> : null}
          </select></label> : null}
          {reviewer ? <p id={reviewHint}>{noCommit ? t('Dafür braucht das Projekt zuerst einen gespeicherten Git-Stand.')
            : t('Ein zweiter Agent liest jede fertige Änderung und ändert selbst nichts. Gibt er sie nicht frei, bleibt die Karte bei dir liegen.')}</p> : null}
          <label>{t('Der Agent arbeitet in')}<select value={work} onChange={event => setWork(event.target.value)}>
            {later.map(column => <option key={column.id} value={column.id} disabled={column.id === done}>{column.name}</option>)}</select></label>
          <label>{t('Fertige Karten warten in')}<select value={done} onChange={event => setDone(event.target.value)}>
            {later.map(column => <option key={column.id} value={column.id} disabled={column.id === work}>{column.name}</option>)}</select></label>
        </> : null}
        <label>{t('Aufhören nach')}<select value={hours} onChange={event => setHours(Number(event.target.value))}>
          <option value={1}>{w('hour')}</option><option value={4}>{w('fourHours')}</option><option value={8}>{w('eightHours')}</option><option value={DAY}>{t('24 Stunden')}</option>
        </select></label>
      </div> : null}
      {!off && saved ? <p className="queue-switch-route"><strong>{saved.name}</strong>{saved.steps.map(step => columns.find(column => column.id === step.columnId)?.name).filter(Boolean).join(' → ')}
        {running && queue.runUntil ? <span>{t('Bis {0}', new Date(queue.runUntil).toLocaleString(languageLocale(language), { weekday: 'short', hour: '2-digit', minute: '2-digit' }))}</span> : null}</p> : null}
      {queue.pauseReason ? <p className="inline-note" role="status">{shownFailure(language, queue.pauseReason)}</p> : null}
      <QueueTakenCards snapshot={snapshot} language={language} mutate={mutate} beforeRetry={off && !routeId ? async () => !complete || Boolean(await saveRoute()) : undefined}
        onOpenCard={onOpenCard && (id => { onClose(); onOpenCard(id); })} />
      {next}
      {!snapshot.team && outlook ? <QueuedCardQuestions projectId={project.id} cards={outlook.next} counts={snapshot.cardQuestions} /> : null}
      <CriteriaProposals projectId={project.id} agents={snapshot.agents} askedAbove={snapshot.team ? undefined : outlook?.next.map(card => card.id)} onOpenCard={onOpenCard && (id => { onClose(); onOpenCard(id); })} onTaken={() => void mutate(async () => null)} />
      <footer>
        {onOpenRules ? <button type="button" className="text-button" onClick={() => { onClose(); onOpenRules(); }}>{t('Tests und weitere Regeln')}</button> : null}
        <span />
        {!off ? <button type="button" className="secondary-button" disabled={busy} title={t('Pausieren und Ausschalten beenden die laufenden Agenten.')}
          onClick={() => void change(() => window.studio.setProjectQueue({ projectId: project.id, state: 'off' }))}>{t('Ausschalten')}</button> : null}
        {running ? <button type="button" className="secondary-button" disabled={busy} title={t('Pausieren und Ausschalten beenden die laufenden Agenten.')}
          onClick={() => void change(() => window.studio.setProjectQueue({ projectId: project.id, state: 'paused' }))}><Pause size={15} aria-hidden="true" />{t('Pausieren')}</button>
          : <button type="submit" className="primary-button" disabled={!ready}>{t('Weiter zur Prüfung')}<ArrowRight size={15} aria-hidden="true" /></button>}
      </footer>
    </form>
    {start ? <QueueStartPreview projectId={project.id} {...start} language={language} mutate={mutate} onClose={() => setStart(undefined)} /> : null}
  </dialog>;
}
