import { useLayoutEffect, useRef, useState } from 'react';
import type { CollaborativeTeamBoard, TeamProjectMember } from '../../main/team-remote-client';
import type { FollowupOpinion, FollowupScope } from '../../shared/manager-followup';
import { reviewDestination, reviewRecipient, reviewTaskNotSent, type ReviewTaskPreview, type ReviewTaskReceipt,
  type ReviewTaskFields } from '../../shared/manager-review-task';
import type { CardPriority } from '../../shared/types';
import { boardLabels } from '../board-language';
import { useUiLanguage } from '../ui-language';
import { taskLabels } from './review-task-language';
import { followupLabels } from './manager-followup-language';
import { ReviewTaskSource } from './ReviewTaskSource';

type Props = {
  scope: FollowupScope; answer: FollowupOpinion; board: CollaborativeTeamBoard; members: TeamProjectMember[];
  editing: boolean; suspended: boolean; blocked: boolean; choose: (id?: string) => void; onOpenCard?: (cardId: string) => void;
};

const priorities: CardPriority[] = ['none', 'low', 'medium', 'high', 'urgent'];
const recipient = (m: TeamProjectMember) => JSON.stringify([m.id, m.displayName, m.roleRevision, m.profileRevision ?? 0]);
const destination = (column: CollaborativeTeamBoard['columns'][number]) => JSON.stringify([column.id, column.name]);

export function ManagerReviewTask({ scope, answer, board, members, editing, suspended, blocked, choose, onOpenCard }: Props) {
  const language = useUiLanguage();
  const t = taskLabels(language);
  const b = boardLabels(language);
  const [title, setTitle] = useState(() => (t('name') + ' · ' + answer.title).slice(0, 160));
  const [text, setText] = useState('');
  const [assignee, setAssignee] = useState('');
  const [column, setColumn] = useState('');
  const [priority, setPriority] = useState<CardPriority>('none');
  const [correction, setCorrection] = useState(false);
  const [date, setDate] = useState('');
  const [preview, setPreview] = useState<ReviewTaskPreview>();
  const [receipt, setReceipt] = useState<ReviewTaskReceipt>();
  const [notice, setNotice] = useState<'failed' | 'uncertain' | 'absent'>();
  const [busy, setBusy] = useState(false);
  const current = useRef(false);
  const waiting = useRef(false);
  useLayoutEffect(() => {
    current.current = true;
    return () => { current.current = false; };
  }, []);
  const sourceCard = board.cards.find(c => c.id === answer.cardId);
  const index = board.columns.findIndex(c => c.id === sourceCard?.columnId);
  const destinations = board.columns.filter((c, i) => i < index && !c.startsAgent && reviewDestination(c.name));
  const eligible = members.filter(reviewRecipient);
  const person = eligible.find(m => recipient(m) === assignee);
  const target = destinations.find(c => destination(c) === column);
  const linked = board.cards.find(card => card.reviewSource?.runId === answer.runId);
  const taskId = receipt?.cardId ?? linked?.id;
  const disabled = busy || blocked;
  const enabled = !!person && !!target && !!text.trim() && !!title.trim();
  const uncertain = notice === 'uncertain' || notice === 'absent';
  const generation = useRef(0);
  useLayoutEffect(() => {
    if (!suspended) return;
    ++generation.current;
    // Drop any unspent approval, retaining editable fields or an unresolved receipt.
    if (!uncertain && !waiting.current) setPreview(undefined);
  }, [suspended, uncertain]);

  async function send(action: 'prepare' | 'create' | 'status') {
    if (waiting.current || disabled || suspended || document.hidden) return;
    const token = generation.current;
    waiting.current = true;
    setBusy(true);
    try {
      if (action === 'prepare') {
        if (!target || !person || !enabled) return;
        const fields: ReviewTaskFields = { title: title.trim(), nextStep: text.trim(), priority, plannedDueDate: date || null,
          columnId: target.id, columnName: target.name, assigneeMemberId: person.id, assigneeName: person.displayName,
          roleRevision: person.roleRevision, profileRevision: person.profileRevision ?? 0 };
        const value = await window.studio.managerReviewTask({ ...scope, action, runId: answer.runId, fields });
        if (value?.action !== 'preview' || value.source.runId !== answer.runId || value.source.cardId !== answer.cardId ||
          value.source.sequence !== answer.sequence || value.source.revision !== answer.revision ||
          value.source.grouped !== answer.grouped || value.source.occurredAt !== answer.occurredAt ||
          JSON.stringify(fields) !== JSON.stringify(value.fields)) throw Error();
        if (current.current && generation.current === token) { setPreview(value); setNotice(undefined); }
        return;
      }
      if (!preview || (action === 'create' && (!enabled || uncertain))) return;
      const result = await window.studio.managerReviewTask(action === 'create'
        ? { ...scope, action, approval: preview.approval, confirmed: true }
        : { ...scope, action, mutationId: preview.mutationId });
      if (!current.current) return;
      if (action === 'status' && result === null) { setNotice('absent'); return; }
      if (result?.action !== 'created' || result.mutationId !== preview.mutationId || result.projectId !== scope.projectId ||
        JSON.stringify(result.source) !== JSON.stringify(preview.source)) throw Error();
      setReceipt(result); setNotice(undefined); setPreview(undefined); choose();
    } catch (error) {
      if (current.current) {
        if (action === 'create' && String(error).includes(reviewTaskNotSent)) {
          setPreview(undefined); setNotice('failed');
        } else setNotice(action === 'prepare' ? 'failed' : 'uncertain');
      }
    } finally { waiting.current = false; if (current.current) setBusy(false); }
  }

  if (suspended) return null;
  if (!editing && taskId) return <div className="device-manager-actions">
    <strong role="status">{t('created')}{receipt && person && <> · <bdi>{person.displayName}</bdi></>}</strong>
    {correction && receipt && <small>{t('recheckHint')}</small>}
    {onOpenCard && <button className="text-button" type="button" disabled={disabled}
      onClick={() => onOpenCard(taskId)}>{t('open')} · <bdi>{linked?.title ?? title.trim()}</bdi></button>}
  </div>;
  if (sourceCard?.reviewSource || answer.recheckOf) return null;
  if (!board.supportsReviewTasks || typeof window.studio.managerReviewTask !== 'function') return <small>{t('legacy')}</small>;
  if (!editing) return !destinations.length || !eligible.length ? <small>{t('unavailable')}</small>
    : <div className="device-manager-actions"><button className="secondary-button small" type="button" disabled={disabled} onClick={() => {
      setColumn(destination(destinations[0]!)); choose(answer.runId);
    }}>{t('draft')}</button>
      <button className="text-button" type="button" disabled={disabled} onClick={() => {
        setCorrection(true);
        setTitle([t('repair'), followupLabels(language)(answer.focus), answer.title].join(' · ').slice(0, 160));
        setText(t(answer.focus));
        setColumn(destination(destinations[0]!)); choose(answer.runId);
      }}>{t('correction')}</button>
    </div>;
  const edit = () => { setPreview(undefined); setNotice(undefined); };
  const cancel = () => {
    edit(); setCorrection(false); setText(''); setDate(''); setPriority('none'); setAssignee('');
    setTitle((t('name') + ' · ' + answer.title).slice(0, 160)); choose();
  };
  return <section className="manager-review-task" aria-label={t('name')}>
    {preview ? <>
      <strong>{t('preview')}</strong>
      <p><bdi>{preview.fields.title}</bdi></p>
      <p>{b('nextStep')} · <bdi>{preview.fields.nextStep}</bdi></p>
      <p>{t('assign')} · <bdi>{preview.fields.assigneeName}</bdi> · #{preview.fields.assigneeMemberId.slice(0, 8)}</p>
      <p>{b('column')} · <bdi>{preview.fields.columnName}</bdi> · {b('priority')} · {b(preview.fields.priority)}
        {preview.fields.plannedDueDate && ' · ' + b('due') + ' · ' + preview.fields.plannedDueDate}</p>
      <ReviewTaskSource board={board} source={preview.source} />
      <p>{t('audience')}</p>
      {!enabled && !uncertain && <p role="status">{t('failed')}</p>}
    </> : <>
      <p>{t('private')}</p>
      <label>{t('title')}<input value={title} maxLength={160} disabled={disabled} dir="auto"
        onChange={event => setTitle(event.target.value)} /></label>
      <label>{b('nextStep')}<textarea value={text} rows={2} maxLength={240} disabled={disabled} dir="auto"
        onChange={event => setText(event.target.value)} /></label>
      {!text && answer.question.length <= 240 && <button type="button" className="text-button" disabled={disabled}
        onClick={() => setText(answer.question)}>{t('copy')}</button>}
      <div className="review-task-fields">
        <label>{t('assign')}<select value={person ? assignee : ''} disabled={disabled} onChange={e => setAssignee(e.target.value)}>
          <option value="">{b('select')}</option>
          {eligible.map(m => <option key={m.id} value={recipient(m)}>{m.displayName} · #{m.id.slice(0, 8)}</option>)}
        </select></label>
        <label>{b('column')}<select value={target ? column : ''} disabled={disabled} onChange={e => setColumn(e.target.value)}>
          <option value="">{b('select')}</option>
          {destinations.map(c => <option key={c.id} value={destination(c)}>{c.name}</option>)}
        </select></label>
        <label>{b('priority')}<select value={priority} disabled={disabled} onChange={e => setPriority(e.target.value as CardPriority)}>
          {priorities.map(value => <option key={value} value={value}>{b(value)}</option>)}
        </select></label>
        <label>{b('due')}<input value={date} type="date" disabled={disabled} onChange={e => setDate(e.target.value)} /></label>
      </div>
    </>}
    {busy ? <p role="status">{t('pending')}</p> : notice && <p role="status">{t(notice)}</p>}
    <div className="device-manager-actions">
      {!preview ? <button className="secondary-button small" type="button" disabled={disabled || !enabled}
        onClick={() => void send('prepare')}>{t('preview')}</button>
        : uncertain ? <button className="secondary-button small" type="button" disabled={disabled}
          onClick={() => void send('status')}>{t('lookup')}</button>
          : <button className="primary-button small" type="button" disabled={disabled || !enabled}
            onClick={() => void send('create')}>{t('confirm')}</button>}
      {preview && notice !== 'uncertain' && <button className="text-button" type="button" disabled={disabled}
        onClick={edit}>{t('edit')}</button>}
      <button className="text-button" type="button" disabled={disabled} onClick={cancel}>{b('cancel')}</button>
    </div>
  </section>;
}
