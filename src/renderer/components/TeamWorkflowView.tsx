import { useUiLanguage } from '../ui-language';
import { workflowLabels } from './workflow-language';
import { useCallback, useLayoutEffect, useState } from 'react';
import { ArrowUpRight, RefreshCw } from 'lucide-react';
import type { CollaborativeTeamBoard } from '../../main/team-remote-client';
import { TeamCoordinationPanel } from './TeamCoordinationPanel';
import { TeamManagerCoordination } from './TeamManagerCoordination';
import { TeamFollowNotice } from './TeamFollowStart';
import { WorkflowOrder } from './WorkflowOrder';
import { boardLabels } from '../board-language';
import { TeamRunOrderEditor } from './TeamRunOrderEditor';
import { useTeamProjectRead, type TeamReadScope } from './useTeamProjectRead';
import { TeamProjectRules } from './TeamProjectRules';
import { TeamWorkflowLibrary } from './TeamWorkflowLibrary';
import { teamPlanText } from './team-plan-language';
import './team-workflows.css';

interface Props extends TeamReadScope {
  initialPlanId?: string;
  initialCardId?: string;
  onOpenWorkflowCard?: (cardId: string, planId: string) => void;
  onOpenCard: (id: string) => void;
  onOpenAgents: () => void;
  onOpenDecisions: () => void;
  registerLeaveGuard?: (guard: () => boolean) => () => void;
}

interface Plan {
  board: CollaborativeTeamBoard;
  memberId: string;
  coordinate: boolean;
  readsCode: boolean;
  reorder: boolean;
  /** What a hosted project keeps for agents: nothing for people who may not start any, changes only for the owner. */
  rules: 'none' | 'read' | 'change';
}

export function TeamWorkflowView(props: Props) {
  const identity = JSON.stringify([props.workspaceId, props.projectId, props.expectedMemberId]);
  return <Workflows key={identity} {...props} />;
}

function Workflows(props: Props) {
  const t = workflowLabels(useUiLanguage());
  const [denied, setDenied] = useState(false);
  const deny = useCallback(() => setDenied(true), []);
  const [revision, setRevision] = useState(0);
  const { data, error, refresh, interrupted } = useTeamProjectRead<Plan>(props, async (scope, { member, project }) => {
    const board = await window.studio.teamBoard(scope);
    const coordinate = !project.archived && (member.role === 'owner' || member.role === 'admin') && project.canAcceptPlan;
    return { board, memberId: member.id, coordinate, reorder: coordinate && project.canManageTask,
      readsCode: project.canReadCode !== false,
      rules: !board.supportsAgentContext || !project.canStartAgent || project.archived ? 'none' : member.role === 'owner' ? 'change' : 'read' };
  });
  const reload = () => { setRevision(value => value + 1); refresh(); };
  // A transport failure should not destroy an in-progress agreement. Keep
  // its React state mounted but inaccessible until the same reader returns.
  // Never reuse it for a failed permission check or a different account.
  const [last, setLast] = useState<Plan>();
  useLayoutEffect(() => { if (data) setDenied(false); }, [data]);
  useLayoutEffect(() => {
    if (!interrupted || denied) setLast(denied ? undefined : data);
  }, [data, interrupted, denied]);
  const offline = Boolean(interrupted && last && !denied);
  const plan = data ?? (offline ? last : undefined);

  return <div className="standard-page team-workflows">
    <div className="view-header">
      <h2>{t('workflows')}</h2>
      <button type="button" className="text-button" onClick={props.onOpenAgents}>{t('agents')}</button>
      <button type="button" className="text-button" onClick={props.onOpenDecisions}>{t('decisions')}</button>
      <button type="button" className="icon-button" aria-label={t('refresh')} onClick={reload}>
        <RefreshCw size={15} aria-hidden="true" />
      </button>
    </div>
    {offline && <p role="status">{t('offline')}</p>}
    {denied || (error && !offline) ? <p role="alert">{error ?? t('denied')}</p>
      : !plan ? <p role="status">{t('loadingOrder')}</p>
      : <div hidden={offline} inert={offline}>
          <PlanEditor key={[plan.memberId, plan.coordinate, plan.reorder, plan.readsCode, plan.rules].join('/')} {...props} {...plan}
            offline={offline} onAccessDenied={deny} revision={revision} reload={reload} />
        </div>}
  </div>;
}

function PlanEditor({ workspaceId, projectId, memberId, initialPlanId, initialCardId, onOpenWorkflowCard, coordinate, reorder, readsCode, rules, board, onOpenCard,
  registerLeaveGuard, onAccessDenied, revision, reload, offline }: Props & Plan & {
    offline: boolean; onAccessDenied: () => void; revision: number; reload: () => void;
  }) {
  const language = useUiLanguage();
  const t = workflowLabels(language);
  const [selected, setSelected] = useState('');
  const [managerEditing, setManagerEditing] = useState(false);
  const [orderEditing, setOrderEditing] = useState(false);
  const [agreementEditing, setAgreementEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [planEditing, setPlanEditing] = useState(false);
  const [unlinking, setUnlinking] = useState(false);
  const [rulesEditing, setRulesEditing] = useState(false);
  const editing = orderEditing || agreementEditing || managerEditing || planEditing || unlinking;
  useLayoutEffect(() => registerLeaveGuard?.(() => !saving &&
    (!(editing || rulesEditing) || window.confirm(t('discard')))),
  [editing, rulesEditing, saving, registerLeaveGuard, language]);

  const scope = { workspaceId, projectId, memberId };
  const card = board.cards.find(item => item.id === selected);
  const byId = new Map(board.cards.map(item => [item.id, item]));
  const b = boardLabels(language);
  const origins = { plan: t('workflows'), split: b('subtask'), manual: b('card'), whiteboard: b('whiteboard') };
  const links = board.cards.flatMap(next => next.completedAt ? [] : (next.runGate?.dependencies ?? []).map(dep => ({
    first: byId.get(dep.prerequisiteCardId) ?? { id: dep.prerequisiteCardId, title: t('gone'), revision: -1 },
    next, revision: next.revision,
    removable: dep.source === 'manual' && byId.has(dep.prerequisiteCardId),
    status: { blocked: dep.status === 'blocked', detail: dep.detail, source: origins[dep.source] },
  }))).sort((a, b) => Number(b.status.blocked) - Number(a.status.blocked));
  const paused = board.projectPauseState === 'requested' ? t('stopping')
    : board.projectPauseState === 'paused' ? t('projectPaused') : '';
  return <>
    {paused && <p role="status">{paused}</p>}
    {board.truncated && <p role="status">{t('partial')}</p>}
    {board.supportsWorkflowPlans ? <TeamWorkflowLibrary workspaceId={workspaceId} projectId={projectId} initialPlanId={initialPlanId}
      expectedMemberId={memberId} board={board} manage={reorder} onEditing={setPlanEditing} onSaving={setSaving}
      disabled={orderEditing || agreementEditing || managerEditing || unlinking} offline={offline} reload={reload}
      initialCardId={initialCardId} onOpenWorkflowCard={onOpenWorkflowCard}
      onOpenCard={onOpenCard} onAccessDenied={onAccessDenied} />
      : reorder && <p className="team-workspace-muted">{teamPlanText(language)('update')}</p>}
    {!planEditing && <>
    {!offline && <TeamFollowNotice {...scope} cards={board.cards} onOpenCard={onOpenCard} />}
    {!board.cards.length ? (!board.supportsWorkflowPlans || !reorder) && <p>{t('startPlanning')}</p> : <>
      <WorkflowOrder language={language} rows={links} onOpen={id => { if (byId.has(id)) onOpenCard(id); }}
        locked={offline || !!paused || board.queueState === 'running' || orderEditing || managerEditing || agreementEditing}
        onSaving={setSaving} onEditing={setUnlinking} onDenied={onAccessDenied}
        onRemove={reorder ? async ({ first, next }, mutationId) => {
          await window.studio.changeTeamRunOrder({ workspaceId, projectId, expectedMemberId: memberId,
            action: 'remove', confirmed: true, mutationId, expectedChildRevision: next.revision,
            childCardId: next.id, prerequisiteCardId: first.id, expectedPrerequisiteRevision: first.revision });
          reload();
        } : undefined} />
      <TeamManagerCoordination {...scope} workflow canReorder={reorder} board={board} offline={offline}
        refresh={revision} canManage={coordinate} readsCode={readsCode} onAccessDenied={onAccessDenied} onOpenCard={onOpenCard}
        onSelect={setSelected} onEditing={setManagerEditing} onSaving={setSaving}
        cardEditing={agreementEditing || orderEditing || unlinking || saving} onSaved={id => { setSelected(id); reload(); }} />
      {!managerEditing && !unlinking && <section className="workflow-plan" aria-label={t('linkCards')}>
        <h3>{coordinate ? t('linkCards') : t('agreements')}</h3>
        <p>{coordinate ? t('chooseWaiting')
          : t('chooseRead')}</p>
        <div className="workflow-select">
          <select aria-label={t('task')} value={card?.id ?? ''} disabled={editing || saving}
            onChange={event => setSelected(event.target.value)}>
            <option value="">{t('choose')}</option>
            {board.cards.map(item => <option key={item.id} value={item.id}>
              {item.title} · #{item.id.slice(0, 6)}{item.completedAt ? t('completed') : ''}
            </option>)}
          </select>
          {card && <button className="text-button" type="button" onClick={() => onOpenCard(card.id)}>
            {t('goToCard')} <ArrowUpRight size={14} aria-hidden="true" />
          </button>}
        </div>
        {selected && !card && <p role="status">{t('gone')}</p>}
        {card && <>
          {reorder && !agreementEditing && board.cards.length > 1 && !card.completedAt && <TeamRunOrderEditor {...scope} initiallyOpen offline={offline}
            onEditing={setOrderEditing} onSaving={setSaving} card={card} board={board} onReload={async () => reload()} />}
          {!orderEditing && <TeamCoordinationPanel offline={offline} workspaceId={workspaceId} projectId={projectId}
            expectedMemberId={memberId} cardId={card.id} cards={board.cards} canManage={coordinate}
            initiallyOpen={!!card.coordination || !reorder} previewGate={card.runGate}
            onSaved={reload} onAccessDenied={onAccessDenied} onOpenCard={onOpenCard}
            onEditing={setAgreementEditing} onSaving={setSaving} />}
        </>}
      </section>}
    </>}
    </>}
    {/* Hidden, not gone: an unsaved rule survives a look at a plan. */}
    {rules !== 'none' && <div hidden={planEditing}><TeamProjectRules workspaceId={workspaceId} projectId={projectId} expectedMemberId={memberId}
      canChange={rules === 'change'} refresh={revision} onEditing={setRulesEditing} /></div>}
  </>;
}
