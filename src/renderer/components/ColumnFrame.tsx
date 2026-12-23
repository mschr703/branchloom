import { ChevronsLeft, ChevronsRight } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ComponentPropsWithoutRef, type CSSProperties } from 'react';
import { flushSync } from 'react-dom';
import { boardSizeText } from '../board-size-language';
import { COLUMN_MAX, COLUMN_MIN, setColumnWidth, useBoardSize } from '../board-size';
import type { LanguagePreference } from '../language';
import { reducedMotion } from '../motion';
import { SizeHandle } from './SizeHandle';
import './column-frame.css';

const NARROW = 44;

/** The outside of a column in both boards: its width on this device and, while it is empty, the narrow form.
 * `empty` means that the column holds no card at all, not that a filter hides them. */
export function ColumnFrame({ column, language, empty, keepOpen, dragging, dropTarget, className = '', children, ...section }: {
  column: { id: string; name: string }; language: LanguagePreference;
  empty: boolean; keepOpen?: boolean; dragging: boolean; dropTarget: boolean;
} & ComponentPropsWithoutRef<'section'>) {
  const t = boardSizeText(language);
  const { narrowEmpty, columns, width } = useBoardSize();
  const own = columns[column.id];
  const [opened, setOpened] = useState(false);
  const [reached, setReached] = useState(false);
  const frame = useRef<HTMLElement>(null);
  if (opened && !empty) setOpened(false);
  if (dropTarget && !reached) setReached(true);
  useEffect(() => {
    if (dragging || !reached) return;
    // The board still has to confirm the drop. Closing at once would make the column jump twice.
    const wait = window.setTimeout(() => setReached(false), 2000);
    return () => window.clearTimeout(wait);
  }, [dragging, reached]);

  const mayClose = narrowEmpty && empty && !keepOpen;
  const narrow = mayClose && !opened && !reached;
  const was = useRef(narrow);
  useLayoutEffect(() => {
    if (was.current === narrow) return;
    was.current = narrow;
    const column = frame.current!, room = column.parentElement!.clientWidth || Infinity;
    slideAside(column, narrow ? Math.min(own ?? width, room) - NARROW : NARROW - column.offsetWidth);
  }, [narrow]);
  const toggle = (open: boolean) => {
    flushSync(() => setOpened(open));
    frame.current?.querySelector<HTMLElement>('.column-narrow-toggle')?.focus({ preventScroll: true });
    frame.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  };
  return <section {...section} ref={frame} className={`board-column${narrow ? ' is-narrow' : ''}${dropTarget ? ' is-drop-target' : ''} ${className}`.trimEnd()}
    style={own && !narrow ? { '--column-width': `${own}px` } as CSSProperties : undefined}
    // Opening puts new content below the pointer. Without this answer a drop at that moment would be lost.
    onDragEnter={dragging ? event => event.preventDefault() : undefined}>
    {narrow ? <button type="button" className="column-narrow-toggle" aria-label={t('openEmpty', column.name)} title={t('openEmpty', column.name)}
      // A drop is lost when its target disappears, so a dragged card has to be over the column itself.
      style={dragging ? { pointerEvents: 'none' } : undefined} onClick={() => toggle(true)}><ChevronsRight size={16} aria-hidden /><bdi>{column.name}</bdi></button> : <>
      {children}
      {mayClose && opened && <button type="button" className="column-narrow-toggle" onClick={() => toggle(false)}>
        <ChevronsLeft size={16} aria-hidden />{t('closeEmpty')}</button>}
      <WidthHandle column={column} language={language} own={own} />
    </>}
  </section>;
}

/** The columns behind a changed one move to their new place instead of jumping there. */
function slideAside(column: HTMLElement, shift: number) {
  if (reducedMotion()) return;
  for (let next = column.nextElementSibling; next; next = next.nextElementSibling)
    next.animate?.([{ transform: `translateX(${shift}px)` }, { transform: 'none' }], { duration: 180, easing: 'ease-out', composite: 'add' });
}

function WidthHandle({ column, language, own }: { column: { id: string; name: string }; language: LanguagePreference; own?: number }) {
  const t = boardSizeText(language);
  const columnOf = (handle: HTMLElement) => handle.closest<HTMLElement>('.board-column')!;
  return <SizeHandle edge="right" label={t('columnWidth', column.name)} hint={t('columnWidthHint')}
    own={own} usual={useBoardSize().width} min={COLUMN_MIN} max={COLUMN_MAX} target={columnOf}
    paint={(handle, value) => {
      if (value) columnOf(handle).style.setProperty('--column-width', `${value}px`);
      else columnOf(handle).style.removeProperty('--column-width');
    }}
    onChange={value => setColumnWidth(column.id, value)} />;
}
