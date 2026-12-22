import { GripVertical } from 'lucide-react';
import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { validColumnOrder } from '../../shared/team-board-column';
import { boardLabels } from '../board-language';
import type { LanguagePreference } from '../language';
import './column-grip.css';

const copy = {
  de: { move: 'Spalte verschieben', keys: 'Mit ← → wählen, mit Eingabe bestätigen, mit Esc abbrechen', before: 'vor', after: 'nach',
    failed: 'Spaltenreihenfolge nicht bestätigt. Bitte aktualisieren.' },
  en: { move: 'Move column', keys: 'Choose with ← →, confirm with Enter, cancel with Esc', before: 'before', after: 'after',
    failed: 'Column order not confirmed. Please refresh.' },
  fr: { move: 'Déplacer la colonne', keys: 'Choisissez avec ← →, validez avec Entrée, annulez avec Échap', before: 'avant', after: 'après',
    failed: 'Ordre des colonnes non confirmé. Actualisez le tableau.' },
  'zh-CN': { move: '移动列', keys: '用 ← → 选择，按 Enter 确认，按 Esc 取消', before: '之前', after: '之后',
    failed: '列顺序未确认，请刷新看板。' },
  ru: { move: 'Переместить столбец', keys: 'Выбор ← →, подтверждение Enter, отмена Esc', before: 'перед', after: 'после',
    failed: 'Порядок столбцов не подтверждён. Обновите доску.' },
};

type Column = { id: string; name: string };
type Move = { id: string; targetColumnId: string; expectedOrder: string };
type Selection = { from: number; to: number; mode: 'pointer' | 'keys' };
type Props = {
  columns: Column[]; scope: string; language: LanguagePreference; revision?: string; enabled: boolean;
  move: (input: Move) => Promise<boolean>; children: ReactNode;
};
type Controls = {
  columns: Column[]; language: LanguagePreference; scope: string; pending: boolean;
  selection: Selection | null; select: (next: Selection | null) => void; commit: (next: Selection, button: HTMLButtonElement) => void;
};
const Grips = createContext<Controls | null>(null);

/** Leave the DOM order alone until the store or coordinator confirms the move. */
export function ColumnOrder({ columns, scope, revision, enabled, language, move, children }: Props) {
  const [selection, select] = useState<Selection | null>(null);
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState('');
  const active = enabled && columns.length > 1 && validColumnOrder(revision);
  const stamp = JSON.stringify([scope, revision, active]);
  const last = useRef(stamp);
  useLayoutEffect(() => { last.current = stamp; select(null); setFeedback(''); }, [stamp]);
  const t = copy[language];
  const from = selection && columns[selection.from], to = selection && columns[selection.to];
  const side = selection && selection.from < selection.to ? 'after' : 'before';

  async function commit(next: Selection, button: HTMLButtonElement) {
    select(null);
    if (!active || pending || stamp !== last.current || next.from === next.to) return;
    const source = columns[next.from], target = columns[next.to];
    if (!source || !target) return;
    setPending(true); setFeedback('');
    let ok = false;
    try { ok = await move({ id: source.id, targetColumnId: target.id, expectedOrder: revision }); }
    catch { /* Do not retry an unconfirmed write. */ }
    finally { setPending(false); }
    if (ok) {
      const labels = boardLabels(language);
      setFeedback(labels('columnMoved', source.name, labels(next.from < next.to ? 'right' : 'left')));
      requestAnimationFrame(() => {
        if (button.isConnected && (document.activeElement === button || document.activeElement === document.body)) {
          button.focus({ preventScroll: true });
          button.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
        }
      });
    } else if (stamp === last.current) setFeedback(t.failed);
  }

  return <Grips.Provider value={active ? { columns, language, scope: stamp, selection, select, pending, commit } : null}>
    {children}
    {feedback && <p className={feedback === t.failed ? 'inline-error' : 'sr-only'} role="status">{feedback}</p>}
    {active && selection && from && to && createPortal(<div className="column-grip-preview" role="status">
      <bdi>{from.name}</bdi>{from !== to && <> {language === 'zh-CN' ? <><bdi>{to.name}</bdi>{t[side]}</> : <>{t[side]} <bdi>{to.name}</bdi></>}</>}
      <span>{selection.to + 1} / {columns.length}</span>
      {selection.mode === 'keys' && <small>{t.keys}</small>}
    </div>, document.body)}
  </Grips.Provider>;
}

type Drag = { pointerId: number; x: number; y: number; moved: boolean; scroll: HTMLElement; frame?: number; to?: number };

export function ColumnGrip({ column }: { column: Column }) {
  const controls = useContext(Grips);
  if (!controls) return null;
  return <Handle {...controls} column={column} />;
}

function Handle({ columns, language, selection, select, pending, commit, column, scope }: Controls & { column: Column }) {
  const drag = useRef<Drag | null>(null);
  const index = columns.findIndex(c => c.id === column.id);
  const active = selection?.from === index;
  const marker = !active && selection?.to === index ? selection.from < index ? 'after' : 'before' : undefined;
  const t = copy[language];
  function reset() {
    const current = drag.current;
    if (current?.frame !== undefined) cancelAnimationFrame(current.frame);
    drag.current = null;
  }
  useLayoutEffect(() => reset, [scope]);
  function cancel() { reset(); select(null); }
  function choose(button: HTMLButtonElement, to: number) {
    const target = Math.max(0, Math.min(columns.length - 1, to));
    select({ mode: 'keys', from: index, to: target });
    button.closest('.board-columns')?.querySelectorAll<HTMLElement>(':scope > .board-column')[target]
      ?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }
  function toggle(button: HTMLButtonElement) {
    if (pending) return;
    if (active && selection) commit(selection, button);
    else choose(button, index);
  }
  function track(current: Drag) {
    if (current.frame !== undefined) cancelAnimationFrame(current.frame);
    current.frame = undefined;
    const { scroll, x, y } = current;
    const rect = scroll.getBoundingClientRect();
    const inside = x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
    const target = inside ? [...scroll.querySelectorAll<HTMLElement>(':scope > .board-columns > .board-column')].findIndex(node => {
      const bounds = node.getBoundingClientRect();
      return x >= bounds.left - 7 && x <= bounds.right + 7;
    }) : -1;
    if (target !== current.to) {
      current.to = target;
      select(target >= 0 ? { from: index, to: target, mode: 'pointer' } : null);
    }
    if (!inside) return;
    const step = x < rect.left + 38 ? -10 : x > rect.right - 38 ? 10 : 0;
    if (step && (step < 0 ? scroll.scrollLeft > 0 : scroll.scrollLeft + scroll.clientWidth < scroll.scrollWidth)) {
      current.frame = requestAnimationFrame(() => {
        if (drag.current !== current) return;
        scroll.scrollLeft += step;
        track(current);
      });
    }
  }
  return <button type="button" className="column-grip" aria-pressed={active} aria-disabled={pending}
    data-insert={marker} aria-label={t.move + ' · ' + column.name} aria-description={t.keys}
    title={t.move + ' · ' + t.keys} onBlur={cancel}
    onClick={event => { if (!event.detail) toggle(event.currentTarget); }}
    onKeyDown={event => {
      if (event.key === 'Escape') {
        event.preventDefault(); cancel();
        event.currentTarget.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
        return;
      }
      if (pending || drag.current || event.altKey || event.ctrlKey || event.metaKey) return;
      const at = active && selection ? selection.to : index;
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        if (!event.repeat) toggle(event.currentTarget);
      } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight' || event.key === 'Home' || event.key === 'End') {
        event.preventDefault();
        choose(event.currentTarget, event.key === 'Home' ? 0 : event.key === 'End' ? columns.length - 1 :
          at + (event.key === 'ArrowLeft' ? -1 : 1));
      }
    }}
    onPointerDown={event => {
      const scroll = event.currentTarget.closest<HTMLElement>('.board-scroll');
      if (pending || !scroll || event.button !== 0 || drag.current || event.isPrimary === false) return;
      event.currentTarget.focus({ preventScroll: true });
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, moved: false, scroll };
    }}
    onPointerMove={event => {
      const current = drag.current;
      if (!current || current.pointerId !== event.pointerId) return;
      if (!current.moved && Math.abs(event.clientX - current.x) < 5) return;
      current.moved = true;
      current.x = event.clientX; current.y = event.clientY;
      track(current);
    }}
    onPointerUp={event => {
      const current = drag.current;
      if (!current || current.pointerId !== event.pointerId) return;
      if (!current.moved) { reset(); toggle(event.currentTarget); return; }
      current.x = event.clientX; current.y = event.clientY;
      track(current);
      reset();
      commit({ mode: 'pointer', from: index, to: current.to ?? -1 }, event.currentTarget);
    }}
    onPointerCancel={cancel} onLostPointerCapture={() => { if (drag.current) cancel(); }}>
    <GripVertical size={16} aria-hidden />
  </button>;
}
