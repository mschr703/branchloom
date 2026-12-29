import { useLayoutEffect, useRef, useState } from 'react';
import { ArrowRight, ArrowRightLeft, Check, Workflow } from 'lucide-react';
import { TEAM_ORDER_CHANGED, TEAM_ORDER_CYCLE, TEAM_ORDER_DENIED, TEAM_ORDER_LOCKED } from '../../shared/team-run-order';
import { PLAN_LIMITS, type WorkflowPlan, type WorkflowPlanTask } from '../../shared/workflow-plan';
import type { LanguagePreference } from '../language';
import { workflowLabels } from './workflow-language';
import { workflowPlanLabels } from './workflow-plan-language';
import { draftLabels } from './workflow-draft-language';
import { linkLabels } from './workflow-link-language';
import './workflow-card-link.css';

type Choice = { id: string; title: string; columnId: string; updatedAt?: string; revision?: number };
type Props<C extends Choice> = {
  language: LanguagePreference; cards: C[]; columns: { id: string; name: string }[];
  locked: boolean; canPlan: (card: C) => boolean;
  onConnect: (first: C, next: C, mutationId: string) => Promise<void>;
  onPlan: (plan: WorkflowPlan, selected: Map<string, C>) => void;
  onBack: () => void; onDenied?: () => void; onSaving?: (value: boolean) => void;
  onOpen?: (id: string) => void;
  registerLeaveGuard?: (guard: () => boolean) => () => void;
};
const caption = (card: Choice) => '#' + card.id.slice(0, 6) + ' · ' + card.title;
export const compactCardTitle = (s: string, limit: number) => {
  const clean = s.replace(/\s+/gu, ' ').trim();
  if (clean.length <= limit) return clean;
  return clean.slice(0, limit - 1).replace(/[\uD800-\uDBFF]$/, '').trimEnd() + '…';
};

export function WorkflowCardCount({ language, items }: { language: LanguagePreference; items: unknown[] }) {
  const count = items.filter(Boolean).length;
  const t = linkLabels(language);
  return <p className="wf-card-total" aria-live="polite">
    <span>{t('current')} <strong>{count}</strong></span>
    <span>{t('created')} <strong>{items.length - count}</strong></span>
  </p>;
}

/** Retain the versions the user saw. An incoming board refresh must never silently select the new revision. */
export function WorkflowCardLink<C extends Choice>(props: Props<C>) {
  const { language, cards, columns, onSaving, registerLeaveGuard } = props;
  const t = linkLabels(language), w = workflowLabels(language);
  const [[first, next], select] = useState<[C | null, C | null]>([null, null]);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  const key = useRef('');
  const pending = useRef(false);
  const changed = (card: C | null) => !!card && !cards.some(c => c.id === card.id && c.updatedAt === card.updatedAt
    && c.revision === card.revision && c.columnId === card.columnId && c.title === card.title);
  const stale = changed(first) || changed(next);
  const disabled = !first || !next || first.id === next.id || saving || stale || props.locked;
  // Assignment may change without a new card revision. Preserve the selected
  // revision for confirmation but check binding availability on the latest board.
  const bound = [first, next].some(value => value && cards.some(card => card.id === value.id && !props.canPlan(card)));
  const canPlan = !!columns.length && !!first && !!next && !bound;
  useLayoutEffect(() => registerLeaveGuard?.(() => !pending.current), [registerLeaveGuard]);
  function choose(a: C | null, b: C | null) {
    if (pending.current) return;
    key.current = crypto.randomUUID();
    select([a, b]);
    setError('');
  }
  function draft() {
    if (!first || !next || disabled || !canPlan) return;
    const task = (card: C, after: string[]): WorkflowPlanTask => ({
      id: crypto.randomUUID(), title: compactCardTitle(card.title, PLAN_LIMITS.title), description: '', after,
      steps: [{ columnId: (columns.find(c => c.id === card.columnId) ?? columns[0]!).id,
        role: null, requireApproval: true, instruction: '' }],
    });
    const a = task(first, []), b = task(next, [a.id]);
    props.onPlan({ name: compactCardTitle(a.title, 42) + ' → ' + compactCardTitle(b.title, 42), tasks: [a, b] },
      new Map([[a.id, first], [b.id, next]]));
  }
  async function connect() {
    if (disabled || !first || !next || pending.current) return;
    pending.current = true;
    setSaving(true); onSaving?.(true); setError('');
    try {
      await props.onConnect(first, next, key.current);
      setSaved(true);
    } catch (reason) {
      const message = String(reason);
      if (message.includes(TEAM_ORDER_DENIED) && props.onDenied) props.onDenied();
      else setError(message.includes(TEAM_ORDER_CYCLE) ? t('conflict')
        : message.includes(TEAM_ORDER_LOCKED) ? t('busy')
        : message.includes(TEAM_ORDER_CHANGED) ? t('stale')
        : message.includes('This prerequisite already exists.') ? t('duplicate') : workflowPlanLabels(language)('failed'));
    } finally { pending.current = false; setSaving(false); onSaving?.(false); }
  }
  function picker(which: 'first' | 'next', value: C | null, other: C | null) {
    return <label>{t(which)}
      <select value={value?.id ?? ''} aria-invalid={changed(value)} onChange={event => {
        const card = cards.find(c => c.id === event.target.value) ?? null;
        if (which === 'first') choose(card, next); else choose(first, card);
      }}>
        <option value="">{w('choose')}</option>
        {value && !cards.some(c => c.id === value.id) && <option value={value.id} disabled>{caption(value)}</option>}
        {cards.map(card => <option key={card.id} value={card.id} disabled={card.id === other?.id}>{caption(card)}</option>)}
      </select>
    </label>;
  }
  if (saved && first && next) return <div className="wf-plan-tools wf-linked">
    <p role="status"><Check size={16} aria-hidden="true" />{t('saved')} · {caption(first)} → {caption(next)}</p>
    {props.onOpen && <button className="text-button" type="button" onClick={() => props.onOpen?.(next.id)}>{w('goToCard')}</button>}
    <button className="secondary-button" type="button" onClick={props.onBack}>{w('workflows')}</button>
  </div>;
  const message = props.locked ? t('busy') : stale ? t('stale') : cards.length < 2 ? t('enough') : error;
  return <fieldset className="wf-link-pair" disabled={saving} aria-label={t('connect')}>
    <div><h3>{t('connect')}</h3><p>{t('waiting')}</p></div>
    <div className="wf-link-order">
      {picker('first', first, next)}
      <button type="button" className="icon-button" disabled={!first || !next || stale} title={t('swap')}
        aria-label={t('swap')} onClick={() => choose(next, first)}><ArrowRightLeft size={17} /></button>
      {picker('next', next, first)}
    </div>
    {!message && bound && <p role="status">{draftLabels(language)('boundHint')}</p>}
    {message && <div role="alert">{message} {stale && <button type="button" className="text-button"
      onClick={() => choose(null, null)}>{w('refresh')}</button>}</div>}
    <div className="wf-plan-tools">
      <button type="button" className="text-button" onClick={props.onBack}>{w('cancel')}</button>
      {canPlan && <button type="button" className="secondary-button" onClick={draft} disabled={disabled}>
        <Workflow size={16} aria-hidden="true" />{t('plan')}</button>}
      <button type="button" className="primary-button" disabled={disabled} onClick={() => void connect()}>
        {t('apply')}<ArrowRight size={16} aria-hidden="true" /></button>
    </div>
  </fieldset>;
}
