import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Send } from 'lucide-react';
import type { CollaborativeTeamBoard } from '../../main/team-remote-client';
import type { DeviceManagerScope, DeviceManagerSettings } from '../../shared/device-manager';
import { liveSupplement, type SupplementAction, type SupplementLink } from '../../shared/team-run-supplement';
import { TEAM_ORDER_CHANGED } from '../../shared/team-run-order';
import { useUiLanguage } from '../ui-language';
import { managerPlanLabels } from './manager-plan-language';
import { supplementLabels } from './team-run-supplement-language';
import { TeamRunSupplement } from './TeamRunSupplement';
import { useTeamManagerDeputy } from './TeamManagerDeputy';

type Card = CollaborativeTeamBoard['cards'][number];
type Offer = Extract<SupplementAction, { action: 'offer' }>;
type Props = {
  scope: DeviceManagerScope;
  board: CollaborativeTeamBoard;
  card: Card;
  settings?: DeviceManagerSettings;
  disabled: boolean;
  /** The team server does not answer. Writing goes on, sending waits. */
  offline?: boolean;
  initialText?: string;
  onEditing: (value: boolean) => void;
  onSent?: () => void;
};

export function runOffer(scope: DeviceManagerScope, settings: DeviceManagerSettings, card: Card, text: string): Offer {
  if (!card.memberRun) throw Error(TEAM_ORDER_CHANGED);
  return { workspaceId: scope.workspaceId, projectId: scope.projectId, expectedMemberId: scope.memberId,
    cardId: card.id, runId: card.memberRun.runId, actorId: card.memberRun.actorId, revision: card.revision,
    action: 'offer', requestId: crypto.randomUUID(), confirmed: true, text: text.trim(),
    ...(settings.deputy && { assignmentId: settings.deputy.id, assignmentRevision: settings.assignmentRevision }) };
}

export function checkRunRecipient(command: Offer, original: Card, fresh: CollaborativeTeamBoard) {
  const card = fresh.cards.find(c => c.id === command.cardId);
  if (!card || card.revision !== command.revision || card.title !== original.title || card.columnId !== original.columnId ||
    card.assigneeMemberId !== original.assigneeMemberId || fresh.projectPauseState !== 'active' || fresh.queueState === 'running' ||
    !liveSupplement(card, fresh.observedAt) || card.memberRun?.runId !== command.runId ||
    card.memberRun.actorId !== command.actorId || card.memberRun.actorName !== original.memberRun?.actorName)
    throw Error(TEAM_ORDER_CHANGED);
}

export async function transmitRunOffer(command: Offer): Promise<SupplementLink> {
  const result = await window.studio.teamRunSupplement(command);
  if (result.runId !== command.runId || result.requestId !== command.requestId || result.text !== command.text ||
    result.actorId !== command.actorId || result.senderId !== command.expectedMemberId || result.cardId !== command.cardId)
    throw Error();
  return { runId: result.runId, state: result.state };
}

function allowed(settings: DeviceManagerSettings, scope: DeviceManagerScope) {
  return settings.workspaceId === scope.workspaceId && settings.projectId === scope.projectId && settings.memberId === scope.memberId &&
    settings.agentId && settings.profiles.some(profile => profile.id === settings.agentId) &&
    (!settings.deputy || (settings.deputy.active && settings.deputy.deputyId === scope.memberId &&
      settings.deputy.expiresAt > Date.now() && !!settings.assignmentRevision));
}

/** The offer goes to a member. It does not submit a manager prompt or share the private chat draft. */
export function DirectRunSupplement(props: Props) {
  const { card, board, scope, settings } = props;
  if (!liveSupplement(card, board.observedAt) || board.projectPauseState !== 'active' || board.queueState === 'running' ||
    typeof window.studio.deviceManagerSettings !== 'function' || typeof window.studio.teamRunSupplement !== 'function' ||
    (!settings && !window.studio.supportsDeviceManager?.()))
    return null;
  const key = JSON.stringify([scope.workspaceId, scope.projectId, scope.memberId, card.id, card.revision, card.memberRun?.runId,
    card.memberRun?.actorId, card.memberRun?.actorName, card.assigneeMemberId, settings?.deputy?.id, settings?.assignmentRevision]);
  return <Authorized key={key} {...props} />;
}

function Authorized(props: Props) {
  const { scope, settings, offline } = props;
  const [local, setLocal] = useState<DeviceManagerSettings>();
  const { memberId, projectId, workspaceId } = scope, known = !!local;
  useEffect(() => {
    if (settings || offline || known) return;
    let live = true;
    void window.studio.deviceManagerSettings({ memberId, projectId, workspaceId }).then(current => {
      if (live && allowed(current, scope)) setLocal(current);
    }).catch(() => { if (live) setLocal(undefined); });
    return () => { live = false; };
  }, [memberId, projectId, workspaceId, settings, offline, known]);
  const grant = useTeamManagerDeputy(scope, !!local?.deputy);
  const current = settings ?? local, duty = grant.acting ? grant.current : grant.unconfirmed;
  if (!current || !allowed(current, scope) || (local?.deputy && (duty?.assignment?.id !== local.deputy.id ||
    duty.revision !== local.assignmentRevision))) return null;
  return <Editor {...props} settings={current} offline={offline || (!!local?.deputy && !grant.acting)} />;
}

function Editor({ scope, card, settings, disabled, offline = false, initialText, onEditing, onSent }: Props & { settings: DeviceManagerSettings }) {
  const language = useUiLanguage();
  const t = supplementLabels(language), plan = managerPlanLabels(language);
  const [text, setText] = useState(initialText);
  const [offer, setOffer] = useState<Offer>();
  const [sent, setSent] = useState<SupplementLink>();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  /** The request left this device, so the member may have it. */
  const [left, setLeft] = useState(false);
  const live = useRef(true);
  const sending = useRef(false);
  const editing = text !== undefined;
  useLayoutEffect(() => {
    onEditing(editing);
    return () => onEditing(false);
  }, [editing, onEditing]);
  useLayoutEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);
  const check = async () => {
    if (!offer || disabled || offline || sending.current) return;
    setBusy(true); sending.current = true;
    let attempted = false;
    try {
      const [current, fresh] = await Promise.all([
        window.studio.deviceManagerSettings(scope),
        window.studio.teamBoard({ workspaceId: scope.workspaceId, projectId: scope.projectId,
          expectedMemberId: scope.memberId, focusCardId: card.id }),
      ]);
      if (!live.current) return;
      if (!allowed(current, scope) || current.agentId !== settings.agentId || current.revision !== settings.revision ||
        current.deputy?.id !== offer.assignmentId || current.assignmentRevision !== offer.assignmentRevision)
        throw Error(TEAM_ORDER_CHANGED);
      checkRunRecipient(offer, card, fresh);
      attempted = true;
      const link = await transmitRunOffer(offer);
      if (live.current) { setSent(link); setText(undefined); setOffer(undefined); onSent?.(); }
    } catch { if (live.current) { setLeft(attempted); setFailure(attempted ? t('unavailable') : plan('changed')); } }
    finally { sending.current = false; if (live.current) setBusy(false); }
  };
  if (sent) return <TeamRunSupplement workspaceId={scope.workspaceId} projectId={scope.projectId}
    expectedMemberId={scope.memberId} cardId={card.id} link={sent} />;
  if (text === undefined) return <button type="button" className="text-button team-run-write" disabled={disabled || offline}
    onClick={() => { setText(''); setFailure(''); }}><Send size={14} aria-hidden /> {t('manual')}</button>;
  return <section className="team-run-supplement manual" aria-label={t('manual')}>
    <strong>{t('title')} · <bdi>{card.title}</bdi></strong>
    <p><bdi>{card.memberRun?.actorName}</bdi> · {t('run')} #{card.memberRun?.runId.slice(0, 8)}</p>
    <p>{t('audience')} {t('noManager')}</p>
    {offer ? <p><strong><bdi>{offer.text}</bdi></strong></p>
      : <label>{plan('extra')}{initialText !== undefined
        ? <><textarea maxLength={240} rows={2} value={text} disabled={disabled}
          onChange={event => setText(event.currentTarget.value)} /><small>{text.length} / 240</small></>
        : <input maxLength={240} value={text} disabled={disabled}
          onChange={event => setText(event.currentTarget.value)} />}</label>}
    {failure && <p role="alert">{failure}</p>}
    <div>
      {offer ? <button className="primary-button small" type="button" disabled={disabled || offline || busy || !!failure}
        onClick={() => void check()}>{t('send')}</button>
      : <button className="secondary-button small" type="button" disabled={disabled || offline || !text.trim() || text.length > 240}
        onClick={() => { setLeft(false); setOffer(runOffer(scope, settings, card, text)); }}>{plan('preview')}</button>}
      {offer && !left && <button className="text-button" type="button" disabled={busy}
        onClick={() => { setOffer(undefined); setFailure(''); }}>{plan('edit')}</button>}
      <button className="text-button" type="button" disabled={busy}
        onClick={() => { setOffer(undefined); setText(undefined); }}>{plan('cancel')}</button>
    </div>
  </section>;
}
