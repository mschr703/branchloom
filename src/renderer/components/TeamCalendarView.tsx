import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, Clock3, Plus, RefreshCw, X } from 'lucide-react';
import type { TeamCalendarEvent, TeamCalendarMutationInput, TeamCalendarSnapshot } from '../../shared/team-calendar';
import { calendarMonthDays, localDateKey } from '../calendar-model';
import { teamCardCompletions, teamCardPlans, type TeamCalendarCard } from '../team-calendar-progress';
import type { MeetingProposal } from '../meeting-proposal';
import type { TeamProjectMember } from '../../main/team-remote-client';
import { memberColor } from '../../shared/team-member-color';
import { shownFailure } from '../phrase-book';
import { useUiLanguage } from '../ui-language';
import { CalendarDay, useDayLines, type CalendarDayEntry } from './CalendarDay';
import { calendarCopy, calendarFormat } from './calendar-language';
import { GoogleCalendarDialog } from './GoogleCalendarDialog';
import { teamRoleName } from './team-access-language';
import './team-member-color.css';
import './team-calendar-view.css';

type Form = Omit<TeamCalendarMutationInput, 'eventId' | 'expectedRevision' | 'mutationId' | 'startsAt' | 'endsAt' | 'timeZone' | 'cancelled'> &
  { startLocal: string; endLocal: string; startInstant: string | null; endInstant: string | null };
const MEETING_MS = 30 * 60_000;
const wallTime = (value: string): number => Date.parse(value + ':00Z');
const laterBy = (value: string, ms: number): string => new Date(wallTime(value) + ms).toISOString().slice(0, 16);
/** Today starts with the next full hour, any other day at nine. */
function firstSlot(day: string): string {
  const now = new Date();
  if (day !== localDateKey(now)) return day + 'T09:00';
  now.setHours(now.getHours() + 1, 0, 0, 0);
  return localInput(now.toISOString());
}
function emptyForm(day?: string): Form {
  const startLocal = day ? firstSlot(day) : '';
  return { kind: 'meeting', title: '', startLocal, endLocal: startLocal && laterBy(startLocal, MEETING_MS),
    startInstant: null, endInstant: null, agenda: '', participantIds: [], cardId: null };
}
const messageOf = (reason: unknown) => reason instanceof Error ? reason.message : String(reason);
const accessLost = (reason: unknown) => /access was revoked|not permitted|account changed|not saved on this device/i.test(messageOf(reason));
type CalendarError = string | { key: 'staleLink' | 'reloadFailed' | 'required' | 'gap' | 'repeated' | 'order' | 'invalidParticipants' | 'eventChanged' };
const STALE_FOCUS_ERROR = { key: 'staleLink' } as const;
const localInput = (iso: string): string => {
  const date = new Date(iso);
  return `${localDateKey(date)}T${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
};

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
const fromEvent = (event: TeamCalendarEvent): Form => ({ kind: event.kind, title: event.title,
  startLocal: localInput(event.startsAt), endLocal: localInput(event.endsAt), agenda: event.agenda,
  startInstant: event.startsAt, endInstant: event.endsAt,
  participantIds: event.participantIds, cardId: event.cardId });
const eventDay = (event: TeamCalendarEvent): string => localDateKey(new Date(event.startsAt));

function proposedForm(proposal?: MeetingProposal): Form {
  if (!proposal) return emptyForm();
  const { original, title, kind, participantIds, cardId, startLocal, endLocal } = proposal;
  if (original && proposal.action === 'cancel') return fromEvent(original);
  return { ...emptyForm(), title, kind, participantIds, cardId, startLocal, endLocal, agenda: original?.agenda ?? '' };
}

type TimeField = 'start' | 'end';
type TimePart = 'date' | 'time';
function CalendarTime({ label, value, instants, instant, onChange, onOccurrence }: {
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

function MemberName({ member, current }: { member: TeamProjectMember; current: boolean }) {
  const language = useUiLanguage();
  const t = calendarCopy[language];
  const initials = member.displayName.trim().split(/\s+/).slice(0, 2).map((part) => Array.from(part)[0]).join('');
  return <>
    <span className="team-member-avatar" aria-hidden="true" data-color={memberColor(member.id, member.colorKey)}>{initials.toLocaleUpperCase()}</span>
    <span className="calendar-member-name"><bdi>{member.displayName}</bdi>
      <small>{current ? t.current : ''}{teamRoleName(language, member)}</small></span>
  </>;
}

interface TeamCalendarProps {
  workspaceId: string; projectId: string; currentMemberId: string; canManage: boolean;
  members: TeamProjectMember[] | null; cards: TeamCalendarCard[];
  boardTruncated?: boolean;
  focusEvent?: { id: string; startsAt: string; token: number | string } | null;
  onOpenCard: (cardId: string) => void;
  registerLeaveGuard?: (guard: () => boolean) => () => void;
  proposal?: MeetingProposal;
  onConfirmed?: (event: TeamCalendarEvent) => void;
}

export function TeamCalendarView(props: TeamCalendarProps) {
  const t = calendarCopy[useUiLanguage()];
  if (!props.currentMemberId) return <p role="alert">{t.accountError}</p>;
  // Drafts, mutation IDs and pending responses belong to the member who opened the editor.
  return <MemberCalendar key={JSON.stringify([props.workspaceId, props.projectId, props.currentMemberId])} {...props} />;
}

function MemberCalendar({ workspaceId, projectId, currentMemberId, canManage, members, cards,
  boardTruncated, focusEvent, onOpenCard, registerLeaveGuard, proposal, onConfirmed }: TeamCalendarProps) {
  const language = useUiLanguage();
  const t = calendarCopy[language];
  const format = useMemo(() => calendarFormat(language), [language]);
  const scope = useMemo(() => ({ workspaceId, projectId, expectedMemberId: currentMemberId }),
    [workspaceId, projectId, currentMemberId]);
  const [snapshot, setSnapshot] = useState<TeamCalendarSnapshot | null>(null);
  const [error, setError] = useState<CalendarError>('');
  const [notice, setNotice] = useState<'' | 'opened' | 'saved' | 'cancelledEvent' | 'alreadySaved'>('');
  const [stale, setStale] = useState(false);
  const [googleAvailable, setGoogleAvailable] = useState(false);
  useEffect(() => {
    if (proposal || !window.studio.googleCalendarAvailable) return;
    let active = true;
    void window.studio.googleCalendarAvailable().then(available => {
      if (active) setGoogleAvailable(available);
    }).catch(() => undefined);
    return () => { active = false; };
  }, [proposal]);
  const [month, setMonth] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [editing, setEditing] = useState<TeamCalendarEvent | null>(proposal?.original ?? null);
  const [form, setForm] = useState<Form>(() => proposedForm(proposal));
  // The month keeps the page until someone opens an event or plans one.
  const [open, setOpen] = useState(Boolean(proposal));
  const duration = useRef(MEETING_MS);
  const cancelOnly = proposal?.action === 'cancel';
  const conflict = !!editing && !editing.cancelledAt && !!snapshot && !snapshot.events.some(event =>
    event.id === editing.id && event.projectId === projectId && !event.cancelledAt &&
    event.revision === editing.revision && event.startsAt === editing.startsAt);
  const [busy, setBusy] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const detail = useRef<HTMLElement>(null);
  const opener = useRef<HTMLElement | null>(null), focusBack = useRef(false);
  const [grid, lines] = useDayLines();
  const [arrival, setArrival] = useState<{ title: boolean } | null>(null);
  const mutationId = useRef<string | null>(null);
  const snapshotRequestEpoch = useRef(0);
  const focusedSourcePending = useRef(false);
  const editorEpoch = useRef(0);
  const initialForm = useRef(form);
  const beginForm = useCallback((event: TeamCalendarEvent | null, day?: string) => {
    const next = event ? fromEvent(event) : emptyForm(day);
    initialForm.current = next;
    mutationId.current = null;
    setEditing(event); setForm(next); setConfirmCancel(false);
  }, []);
  const resetEditor = useCallback((confirmed: TeamCalendarEvent | null) => {
    editorEpoch.current++;
    setBusy(false); beginForm(confirmed);
  }, [beginForm]);
  const clearAccess = useCallback(() => {
    snapshotRequestEpoch.current++;
    focusedSourcePending.current = false;
    setSnapshot(null); setNotice(''); setStale(false); resetEditor(null); setOpen(Boolean(proposal));
  }, [resetEditor, proposal]);

  // A read-only detail must follow the confirmed event, never the former editor's draft.
  useLayoutEffect(() => {
    if (!canManage) resetEditor(snapshot?.events.find((item) => item.id === editing?.id) ?? null);
  }, [canManage, snapshot, editing?.id, resetEditor]);

  const refresh = useCallback(async (source: 'poll' | 'manual' | 'saved') => {
    if (focusedSourcePending.current) return;
    const request = ++snapshotRequestEpoch.current;
    const editor = editorEpoch.current;
    const current = () => request === snapshotRequestEpoch.current && (source !== 'saved' || editor === editorEpoch.current);
    try {
      const next = await window.studio.teamCalendarEvents(scope);
      if (!current()) return;
      if (next.projectId !== scope.projectId) { clearAccess(); setError({ key: 'staleLink' }); return; }
      setSnapshot(next); setStale(false);
      setError((previous) => source === 'poll' && previous === STALE_FOCUS_ERROR ? previous : '');
    } catch (reason) {
      if (!current()) return;
      if (accessLost(reason)) { clearAccess(); setError(messageOf(reason)); return; }
      setStale(true);
      setError(source === 'saved' ? { key: 'reloadFailed' } : messageOf(reason));
    }
  }, [scope, clearAccess]);

  useEffect(() => {
    let pending = false;
    const load = async () => {
      if (pending || document.hidden) return;
      pending = true;
      try { await refresh('poll'); }
      finally { pending = false; }
    };
    void load();
    const timer = setInterval(() => { void load(); }, 5_000);
    const onVisible = () => { if (!document.hidden) void load(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      snapshotRequestEpoch.current++; editorEpoch.current++;
      clearInterval(timer); document.removeEventListener('visibilitychange', onVisible);
    };
  }, [refresh]);

  // A user can edit the open form while the linked source is being checked.
  const openConfirmedEvent = useEffectEvent((target: TeamCalendarEvent) => {
    if (busy) return;
    if (editing?.id === target.id && editing.revision === target.revision && hasEdits()) { reveal(); return; }
    if (!mayLeave()) return;
    const start = new Date(target.startsAt);
    setMonth(new Date(start.getFullYear(), start.getMonth(), 1));
    setSelectedDay(eventDay(target));
    resetEditor(target); reveal();
    setNotice('opened'); setError('');
  });
  useEffect(() => {
    if (!focusEvent || busy) return;
    let active = true;
    focusedSourcePending.current = true;
    const requestEpoch = ++snapshotRequestEpoch.current;
    // A cached calendar row cannot prove that the linked source still exists at this time.
    if (!hasEdits()) resetEditor(null);
    setNotice(''); setError('');
    void window.studio.teamCalendarEvents(scope).then((current) => {
      if (!active || requestEpoch !== snapshotRequestEpoch.current) return;
      if (current.projectId !== projectId) { clearAccess(); setError(STALE_FOCUS_ERROR); return; }
      setSnapshot(current); setStale(false);
      const target = current.events.find((event) => event.id === focusEvent.id &&
        event.startsAt === focusEvent.startsAt && !event.cancelledAt);
      if (!target) { setError(STALE_FOCUS_ERROR); return; }
      openConfirmedEvent(target);
    }).catch((reason: unknown) => { if (active && requestEpoch === snapshotRequestEpoch.current) {
      if (accessLost(reason)) clearAccess();
      else setStale(true);
      setError(messageOf(reason));
    } }).finally(() => { if (requestEpoch === snapshotRequestEpoch.current) focusedSourcePending.current = false; });
    return () => { active = false;
      if (requestEpoch === snapshotRequestEpoch.current) focusedSourcePending.current = false; };
  }, [focusEvent?.token, focusEvent?.id, focusEvent?.startsAt, scope, clearAccess, resetEditor]);

  const monthPrefix = localDateKey(month).slice(0, 7);
  const visible = useMemo(() => (snapshot?.events ?? []).filter((event) =>
    eventDay(event).startsWith(monthPrefix) && (selectedDay === null || eventDay(event) === selectedDay)),
  [snapshot, monthPrefix, selectedDay]);
  const completions = useMemo(() => teamCardCompletions(cards), [cards]);
  const plans = useMemo(() => teamCardPlans(cards), [cards]);
  const inView = (date: string) => date.startsWith(monthPrefix) && (selectedDay === null || date === selectedDay);
  const visibleCompletions = completions.filter((item) => inView(item.date));
  const visiblePlans = plans.filter((item) => inView(item.date));
  const days = calendarMonthDays(month.getFullYear(), month.getMonth());
  const clock = (iso: string) => new Date(iso).toLocaleTimeString(format.locale, { hour: '2-digit', minute: '2-digit' });
  const byDay = new Map<string, CalendarDayEntry[]>();
  const enter = (date: string, entry: CalendarDayEntry) => byDay.set(date, [...(byDay.get(date) ?? []), entry]);
  if (snapshot) {
    for (const event of snapshot.events) if (!event.cancelledAt)
      enter(eventDay(event), { id: event.id, kind: 'event', title: event.title, time: clock(event.startsAt), onOpen: () => selectEvent(event) });
    for (const item of plans) enter(item.date, { id: item.cardId + ':planned', kind: 'planned', title: item.title, onOpen: () => onOpenCard(item.cardId) });
    for (const item of completions) enter(item.date, { id: item.cardId + ':completed', kind: 'completed', title: item.title, onOpen: () => onOpenCard(item.cardId) });
  }
  const countOf = (date: string, kind: CalendarDayEntry['kind']) => (byDay.get(date) ?? []).filter(entry => entry.kind === kind).length;
  // One list for the month: appointments, planned cards and finished cards in the order of their days.
  const agendaRows = [
    ...visiblePlans.map(item => ({ sort: item.date, item, kind: 'planned' as const, at: null })),
    ...visible.map(event => ({ sort: localInput(event.startsAt), event })),
    ...visibleCompletions.map(item => ({ sort: localInput(item.completedAt), item, kind: 'completed' as const, at: item.completedAt })),
  ].sort((a, b) => a.sort.localeCompare(b.sort));
  const roster = new Map((members ?? []).map((member) => [member.id, member]));
  const unavailable = members ? form.participantIds.filter((id) => !roster.has(id)) : [];
  const cardNames = new Map(cards.map((card) => [card.id, card.title]));
  const todayKey = localDateKey(new Date());
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const startInstants = useMemo(() => form.startLocal ? localTimeInstants(form.startLocal) : [], [form.startLocal]);
  const endInstants = useMemo(() => form.endLocal ? localTimeInstants(form.endLocal) : [], [form.endLocal]);

  function change(patch: Partial<Form> | ((value: Form) => Partial<Form>)) {
    setForm((current) => ({ ...current, ...(typeof patch === 'function' ? patch(current) : patch) }));
    mutationId.current = null;
    setConfirmCancel(false);
    setError('');
  }
  function changeTime(field: TimeField, part: TimePart, value: string) {
    change((current) => {
      const [date = '', time = ''] = (field === 'start' ? current.startLocal : current.endLocal).split('T');
      const local = part === 'date' ? value + 'T' + time : date + 'T' + value;
      if (field === 'end') return { endLocal: local, endInstant: null };
      // The end follows the start, also after a moment in which the start field was half empty.
      const before = wallTime(current.startLocal), length = wallTime(current.endLocal) - before;
      if (length > 0) duration.current = length;
      const moved = Number.isNaN(wallTime(local)) || Number.isNaN(wallTime(current.endLocal)) ? {}
        : { endLocal: laterBy(local, duration.current), endInstant: null };
      return { startLocal: local, startInstant: null, ...moved };
    });
  }
  function reveal(title = false) {
    if (!open) opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setOpen(true); setArrival({ title });
  }
  useLayoutEffect(() => {
    if (!arrival || !detail.current) return;
    if (detail.current.getBoundingClientRect().top > window.innerHeight * .45) detail.current.scrollIntoView?.({ block: 'start' });
    if (arrival.title) detail.current.querySelector<HTMLInputElement>('input[maxlength="160"]')?.focus({ preventScroll: true });
  }, [arrival]);
  function close() {
    if (!mayLeave()) return;
    beginForm(null); setOpen(false); setNotice(''); setError('');
    focusBack.current = true;
  }
  // The panel covers the agenda. What opened it can only take the focus again once the panel has left.
  useLayoutEffect(() => {
    if (open || !focusBack.current) return;
    focusBack.current = false; opener.current?.focus({ preventScroll: true });
  }, [open]);
  function hasEdits() {
    const initial = initialForm.current;
    return form.kind !== initial.kind || form.title !== initial.title || form.agenda !== initial.agenda || form.cardId !== initial.cardId ||
      form.startLocal !== initial.startLocal || form.endLocal !== initial.endLocal ||
      (startInstants.length > 1 && form.startInstant !== initial.startInstant) ||
      (endInstants.length > 1 && form.endInstant !== initial.endInstant) ||
      form.participantIds.length !== initial.participantIds.length || form.participantIds.some(id => !initial.participantIds.includes(id));
  }
  const dirty = canManage && hasEdits();
  function mayLeave() {
    return !busy && (!dirty || window.confirm(t.leave));
  }
  useLayoutEffect(() => registerLeaveGuard?.(mayLeave), [registerLeaveGuard, dirty, busy, t]);
  function showDay(day: string) {
    setSelectedDay(day);
    if (!day.startsWith(monthPrefix)) setMonth(new Date(day + 'T12:00:00'));
  }
  /** The rest of a full day stands in the agenda, which an open appointment would cover. */
  function listDay(day: string) {
    if (busy || open && !mayLeave()) return;
    if (open) { beginForm(null); setOpen(false); setNotice(''); setError(''); }
    showDay(day);
  }
  function pickDay(day: string) {
    showDay(day);
    if (!canManage || busy || hasEdits()) return;
    beginForm(null, day); reveal(true); setNotice(''); setError('');
  }
  function selectEvent(event: TeamCalendarEvent) {
    if (busy) return;
    if (dirty && editing?.id === event.id && editing.revision === event.revision) { reveal(); return; }
    if (!mayLeave()) return;
    beginForm(event); reveal(); setNotice(''); setError('');
  }
  function startNew() {
    if (busy) return;
    if (editing && !mayLeave()) return;
    if (editing || !dirty) {
      beginForm(null, selectedDay ?? localDateKey(new Date()));
      setNotice(''); setError('');
    }
    reveal(true);
  }
  async function save(cancelled = false) {
    if (!snapshot || !canManage || busy || stale || conflict || (cancelled && !editing) ||
      (proposal && (!!editing !== !!proposal.original || cancelled !== cancelOnly))) return;
    const epoch = editorEpoch.current;
    if (!form.title.trim() || [form.startLocal, form.endLocal].some((value) => !value.split('T')[0] || !value.split('T')[1])) {
      setError({ key: 'required' }); return;
    }
    if (!startInstants.length || !endInstants.length) {
      setError({ key: 'gap' }); return;
    }
    const startIso = startInstants.length === 1 ? startInstants[0] : form.startInstant;
    const endIso = endInstants.length === 1 ? endInstants[0] : form.endInstant;
    if (!startIso || !endIso || !startInstants.includes(startIso) || !endInstants.includes(endIso)) {
      setError({ key: 'repeated' }); return;
    }
    const start = new Date(startIso); const end = new Date(endIso);
    if (end <= start) { setError({ key: 'order' }); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      mutationId.current ??= crypto.randomUUID();
      // A manager cancellation retains the exact original times, including zone and seconds.
      const source = cancelOnly && editing ? editing : form;
      const result = await window.studio.saveTeamCalendarEvent({ ...scope,
        eventId: editing?.id ?? null, expectedRevision: editing?.revision ?? 0,
        mutationId: mutationId.current, kind: source.kind, title: source.title,
        startsAt: cancelOnly && editing ? editing.startsAt : start.toISOString(),
        endsAt: cancelOnly && editing ? editing.endsAt : end.toISOString(),
        timeZone: cancelOnly && editing ? editing.timeZone : zone,
        agenda: source.agenda, participantIds: source.participantIds, cardId: source.cardId, cancelled });
      if (epoch !== editorEpoch.current) return;
      if (result.event.projectId !== projectId || (editing && result.event.id !== editing.id) ||
        Boolean(result.event.cancelledAt) !== cancelled) { clearAccess(); setError({ key: 'eventChanged' }); return; }
      window.dispatchEvent(new Event('branchloom:calendar-changed'));
      if (proposal && onConfirmed) { onConfirmed(result.event); return; }
      if (editing) beginForm(result.event); else { beginForm(null); setOpen(false); }
      const day = new Date(result.event.startsAt);
      setMonth(new Date(day.getFullYear(), day.getMonth(), 1));
      setSelectedDay((current) => current ? localDateKey(day) : null);
      setNotice(cancelled ? 'cancelledEvent' : result.repeated ? 'alreadySaved' : 'saved');
      setSnapshot((current) => current ? { ...current, events: [
        ...current.events.filter((item) => item.id !== result.event.id), result.event,
      ].sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.id.localeCompare(b.id)) } : current);
      await refresh('saved');
    } catch (reason) {
      if (epoch !== editorEpoch.current) return;
      const message = messageOf(reason);
      if (accessLost(reason)) { clearAccess(); setError(message); return; }
      if (message.includes('Coordinator is unavailable')) setStale(true);
      setError(message.includes('Calendar details or participants are invalid')
        ? { key: 'invalidParticipants' }
        : message.includes('Team data changed')
          ? { key: 'eventChanged' }
          : message);
    }
    finally { if (epoch === editorEpoch.current) setBusy(false); }
  }
  function shiftMonth(direction: number) {
    setMonth((current) => new Date(current.getFullYear(), current.getMonth() + direction, 1));
    setSelectedDay(null);
  }

  const shown = open && snapshot && (canManage || editing);
  const eventRow = (event: TeamCalendarEvent) => <li key={event.id} className={event.cancelledAt ? 'cancelled' : ''}>
    <time dateTime={event.startsAt}>{new Date(event.startsAt).toLocaleDateString(format.locale, { day: '2-digit', month: 'short' })}<br />{new Date(event.startsAt).toLocaleTimeString(format.locale, { hour: '2-digit', minute: '2-digit' })}–{new Date(event.endsAt).toLocaleString(format.locale, { ...(eventDay(event) !== localDateKey(new Date(event.endsAt)) ? { day: '2-digit', month: 'short' } : {}), hour: '2-digit', minute: '2-digit' })}</time>
    <div><small>{event.kind === 'review' ? t.review : t.meeting}{event.cancelledAt ? t.cancelled : ''}</small>
      <button type="button" onClick={() => selectEvent(event)}>{event.title}</button>
      {event.cardId ? cardNames.has(event.cardId) ? <button type="button" className="team-calendar-card-link" onClick={() => onOpenCard(event.cardId!)}>{cardNames.get(event.cardId)}</button> : <span>{t.cardUnavailable}</span> : null}
      {event.participantIds.length ? <div className="calendar-guests" aria-label={t.people}>{event.participantIds.map((id) => {
        const member = roster.get(id);
        return member ? <span key={id}><bdi>{member.displayName}</bdi>{id === currentMemberId ? t.you : ''}</span> : null;
      })}</div> : null}</div>
  </li>;

  return <section className="team-calendar" aria-label={t.teamCalendar}>
    {!proposal && <header className="team-calendar-header"><h3>{t.teamCalendar}</h3>
      <div className="team-calendar-month"><button type="button" aria-label={t.previous} onClick={() => shiftMonth(-1)}><ChevronLeft size={17} /></button>
        <strong>{format.month(month)}</strong>
        <button type="button" aria-label={t.nextMonth} onClick={() => shiftMonth(1)}><ChevronRight size={17} /></button>
        <button type="button" className="team-calendar-today" onClick={() => showDay(localDateKey(new Date()))}>{t.today}</button>
        {selectedDay ? <button type="button" className="team-calendar-month-all" onClick={() => setSelectedDay(null)}>{t.wholeMonth}</button> : null}</div>
      <div className="team-calendar-top-actions">
        {notice ? <span className="team-calendar-notice" role="status">{t[notice]}</span> : null}
        {googleAvailable && snapshot && <GoogleCalendarDialog scope={scope} snapshot={snapshot} stale={stale} />}
        <button type="button" className="icon-button" aria-label={t.refresh} title={t.refresh} onClick={() => void refresh('manual')}><RefreshCw size={16} /><span className="sr-only">{t.refresh}</span></button>
        {canManage && snapshot && <button type="button" className="primary-button" aria-label={t.newEvent} disabled={busy} onClick={startNew}><Plus size={16} />{t.newItem}</button>}
      </div></header>}
    {error ? <p className="inline-error" role="alert">{typeof error === 'string' ? shownFailure(language, error) : t[error.key]}</p> : null}
    {conflict && !error && <p className="inline-error" role="alert">{t.eventChanged}</p>}
    {proposal && !snapshot && !error && <p role="status">{t.loadingCalendar}</p>}
    {stale && snapshot ? <p className="team-calendar-stale" role="status">{t.stale.replace('{time}', new Date(snapshot.observedAt).toLocaleTimeString(format.locale))}</p> : null}
    {snapshot?.truncated ? <p className="inline-note">{t.truncated}</p> : null}
    <div className={`team-calendar-layout${shown ? ' has-detail' : ''}`}>
      {!proposal && <div className="team-calendar-main">
        <div ref={grid} className="team-calendar-grid calendar-weeks" role="group" aria-label={t.days} style={{ '--weeks': days.length / 7 } as CSSProperties}>
          {format.weekdays.map((day) => <span key={day}>{day}</span>)}
          {days.map((day) => <CalendarDay key={day.date} day={day} today={day.date === todayKey} selected={selectedDay === day.date}
            label={language === 'de'
              ? `${day.date}, ${countOf(day.date, 'event')} Termine, ${countOf(day.date, 'planned')} geplante Karten, ${countOf(day.date, 'completed')} Kartenabschlüsse`
              : `${format.day(day.date)}, ${format.count('events', countOf(day.date, 'event'))}, ${countOf(day.date, 'planned')} ${t.planned}, ${format.count('completions', countOf(day.date, 'completed'))}`}
            lines={lines} entries={byDay.get(day.date) ?? []} more={count => t.more.replace('{count}', String(count))}
            onPick={() => pickDay(day.date)} onMore={() => listDay(day.date)} />)}
        </div>
        <div className="team-calendar-agenda"><div className="team-calendar-agenda-head"><h4>{t.agenda}</h4><small>{selectedDay ? new Date(selectedDay + 'T12:00:00').toLocaleDateString(format.locale, { dateStyle: 'medium' }) : format.month(month)} · {format.count('events', visible.length)} · {format.count('completions', visibleCompletions.length)}{boardTruncated ? t.boardLimit : ''}</small></div>
          {!snapshot ? <p>{error ? t.unavailable : t.loadingCalendar}</p> : !agendaRows.length ? <p>{t.noTeamEvents}</p> : <ol>{agendaRows.map((row) => 'event' in row
            ? eventRow(row.event)
            : <li key={row.item.cardId + row.kind} className={row.kind}>
              <time dateTime={row.at ?? row.item.date}>{new Date(row.at ?? row.item.date + 'T12:00:00').toLocaleDateString(format.locale, { day: '2-digit', month: 'short' })}{row.at && <><br />{clock(row.at)}</>}</time>
              <div><small>{row.kind === 'planned' ? t.planDetail : t.done}</small><button type="button" onClick={() => onOpenCard(row.item.cardId)}>{row.item.title}</button></div>
            </li>)}</ol>}
        </div>
      </div>}
      {shown && <aside ref={detail} className="team-calendar-detail" aria-label={t.details}
        onKeyDown={(event) => { if (event.key === 'Escape' && !proposal) { event.stopPropagation(); close(); } }}>
        <div className="team-calendar-detail-head"><h4>{editing ? t.event : t.newEvent}</h4>
          {!proposal && <button type="button" className="icon-button" aria-label={t.close} title={t.close} onClick={close}><X size={17} /></button>}</div>
        <fieldset disabled={!canManage || busy || cancelOnly || Boolean(editing?.cancelledAt)}><div className="calendar-title-row"><label>{t.kind}<select value={form.kind} onChange={(event) => change({ kind: event.currentTarget.value as Form['kind'] })}><option value="meeting">{t.meeting}</option><option value="review">{t.review}</option></select></label>
          <label>{t.title}<input value={form.title} maxLength={160} onChange={(event) => change({ title: event.currentTarget.value })} /></label></div>
          <div className="team-calendar-time">
            <CalendarTime label={t.start} value={form.startLocal} instants={startInstants} instant={form.startInstant}
              onChange={(part, value) => changeTime('start', part, value)} onOccurrence={(startInstant) => change({ startInstant })} />
            <CalendarTime label={t.end} value={form.endLocal} instants={endInstants} instant={form.endInstant}
              onChange={(part, value) => changeTime('end', part, value)} onOccurrence={(endInstant) => change({ endInstant })} />
          </div>
          <small>{t.zone} · {zone}</small>
          <label>{t.agenda}<textarea value={form.agenda} maxLength={4_000} rows={3} onChange={(event) => change({ agenda: event.currentTarget.value })} /></label>
          <label>{t.card}<select value={form.cardId ?? ''} onChange={(event) => change({ cardId: event.currentTarget.value || null })}><option value="">{t.noCard}</option>{form.cardId && !cardNames.has(form.cardId) ? <option value={form.cardId}>{t.cardUnavailable}</option> : null}{cards.map((card) => <option key={card.id} value={card.id}>{card.title}</option>)}</select></label>
          <fieldset className="team-calendar-participants"><legend>{t.people} · {form.participantIds.length} {t.selected}</legend>
            {!members ? <p>{t.membersLoading}</p> : !members.length ? <p>{t.noMembers}</p> : null}
            {members?.map((member) => <label key={member.id}>
              <MemberName member={member} current={member.id === currentMemberId} />
              <input type="checkbox" checked={form.participantIds.includes(member.id)}
                onChange={(event) => change({ participantIds: event.currentTarget.checked ? [...form.participantIds, member.id] : form.participantIds.filter((id) => id !== member.id) })} />
            </label>)}
            {unavailable.map((id) => <label key={id}><span>{t.memberGone}</span>
              <input type="checkbox" checked onChange={() => change({ participantIds: form.participantIds.filter((value) => value !== id) })} /></label>)}
          </fieldset>
        </fieldset>
        {canManage && !editing?.cancelledAt && <div className="team-calendar-actions">
          <button type="button" className="primary-button small" disabled={busy || stale || conflict}
            onClick={() => void save(cancelOnly)}>{busy ? t.saving : cancelOnly ? t.confirmCancel : editing ? t.save : t.create}</button>
          {editing && !proposal && <button type="button" className="text-button" disabled={busy || stale || conflict}
            onClick={() => { if (confirmCancel) void save(true); else { mutationId.current = null; setConfirmCancel(true); } }}>
            {confirmCancel ? t.confirmCancel : t.cancel}</button>}
        </div>}
      </aside>}
    </div>
  </section>;
}
