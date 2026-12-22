import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ListTree, Square, X } from 'lucide-react';
import { planningBatches, planningCallCount, type PlanningScope, type ProjectPlanningRequest, type ProjectPlanningState } from '../../shared/project-planning';
import type { LanguagePreference } from '../language';
import { useUiLanguage } from '../ui-language';
import { boardLabels, boardCount } from '../board-language';
import { reviewCopy } from './board-review-language';
import { planningText } from './project-planning-language';
import { ProjectPlanningDraft } from './ProjectPlanningDraft';
import { PlanningInventoryList } from './ProjectPlanningList';
import './project-planning.css';

type Props = {
  scope: PlanningScope;
  language?: LanguagePreference;
  className?: string;
  boardMenu?: boolean;
  disabled?: boolean;
  onApplied?: () => unknown;
  limitation?: 'proposal' | 'readOnly' | 'noStart';
};
type WithoutScope<T> = T extends PlanningScope ? Omit<T, keyof PlanningScope> : never;
type Action = WithoutScope<ProjectPlanningRequest>;

export function planningLimitation(admin: boolean, rights: {
  canManageTask: boolean; canAcceptPlan: boolean; canProposePlan: boolean; canStartAgent: boolean;
}): Props['limitation'] {
  if (admin && rights.canManageTask && rights.canAcceptPlan) return rights.canStartAgent ? undefined : 'noStart';
  return rights.canProposePlan ? 'proposal' : 'readOnly';
}

const boardMenuLabel = {
  de: 'Board ordnen', en: 'Organize board', fr: 'Organiser le tableau', 'zh-CN': '整理看板', ru: 'Упорядочить доску',
};

export function ProjectPlanningButton({ scope, language, disabled, limitation, className = 'text-button', boardMenu, onApplied }: Props) {
  const uiLanguage = useUiLanguage();
  const [opened, setOpened] = useState('');
  const key = JSON.stringify([scope.projectId, scope.team?.workspaceId, scope.team?.expectedMemberId, scope.source, limitation]);
  if (typeof window === 'undefined' || typeof window.studio?.projectPlanning !== 'function') return null;
  const locale = language ?? uiLanguage;
  const title = planningText(locale, scope.source === 'ideas')('title');
  return <>
    <button className={className + ' pp-open'} type="button" disabled={disabled} aria-haspopup="dialog" title={boardMenu ? title : undefined}
      onClick={event => {
        const menu = event.currentTarget.closest('details.board-more-tools');
        if (menu instanceof HTMLDetailsElement) { menu.open = false; menu.querySelector('summary')?.focus(); }
        setOpened(key);
      }}><ListTree size={16} aria-hidden />{boardMenu ? boardMenuLabel[locale] : title}</button>
    {opened === key && createPortal(<PlanningDialog key={key} scope={scope} limitation={limitation} language={locale}
      close={() => setOpened('')} onApplied={onApplied} />, document.body)}
  </>;
}

function PlanningDialog({ scope, language, onApplied, limitation, close }: Props & { language: LanguagePreference; close: () => void }) {
  const ideas = scope.source === 'ideas';
  const b = boardLabels(language), t = planningText(language, ideas), r = reviewCopy(language);
  const dialog = useRef<HTMLDialogElement>(null);
  const generation = useRef(0);
  const lock = useRef<Action['action'] | null>(null);
  const [state, setState] = useState<ProjectPlanningState>();
  const [pending, setPending] = useState<Action['action']>();
  const [error, setError] = useState<'unavailable' | 'applyFailed' | 'refreshFailed'>();
  const [agentId, selectAgent] = useState('');
  const [goal, setGoal] = useState('');
  const [includeDescriptions, setDescriptions] = useState(true);
  const [dirty, setDirty] = useState(false);
  const [sources, setSources] = useState(new Set<string>());
  const busy = !!pending && pending !== 'status';
  const running = state?.status === 'running';
  const jobId = state?.jobId;
  const readOnly = state && !state.canPlan;
  const closeLabel = r('close');
  const agent = state?.agents.find(a => a.id === (state.jobAgentId ?? agentId));
  const finished = state && !['idle', 'ready', 'running'].includes(state.status);
  const currentScope = useRef(scope);
  const callback = useRef(onApplied);
  callback.current = onApplied;

  const request = useCallback(async (action: Action, revise?: ProjectPlanningState) => {
    // A slow status read must never prevent stopping, or replace a newer stop response.
    if (lock.current && !(lock.current === 'status' && action.action === 'stop')) return;
    const token = ++generation.current;
    lock.current = action.action;
    setPending(action.action);
    try {
      const result = await window.studio.projectPlanning({ ...currentScope.current, ...action });
      if (token !== generation.current) return;
      if ((result.status === 'ready' || result.status === 'idle') &&
          (currentScope.current.source === 'ideas') !== !!result.ideaColumns) throw Error();
      setError(undefined);
      setState(result);
      if (result.status === 'idle') {
        if (revise && action.action === 'discard' && revise.jobId === action.jobId && result.canPlan) {
          // A changed inventory requires a fresh selection. Never silently include
          // ideas added by another member or re-enable sending descriptions.
          setSources(new Set(result.digest === revise.digest ? revise.cards.map(card => card.id) : []));
          setGoal(revise.jobGoal ?? '');
          setDescriptions(!!revise.descriptions);
          selectAgent(result.agents.find(a => a.id === revise.jobAgentId)?.id ?? '');
          setDirty(false);
          return;
        }
        setSources(new Set());
        selectAgent(previous => result.agents.find(a => a.id === previous)?.id ??
          result.agents.find(a => a.id === result.preferredAgentId)?.id ?? (result.agents.length === 1 ? result.agents[0]!.id : ''));
      }
      if (action.action === 'discard' || result.status === 'applied') setDirty(false);
      if (action.action === 'apply' && result.status === 'applied') {
        try { await callback.current?.(); }
        catch { if (token === generation.current) setError('refreshFailed'); }
      }
    } catch {
      if (token === generation.current) setError(action.action === 'apply' ? 'applyFailed' : 'unavailable');
    } finally {
      if (token === generation.current) { lock.current = null; setPending(undefined); }
    }
  }, []);

  useLayoutEffect(() => {
    const node = dialog.current!;
    if (node.showModal) node.showModal();
    else node.open = true;
    return () => { if (node.open) node.close?.(); generation.current++; lock.current = null; };
  }, []);
  useEffect(() => { if (!limitation) void request({ action: 'read' }); }, [request, limitation]);
  useEffect(() => {
    if (!running || !jobId || pending || error) return;
    const timer = setTimeout(() => void request({ action: 'status', jobId }), 1500);
    return () => clearTimeout(timer);
  }, [running, jobId, pending, state, error, request]);

  const dismiss = () => {
    if (pending !== 'apply' && (!dirty || window.confirm(t('leave')))) close();
  };
  const reset = () => void request(jobId ? { action: 'discard', jobId } : { action: 'read' });
  const choosing = ideas && state?.status === 'idle';
  const total = choosing ? planningCallCount(sources.size) : state?.total ?? 0;
  const start = () => {
    if (agent && state && state.canPlan && state.status === 'idle' && state.cards.length && total > 0) {
      void request({ action: 'start', agentId: agent.id, goal: goal.trim(), digest: state.digest, confirmed: true, includeDescriptions,
        ...(ideas ? { ideaIds: [...sources] } : {}) });
    }
  };
  const message = state?.status === 'applied' ? t('applied') : state?.status === 'stopped' ? t('stopped') :
    state?.status === 'stale' || state?.error === 'changed' ? t('stale') : t(state?.error ?? 'unavailable');

  const applied = ideas ? state?.created ?? state?.applied : state?.applied;
  const batches = choosing ? planningBatches(sources.size) : state?.batches ?? 0;
  const synthesis = batches > 0 ? total - batches : 0;
  return <dialog ref={dialog} className="pp-dialog" aria-labelledby="pp-title"
    data-compact={!!(limitation || finished || (error && !state)) || undefined}
    onKeyDown={event => event.stopPropagation()}
    onCancel={event => { event.preventDefault(); dismiss(); }}>
    <header>
      <div>
        <h2 id="pp-title">{t('title')}</h2>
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
      </div>
      <button type="button" className="icon-button" disabled={pending === 'apply'} title={closeLabel} aria-label={closeLabel}
        onClick={dismiss}><X size={19} aria-hidden /></button>
    </header>
    {error && <div className="pp-message" role="alert">{t(error)}
      {error !== 'refreshFailed' && <button className="text-button" type="button" disabled={busy}
        onClick={() => void request({ action: 'read' })}>{b('reload')}</button>}
    </div>}
    {limitation && <>
      <div className="pp-center"><h3>{t('access')}</h3><p>{t(limitation)}</p></div>
      <footer><button type="button" className="primary-button" onClick={dismiss}>{closeLabel}</button></footer>
    </>}
    {!limitation && !state && !error && <p className="pp-center" role="status">{t('loading')}</p>}
    {state && state.status === 'ready' && jobId && <ProjectPlanningDraft key={jobId} language={language} state={state} busy={busy}
      onApply={(edits, reorder, columnId) => void request({ action: 'apply', jobId, digest: state.digest,
        edits, reorder, confirmed: true, ...(columnId ? { columnId } : {}) })}
      discard={reset} onEdit={() => setDirty(true)}
      revise={ideas && state.canPlan ? () => void request({ action: 'discard', jobId }, state) : undefined} />}
    {state && finished && <>
      <div className="pp-center" role="status">
        {state.status === 'applied' && <Check size={26} aria-hidden />}
        <h3>{message}</h3>
        {state.status === 'applied' && applied !== undefined && <p>{boardCount(language, 'cards', applied)}</p>}
        {state.status !== 'applied' && <span>{t('calls')} · {state.completed} / {state.total}</span>}
      </div>
      <footer>
        {state.status !== 'applied' && <button type="button" className="secondary-button" disabled={busy}
          onClick={reset}>{b('reload')}</button>}
        <button type="button" className="primary-button" disabled={busy} onClick={dismiss}>{r('close')}</button>
      </footer>
    </>}
    {state && (state.status === 'idle' || running) && <>
      <div className="pp-body">
        {state.cards.length ? <PlanningInventoryList key={jobId} cards={state.cards} language={language} ideas={ideas}
          selection={choosing ? { sources, change: setSources, disabled: busy } : undefined} /> :
          <p className="pp-center" role="status">{t('empty')}</p>}
        <aside className="pp-inspector">
          {running ? <>
            <h3 role="status">{t('running')}</h3>
            {agent && <p>{agent.name}{agent.model && ' · ' + agent.model}</p>}
            {state.jobGoal && <p>{state.jobGoal}</p>}
            <label className="pp-field">{t('calls')} · {state.completed} / {state.total}
              <progress max={state.total} value={state.completed} /></label>
            <div aria-live="polite" className="pp-counts">
              <span>{t('covered')} · {state.covered} / {state.cards.length}</span>
              {batches > 1 && <span>{t('batches')} · {Math.min(state.completed, batches)} / {batches}</span>}
              {synthesis > 0 && <span>{t('synthesis')} · {Math.max(0, state.completed - batches)} / {synthesis}</span>}
            </div>
            <p>{t('runningHint')}</p>
          </> : <>
            <label className="pp-field">{t('profile')}
              <select value={agentId} disabled={!state.agents.length || busy} onChange={event => selectAgent(event.target.value)}>
                <option value="">{t('select')}</option>
                {state.agents.map(a => <option value={a.id} key={a.id}>{a.name}{a.model && ' · ' + a.model}</option>)}
              </select>
            </label>
            {!state.agents.length && <p role="status">{t('noProfile')}</p>}
            <label className="pp-field">{t('goal')}
              <textarea rows={4} maxLength={1000} value={goal} placeholder={t('example')} disabled={busy}
                onChange={event => setGoal(event.target.value)} />
            </label>
            <div className="pp-advice">
              <label className="pp-choice"><input type="checkbox" checked={includeDescriptions} disabled={busy}
                onChange={event => setDescriptions(event.target.checked)} />{t('includeDescriptions')}</label>
              {includeDescriptions && <small>{t('descriptionLimit')}</small>}
            </div>
            <section className="pp-advice"><b>{t('data')}</b>
              {ideas && scope.team && <p>{t('sharedSource')}</p>}
              <p>{t('privacy')}</p><p>{t('cost')}</p></section>
            {state.cards.length > 0 && (state.ideaColumns?.length === 0 ?
              <p role="status">{t('noTarget')}</p> : readOnly && <p role="status">{t('unavailable')}</p>)}
          </>}
          <div className="pp-note"><b>{t('excluded')}</b>
            <small>{!ideas && <>{t('archived')} · {state.excluded.archived} / </>}{t('done')} · {state.excluded.completed} / {t('locked')} · {state.excluded.locked}</small>
          </div>
        </aside>
      </div>
      <footer>
        <div className="pp-budget" aria-live="polite">
          <b>{choosing && t('selected') + ' · ' + sources.size + ' / '}{t('max')} · {total}</b>
          {!running && batches > 1 && <small>{t('batches')} · {batches}{synthesis > 0 && ' / ' + t('synthesis') + ' · ' + synthesis}</small>}
        </div>
        {running && jobId ? <>
          <button className="secondary-button" type="button" disabled={busy}
            onClick={() => void request({ action: 'stop', jobId })}><Square size={15} aria-hidden />{b('stop')}</button>
          <button type="button" className="primary-button" onClick={dismiss}>{t('continue')}</button>
        </> :
          <button type="button" className="primary-button"
            disabled={busy || !!error || readOnly || !agent || !state.cards.length || total < 1 || state.ideaColumns?.length === 0} onClick={start}>
            {pending === 'start' ? t('running') : t('send')}
          </button>}
      </footer>
    </>}
  </dialog>;
}
