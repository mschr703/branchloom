import { CalendarDays, Clock3 } from 'lucide-react';
import { localDateKey } from '../calendar-model';
import { useUiLanguage } from '../ui-language';
import { calendarCopy } from './calendar-language';

export const MEETING_MS = 30 * 60_000;
const wallTime = (value: string): number => Date.parse(value + ':00Z');
const laterBy = (value: string, ms: number): string => new Date(wallTime(value) + ms).toISOString().slice(0, 16);
/** Today starts with the next full hour, any other day at nine. */
function firstSlot(day: string): string {
  const now = new Date();
  if (day !== localDateKey(now)) return day + 'T09:00';
  now.setHours(now.getHours() + 1, 0, 0, 0);
  return localDateKey(now) === day ? localInput(now.toISOString()) : day + 'T23:30';
}

export interface AppointmentTime {
  startLocal: string;
  endLocal: string;
  startInstant: string | null;
  endInstant: string | null;
}

export function initialTime(day?: string): AppointmentTime {
  const startLocal = day ? firstSlot(day) : '';
  return { startLocal, endLocal: startLocal && laterBy(startLocal, MEETING_MS), startInstant: null, endInstant: null };
}

export const localInput = (iso: string): string => {
  const date = new Date(iso);
  return `${localDateKey(date)}T${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
};

export const deviceZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
/** The device moved to another zone while a form was open. Its fields then show the same moments anew.
 * `starts` and `ends` must come from the zone in which the fields were filled. */
export function sameMoments(form: AppointmentTime, starts: string[], ends: string[]): AppointmentTime {
  const start = starts.length === 1 ? starts[0]! : form.startInstant, end = ends.length === 1 ? ends[0]! : form.endInstant;
  return { startLocal: start ? localInput(start) : form.startLocal, endLocal: end ? localInput(end) : form.endLocal,
    startInstant: start, endInstant: end };
}

type SavedTime = { startsAt: string; endsAt: string; timeZone: string };
const minute = (iso: string) => new Date(Math.floor(Date.parse(iso) / 60_000) * 60_000).toISOString();
export function savedTime(event: SavedTime): AppointmentTime {
  return { startLocal: localInput(event.startsAt), endLocal: localInput(event.endsAt),
    startInstant: minute(event.startsAt), endInstant: minute(event.endsAt) };
}

// Local date and time fields have no offset. Enumerate the device zone's offsets around this
// wall time, then retain only instants that actually render as the entered time.
// A spring gap has zero matches; an autumn overlap has two.
export function localTimeInstants(value: string): string[] {
  const parts = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!parts) return [];
  const [, yearText, monthText, dayText, hourText, minuteText] = parts;
  const year = Number(yearText); const month = Number(monthText); const day = Number(dayText);
  const hour = Number(hourText); const minute = Number(minuteText);
  const naive = Date.UTC(year, month - 1, day, hour, minute);
  const check = new Date(naive);
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 ||
      check.getUTCDate() !== day || check.getUTCHours() !== hour || check.getUTCMinutes() !== minute) return [];
  const offsets = new Set<number>();
  for (let delta = -24 * 60; delta <= 24 * 60; delta += 30) {
    offsets.add(new Date(naive + delta * 60_000).getTimezoneOffset());
  }
  return [...offsets].map((offset) => new Date(naive + offset * 60_000))
    .filter((date) => localInput(date.toISOString()) === value)
    .map((date) => date.toISOString()).sort();
}

function occurrenceLabel(iso: string, index: number, t: typeof calendarCopy.de): string {
  const offset = -new Date(iso).getTimezoneOffset();
  const sign = offset >= 0 ? '+' : '-';
  const absolute = Math.abs(offset);
  return `${index === 0 ? t.first : t.second} · UTC${sign}${String(Math.floor(absolute / 60)).padStart(2, '0')}:${String(absolute % 60).padStart(2, '0')}`;
}

export function timeChange(current: AppointmentTime, field: TimeField, part: TimePart, value: string,
  duration: { current: number }): Partial<AppointmentTime> {
  const [date = '', time = ''] = (field === 'start' ? current.startLocal : current.endLocal).split('T');
  const local = part === 'date' ? value + 'T' + time : date + 'T' + value;
  if (field === 'end') return { endLocal: local, endInstant: null };
  // The end follows the start, also after a moment in which the start field was half empty.
  const before = wallTime(current.startLocal), length = wallTime(current.endLocal) - before;
  if (length > 0) duration.current = length;
  const moved = Number.isNaN(wallTime(local)) || Number.isNaN(wallTime(current.endLocal)) ? {}
    : { endLocal: laterBy(local, duration.current), endInstant: null };
  return { startLocal: local, startInstant: null, ...moved };
}

export function appointmentRange(form: AppointmentTime, starts: string[], ends: string[], zone: string, original?: SavedTime | null) {
  if ([form.startLocal, form.endLocal].some(value => !value.split('T')[0] || !value.split('T')[1])) return 'required';
  if (!starts.length || !ends.length) return 'gap';
  const start = starts.length === 1 ? starts[0] : form.startInstant;
  const end = ends.length === 1 ? ends[0] : form.endInstant;
  if (!start || !end || !starts.includes(start) || !ends.includes(end)) return 'repeated';
  // The controls show minutes. Preserve the full instant of each unchanged endpoint, including
  // the chosen occurrence of an overlap. The original start is part of the reminder identity.
  const startsAt = original && minute(original.startsAt) === start ? original.startsAt : start;
  const endsAt = original && minute(original.endsAt) === end ? original.endsAt : end;
  if (endsAt <= startsAt) return 'order';
  const unchanged = original && original.startsAt === startsAt && original.endsAt === endsAt;
  return { startsAt, endsAt, timeZone: unchanged ? original.timeZone : zone };
}

export type TimeField = 'start' | 'end';
export type TimePart = 'date' | 'time';
export function CalendarTime({ label, value, instants, instant, onChange, onOccurrence }: {
  label: string; value: string; instants: string[]; instant: string | null;
  onChange: (part: TimePart, value: string) => void; onOccurrence: (value: string | null) => void;
}) {
  const language = useUiLanguage();
  const t = calendarCopy[language];
  const [day = '', time = ''] = value.split('T');
  return <div className="calendar-time-row" role="group" aria-label={label}>
    <span>{label}</span>
    <label><CalendarDays size={16} aria-hidden="true" />
      <input type="date" lang={language} aria-label={label + ' – ' + t.date} value={day} onChange={(event) => onChange('date', event.currentTarget.value)} />
    </label>
    <label><Clock3 size={16} aria-hidden="true" />
      <input type="time" lang={language} aria-label={label + ' – ' + t.time} value={time} onChange={(event) => onChange('time', event.currentTarget.value)} />
    </label>
    {instants.length > 1 && <select aria-label={label + t.overlap} value={instant ?? ''} onChange={(event) => onOccurrence(event.currentTarget.value || null)}>
      <option value="">{t.chooseHour}</option>{instants.map((iso, index) => <option key={iso} value={iso}>{occurrenceLabel(iso, index, t)}</option>)}
    </select>}
    {day && time && !instants.length && <small role="alert">{t.invalidTime}</small>}
  </div>;
}
