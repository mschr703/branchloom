import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowUpRight, Check, ListTree, X } from 'lucide-react';
import type { RoleScope } from '../../shared/custom-roles';
import { checkedTaskPlan, missingTasks, TASK_MESSAGE_LIMIT, TASK_SOURCE_LIMIT, taskLayers, type TaskPlan } from '../../shared/idea-task-plan';
import type { ProjectPlanningState } from '../../shared/project-planning';
import { isTodoColumn } from '../../shared/queue-route';
import type { StarterCards, StarterCardsCall } from '../../shared/starter-pack';
import { boardLabels } from '../board-language';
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
  chosen?: string[];
  starterPlan?: StarterPlan;
  disabled?: boolean;
  onApplied?: () => unknown;
  onOpenCard?: (id: string) => unknown;
};
type Approval = Extract<StarterCardsCall, { action: 'create' }>;
type Draft = {
  original: string; source: string; message: string; plan?: TaskPlan;
  focus: string; columnId: string; approval?: Approval; receipt?: StarterCards;
};
// As with brainstorming, closing the room retains the draft only for this account and window.
const drafts = new Map<string, Draft>();
type Opening = { key: string; goal: string; chosen: string[] };

export function IdeaTaskPlan({ scope, goal = '', chosen = [], starterPlan, disabled, onApplied, onOpenCard }: Props) {
  const t = taskText(useUiLanguage());
  const [opened, setOpened] = useState<Opening>();
  const context = JSON.stringify([scope.projectId, scope.team?.workspaceId, scope.team?.expectedMemberId]);
  const open = (source: string, ids: string[]) => setOpened({ key: JSON.stringify([context, source, ids]), goal: source, chosen: ids });
  const available = typeof window !== 'undefined' && typeof window.studio?.projectPlanning === 'function' && typeof window.studio?.starterCards === 'function';
  useEffect(() => {
    if (available && starterPlan) { open(starterPlan.goal, []); starterPlan.consumed(); }
  }, [starterPlan, available]);
  if (!available) return null;
  return <>
    <button type="button" className="secondary-button small" disabled={disabled} aria-haspopup="dialog" onClick={() => open(goal, chosen)}>
      <ListTree size={16} aria-hidden />{t('plan')}</button>
    {!!goal && <ConversationPlanButton scope={scope} goal={goal} disabled={disabled} templateLabel={t('workflow')} />}
    {opened && createPortal(<PlanDialog key={opened.key} opening={opened} scope={scope} close={() => setOpened(undefined)}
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
  const [agentId, choose] = useState(''), [remember, setRemember] = useState(false);
  const [region, show] = useState<'list' | 'talk' | 'edit'>('list');
  const [pending, setPending] = useState<'read' | 'draft' | 'apply' | undefined>('read'), [error, fail] = useState('');
  const [reload, read] = useState(0);
  const props = { ...scope, source: 'ideas' as const };
  const initial = (response: ProjectPlanningState): Draft => {
    const source = [opening.goal, response.taskText].filter(Boolean).join('\n\n');
    return { original: source, source, columnId: (response.ideaColumns?.find(isTodoColumn) ?? response.ideaColumns?.[0])?.id ?? '',
      focus: '', message: '' };
  };
  const update = (patch: Partial<Draft>) => setDraft(current => ({ ...current!, ...patch }));
  useEffect(() => {
    if (!draft) return;
    drafts.delete(opening.key);
    if (drafts.size >= 24) drafts.delete(drafts.keys().next().value!);
    drafts.set(opening.key, draft);
  }, [draft]);
  useEffect(() => {
    let current = true;
    setPending('read'); fail('');
    void window.studio.projectPlanning({ ...props, action: 'prepareTasks', ideaIds: opening.chosen }).then(response => {
      if (!current) return;
      if (response.status === 'stale' || response.error === 'changed') { fail(p('stale')); return; }
      if (response.status === 'failed') { fail(p(response.error ?? 'unavailable')); return; }
      const fresh = initial(response), kept = drafts.get(opening.key);
      setData(response);
      setDraft(kept && kept.original === fresh.original ? kept : fresh);
      choose(response.profile?.agentId ?? ''); setRemember(false);
    }, () => { if (current) fail(p('unavailable')); }).finally(() => { if (current) setPending(undefined); });
    return () => { current = false; };
  }, [reload]);
  useEffect(() => () => {
    if (request.current) void window.studio.projectPlanning({ ...props, action: 'stopTasks', requestId: request.current }).catch(() => undefined);
    request.current = '';
  }, []);

  const busy = !!pending, agent = data?.agents.find(item => item.id === agentId);
  const profile = data?.profile?.agentId === agentId ? data.profile : undefined;
  const plan = draft?.plan, nodes = plan?.tasks ?? [], active = taskLayers(nodes).flat().filter(task => !task.later);
  const first = active.filter(task => !task.after.length).length, receipt = draft?.receipt, approval = draft?.approval;
  const missing = missingTasks(nodes).length > 0;
  let invalid = false;
  try { if (nodes.length) checkedTaskPlan(plan); } catch { invalid = true; }
  const long = (draft?.source.length ?? 0) > TASK_SOURCE_LIMIT || opening.chosen.length > 80;
  const recipient = data?.recipients?.[agentId];
  const canSend = !!(data?.canPlan && agent && recipient && draft && (draft.source.trim() || draft.message.trim()) && (!plan?.tasks.length || draft.message.trim()) && !long && !invalid && !missing);
  const canApply = !!(draft?.columnId && data?.canApply && data.canPlan && active.length && !missing && !invalid && !draft.message.trim());
  const stop = () => {
    if (!request.current) return;
    void window.studio.projectPlanning({ ...props, action: 'stopTasks', requestId: request.current }).catch(() => fail(p('unavailable')));
  };
  async function ask() {
    if (locked.current || !canSend || !draft || !recipient || !data) return;
    locked.current = true;
    const requestId = request.current = crypto.randomUUID();
    setPending('draft'); fail('');
    try {
      const result = await window.studio.projectPlanning({ ...props, action: 'draftTasks', confirmed: true, requestId,
        digest: data.digest, agentId, recipient, text: draft.source, message: draft.message, plan: plan?.tasks.length || plan?.question ? plan : undefined, ...(remember && { remember: true as const }) });
      if (request.current !== requestId) return;
      if (result.recipients) { setData(result); setRemember(false); }
      if (result.status === 'stale' || result.error === 'changed') { fail(p('stale')); return; }
      if (!result.taskPlan) { fail(p(result.status === 'stopped' ? 'stopped' : result.error ?? 'agent')); return; }
      const revision = result.taskPlan;
      show(revision.tasks.length ? 'list' : 'talk');
      update({ plan: revision, source: [draft.source, draft.message].filter(Boolean).join('\n\n'), message: '',
        focus: revision.tasks.find(task => task.key === draft.focus)?.key ?? revision.tasks[0]?.key ?? '' });
    } catch { fail(p('stale')); }
    finally { request.current = ''; locked.current = false; setPending(undefined); }
  }
  async function apply() {
    if (locked.current || !draft || !data || receipt || !approval && !canApply) return;
    const column = data.ideaColumns?.find(item => item.id === draft.columnId);
    if (!approval && !window.confirm([active.map(node => node.title).join('\n'), p('target') + ' · ' + column?.name,
      scope.team ? t('team') : '', p('safe'), t('approve')].filter(Boolean).join('\n\n'))) return;
    const call: Approval = approval ?? { ...scope, action: 'create', columnId: draft.columnId, ordered: true,
      plan: { id: crypto.randomUUID(), confirmed: true, digest: data.digest },
      cards: active.map(({ key, title, result, test, after, priority, role }) => ({
        key, title: title.trim(), after, priority, description: [result.trim(), t('test') + ' · ' + test.trim(),
          role === 'manual' ? t('myself') : p('byRole') + ' · ' + p(role)].join('\n\n'),
      })) };
    locked.current = true;
    setPending('apply'); fail('');
    try {
      const result = await window.studio.starterCards(call);
      if (result.failure || result.unordered || result.cards.length !== call.cards.length || result.cards.some(card => !card.cardId)) {
        update({ approval: call }); fail(t('incomplete')); return;
      }
      update({ receipt: result, approval: undefined });
      try { await onApplied?.(); } catch { fail(p('refreshFailed')); }
    } catch { fail(p('applyFailed')); }
    finally { locked.current = false; setPending(undefined); }
  }
  const done = receipt?.cards[0]?.cardId;
  return <dialog ref={dialog} className="itp-dialog" aria-labelledby="itp-heading" data-expanded={!!plan || undefined}
    onKeyDown={event => event.stopPropagation()} onCancel={event => { event.preventDefault(); if (!busy) close(); }}>
    <header>
      <div><h2 id="itp-heading">{receipt ? t('done') : t('heading')}</h2>
        <small>{plan && !receipt && first + ' · ' + t('first') + ' · '}{t('pending')}</small></div>
      <button type="button" className="icon-button" disabled={busy} onClick={close} aria-label={r('close')}><X size={18} aria-hidden /></button>
    </header>
    {error && <div role="alert" className="itp-row">{error}
      {!receipt && !approval && <button className="text-button" type="button" disabled={busy} onClick={() => read(reload + 1)}>{b('reload')}</button>}
    </div>}
    {pending === 'read' && <p role="status">{p('loading')}</p>}
    {draft && data && (receipt ? <div className="itp-receipt">
      <ol>{receipt.cards.map(card => <li key={card.key}>{card.title}</li>)}</ol>
      <small>{p('safe')}</small>
      <div className="itp-row"><button type="button" className="text-button" onClick={() => { drafts.delete(opening.key); read(reload + 1); }}>{t('reset')}</button>
        {done && onOpenCard && <button className="primary-button" type="button" onClick={() => { close(); onOpenCard(done); }}>
          {p('openFirst')}<ArrowUpRight size={16} aria-hidden /></button>}</div>
    </div> : <>
      {plan && <div className="itp-regions">
        {(['list', 'talk', 'edit'] as const).map(item => <button key={item} type="button" className="text-button"
          aria-pressed={region === item} disabled={item === 'edit' && !nodes.length} onClick={() => show(item)}>{t(item)}</button>)}
      </div>}
      <fieldset className="itp-main" disabled={busy || !!approval} data-region={plan ? region : 'talk'}>
        <section className="itp-talk">
          <label>{t('source')}<textarea value={draft.source} rows={plan ? 6 : 8} maxLength={TASK_SOURCE_LIMIT}
            onChange={event => update({ source: event.target.value })} /></label>
          {long && <small role="alert">{t('tooMuch')}</small>}
          {plan?.concept && <p><strong>{p('concept')}</strong> · {plan.concept}</p>}
          {plan?.question && <p role="status">{plan.question}</p>}
          {plan && <label>{t('change')}<textarea value={draft.message} rows={3} maxLength={TASK_MESSAGE_LIMIT}
            onChange={event => update({ message: event.target.value })} /></label>}
          {data.canPlan ? <>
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
      {pending === 'draft' ? <footer><span role="status">{t('asking')}</span>
        <button type="button" className="secondary-button" onClick={stop}>{t('stop')}</button></footer> :
        plan && <footer>
          {invalid && <small role="alert">{t('invalid')}</small>}
          <label>{p('target')}<select value={draft.columnId} disabled={busy || !!approval} onChange={event => update({ columnId: event.target.value })}>
            {data.ideaColumns?.map(column => <option key={column.id} value={column.id}>{column.name}</option>)}
          </select></label>
          <button type="button" className="primary-button" disabled={busy || !approval && !canApply} onClick={() => void apply()}>
            <Check size={16} aria-hidden />{approval ? t('retry') : t('confirm')} ({active.length})</button>
        </footer>}
    </>)}
  </dialog>;
}
