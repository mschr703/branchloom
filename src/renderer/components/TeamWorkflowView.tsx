import { useCallback, useLayoutEffect, useState } from 'react';
import { ArrowUpRight, RefreshCw } from 'lucide-react';
import type { CollaborativeTeamBoard } from '../../main/team-remote-client';
import { TeamCoordinationPanel } from './TeamCoordinationPanel';
import { TeamManagerCoordination } from './TeamManagerCoordination';
import { TeamFollowNotice } from './TeamFollowStart';
import { ManagerRunOrder } from './TeamRunDependencies';
import { TeamRunOrderEditor } from './TeamRunOrderEditor';
import { useTeamProjectRead, type TeamReadScope } from './useTeamProjectRead';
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
      <h2>Workflows</h2>
      <button type="button" className="text-button" onClick={props.onOpenAgents}>Agenten</button>
      <button type="button" className="text-button" onClick={props.onOpenDecisions}>Entscheidungen</button>
      <button type="button" className="icon-button" aria-label="Workflows aktualisieren" onClick={reload}>
        <RefreshCw size={15} aria-hidden="true" />
      </button>
    </div>
    {offline && <p role="status">Verbindung unterbrochen. Deine Eingaben bleiben bis zur erneuten Zugriffsprüfung in dieser Ansicht.</p>}
    {denied || (error && !offline) ? <p role="alert">{error ?? 'Zugriff auf die Teamabsprachen konnte nicht bestätigt werden.'}</p>
      : !plan ? <p role="status">Reihenfolge wird geladen…</p>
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
  const [selected, setSelected] = useState('');
  const [managerEditing, setManagerEditing] = useState(false);
  const [orderEditing, setOrderEditing] = useState(false);
  const [agreementEditing, setAgreementEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const editing = orderEditing || agreementEditing || managerEditing;
  useLayoutEffect(() => registerLeaveGuard?.(() => !saving &&
    (!editing || window.confirm('Ungespeicherte Änderung am Ablauf verwerfen?'))),
  [editing, saving, registerLeaveGuard]);

  const scope = { workspaceId, projectId, memberId };
  const card = board.cards.find(item => item.id === selected);
  const hasLinks = board.cards.some(item => !item.completedAt && item.runGate?.dependencies.length);
  const paused = board.projectPauseState === 'requested' ? 'Projekt wird angehalten'
    : board.projectPauseState === 'paused' ? 'Projekt pausiert' : '';
  return <>
    {paused && <p role="status">{paused}</p>}
    {board.truncated && <p role="status">Die Übersicht enthält den geladenen Ausschnitt des Boards.</p>}
    {!offline && <TeamFollowNotice {...scope} cards={board.cards} onOpenCard={onOpenCard} />}
    {!board.cards.length ? <p>Lege im Board die erste Aufgabe an, um eine Reihenfolge zu planen.</p> : <>
      {hasLinks && <ManagerRunOrder cards={board.cards} onOpenCard={onOpenCard} initiallyOpen />}
      <TeamManagerCoordination {...scope} workflow canReorder={reorder} board={board} offline={offline}
        refresh={revision} canManage={coordinate} onAccessDenied={onAccessDenied} onOpenCard={onOpenCard}
        onSelect={setSelected} onEditing={setManagerEditing} onSaving={setSaving}
        cardEditing={agreementEditing || orderEditing || saving} onSaved={id => { setSelected(id); reload(); }} />
      {!managerEditing && <section className="workflow-plan" aria-label="Karten verknüpfen">
        <h3>{coordinate ? 'Karten verknüpfen' : 'Absprachen der Karten'}</h3>
        <p>{coordinate ? 'Wähle die Aufgabe, die auf eine andere warten oder sich mit ihr abstimmen soll.'
          : 'Wähle eine Aufgabe, um ihre Absprachen und offenen Fragen zu sehen.'}</p>
        <div className="workflow-select">
          <select aria-label="Aufgabe für den Ablauf" value={card?.id ?? ''} disabled={editing || saving}
            onChange={event => setSelected(event.target.value)}>
            <option value="">Aufgabe auswählen …</option>
            {board.cards.map(item => <option key={item.id} value={item.id}>
              {item.title} · #{item.id.slice(0, 6)}{item.completedAt ? ' · Erledigt' : ''}
            </option>)}
          </select>
          {card && <button className="text-button" type="button" onClick={() => onOpenCard(card.id)}>
            Zur Karte <ArrowUpRight size={14} aria-hidden="true" />
          </button>}
        </div>
        {selected && !card && <p role="status">Die gewählte Karte ist nicht mehr in dieser Ansicht.</p>}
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
  </>;
}
