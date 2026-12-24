import './calendar-day.css';

export interface CalendarDayEntry {
  id: string;
  kind: 'event' | 'planned' | 'completed';
  title: string;
  time?: string;
  onOpen: () => void;
}

const LINES = 3;

/** The whole cell picks its day. Each entry on it opens on its own. */
export function CalendarDay({ day, label, today, selected, entries, more, note, onPick }: {
  day: { day: number; inMonth: boolean };
  label: string; today: boolean; selected: boolean;
  entries: CalendarDayEntry[]; more: (count: number) => string; note?: string;
  onPick: () => void;
}) {
  const shown = entries.length > LINES ? entries.slice(0, LINES - 1) : entries;
  const rest = entries.length - shown.length;
  return <div className={`calendar-day${day.inMonth ? '' : ' adjacent'}${selected ? ' selected' : ''}`}>
    <button type="button" className={`calendar-day-pick${day.inMonth ? '' : ' outside'}`} aria-label={label}
      aria-current={today ? 'date' : undefined} aria-pressed={selected} onClick={onPick}><span>{day.day}</span></button>
    {entries.length > 0 && <ul>{shown.map(entry => <li key={entry.id}>
      <button type="button" className={`calendar-day-entry ${entry.kind}`} title={entry.title} onClick={entry.onOpen}>
        {entry.time && <small>{entry.time}</small>}<span>{entry.title}</span>
      </button>
    </li>)}</ul>}
    {rest > 0 && <small className="calendar-day-more">{more(rest)}</small>}
    {note && <small className="calendar-day-note">{note}</small>}
  </div>;
}
