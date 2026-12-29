import { agentCaption, type AgentCaption } from './agent-caption';
import type { TeamMemberRunEvent } from '../main/team-workspace';
import type { AgentPreset, Card, Session } from '../shared/types';
import { validCalendarDate } from '../shared/card-schedule';
import type { LocalCalendarEvent } from '../shared/local-calendar';

type CalendarCard = Pick<Card, 'id' | 'title' | 'plannedDueDate' | 'completedAt'>;
export interface CalendarCardEvent { id: string; cardId: string; title: string; date: string; kind: 'planned' | 'completed' }
export interface CalendarAgendaEvent {
  id: string;
  cardId: string | null;
  title: string;
  date: string;
  time: string | null;
  kind: 'planned' | 'completed' | 'run-started' | 'run-ended' | 'event';
  appointment?: LocalCalendarEvent;
  detail: string;
  agentCaption?: AgentCaption;
}

export function localDateKey(value: Date): string {
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
}

export function cardCalendarEvents(cards: CalendarCard[]): CalendarCardEvent[] {
  const events: CalendarCardEvent[] = [];
  for (const card of cards) {
    if (card.plannedDueDate && validCalendarDate(card.plannedDueDate)) events.push({ id: `${card.id}:planned`, cardId: card.id, title: card.title, date: card.plannedDueDate, kind: 'planned' });
    if (card.completedAt) {
      const at = new Date(card.completedAt);
      if (Number.isFinite(at.getTime())) events.push({ id: `${card.id}:completed`, cardId: card.id, title: card.title, date: localDateKey(at), kind: 'completed' });
    }
  }
  return events.sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title) || a.kind.localeCompare(b.kind));
}

function cardAgendaEvents(cards: CalendarCard[]): CalendarAgendaEvent[] {
  const cardsById = new Map(cards.map((card) => [card.id, card]));
  return cardCalendarEvents(cards).map((event) => {
    const completedAt = event.kind === 'completed' ? cardsById.get(event.cardId)?.completedAt : null;
    return {
      ...event,
      time: completedAt ? new Date(completedAt).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) : null,
      detail: event.kind === 'planned' ? 'Geplanter Kartentermin' : 'Abschluss ausdrücklich markiert',
    };
  });
}

function agendaOrder(a: CalendarAgendaEvent, b: CalendarAgendaEvent) {
  return a.date.localeCompare(b.date) || (a.time ?? '').localeCompare(b.time ?? '') || a.title.localeCompare(b.title);
}

export function withLocalAppointments(entries: CalendarAgendaEvent[], events: LocalCalendarEvent[]) {
  const privateRows = events.map((appointment): CalendarAgendaEvent => {
    const at = new Date(appointment.startsAt);
    return { id: appointment.id, title: appointment.title, date: localDateKey(at),
      time: at.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }), kind: 'event',
      cardId: appointment.cardId, detail: appointment.location, appointment };
  });
  return [...entries, ...privateRows].sort(agendaOrder);
}

/** Reservations and requests to stop do not prove a start or a result. */
export function teamAgendaEvents(projectId: string, cards: Array<CalendarCard & { runningSince: string | null }>,
  reports: TeamMemberRunEvent[]): CalendarAgendaEvent[] {
  const entries = cardAgendaEvents(cards);
  const time = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit' });
  for (const card of cards) {
    if (!card.runningSince) continue;
    const at = new Date(card.runningSince);
    if (Number.isFinite(at.getTime())) entries.push({ id: `${card.id}:running`, cardId: card.id, title: card.title,
      date: localDateKey(at), time: time.format(at), kind: 'run-started', detail: 'Agentenlauf · Start laut Teamboard' });
  }
  for (const report of reports) {
    if (report.projectId !== projectId) throw new Error();
    const detail = report.kind === 'running' ? 'Agent gestartet'
      : report.kind === 'succeeded' ? 'Agent fertig' : report.kind === 'failed' ? 'Agent fehlgeschlagen' : null;
    const at = new Date(report.occurredAt);
    if (!detail || !Number.isFinite(at.getTime())) continue;
    entries.push({ id: `team-run:${report.sequence}`, cardId: report.cardId, title: report.cardTitle,
      date: localDateKey(at), time: time.format(at), kind: report.kind === 'running' ? 'run-started' : 'run-ended',
      detail: `${report.actorName} · ${detail}` });
  }
  return entries.sort(agendaOrder);
}

/** Keep planned dates, explicit completions, and observed agent work distinct. */
export function projectAgendaEvents(cards: Card[], sessions: Session[], agents: AgentPreset[]): CalendarAgendaEvent[] {
  const cardsById = new Map(cards.map((card) => [card.id, card]));
  const entries = cardAgendaEvents(cards);
  const agentsById = new Map(agents.map((agent) => [agent.id, agent]));
  for (const session of sessions) {
    const started = new Date(session.startedAt);
    const card = cardsById.get(session.cardId);
    const agent = agentsById.get(session.agentId);
    const runDetail = (after: string) => {
      const caption = agent ? agentCaption(agent, '', after) : undefined;
      return { detail: caption?.text ?? 'Agent' + after, agentCaption: caption };
    };
    const title = card?.title ?? 'Karte nicht mehr vorhanden';
    const cardId = card ? card.id : null;
    if (Number.isFinite(started.getTime())) entries.push({ id: `${session.id}:started`, cardId, title, date: localDateKey(started),
      time: started.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }), kind: 'run-started', ...runDetail(' gestartet') });
    if (!session.endedAt) continue;
    const ended = new Date(session.endedAt);
    if (!Number.isFinite(ended.getTime())) continue;
    const outcome = session.state === 'stopped' ? 'gestoppt'
      : session.state === 'failed' || (session.exitCode !== null && session.exitCode !== 0) ? 'fehlgeschlagen'
        : session.state === 'exited' && session.exitCode === 0 ? 'beendet' : 'Ergebnis unbekannt';
    entries.push({ id: `${session.id}:ended`, cardId, title, date: localDateKey(ended),
      time: ended.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }), kind: 'run-ended',
      ...runDetail(outcome === 'Ergebnis unbekannt' ? ' · Ergebnis unbekannt' : ` · Lauf ${outcome}`) });
  }
  return entries.sort(agendaOrder);
}

/** The middle of a month. Its first midnight belongs to the month before as soon as the device moves west. */
export const calendarMonth = (date: Date, shift = 0): Date => new Date(date.getFullYear(), date.getMonth() + shift, 15);

export function calendarMonthDays(year: number, monthIndex: number): Array<{ date: string; day: number; inMonth: boolean }> {
  const first = new Date(year, monthIndex, 1);
  const start = (first.getDay() + 6) % 7;
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  const weeks = Math.ceil((start + daysInMonth) / 7);
  return Array.from({ length: weeks * 7 }, (_, index) => {
    const at = new Date(year, monthIndex, index - start + 1);
    return { date: localDateKey(at), day: at.getDate(), inMonth: at.getMonth() === monthIndex };
  });
}
