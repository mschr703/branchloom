import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { AgentCaption } from './AgentCaption';
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { LocalAppointment, useLocalAppointments, type CalendarCards, type CalendarGuard } from './LocalAppointment';
import { useAppointmentText } from './appointment-language';
import type { ProjectSnapshot } from '../../shared/types';
import { calendarMonthDays, localDateKey, projectAgendaEvents, teamAgendaEvents, withLocalAppointments, type CalendarAgendaEvent } from '../calendar-model';
import { useTeamProjectRead, type TeamReadScope } from './useTeamProjectRead';
import { useUiLanguage } from '../ui-language';
import { CalendarDay, useDayLines } from './CalendarDay';
import { agendaDetail, calendarCopy, calendarFormat } from './calendar-language';
import { meetingCopy } from './meeting-language';
import './project-calendar.css';

const AGENDA_PAGE_SIZE = 20;

type TeamAgendaProps = TeamReadScope & { onOpenCard: (cardId: string) => void };

export function TeamProjectCalendarView(props: TeamAgendaProps) {
  const identity = JSON.stringify([props.workspaceId, props.projectId, props.expectedMemberId]);
  return <TeamAgenda key={identity} {...props} />;
}

function TeamAgenda(props: TeamAgendaProps) {
  const t = calendarCopy[useUiLanguage()];
  const { data, error, refresh } = useTeamProjectRead(props, async (scope) => {
    const [board, page] = await Promise.all([
      window.studio.teamBoard(scope), window.studio.teamMemberRunEvents(scope),
    ]);
    return {
      events: teamAgendaEvents(scope.projectId, board.cards, page.events),
      cardsLimited: board.truncated, runsLimited: page.hasMore,
    };
  });
  if (error) return <div className="standard-page" role="alert">{t.access}
    <button className="text-button" type="button" onClick={refresh}>{t.retry}</button>
  </div>;
  if (!data) return <div className="content-message" role="status">{t.loading}</div>;
  const limits = [data.cardsLimited && t.cardsLimit, data.runsLimited && t.runsLimit].filter(Boolean).join(t.and);
  return <CalendarAgenda agendaEvents={data.events} onOpenCard={props.onOpenCard} team limits={limits} />;
}

export function ProjectCalendarView({ snapshot, onOpenCard, onOpenTeamCalendar, registerLeaveGuard }: { snapshot: ProjectSnapshot;
  registerLeaveGuard?: CalendarGuard;
  onOpenCard: (cardId: string) => void; onOpenTeamCalendar?: (workspaceId: string) => void }) {
  const [teamWorkspaceId, setTeamWorkspaceId] = useState<string | null>(null);
  const projectId = snapshot.project?.id;
  useEffect(() => {
    let active = true;
    setTeamWorkspaceId(null);
    if (onOpenTeamCalendar && projectId) void window.studio.hostedTeamProject(projectId)
      .then((team) => { if (active) setTeamWorkspaceId(team?.workspaceId ?? null); })
      .catch(() => { if (active) setTeamWorkspaceId(null); });
    return () => { active = false; };
  }, [projectId, onOpenTeamCalendar]);
  const agendaEvents = useMemo(() => projectAgendaEvents(snapshot.cards, snapshot.sessions ?? [], snapshot.agents ?? []), [snapshot.cards, snapshot.sessions, snapshot.agents]);
  const local = !snapshot.team && !teamWorkspaceId ? projectId : undefined;
  return <CalendarAgenda key={local ?? 'shared'} projectId={local} cards={snapshot.cards} registerLeaveGuard={registerLeaveGuard}
    agendaEvents={agendaEvents} onOpenCard={onOpenCard} teamWorkspaceId={teamWorkspaceId}
    onOpenTeamCalendar={onOpenTeamCalendar} />;
}

function CalendarAgenda({ agendaEvents: source, onOpenCard, team, limits, teamWorkspaceId, onOpenTeamCalendar,
  projectId, cards, registerLeaveGuard }: {
  projectId?: string; cards?: CalendarCards; registerLeaveGuard?: CalendarGuard;
  agendaEvents: CalendarAgendaEvent[]; onOpenCard: (cardId: string) => void; team?: boolean; limits?: string;
  teamWorkspaceId?: string | null; onOpenTeamCalendar?: (workspaceId: string) => void;
}) {
  const language = useUiLanguage();
  const t = calendarCopy[language];
  const label = useAppointmentText();
  const privateCalendar = useLocalAppointments(projectId);
  const allEvents = useMemo(() => privateCalendar.events?.length
    ? withLocalAppointments(source, privateCalendar.events) : source, [source, privateCalendar.events]);
  const format = useMemo(() => calendarFormat(language), [language]);
  const today = localDateKey(new Date());
  const [month, setMonth] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const [selected, setSelected] = useState(today);
  const [agendaScope, setAgendaScope] = useState<'month' | 'day'>('month');
  const [agendaPage, setAgendaPage] = useState(1);
  const [results, setResults] = useState(true);
  const [grid, lines] = useDayLines();
  const agendaEvents = results ? allEvents : allEvents.filter(item => item.kind !== 'run-ended');
  const events = agendaEvents.filter((item) => item.kind === 'completed' || item.kind === 'planned' || item.kind === 'event');
  const days = calendarMonthDays(month.getFullYear(), month.getMonth());
  const byDate = new Map<string, typeof events>();
  for (const event of events) byDate.set(event.date, [...(byDate.get(event.date) ?? []), event]);
  const monthPrefix = localDateKey(month).slice(0, 7);
  const agenda = agendaScope === 'month' ? agendaEvents.filter((event) => event.date.startsWith(monthPrefix)).reverse()
    : agendaEvents.filter((event) => event.date === selected);
  const agendaPages = Math.max(1, Math.ceil(agenda.length / AGENDA_PAGE_SIZE));
  const currentPage = Math.min(agendaPage, agendaPages);
  const visibleAgenda = agenda.slice((currentPage - 1) * AGENDA_PAGE_SIZE, currentPage * AGENDA_PAGE_SIZE);
  const runStartsByDate = new Map<string, number>();
  const runEndsByDate = new Map<string, number>();
  for (const event of agendaEvents) if (event.kind === 'run-ended') runEndsByDate.set(event.date, (runEndsByDate.get(event.date) ?? 0) + 1);
  for (const event of agendaEvents) if (event.kind === 'run-started') runStartsByDate.set(event.date, (runStartsByDate.get(event.date) ?? 0) + 1);

  function shiftMonth(step: number) {
    const next = new Date(month.getFullYear(), month.getMonth() + step, 1);
    setMonth(next);
    setSelected(localDateKey(next));
    setAgendaScope('month');
    setAgendaPage(1);
  }

  function showDay(day: (typeof days)[number]) {
    setSelected(day.date); setAgendaScope('day'); setAgendaPage(1);
    if (!day.inMonth) setMonth(new Date(`${day.date}T12:00:00`));
  }

  function openEntry(event: CalendarAgendaEvent) {
    if (event.appointment) privateCalendar.open?.(event.date, event.appointment);
    else if (event.cardId) onOpenCard(event.cardId);
  }

  return <section className="project-calendar standard-page" aria-label={t.projectCalendar}>
    <header className="project-calendar-header"><h2>{t.calendar}</h2>
      <div className="project-calendar-month-controls">{teamWorkspaceId && onOpenTeamCalendar ? <button type="button" className="text-button" onClick={() => onOpenTeamCalendar(teamWorkspaceId)}>{t.openTeam}</button> : null}<button type="button" className="icon-button" aria-label={t.previous} onClick={() => shiftMonth(-1)}><ChevronLeft size={17} /></button><strong>{format.month(month)}</strong><button type="button" className="icon-button" aria-label={t.nextMonth} onClick={() => shiftMonth(1)}><ChevronRight size={17} /></button><button type="button" className="secondary-button small" onClick={() => { const now = new Date(); setMonth(new Date(now.getFullYear(), now.getMonth(), 1)); setSelected(localDateKey(now)); setAgendaScope('day'); setAgendaPage(1); }}>{t.today}</button></div>
      {privateCalendar.open && <button className="primary-button small local-new" type="button"
        onClick={() => privateCalendar.open?.(selected)}><Plus size={16} aria-hidden="true" />{t.newEvent}</button>}
    </header>
    {privateCalendar.failed && <p role="alert">{t.unavailable}{' '}
      <button type="button" className="text-button" onClick={() => void privateCalendar.refresh()}>{t.retry}</button></p>}
    {privateCalendar.notice && <p className="project-calendar-help" role="status">{t[privateCalendar.notice]}</p>}
    {limits && <p className="project-calendar-help" role="status">{t.limits.replace('{limits}', limits)}</p>}
    <div className="project-calendar-body"><div className="project-calendar-month">
    <div className="project-calendar-legend">
      <span><i className="planned" aria-hidden="true" />{t.planLegend}</span>
      <span><i className="completed" aria-hidden="true" />{t.doneLegend}</span>
      <span><i className="run" aria-hidden="true" />{t.runLegend}</span>
      {allEvents.some(event => event.kind === 'run-ended') && <label className="calendar-outcomes">
        <input type="checkbox" checked={results} onChange={event => {
          setResults(event.currentTarget.checked); setAgendaPage(1);
        }} />{meetingCopy(language)('results')}
      </label>}
    </div>
    <div ref={grid} className="project-calendar-grid calendar-weeks" role="group" aria-label={format.month(month)} style={{ '--weeks': days.length / 7 } as CSSProperties}>
      {format.weekdays.map((day) => <span key={day}>{day}</span>)}
      {days.map((day) => {
        const items = byDate.get(day.date) ?? [];
        const planned = items.filter((item) => item.kind === 'planned').length;
        const completed = items.filter(item => item.kind === 'completed').length;
        const appointments = items.length - planned - completed;
        const runs = runStartsByDate.get(day.date) ?? 0;
        const ends = runEndsByDate.get(day.date) ?? 0;
        const endLabel = team ? format.count('results', ends) : `${ends} ${t.ended}`;
        return <CalendarDay key={day.date} day={day} today={today === day.date} selected={selected === day.date && agendaScope === 'day'}
          label={`${format.day(day.date)}: ${planned} ${t.planned}, ${completed} ${t.completed}, ${team ? t.teamStarts : t.localStarts} ${runs}, ${team ? t.teamResults : t.localResults} ${ends}` +
            (privateCalendar.open ? ' · ' + format.count('events', appointments) + ' · ' + t.newEvent : '')}
          entries={items.map(item => ({ id: item.id, title: item.title, kind: item.appointment ? 'event' : item.kind === 'planned' ? 'planned' : 'completed',
            time: item.appointment && item.time ? format.time(item.time) : undefined, onOpen: () => openEntry(item) }))}
          lines={lines} more={count => t.more.replace('{count}', String(count))} note={runs ? format.count('starts', runs) : ends ? endLabel : undefined}
          onPick={() => { showDay(day); privateCalendar.open?.(day.date); }} onMore={() => showDay(day)} />;
      })}
    </div>
    </div><section className="project-calendar-agenda" aria-label={t.agendaLabel}><div className="project-calendar-agenda-head"><div><h3>{t.agenda}</h3><p>{agendaScope === 'month' ? format.month(month) : format.day(selected)} · {format.count('entries', agenda.length)}</p></div><div className="project-calendar-agenda-scope" role="group" aria-label={t.range}><button type="button" aria-pressed={agendaScope === 'month'} onClick={() => { setAgendaScope('month'); setAgendaPage(1); }}>{t.month}</button><button type="button" aria-pressed={agendaScope === 'day'} onClick={() => { setAgendaScope('day'); setAgendaPage(1); }}>{t.day}</button></div></div>
      {visibleAgenda.length ? <ul>{visibleAgenda.map((event) => {
        const detail = event.appointment ? [label('Privater Termin'), event.appointment.location].filter(Boolean).join(' · ')
          : agendaDetail(event, language, Boolean(team));
        return <li key={event.id} className={`project-calendar-event is-${event.kind}`}>
          <time dateTime={event.time ? `${event.date}T${event.time}` : event.date}>
            {new Date(`${event.date}T12:00:00`).toLocaleDateString(format.locale, { day: '2-digit', month: 'short' })}
            {event.time ? <small>{format.time(event.time)}</small> : null}
          </time>
          <span className="project-calendar-event-mark" aria-hidden="true" />
          <div><small>{typeof detail === 'string' ? detail : <AgentCaption caption={detail} />}</small>
            {event.cardId || event.appointment ? <button type="button" onClick={() => openEntry(event)}>{event.title}</button> :
              <strong>{event.title === calendarCopy.de.missingCard ? t.missingCard : event.title}</strong>}
          </div>
        </li>;
      })}</ul> : <p>{t.noEvents}</p>}
      {agendaPages > 1 ? <nav className="project-calendar-agenda-pages" aria-label={t.pagination}><button type="button" className="text-button" disabled={currentPage === 1} onClick={() => setAgendaPage(currentPage - 1)}>{t.back}</button><span>{t.page.replace('{page}', String(currentPage)).replace('{pages}', String(agendaPages))}</span><button type="button" className="text-button" disabled={currentPage === agendaPages} onClick={() => setAgendaPage(currentPage + 1)}>{t.forward}</button></nav> : null}
    </section>
    </div>{!team && !agendaEvents.length ? <p className="project-calendar-help">
      {privateCalendar.open ? label('Wähle einen Tag, um einen privaten Termin anzulegen.') : t.help}</p> : null}
    {projectId && privateCalendar.editor && <LocalAppointment editor={privateCalendar.editor}
      projectId={projectId} cards={cards ?? []} save={privateCalendar.save} close={privateCalendar.close}
      registerLeaveGuard={registerLeaveGuard} showDay={date => {
        setSelected(date); setMonth(new Date(date + 'T12:00:00')); setAgendaScope('day'); setAgendaPage(1);
      }} />}
  </section>;
}
