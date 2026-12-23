import { useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ChevronRight, Link2, UserRoundCheck } from 'lucide-react';
import type { LanguagePreference } from '../language';
import { boardLabels, boardCount } from '../board-language';
import { planningAreaLimit, planningKinds, validPlanningDivision, type PlanningPlace, type PlanningCard, type PlanningChoice, type PlanningEdit, type PlanningKind,
  type PlanningSuggestion, type ProjectPlanningState } from '../../shared/project-planning';
import { referenceText } from './card-reference-language';
import { PlanningDivisionEditor } from './PlanningDivision';
import { planningText } from './project-planning-language';
import { planningPreview, type PlannedRow } from './project-planning-preview';
import { finishesWork } from '../../shared/planning-columns';
import { reviewCopy } from './board-review-language';
import { PlanningSearch, usePlanPages } from './ProjectPlanningList';

type Props = {
  state: ProjectPlanningState; language: LanguagePreference; busy: boolean;
  revise?: () => void;
  onApply: (edits: PlanningEdit[], reorder: boolean, columnId?: string, choices?: PlanningChoice[], place?: PlanningPlace) => void;
  discard: () => void; onEdit: () => void;
};

const priorities = ['none', 'low', 'medium', 'high', 'urgent'] as const;
const filters = ['selected', 'changes', 'similarOnly', 'links', 'reviewer', 'fallback'] as const;

export function ProjectPlanningDraft({ state, language, onApply, discard, revise, busy, onEdit }: Props) {
  const ideas = !!state.ideaColumns;
  const [columnId, setColumnId] = useState(state.ideaColumns?.[0]?.id ?? '');
  const target = state.ideaColumns?.find(column => column.id === columnId);
  const canApply = !busy && state.canApply && (!ideas || !!target);
  const b = boardLabels(language), t = planningText(language, ideas), r = reviewCopy(language), info = referenceText(language);
  const [draft, setDraft] = useState(state.suggestions);
  const [reorder, setReorder] = useState(true);
  const [query, search] = useState('');
  const [filter, setFilter] = useState('');
  const [active, setActive] = useState('');
  const [detail, setDetail] = useState(false);
  const [checking, setChecking] = useState(false);
  const [place, setPlace] = useState<PlanningPlace>('end');
  const back = useRef<HTMLButtonElement>(null);
  const activeButton = useRef<HTMLButtonElement>(null);
  const cards = useMemo(() => new Map(state.cards.map(c => [c.id, c])), [state.cards]);
  const offered = useMemo(() => new Map(state.suggestions.map(s => [s.id, s])), [state.suggestions]);
  const triaged = state.suggestions.some(s => s.kind);
  const isTask = (item: PlanningSuggestion) => !triaged || item.kind === 'task';
  const isReference = (item: PlanningSuggestion) => !!state.cardReferences && (item.kind === 'concept' || item.kind === 'reference');
  /** A mixed note whose sentences can go to a task and a rule. Only the task becomes a card. */
  const divisible = (item: PlanningSuggestion) => item.kind === 'mixed' && !!item.passages;
  const divides = (item: PlanningSuggestion) => divisible(item) && validPlanningDivision(item.division, item.passages!.length);
  const isWork = (item: PlanningSuggestion) => isTask(item) || divides(item);
  /** The other column that an existing card would go to, or the own column of a new card. */
  const newColumn = (item: PlanningSuggestion) => item.columnId === (ideas ? columnId : cards.get(item.id)?.columnId) ? undefined : item.columnId;
  const newArea = (item: PlanningSuggestion) => ideas || item.area === cards.get(item.id)?.area ? undefined : item.area;
  const columnName = (id: string) => state.boardColumns?.find(column => column.id === id)?.name ?? '—';
  /** Where a card comes from and where it goes. A Trello list often has the name of its column. */
  const route = (card: PlanningCard, item: PlanningSuggestion) => {
    const next = newColumn(item) && columnName(newColumn(item)!);
    return next ? (ideas && next === card.column ? '' : card.column + ' ') + '→ ' + next : card.column;
  };
  /** The passage speaks only for the column that it was found for. */
  const evidence = (item: PlanningSuggestion) => newColumn(item) && item.columnId === offered.get(item.id)?.columnId ? item.passage : undefined;
  /** The type is still open. Column and area do not depend on it. */
  const still = (item: PlanningSuggestion) => !ideas && !isTask(item) && !isReference(item);
  const canTake = (item: PlanningSuggestion) => isWork(item) || isReference(item) && !item.protected || still(item) && !!(newColumn(item) || newArea(item));
  const canSort = (item: PlanningSuggestion) => canTake(item) || still(item);
  const finishes = (item: PlanningSuggestion) => finishesWork(columnName(newColumn(item) ?? ''));
  /** Tasks that would wait forever for this card once it is a reference. */
  const blocks = (item: PlanningSuggestion) => !isReference(item) || item.protected ? [] : (item.waiting ?? []).filter(({ id }) => {
    const peer = draft.find(row => row.id === id);
    return !peer || !isReference(peer);
  }).map(peer => peer.title);
  const review = (item: PlanningSuggestion) => !isTask(item) && (ideas || still(item) || !canTake(item) || blocks(item).length > 0) ||
    !!item.duplicateOf || !!item.incomplete || finishes(item);
  // The confirmation of an existing board starts with everything that is clear. New ideas stay an explicit choice.
  const [selected, setSelected] = useState(() => new Set(ideas || !triaged ? [] :
    state.suggestions.filter(item => !review(item)).map(item => item.id)));
  const unclassified = useMemo(() => new Set(state.unclassified), [state.unclassified]);
  const preview = useMemo(() => planningPreview(state.cards, draft.map(row =>
    ({ ...row, columnId: newColumn(row), passage: evidence(row), still: still(row), division: divides(row) ? row.division : undefined, ...(isReference(row) && { reference: true as const }) })),
    selected, reorder, ideas), [state.cards, state.cardReferences, draft, selected, reorder, ideas, columnId]);
  const rows = new Map(preview.rows.map(row => [row.card.id, row]));
  const unknown = (id: string) => unclassified.has(id);
  const names = (id: string) => cards.get(id)?.title ?? '—';
  // New cards are grouped by area. An existing board keeps the order of work, its area is a property of the card.
  const topic = (item: PlanningSuggestion) => (ideas ? item.area : undefined) ?? item.phase;
  const heading = (item: PlanningSuggestion) => topic(item) || (item.area === '' ? b('noArea') : t('fallback'));
  const scope = t(!state.areas ? 'draftOnly' : ideas ? 'areaKept' : 'sortingKept');
  const term = query.trim().toLocaleLowerCase();
  const shown = draft.filter(item => {
    const card = cards.get(item.id);
    if (!card || (filter === 'toReview' && !review(item)) || (filter === 'now' && (item.timing !== 'now' || review(item))) ||
      (filter === 'later' && (item.timing !== 'later' || !isTask(item))) ||
      (planningKinds.some(kind => kind === filter) && item.kind !== filter) ||
      (filter === 'selected' && !selected.has(item.id)) || (filter === 'changes' && !rows.get(item.id)?.changed) || (filter === 'columnMoves' && !newColumn(item))
      || (filter === 'similarOnly' && !item.duplicateOf) || (filter === 'links' && !offered.get(item.id)?.after.length)
      || (filter === 'reviewer' && !item.reviewer) || (filter === 'fallback' && !unknown(item.id))) return false;
    return !term || [card.title, card.column, topic(item), item.area, item.reason, b(item.priority), !unknown(card.id) && t(item.role),
      item.reviewer && r(item.reviewer)].some(value => value && value.toLocaleLowerCase().includes(term));
  });
  const pages = usePlanPages(language, shown.length, JSON.stringify([query, filter]), ideas);
  const page = pages.slice(shown);
  const item = page.find(s => s.id === active) ?? page[0];
  const card = item && cards.get(item.id);
  // These filters only show cards that need a look first, so choosing all of them is a decision of its own.
  const explaining = state.cardReferences && (filter === 'concept' || filter === 'reference') || filter === 'mixed' || !ideas && filter === 'unclear';
  // Ideas normally move in small steps. Whoever filters for tasks may take all clear ones at once.
  const firstOnly = ideas && !['task', 'later', 'columnMoves'].includes(filter);
  const bulk = !triaged ? shown : explaining ? shown.filter(canTake) : firstOnly ? shown.filter(s => s.timing === 'now' && !review(s)).slice(0, 8) :
    shown.filter(s => !review(s));
  const all = bulk.length > 0 && bulk.every(s => selected.has(s.id));

  const proposals = ([['columnId', t('columnMoves'), newColumn, 'pp-take-columns'], ['area', b('area'), newArea, 'pp-take-areas']] as const)
    .map(([key, name, changed, className]) => ({ key, name, className, count: draft.filter(changed).length, any: state.suggestions.some(changed) }))
    .filter(row => row.any || row.count > 0);

  function mark(ids: string[], checked: boolean) {
    const next = new Set(selected);
    for (const id of ids) { if (checked) next.add(id); else next.delete(id); }
    setSelected(next);
    onEdit();
  }
  function change(updated: PlanningSuggestion, check = !triaged || selected.has(updated.id)) {
    setDraft(draft.map(s => s.id === updated.id ? updated : s));
    mark([updated.id], canTake(updated) && check);
  }
  /** Leaves out one kind of proposal for every card, or brings all of them back. */
  function takeAll(key: 'columnId' | 'area', take: boolean) {
    setDraft(draft.map(item => ({ ...item, [key]: take ? offered.get(item.id)![key] : ideas ? undefined : cards.get(item.id)![key] })));
    onEdit();
  }
  function move(id: string, otherId: string) {
    const result = [...draft];
    const from = result.findIndex(s => s.id === id), to = result.findIndex(s => s.id === otherId);
    if (from < 0 || to < 0) return;
    [result[from], result[to]] = [result[to]!, result[from]!];
    setDraft(result);
    setActive(id);
    const target = shown.findIndex(s => s.id === otherId);
    if (target >= 0) pages.show(target);
    requestAnimationFrame(() => activeButton.current?.scrollIntoView?.({ block: 'nearest' }));
    onEdit();
  }
  function open(id: string) {
    setActive(id);
    setDetail(true);
    requestAnimationFrame(() => { if (back.current?.offsetWidth) back.current.focus(); });
  }
  function editor(card: PlanningCard, suggestion: PlanningSuggestion) {
    const { id } = card;
    /** Where the card goes unless somebody names another column. */
    const common = ideas ? columnId : card.columnId;
    const peers = shown.filter(other => ideas ? selected.has(other.id) && newColumn(other) === newColumn(suggestion) : isTask(other) && rows.get(other.id)?.card.columnId === card.columnId);
    const at = peers.findIndex(peer => peer.id === id);
    const prev = at > 0 ? peers[at - 1] : undefined, next = at >= 0 ? peers[at + 1] : undefined;
    const links = offered.get(id)!.after.filter(peer => !card.after.includes(peer));
    const row = rows.get(id);
    return <aside key={id} className="pp-inspector" aria-label={t('detail')}>
      <button ref={back} className="text-button pp-back" type="button" onClick={() => {
        setDetail(false); requestAnimationFrame(() => activeButton.current?.focus());
      }}><ArrowLeft size={16} aria-hidden />{t('list')}</button>
      <small>{route(card, suggestion)} · {heading(suggestion)}</small>
      <h3>{card.title}</h3>
      {suggestion.reason && <p>{suggestion.reason}</p>}
      {triaged && <>
        <label className="pp-field">{t('kind')}
          <select className="pp-kind" value={suggestion.kind ?? 'unclear'} disabled={!state.canApply}
            onChange={event => change({ ...suggestion, kind: event.target.value as PlanningKind, timing: 'later' }, !ideas && (selected.has(id) || !finishes(suggestion)))}>
            {planningKinds.map(kind => <option key={kind} value={kind}>{t(kind)}</option>)}
          </select>
        </label>
        {isTask(suggestion) ? <label className="pp-field">{t('timing')}
          <select value={suggestion.timing ?? 'later'} disabled={!state.canApply}
            onChange={event => change({ ...suggestion, timing: event.target.value as PlanningChoice['timing'] }, false)}>
            <option value="now">{t('now')}</option><option value="later">{t('later')}</option>
          </select>
        </label> : isReference(suggestion) && suggestion.protected ? <p>{info('kept')} · {info(suggestion.protected)}</p> :
          divisible(suggestion) ? <PlanningDivisionEditor title={card.title} passages={suggestion.passages!} division={suggestion.division} language={language}
            disabled={!state.canApply} onChange={division => change({ ...suggestion, division }, selected.has(id))} /> :
          <p>{t(isReference(suggestion) ? 'referenceHint' : canTake(suggestion) ? 'sortOnly' : state.cardReferences ? 'typeFirst' : 'taskOnly')}</p>}
        {blocks(suggestion).length > 0 && <p className="pp-skipped">{info('waiting', { cards: blocks(suggestion).join(', ') })}</p>}
        <small>{scope}</small>
      </>}
      <label className="pp-choice"><input type="checkbox" checked={selected.has(id)} disabled={!state.canApply || !canTake(suggestion)}
        onChange={event => mark([id], event.target.checked)} />{b('select')}</label>
      {isWork(suggestion) && <label className="pp-field">{b('priority')}{!ideas && ' · ' + t('before') + ' ' + b(card.priority)}
        <select value={suggestion.priority} disabled={!state.canApply}
          onChange={event => change({ ...suggestion, priority: event.target.value as PlanningEdit['priority'] })}>
          {priorities.map(value => <option value={value} key={value}>{b(value)}</option>)}
        </select>
      </label>}
      {canSort(suggestion) && state.boardColumns?.some(column => column.id === common) && <div className="pp-field">
        <label className="pp-field">{t('column')}
        <select className="pp-column" value={suggestion.columnId ?? common} disabled={!state.canApply}
          onChange={event => change({ ...suggestion, columnId: ideas && event.target.value === common ? undefined : event.target.value })}>
          {state.boardColumns.map(column => <option key={column.id} value={column.id}>
            {column.name}{column.id === common && ' · ' + t(ideas ? 'target' : 'before')}</option>)}
        </select></label>
        {evidence(suggestion) && <><Evidence text={evidence(suggestion)!} /><small>{t('stateHint')}</small></>}
        {finishes(suggestion) && <small>{t('finishHint').replace('{column}', columnName(newColumn(suggestion)!))}</small>}
        {!ideas && newColumn(suggestion) && <small>{t('moveHint')}</small>}
      </div>}
      {state.areas && canSort(suggestion) && <label className="pp-field">{b('area')}
        <input key={suggestion.area} className="pp-area" list="pp-known-areas" autoComplete="off" maxLength={planningAreaLimit}
          defaultValue={suggestion.area ?? ''} placeholder={b('noArea')} disabled={!state.canApply}
          onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }}
          onBlur={event => {
            // An area that a card already has can be renamed here, not removed.
            const area = event.target.value.trim() || !ideas && card.area || '';
            event.target.value = area;
            if (area !== (suggestion.area ?? '')) change({ ...suggestion, area }, selected.has(id));
          }} />
        <datalist id="pp-known-areas">{[...new Set(draft.map(row => ideas ? topic(row) : row.area))].filter(Boolean).map(name => <option key={name} value={name} />)}</datalist>
      </label>}
      {reorder && state.canApply && (ideas ? canTake(suggestion) : isTask(suggestion) && !newColumn(suggestion)) && <div className="pp-order">
        <b>{t('order')}{row && ' · ' + (ideas ? row.to : row.from + (row.from === row.to ? '' : ' → ' + row.to))}</b>
        <div>
          <button type="button" className="icon-button" disabled={!prev} aria-label={t('up')} title={t('up')}
            onClick={() => prev && move(id, prev.id)}><ArrowUp size={16} aria-hidden /></button>
          <button type="button" className="icon-button" disabled={!next} aria-label={t('down')} title={t('down')}
            onClick={() => next && move(id, next.id)}><ArrowDown size={16} aria-hidden /></button>
        </div><small>{t('orderHint')}</small>
      </div>}
      {!!card.after.length && <p><b>{t('existing')}</b><br />{card.after.map(names).join(' · ')}</p>}
      {isWork(suggestion) && !!links.length && <div className="pp-links"><b>{t('links')}</b>
        {links.map(peer => <label key={peer} className="pp-choice">
          <input type="checkbox" checked={suggestion.after.includes(peer)} disabled={!state.canApply}
            onChange={event => change({ ...suggestion, after: event.target.checked ? [...suggestion.after, peer]
              : suggestion.after.filter(link => link !== peer) })} />{names(peer)}</label>)}
      </div>}
      {row && row.omitted.length > 0 && <p role="status" className="pp-skipped">
        {t('omittedHint')} {row.omitted.map(names).join(' · ')}</p>}
      {row && !row.changed && <p className="pp-note">{t('same')}</p>}
      {isTask(suggestion) && !unknown(id) && <div className="pp-advice">
        <dl><dt>{t('byRole')}</dt><dd>{t(suggestion.role)}{suggestion.agentName && ' · ' + suggestion.agentName}</dd>
          {suggestion.reviewer && <><dt>{t('reviewer')}</dt><dd>{r(suggestion.reviewer)}{suggestion.reviewerName && ' · ' + suggestion.reviewerName}</dd></>}
          {suggestion.duplicateOf && <><dt>{t('similar')}</dt><dd>{names(suggestion.duplicateOf)}</dd></>}
        </dl><small>{t('proposals')}</small>
      </div>}
    </aside>;
  }

  if (checking) return <>
    <PlanningConfirmation language={language} rows={preview.rows} names={names} preview={preview} target={target?.name} columnName={columnName}
      warning={id => blocks(draft.find(row => row.id === id)!)} explanation={triaged ? scope : undefined} place={place} onPlace={state.placement && !busy ? setPlace : undefined} />
    <footer>
      <button type="button" className="secondary-button" disabled={busy} onClick={() => setChecking(false)}>
        <ArrowLeft size={16} aria-hidden />{t('edit')}</button>
      <button type="button" className="primary-button" disabled={!canApply || !preview.edits.length}
        onClick={() => onApply(preview.edits, ideas || preview.moved > 0, target?.id,
          triaged ? draft.map(({id, kind, timing, priority, area}) =>
            ({id,kind:kind ?? 'unclear',timing:timing ?? 'later',priority,...(ideas && area && {area})})) : undefined, state.placement && place)}>
        {busy ? t('saving') : t('apply') + ' (' + preview.edits.length + ')'}
      </button>
    </footer>
  </>;

  return <>
    <div className="pp-body pp-edit" data-detail={detail && !!card || undefined}>
      <section className="pp-list" aria-label={t('draft')}>
        <PlanningSearch ideas={ideas} language={language} query={query} onChange={search}>
          <select aria-label={b('filter')} value={filter} onChange={event => setFilter(event.target.value)}>
            <option value="">{ideas ? t('allSources') : b('allCards')}</option>
            {triaged && <>
              <option value="now">{t('now')} ({draft.filter(s => !review(s) && s.timing === 'now').length})</option>
              <option value="later">{t('later')} ({draft.filter(s => isTask(s) && s.timing === 'later').length})</option>
              <option value="toReview">{t('toReview')} ({draft.filter(review).length})</option>
              {planningKinds.map(kind => <option key={kind} value={kind}>{t(kind)} ({draft.filter(s => s.kind === kind).length})</option>)}
            </>}
            {proposals.some(row => row.key === 'columnId') && <option value="columnMoves">{t('columnMoves')} ({draft.filter(newColumn).length})</option>}
            {filters.filter(value => !ideas || value !== 'changes').map(value => <option key={value} value={value}>{t(value)}{value === 'fallback' && ' (' + unclassified.size + ')'}</option>)}
          </select>
        </PlanningSearch>
        {state.canApply && <div className="pp-actions">
          <label className="pp-choice"><input type="checkbox" checked={all} disabled={!bulk.length}
            ref={el => { if (el) el.indeterminate = !all && bulk.some(s => selected.has(s.id)); }}
            onChange={event => mark(bulk.map(s => s.id), event.target.checked)} />{t(!triaged || explaining ? 'selectResults' : firstOnly ? 'firstTasks' : 'clearOnes')} ({bulk.length})</label>
          {ideas ? <label className="pp-target">{t('target')}
            <select value={columnId} disabled={!state.ideaColumns?.length} onChange={event => {
              setColumnId(event.target.value); onEdit();
            }}>
              {state.ideaColumns?.map(column => <option key={column.id} value={column.id}>{column.name}</option>)}
            </select>
          </label> : <label className="pp-choice" title={t('orderHint')}><input type="checkbox" checked={reorder}
            onChange={event => { setReorder(event.target.checked); onEdit(); }} />{t('reorder')}</label>}
          {proposals.map(({ key, name, count, className }) => <label key={key} className="pp-choice">
            <input type="checkbox" className={className} checked={count > 0}
              onChange={event => takeAll(key, event.target.checked)} />{name} ({count})</label>)}
        </div>}
        <div ref={pages.scroll} className="pp-scroll">
          {page.map((s, i) => {
            const source = cards.get(s.id)!;
            const row = rows.get(s.id);
            return <div key={s.id}>
              {(!i || heading(page[i - 1]!) !== heading(s)) && <h3>{heading(s)}</h3>}
              <div className="pp-row" data-current={item?.id === s.id || undefined}>
                {state.canApply && <label className="pp-select">
                  <input aria-label={b('select') + ' · ' + source.title} type="checkbox" checked={!!row} disabled={!canTake(s)}
                    onChange={event => mark([s.id], event.target.checked)} />
                </label>}
                <button type="button" aria-pressed={item?.id === s.id} ref={item?.id === s.id ? activeButton : undefined}
                  className="pp-card" onClick={() => open(s.id)}>
                  <span className="pp-title">{source.title}
                    <small>{route(source, s)}
                      {newArea(s) && <span>{b('area')} · <bdi>{newArea(s)}</bdi></span>}
                      {s.kind && <span>{t(s.kind)}{s.kind === 'task' && s.timing && ' · ' + t(s.timing)}</span>}
                      {divides(s) && <span>{t('task')} · <bdi>{s.division!.title}</bdi></span>}
                      {isReference(s) && s.protected && <span>{info('kept')}</span>}
                      {blocks(s).length > 0 && <span className="pp-skipped">{t('blocks')}</span>}
                      {s.incomplete && <span>{t('incomplete')}</span>}
                      {isWork(s) && s.after.length > 0 && <span><Link2 size={13} aria-hidden />{t('links')} · {s.after.length}</span>}
                      {isTask(s) && s.reviewer && <span><UserRoundCheck size={13} aria-hidden />{r(s.reviewer)}</span>}
                      {s.duplicateOf && <span>{t('similar')}</span>}
                      {row && row.omitted.length > 0 && <span className="pp-skipped">{t('omitted')} · {row.omitted.length}</span>}
                      {row && !row.changed && <span>{t('same')}</span>}
                    </small>
                    {evidence(s) && <Evidence text={evidence(s)!} />}
                  </span>
                  {isWork(s) && <span className="pp-priority" data-level={s.priority}>{b(s.priority)}</span>}
                  <ChevronRight size={16} aria-hidden />
                </button>
              </div>
            </div>;
          })}
        </div>
        {pages.footer}
      </section>
      {item && card ? editor(card, item) : <aside className="pp-inspector">{ideas ? t('noSources') : b('noCards')}</aside>}
    </div>
    {ideas && !target ? <p className="pp-message">{t('noTarget')}</p>
      : !state.canApply && <p className="pp-message">{t('noWrite')}</p>}
    <footer>
      <button type="button" className="text-button" disabled={busy}
        onClick={() => { if (window.confirm(t('discardConfirm'))) discard(); }}>{t('discard')}</button>
      {revise && <button type="button" className="secondary-button pp-revise" disabled={busy}
        onClick={() => { if (window.confirm(t('reviseConfirm'))) revise(); }}>{t('revise')}</button>}
      {state.canApply && <>
        <span role="status">{t('selected')} · {selected.size}{selected.size > preview.edits.length &&
          ' / ' + t('same') + ' · ' + (selected.size - preview.edits.length)}</span>
        <button type="button" className="primary-button" disabled={!canApply || !preview.edits.length} onClick={() => setChecking(true)}>
          {t('preview')} ({preview.edits.length}) <ArrowRight size={16} aria-hidden />
        </button>
      </>}
    </footer>
  </>;
}

/** A passage of the card, word for word. */
const Evidence = ({ text }: { text: string }) => <q className="pp-evidence">{text}</q>;

export function PlanningConfirmation({ language, rows, preview, names, target, columnName, explanation, warning, place = 'end', onPlace }: {
  /** Names the new column of a card. */ columnName?: (id: string) => string;
  place?: PlanningPlace; onPlace?: (place: PlanningPlace) => void;
  explanation?: string;
  /** Titles of tasks that would stay blocked. */ warning?: (id: string) => string[];
  language: LanguagePreference; target?: string; rows: PlannedRow[]; preview: ReturnType<typeof planningPreview>; names: (id: string) => string;
}) {
  const ideas = target !== undefined;
  const b = boardLabels(language), t = planningText(language, ideas), info = referenceText(language);
  const pages = usePlanPages(language, rows.length, '');
  return <section className="pp-list pp-confirm" aria-label={t('preview')}>
    <div className="pp-summary">
      <h3>{t('preview')} · {boardCount(language, 'cards', preview.edits.length)}</h3>
      <p>{ideas ? <>{(!preview.columns || preview.columns < preview.edits.length) &&
          <span>{t('target')} · <bdi>{target}</bdi>{preview.columns > 0 && ' · ' + (preview.edits.length - preview.columns)}</span>}
          {[...preview.own].map(([id, count]) => <span key={id}><bdi>{columnName?.(id)}</bdi> · {count}</span>)}</> :
        <><span>{t('priorities')} · {preview.priorities}</span><span>{t('positions')} · {preview.moved}</span>
          {preview.columns > 0 && <span>{t('columnMoves')} · {preview.columns}</span>}
          {preview.areas > 0 && <span>{b('area')} · {preview.areas}</span>}</>}
        {ideas && (onPlace ? <label className="pp-target">{t('place')}
          <select className="pp-place" value={place} onChange={event => onPlace(event.target.value as PlanningPlace)}>
            <option value="end">{t('end')}</option><option value="start">{t('start')}</option>
          </select>
        </label> : <span>{t('place')} · {t(place)}</span>)}
        <span>{t('links')} · {preview.links}</span>
        {preview.references > 0 && <span>{t('reference')} · {preview.references}</span>}
        {preview.skipped > 0 && <span className="pp-skipped">{t('omitted')} · {preview.skipped}</span>}
      </p>
      <small>{t('orderHint')} {ideas && place === 'start' && t('startHint')} {!ideas && preview.columns > 0 && t('moveHint')} {preview.edits.some(edit => edit.passage) && t('stateHint')} {t('safe')} {explanation}</small>
    </div>
    <div ref={pages.scroll} className="pp-scroll">
      {pages.slice(rows).map(({ card, suggestion, passages, from, to, target: column, changed, omitted }) =>
        <div className="pp-row" key={card.id} data-unchanged={!changed || undefined}>
          <div className="pp-title">{ideas && '#' + to + ' · '}{card.title}<small>{card.column}</small></div>
          <div className="pp-diff">
            {!changed && <span>{t('same')}</span>}
            {suggestion.reference ? <><span>{t('asReference')}</span>
              {!!warning?.(card.id).length && <span className="pp-skipped">{info('waiting', { cards: warning(card.id).join(', ') })}</span>}</> : ideas ? <span>{b('priority')} · {b(suggestion.priority)}</span> : card.priority !== suggestion.priority &&
              <span>{b('priority')} · {b(card.priority)} → {b(suggestion.priority)}</span>}
            {suggestion.division && <><span>{t('task')} · <bdi>{suggestion.division.title}</bdi></span>
              <Evidence text={passages!.filter((_, index) => suggestion.division!.task.includes(index)).join(' ')} />
              <span>{t('ruleKept')} · <bdi>{suggestion.division.ruleTitle}</bdi></span></>}
            {column && <span>{t('column')} · {!ideas && card.column + ' → '}{columnName?.(column)}</span>}
            {column && suggestion.passage && <Evidence text={suggestion.passage} />}
            {suggestion.area && <span>{b('area')} · {card.area && <><bdi>{card.area}</bdi> → </>}<bdi>{suggestion.area}</bdi></span>}
            {!ideas && from !== to && <span>{t('order')} · {from} → {to}</span>}
            {!!suggestion.after.length && <span>{t('links')} · {suggestion.after.map(names).join(' · ')}</span>}
            {!!omitted.length && <span className="pp-skipped">{t('omittedHint')} {omitted.map(names).join(' · ')}</span>}
          </div>
        </div>)}
    </div>
    {pages.footer}
  </section>;
}
