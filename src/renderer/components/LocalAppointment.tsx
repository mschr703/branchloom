import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type { LocalCalendarEvent, LocalCalendarRequest, LocalCalendarSnapshot } from '../../shared/local-calendar';
import { MAX_EVENT_MS } from '../../shared/team-calendar';
import { useUiLanguage } from '../ui-language';
import { calendarCopy } from './calendar-language';
import { useAppointmentText } from './appointment-language';
import { appointmentRange, CalendarTime, deviceZone, initialTime, localTimeInstants, MEETING_MS, sameMoments, savedTime, timeChange,
  type TimeField, type TimePart } from './CalendarTime';
import './team-calendar-view.css';

export type CalendarGuard = (guard: () => boolean) => () => void;
export type CalendarCards = { id: string; title: string }[];
export type AppointmentEditor = { day: string; event?: LocalCalendarEvent };

function checked(result: LocalCalendarSnapshot, id: string) {
  if (result.projectId !== id || !Array.isArray(result.events) ||
    result.events.some(event => event.projectId !== id)) throw Error('Local calendar unavailable.');
  return result;
}

/** The parent is keyed to the local project. No local calendar lookup in the shared task view. */
export function useLocalAppointments(projectId?: string) {
  const [events, setEvents] = useState<LocalCalendarEvent[]>();
  const [failed, setFailed] = useState(false);
  const [editor, edit] = useState<AppointmentEditor>();
  const [notice, setNotice] = useState<'saved' | 'cancelledEvent' | 'alreadySaved'>();
  const epoch = useRef(0);
  const saving = useRef(false);
  const unavailable = () => { setEvents(undefined); setFailed(true); edit(undefined); setNotice(undefined); };
  const refresh = useCallback(async () => {
    if (saving.current || !projectId || !window.studio?.localCalendar) return;
    const token = ++epoch.current;
    try {
      const current = checked(await window.studio.localCalendar({ action: 'read', projectId }), projectId);
      if (token === epoch.current) { setFailed(false); setEvents(current.events); }
    } catch { if (token === epoch.current) unavailable(); }
  }, [projectId]);
  useEffect(() => {
    void refresh();
    window.addEventListener('focus', refresh);
    return () => { epoch.current++; window.removeEventListener('focus', refresh); };
  }, [refresh]);
  const open = events && projectId ? (day: string, event?: LocalCalendarEvent) => {
    setNotice(undefined); edit({ day, event });
  } : undefined;
  async function save(input: LocalCalendarRequest) {
    if (saving.current || !projectId || input.projectId !== projectId) return false;
    saving.current = true;
    const token = ++epoch.current;
    try {
      const result = checked(await window.studio.localCalendar(input), projectId);
      if (token !== epoch.current) return false;
      setEvents(result.events);
      setNotice(result.repeated ? 'alreadySaved' : input.action === 'cancel' ? 'cancelledEvent' : 'saved');
      edit(undefined);
      return true;
    } catch (reason) {
      if (token === epoch.current && String(reason).includes('Local calendar unavailable')) unavailable();
      throw reason;
    } finally { saving.current = false; }
  }
  return { events, failed, notice, editor, open, close: () => { edit(undefined); void refresh(); }, refresh, save };
}

function draft({ day, event }: AppointmentEditor) {
  if (!event) return { ...initialTime(day), title: '', location: '', agenda: '', cardId: null as string | null };
  return { title: event.title, location: event.location, agenda: event.agenda, cardId: event.cardId,
    ...savedTime(event) };
}

export function LocalAppointment({ projectId, editor, cards, registerLeaveGuard, save, close, showDay }: {
  projectId: string; editor: AppointmentEditor; cards: CalendarCards; registerLeaveGuard?: CalendarGuard;
  save: (input: LocalCalendarRequest) => Promise<boolean>; close: () => void; showDay: (day: string) => void;
}) {
  const t = calendarCopy[useUiLanguage()];
  const label = useAppointmentText();
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useRef<HTMLInputElement>(null);
  const duration = useRef(MEETING_MS);
  const command = useRef<{ action: string; mutationId: string } | null>(null);
  const initial = useMemo(() => draft(editor), [editor]);
  const [form, set] = useState(initial);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const dirty = JSON.stringify(form) !== JSON.stringify(initial);
  const start = useMemo(() => localTimeInstants(form.startLocal), [form.startLocal]);
  const end = useMemo(() => localTimeInstants(form.endLocal), [form.endLocal]);
  // The zone in which the times of the form were filled in.
  const [zone, setZone] = useState(deviceZone);
  const { event } = editor;
  const mayLeave = useCallback(() => !busy && (!dirty || window.confirm(t.leave)), [busy, dirty, t]);
  useLayoutEffect(() => registerLeaveGuard?.(mayLeave), [registerLeaveGuard, mayLeave]);
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal?.();
    title.current?.focus();
    return () => { node.close?.(); };
  }, []);

  function change(patch: Partial<typeof form>) {
    set(current => ({ ...current, ...patch }));
    setProblem(''); setConfirm(false); command.current = null;
  }
  /** Before anything else happens to the times, they stand in the zone in which the device is now. */
  function zoneMoved() {
    if (deviceZone() === zone) return false;
    change(sameMoments(form, start, end)); setZone(deviceZone()); setProblem(t.zoneChanged);
    return true;
  }
  function changeTime(field: TimeField, part: TimePart, value: string) {
    if (!zoneMoved()) change(timeChange(form, field, part, value, duration));
  }
  async function submit(action: 'save' | 'cancel') {
    if (busy) return;
    if (action === 'cancel' && !confirm) { setConfirm(true); return; }
    if (action === 'save' && zoneMoved()) return;
    const range = appointmentRange(form, start, end, zone, event);
    if (action === 'save') {
      if (!form.title.trim()) { setProblem(t.required); return; }
      if (typeof range === 'string') { setProblem(t[range]); return; }
      if (Date.parse(range.endsAt) - Date.parse(range.startsAt) > MAX_EVENT_MS) {
        setProblem(label('Ein Termin darf höchstens 24 Stunden dauern.')); return;
      }
    }
    if (command.current?.action !== action) command.current = { action, mutationId: crypto.randomUUID() };
    const base = { projectId, expectedRevision: event?.revision ?? 0, mutationId: command.current.mutationId };
    setBusy(true); setProblem('');
    try {
      if (action === 'cancel' && event) await save({ ...base, action, eventId: event.id });
      else if (action === 'save' && typeof range !== 'string') {
        if (await save({ ...base, action, eventId: event?.id ?? null, title: form.title.trim(), location: form.location.trim(),
          agenda: form.agenda.trim(), cardId: form.cardId, ...range })) showDay(form.startLocal.slice(0, 10));
      }
    } catch (error) {
      const message = String(error);
      setProblem(message.includes('Local appointment changed') ? t.eventChanged :
        message.includes('Local calendar full') ? label('Es gibt bereits 500 private Termine. Sage zuerst einen davon ab.') :
        message.includes('Local appointment card unavailable') ? t.cardUnavailable :
        label('Speichern fehlgeschlagen. Prüfe die Eingaben und versuche es erneut.'));
    } finally { setBusy(false); }
  }
  return <dialog ref={dialog} className="local-appointment" aria-label={label('Privater Termin')}
    onCancel={e => { e.preventDefault(); if (mayLeave()) close(); }}
    onKeyDown={e => { if (e.key === 'Escape') e.stopPropagation(); }}>
    <form className="team-calendar-detail" onSubmit={e => { e.preventDefault(); void submit('save'); }}>
      <div className="team-calendar-detail-head"><h4>{label('Privater Termin')}</h4>
        <button type="button" className="icon-button" disabled={busy} aria-label={t.close} onClick={() => { if (mayLeave()) close(); }}>
          <X size={17} aria-hidden="true" /></button>
      </div>
      <p>{label('Nur auf diesem Gerät. Die Angaben bleiben außerhalb des Teams und von Google Kalender.')}</p>
      <fieldset disabled={busy}>
        <label>{t.title}<input ref={title} value={form.title} maxLength={160} onChange={e => change({ title: e.currentTarget.value })} /></label>
        <CalendarTime label={t.start} value={form.startLocal} instants={start} instant={form.startInstant}
          onChange={(part, value) => changeTime('start', part, value)}
          onOccurrence={startInstant => change({ startInstant })} />
        <CalendarTime label={t.end} value={form.endLocal} instants={end} instant={form.endInstant}
          onChange={(part, value) => changeTime('end', part, value)}
          onOccurrence={endInstant => change({ endInstant })} />
        <small>{t.zone} · {zone}</small>
        <label>{label('Ort oder Link')}<input value={form.location} maxLength={500}
          onChange={e => change({ location: e.currentTarget.value })} /></label>
        <label>{t.agenda}<textarea value={form.agenda} maxLength={4000} rows={2}
          onChange={e => change({ agenda: e.currentTarget.value })} /></label>
        {(cards.length > 0 || form.cardId) && <label>{t.card}
          <select value={form.cardId ?? ''} onChange={e => change({ cardId: e.currentTarget.value || null })}>
            <option value="">{t.noCard}</option>
            {form.cardId && !cards.some(card => card.id === form.cardId) && <option value={form.cardId}>{t.cardUnavailable}</option>}
            {cards.map(card => <option key={card.id} value={card.id}>{card.title}</option>)}
          </select>
        </label>}
      </fieldset>
      {problem && <p className="inline-error" role="alert">{problem}</p>}
      <div className="team-calendar-actions">
        <button type="submit" className="primary-button" disabled={busy}>{busy ? t.saving : event ? t.save : t.create}</button>
        {event && <button type="button" className="text-button" disabled={busy} onClick={() => void submit('cancel')}>
          {confirm ? t.confirmCancel : t.cancel}</button>}
      </div>
    </form>
  </dialog>;
}
