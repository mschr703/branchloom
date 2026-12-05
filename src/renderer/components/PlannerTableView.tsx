import { CalendarDays, CircleAlert, LoaderCircle } from 'lucide-react';
import type { Card, Column, Session } from '../../shared/types';
import type { TeamProjectMember } from '../../main/team-remote-client';
import type { LanguagePreference } from '../language';
import { cardPlanningArea, groupPlannerCards, latestCardSession, type PlannerGrouping } from '../planner-table-model';
import './planner-table-view.css';

interface Props {
  cards: Card[];
  columns: Column[];
  sessions: Session[];
  projectMembers: TeamProjectMember[] | null;
  groupBy: PlannerGrouping;
  language: LanguagePreference;
  onOpenCard: (cardId: string) => void;
}

const priorityLabels = {
  de: { none: 'Keine', low: 'Niedrig', medium: 'Mittel', high: 'Hoch', urgent: 'Dringend' },
  en: { none: 'None', low: 'Low', medium: 'Medium', high: 'High', urgent: 'Urgent' },
} as const;

function dueDate(value: string | null | undefined, language: LanguagePreference): string | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = new Date(`${value}T12:00:00`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) return null;
  return new Intl.DateTimeFormat(language === 'en' ? 'en-GB' : 'de-DE', { day: '2-digit', month: 'short', year: 'numeric' }).format(parsed);
}

function responsibility(card: Card, members: TeamProjectMember[] | null, language: LanguagePreference): { name: string; initials: string | null } {
  if (!card.assigneeMemberId) return { name: language === 'en' ? 'Unassigned' : 'Nicht zugewiesen', initials: null };
  const member = members?.find((item) => item.id === card.assigneeMemberId);
  if (!member) return { name: members ? (language === 'en' ? 'Member unavailable' : 'Mitglied nicht verfügbar') : (language === 'en' ? 'Member loading' : 'Mitglied wird geladen'), initials: null };
  return { name: member.displayName, initials: member.displayName.trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toLocaleUpperCase()).join('') };
}

function nextStep(card: Card, session: Session | null, language: LanguagePreference): { label: string; tone: string } {
  if (card.archivedAt) return { label: language === 'en' ? 'Archived' : 'Archiviert', tone: 'muted' };
  if (card.completedAt) return { label: language === 'en' ? 'Completed' : 'Erledigt', tone: 'complete' };
  if (card.nextStep?.trim()) return { label: card.nextStep.trim(), tone: 'planned' };
  if (session?.state === 'running') return { label: language === 'en' ? 'Agent running' : 'Agent arbeitet', tone: 'running' };
  if (session?.state === 'failed') return { label: language === 'en' ? 'Run failed' : 'Lauf fehlgeschlagen', tone: 'failed' };
  return { label: language === 'en' ? 'Not set' : 'Nicht festgelegt', tone: 'muted' };
}

function observedRunStatus(session: Session | null, language: LanguagePreference): { label: string; tone: 'running' | 'failed' } | null {
  if (session?.state === 'running') return { label: language === 'en' ? 'Agent running' : 'Agent arbeitet', tone: 'running' };
  if (session?.state === 'failed') return { label: language === 'en' ? 'Run failed' : 'Lauf fehlgeschlagen', tone: 'failed' };
  return null;
}

export function PlannerTableView({ cards, columns, sessions, projectMembers, groupBy, language, onOpenCard }: Props) {
  const groups = groupPlannerCards(cards, columns, groupBy);
  const en = language === 'en';
  return <section className="planner-table-view" aria-label={en ? 'Tasks as a table' : 'Aufgaben als Tabelle'}>
    {groupBy === 'area' ? <p className="planner-table-source">{en ? 'Planning areas are saved on each card. Older cards keep their earlier label grouping.' : 'Planungsbereiche stehen an der Karte. Ältere Karten behalten ihre bisherige Label-Gruppierung.'}</p> : null}
    {groups.length === 0 ? <p className="planner-table-empty">{en ? 'No matching tasks.' : 'Keine passenden Aufgaben.'}</p> : null}
    {groups.map((group) => <section className="planner-table-group" key={group.key}>
      <h3><span>{group.label || (groupBy === 'stage' ? (en ? 'Other stage' : 'Andere Stufe') : (en ? 'No area' : 'Ohne Bereich'))}</span><small>{group.cards.length} {en ? (group.cards.length === 1 ? 'task' : 'tasks') : (group.cards.length === 1 ? 'Aufgabe' : 'Aufgaben')}</small></h3>
      <div className="planner-table-scroll" tabIndex={0} role="region" aria-label={`${group.label || (groupBy === 'stage' ? (en ? 'Other stage' : 'Andere Stufe') : (en ? 'No area' : 'Ohne Bereich'))}: ${en ? 'task table' : 'Aufgabentabelle'}`}>
        <table>
          <thead><tr><th scope="col">{en ? 'Task' : 'Aufgabe'}</th><th scope="col">{en ? 'Responsibility' : 'Verantwortung'}</th><th scope="col">{en ? 'Next step' : 'Nächster Schritt'}</th><th scope="col">{en ? 'Due date' : 'Termin'}</th><th scope="col">{en ? 'Priority' : 'Priorität'}</th></tr></thead>
          <tbody>{group.cards.map((card) => {
            const person = responsibility(card, projectMembers, language);
            const session = latestCardSession(sessions, card.id);
            const next = nextStep(card, session, language);
            const runStatus = card.nextStep?.trim() && !card.archivedAt && !card.completedAt ? observedRunStatus(session, language) : null;
            const date = dueDate(card.plannedDueDate, language);
            return <tr key={card.id} data-card-id={card.id} data-area={cardPlanningArea(card) ?? ''}>
              <td className="planner-table-task"><button type="button" onClick={() => onOpenCard(card.id)} aria-label={`${card.title} · ${en ? 'open task details' : 'Aufgabendetails öffnen'}`}><span className="planner-table-id">#{card.id.slice(0, 6)}</span><strong>{card.title}</strong><span className="planner-table-description">{card.description || (en ? 'No description' : 'Keine Beschreibung')}</span></button></td>
              <td data-label={en ? 'Responsibility' : 'Verantwortung'}><span className="planner-table-owner">{person.initials ? <span className="planner-table-avatar" aria-hidden="true">{person.initials}</span> : null}<span>{person.name}</span></span></td>
              <td data-label={en ? 'Next step' : 'Nächster Schritt'}><span className={`planner-table-next is-${next.tone}`} title={next.tone === 'planned' ? `${next.label} · ${en ? 'Manually saved plan' : 'Manuell gespeicherter Plan'}` : next.label}>{next.tone === 'running' ? <LoaderCircle size={13} aria-hidden="true" /> : next.tone === 'failed' ? <CircleAlert size={13} aria-hidden="true" /> : null}{next.label}</span>{runStatus ? <span className={`planner-table-run-status is-${runStatus.tone}`}>{runStatus.tone === 'running' ? <LoaderCircle size={12} aria-hidden="true" /> : <CircleAlert size={12} aria-hidden="true" />}{runStatus.label}</span> : null}</td>
              <td data-label={en ? 'Due date' : 'Termin'}>{date ? <time className="planner-table-date" dateTime={card.plannedDueDate!}><CalendarDays size={13} aria-hidden="true" />{date}</time> : <span className="planner-table-blank">—</span>}</td>
              <td data-label={en ? 'Priority' : 'Priorität'}><span className={`planner-table-priority is-${card.priority}`}>{priorityLabels[en ? 'en' : 'de'][card.priority]}</span></td>
            </tr>;
          })}</tbody>
        </table>
      </div>
    </section>)}
  </section>;
}
