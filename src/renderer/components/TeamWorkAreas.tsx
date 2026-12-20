import { useEffect, useState } from 'react';
import { Handshake } from 'lucide-react';
import type { CollaborativeTeamBoard } from '../../main/team-remote-client';
import { AREA_LIMIT, workAreas, workDurations, workReasons, type AreaCommand, type AreaList, type AreaRequest,
  type TeamWorkAreas, type WorkArea, type WorkDuration, type WorkReason } from '../../shared/team-work-areas';
import { obviousTerminalColumnName } from '../../shared/review-destination';
import { areaConflict, currentAreaCard } from '../team-work-areas';
import { languageLocale, type LanguagePreference } from '../language';
import { areaText } from './team-work-area-language';
import './team-work-areas.css';

type Board = CollaborativeTeamBoard;
type Card = Board['cards'][number];
type Props = {
  data: TeamWorkAreas;
  board: Board;
  card?: Card;
  language: LanguagePreference;
  manage: boolean;
  request?: boolean;
  disabled?: boolean;
  openCard?: (id: string) => void;
  changed: (next: TeamWorkAreas, message: string) => void;
};

function stamp(language: LanguagePreference, ms: number) {
  return new Date(ms).toLocaleString(languageLocale(language), { dateStyle: 'short', timeStyle: 'short' });
}

/** All changes have a visible preview. Role and state are verified again in the coordinator transaction. */
export function TeamAreaPanel(props: Props) {
  const { card, data, board, language, disabled, openCard, changed } = props;
  const t = areaText(language);
  const scope = { projectId: data.projectId, workspaceId: data.workspaceId, expectedMemberId: data.memberId };
  const [area, setArea] = useState<WorkArea>('dependencies');
  const [reason, setReason] = useState<WorkReason>('change');
  const [pending, setPending] = useState<AreaCommand>();
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const canManage = props.manage && data.canManage;
  const canRequest = props.request && data.canRequest;
  const own = (row: AreaRequest) => row.mine && data.canRequest && props.request !== false;
  const active = board.projectPauseState === 'active';
  const display = data.lists.find(list => list.area === area)!;
  const now = Math.max(Date.now(), data.observedAt);
  const lists = data.lists.map(list => ({ ...list, requests: list.requests.filter(row =>
    row.startsAt !== null || row.expiresAt > now) }));
  const present = lists.filter(list => list.requests.length);
  const conflicts = present.filter(list => areaConflict(list, board, language, canManage, now));
  const concern = card && conflicts.find(list => list.requests.some(item => item.cardId === card.id));
  const mayAsk = card && active && canRequest && !card.completedAt && board.columns.some(c =>
    c.id === card.columnId && !obviousTerminalColumnName(c.name));
  const [expanded, setExpanded] = useState<boolean>();
  const preview = pending && lists.find(list => list.area === pending.area);
  const selected = pending && board.cards.find(c => c.id === pending.cardId);
  const source = pending && pending.action !== 'request' && preview?.requests.find(row => row.id === pending.requestId);
  const stale = !!pending && (pending.expectedRevision !== preview?.revision ||
    (pending.action === 'request' ? !mayAsk || card?.id !== pending.cardId || card.revision !== pending.cardRevision
      : !source || (pending.action === 'coordinate' && (!active || !canManage || !currentAreaCard(board, source))) ||
      (pending.action === 'dismiss' && !canManage) || (pending.action === 'withdraw' && !own(source)) ||
      (pending.action === 'release' && !own(source) && !canManage)));
  const lock = saving || !!disabled || typeof window.studio.changeTeamWorkArea !== 'function';

  function prepare(list: AreaList, row: AreaRequest, action: 'coordinate' | 'dismiss' | 'withdraw' | 'release') {
    const context = { ...scope, expectedRevision: list.revision, area: list.area, cardId: row.cardId,
      cardRevision: row.cardRevision, requestId: row.id, confirmed: true as const };
    setFailed(false);
    setPending(action === 'coordinate' ? { ...context, action, hours: 1 } : { ...context, action });
  }
  async function submit() {
    if (!pending || stale || lock || failed) return;
    setSaving(true);
    try {
      const result = await window.studio.changeTeamWorkArea(pending);
      setPending(undefined);
      changed(result, t('saved') + ' · ' + t(pending.area));
    } catch { setFailed(true); }
    finally { setSaving(false); }
  }
  if (!present.length && !mayAsk && !pending) return null;
  const label = (id: string, title?: string) => <bdi>{title ?? t('unavailable')} · #{id.slice(0, 6)}</bdi>;
  return <details className="team-work-areas" open={expanded ?? (!card && conflicts.length > 0)}
    onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary><Handshake size={15} aria-hidden /> {t('title')}
      {concern ? ' · ' + t(concern.area) + ' · ' + t('notice') : present.length ? ' · ' + present.map(list => t(list.area)).join(', ') : ''}</summary>
    <p>{t('hint')}</p>
    {pending ? <div className="team-area-confirm" aria-live="polite">
      <strong>{t(pending.action)} · {t(pending.area)} · {label(pending.cardId, selected?.title)}</strong>
      {pending.action === 'request' && <p>{t(pending.reason)} · {t('share')}</p>}
      {source && <p>{t(source.reason)} · {t(source.state)}</p>}
      {pending.action === 'coordinate' && <label>{t('duration')}
        <select value={pending.hours} disabled={lock || stale || failed} onChange={event => {
          const hours = Number(event.target.value) as WorkDuration;
          setPending({ ...pending, hours });
        }}>{workDurations.map(hours => <option key={hours} value={hours}>{hours} {t('hours')}</option>)}</select>
      </label>}
      {(stale || failed) && <p role="alert">{failed ? t('error') : t('stale')}</p>}
      <div className="team-area-actions">
        <button type="button" className="primary-button small" disabled={lock || stale || failed} onClick={() => void submit()}>{t('confirm')}</button>
        <button type="button" className="text-button" disabled={saving} onClick={() => { setPending(undefined); setFailed(false); }}>{t('cancel')}</button>
      </div>
    </div> : <>
      {present.map(list => {
        const assignment = list.requests.some(row => row.startsAt !== null);
        const issue = areaConflict(list, board, language, canManage, now);
        return <div key={list.area} className="team-area-list">
          <strong>{t(list.area)}</strong>
          {issue && <p>{t('notice')} {issue.next}</p>}
          {list.requests.map(row => {
            const target = board.cards.find(c => c.id === row.cardId);
            const current = currentAreaCard(board, row);
            const stage = row.state === 'coordinating' && row.expiresAt <= now ? 'expired' :
              row.state === 'coordinating' && target && !current ? 'review' : row.state;
            const canAssign = canManage && active && !assignment && current && stage === 'requested';
            const remove = row.startsAt !== null ? canManage || own(row) ? 'release' : undefined :
              own(row) ? 'withdraw' : canManage ? 'dismiss' : undefined;
            const name = label(row.cardId, target?.title);
            return <div key={row.id} className="team-area-row">
              <div>{openCard && target && target.id !== card?.id
                ? <button type="button" className="text-button" disabled={disabled} onClick={() => openCard(target.id)}>{name}</button>
                : name} · {t(row.reason)}
                <p>{t(stage)} · {stamp(language, row.startsAt ?? row.requestedAt)} – {stamp(language, row.expiresAt)}</p>
              </div>
              <div className="team-area-actions">
                {canAssign && <button className="text-button" type="button" disabled={lock} onClick={() => prepare(list, row, 'coordinate')}>
                  {t('coordinate')}</button>}
                {remove && <button className="text-button" type="button" disabled={lock} onClick={() => prepare(list, row, remove)}>
                  {t(remove)}</button>}
              </div>
            </div>;
          })}
        </div>;
      })}
      {mayAsk && <div className="team-area-actions">
        <label>{t('area')}<select value={area} disabled={lock} onChange={event => setArea(event.target.value as WorkArea)}>
          {workAreas.map(value => <option key={value} value={value}>{t(value)}</option>)}</select></label>
        <label>{t('reason')}<select value={reason} disabled={lock} onChange={event => setReason(event.target.value as WorkReason)}>
          {workReasons.map(value => <option key={value} value={value}>{t(value)}</option>)}</select></label>
        {display.requests.length >= AREA_LIMIT ? <p>{t('limit')}</p> : <button type="button" className="secondary-button small"
          disabled={lock || display.requests.some(row => row.cardId === card.id)}
          onClick={() => setPending({ ...scope, area, action: 'request', cardId: card.id, cardRevision: card.revision,
            confirmed: true, reason, expectedRevision: display.revision })}>{t('request')}</button>}
      </div>}
    </>}
  </details>;
}

/** Update only the presentation when a displayed request expires between normal authorized reads. */
export function useAreaExpiry(data?: TeamWorkAreas) {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const now = Date.now();
    const next = data?.lists.flatMap(list => list.requests.map(row => row.expiresAt)).filter(at => at > now).sort((a, b) => a - b)[0];
    if (!next) return;
    const id = window.setTimeout(() => setTick(value => value + 1), Math.min(next - now + 1, 86_400_000));
    return () => window.clearTimeout(id);
  }, [data, tick]);
  return tick;
}

export function AreaStartNotice({ data, board, card, language }: Pick<Props, 'data' | 'board' | 'language'> & { card: Card }) {
  const issues = data.lists.flatMap(list => {
    const issue = areaConflict(list, board, language, data.canManage);
    return issue?.cards.some(c => c.id === card.id) ? [issue] : [];
  });
  const first = issues[0];
  return first ? <p className="team-area-notice" role="note"><Handshake size={15} aria-hidden />{' '}
    {issues.map(item => item.title).join(' ')} {first.reason} {first.next}</p> : null;
}
