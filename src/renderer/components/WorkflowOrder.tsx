import { useId, useLayoutEffect, useRef, useState } from 'react';
import { ArrowRight, Check, Clock3, Unlink2 } from 'lucide-react';
import type { LanguagePreference } from '../language';
import { boardLabels } from '../board-language';
import { TEAM_ORDER_CHANGED, TEAM_ORDER_DENIED, TEAM_ORDER_LOCKED } from '../../shared/team-run-order';
import { workflowLabels } from './workflow-language';
import { linkLabels } from './workflow-link-language';
import './workflow-card-link.css';

type CardRef = { id: string; title: string; updatedAt?: string; revision?: number };
export type OrderRow<T extends CardRef> = {
  first: T; next: T; revision: number; removable: boolean;
  status?: { blocked: boolean; detail: string; source: string };
};
interface Props<T extends CardRef> {
  language: LanguagePreference; rows: OrderRow<T>[]; locked: boolean;
  onOpen?: (id: string) => void; onRemove?: (row: OrderRow<T>, request: string) => Promise<void>;
  onDenied?: () => void; onEditing?: (editing: boolean) => void; onSaving?: (saving: boolean) => void;
  registerLeaveGuard?: (guard: () => boolean) => () => void;
}
const pair = (row: OrderRow<CardRef>) => [row.first.id, row.next.id].join('/');
const stamp = (row: OrderRow<CardRef>) => JSON.stringify([row.revision, row.first.id, row.first.title,
  row.first.revision ?? row.first.updatedAt, row.next.id, row.next.title, row.next.revision ?? row.next.updatedAt]);

/** One row per edge. A card may have other prerequisites, so an individual check never implies readiness. */
export function WorkflowOrder<T extends CardRef>({ language, rows, locked, onOpen, onRemove,
  onEditing, onSaving, onDenied, registerLeaveGuard }: Props<T>) {
  const t = linkLabels(language), w = workflowLabels(language), b = boardLabels(language);
  const [picked, setPicked] = useState<{ row: OrderRow<T>; request: string }>();
  const [error, setError] = useState('');
  const listId = useId();
  const [more, expand] = useState(false);
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  const latest = picked && rows.find(row => pair(row) === pair(picked.row));
  const stale = picked && (!latest?.removable || stamp(latest) !== stamp(picked.row));
  useLayoutEffect(() => registerLeaveGuard?.(() => !pending.current), [registerLeaveGuard]);
  useLayoutEffect(() => {
    onEditing?.(!!picked);
    return () => onEditing?.(false);
  }, [!!picked, onEditing]);

  const reset = () => { setError(''); setPicked(undefined); };
  async function unlink() {
    if (!picked || !latest || pending.current || stale || locked || !onRemove) return;
    pending.current = true;
    setSaving(true); onSaving?.(true); setError('');
    try {
      await onRemove(picked.row, picked.request);
      reset();
    } catch (reason) {
      const message = String(reason);
      if (message.includes(TEAM_ORDER_DENIED) && onDenied) onDenied();
      else setError(message.includes(TEAM_ORDER_LOCKED) ? t('busy')
        : message.includes(TEAM_ORDER_CHANGED) ? t('stale') : t('notRemoved'));
    } finally { pending.current = false; setSaving(false); onSaving?.(false); }
  }
  function card(value: T) {
    const label = <><bdi>{value.title}</bdi> <small>#{value.id.slice(0, 6)}</small></>;
    return onOpen && !picked
      ? <button className="text-button" type="button" onClick={() => onOpen(value.id)}>{label}</button>
      : <span>{label}</span>;
  }
  if (!rows.length && !picked) return null;
  const visible = picked ? [picked.row] : rows.slice(0, more ? undefined : 5);
  const linkedCards = new Set(rows.flatMap(row => [row.first.id, row.next.id])).size;
  return <section className="wf-order" aria-label={b('order')}>
    <h3>{b('order')} {!picked && <span>{w('cards')} {linkedCards} · {t('links')} {rows.length}</span>}</h3>
    <ul id={listId}>{visible.map(row => <li key={pair(row)}>
      <div className="wf-order-line">{card(row.first)}
        <ArrowRight size={16} aria-label={t('next')} />{card(row.next)}
        {!picked && onRemove && row.removable && <button className="icon-button" type="button"
          title={t('unlink')} aria-label={t('unlink') + ' · ' + row.first.title + ' → ' + row.next.title}
          disabled={locked} onClick={() => setPicked({ row, request: crypto.randomUUID() })}>
          <Unlink2 size={16} aria-hidden="true" /></button>}
      </div>
      {row.status && !picked && <p>{row.status.blocked ? <Clock3 size={14} /> : <Check size={14} />}
        {row.status.source} · {row.status.detail}</p>}
    </li>)}</ul>
    {!picked && rows.length > 5 && <button className="text-button" type="button"
      aria-controls={listId} aria-expanded={more}
      onClick={() => expand(!more)}>{more ? b('less') : t('showLinks').replace('{n}', String(rows.length))}</button>}
    {picked && <div className="wf-plan-tools">
      {stale || error || locked ? <p role="alert">{stale ? t('stale') : locked ? t('busy') : error}</p>
        : <p>{t('unlinkHint')}</p>}
      <button type="button" className="text-button" disabled={saving} onClick={reset}>{w('cancel')}</button>
      <button type="button" className="secondary-button" disabled={saving || !!stale || locked}
        onClick={() => void unlink()}>{t('unlink')}</button>
    </div>}
  </section>;
}
