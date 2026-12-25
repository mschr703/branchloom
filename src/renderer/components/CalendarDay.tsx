import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import './calendar-day.css';

export interface CalendarDayEntry {
  id: string;
  kind: 'event' | 'planned' | 'completed';
  title: string;
  time?: string;
  onOpen: () => void;
}

/** How many lines a day of this height holds below its number. The sizes belong to calendar-day.css. */
export function dayLines(height: number): number {
  return Math.min(8, Math.max(1, Math.floor((height - 27) / 23)));
}

/** The month always fills the space it has, so a day may be low or high. All days are equally high. */
export function useDayLines(): [RefObject<HTMLDivElement | null>, number] {
  const grid = useRef<HTMLDivElement>(null), [lines, setLines] = useState(3);
  useLayoutEffect(() => {
    if (!grid.current || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      const day = grid.current?.querySelector('.calendar-day');
      if (day?.clientHeight) setLines(dayLines(day.clientHeight));
    };
    const observer = new ResizeObserver(measure);
    observer.observe(grid.current); measure();
    return () => observer.disconnect();
  }, []);
  return [grid, lines];
}

/** The whole cell picks its day. Each entry on it opens on its own. */
export function CalendarDay({ day, label, today, selected, lines, entries, more, note, onPick, onMore }: {
  day: { day: number; inMonth: boolean };
  label: string; today: boolean; selected: boolean; lines: number;
  entries: CalendarDayEntry[]; more: (count: number) => string; note?: string;
  onPick: () => void; onMore: () => void;
}) {
  const shown = entries.length > lines ? entries.slice(0, lines - 1) : entries;
  const rest = entries.length - shown.length;
  return <div className={`calendar-day${day.inMonth ? '' : ' adjacent'}${selected ? ' selected' : ''}`}>
    <button type="button" className={`calendar-day-pick${day.inMonth ? '' : ' outside'}`} aria-label={label}
      aria-current={today ? 'date' : undefined} aria-pressed={selected} onClick={onPick}><span>{day.day}</span></button>
    {note && <small className="calendar-day-note">{note}</small>}
    {shown.length > 0 && <ul>{shown.map(entry => <li key={entry.id}>
      <button type="button" className={`calendar-day-entry ${entry.kind}`} title={entry.title} onClick={entry.onOpen}>
        {entry.time && <small>{entry.time}</small>}<span>{entry.title}</span>
      </button>
    </li>)}</ul>}
    {rest > 0 && <button type="button" className="calendar-day-more" onClick={onMore}>{more(rest)}</button>}
  </div>;
}
