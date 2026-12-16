import { useEffect, useMemo, useState } from 'react';
import { AgentCaption } from './AgentCaption';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { ProjectSnapshot } from '../../shared/types';
import { calendarMonthDays, localDateKey, projectAgendaEvents, teamAgendaEvents, type CalendarAgendaEvent } from '../calendar-model';
import { useTeamProjectRead, type TeamReadScope } from './useTeamProjectRead';
import './project-calendar.css';

const weekdays = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
const monthLabel = (date: Date) => date.toLocaleDateString('de-DE', { month: 'long', year: 'numeric' });
const AGENDA_PAGE_SIZE = 20;

type TeamAgendaProps = TeamReadScope & { onOpenCard: (cardId: string) => void };

export function TeamProjectCalendarView(props: TeamAgendaProps) {
  const identity = JSON.stringify([props.workspaceId, props.projectId, props.expectedMemberId]);
  return <TeamAgenda key={identity} {...props} />;
}

function TeamAgenda(props: TeamAgendaProps) {
  const { data, error, refresh } = useTeamProjectRead(props, async (scope) => {
    const [board, page] = await Promise.all([
      window.studio.teamBoard(scope), window.studio.teamMemberRunEvents(scope),
    ]);
    return {
      events: teamAgendaEvents(scope.projectId, board.cards, page.events),
      limits: [board.truncated && 'die ersten 200 Karten', page.hasMore && 'die letzten 100 Laufmeldungen']
        .filter(Boolean).join(' und '),
    };
  });
  if (error) return <div className="standard-page" role="alert">{error}
    <button className="text-button" type="button" onClick={refresh}>Erneut prüfen</button>
  </div>;
  if (!data) return <div className="content-message" role="status">Aufgaben und Läufe werden geladen…</div>;
  return <CalendarAgenda agendaEvents={data.events} onOpenCard={props.onOpenCard} team limits={data.limits} />;
}

export function ProjectCalendarView({ snapshot, onOpenCard, onOpenTeamCalendar }: { snapshot: ProjectSnapshot;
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
  return <CalendarAgenda agendaEvents={agendaEvents} onOpenCard={onOpenCard} teamWorkspaceId={teamWorkspaceId}
    onOpenTeamCalendar={onOpenTeamCalendar} />;
}

function CalendarAgenda({ agendaEvents, onOpenCard, team, limits, teamWorkspaceId, onOpenTeamCalendar }: {
  agendaEvents: CalendarAgendaEvent[]; onOpenCard: (cardId: string) => void; team?: boolean; limits?: string;
  teamWorkspaceId?: string | null; onOpenTeamCalendar?: (workspaceId: string) => void;
}) {
  const today = localDateKey(new Date());
  const [month, setMonth] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const [selected, setSelected] = useState(today);
  const [agendaScope, setAgendaScope] = useState<'month' | 'day'>('month');
  const [agendaPage, setAgendaPage] = useState(1);
  const events = agendaEvents.filter((item) => item.kind === 'completed' || item.kind === 'planned');
  const days = calendarMonthDays(month.getFullYear(), month.getMonth());
  const byDate = new Map<string, typeof events>();
  for (const event of events) byDate.set(event.date, [...(byDate.get(event.date) ?? []), event]);
  const monthPrefix = localDateKey(month).slice(0, 7);
  const monthEvents = events.filter((event) => event.date.startsWith(monthPrefix));
  const startsThisMonth = agendaEvents.filter(event => event.kind === 'run-started' && event.date.startsWith(monthPrefix)).length;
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

  return <section className="project-calendar standard-page" aria-label="Projektkalender">
    <header className="project-calendar-header"><div><h2>Kalender</h2><p>{team
      ? 'Kartentermine, markierte Abschlüsse und gemeldete Agentenläufe im Team.'
      : 'Geplante Termine, markierte Abschlüsse und aufgezeichnete Agentenläufe.'}</p></div>
      <div className="project-calendar-month-controls">{teamWorkspaceId && onOpenTeamCalendar ? <button type="button" className="text-button" onClick={() => onOpenTeamCalendar(teamWorkspaceId)}>Teamtermine öffnen</button> : null}<button type="button" className="icon-button" aria-label="Vorheriger Monat" onClick={() => shiftMonth(-1)}><ChevronLeft size={17} /></button><strong>{monthLabel(month)}</strong><button type="button" className="icon-button" aria-label="Nächster Monat" onClick={() => shiftMonth(1)}><ChevronRight size={17} /></button><button type="button" className="secondary-button small" onClick={() => { const now = new Date(); setMonth(new Date(now.getFullYear(), now.getMonth(), 1)); setSelected(localDateKey(now)); setAgendaScope('day'); setAgendaPage(1); }}>Heute</button></div>
    </header>
    {limits && <p className="project-calendar-help" role="status">Die Agenda berücksichtigt nur {limits}.</p>}
    <div className="project-calendar-body"><div className="project-calendar-month">
    <div className="project-calendar-legend">
      <span><i className="planned" aria-hidden="true" />Geplant</span>
      <span><i className="completed" aria-hidden="true" />Erledigt (manuell markiert)</span>
      <span><i className="run" aria-hidden="true" />Agentenlauf</span>
      <small>{monthEvents.filter(event => event.kind === 'planned').length} geplant · {monthEvents.filter(event => event.kind === 'completed').length} erledigt · {startsThisMonth} {startsThisMonth === 1 ? 'Laufstart' : 'Laufstarts'} im Monat</small>
    </div>
    <div className="project-calendar-grid" role="group" aria-label={monthLabel(month)}>
      {weekdays.map((day) => <span className="project-calendar-weekday" key={day}>{day}</span>)}
      {days.map((day) => {
        const items = byDate.get(day.date) ?? [];
        const planned = items.filter((item) => item.kind === 'planned').length;
        const completed = items.length - planned;
        const runs = runStartsByDate.get(day.date) ?? 0;
        const ends = runEndsByDate.get(day.date) ?? 0;
        const endLabel = team ? (ends === 1 ? 'Ergebnis' : 'Ergebnisse') : 'beendet';
        return <button key={day.date} type="button" className={`project-calendar-day${day.inMonth ? '' : ' is-adjacent'}${selected === day.date && agendaScope === 'day' ? ' is-selected' : ''}${today === day.date ? ' is-today' : ''}`}
          aria-label={`${new Date(`${day.date}T12:00:00`).toLocaleDateString('de-DE', { dateStyle: 'full' })}: ${planned} geplant, ${completed} erledigt, ${team ? 'gemeldete Starts' : 'gestartete Läufe'} ${runs}, ${team ? 'gemeldete Ergebnisse' : 'beendete Läufe'} ${ends}`}
          aria-current={today === day.date ? 'date' : undefined} aria-pressed={selected === day.date && agendaScope === 'day'} onClick={() => { setSelected(day.date); setAgendaScope('day'); setAgendaPage(1); if (!day.inMonth) setMonth(new Date(`${day.date}T12:00:00`)); }}>
          <span className="project-calendar-day-number">{day.day}</span>
          <span className="project-calendar-day-counts">
            {planned ? <span className="planned">{planned} geplant</span> : null}
            {completed ? <span className="completed">{completed} erledigt</span> : null}
            {runs ? <span className="run">{runs} {runs === 1 ? 'Start' : 'Starts'}</span>
              : ends ? <span className="run">{ends} {endLabel}</span> : null}
          </span>
        </button>;
      })}
    </div>
    </div><section className="project-calendar-agenda" aria-label="Kalenderagenda"><div className="project-calendar-agenda-head"><div><h3>Agenda</h3><p>{agendaScope === 'month' ? monthLabel(month) : new Date(`${selected}T12:00:00`).toLocaleDateString('de-DE', { dateStyle: 'full' })} · {agenda.length} {agenda.length === 1 ? 'Eintrag' : 'Einträge'}</p></div><div className="project-calendar-agenda-scope" role="group" aria-label="Agenda-Zeitraum"><button type="button" aria-pressed={agendaScope === 'month'} onClick={() => { setAgendaScope('month'); setAgendaPage(1); }}>Monat</button><button type="button" aria-pressed={agendaScope === 'day'} onClick={() => { setAgendaScope('day'); setAgendaPage(1); }}>Tag</button></div></div>
      {visibleAgenda.length ? <ul>{visibleAgenda.map((event) => <li key={event.id} className={`project-calendar-event is-${event.kind}`}><time dateTime={event.time ? `${event.date}T${event.time}` : event.date}>{new Date(`${event.date}T12:00:00`).toLocaleDateString('de-DE', { day: '2-digit', month: 'short' })}{event.time ? <small>{event.time}</small> : null}</time><span className="project-calendar-event-mark" aria-hidden="true" /><div><small>{event.agentCaption ? <AgentCaption caption={event.agentCaption} /> : event.detail}</small>{event.cardId ? <button type="button" onClick={() => onOpenCard(event.cardId!)}>{event.title}</button> : <strong>{event.title}</strong>}</div></li>)}</ul> : <p>Für diesen Zeitraum sind keine geplanten Termine, markierten Abschlüsse oder Agentenläufe gespeichert.</p>}
      {agendaPages > 1 ? <nav className="project-calendar-agenda-pages" aria-label="Agendaseiten"><button type="button" className="text-button" disabled={currentPage === 1} onClick={() => setAgendaPage(currentPage - 1)}>Zurück</button><span>Seite {currentPage} von {agendaPages}</span><button type="button" className="text-button" disabled={currentPage === agendaPages} onClick={() => setAgendaPage(currentPage + 1)}>Weiter</button></nav> : null}
    </section>
    </div>{!team && !agendaEvents.length ? <p className="project-calendar-help">Öffne eine Karte und trage unter „Termin und Abschluss“ ein Datum ein. Agentenläufe erscheinen automatisch in der Agenda.</p> : null}
  </section>;
}
