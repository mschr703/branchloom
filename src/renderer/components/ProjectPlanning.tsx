import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowUpRight, Check, ListTree, Square, X } from 'lucide-react';
import { planningCallLimit, planningExcerptLimit, planningPortions, type PlanningScope, type ProjectPlanningRequest, type ProjectPlanningState } from '../../shared/project-planning';
import type { LanguagePreference } from '../language';
import { useRequestedPlanning, useUnclaimedPlanning } from '../requested-planning';
import { UiLanguageContext, useUiLanguage } from '../ui-language';
import { claudeFailures } from '../../shared/claude-failures';
import { shownFailure } from '../phrase-book';
import { agentKindName, withProgram } from './AgentIdentity';
import { boardLabels, boardCount } from '../board-language';
import { reviewCopy } from './board-review-language';
import { planningText, planningTextNote } from './project-planning-language';
import { teamManagerText } from './team-manager-language';
import { levelName } from './AgentSetup';
import { ManagerGap } from './ManagerGap';
import { MemberAgentProfile } from './MemberAgentProfile';
import { ProjectPlanningDraft } from './ProjectPlanningDraft';
import { IdeaTransferUndo } from './IdeaTransferUndo';
import { ManualIdeaTransfer } from './ManualIdeaTransfer';
import { PlanningInventoryList } from './ProjectPlanningList';
import './project-planning.css';

type Props = {
  scope: PlanningScope;
  language?: LanguagePreference;
  className?: string;
  boardMenu?: boolean;
  /** Distinguish the board selection from the manager conversation in Ideas. */
  ideaPicker?: boolean;
  chatGoal?: string;
  /** The goal asks to order existing cards, not to plan a project from a message. */
  organize?: boolean;
  disabled?: boolean;
  /** Ideas that are already chosen when the dialog opens. A person can still change the choice. */
  chosen?: string[] | 'all';
  onApplied?: () => unknown;
  /** Offered after a transfer from the ideas, once the new cards are known. */
  onOpenCard?: (id: string) => unknown;
  limitation?: 'proposal' | 'readOnly' | 'noStart';
};
type WithoutScope<T> = T extends PlanningScope ? Omit<T, keyof PlanningScope> : never;
type Action = WithoutScope<Exclude<ProjectPlanningRequest, import('../../shared/idea-task-plan').TaskRequest>>;

export function planningLimitation(admin: boolean, rights: {
  canManageTask: boolean; canAcceptPlan: boolean; canProposePlan: boolean; canStartAgent: boolean;
}): Props['limitation'] {
  if (admin && rights.canManageTask && rights.canAcceptPlan) return rights.canStartAgent ? undefined : 'noStart';
  return rights.canProposePlan ? 'proposal' : 'readOnly';
}

const profileSources = { workflow: 'workflowManager', team: 'hostManager', device: 'deviceManager',
  ideas: 'ideaProfile', saved: 'savedProfile' } as const;

export function ProjectPlanningButton({ scope, language, disabled, limitation, className = 'text-button', boardMenu, ideaPicker, chatGoal, organize, chosen, onApplied, onOpenCard }: Props) {
  const uiLanguage = useUiLanguage();
  const [opened, setOpened] = useState<{ key: string; goal?: string }>();
  const key = JSON.stringify([scope.projectId, scope.team?.workspaceId, scope.team?.expectedMemberId, scope.source, limitation]);
  useRequestedPlanning(scope, !disabled && !limitation && !chatGoal, () => setOpened({ key }));
  if (typeof window === 'undefined' || typeof window.studio?.projectPlanning !== 'function') return null;
  const locale = language ?? uiLanguage;
  const text = planningText(locale, scope.source === 'ideas');
  const pickIdeas = ideaPicker && (!limitation || limitation === 'noStart');
  const title = text(organize ? 'organize' : chatGoal ? 'fromChat' : pickIdeas ? 'pickIdeas' : 'title');
  return <>
    <button className={className + ' pp-open'} type="button" disabled={disabled} aria-haspopup="dialog" title={boardMenu ? text('what') : undefined}
      onClick={event => {
        const menu = event.currentTarget.closest('details.board-more-tools');
        if (menu instanceof HTMLDetailsElement) { menu.open = false; menu.querySelector('summary')?.focus(); }
        setOpened({ key, goal: chatGoal });
      }}>{!chatGoal && <ListTree size={16} aria-hidden />}{title}</button>
    {opened?.key === key && opened.goal === chatGoal && createPortal(<PlanningDialog key={key} scope={scope} limitation={limitation} language={locale}
      chatGoal={chatGoal} chosen={chosen} close={() => setOpened(undefined)} onApplied={onApplied} onOpenCard={onOpenCard} />, document.body)}
  </>;
}

/** A finished proposal was opened from a notification while no view with its board or ideas was there. */
export function RequestedPlanning({ language, onApplied }: Pick<Props, 'onApplied'> & { language: LanguagePreference }) {
  const [scope, setScope] = useState<PlanningScope>();
  useUnclaimedPlanning(setScope);
  return scope ? createPortal(<PlanningDialog key={JSON.stringify(scope)} scope={scope} language={language} close={() => setScope(undefined)} onApplied={onApplied} />, document.body) : null;
}

function PlanningDialog({ scope, language, onApplied, onOpenCard, limitation: access, chatGoal, chosen, close }: Props & { language: LanguagePreference; close: () => void }) {
  const ideas = scope.source === 'ideas';
  const manualOnly = ideas && access === 'noStart';
  const limitation = manualOnly ? undefined : access;
  const b = boardLabels(language), t = planningText(language, ideas), r = reviewCopy(language);
  const dialog = useRef<HTMLDialogElement>(null);
  const generation = useRef(0);
  const lock = useRef<Action['action'] | null>(null);
  const [state, setState] = useState<ProjectPlanningState>();
  const [pending, setPending] = useState<Action['action']>();
  const [error, setError] = useState<'unavailable' | 'applyFailed' | 'refreshFailed'>();
  const [agentId, selectAgent] = useState('');
  const [choosingProfile, setChoosingProfile] = useState(false);
  const [remember, setRemember] = useState(false);
  const [goal, setGoal] = useState(chatGoal ?? '');
  const [earlierJob, setEarlierJob] = useState<string>();
  const tooLong = goal.length > 1000;
  const [includeDescriptions, setDescriptions] = useState(true);
  const [dirty, setDirty] = useState(false);
  const [sources, setSources] = useState(new Set<string>());
  const [manual, setManual] = useState(false);
  const [taken, setTaken] = useState(0);
  const transferButton = useRef<HTMLButtonElement>(null);
  const [receipt, setReceipt] = useState<{ count: number; column?: string; first?: string; recovered: boolean; heldFailed: boolean }>();
  const receiptButton = useRef<HTMLButtonElement>(null);
  /** Only the transfer from this dialog. Older ones have their place in the collection. */
  const [transferred, setTransferred] = useState(false);
  const [undoing, setUndoing] = useState(false);
  const preset = useRef(chosen);
  /** The answer to a transfer no longer names finished columns. */
  const columnNames = useRef(new Map<string, string>());
  for (const { id, name } of state?.boardColumns ?? []) columnNames.current.set(id, name);
  const [references, setReferences] = useState(0);
  const busy = undoing || !!pending && pending !== 'status';
  const saving = undoing || pending === 'apply' || pending === 'transfer';
  const running = state?.status === 'running';
  const jobId = state?.jobId;
  const readOnly = state && !state.canPlan;
  const closeLabel = r('close');
  const agent = state?.agents.find(a => a.id === (state.jobAgentId ?? agentId));
  const profile = state?.profile?.agentId === agent?.id ? state?.profile : undefined;
  const allowRemember = !profile && (!state?.profile || ['saved', 'ideas'].includes(state.profile.origin));
  const manager = teamManagerText[language];
  const effort = profile ? profile.effort : 'low';
  const model = profile ? profile.model : agent?.model;
  const details = <small>{agent ? agentKindName(agent.kind, language) + ' · ' : ''}{model ?? manager.default} · {manager.managerEffort} {effort ? levelName(effort, language) : manager.default}</small>;
  const finished = state && !['idle', 'ready', 'running'].includes(state.status);
  const currentScope = useRef(scope);
  const callback = useRef(onApplied);
  callback.current = onApplied;

  const request = useCallback(async (action: Action, revise?: ProjectPlanningState, preserveDigest?: string, recheck?: Set<string>) => {
    // A slow status read must never prevent stopping, or replace a newer stop response.
    if (lock.current && !(lock.current === 'status' && action.action === 'stop')) return;
    const token = ++generation.current;
    lock.current = action.action;
    setPending(action.action);
    if (action.action !== 'read' && action.action !== 'status') setReceipt(undefined);
    try {
      const reply = await window.studio.projectPlanning(action.action === 'transfer'
        ? { ...currentScope.current, ...action, source: 'ideas' } : { ...currentScope.current, ...action });
      if (token !== generation.current) return;
      // New cards leave the ideas open for the next choice. The board plan still ends with its own result.
      const created = currentScope.current.source === 'ideas' && reply.status === 'applied';
      const result: ProjectPlanningState = created ? { ...reply, status: 'idle', interrupted: undefined } : reply;
      if ((result.status === 'ready' || result.status === 'idle') &&
          (currentScope.current.source === 'ideas') !== !!result.ideaColumns) throw Error();
      setError(undefined);
      if (created) {
        setTransferred(true);
        const columnId = 'columnId' in action ? action.columnId : undefined;
        const first = action.action === 'apply' ? action.edits.findIndex(edit => !edit.reference) :
          action.action === 'transfer' ? action.ideaIds.findIndex(id => !action.references?.includes(id)) : -1;
        const common = reply.ideaColumns?.find(column => column.id === columnId)?.name;
        const places = new Map<string, number>();
        if (action.action === 'apply') for (const edit of action.edits) {
          const name = edit.columnId ? columnNames.current.get(edit.columnId) : common;
          if (name) places.set(name, (places.get(name) ?? 0) + 1);
        }
        setReceipt({ count: reply.created ?? reply.applied ?? 0,
          column: action.action === 'apply' && action.edits.some(edit => edit.columnId) ? [...places].map(entry => entry.join(' ')).join(' · ') : common,
          first: reply.cardIds?.[first], recovered: reply.interrupted === 'saved', heldFailed: !!reply.heldUnavailable });
      }
      setReferences(action.action === 'apply' ? action.edits.filter(edit => edit.reference).length : 0);
      setState(result);
      if (action.action === 'read' && chatGoal && result.jobGoal !== chatGoal) setEarlierJob(result.jobId);
      if (result.status === 'idle') {
        setManual(false);
        setChoosingProfile(false);
        setRemember(false);
        if (revise && action.action === 'discard' && revise.jobId === action.jobId && result.canPlan) {
          // A changed inventory requires a fresh selection. Never silently include
          // ideas added by another member or re-enable sending descriptions.
          setSources(new Set(result.digest === revise.digest ? revise.cards.map(card => card.id) : []));
          setGoal(revise.jobGoal ?? '');
          setDescriptions(!!revise.descriptions);
          // A new binding must be visible before a revised plan can use it.
          selectAgent(result.profile?.key !== revise.profile?.key ? result.profile?.agentId ?? '' :
            result.agents.find(a => a.id === revise.jobAgentId)?.id ?? '');
          setDirty(false);
          return;
        }
        if (result.digest !== preserveDigest) {
          // After a rejected or interrupted transfer, keep only chosen ideas that are still open. Never add new ones.
          const open = new Set(result.cards.map(card => card.id));
          const kept = [...recheck ?? (preset.current === 'all' ? open : preset.current) ?? []].filter(id => open.has(id));
          preset.current = undefined;
          setSources(new Set(kept));
          setTaken(recheck ? recheck.size - kept.length : 0);
        }
        selectAgent(result.agents.find(a => a.id === result.preferredAgentId)?.id ?? '');
      }
      if (action.action === 'discard' || reply.status === 'applied') setDirty(false);
      if (reply.status === 'applied') {
        try { await callback.current?.(); }
        catch { if (token === generation.current) setError('refreshFailed'); }
      }
    } catch {
      if (token === generation.current) {
        if (action.action === 'transfer') setManual(false);
        setError(action.action === 'apply' || action.action === 'transfer' ? 'applyFailed' : 'unavailable');
      }
    } finally {
      if (token === generation.current) { lock.current = null; setPending(undefined); }
    }
  }, [chatGoal]);

  useLayoutEffect(() => {
    const node = dialog.current!;
    const previous = document.activeElement;
    if (node.showModal) node.showModal();
    else { node.open = true; node.querySelector('button')?.focus(); }
    return () => {
      if (node.open) node.close?.();
      generation.current++;
      lock.current = null;
      if (previous instanceof HTMLElement && previous.isConnected &&
          (document.activeElement === document.body || node.contains(document.activeElement))) previous.focus({ preventScroll: true });
    };
  }, []);
  useEffect(() => { if (!limitation) void request({ action: 'read' }); }, [request, limitation]);
  useEffect(() => {
    if (!running || !jobId || pending || error) return;
    const timer = setTimeout(() => void request({ action: 'status', jobId }), 1500);
    return () => clearTimeout(timer);
  }, [running, jobId, pending, state, error, request]);

  // The confirmed button is gone. Continue at the result instead of losing the keyboard position.
  useEffect(() => { if (receipt && !pending) receiptButton.current?.focus(); }, [receipt, pending]);

  const dismiss = () => {
    if (!saving && (!dirty || window.confirm(t('leave')))) close();
  };
  const leaveManual = () => {
    if (saving) return;
    setManual(false);
    requestAnimationFrame(() => transferButton.current?.focus());
  };
  const uncertain = state?.interrupted === 'unknown';
  const reload = () => void request({ action: 'read' }, undefined, state?.digest,
    ideas && state?.status === 'idle' ? sources : undefined);
  const choose = (next: Set<string>) => { setTaken(0); setSources(next); };
  const notice = state?.interrupted === 'unsaved' ? t('transferUnsaved') : state?.interrupted === 'changed' ? t('transferChanged') : '';
  const reset = () => void request(jobId ? { action: 'discard', jobId } : { action: 'read' });
  const choosing = ideas && state?.status === 'idle';
  const onlyTransfer = choosing && (manualOnly || !state.canPlan);
  /** The person decides about the selection and the texts before the start, so the number of calls follows both. */
  const counted = useMemo(() => state?.status !== 'idle' || !choosing && includeDescriptions ? undefined :
    planningPortions(state.cards.filter(card => !choosing || sources.has(card.id)).map(({ title, size }) => ({ title, size: includeDescriptions ? size : 0 }))).length,
    [state, choosing, sources, includeDescriptions]);
  const batches = counted ?? state?.batches ?? 0;
  const total = counted === undefined ? state?.total ?? 0 : planningCallLimit(counted);
  const start = () => {
    if (!manual && !manualOnly && agent && state && state.canPlan && state.status === 'idle' && state.cards.length && total > 0 && !tooLong) {
      void request({ action: 'start', agentId: agent.id, goal: goal.trim(), digest: state.digest, confirmed: true, includeDescriptions,
        ...(profile ? { profileKey: profile.key } : allowRemember && remember ? { rememberProfile: true as const } : {}),
        ...(ideas ? { ideaIds: [...sources] } : {}) });
    }
  };
  const message = state?.status === 'applied' ? t('applied') : state?.status === 'stopped' ? t('stopped') :
    state?.status === 'stale' || state?.error === 'changed' ? t('stale') : state?.cause ? shownFailure(language, claudeFailures[state.cause]) : t(state?.error ?? 'unavailable');

  // The maximum includes one repeated call.
  const synthesis = Math.max(0, total - batches - 1);
  const earlier = !!jobId && jobId === earlierJob && (running || state?.status === 'ready');
  return <dialog ref={dialog} className="pp-dialog" aria-labelledby="pp-title"
    data-compact={!!(limitation || finished || (error && !state) || (earlier && !running)) || undefined}
    onKeyDown={event => event.stopPropagation()}
    onCancel={event => {
      if (event.target !== event.currentTarget) return;
      event.preventDefault(); event.stopPropagation();
      if (manual && choosing) leaveManual();
      else dismiss();
    }}>
    <header>
      <div>
        <h2 id="pp-title">{t(choosing ? 'backlog' : 'title')}</h2>
        <div className="pp-caption">
          <span>{scope.team ? t('team') : t('local')}</span>
          {state && <>
            <span>{t('inventory')} · {state.cards.length}</span>
            {state.descriptions && <>
              <span>{t('descriptions')} · {state.descriptions.used}</span>
              {!!state.descriptions.shortened && <span>{t('shortened')} · {state.descriptions.shortened}</span>}
              {!!state.descriptions.hidden && <span>{t('hidden')} · {state.descriptions.hidden}</span>}
            </>}
            {state.status === 'ready' && <>
              <span>{t('calls')} · {state.completed}</span>
              {!!state.unclassified.length && <span>{t('fallback')} · {state.unclassified.length}</span>}
            </>}
          </>}
        </div>
        {!ideas && !running && state?.status !== 'ready' && <p className="pp-what">{t('what')}</p>}
      </div>
      <button type="button" className="icon-button" disabled={saving} title={closeLabel} aria-label={closeLabel}
        onClick={dismiss}><X size={19} aria-hidden /></button>
    </header>
    {error && <div className="pp-message" role="alert">{t(error)}
      {error !== 'refreshFailed' && <button className="text-button" type="button" disabled={busy}
        onClick={reload}>{b('reload')}</button>}
    </div>}
    {receipt && <div className="pp-message pp-receipt">
      <span role="status"><Check size={16} aria-hidden /><span>{t('applied')} · {receipt.count}{receipt.column && <> · <bdi>{receipt.column}</bdi></>}</span></span>
      {receipt.first && onOpenCard && <button className="text-button" type="button" ref={receiptButton} disabled={busy}
        onClick={() => { close(); onOpenCard(receipt.first!); }}>{t('openFirst')}<ArrowUpRight size={14} aria-hidden /></button>}
      {receipt.recovered && <p>{t('transferSaved')}</p>}
      {receipt.heldFailed && <p role="alert">{t('heldFailed')}</p>}
    </div>}
    {transferred && choosing && !manual && onOpenCard && <div className="pp-message pp-undo">
      <IdeaTransferUndo projectId={scope.projectId} team={scope.team} language={language} ideas={state.digest} disabled={busy} onBusy={setUndoing}
        onUndone={async () => {
          setReceipt(undefined);
          await request({ action: 'read' }, undefined, undefined, sources);
          try { await callback.current?.(); } catch { setError('refreshFailed'); }
        }} onOpenCard={id => { close(); onOpenCard(id); }} />
    </div>}
    {!error && uncertain && <div className="pp-message" role="alert">{t('transferUnknown')}
      <button className="text-button" type="button" disabled={busy} onClick={reload}>{t('checkResult')}</button>
    </div>}
    {!error && notice && <p className="pp-message" role="status">{notice}</p>}
    {!error && choosing && taken > 0 && <p className="pp-message" role="status">{t('taken')} · {taken}. {t('takenHint')}</p>}
    {limitation && <>
      <div className="pp-center"><h3>{t('access')}</h3><p>{t(limitation)}</p></div>
      <footer><button type="button" className="primary-button" onClick={dismiss}>{closeLabel}</button></footer>
    </>}
    {!limitation && !state && !error && <p className="pp-center" role="status">{t('loading')}</p>}
    {earlier && <p className="pp-message" role="status">{t('previousPlan')}</p>}
    {earlier && !running && <footer>
      <button type="button" className="text-button" disabled={busy}
        onClick={() => { if (window.confirm(t('discardConfirm'))) reset(); }}>{t('discard')}</button>
      <button type="button" className="primary-button" disabled={busy} onClick={() => setEarlierJob(undefined)}>{t('viewPlan')}</button>
    </footer>}
    {!earlier && state && state.status === 'ready' && jobId && <ProjectPlanningDraft key={jobId} language={language} state={state} busy={busy || uncertain}
      onApply={(edits, reorder, columnId, choices, place) => void request({ action: 'apply', jobId, digest: state.digest,
        edits, reorder, confirmed: true, ...(columnId ? { columnId } : {}), ...(choices && {choices}), ...(place && {place}) })}
      discard={reset} onEdit={() => setDirty(true)}
      revise={ideas && state.canPlan ? () => void request({ action: 'discard', jobId }, state) : undefined} />}
    {state && finished && <>
      <div className="pp-center" role="status">
        {state.status === 'applied' && <Check size={26} aria-hidden />}
        <h3>{message}</h3>
        {state.status === 'applied' && state.applied !== undefined && <p>{boardCount(language, 'cards', state.applied)}{references > 0 && ' · ' + t('reference') + ' · ' + references}</p>}
        {state.status === 'applied' && references > 0 && <p>{t('referenceUndo')}</p>}
        {state.status !== 'applied' && <span>{t('calls')} · {state.completed} / {state.total}</span>}
      </div>
      <footer>
        {state.status !== 'applied' && <button type="button" className="secondary-button" disabled={busy}
          onClick={reset}>{b('reload')}</button>}
        <button type="button" className="primary-button" disabled={busy} onClick={dismiss}>{r('close')}</button>
      </footer>
    </>}
    {state && (state.status === 'idle' || running) && <>
      {manual && choosing && <ManualIdeaTransfer state={state} language={language} sources={sources} busy={busy}
        onOrder={setSources} onBack={leaveManual} onConfirm={(columnId, reviewed, references, place) => void request({ action: 'transfer',
          digest: state.digest, columnId, ideaIds: [...sources], confirmed: true, ...(reviewed.length && {reviewed}), ...(references.length && {references}), ...(place && {place}) }, undefined, state.digest)} />}
      <div className="pp-body" hidden={manual}>
        {state.cards.length ? <PlanningInventoryList key={jobId} cards={state.cards} language={language} ideas={ideas} held={state.held}
          selection={choosing ? { sources, change: choose, disabled: busy } : undefined} /> :
          <p className="pp-center" role="status">{t('empty')}</p>}
        <aside className="pp-inspector">
          {running ? <>
            <h3 role="status">{t('running')}</h3>
            {agent && <p>{agent.name}{details}</p>}
            {state.jobGoal && <p>{state.jobGoal}</p>}
            <label className="pp-field">{t('calls')} · {state.completed} / {state.total}
              <progress max={state.total} value={state.completed} /></label>
            <div aria-live="polite" className="pp-counts">
              <span>{t('covered')} · {state.covered} / {state.cards.length}</span>
              {batches > 1 && <span>{t('batches')} · {Math.min(state.sorted ?? 0, batches)} / {batches}</span>}
              {synthesis > 0 && <span>{t('synthesis')} · {Math.min(synthesis, Math.max(0, state.completed - batches))} / {synthesis}</span>}
            </div>
            <p>{t('runningHint')}</p>
          </> : onlyTransfer ? <>
            <p role="status">{t(!state.ideaColumns?.length ? 'noTarget' : state.canApply ? 'manualOnly' : 'unavailable')}</p>
          </> : <>
            {state.profileUnavailable && (state.profileGap ? <div>
              <small>{t(profileSources[state.profileGap.origin])}</small>
              <UiLanguageContext.Provider value={language}>
                <ManagerGap agentId={state.profileGap.agentId} level={state.profileGap.level} usable={state.agents.map(a => a.id)}
                  replaced={!!profile} disabled={busy} onChanged={() => void request({ action: 'read' }, undefined, state.digest)}>
                  <p role="status">{t('profileUnavailable')}</p>
                </ManagerGap>
              </UiLanguageContext.Provider>
            </div> : <p role="status">{t('profileUnavailable')}</p>)}
            {profile && agent && !choosingProfile ? <div>
              <small>{t(profileSources[profile.origin])}</small>
              <b>{agent.name}</b>
              {details}
              {state.agents.length > 1 && <button className="text-button" type="button" disabled={busy}
                onClick={() => setChoosingProfile(true)}>{manager.changeProfile}</button>}
            </div> : <>
              <label className="pp-field">{t('profile')}
                <select value={agentId} disabled={!state.agents.length || busy} onChange={event => {
                  selectAgent(event.target.value); setRemember(false);
                }}>
                  <option value="">{t('select')}</option>
                  {state.agents.map(a => <option value={a.id} key={a.id}>{withProgram(a.name, a.kind, language)}</option>)}
                </select>
                {agent && details}
              </label>
              {agent && allowRemember && <label className="pp-choice">
                <input type="checkbox" checked={remember} disabled={busy} onChange={event => setRemember(event.target.checked)} />
                {t('rememberProfile')}
              </label>}
            </>}
            {!state.agents.length && (state.canPlan && typeof window.studio.saveAgent === 'function' ? <div>
              <p role="status">{t('setupProfile')}</p>
              <MemberAgentProfile forManager disabled={busy}
                onSaved={() => void request({ action: 'read' }, undefined, state.digest)} />
            </div> : <p role="status">{t('noProfile')}</p>)}
            <label className="pp-field">{t('goal')}
              <textarea rows={4} maxLength={1000} value={goal} placeholder={t('example')} disabled={busy} aria-invalid={tooLong || undefined}
                onChange={event => setGoal(event.target.value)} />
            </label>
            {tooLong && <p role="alert">{t('shortenGoal')}</p>}
            <div className="pp-advice">
              <label className="pp-choice"><input type="checkbox" checked={includeDescriptions} disabled={busy}
                onChange={event => setDescriptions(event.target.checked)} />{t('includeDescriptions')}</label>
              {includeDescriptions && <small>{planningTextNote(language, state.textLimit ?? planningExcerptLimit)}</small>}
            </div>
            <details className="pp-advice"><summary>{t('data')}</summary>
              {ideas && scope.team && <p>{t('sharedSource')}</p>}
              <p>{t('privacy')}</p><p>{t('cost')}</p></details>
            {state.cards.length > 0 && (state.ideaColumns?.length === 0 ?
              <p role="status">{t('noTarget')}</p> : readOnly && <p role="status">{t('unavailable')}</p>)}
          </>}
          <div className="pp-note"><b>{t('excluded')}</b>
            <small>{!ideas && <>{t('archived')} · {state.excluded.archived} / </>}{t('done')} · {state.excluded.completed} / {t('locked')} · {state.excluded.locked}{state.excluded.references ? <> / {t('reference')} · {state.excluded.references}</> : null}</small>
          </div>
        </aside>
      </div>
      {!manual && <footer>
        <div className="pp-budget" aria-live="polite">
          <b>{choosing && t('selected') + ' · ' + sources.size}{!onlyTransfer && <>{choosing && ' / '}{t('max')} · {total}</>}</b>
          {!onlyTransfer && !running && total > 0 && <small>{batches > 1 && t('batches') + ' · ' + batches + ' / '}{synthesis > 0 && t('synthesis') + ' · ' + synthesis + ' / '}{t('repeat')} · 1</small>}
        </div>
        {choosing && sources.size > 0 && state.canApply && <button className="secondary-button pp-transfer-open" ref={transferButton} type="button"
          disabled={busy || uncertain || !!error || !state.ideaColumns?.length} onClick={() => setManual(true)}>
          {t('toBoard')} ({sources.size})
        </button>}
        {running && jobId ? <>
          <button className="secondary-button" type="button" disabled={busy}
            onClick={() => void request({ action: 'stop', jobId })}><Square size={15} aria-hidden />{b('stop')}</button>
          <button type="button" className="primary-button" onClick={dismiss}>{t('continue')}</button>
        </> : !onlyTransfer && (!choosing || sources.size > 0) &&
          <button type="button" className="primary-button"
            disabled={busy || uncertain || !!error || tooLong || readOnly || !agent || !state.cards.length || total < 1 || state.ideaColumns?.length === 0} onClick={start}>
            {pending === 'start' ? t('running') : t('send')}
          </button>}
      </footer>}
    </>}
  </dialog>;
}
