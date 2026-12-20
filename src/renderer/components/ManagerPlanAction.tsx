import { useLayoutEffect, useRef, useState } from 'react';
import type { CollaborativeTeamBoard } from '../../main/team-remote-client';
import type { DeviceManagerAnswer, DeviceManagerScope, DeviceManagerSettings } from '../../shared/device-manager';
import { obviousTerminalColumnName } from '../../shared/review-destination';
import { TEAM_ORDER_CHANGED, TEAM_ORDER_INVALID, TEAM_ORDER_LOCKED, type TeamCardBefore } from '../../shared/team-run-order';
import { TeamJointReview } from './TeamJointResults';
import { managerPlanLabels } from './manager-plan-language';
import { liveSupplement, type SupplementAction, type SupplementLink } from '../../shared/team-run-supplement';
import { supplementLabels } from './team-run-supplement-language';
import { TeamRunSupplement } from './TeamRunSupplement';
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
  | { kind: 'live'; command: Extract<SupplementAction, { action: 'offer' }> }
  | { kind: 'supplement'; command: Parameters<typeof window.studio.proposeTeamCardPlanning>[0] };
const hidden = '[Sensitive planning text hidden]';
const safeColumns = (board: CollaborativeTeamBoard) => board.columns.filter(column =>
  !column.startsAgent && !obviousTerminalColumnName(column.name));
const occupied = (card: Card) => !!(card.memberRun || card.runningSince);

/** Only the current private answer can prepare a change. The historical transcript stays display-only. */
export function ManagerPlanAction({ scope, settings, answer, board, topicCardId, disabled, onEditing, onOpenCard }: Props) {
  const t = managerPlanLabels(useUiLanguage());
  const s = supplementLabels(useUiLanguage());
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
  const [live, setLive] = useState(false);
  const [sentRun, setSentRun] = useState<{ cardId: string; link: SupplementLink }>();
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
  const canSend = !!(target && typeof window.studio.teamRunSupplement === 'function' &&
    liveSupplement(target, board.observedAt) && board.queueState !== 'running');
  const canCheck = typeof window.studio.teamJointOverview === 'function' && groups.size > 0;
  if ((!canCheck && !(candidates.length && (canInsert || canPropose))) || !settings) return null;
  const before = kind === 'before';
  const blocked = disabled || busy || board.projectPauseState !== 'active';
  const next = [target?.nextStep, text.trim()].filter(Boolean).join(' · ');
  const lock = !target || (before
    ? (!canInsert || !column || occupied(target) || board.queueState === 'running'
      || obviousTerminalColumnName(board.columns.find(item => item.id === target.columnId)?.name ?? ''))
    : live ? !canSend || text.trim().length > 240 : (!canPropose || target.nextStep === hidden || target.planningArea === hidden));

  function choose(action: Kind | null) {
    setLive(false);
    setKind(action); setReview(undefined); setNotice(''); setUncertain(false);
    if (needsChoice) setCardId('');
    setText(action && suggested?.kind === action ? suggested.text : '');
    setReason(t('rationale'));
  }

  function prepare() {
    if (!kind || blocked || lock || !target || !text.trim() || (!before && !live && (next.length > 240 || !reason.trim()))) return;
    setNotice('');
    if (live) {
      if (!settings || !target.memberRun || !canSend) return;
      setReview({ kind: 'live', command: { workspaceId, projectId, expectedMemberId: memberId, cardId: target.id,
        runId: target.memberRun.runId, actorId: target.memberRun.actorId, revision: target.revision,
        action: 'offer', requestId: crypto.randomUUID(), confirmed: true, text: text.trim(),
        ...(settings.deputy && { assignmentId: settings.deputy.id, assignmentRevision: settings.assignmentRevision }) } });
      return;
    }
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
      } else if (review.kind === 'live') {
        const command = review.command;
        if (!liveSupplement(card, fresh.observedAt) || fresh.queueState === 'running' ||
          card.memberRun?.runId !== command.runId || card.memberRun.actorId !== command.actorId ||
          card.memberRun.actorName !== target.memberRun?.actorName) throw Error(TEAM_ORDER_CHANGED);
        sent = true;
        const result = await window.studio.teamRunSupplement(command);
        if (result.runId !== command.runId || result.requestId !== command.requestId || result.text !== command.text ||
          result.actorId !== command.actorId || result.senderId !== memberId || result.cardId !== target.id) throw Error();
        if (alive.current) setSentRun({ cardId: target.id, link: { runId: result.runId, state: result.state } });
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
    {sentRun ? <>
      <TeamRunSupplement workspaceId={workspaceId} projectId={projectId} expectedMemberId={memberId}
        cardId={sentRun.cardId} link={board.cards.find(item => item.id === sentRun.cardId && item.supplement?.runId === sentRun.link.runId &&
          item.supplement.state !== 'available')?.supplement ?? sentRun.link} />
      {onOpenCard && <button type="button" className="text-button" onClick={() => onOpenCard(sentRun.cardId)}>{t('open')}</button>}
    </> : receipt ? <div role="status"><strong>{receipt.card ? t('created') : t('pending')} · #{receipt.id.slice(0, 8)}</strong>
      {receipt.card && onOpenCard && <button type="button" className="text-button" onClick={() => onOpenCard(receipt.id)}>{t('open')}</button>}
    </div> : !kind ? <div className="device-manager-actions">
      {candidates.length > 0 && canInsert && <button type="button" className="text-button" disabled={blocked}
        onClick={() => choose('before')}>{t('before')}</button>}
      {candidates.length > 0 && canPropose && <button type="button" className="text-button" disabled={blocked}
        onClick={() => choose('supplement')}>{t('supplement')}</button>}
    </div> : <>
      <strong>{live ? s('title') : review ? t('visible') : t('heading')} · {t(kind)}</strong>
      {needsChoice && !target && <p role="status">{t('clarify')}</p>}
      <label>{t('target')}<select value={cardId} disabled={blocked || !!review} onChange={event => {
        setCardId(event.target.value); setLive(false); setNotice('');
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
      {!before && (canSend || live) && <label className="run-supplement-choice">
        <input type="checkbox" checked={live} disabled={blocked || !!review}
          onChange={event => { setLive(event.target.checked); setNotice(''); }} />
        <span>{s('direct')} · <bdi>{target?.memberRun?.actorName}</bdi> · {s('run')} #{target?.memberRun?.runId.slice(0, 8)}</span>
      </label>}
      {!before && !live && target?.planningArea && <p>{t('area')} · <bdi>{target.planningArea}</bdi></p>}
      {!before && !live && target?.nextStep && !review && <p>{t('current')} · <bdi>{target.nextStep}</bdi></p>}
      {review ? <p><strong><bdi>{review.kind === 'before' ? review.command.title :
        review.kind === 'live' ? review.command.text : review.command.nextStep}</bdi></strong></p>
        : <label>{before ? t('title') : t('extra')}<input value={text} maxLength={before ? 160 : 240} disabled={blocked}
          onChange={event => setText(event.target.value)} /></label>}
      {!before && !live && <label>{t('reason')}<input disabled={blocked || !!review} value={reason} maxLength={500}
        onChange={event => setReason(event.target.value)} /></label>}
      {target && lock ? <p role="alert">{t('locked')}</p> : before && target
        ? <p><bdi>{target.title}</bdi> {t('effect')}</p>
        : live ? <p>{s('audience')}</p> : !before && <p>{t('hint')} {!review && <span>{next.length} / 240</span>}</p>}
      {review && !live && <p>{t('privacy')}</p>}
      <div className="device-manager-actions">
        {!review ? <button className="secondary-button small" type="button" disabled={blocked || lock || !text.trim() ||
          (!before && !live && (!reason.trim() || next.length > 240))} onClick={prepare}>{t('preview')}</button>
          : <button className="primary-button small" type="button" disabled={blocked || lock || (uncertain && before)}
            onClick={() => void submit()}>{live ? s('send') : before ? t('confirm') : t('submit')}</button>}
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
