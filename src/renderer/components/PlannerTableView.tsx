import { TeamQuestionHint } from './TeamQuestionHint';
import { Fragment, useState } from 'react';
import type { FormEvent, KeyboardEvent } from 'react';
import { CalendarDays, ChevronDown, CircleAlert, LoaderCircle, Pencil } from 'lucide-react';
import type { Card, CardPriority, Column, Session } from '../../shared/types';
import type { TeamProjectMember } from '../../main/team-remote-client';
import { validCalendarDate } from '../../shared/card-schedule';
import type { LanguagePreference } from '../language';
import { cardPlanningArea, groupPlannerCards, latestCardSession, type PlannerGrouping, type PlannerSort } from '../planner-table-model';
import './planner-table-view.css';

interface Props {
  cards: Card[];
  reportedRuns?: ReadonlyMap<string, string>;
  coordinationByCard?: Record<string, import('../../shared/team-coordination').TeamCoordinationLink>;
  columns: Column[];
  sessions: Session[];
  projectMembers: TeamProjectMember[] | null;
  groupBy: PlannerGrouping;
  sortBy?: PlannerSort;
  language: LanguagePreference;
  onOpenCard: (cardId: string) => void;
  onSavePlanning?: (cardId: string, area: string | null, nextStep: string | null, plannedDueDate: string | null) => Promise<boolean>;
  onSavePriority?: (cardId: string, priority: CardPriority) => Promise<boolean>;
}

interface PlanningDraft { cardId: string; area: string; nextStep: string; dueDate: string }

export function plannedDateDraft(value: string): string | null {
  const date = value.trim();
  if (!date) return null;
  if (!validCalendarDate(date)) throw new Error('Invalid calendar date');
  return date;
}

const priorityLabels = {
  de: { none: 'Keine', low: 'Niedrig', medium: 'Mittel', high: 'Hoch', urgent: 'Dringend' },
  en: { none: 'None', low: 'Low', medium: 'Medium', high: 'High', urgent: 'Urgent' },
} as const;

function dueDate(value: string | null | undefined, language: LanguagePreference): string | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = new Date(`${value}T12:00:00`);
  // Planned dates have no timezone. Comparing their UTC representation hides
  // valid dates on devices east of UTC+12 (for example Pacific/Auckland).
  if (Number.isNaN(parsed.getTime()) ||
    `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, '0')}-${String(parsed.getDate()).padStart(2, '0')}` !== value) return null;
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

export function PlannerTableView({ reportedRuns, coordinationByCard, cards, columns, sessions, projectMembers, groupBy, sortBy = 'board', language, onOpenCard, onSavePlanning, onSavePriority }: Props) {
  const groups = groupPlannerCards(cards, columns, groupBy, sortBy);
  const en = language === 'en';
  const [editing, setEditing] = useState<PlanningDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editingFocus, setEditingFocus] = useState<'area' | 'date'>('area');
  const [priorityDraft, setPriorityDraft] = useState<{ cardId: string; value: CardPriority } | null>(null);
  const [savingPriority, setSavingPriority] = useState<string | null>(null);
  const [priorityError, setPriorityError] = useState('');

  async function savePriority(card: Card, priority: CardPriority) {
    if (!onSavePriority || card.archivedAt || savingPriority || priority === card.priority) return;
    setPriorityDraft({ cardId: card.id, value: priority });
    setSavingPriority(card.id); setPriorityError(''); setNotice('');
    try {
      const saved = await onSavePriority(card.id, priority);
      if (!saved) { setPriorityError(en ? 'The priority was not saved. Try again.' : 'Die Priorität wurde nicht gespeichert. Versuche es erneut.'); return; }
      setNotice(en ? `Priority saved for ${card.title}.` : `Priorität für „${card.title}“ gespeichert.`);
    } catch (reason) { setPriorityError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setPriorityDraft(null); setSavingPriority(null); }
  }

  function openEditor(card: Card, focus: 'area' | 'date') {
    setEditing({ cardId: card.id, area: card.planningArea ?? '', nextStep: card.nextStep ?? '', dueDate: card.plannedDueDate ?? '' });
    setEditingFocus(focus);
    setError(''); setNotice('');
  }

  async function savePlanning(event: FormEvent<HTMLFormElement>, card: Card) {
    event.preventDefault();
    if (!editing || saving || editing.cardId !== card.id || !onSavePlanning || card.archivedAt) return;
    if (event.currentTarget.querySelector<HTMLInputElement>('input[type="date"]')?.validity.badInput) {
      setError(en ? 'Enter a valid calendar date.' : 'Bitte einen gültigen Kalendertag eingeben.'); return;
    }
    let plannedDueDate: string | null;
    try { plannedDueDate = plannedDateDraft(editing.dueDate); }
    catch { setError(en ? 'Enter a valid calendar date.' : 'Bitte einen gültigen Kalendertag eingeben.'); return; }
    setSaving(true); setError(''); setNotice('');
    try {
      const saved = await onSavePlanning(card.id, editing.area.trim() || null, editing.nextStep.trim() || null, plannedDueDate);
      if (!saved) { setError(en ? 'The plan was not saved. Try again.' : 'Die Planung wurde nicht gespeichert. Versuche es erneut.'); return; }
      setEditing(null);
      setNotice(en ? `Planning saved for ${card.title}.` : `Planung für „${card.title}“ gespeichert.`);
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setSaving(false); }
  }

  function cancelOnEscape(event: KeyboardEvent<HTMLFormElement>) {
    if (event.key !== 'Escape' || saving) return;
    event.preventDefault(); event.stopPropagation();
    setEditing(null); setError('');
  }

  return <section className="planner-table-view" aria-label={en ? 'Tasks as a table' : 'Aufgaben als Tabelle'}>
    {notice ? <p className="planner-table-feedback" role="status">{notice}</p> : null}
    {priorityError ? <p className="inline-error" role="alert">{priorityError}</p> : null}
    {groupBy === 'area' ? <p className="planner-table-source">{en ? 'Planning areas are saved on each card. Older cards keep their earlier label grouping.' : 'Planungsbereiche stehen an der Karte. Ältere Karten behalten ihre bisherige Label-Gruppierung.'}</p> : null}
    {sortBy === 'due' ? <p className="planner-table-source">{en ? 'View only: cards without a valid due date appear last in each group. Agent order stays unchanged.' : 'Nur Ansicht: Karten ohne gültigen Termin stehen je Gruppe zuletzt. Die Agentenreihenfolge bleibt unverändert.'}</p> : null}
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
            const report = reportedRuns?.get(card.id);
            const runStatus = card.nextStep?.trim() && !card.archivedAt && !card.completedAt ? observedRunStatus(session, language) : null;
            const date = dueDate(card.plannedDueDate, language);
            const isEditing = editing?.cardId === card.id;
            const changed = isEditing && (editing.area.trim() !== (card.planningArea ?? '') || editing.nextStep.trim() !== (card.nextStep ?? '') || editing.dueDate.trim() !== (card.plannedDueDate ?? ''));
            return <Fragment key={card.id}><tr data-card-id={card.id} data-area={cardPlanningArea(card) ?? ''}>
              <td className="planner-table-task"><button type="button" aria-describedby={[coordinationByCard?.[card.id]?.openQuestions ? `team-question-${card.id}` : null, report ? `team-run-${card.id}` : null].filter(Boolean).join(' ') || undefined} onClick={() => onOpenCard(card.id)} aria-label={`${card.title} · ${en ? 'open task details' : 'Aufgabendetails öffnen'}`}><span className="planner-table-id">#{card.id.slice(0, 6)}</span><strong>{card.title}</strong>
                <TeamQuestionHint cardId={card.id} link={coordinationByCard?.[card.id]} english={en} />
                {report && <span className="planner-table-report" id={`team-run-${card.id}`}>{report}</span>}
                <span className="planner-table-description">{card.description || (en ? 'No description' : 'Keine Beschreibung')}</span></button></td>
              <td data-label={en ? 'Responsibility' : 'Verantwortung'}><span className="planner-table-owner">{person.initials ? <span className="planner-table-avatar" aria-hidden="true">{person.initials}</span> : null}<span>{person.name}</span></span></td>
              <td data-label={en ? 'Next step' : 'Nächster Schritt'}><div className="planner-table-next-cell"><span className={`planner-table-next is-${next.tone}`} title={next.tone === 'planned' ? `${next.label} · ${en ? 'Manually saved plan' : 'Manuell gespeicherter Plan'}` : next.label}>{next.tone === 'running' ? <LoaderCircle size={13} aria-hidden="true" /> : next.tone === 'failed' ? <CircleAlert size={13} aria-hidden="true" /> : null}{next.label}</span>{onSavePlanning && !card.archivedAt ? <button className="planner-table-edit-trigger" type="button" disabled={saving} aria-label={en ? `Edit planning for ${card.title}` : `Planung für „${card.title}“ bearbeiten`} aria-expanded={isEditing} onClick={() => { if (isEditing) { setEditing(null); setError(''); } else openEditor(card, 'area'); }}><Pencil size={14} aria-hidden="true" /></button> : null}</div>{runStatus ? <span className={`planner-table-run-status is-${runStatus.tone}`}>{runStatus.tone === 'running' ? <LoaderCircle size={12} aria-hidden="true" /> : <CircleAlert size={12} aria-hidden="true" />}{runStatus.label}</span> : null}</td>
              <td data-label={en ? 'Due date' : 'Termin'}><div className="planner-table-date-cell">{date ? <time className="planner-table-date" dateTime={card.plannedDueDate!}><CalendarDays size={13} aria-hidden="true" />{date}</time> : <span className="planner-table-blank">—</span>}{onSavePlanning && !card.archivedAt ? <button className="planner-table-edit-trigger" type="button" disabled={saving} aria-label={en ? `Edit due date for ${card.title}` : `Termin für „${card.title}“ bearbeiten`} aria-expanded={isEditing} onClick={() => { if (isEditing) document.getElementById(`planner-date-${card.id}`)?.focus(); else openEditor(card, 'date'); }}><Pencil size={14} aria-hidden="true" /></button> : null}</div></td>
              <td data-label={en ? 'Priority' : 'Priorität'}>{onSavePriority && !card.archivedAt
                ? <span className="planner-table-priority-field"><select className={`planner-table-priority planner-table-priority-select is-${priorityDraft?.cardId === card.id ? priorityDraft.value : card.priority}`}
                  aria-label={en ? `Priority for ${card.title}` : `Priorität für „${card.title}“`}
                  value={priorityDraft?.cardId === card.id ? priorityDraft.value : card.priority}
                  disabled={savingPriority !== null || saving}
                  onChange={(event) => void savePriority(card, event.target.value as CardPriority)}>
                  {(Object.keys(priorityLabels.de) as CardPriority[]).map((value) => <option key={value} value={value}>{priorityLabels[en ? 'en' : 'de'][value]}</option>)}
                </select><ChevronDown size={12} aria-hidden="true" /></span>
                : <span className={`planner-table-priority is-${card.priority}`}>{priorityLabels[en ? 'en' : 'de'][card.priority]}</span>}</td>
            </tr>{isEditing ? <tr className="planner-table-edit-row"><td colSpan={5}><form aria-label={en ? `Planning for ${card.title}` : `Planung für „${card.title}“`} onSubmit={(event) => void savePlanning(event, card)} onKeyDown={cancelOnEscape}>
              <label>{en ? 'Planning area' : 'Planungsbereich'}<input autoFocus={editingFocus === 'area'} value={editing.area} maxLength={80} disabled={saving} onChange={(event) => setEditing({ ...editing, area: event.target.value })} /></label>
              <label>{en ? 'Next step' : 'Nächster Schritt'}<input value={editing.nextStep} maxLength={240} disabled={saving} onChange={(event) => setEditing({ ...editing, nextStep: event.target.value })} /></label>
              <label>{en ? 'Due date' : 'Termin'}<input id={`planner-date-${card.id}`} type="date" autoFocus={editingFocus === 'date'} value={editing.dueDate} disabled={saving} onChange={(event) => setEditing({ ...editing, dueDate: event.target.value })} /></label>
              <div className="planner-table-edit-actions"><button className="secondary-button small" type="submit" disabled={!changed || saving || Boolean(card.archivedAt)}>{saving ? (en ? 'Saving…' : 'Speichert…') : (en ? 'Save plan' : 'Planung speichern')}</button><button className="text-button" type="button" disabled={saving} onClick={() => { setEditing(null); setError(''); }}>{en ? 'Cancel' : 'Abbrechen'}</button></div>
              {error ? <p className="inline-error" role="alert">{error}</p> : null}
            </form></td></tr> : null}</Fragment>;
          })}</tbody>
        </table>
      </div>
    </section>)}
  </section>;
}
