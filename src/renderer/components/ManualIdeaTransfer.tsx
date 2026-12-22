import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowUp, GripVertical } from 'lucide-react';
import type { PlanningPlace, ProjectPlanningState } from '../../shared/project-planning';
import { effectiveKind, needsManualReview, transferPriority } from '../../shared/planning-triage';
import type { LanguagePreference } from '../language';
import { planningText } from './project-planning-language';
import { planningPreview } from './project-planning-preview';
import { PlanningConfirmation } from './ProjectPlanningDraft';
import { usePlanPages } from './ProjectPlanningList';
import './manual-idea-transfer.css';

type Props = {
  state: ProjectPlanningState;
  language: LanguagePreference;
  sources: Set<string>;
  busy: boolean;
  onOrder(ids: Set<string>): void;
  onBack(): void;
  onConfirm(columnId: string, reviewed: string[], references: string[], place?: PlanningPlace): void;
};

/** Reorder the pending selection only. Both drag and keyboard end at the same confirmation screen. */
export function ManualIdeaTransfer({ state, language, sources, busy, onOrder, onBack, onConfirm }: Props) {
  const t = planningText(language, true);
  const cards = useMemo(() => new Map(state.cards.map(card => [card.id, card])), [state.cards]);
  const ids = [...sources];
  const saved = new Map(state.held?.rows.map(row => [row.id,row]));
  const [types, setTypes] = useState(new Map<string, string>());
  const needsReview = (id: string) => {
    const card = cards.get(id);
    return card && needsManualReview(effectiveKind(card, state.held, saved.get(id)));
  };
  /** A known concept is preset as a reference and shown again before confirmation. Mixed and unclear entries need a decision. */
  const typeOf = (id: string) => {
    const chosen = types.get(id);
    if (chosen !== undefined) return chosen;
    if (!needsReview(id)) return 'task';
    const kind = effectiveKind(cards.get(id)!, state.held, saved.get(id));
    return state.cardReferences && (kind === 'concept' || kind === 'reference') ? 'reference' : '';
  };
  const unresolved = ids.filter(id => !typeOf(id));
  const references = ids.filter(id => typeOf(id) === 'reference');
  const [destination, setDestination] = useState('');
  const [checking, setChecking] = useState(false);
  const [place, setPlace] = useState<PlanningPlace>('end');
  const target = state.ideaColumns?.find(column => column.id === destination);
  const drag = useRef<string | undefined>(undefined);
  const heading = useRef<HTMLHeadingElement>(null);
  const edit = useRef<HTMLButtonElement>(null);
  const focus = useRef<string | undefined>(undefined);
  const pages = usePlanPages(language, ids.length, '', true);
  const ordered = pages.slice(ids);
  const complete = ids.length > 0 && ids.every(id => cards.has(id));
  const locked = !complete || busy || !state.canApply;
  useLayoutEffect(() => { (checking ? edit.current : heading.current)?.focus({ preventScroll: true }); }, [checking]);
  useLayoutEffect(() => {
    if (!focus.current) return;
    const index = ordered.indexOf(focus.current);
    focus.current = undefined;
    if (index >= 0) pages.scroll.current?.querySelectorAll<HTMLDivElement>('.pp-row')[index]?.focus();
  });

  function move(id: string, to: number) {
    const from = ids.indexOf(id);
    if (locked || from < 0 || from === to || to < 0 || to >= ids.length) return;
    const next = ids.slice();
    next.splice(from, 1);
    next.splice(to, 0, id);
    focus.current = id;
    pages.show(to);
    onOrder(new Set(next));
  }

  if (checking && target && complete && !unresolved.length) {
    const edits = ids.map(id => ({ id, priority: transferPriority(cards.get(id)!,state.held,saved.get(id)), after: [],
      ...(state.areas && { area: saved.get(id)?.area }),
      ...(typeOf(id) === 'reference' && { reference: true as const }) }));
    const preview = planningPreview(state.cards, edits, sources, true, true);
    return <>
      <PlanningConfirmation language={language} rows={preview.rows} preview={preview}
        names={id => cards.get(id)?.title ?? ''} target={target.name}
        place={place} onPlace={state.placement && !busy ? setPlace : undefined} />
      <footer>
        <button type="button" ref={edit} className="secondary-button" disabled={busy} onClick={() => setChecking(false)}>
          <ArrowLeft size={16} aria-hidden />{t('edit')}
        </button>
        <button type="button" className="primary-button" disabled={locked} onClick={() => onConfirm(target.id,
          ids.filter(id => needsReview(id) && typeOf(id) === 'task'), references, state.placement && place)}>
          {busy ? t('saving') : t('apply') + ' (' + ids.length + ')'}
        </button>
      </footer>
    </>;
  }
  const positions = new Map(ids.map((id, i) => [id, i]));
  return <>
    <div className="pp-body pp-transfer">
      <section className="pp-list" aria-label={t('order')}>
        <div className="pp-summary">
          <h3 ref={heading} tabIndex={-1}>{t('order')} · {ids.length}</h3>
          <small>{t('manualHint')}</small>
        </div>
        <div className="pp-scroll" ref={pages.scroll}>
          {ordered.map(id => {
            const card = cards.get(id);
            const index = positions.get(id)!;
            if (!card) return null;
            return <div key={id} className="pp-row" tabIndex={-1} draggable={!locked}
              onDragStart={event => {
                drag.current = id;
                event.dataTransfer.effectAllowed = 'move';
                event.dataTransfer.setData('application/x-branchloom-idea-order', '1');
              }}
              onDragEnd={() => { drag.current = undefined; }}
              onDragOver={event => { if (!locked && drag.current) event.preventDefault(); }}
              onDrop={event => {
                if (!drag.current) return;
                event.preventDefault(); move(drag.current, index); drag.current = undefined;
              }}>
              <GripVertical size={16} aria-hidden />
              <span className="pp-number">#{index + 1}</span>
              <div className="pp-title"><bdi>{card.title}</bdi><small>{card.column}
                {needsReview(id) && <span>{t(effectiveKind(card, state.held, saved.get(id))!)}</span>}</small>
              </div>
              {(state.cardReferences || needsReview(id)) && <select className="pp-as" aria-label={t('takeAs') + ' · ' + card.title}
                value={typeOf(id)} disabled={locked} data-open={!typeOf(id) || undefined}
                onChange={event => setTypes(new Map(types).set(id, event.target.value))}>
                {!typeOf(id) && <option value="">{t('chooseType')}</option>}
                <option value="task">{t('task')}</option>
                {state.cardReferences && <option value="reference">{t('reference')}</option>}
              </select>}
              <button type="button" className="icon-button" disabled={locked || index === 0}
                aria-label={t('up') + ' · ' + card.title} onClick={() => move(id, index - 1)}><ArrowUp size={16} aria-hidden /></button>
              <button type="button" className="icon-button" disabled={locked || index === ids.length - 1}
                aria-label={t('down') + ' · ' + card.title} onClick={() => move(id, index + 1)}><ArrowDown size={16} aria-hidden /></button>
            </div>;
          })}
        </div>
        {pages.footer}
      </section>
      <aside className="pp-inspector">
        <h3>{t('target')} · {ids.length}</h3>
        <p>{t('manualTarget')}</p>
        {!!unresolved.length && <p role="status">{t('toReview')} · {unresolved.length}. {t(state.cardReferences ? 'typeFirst' : 'taskOnly')}</p>}
        <div className="pp-destinations">
          {state.ideaColumns?.map(column => <button type="button" className="secondary-button" key={column.id}
            aria-pressed={destination === column.id} disabled={locked} onClick={() => setDestination(column.id)}
            onDragOver={event => { if (!locked && drag.current) event.preventDefault(); }}
            onDrop={event => {
              if (!drag.current || locked) return;
              event.preventDefault(); drag.current = undefined; setDestination(column.id);
            }}><bdi>{column.name}</bdi></button>)}
        </div>
        <small>{t('safe')}</small>
      </aside>
    </div>
    <footer>
      <button type="button" className="secondary-button" disabled={busy} onClick={onBack}>
        <ArrowLeft size={16} aria-hidden />{t('changeSelection')}
      </button>
      <button type="button" className="primary-button" disabled={locked || !target || !!unresolved.length} onClick={() => setChecking(true)}>
        {t('preview')} ({ids.length})
      </button>
    </footer>
  </>;
}
