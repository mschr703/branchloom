import { useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import type { ProjectSnapshot } from '../../shared/types';
import type { LanguagePreference } from '../language';
import { useModalDialog } from '../use-modal-dialog';
import { failureMessage } from '../failure-message';
import { AgentAvailability, type useAgentAvailability } from './AgentAvailability';
import { ProjectGitSetup } from './ProjectGitSetup';
import { workflowLabels } from './workflow-language';
import { hasPersonalNote } from './idea-task-language';
import { inOneLine, workflowPrerequisites } from './workflow-prerequisites';
import './workflow-draft-dialog.css';

interface Props {
  snapshot: ProjectSnapshot;
  language: LanguagePreference;
  editing: boolean;
  planCardIds?: readonly string[];
  name: string;
  onName: (name: string) => void;
  cardIds: string[];
  onCards: (ids: string[]) => void;
  onPrepare: (columnId: string, agentId: string, together: boolean) => void;
  steps: number;
  needsProof: boolean;
  reviewProblem?: string;
  programs: ReturnType<typeof useAgentAvailability>;
  unavailable?: string;
  withCopies: boolean;
  onSave: () => Promise<boolean>;
  onClose: () => void;
  children: ReactNode;
}

const setupHelp = { empty: 'selectCards', single: 'singleSetupHelp', line: 'lineSetupHelp', parallel: 'parallelSetupHelp' } as const;

/** Offer this only for an untouched local plan. Preparing the step updates the
 * same form as ticking the individual boxes. It neither saves nor starts it. */
function QuickSetup({ snapshot, language, column, mode, onPrepare, programs: lookup }: Pick<Props, 'snapshot' | 'language' | 'onPrepare' | 'programs'> & {
  column: ProjectSnapshot['columns'][number];
  mode: keyof typeof setupHelp;
}) {
  const [profile, setProfile] = useState('');
  const agents = snapshot.agents.filter(agent => agent.enabled);
  const selected = agents.find(agent => agent.id === profile);
  const ready = mode !== 'empty' && !!selected && !lookup.blocked(selected);
  const t = workflowLabels(language);
  const hint = useId();
  return <div className="wf-parallel-setup">
    <p id={hint}>{t(setupHelp[mode])}</p>
    <div className="wf-parallel-fields">
      <label>{t('agentFor', column.name)}
        <select value={selected?.id ?? ''} aria-describedby={hint} onChange={event => setProfile(event.target.value)}>
          <option value="">{t('chooseProfile')}</option>
          {agents.map(agent => <option key={agent.id} value={agent.id}>{lookup.label(agent)}</option>)}
        </select>
      </label>
      <button className={ready ? 'primary-button' : 'secondary-button'} type="button" disabled={!ready}
        onClick={() => { if (ready) onPrepare(column.id, selected.id, mode === 'parallel'); }}>
        {t(mode === 'parallel' ? 'prepareParallel' : 'prepareStep')}
      </button>
    </div>
    <AgentAvailability agent={selected} lookup={lookup} />
  </div>;
}

/** All entries edit an unsent draft. Starting it remains a separate action on the saved workflow. */
export function WorkflowDraftDialog({ snapshot, language, editing, planCardIds, name, onName, cardIds,
  onCards, steps, needsProof, reviewProblem, withCopies, onPrepare, programs, unavailable, onSave, onClose, children }: Props) {
  const t = workflowLabels(language);
  const title = useId(), help = useId();
  const dialog = useModalDialog();
  const inFlight = useRef(false);
  const [saving, setSaving] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [failure, setFailure] = useState('');
  const feedback = useRef<HTMLElement>(null);
  const busy = saving || preparing;
  const cards = snapshot.cards.filter(card => !card.archivedAt || editing && cardIds.includes(card.id));
  const cardSet = new Set(cards.map(card => card.id));
  const implementations = snapshot.columns.filter(column => column.projectId === snapshot.project.id && column.name.trim().toLowerCase() === 'executing');
  const planOnly = !!planCardIds?.length && cardIds.every(id => planCardIds.includes(id));
  const fromPlan = planOnly && cardIds.length > 0;
  const canTogglePlan = planOnly && !editing && !snapshot.team && planCardIds.length > 1 && planCardIds.every(id => cardSet.has(id));
  const own = useMemo(() => new Set(snapshot.team ? [] : snapshot.cards
    .filter(card => !card.archivedAt && card.projectId === snapshot.project.id && hasPersonalNote(card.description))
    .map(card => card.id)), [snapshot]);
  const ownCount = cardIds.filter(id => own.has(id)).length;
  const [excluded, setExcluded] = useState<{ before: string[]; ids: string[] }>();
  const kept = excluded && excluded.ids.length === cardIds.length && excluded.ids.every((id, i) => cardIds[i] === id)
    && excluded.before.every(id => cardIds.includes(id) || own.has(id)) ? excluded : undefined;
  const [expansion, setExpansion] = useState<{ before: string[]; ids: string[]; fromPlan: boolean }>();
  const expanded = expansion && expansion.ids.length === cardIds.length && expansion.ids.every((id, i) => cardIds[i] === id)
    ? expansion : undefined;
  const suggested = (planOnly || expanded?.fromPlan) && !editing && !snapshot.team && implementations.length === 1
    ? implementations[0] : undefined;
  const [untouched, setUntouched] = useState(true);
  const focusAgent = useRef(false);
  const missing = cardIds.filter(id => !cardSet.has(id));
  const earlier = useMemo(() => missing.length ? [] : workflowPrerequisites(snapshot, cardIds),
    [snapshot, cardIds, missing.length]);
  const additional = earlier.filter(item => item.action === 'select');
  const line = useMemo(() => !snapshot.team && inOneLine(snapshot.cardWaits, cardIds), [snapshot.team, snapshot.cardWaits, cardIds]);
  function select(ids: string[]) {
    setExpansion(undefined);
    setExcluded(undefined);
    onCards(ids);
  }
  function toggleOwn() {
    if (busy) return;
    if (kept) { setExcluded(undefined); onCards(kept.before); return; }
    const ids = cardIds.filter(id => !own.has(id));
    if (!ids.length || ids.length === cardIds.length) return;
    setExcluded({ before: cardIds, ids });
    onCards(ids);
  }
  function toggleEarlier() {
    if (busy) return;
    if (expanded) { select(expanded.before); return; }
    if (!additional.length) return;
    const ids = [...additional.map(item => item.id), ...cardIds];
    setExcluded(undefined);
    setExpansion({ before: cardIds, ids, fromPlan });
    onCards(ids);
  }
  const mode = !cardIds.length ? 'empty' : cardIds.length === 1 ? 'single' : line ? 'line' : 'parallel';
  const limits = mode === 'parallel' && !snapshot.team ? snapshot.workflowLimits : undefined;
  const quick = untouched && !steps && !missing.length && suggested && !suggested.autoStart &&
    !suggested.agentId && !suggested.model && !suggested.effort && snapshot.agents.some(agent => agent.enabled);
  const ready = !!name.trim() && cardIds.length > 0 && !missing.length && steps > 0 && !needsProof && !reviewProblem;
  useLayoutEffect(() => {
    dialog.current?.querySelector('input')?.focus({ preventScroll: true });
  }, [dialog]);

  useLayoutEffect(() => {
    if (!steps) return;
    setUntouched(false);
    if (!focusAgent.current) return;
    focusAgent.current = false;
    const row = dialog.current?.querySelector('.workflow-step-row[data-selected]');
    row?.querySelector('select')?.focus({ preventScroll: true });
    row?.scrollIntoView?.({ block: 'nearest' });
  }, [steps, dialog]);

  useLayoutEffect(() => {
    if (failure && !busy) feedback.current?.focus({ preventScroll: true });
  }, [failure, busy]);

  const close = () => { if (!busy && !inFlight.current) onClose(); };
  async function save() {
    if (busy || !ready || inFlight.current) return;
    inFlight.current = true;
    setSaving(true); setFailure('');
    try {
      if (!await onSave()) setFailure(t('saveDraftFailed'));
    } catch (reason) { setFailure(failureMessage(reason, language) || t('saveDraftFailed')); }
    finally { inFlight.current = false; setSaving(false); }
  }

  return <dialog ref={dialog} className="workflow-draft-modal" aria-labelledby={title}
    onKeyDown={event => event.stopPropagation()} onCancel={event => { event.preventDefault(); close(); }}
    onMouseDown={event => { if (event.target === event.currentTarget) close(); }}>
    <form className="dialog wide" aria-busy={busy} onChangeCapture={() => { if (failure) setFailure(''); }}
      onSubmit={event => { event.preventDefault(); void save(); }}>
      <div className="dialog-heading">
        <h2 id={title}>{editing ? t('editWorkflow') : t('createTitle')}</h2>
        <button className="icon-button" type="button" disabled={busy} onClick={close} aria-label={t('close')}><X size={18} aria-hidden /></button>
      </div>
      <div className="wf-draft-scroll">
      <fieldset className="wf-draft-body" disabled={busy}>
        <label>{t('name')}<input required maxLength={100} value={name} onChange={event => onName(event.target.value)} placeholder={t('nameHint')} /></label>
        <section className="form-section">
          <div className="wf-card-selection">
            <h3>{t('cards')} · {cardIds.length}</h3>
            {canTogglePlan && <button type="button" className="text-button" onClick={() => select(cardIds.length ? [] : [...planCardIds])}>
              {t(cardIds.length ? 'deselectAll' : 'selectPlanCards')}
            </button>}
          </div>
          {limits && <p>{t('projectLimit', limits.project)} {limits.device !== null && t('deviceLimit', limits.device)} {t('limitHelp')}</p>}
          {fromPlan && planCardIds?.length === cardIds.length && !missing.length && !earlier.length && !ownCount && <p>{t('cardPlan')}</p>}
          {!missing.length && (earlier.length > 0 || expanded) && <div className="wf-prerequisites">
            <div role="status">
              {expanded && <strong>{t('includedEarlier', expanded.ids.length - expanded.before.length)}</strong>}
              {earlier.length > 0 && <>
                <p>{t('needsEarlier')}</p>
                <ul>{earlier.map(item => <li key={item.id}>
                  <bdi>{item.title}</bdi>
                  {item.action !== 'select' && <span> · {t(item.action === 'confirm' ? 'earlierConfirm' : 'earlierCheck')}</span>}
                </li>)}</ul>
              </>}
            </div>
            {(expanded || additional.length > 0) && <button type="button" className="secondary-button" onClick={toggleEarlier}>
              {expanded ? t('undoEarlier') : t('selectEarlier', additional.length)}
            </button>}
          </div>}
          {missing.length > 0 && <p role="alert" className="inline-error">{t('checkCards')}
            <button type="button" className="text-button" onClick={() => select(cardIds.filter(id => !missing.includes(id)))}>{t('removeMissing')}</button>
          </p>}
          <div className="option-grid" data-long={cards.length > 6 || undefined}>{cards.length ? cards.map(card => <label className="check-option" key={card.id}>
            <input type="checkbox" checked={cardIds.includes(card.id)} onChange={() => select(cardIds.includes(card.id) ? cardIds.filter(id => id !== card.id) : [...cardIds, card.id])} />
            <span><bdi>{card.title}</bdi>{own.has(card.id) && <small className="wf-own-task">{t('ownTask')}</small>}</span>
          </label>) : <span className="field-help">{t('firstCard')}</span>}</div>
          {!missing.length && (!!ownCount || kept) && <div className="wf-own-cards">
            <p role="status">{t(kept ? 'ownTasksKept' : 'ownTasksSelected')}</p>
            {(kept || ownCount < cardIds.length) && <button className="secondary-button" type="button" onClick={toggleOwn}>
              {kept ? t('ownTasksUndo') : t('ownTasksExclude', ownCount)}
            </button>}
          </div>}
        </section>
        <section className="form-section">
          <h3>{t('steps')} · {steps}</h3>
          {quick && suggested ? <>
            <QuickSetup key={suggested.id} snapshot={snapshot} column={suggested} mode={mode} language={language} programs={programs}
              onPrepare={(id, profile, together) => { focusAgent.current = true; onPrepare(id, profile, together); }} />
            <p>{t('chooseOwnSteps')}</p>
          </> : <p>{suggested && !steps ? t('implementationStep', suggested.name) : t('stepHelp')} {editing ? t('append') : t('initialOrder')}</p>}
          {children}
          {withCopies && <>
            {mode === 'parallel' && <p>{t('parallelHelp')}</p>}
            {!snapshot.team && typeof window.studio.projectGitSetup === 'function' &&
              <ProjectGitSetup currentOnly key={snapshot.project.id} projectId={snapshot.project.id} language={language} onSaving={setPreparing} disabled={saving} />}
          </>}
        </section>
      </fieldset>
      </div>
      <div className="dialog-actions">
        <small id={help} ref={feedback} tabIndex={-1} role={failure ? 'alert' : 'status'}>
          {failure || reviewProblem || (!name.trim() ? t('chooseName') : !cardIds.length ? t('selectCards') :
            quick ? t('quickOrManual', t(mode === 'parallel' ? 'prepareParallel' : 'prepareStep')) : !steps ? t('chooseStep') : needsProof ? t('checkModel') :
              unavailable ? t('draftProgramMissing', unavailable) : t('draftOnly'))}
        </small>
        <button className="secondary-button" type="button" onClick={close} disabled={busy}>{t('cancel')}</button>
        <button className="primary-button" type="submit" disabled={busy || !ready} aria-describedby={help}>{editing ? t('save') : t('add')}</button>
      </div>
    </form>
  </dialog>;
}
