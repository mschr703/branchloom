import { useRef, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useUiLanguage } from '../ui-language';
import { calendarCopy, calendarFormat } from './calendar-language';
import './calendar-head.css';

/** One head for every calendar: the month itself, one group that moves it, and what this place offers. */
export function CalendarHead({ name, level: Heading = 'h2', month, onShift, onToday, status, children }: {
  /** Which calendar this is. The navigation already shows it, so only screen readers hear it again. */
  name: string;
  level?: 'h2' | 'h3';
  month: Date;
  onShift: (step: number) => void;
  onToday: () => void;
  status?: ReactNode;
  children?: ReactNode;
}) {
  const language = useUiLanguage(), t = calendarCopy[language], format = calendarFormat(language);
  const before = useRef(month), step = useRef<'next' | 'previous'>(undefined);
  if (before.current.getTime() !== month.getTime()) {
    step.current = month < before.current ? 'previous' : 'next';
    before.current = month;
  }
  const text = format.month(month);
  return <header className="calendar-head">
    <Heading className="calendar-head-month" aria-label={`${name}: ${text}`} data-step={step.current}>
      <span key={text}>{format.monthParts(month).map(({ type, value }, index) => type === 'month' ? <strong key={index}>{value}</strong> : value)}</span>
    </Heading>
    {status}
    <div className="calendar-head-move" role="group" aria-label={t.monthRange}>
      <button type="button" aria-label={t.previous} title={t.previous} onClick={() => onShift(-1)}><ChevronLeft size={18} aria-hidden="true" /></button>
      <button type="button" className="calendar-head-today" onClick={onToday}>{t.today}</button>
      <button type="button" aria-label={t.nextMonth} title={t.nextMonth} onClick={() => onShift(1)}><ChevronRight size={18} aria-hidden="true" /></button>
    </div>
    {children && <div className="calendar-head-actions">{children}</div>}
  </header>;
}

export type CalendarKind = 'event' | 'planned' | 'completed' | 'run';
const KINDS = ['event', 'planned', 'completed', 'run'] as const;

/** Names the colours that stand in the shown month. A single one needs no key. The line keeps its height, so the month never jumps. */
export function CalendarLegend({ kinds, children }: { kinds: ReadonlySet<CalendarKind>; children?: ReactNode }) {
  const t = calendarCopy[useUiLanguage()];
  const names = { event: t.event, planned: t.planLegend, completed: t.doneLegend, run: t.runLegend };
  return <div className="calendar-legend">
    {kinds.size > 1 && KINDS.filter(kind => kinds.has(kind)).map(kind => <span key={kind}><i className={kind} aria-hidden="true" />{names[kind]}</span>)}
    {children}
  </div>;
}
