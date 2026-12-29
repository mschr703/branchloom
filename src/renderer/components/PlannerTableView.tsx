import { changedPlan, plannedDateDraft, PlannerEditButton, PlannerForm, PlannerPriority,
  planningDraft, type PlanningDraft } from './PlannerRowControls';
export { plannedDateDraft } from './PlannerRowControls';
import { ReviewMarks, useReviewTargets } from './BoardReviews';
import { BoardCardLabels } from './BoardCardLabels';
import { cardExcerpt } from './CardText';
import { ReferenceMark } from './CardReference';
import { CardWaitsLine } from './CardWaits';
import { LocalCardMenu, type LocalCardCommands } from './LocalCardMenu';
import { boardLabels, boardCount } from '../board-language';
import { finishedCardRun } from '../finished-card-run';
import { heldRunLabel } from './UsageLimit';
import { TeamQuestionHint } from './TeamQuestionHint';
import { Fragment, useState } from 'react';
import type { FormEvent } from 'react';
import { CalendarDays, CircleAlert, LoaderCircle } from 'lucide-react';
import type { Card, CardPriority, Column, Session } from '../../shared/types';
import type { TeamProjectMember } from '../../main/team-remote-client';
import { shownWaitStage } from '../card-waits';
import { languageLocale, type LanguagePreference } from '../language';
import { shownFailure } from '../phrase-book';
import { cardPlanningArea, groupPlannerCards, latestCardSession, type PlannerGrouping, type PlannerSort } from '../planner-table-model';
import './planner-table-view.css';

interface Props {
  commands?: LocalCardCommands;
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


function dueDate(value: string | null | undefined, language: LanguagePreference): string | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = new Date(`${value}T12:00:00`);
  // Planned dates have no timezone. Comparing their UTC representation hides
  // valid dates on devices east of UTC+12 (for example Pacific/Auckland).
  if (Number.isNaN(parsed.getTime()) ||
    `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, '0')}-${String(parsed.getDate()).padStart(2, '0')}` !== value) return null;
  return new Intl.DateTimeFormat(language === 'en' ? 'en-GB' : languageLocale(language), { day: '2-digit', month: 'short', year: 'numeric' }).format(parsed);
}

function responsibility(card: Card, members: TeamProjectMember[] | null, language: LanguagePreference): { name: string; initials: string | null } {
  const t = boardLabels(language);
  if (!card.assigneeMemberId) return { name: t('unassigned'), initials: null };
  const member = members?.find((item) => item.id === card.assigneeMemberId);
  if (!member) return { name: members ? (t('memberUnavailable')) : (t('memberLoading')), initials: null };
  return { name: member.displayName, initials: member.displayName.trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toLocaleUpperCase()).join('') };
}

function nextStep(card: Card, session: Session | null, language: LanguagePreference, finished: ReturnType<typeof finishedCardRun>): { label: string; tone: string } {
  const t = boardLabels(language);
  if (card.archivedAt) return { label: t('archived'), tone: 'muted' };
  if (card.completedAt && !finished) return { label: t('completed'), tone: 'complete' };
  if (card.nextStep?.trim()) return { label: card.nextStep.trim(), tone: 'planned' };
  if (session?.state === 'running') return { label: heldRunLabel(language, session) ?? t('agentRunning'), tone: 'running' };
  if (session?.state === 'failed') return { label: t('failed'), tone: 'failed' };
  if (finished) return { label: t(finished), tone: finished === 'finishedWaits' ? 'finished' : finished === 'runEnded' ? 'muted' : 'complete' };
  return { label: t('notSet'), tone: 'muted' };
}

function observedRunStatus(session: Session | null, language: LanguagePreference): { label: string; tone: 'running' | 'failed' } | null {
  const t = boardLabels(language);
  if (session?.state === 'running') return { label: heldRunLabel(language, session) ?? t('agentRunning'), tone: 'running' };
  if (session?.state === 'failed') return { label: t('failed'), tone: 'failed' };
  return null;
}

export function PlannerTableView({ commands, reportedRuns, coordinationByCard, cards, columns, sessions, projectMembers, groupBy, sortBy = 'board', language, onOpenCard, onSavePlanning, onSavePriority }: Props) {
  const reviewTarget = useReviewTargets();
  const groups = groupPlannerCards(cards, columns, groupBy, sortBy);
  const t = boardLabels(language);
  /** The heading names one of the two, every row the other. */
  const place = (card: Card) => groupBy === 'stage' ? cardPlanningArea(card)
    : columns.find((column) => column.id === card.columnId)?.name ?? t('otherStage');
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
      if (!saved) { setPriorityError(t('priorityFailed')); return; }
      setNotice(t('prioritySaved', card.title));
    } catch (reason) { setPriorityError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setPriorityDraft(null); setSavingPriority(null); }
  }

  function openEditor(card: Card, focus: 'area' | 'date') {
    setEditing(planningDraft(card));
    setEditingFocus(focus);
    setError(''); setNotice('');
  }

  async function savePlanning(event: FormEvent<HTMLFormElement>, card: Card) {
    event.preventDefault();
    if (!editing || saving || editing.cardId !== card.id || !onSavePlanning || card.archivedAt) return;
    if (event.currentTarget.querySelector<HTMLInputElement>('input[type="date"]')?.validity.badInput) {
      setError(t('invalidDate')); return;
    }
    let plannedDueDate: string | null;
    try { plannedDueDate = plannedDateDraft(editing.dueDate); }
    catch { setError(t('invalidDate')); return; }
    setSaving(true); setError(''); setNotice('');
    try {
      const saved = await onSavePlanning(card.id, editing.area.trim() || null, editing.nextStep.trim() || null, plannedDueDate);
      if (!saved) { setError(t('savePlanFailed')); return; }
      setEditing(null);
      setNotice(t('planSaved', card.title));
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setSaving(false); }
  }


  return <section className="planner-table-view" aria-label={t('tasksTable')}>
    {notice ? <p className="planner-table-feedback" role="status">{notice}</p> : null}
    {priorityError ? <p className="inline-error" role="alert">{shownFailure(language, priorityError)}</p> : null}
    {groupBy === 'area' ? <p className="planner-table-source">{t('areaHint')}</p> : null}
    {sortBy === 'due' ? <p className="planner-table-source">{t('dateHint')}</p> : null}
    {groups.length === 0 ? <p className="planner-table-empty">{t('noTasks')}</p> : null}
    {groups.map((group) => <section className="planner-table-group" key={group.key}>
      <h3><span>{group.label || (groupBy === 'stage' ? (t('otherStage')) : (t('noArea')))}</span><small>{boardCount(language, 'tasks', group.cards.length)}</small></h3>
      <div className="planner-table-scroll" tabIndex={0} role="region" aria-label={`${group.label || (groupBy === 'stage' ? (t('otherStage')) : (t('noArea')))}: ${t('tableRegion')}`}>
        <table>
          <thead><tr><th scope="col">{t('task')}</th><th scope="col">{t('responsibility')}</th><th scope="col">{t('nextStep')}</th><th scope="col">{t('due')}</th><th scope="col">{t('priority')}</th></tr></thead>
          <tbody>{group.cards.map((card) => {
            const person = responsibility(card, projectMembers, language);
            const session = latestCardSession(sessions, card.id);
            const column = columns.find(item => item.id === card.columnId);
            const next = nextStep(card, session, language, finishedCardRun(commands?.snapshot, card, session, column?.name));
            const report = reportedRuns?.get(card.id);
            const runStatus = card.nextStep?.trim() && !card.archivedAt && !card.completedAt ? observedRunStatus(session, language) : null;
            const date = dueDate(card.plannedDueDate, language);
            const isEditing = editing?.cardId === card.id;
            const changed = isEditing && changedPlan(editing, card);
            const review = reviewTarget(card);
            return <Fragment key={card.id}><tr {...review.target} data-card-id={card.id} data-area={cardPlanningArea(card) ?? ''}>
              <td className="planner-table-task"><button type="button" aria-describedby={[
                card.labels.length ? `planner-labels-${card.id}` : null,
                coordinationByCard?.[card.id]?.openQuestions ? `team-question-${card.id}` : null,
                report ? `team-run-${card.id}` : null,
                commands && shownWaitStage(commands.snapshot, card) ? `board-card-waits-${card.id}` : null,
              ].filter(Boolean).join(' ') || undefined} onClick={() => onOpenCard(card.id)} aria-label={`${card.title} · ${t('openDetails')}`} {...review.button}><span className="planner-table-id">{review.check}#{card.id.slice(0, 6)}{place(card) && ' · ' + place(card)}</span><strong>{card.title}</strong>
                <BoardCardLabels labels={card.labels} id={`planner-labels-${card.id}`} />
                <TeamQuestionHint cardId={card.id} link={coordinationByCard?.[card.id]} language={language} />
                {commands?.snapshot.references?.includes(card.id) && <ReferenceMark language={language} />}
                {commands && <CardWaitsLine language={language} snapshot={commands.snapshot} card={card} />}
                {report && <span className="planner-table-report" id={`team-run-${card.id}`}>{report}</span>}
                <span className="planner-table-description">{cardExcerpt(card.description) || t('noDescription')}</span></button><ReviewMarks id={card.id} table />
                {commands && !review.check && <LocalCardMenu card={card} commands={commands}
                  disabled={!!editing || saving || !!savingPriority} />}</td>
              <td data-label={t('responsibility')}><span className="planner-table-owner">{person.initials ? <span className="planner-table-avatar" aria-hidden="true">{person.initials}</span> : null}<span>{person.name}</span></span></td>
              <td data-label={t('nextStep')}><div className="planner-table-next-cell"><span className={`planner-table-next is-${next.tone}`} title={next.tone === 'planned' ? `${next.label} · ${t('manualPlan')}` : next.label}>{next.tone === 'running' ? <LoaderCircle size={13} aria-hidden="true" /> : next.tone === 'failed' ? <CircleAlert size={13} aria-hidden="true" /> : null}{next.label}</span>{!review.check && onSavePlanning && !card.archivedAt ? <PlannerEditButton language={language} title={card.title} focus="area" editing={isEditing} disabled={saving}
                onClick={() => { if (isEditing) { setEditing(null); setError(''); } else openEditor(card, 'area'); }} /> : null}</div>{runStatus ? <span className={`planner-table-run-status is-${runStatus.tone}`}>{runStatus.tone === 'running' ? <LoaderCircle size={12} aria-hidden="true" /> : <CircleAlert size={12} aria-hidden="true" />}{runStatus.label}</span> : null}</td>
              <td data-label={t('due')}><div className="planner-table-date-cell">{date ? <time className="planner-table-date" dateTime={card.plannedDueDate!}><CalendarDays size={13} aria-hidden="true" />{date}</time> : <span className="planner-table-blank">—</span>}{!review.check && onSavePlanning && !card.archivedAt ? <PlannerEditButton language={language} title={card.title} focus="date" editing={isEditing} disabled={saving}
                onClick={() => { if (isEditing) document.getElementById('planner-date-' + card.id)?.focus(); else openEditor(card, 'date'); }} /> : null}</div></td>
              <td data-label={t('priority')}>{!review.check && onSavePriority && !card.archivedAt
                ? <PlannerPriority language={language} title={card.title} disabled={savingPriority !== null || saving}
                  value={priorityDraft?.cardId === card.id ? priorityDraft.value : card.priority}
                  onChange={value => void savePriority(card, value)} />
                : <span className={`planner-table-priority is-${card.priority}`}>{t(card.priority)}</span>}</td>
            </tr>{isEditing ? <tr className="planner-table-edit-row"><td colSpan={5}><PlannerForm language={language} title={card.title}
              draft={editing} focus={editingFocus} saving={saving} disabled={!changed || Boolean(card.archivedAt)}
              error={shownFailure(language, error)} onSubmit={event => void savePlanning(event, card)} onChange={setEditing}
              onCancel={() => { setEditing(null); setError(''); }} /></td></tr> : null}</Fragment>;
          })}</tbody>
        </table>
      </div>
    </section>)}
  </section>;
}
