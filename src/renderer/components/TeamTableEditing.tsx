import { useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import type { CollaborativeTeamBoard } from '../../main/team-remote-client';
import type { CardPriority } from '../../shared/types';
import type { LanguagePreference } from '../language';
import { boardLabels } from '../board-language';
import { changedPlan, plannedDateDraft, PlannerEditButton, PlannerForm, PlannerPriority,
  planningDraft, type PlanningDraft } from './PlannerRowControls';

type Card = CollaborativeTeamBoard['cards'][number];
type Form = { base: Card; focus: 'area' | 'date'; draft: PlanningDraft };
type Change = { card: Card; mutationId: string } & (
  { kind: 'priority'; priority: CardPriority } |
  { kind: 'plan'; planningArea: string | null; nextStep: string | null; plannedDueDate: string | null }
);
export interface TableAccess {
  workspaceId: string; projectId: string; expectedMemberId: string; canPlan: boolean;
  locked: boolean; reload: () => Promise<void>;
}
type Register = (guard: () => boolean, saving: boolean) => () => void;
const hidden = '[Sensitive planning text hidden]';
const protectedPlan = (card: Card) => card.planningArea === hidden || card.nextStep === hidden;
const busy = (card: Card) => !!card.runningSince || !!card.memberRun;

/** Hold a single edit above the groups so sorting, polling and filtering cannot replace its original revision. */
export function useTeamTableEditing(access: TableAccess | undefined, all: Card[], language: LanguagePreference,
  registerLeaveGuard?: Register) {
  const t = boardLabels(language);
  const [form, setForm] = useState<Form>();
  const [pending, setPending] = useState<Change>();
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [problem, setProblem] = useState('');
  const sending = useRef(false);
  const generation = useRef(0);
  const current = form && all.find(card => card.id === form.base.id);
  const stale = form && current && (current.revision !== form.base.revision ||
    current.plannedDueDate !== form.base.plannedDueDate);
  const locked = !access || access.locked || !current || busy(current) || protectedPlan(current);
  const dirty = Boolean(form && changedPlan(form.draft, form.base));

  useLayoutEffect(() => {
    // Transport loss locks the form. Revocation or a different reader invalidates the entire edit.
    setForm(undefined); setPending(undefined); setSaving(false); setNotice(''); setProblem('');
    sending.current = false;
    return () => { generation.current++; };
  }, [access?.workspaceId, access?.projectId, access?.expectedMemberId, access?.canPlan]);
  useLayoutEffect(() => registerLeaveGuard?.(() =>
    !sending.current && (!(dirty || pending) || window.confirm(t('discard'))), saving),
  [dirty, pending, saving, registerLeaveGuard, language]);

  function close() {
    if (sending.current) return;
    setPending(undefined); setForm(undefined); setProblem('');
  }
  async function commit(change: Change) {
    if (!access || access.locked || sending.current) return;
    const { workspaceId, projectId, expectedMemberId, reload } = access;
    const { card, mutationId } = change;
    const live = all.find(item => item.id === card.id);
    if (!live || busy(live) || (change.kind === 'plan' && (!access.canPlan || protectedPlan(live)))) return;
    const token = generation.current;
    const target = { workspaceId, projectId, expectedMemberId, cardId: card.id, expectedRevision: card.revision, mutationId };
    sending.current = true;
    setSaving(true); setNotice(''); setProblem(''); setPending(change);
    let confirmed = false;
    try {
      if (change.kind === 'priority') {
        await window.studio.setTeamCardPriority({ ...target, priority: change.priority });
      } else {
        await window.studio.setTeamCardPlanning({ ...target, planningArea: change.planningArea, nextStep: change.nextStep,
          expectedPlannedDueDate: card.plannedDueDate, plannedDueDate: change.plannedDueDate });
      }
      if (generation.current !== token) return;
      confirmed = true;
      setPending(undefined); setForm(undefined);
      setNotice(t(change.kind === 'priority' ? 'prioritySaved' : 'planSaved', card.title));
    } catch (reason) {
      if (generation.current !== token) return;
      const message = reason instanceof Error ? reason.message : String(reason);
      if (/revoked|not permitted|account changed|no longer saved|not saved on this device/i.test(message)) {
        setPending(undefined); setForm(undefined); setProblem(t('denied'));
      } else if (/changed|HTTP 400|HTTP 404|HTTP 423|active run|pause the project/i.test(message)) {
        setPending(undefined);
        setProblem(t(message.includes('changed') ? 'teamPlanConflict' :
          change.kind === 'priority' ? 'priorityFailed' : 'tableSaveRestricted'));
      } else {
        // A network failure or malformed acknowledgement does not tell us whether the edit committed.
        // The retry must send exactly the original mutation, including its original base revision.
        setProblem(t('checkTableSave'));
      }
    } finally {
      if (generation.current === token) {
        try { await reload(); }
        catch { if (confirmed && generation.current === token) setNotice(t('tableSavedReload')); }
        if (generation.current === token) { sending.current = false; setSaving(false); }
      }
    }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!form || !dirty || stale || locked || pending || saving) return;
    try {
      if (event.currentTarget.querySelector<HTMLInputElement>('input[type=date]')?.validity.badInput) throw Error();
      const { area, nextStep, dueDate } = form.draft;
      void commit({ kind: 'plan', card: form.base, mutationId: crypto.randomUUID(), planningArea: area.trim() || null,
        nextStep: nextStep.trim() || null, plannedDueDate: plannedDateDraft(dueDate) });
    } catch { setProblem(t('invalidDate')); }
  }
  function keepChanges() {
    if (!current || !form || locked || pending) return;
    const original = planningDraft(form.base), mine = form.draft, next = planningDraft(current);
    // Merge only fields the user actually edited. A second explicit save is still required.
    for (const field of ['area', 'nextStep', 'dueDate'] as const)
      if (mine[field].trim() !== original[field]) next[field] = mine[field];
    setForm({ ...form, base: current, draft: next }); setProblem('');
  }
  function trigger(card: Card, focus: Form['focus']) {
    if (!access?.canPlan || protectedPlan(card)) return null;
    const editing = form?.base.id === card.id;
    return <PlannerEditButton language={language} title={card.title} focus={focus} editing={editing}
      disabled={access.locked || busy(card) || saving || !!pending || Boolean(form && !editing)}
      onClick={() => {
        if (editing && focus === 'date') { document.getElementById('planner-date-' + card.id)?.focus(); return; }
        if (editing) { if (!dirty || window.confirm(t('discard'))) close(); return; }
        setForm({ base: card, draft: planningDraft(card), focus }); setNotice(''); setProblem('');
      }} />;
  }
  function priority(card: Card) {
    if (!access) return null;
    return <PlannerPriority language={language} title={card.title}
      value={saving && pending?.kind === 'priority' && pending.card.id === card.id ? pending.priority : card.priority}
      disabled={access.locked || busy(card) || saving || !!pending || !!form}
      onChange={priority => {
        if (priority !== card.priority) void commit({ kind: 'priority', card, priority, mutationId: crypto.randomUUID() });
      }} />;
  }
  const retry = !saving && pending && <button className="secondary-button small" type="button"
    disabled={access?.locked || !all.some(card => card.id === pending.card.id && !busy(card)) ||
      (pending.kind === 'plan' && locked)} onClick={() => void commit(pending)}>{t('verifyTableEdit')}</button>;
  const editor = form && access?.canPlan && <PlannerForm language={language} title={form.base.title} draft={form.draft}
    focus={form.focus} saving={saving} locked={locked || !!pending} disabled={!dirty || stale || locked || !!pending}
    error={problem} onChange={draft => { setForm({ ...form, draft }); setProblem(''); }} onCancel={close} onSubmit={save}>
    {locked && <p className="team-table-edit-status" role="status">{t('tableEditLocked')}</p>}
    {stale && current && !pending && !locked && <div className="team-table-edit-status" role="status">
      <strong>{t('teamPlanConflict')}</strong>
      <span>{t('area')} · <bdi>{current.planningArea || t('notSet')}</bdi></span>
      <span>{t('nextStep')} · <bdi>{current.nextStep || t('notSet')}</bdi></span>
      <span>{t('due')} · {current.plannedDueDate || t('notPlanned')}</span>
      <button type="button" className="secondary-button small" onClick={keepChanges}>{t('keepPlanChanges')}</button>
    </div>}
    {retry}
  </PlannerForm>;
  const feedback = <>
    {(saving || notice) && <p role="status" className="planner-table-feedback">{saving ? t('saving') : notice}</p>}
    {!form && problem && <div role="alert" className="inline-error">{problem} {retry}
      {pending && <button className="text-button" type="button" disabled={saving} onClick={close}>{t('cancel')}</button>}
    </div>}
  </>;
  return { trigger, priority, editor, feedback, editing: form?.base.id };
}
