import { useLayoutEffect, useRef, useState } from 'react';
import type { CollaborativeTeamBoard } from '../../main/team-remote-client';
import type { DeviceManagerAnswer, DeviceManagerScope, DeviceManagerSettings } from '../../shared/device-manager';
import { obviousTerminalColumnName } from '../../shared/review-destination';
import { TEAM_ORDER_CHANGED, TEAM_ORDER_INVALID, TEAM_ORDER_LOCKED, type TeamCardBefore } from '../../shared/team-run-order';
import { TeamJointReview } from './TeamJointResults';
import { managerPlanLabels } from './manager-plan-language';
import { useUiLanguage } from '../ui-language';

type Props = {
  scope: DeviceManagerScope;
  settings: DeviceManagerSettings | null;
  answer: DeviceManagerAnswer;
  board: CollaborativeTeamBoard;
  disabled: boolean;
  topicCardId?: string | null;
  onEditing: (value: boolean) => void;
  onOpenCard?: (id: string) => void;
};
type Card = CollaborativeTeamBoard['cards'][number];
type Kind = 'before' | 'supplement';
type Change = { kind: 'before'; command: TeamCardBefore }
  | { kind: 'supplement'; command: Parameters<typeof window.studio.proposeTeamCardPlanning>[0] };
const hidden = '[Sensitive planning text hidden]';
const safeColumns = (board: CollaborativeTeamBoard) => board.columns.filter(column =>
  !column.startsAgent && !obviousTerminalColumnName(column.name));
const occupied = (card: Card) => !!(card.memberRun || card.runningSince);

/** Only the current private answer can prepare a change. The historical transcript stays display-only. */
export function ManagerPlanAction({ scope, settings, answer, board, topicCardId, disabled, onEditing, onOpenCard }: Props) {
  const t = managerPlanLabels(useUiLanguage());
  const referenced = board.cards.filter(card => answer.references.includes(card.id));
  const choices = answer.targetChoices;
  const needsChoice = !topicCardId && (!!choices || board.truncated || answer.references.length !== 1);
  const available = choices ? board.cards.filter(card =>
    choices.some(choice => choice.cardId === card.id && choice.revision === card.revision)) : referenced;
  const candidates = available.filter(card => (!topicCardId || card.id === topicCardId) && !card.completedAt);
  const draft = answer.draft;
  const suggested = draft && candidates.length && ((needsChoice && !draft.cardId) ||
    candidates.some(card => card.id === draft.cardId && card.revision === draft.revision)) ? draft : undefined;
  const [kind, setKind] = useState<Kind | null>(suggested?.kind ?? null);
  const [cardId, setCardId] = useState(!needsChoice && candidates.length === 1 ? candidates[0]!.id : '');
  const [columnId, setColumnId] = useState(safeColumns(board)[0]?.id ?? '');
  const [text, setText] = useState(suggested?.text ?? '');
  const [reason, setReason] = useState(t('rationale'));
  const [review, setReview] = useState<Change>();
  const [joint, setJoint] = useState<string>();
  const [notice, setNotice] = useState('');
  const [receipt, setReceipt] = useState<{ id: string; card: boolean }>();
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const alive = useRef(true);
  const writing = useRef(false);
  const target = candidates.find(card => card.id === cardId);
  const column = safeColumns(board).find(item => item.id === columnId);
  const { workspaceId, projectId, memberId } = scope;
  const groups = new Map(referenced.flatMap(card => card.coordination ? [[card.coordination.id, card.title] as const] : []));
  const active = !!(kind || joint);
  useLayoutEffect(() => {
    alive.current = true;
    onEditing(active);
    return () => { alive.current = false; onEditing(false); };
  }, [active, onEditing]);

  const canInsert = typeof window.studio.insertTeamCardBefore === 'function';
  const canPropose = typeof window.studio.proposeTeamCardPlanning === 'function';
  const canCheck = typeof window.studio.teamJointOverview === 'function' && groups.size > 0;
  if ((!canCheck && !(candidates.length && (canInsert || canPropose))) || !settings) return null;
  const before = kind === 'before';
  const blocked = disabled || busy || board.projectPauseState !== 'active';
  const next = [target?.nextStep, text.trim()].filter(Boolean).join(' · ');
  const lock = !target || (before
    ? (!canInsert || !column || occupied(target) || board.queueState === 'running'
      || obviousTerminalColumnName(board.columns.find(item => item.id === target.columnId)?.name ?? ''))
    : (!canPropose || target.nextStep === hidden || target.planningArea === hidden));

  function choose(action: Kind | null) {
    setKind(action); setReview(undefined); setNotice(''); setUncertain(false);
    if (needsChoice) setCardId('');
    setText(action && suggested?.kind === action ? suggested.text : '');
    setReason(t('rationale'));
  }

  function prepare() {
    if (!kind || blocked || lock || !target || !text.trim() || (!before && (next.length > 240 || !reason.trim()))) return;
    setNotice('');
    const shared = { workspaceId, projectId, expectedMemberId: memberId, mutationId: crypto.randomUUID() };
    setReview(before
      ? { kind, command: { ...shared, childCardId: target.id, expectedChildRevision: target.revision,
        title: text.trim(), columnId, confirmed: true } }
      : { kind, command: { ...shared, cardId: target.id, baseRevision: target.revision,
        planningArea: target.planningArea, nextStep: next, rationale: reason.trim() } });
  }

  async function submit() {
    if (!settings || !review || blocked || writing.current || !target || lock) return;
    writing.current = true;
    setBusy(true); setNotice('');
    let sent = false;
    try {
      const [current, fresh] = await Promise.all([
        window.studio.deviceManagerSettings(scope),
        window.studio.teamBoard({ workspaceId, projectId, expectedMemberId: memberId, focusCardId: target.id }),
      ]);
      const card = fresh.cards.find(item => item.id === target.id);
      if (!alive.current) return;
      if (current.workspaceId !== workspaceId || current.projectId !== projectId || current.memberId !== memberId ||
        current.agentId !== settings.agentId || current.revision !== settings.revision || current.deputy?.id !== settings.deputy?.id ||
        current.assignmentRevision !== settings.assignmentRevision ||
        !card || card.revision !== target.revision || card.title !== target.title || card.columnId !== target.columnId ||
        card.completedAt || card.planningArea !== target.planningArea || card.nextStep !== target.nextStep ||
        fresh.projectPauseState !== 'active') throw Error(TEAM_ORDER_CHANGED);
      if (review.kind === 'before') {
        if (occupied(card) || fresh.queueState === 'running' ||
          !safeColumns(fresh).some(item => item.id === column?.id && item.name === column.name)) throw Error(TEAM_ORDER_LOCKED);
        sent = true;
        const command = review.command;
        const result = await window.studio.insertTeamCardBefore(command);
        if (result.childCardId !== command.childCardId || result.action !== 'add' || !result.prerequisiteCardId ||
          result.revision !== command.expectedChildRevision + 1) throw Error();
        await window.studio.acknowledgeTeamCardCreate({ workspaceId, projectId,
          mutationId: command.mutationId, cardId: result.prerequisiteCardId });
        if (alive.current) setReceipt({ id: result.prerequisiteCardId, card: true });
      } else {
        sent = true;
        const command = review.command;
        const { request } = await window.studio.proposeTeamCardPlanning(command);
        if (!request.id || request.projectId !== projectId || request.authorId !== memberId ||
          request.cardId !== command.cardId || request.baseRevision !== command.baseRevision ||
          request.nextStep !== command.nextStep || request.planningArea !== command.planningArea ||
          request.rationale !== command.rationale || request.sourceMessageId || request.sourceManagerReplyId) throw Error();
        if (alive.current) setReceipt({ id: request.id, card: false });
      }
      if (alive.current) choose(null);
    } catch (error) {
      if (!alive.current) return;
      const message = String(error);
      const rejected = [TEAM_ORDER_CHANGED, TEAM_ORDER_LOCKED, TEAM_ORDER_INVALID, 'HTTP 404', 'HTTP 405'].some(x => message.includes(x));
      const unknown = sent && !rejected;
      setUncertain(unknown);
      setNotice(unknown ? (before ? t('recovery') : t('uncertain'))
        : /HTTP 40[45]/.test(message) ? t('upgrade') : t('changed'));
    } finally { writing.current = false; if (alive.current) setBusy(false); }
  }

  return <section className="manager-plan-action" aria-label={t('heading')}>
    {receipt ? <div role="status"><strong>{receipt.card ? t('created') : t('pending')} · #{receipt.id.slice(0, 8)}</strong>
      {receipt.card && onOpenCard && <button type="button" className="text-button" onClick={() => onOpenCard(receipt.id)}>{t('open')}</button>}
    </div> : !kind ? <div className="device-manager-actions">
      {candidates.length > 0 && canInsert && <button type="button" className="text-button" disabled={blocked}
        onClick={() => choose('before')}>{t('before')}</button>}
      {candidates.length > 0 && canPropose && <button type="button" className="text-button" disabled={blocked}
        onClick={() => choose('supplement')}>{t('supplement')}</button>}
    </div> : <>
      <strong>{review ? t('visible') : t('heading')} · {t(kind)}</strong>
      {needsChoice && !target && <p role="status">{t('clarify')}</p>}
      <label>{t('target')}<select value={cardId} disabled={blocked || !!review} onChange={event => {
        setCardId(event.target.value); setNotice('');
      }}>
        <option value="" disabled>{t('pick')}</option>
        {candidates.map(card => {
          const short = card.id.slice(0, 6);
          const id = candidates.some(item => item.id !== card.id && item.id.startsWith(short)) ? card.id : short;
          return <option key={card.id} value={card.id}>{card.title} · {board.columns.find(c => c.id === card.columnId)?.name} · #{id}</option>;
        })}
      </select></label>
      {before && <label>{t('column')}<select value={columnId} disabled={blocked || !!review}
        onChange={event => setColumnId(event.target.value)}>
        {safeColumns(board).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>}
      {!before && target?.planningArea && <p>{t('area')} · <bdi>{target.planningArea}</bdi></p>}
      {!before && target?.nextStep && !review && <p>{t('current')} · <bdi>{target.nextStep}</bdi></p>}
      {review ? <p><strong><bdi>{review.kind === 'before' ? review.command.title : review.command.nextStep}</bdi></strong></p>
        : <label>{before ? t('title') : t('extra')}<input value={text} maxLength={before ? 160 : 240} disabled={blocked}
          onChange={event => setText(event.target.value)} /></label>}
      {!before && <label>{t('reason')}<input disabled={blocked || !!review} value={reason} maxLength={500}
        onChange={event => setReason(event.target.value)} /></label>}
      {target && lock ? <p role="alert">{t('locked')}</p> : before && target
        ? <p><bdi>{target.title}</bdi> {t('effect')}</p>
        : !before && <p>{t('hint')} {!review && <span>{next.length} / 240</span>}</p>}
      {review && <p>{t('privacy')}</p>}
      <div className="device-manager-actions">
        {!review ? <button className="secondary-button small" type="button" disabled={blocked || lock || !text.trim() ||
          (!before && (!reason.trim() || next.length > 240))} onClick={prepare}>{t('preview')}</button>
          : <button className="primary-button small" type="button" disabled={blocked || lock || (uncertain && before)}
            onClick={() => void submit()}>{before ? t('confirm') : t('submit')}</button>}
        {review && !uncertain && <button type="button" className="text-button" disabled={busy}
          onClick={() => { setReview(undefined); setNotice(''); }}>{t('edit')}</button>}
        <button type="button" className="text-button" disabled={busy} onClick={() => choose(null)}>{t('cancel')}</button>
      </div>
      {notice && <p role="alert">{notice}</p>}
    </>}
    {canCheck && !kind && <div className="device-manager-actions">{[...groups].map(([id, title]) =>
      <button key={id} type="button" className="text-button" aria-haspopup="dialog" disabled={blocked}
        onClick={() => setJoint(id)}>{t('results')} · <bdi>{title}</bdi></button>)}</div>}
    {joint && groups.has(joint) && <TeamJointReview {...scope} board={board} groupId={joint} members={null}
      close={() => setJoint(undefined)} onCard={onOpenCard && (id => { setJoint(undefined); onOpenCard(id); })} />}
  </section>;
}
