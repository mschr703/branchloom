import { Bot, Columns3, GripVertical, Plus, X } from 'lucide-react';
import { useId, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { COLUMN_LIMIT, COLUMN_NAME_LIMIT, COLUMN_PLAN_REFUSED, COLUMN_PURPOSE_LIMIT, COLUMN_SYMBOLS, type ColumnLook, type ColumnPlanEntry } from '../../shared/column-plan';
import { TEAM_COLUMN_CONFLICT, TEAM_COLUMN_TINTS } from '../../shared/team-board-column';
import type { ColumnTint, ProjectQueue } from '../../shared/types';
import { boardCount, boardLabels } from '../board-language';
import { columnChanges, columnProblems, copySetup, draftColumns, insertSetup, moveColumn, rebaseColumns, storedSetup,
  type ColumnChange, type DraftColumn } from '../column-draft';
import { failureText } from '../failure-text';
import type { LanguagePreference } from '../language';
import { teamFailure } from '../team-failure';
import { useModalDialog } from '../use-modal-dialog';
import { CardTabs } from './CardTabs';
import { columnManagerText, columnSymbolLabel } from './column-manager-language';
import { ColumnSymbolIcon } from './ColumnSymbol';
import './column-grip.css';
import './column-settings-sheet.css';
import './column-manager.css';

export type ManagedColumn = ColumnLook & { id: string; name: string; tint?: ColumnTint; cards: number; startsAgent?: boolean };
type Props = {
  columns: ManagedColumn[];
  /** Changes with every saved change to a column or the order. */
  revision: string;
  /** Project name, shown when its setup is inserted somewhere else. */
  source: string;
  queue: ProjectQueue['state'];
  language: LanguagePreference;
  team?: boolean;
  /** The column whose pencil opened the view. */
  focusId?: string;
  /** Why this person can only look at the columns right now. */
  locked?: 'readOnly' | 'offline';
  save: (columns: ColumnPlanEntry[]) => Promise<void>;
  /** Agent and flow settings of a saved column. They are saved at once. `leave` asks first when something here is not saved yet. */
  details?: (columnId: string, leave: (then: () => void) => void) => ReactNode;
  /** Removes a saved column after its own question. */
  removal?: (columnId: string) => ReactNode;
  onClose: () => void;
  returnTo?: () => HTMLElement | null | undefined;
};
type Notice = 'copied' | 'inserted' | 'tooMany' | 'changedMeanwhile' | { failed: string };

/** Where focus continues: the pencil of the column, or the board menu that holds the entry for all columns. */
export const columnSettingsButton = (columnId?: string | null) => document.querySelector<HTMLElement>(columnId
  ? `[data-column-id="${columnId}"] .column-settings-trigger` : '.board-more-tools:not(.board-team-tools) > summary');

export function ColumnManager({ columns, revision, source, queue, language, team, focusId, locked, save, details, removal, onClose, returnTo }: Props) {
  const t = columnManagerText(language), board = boardLabels(language);
  const dialog = useModalDialog(returnTo);
  const ids = useId();
  const [saved, setSaved] = useState(() => ({ revision, columns: draftColumns(columns) }));
  const [draft, setDraft] = useState(saved.columns);
  const [held, setHeld] = useState<ReadonlySet<string>>(new Set());
  const [selectedKey, select] = useState(focusId);
  // It stays when another column is picked, so the agents of all columns can be set one after the other.
  const [part, setPart] = useState<'look' | 'flow'>('look');
  const [reviewing, setReviewing] = useState(false);
  const [leaving, setLeaving] = useState<() => void>();
  const [busy, setBusy] = useState(false);
  const [checked, setChecked] = useState(false);
  const [notice, setNotice] = useState<Notice>();
  const [announcement, announce] = useState('');
  const created = useRef(0);
  const nameField = useRef<HTMLInputElement>(null);
  const detail = useRef<HTMLElement>(null);
  const focusName = useRef(focusId !== undefined);
  const picked = useRef(false);
  const movedGrip = useRef<string>(undefined);

  if (saved.revision !== revision) {
    const next = draftColumns(columns);
    const own = columnChanges(saved.columns, draft).length > 0;
    if (own && columnChanges(saved.columns, next).length) setNotice('changedMeanwhile');
    setSaved({ revision, columns: next });
    setDraft(rebaseColumns(saved.columns, draft, next, held));
  }

  const changes = columnChanges(saved.columns, draft, held);
  const problems = columnProblems(saved.columns, draft, queue);
  const selected = draft.find(column => column.key === selectedKey) ?? draft[0]!;
  const problem = problems[selected.key];
  const showProblem = problem && (checked || problem !== 'empty');
  const orderLocked = queue === 'running';
  const setup = locked ? null : storedSetup();
  const facts = new Map(columns.map(column => [column.id, column]));
  const review = reviewing && changes.length > 0;
  const blocked = orderLocked && changes.some(change => change.kind !== 'changed');

  useLayoutEffect(() => {
    if (focusName.current && nameField.current) { focusName.current = false; nameField.current.focus(); }
    // On a narrow window the settings stand below the list.
    if (picked.current) { picked.current = false; detail.current?.scrollIntoView?.({ block: 'nearest' }); }
    if (movedGrip.current) {
      dialog.current?.querySelector<HTMLElement>(`[data-grip="${movedGrip.current}"]`)?.focus();
      movedGrip.current = undefined;
    }
  });

  const edit = (change: Partial<DraftColumn>) =>
    setDraft(current => current.map(column => column.key === selected.key ? { ...column, ...change } : column));
  function move(key: string, to: number) {
    const next = moveColumn(draft, key, to);
    movedGrip.current = key;
    setHeld(new Set([...held, key]));
    setDraft(next);
    const at = next.findIndex(column => column.key === key);
    announce(t('position', next[at]!.name, at + 1, next.length));
  }
  function add() {
    if (draft.length >= COLUMN_LIMIT) { setNotice('tooMany'); return; }
    const key = 'new-' + ++created.current;
    setDraft([...draft, { key, id: null, name: '', purpose: '', symbol: 'default', tint: 'default' }]);
    select(key);
    setPart('look');
    setChecked(false);
    focusName.current = true;
  }
  function insert() {
    const next = insertSetup(draft, setup!, () => 'new-' + ++created.current);
    if (next.length > COLUMN_LIMIT) { setNotice('tooMany'); return; }
    setDraft(next);
    setNotice('inserted');
  }
  function leave(then = onClose) {
    if (busy) return;
    // A typed model is saved when its field is left.
    if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
    if (changes.length) setLeaving(() => then);
    else then();
  }
  function check(event?: FormEvent) {
    event?.preventDefault();
    if (!changes.length) return;
    const first = problem ? selected.key : Object.keys(problems)[0];
    setChecked(true);
    if (first) { select(first); setPart('look'); focusName.current = true; }
    else { setNotice(undefined); setReviewing(true); }
  }
  async function apply() {
    if (busy) return;
    setBusy(true);
    setNotice(undefined);
    try {
      await save(draft.map(({ id, name, purpose, symbol, tint }) => ({ id, name: name.trim(), purpose: purpose.trim(), symbol, tint })));
      onClose();
    } catch (reason) {
      const text = failureText(reason);
      setNotice(text.includes(TEAM_COLUMN_CONFLICT) || text.includes(COLUMN_PLAN_REFUSED.changed) ? 'changedMeanwhile' : { failed:
        text.includes(COLUMN_PLAN_REFUSED.queue) ? t('queueRuns') : text.includes(COLUMN_PLAN_REFUSED.name) ? t('taken') :
          text.includes(COLUMN_PLAN_REFUSED.limit) ? t('tooMany') : text.startsWith('Eine Pflichtprüfung') ? t('pending') : teamFailure(reason, language) });
    } finally { setBusy(false); }
  }

  const label = (column: DraftColumn) => column.name.trim() || t('unnamed');
  const alert = notice === 'changedMeanwhile' || notice === 'tooMany' || typeof notice === 'object';
  const message = !notice ? null : <p className="column-manager-notice" role={alert ? 'alert' : 'status'}>
    {typeof notice === 'object' ? t('failed', notice.failed) : t(notice)}</p>;

  const flow = details && selected.id && facts.has(selected.id) ? details(selected.id, leave) : null;
  const inFlow = part === 'flow' && flow !== null;
  const look = <div className="column-manager-look">
    {locked ? <>
        <dl>
          <dt>{t('name')}</dt><dd><bdi>{selected.name}</bdi></dd>
          <dt>{t('purpose')}</dt><dd>{selected.purpose ? <bdi>{selected.purpose}</bdi> : t('noPurpose')}</dd>
          <dt>{t('symbol')}</dt><dd><ColumnSymbolIcon symbol={selected.symbol} /> {columnSymbolLabel(selected.symbol, language)}</dd>
          <dt>{t('color')}</dt><dd>{board(selected.tint)}</dd>
        </dl>
        <p>{t(locked)}</p>
      </> : <form onSubmit={check}>
        <label>{t('name')}<input ref={nameField} value={selected.name} maxLength={Math.max(COLUMN_NAME_LIMIT, selected.name.length)}
          aria-invalid={!!showProblem} aria-describedby={showProblem ? ids + 'problem' : undefined}
          onChange={event => edit({ name: event.target.value })} /></label>
        {showProblem && <p className="column-manager-problem" id={ids + 'problem'}>{t(problem)}</p>}
        <label>{t('purpose')}<textarea rows={2} value={selected.purpose} maxLength={COLUMN_PURPOSE_LIMIT} aria-describedby={ids + 'purpose'}
          onChange={event => edit({ purpose: event.target.value.replace(/[\x00-\x1f\x7f]+/g, ' ') })} /></label>
        <small id={ids + 'purpose'}>{t('purposeHint')}</small>
        <div className="column-settings-colors" role="group" aria-label={t('symbol')}><span>{t('symbol')}</span>
          <div>{COLUMN_SYMBOLS.map(symbol => <button key={symbol} type="button" aria-pressed={selected.symbol === symbol}
            onClick={() => edit({ symbol })}><ColumnSymbolIcon symbol={symbol} />{columnSymbolLabel(symbol, language)}</button>)}</div></div>
        <div className="column-settings-colors" role="group" aria-label={t('color')}><span>{t('color')}</span>
          <div>{TEAM_COLUMN_TINTS.map(tint => <button key={tint} type="button" data-tint={tint} aria-pressed={selected.tint === tint}
            onClick={() => edit({ tint })}><span className="column-settings-swatch" aria-hidden="true" />{board(tint)}</button>)}</div></div>
        {selected.id === null && <button type="button" className="text-button" onClick={() => setDraft(draft.filter(item => item !== selected))}>{t('removeNew')}</button>}
        <button type="submit" hidden />
      </form>}
    {facts.get(selected.key)?.startsAgent && <p>{t('startsAgent')}</p>}
    {!locked && removal && selected.id && facts.has(selected.id) && removal(selected.id)}
  </div>;

  return createPortal(<dialog ref={dialog} className="column-manager" aria-labelledby={ids + 'title'}
    onCancel={event => { event.preventDefault(); if (leaving) setLeaving(undefined); else if (review) setReviewing(false); else leave(); }}>
    <header className="column-manager-head">
      <div><h2 id={ids + 'title'}>{review ? t('reviewTitle') : t('title')}</h2><small><bdi>{source}</bdi></small></div>
      <button className="icon-button" type="button" aria-label={t('close')} title={t('close')} disabled={busy} onClick={() => leave()}><X size={19} aria-hidden /></button>
    </header>
    {review ? <div className="column-manager-review">
      {message}
      {draft.filter(column => changes.some(change => change.key === column.key)).map(column =>
        <ReviewTable key={column.key} title={label(column)} cards={facts.get(column.key)?.cards ?? 0} language={language}
          column={column} changes={changes.filter(change => change.key === column.key)} />)}
      {blocked && <p role="alert">{t('queueRuns')}</p>}
      <p>{t('effect')}{team && ' ' + t('effectTeam')}</p>
    </div> : <div className="column-manager-body">
      <section className="column-manager-list" aria-label={t('list')}>
        <ColumnRows draft={draft} selected={selected.key} select={key => { select(key); setChecked(false); picked.current = true; }} move={move}
          sortable={!locked} disabled={orderLocked} language={language} label={label}
          state={key => problems[key] && checked ? t(problems[key]) : changes.some(change => change.key === key)
            ? facts.has(key) ? t('edited') : t('added') : undefined} cards={key => facts.get(key)?.cards ?? 0} />
        {!locked && <button type="button" className="secondary-button small" disabled={orderLocked} onClick={add}><Plus size={15} aria-hidden />{t('add')}</button>}
        {!locked && orderLocked && <p>{t('queueRuns')}</p>}
        <div className="column-manager-setup">
          <button type="button" className="text-button" onClick={() => { copySetup(source, draft.filter(item => item.name.trim())); setNotice('copied'); }}>{t('copySetup')}</button>
          {setup && setup.source !== source && !orderLocked &&
            <button type="button" className="text-button" onClick={insert}>{t('insertSetup', setup.source)}</button>}
        </div>
        <p className="sr-only" role="status">{announcement}</p>
      </section>
      <section ref={detail} className="column-manager-detail" aria-label={label(selected)} key={selected.key}>
        {message}
        {flow ? <CardTabs label={t('parts')} more={t('more')} selected={part} onSelect={setPart} tabs={[
          { id: 'look', label: t('look'), icon: Columns3, content: look },
          { id: 'flow', label: t('flow'), icon: Bot, content: <div className="column-manager-flow">{flow}</div> },
        ]} /> : look}
      </section>
    </div>}
    {!locked && <footer className="column-manager-foot">
      {leaving && changes.length > 0 ? <>
        <strong role="alert">{t('discardQuestion')}</strong>
        <button type="button" className="secondary-button" autoFocus onClick={() => setLeaving(undefined)}>{t('keep')}</button>
        <button type="button" className="danger-button" onClick={leaving}>{t('discard')}</button>
      </> : review ? <>
        <button type="button" className="secondary-button" disabled={busy} onClick={() => setReviewing(false)}>{t('back')}</button>
        <button type="button" className="primary-button" autoFocus disabled={busy || blocked} onClick={() => void apply()}>{busy ? t('saving') : t(team ? 'applyTeam' : 'apply')}</button>
      </> : <>
        <span>{changes.length ? inFlow ? t('unsaved') : '' : t(inFlow ? 'flowHint' : 'noChanges')}</span>
        {inFlow && !changes.length ? <button type="button" className="secondary-button" onClick={() => leave()}>{t('done')}</button> : <>
          <button type="button" className="secondary-button" onClick={() => leave()}>{t('cancel')}</button>
          <button type="button" className="primary-button" disabled={!changes.length} onClick={() => check()}>{t('check')}</button>
        </>}
      </>}
    </footer>}
  </dialog>, document.body);
}

function ReviewTable({ title, cards, language, column, changes }: {
  title: string; cards: number; language: LanguagePreference; column: DraftColumn; changes: ColumnChange[];
}) {
  const t = columnManagerText(language), board = boardLabels(language);
  const show = (field: 'name' | 'purpose' | 'symbol' | 'tint', value: string) => field === 'symbol' ? columnSymbolLabel(value as DraftColumn['symbol'], language) :
    field === 'tint' ? board(value as ColumnTint) : value ? <bdi>{value}</bdi> : t('none');
  const added = changes.find(change => change.kind === 'added');
  const rows = changes.map(change => change.kind === 'moved' ? { name: t('place'), from: change.from, to: change.to } :
    change.kind === 'changed' ? { name: t(change.field === 'tint' ? 'color' : change.field), from: show(change.field, change.from), to: show(change.field, change.to) } : null);
  return <section>
    <h3><ColumnSymbolIcon symbol={column.symbol} /><bdi>{title}</bdi><small>{boardCount(language, 'cards', cards)}</small></h3>
    {added ? <p>{t('isNew', added.to)}{column.purpose && <> · <bdi>{column.purpose}</bdi></>}</p> : <table>
      <thead><tr><td /><th scope="col">{t('before')}</th><th scope="col">{t('after')}</th></tr></thead>
      <tbody>{rows.map(row => row && <tr key={row.name}><th scope="row">{row.name}</th><td>{row.from}</td><td>{row.to}</td></tr>)}</tbody>
    </table>}
  </section>;
}

function ColumnRows({ draft, selected, select, move, sortable, disabled, language, label, state, cards }: {
  draft: DraftColumn[]; selected: string; select: (key: string) => void; move: (key: string, to: number) => void;
  sortable: boolean; disabled: boolean; language: LanguagePreference; label: (column: DraftColumn) => string;
  state: (key: string) => string | undefined; cards: (key: string) => number;
}) {
  const t = columnManagerText(language);
  const list = useRef<HTMLOListElement>(null);
  const [drag, setDrag] = useState<{ key: string; pointer: number; from: number; to: number } | null>(null);
  function target(y: number, from: number) {
    const rows = [...list.current!.children].map(row => row.getBoundingClientRect());
    const before = rows.filter(row => row.top + row.height / 2 < y).length;
    return before > from ? before - 1 : before;
  }
  return <ol ref={list}>{draft.map((column, index) => {
    const name = label(column), note = state(column.key);
    const marker = drag && drag.to === index && drag.to !== drag.from ? drag.to > drag.from ? 'after' : 'before' : undefined;
    return <li key={column.key} className="column-manager-row" data-current={selected === column.key || undefined} data-insert={marker}
      data-dragging={drag?.key === column.key || undefined}>
      {sortable && <button type="button" className="column-grip" data-grip={column.key} disabled={disabled} aria-label={t('move', name)} title={t('moveKeys')}
        aria-description={t('moveKeys')}
        onKeyDown={event => {
          const to = { ArrowUp: index - 1, ArrowDown: index + 1, Home: 0, End: draft.length - 1 }[event.key];
          if (to === undefined || event.altKey || event.ctrlKey || event.metaKey) return;
          event.preventDefault();
          move(column.key, to);
        }}
        onPointerDown={event => {
          if (event.button !== 0 || drag) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          setDrag({ key: column.key, pointer: event.pointerId, from: index, to: index });
        }}
        onPointerMove={event => { if (drag?.pointer === event.pointerId) setDrag({ ...drag, to: target(event.clientY, drag.from) }); }}
        onPointerUp={event => {
          if (drag?.pointer !== event.pointerId) return;
          const to = target(event.clientY, drag.from);
          setDrag(null);
          if (to !== drag.from) move(drag.key, to);
        }}
        onPointerCancel={() => setDrag(null)}><GripVertical size={16} aria-hidden /></button>}
      <button type="button" className="column-manager-pick" aria-current={selected === column.key}
        aria-label={[name, note, boardCount(language, 'cards', cards(column.key))].filter(Boolean).join(', ')} onClick={() => select(column.key)}>
        <span className="column-manager-mark" data-tint={column.tint}><ColumnSymbolIcon symbol={column.symbol} size={15} /></span>
        <bdi>{name}</bdi>
        {note && <small>{note}</small>}
        <span className="count-pill">{cards(column.key)}</span>
      </button>
    </li>;
  })}</ol>;
}
