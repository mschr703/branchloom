import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowUpRight, Check, ListTree, X } from 'lucide-react';
import type { RoleScope } from '../../shared/custom-roles';
import { checkedTaskPlan, missingTasks, TASK_MESSAGE_LIMIT, TASK_SOURCE_LIMIT, taskLayers, type TaskPlan, type TaskTransfer } from '../../shared/idea-task-plan';
import type { ProjectPlanningState } from '../../shared/project-planning';
import { isTodoColumn } from '../../shared/queue-route';
import type { StarterCardsCall } from '../../shared/starter-pack';
import { boardLabels } from '../board-language';
import { coreFailure } from '../phrase-book';
import { useUiLanguage } from '../ui-language';
import { useModalDialog } from '../use-modal-dialog';
import { levelName } from './AgentSetup';
import { withProgram } from './AgentIdentity';
import { reviewCopy } from './board-review-language';
import { ConversationPlanButton } from './ConversationPlan';
import { IdeaTaskGraph } from './IdeaTaskGraph';
import { taskText } from './idea-task-language';
import { MemberAgentProfile } from './MemberAgentProfile';
import { planningText } from './project-planning-language';
import './idea-task-plan.css';

export type StarterPlan = { goal: string; consumed: () => void };
type Props = {
  scope: RoleScope;
  goal?: string;
  handoff?: { discussion: string; approved?: string; include: (key?: string) => void };
  inRoom?: boolean;
  chosen?: string[];
  starterPlan?: StarterPlan;
  disabled?: boolean;
  onApplied?: () => unknown;
  onOpenCard?: (id: string) => unknown;
};
type Approval = Extract<StarterCardsCall, { action: 'create' }>;
type Draft = {
  source: string; message: string; plan?: TaskPlan;
  sources: NonNullable<ProjectPlanningState['taskSources']>; changed?: string[];
  focus: string; columnId: string; approval?: Approval;
};
// As with brainstorming, closing the room retains the draft only for this account and window.
const drafts = new Map<string, Draft>();
function rememberDraft(key: string, draft: Draft) {
  drafts.delete(key);
  if (drafts.size >= 24) drafts.delete(drafts.keys().next().value!);
  drafts.set(key, draft);
}
type Opening = { key: string; context: string; goal: string; chosen: string[] };

export function IdeaTaskPlan({ scope, goal = '', handoff, inRoom, chosen = [], starterPlan, disabled, onApplied, onOpenCard }: Props) {
  const t = taskText(useUiLanguage());
  const discussion = handoff?.discussion;
  const [opened, setOpened] = useState<Opening>();
  const context = JSON.stringify([scope.projectId, scope.team?.workspaceId, scope.team?.expectedMemberId]);
  const fingerprint = discussion ? JSON.stringify([context, chosen, discussion]) : undefined;
  const included = !!fingerprint && handoff?.approved === fingerprint;
  const open = (source: string, ids: string[]) => setOpened({ key: JSON.stringify([context, source, ids]), context, goal: source, chosen: ids });
  const available = typeof window !== 'undefined' && typeof window.studio?.projectPlanning === 'function' && typeof window.studio?.starterCards === 'function';
  useEffect(() => {
    if (available && starterPlan) { open(starterPlan.goal, []); starterPlan.consumed(); }
  }, [starterPlan, available]);
  if (!available) return null;
  const trigger = <button type="button" className="secondary-button small" disabled={disabled} aria-haspopup="dialog"
      onClick={() => open(included ? discussion! : goal, chosen)}>
      <ListTree size={16} aria-hidden />{t('plan')}</button>
  return <>
    {inRoom ? <div className="idea-plan-entry">
      {discussion && <label><input type="checkbox" disabled={disabled} checked={included}
        onChange={event => handoff?.include(event.currentTarget.checked ? fingerprint : undefined)} />{t('handoff')}</label>}
      {trigger}
      <small>{t('preview')}</small>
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
  const dialog = useModalDialog(), request = useRef(''), locked = useRef(false);
  const [data, setData] = useState<ProjectPlanningState>();
  const [draft, setDraft] = useState<Draft>();
  const [transfer, setTransfer] = useState<TaskTransfer>();
  const [agentId, choose] = useState(''), [remember, setRemember] = useState(false);
  const [region, show] = useState<'list' | 'talk' | 'edit'>('list');
  const [pending, setPending] = useState<'read' | 'draft' | 'apply' | undefined>('read'), [error, fail] = useState('');
  const [reload, read] = useState(0);
  const props = { ...scope, source: 'ideas' as const };
  const prepare = () => window.studio.projectPlanning({ ...props, action: 'prepareTasks', ideaIds: opening.chosen });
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
    if (!kept) { setDraft(initial(response)); return true; }
    if (kept.approval) { setDraft(kept); return true; }
    const now = new Map(response.taskSources?.map(({ id, text }) => [id, text]));
    const changed = response.taskChanges ?? kept.sources.filter(({ id, text }) => now.get(id) !== text).map(source => source.id);
    // Never silently replace a conversation or its manual edits with a new selection.
    setDraft({ ...kept, changed });
    if (changed.length) { show('talk'); return false; }
    return true;
  }
  const update = (patch: Partial<Draft>) => setDraft(current => ({ ...current!, ...patch }));
  useEffect(() => { if (draft) rememberDraft(opening.key, draft); }, [opening.key, draft]);
  useEffect(() => {
    let current = true;
    setPending('read'); fail(''); setTransfer(undefined); setDraft(undefined); setData(undefined);
    async function load() {
      // The selected ideas may have changed since confirmation. Check the original transfer first.
      const saved = await window.studio.taskTransfer({ ...scope, action: 'read' });
      if (!current) return;
      if (saved) { setTransfer(saved); return; }
      const response = await prepare();
      if (!current) return;
      review(response, drafts.get(opening.key));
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
  const plan = draft?.plan, nodes = plan?.tasks ?? [], active = taskLayers(nodes).flat().filter(task => !task.later);
  const first = active.filter(task => !task.after.length).length, approval = draft?.approval;
  const missing = missingTasks(nodes).length > 0;
  let invalid = false;
  try { if (nodes.length) checkedTaskPlan(plan); } catch { invalid = true; }
  const long = (draft?.source.length ?? 0) > TASK_SOURCE_LIMIT || opening.chosen.length > 80;
  const recipient = data?.recipients?.[agentId];
  const changed = draft?.sources.filter(source => draft.changed?.includes(source.id)) ?? [];
  const canSend = !!(!changed.length && data?.canPlan && agent && recipient && draft && (draft.source.trim() || draft.message.trim()) && (!plan?.tasks.length || draft.message.trim()) && !long && !invalid && !missing);
  const target = data?.ideaColumns?.find(column => column.id === draft?.columnId);
  const canApply = !!(!changed.length && target && data?.canApply && data.canPlan && active.length && !missing && !invalid && !draft?.message.trim());
  const stop = () => {
    if (!request.current) return;
    const requestId = request.current;
    request.current = '';
    fail(p('stopped'));
    void window.studio.projectPlanning({ ...props, action: 'stopTasks', requestId }).catch(() => fail(p('unavailable')));
  };
  async function ask() {
    if (locked.current || !canSend || !draft || !recipient || !data) return;
    locked.current = true;
    const requestId = request.current = crypto.randomUUID();
    setPending('draft'); fail('');
    try {
      const result = await window.studio.projectPlanning({ ...props, action: 'draftTasks', confirmed: true, requestId, ideaIds: opening.chosen,
        digest: data.digest, agentId, recipient, text: draft.source, message: draft.message, plan: plan?.tasks.length || plan?.question ? plan : undefined, ...(remember && { remember: true as const }) });
      if (request.current !== requestId) return;
      if (result.recipients) { setData(result); setRemember(false); }
      if (result.status === 'stale' || result.error === 'changed') { fail(p('stale')); return; }
      if (!result.taskPlan) { fail(p(result.status === 'stopped' ? 'stopped' : result.error ?? 'agent')); return; }
      const revision = result.taskPlan;
      show(revision.tasks.length && !result.taskChanges?.length ? 'list' : 'talk');
      update({ plan: revision, changed: result.taskChanges, source: [draft.source, draft.message].filter(Boolean).join('\n\n'), message: '',
        focus: revision.tasks.find(task => task.key === draft.focus)?.key ?? revision.tasks[0]?.key ?? '' });
    } catch { if (request.current === requestId) fail(p('stale')); }
    finally { request.current = ''; locked.current = false; setPending(undefined); }
  }
  async function apply() {
    if (locked.current || !draft || !data?.canApply || transfer || !approval && !canApply) return;
    locked.current = true;
    setPending('apply'); fail('');
    let call = approval;
    try {
      // The write checks this full digest again. A retry must retain its exact approval and mutation IDs.
      if (!call) {
        const fresh = await prepare();
        if (!dialog.current?.open || !review(fresh, draft)) return;
        const column = fresh.ideaColumns?.find(item => item.id === draft.columnId);
        if (!fresh.canApply || !column || column.name !== target?.name) { fail(p('stale')); return; }
        if (!window.confirm([active.map(node => node.title).join('\n'), p('target') + ' · ' + column.name,
          scope.team ? t('team') : '', p('safe'), t('approve')].filter(Boolean).join('\n\n'))) return;
        call = { ...scope, action: 'create', columnId: column.id, ordered: true,
          plan: { id: crypto.randomUUID(), confirmed: true, digest: fresh.digest },
          cards: active.map(({ key, title, result, test, after, priority, role }) => ({
            key, title: title.trim(), after, priority, description: [result.trim(), t('test') + ' · ' + test.trim(),
              role === 'manual' ? t('myself') : p('byRole') + ' · ' + p(role)].join('\n\n'),
          })) };
        // A successful write can lose its reply, even if this dialog unmounts during the request.
        const confirmed = { ...draft, approval: call };
        rememberDraft(opening.key, confirmed);
        setDraft(confirmed);
      }
      const expected = call.cards;
      const result = await window.studio.starterCards(call);
      if (!dialog.current?.open) return;
      if (result.notApplied && !result.cards.length) {
        update({ approval: undefined });
        fail(p('applyFailed'));
        return;
      }
      if (result.failure || result.unordered || result.cards.length !== call.cards.length ||
        result.cards.some((card, index) => !card.cardId || card.key !== expected[index]?.key) ||
        new Set(result.cards.map(card => card.cardId)).size !== call.cards.length) {
        fail((result.failure && coreFailure(language, result.failure)) || t('incomplete'));
        return;
      }
      // Only a deliberate action on the receipt acknowledges it. The app may close before it is shown.
      setTransfer({ state: 'complete', planId: call.plan!.id, cardIds: result.cards.map(card => card.cardId!) });
      try { await onApplied?.(); } catch { fail(p('refreshFailed')); }
    } catch { fail(call ? t('incomplete') : p('applyFailed')); }
    finally { locked.current = false; setPending(undefined); }
  }
  async function recover(action: 'resume' | 'acknowledge', openFirst = false) {
    if (!transfer || locked.current) return;
    locked.current = true;
    setPending('apply'); fail('');
    try {
      const next = await window.studio.taskTransfer({ ...scope, action, planId: transfer.planId });
      if (!dialog.current?.open) return;
      if (action === 'resume') {
        if (!next || next.planId !== transfer.planId) throw Error();
        setTransfer(next);
        if (next.state === 'complete') {
          try { await onApplied?.(); } catch { fail(p('refreshFailed')); }
        } else if (next.failure) fail(coreFailure(language, next.failure) ?? t('incomplete'));
        return;
      }
      if (next || transfer.state !== 'complete') throw Error();
      for (const [key, kept] of drafts) {
        const call = kept.approval;
        if (call?.plan?.id === transfer.planId && call.projectId === scope.projectId &&
            call.team?.workspaceId === scope.team?.workspaceId && call.team?.expectedMemberId === scope.team?.expectedMemberId) drafts.delete(key);
      }
      if (openFirst && onOpenCard) { close(); onOpenCard(transfer.cardIds[0]!); }
      else read(reload + 1);
    } catch { setTransfer(undefined); setDraft(undefined); setData(undefined); fail(p('unavailable')); }
    finally { locked.current = false; setPending(undefined); }
  }
  return <dialog ref={dialog} className="itp-dialog" aria-labelledby="itp-heading" data-expanded={!!plan && !transfer || undefined}
    onKeyDown={event => event.stopPropagation()} onCancel={event => { event.preventDefault(); if (!busy) close(); }}>
    <header>
      <div><h2 id="itp-heading">{transfer ? approval ? t('done') : t('previous') : t('heading')}</h2>
        {!transfer && <small>{plan && first + ' · ' + t('first') + ' · '}{t('pending')}</small>}</div>
      <button type="button" className="icon-button" disabled={busy} onClick={close} aria-label={r('close')}><X size={18} aria-hidden /></button>
    </header>
    {error && <div role="alert" className="itp-row">{error}
      {!transfer && !approval && <button className="text-button" type="button" disabled={busy} onClick={() => read(reload + 1)}>{b('reload')}</button>}
    </div>}
    {pending === 'read' && <p role="status">{p('loading')}</p>}
    {transfer && <div className="itp-receipt">{transfer.state === 'pending' ? <>
      <p role="status">{t('incomplete')}</p>
      <ol>{transfer.titles.map((title, index) => <li key={index}>{title}</li>)}</ol>
      <button type="button" className="primary-button" disabled={busy} onClick={() => void recover('resume')}>{t('retry')}</button>
    </> : <>
      {approval ? <>
        <ol>{approval.cards.map(card => <li key={card.key}>{card.title}</li>)}</ol>
        <small>{p('safe')}</small>
      </> : <p role="status">{t('done')} ({transfer.cardIds.length})</p>}
      <div className="itp-row">
        <button type="button" className="text-button" disabled={busy} onClick={() => void recover('acknowledge')}>{t('reset')}</button>
        {onOpenCard && <button type="button" className="primary-button" disabled={busy} onClick={() => void recover('acknowledge', true)}>
          {p('openFirst')}<ArrowUpRight size={16} aria-hidden /></button>}
      </div>
    </>}</div>}
    {!transfer && draft && data && <>
      {plan && <div className="itp-regions">
        {(['list', 'talk', 'edit'] as const).map(item => <button key={item} type="button" className="text-button"
          aria-pressed={region === item} disabled={item === 'edit' && !nodes.length} onClick={() => show(item)}>{t(item)}</button>)}
      </div>}
      <fieldset className="itp-main" disabled={busy || !!approval} data-region={plan ? region : 'talk'}>
        <section className="itp-talk">
          {!!changed.length && <div className="itp-missing">
            <p role="alert">{t('changed')}</p>
            {changed.map(({ id, text }) => <p key={id}><mark>{text}</mark></p>)}
            <button type="button" className="text-button" onClick={() => {
              if (!window.confirm(t('replace'))) return;
              drafts.delete(opening.key); read(reload + 1);
            }}>{t('reset')}</button>
          </div>}
          {data.canPlan && <div className="itp-recipient">
            <label>{t('recipient')}<select value={agentId} onChange={event => { choose(event.target.value); setRemember(false); }}>
              <option value="">{p('select')}</option>
              {data.agents.map(item => <option key={item.id} value={item.id}>{withProgram(item.name, item.kind, language)}</option>)}
            </select></label>
            {agent && <small>{profile?.model ?? agent.model ?? agent.kind} · {profile && !profile.effort ? '–' : levelName(profile?.effort ?? 'low', language)}</small>}
            {data.profileUnavailable && <small>{p('profileUnavailable')}</small>}
            {!data.agents.length && (typeof window.studio.saveAgent === 'function'
              ? <MemberAgentProfile forManager disabled={busy} onSaved={() => read(reload + 1)} /> : <small>{p('noProfile')}</small>)}
            {agent && !profile && (!data.profile || data.profile.origin === 'saved') &&
              <label className="itp-check"><input type="checkbox" checked={remember} onChange={event => setRemember(event.target.checked)} />{p('rememberProfile')}</label>}
          </div>}
          <label>{t('source')}<textarea value={draft.source} rows={plan ? 6 : 8} maxLength={TASK_SOURCE_LIMIT}
            onChange={event => update({ source: event.target.value })} /></label>
          {long && <small role="alert">{t('tooMuch')}</small>}
          {plan?.concept && <p><strong>{p('concept')}</strong> · {plan.concept}</p>}
          {plan?.question && <p role="status">{plan.question}</p>}
          {plan && <label>{t('change')}<textarea value={draft.message} rows={3} maxLength={TASK_MESSAGE_LIMIT}
            onChange={event => update({ message: event.target.value })} /></label>}
          {data.canPlan ? <>
            <small>{t('scope')}</small>
            <div className="itp-row">
              <button type="button" className={plan ? 'secondary-button' : 'primary-button'} disabled={!canSend} onClick={() => void ask()}>
                {plan ? t('revise') : t('send')}</button>
              {!plan && <button type="button" className="text-button" onClick={() => update({ plan: { concept: '', question: '', tasks: [] } })}>{t('manual')}</button>}
            </div>
          </> : <p>{p(!data.ideaColumns?.length ? 'noTarget' : 'unavailable')}</p>}
          {scope.team && <small>{t('team')}</small>}
        </section>
        {plan && <IdeaTaskGraph nodes={nodes} focus={draft.focus} select={key => { update({ focus: key }); show('edit'); }}
          change={tasks => { update({ plan: { ...plan, tasks } }); if (!tasks.length) show('list'); }} />}
      </fieldset>
      {approval && !busy && !error && <p role="status">{t('incomplete')}</p>}
      {pending === 'draft' ? <footer><span role="status">{t('asking')}</span>
        <button type="button" className="secondary-button" onClick={stop}>{t('stop')}</button></footer> :
        plan && <footer>
          {invalid && <small role="alert">{t('invalid')}</small>}
          {!changed.length && !error && !data.canApply && <div className="itp-row">
            <small role="status">{p(data.ideaColumns?.length ? 'noWrite' : 'noTarget')}</small>
            <button type="button" className="text-button" disabled={busy} onClick={() => read(reload + 1)}>{b('reload')}</button>
          </div>}
          <label>{p('target')}<select value={target?.id ?? ''} disabled={busy || !!approval} onChange={event => update({ columnId: event.target.value })}>
            {!target && <option value="">{p('select')}</option>}
            {data.ideaColumns?.map(column => <option key={column.id} value={column.id}>{column.name}</option>)}
          </select></label>
          <button type="button" className="primary-button" disabled={busy || !data.canApply || !approval && !canApply} onClick={() => void apply()}>
            <Check size={16} aria-hidden />{approval ? t('retry') : t('confirm')} ({active.length})</button>
        </footer>}
    </>}
  </dialog>;
}
