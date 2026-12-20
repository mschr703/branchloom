import { useUiLanguage } from '../ui-language';
import { workflowLabels } from './workflow-language';
import { useCallback, useLayoutEffect, useState } from 'react';
import { ArrowUpRight, RefreshCw } from 'lucide-react';
import type { CollaborativeTeamBoard } from '../../main/team-remote-client';
import { TeamCoordinationPanel } from './TeamCoordinationPanel';
import { TeamManagerCoordination } from './TeamManagerCoordination';
import { TeamFollowNotice } from './TeamFollowStart';
import { ManagerRunOrder } from './TeamRunDependencies';
import { TeamRunOrderEditor } from './TeamRunOrderEditor';
import { useTeamProjectRead, type TeamReadScope } from './useTeamProjectRead';
import { TeamWorkflowLibrary } from './TeamWorkflowLibrary';
import { teamPlanText } from './team-plan-language';
import './team-workflows.css';

interface Props extends TeamReadScope {
  onOpenCard: (id: string) => void;
  onOpenAgents: () => void;
  onOpenDecisions: () => void;
  registerLeaveGuard?: (guard: () => boolean) => () => void;
}

interface Plan {
  board: CollaborativeTeamBoard;
  memberId: string;
  coordinate: boolean;
  reorder: boolean;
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
    const coordinate = (member.role === 'owner' || member.role === 'admin') && project.canAcceptPlan;
    return { board, memberId: member.id, coordinate, reorder: coordinate && project.canManageTask };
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
          <PlanEditor key={[plan.memberId, plan.coordinate, plan.reorder].join('/')} {...props} {...plan}
            offline={offline} onAccessDenied={deny} revision={revision} reload={reload} />
        </div>}
  </div>;
}

function PlanEditor({ workspaceId, projectId, memberId, coordinate, reorder, board, onOpenCard,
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
  const editing = orderEditing || agreementEditing || managerEditing || planEditing;
  useLayoutEffect(() => registerLeaveGuard?.(() => !saving &&
    (!editing || window.confirm(t('discard')))),
  [editing, saving, registerLeaveGuard, language]);

  const scope = { workspaceId, projectId, memberId };
  const card = board.cards.find(item => item.id === selected);
  const hasLinks = board.cards.some(item => !item.completedAt && item.runGate?.dependencies.length);
  const paused = board.projectPauseState === 'requested' ? t('stopping')
    : board.projectPauseState === 'paused' ? t('projectPaused') : '';
  return <>
    {paused && <p role="status">{paused}</p>}
    {board.truncated && <p role="status">{t('partial')}</p>}
    {board.supportsWorkflowPlans ? <TeamWorkflowLibrary workspaceId={workspaceId} projectId={projectId}
      expectedMemberId={memberId} board={board} manage={reorder} onEditing={setPlanEditing} onSaving={setSaving}
      disabled={orderEditing || agreementEditing || managerEditing} offline={offline} reload={reload}
      onOpenCard={onOpenCard} onAccessDenied={onAccessDenied} />
      : reorder && <p className="team-workspace-muted">{teamPlanText(language)('update')}</p>}
    {!planEditing && <>
    {!offline && <TeamFollowNotice {...scope} cards={board.cards} onOpenCard={onOpenCard} />}
    {!board.cards.length ? <p>{t('startPlanning')}</p> : <>
      {hasLinks && <ManagerRunOrder language={language} cards={board.cards} onOpenCard={onOpenCard} initiallyOpen />}
      <TeamManagerCoordination {...scope} workflow canReorder={reorder} board={board} offline={offline}
        refresh={revision} canManage={coordinate} onAccessDenied={onAccessDenied} onOpenCard={onOpenCard}
        onSelect={setSelected} onEditing={setManagerEditing} onSaving={setSaving}
        cardEditing={agreementEditing || orderEditing || saving} onSaved={id => { setSelected(id); reload(); }} />
      {!managerEditing && <section className="workflow-plan" aria-label={t('linkCards')}>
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
  </>;
}
